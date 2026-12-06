'use strict';

const express = require('express');
const db = require('../db');
const session = require('../session');
const ordersService = require('../services/orders');
const cartService = require('../services/cart');
const realtime = require('../realtime');
const notify = require('../services/notify');
const { asyncHandler, badRequest, forbidden, notFound, conflict } = require('../util');

const router = express.Router();

function canView(order, user) {
  if (!order || !user) return false;
  if (order.customer_id === user.id) return true;
  if (order.courier_id === user.id) return true;
  return session.isStaff(user);
}

async function loadAuthorized(req, res, next, id) {
  const order = await ordersService.findOrder(id);
  if (!order) return next(notFound('Order not found', 'ORDER_NOT_FOUND'));
  if (!canView(order, req.user)) return next(forbidden('Bu buyurtma sizga tegishli emas', 'ORDER_FORBIDDEN'));
  return order;
}

router.post('/', session.requireAuth, asyncHandler(async (req, res) => {
  let items = Array.isArray(req.body.items) ? req.body.items : null;

  if (!items || !items.length) {
    const cart = await cartService.resolveCart(req, res);
    const loaded = await cartService.loadCart(cart.id);
    items = loaded.items.map((item) => ({
      product_id: item.product_id,
      quantity: item.quantity,
      options: item.options.map((option) => option.id)
    }));
    if (!items.length) throw badRequest('Savat bo\'sh', 'EMPTY_CART');
  }

  const order = await ordersService.createOrder({
    user: req.user,
    payload: {
      ...req.body,
      items,
      customer_name: req.body.customer_name || req.user.full_name,
      phone: req.body.phone || req.user.phone
    }
  });

  // The cart has become an order.
  const cart = await db.one('SELECT id FROM carts WHERE user_id = $1', [req.user.id]);
  if (cart) await cartService.clearCart(cart.id);

  res.status(201).json({ ok: true, order });
}));

router.get('/', session.requireAuth, asyncHandler(async (req, res) => {
  const limit = Math.min(100, Number(req.query.limit) || 30);
  const conditions = ['o.customer_id = $1'];
  const values = [req.user.id];
  if (req.query.status === 'active') {
    conditions.push(`o.status NOT IN ('DELIVERED','CANCELLED')`);
  } else if (req.query.status === 'finished') {
    conditions.push(`o.status IN ('DELIVERED','CANCELLED')`);
  }
  values.push(limit);
  const rows = await db.many(
    `SELECT o.*, cp.rating AS courier_rating, u.full_name AS courier_name
       FROM orders o
       LEFT JOIN courier_profiles cp ON cp.user_id = o.courier_id
       LEFT JOIN users u ON u.id = o.courier_id
      WHERE ${conditions.join(' AND ')}
      ORDER BY o.created_at DESC
      LIMIT $${values.length}`,
    values
  );
  const orders = [];
  for (const row of rows) {
    const order = ordersService.publicOrder(row, req.user);
    order.items = await db.many('SELECT * FROM order_items WHERE order_id = $1', [row.id]);
    orders.push(order);
  }
  res.json({ orders });
}));

router.get('/:id', session.requireAuth, asyncHandler(async (req, res, next) => {
  const order = await loadAuthorized(req, res, next, req.params.id);
  if (!order) return;
  res.json({ order: ordersService.publicOrder(order, req.user) });
}));

router.get('/:id/tracking', session.requireAuth, asyncHandler(async (req, res, next) => {
  const order = await loadAuthorized(req, res, next, req.params.id);
  if (!order) return;
  const payload = await ordersService.trackingPayload(order, req.user);
  const conversation = await db.one(
    `SELECT id, status FROM chat_conversations WHERE order_id = $1`,
    [order.id]
  );
  payload.chat = conversation ? { conversation_id: conversation.id, status: conversation.status } : null;
  payload.review = await db.one('SELECT rating, comment, created_at FROM reviews WHERE order_id = $1', [order.id]);
  payload.latest_events = await db.many(
    `SELECT type, payload, created_at FROM order_events WHERE order_id = $1 ORDER BY created_at DESC LIMIT 10`,
    [order.id]
  );
  res.json({ order: payload });
}));

router.post('/:id/cancel', session.requireAuth, asyncHandler(async (req, res, next) => {
  const order = await loadAuthorized(req, res, next, req.params.id);
  if (!order) return;
  if (order.customer_id !== req.user.id) throw forbidden();
  if (!['NEW', 'ACCEPTED'].includes(order.status)) {
    throw conflict('Buyurtma tayyorlanmoqda, bekor qilib bo\'lmaydi', 'CANNOT_CANCEL');
  }

  await db.withTransaction(async (client) => {
    const locked = await client.query('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [order.id]);
    if (!['NEW', 'ACCEPTED'].includes(locked.rows[0].status)) {
      throw conflict('Buyurtma holati o\'zgargan', 'CANNOT_CANCEL');
    }
    await client.query(
      `UPDATE orders SET status = 'CANCELLED', cancelled_at = now(), cancel_reason = $2, updated_at = now()
        WHERE id = $1`,
      [order.id, req.body.reason || 'customer_cancelled']
    );
    await ordersService.recordHistory(client, order.id, 'CANCELLED', req.user.id, req.body.reason || 'Mijoz bekor qildi');
    await ordersService.recordEvent(client, order.id, 'ORDER_CANCELLED', req.user.id, { reason: req.body.reason || 'customer_cancelled' });
  });

  await ordersService.broadcastOrder(order.id, 'ORDER_CANCELLED', { reason: 'customer_cancelled' });
  notify.notifyRole('chef', {
    type: 'ORDER_CANCELLED',
    title: `Buyurtma bekor qilindi ${order.order_number}`,
    body: 'Mijoz buyurtmani bekor qildi',
    data: { order_id: order.id },
    sound: true
  }).catch(() => {});

  res.json({ ok: true });
}));

router.post('/:id/review', session.requireAuth, asyncHandler(async (req, res, next) => {
  const order = await loadAuthorized(req, res, next, req.params.id);
  if (!order) return;
  if (order.customer_id !== req.user.id) throw forbidden();
  if (order.status !== 'DELIVERED') throw conflict('Buyurtma hali yetkazilmagan', 'ORDER_NOT_DELIVERED');

  const rating = Number(req.body.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    throw badRequest('Baho 1 dan 5 gacha bo\'lishi kerak', 'INVALID_RATING');
  }
  const comment = req.body.comment ? String(req.body.comment).slice(0, 1000) : null;

  const review = await db.one(
    `INSERT INTO reviews (order_id, customer_id, courier_id, rating, comment)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (order_id) DO UPDATE SET rating = EXCLUDED.rating, comment = EXCLUDED.comment
     RETURNING *`,
    [order.id, req.user.id, order.courier_id, rating, comment]
  );

  if (order.courier_id) {
    await db.query(
      `UPDATE courier_profiles cp
          SET rating = COALESCE((SELECT round(avg(rating)::numeric, 1) FROM reviews WHERE courier_id = $1), cp.rating)
        WHERE cp.user_id = $1`,
      [order.courier_id]
    );
  }

  res.status(201).json({ ok: true, review });
}));

module.exports = router;
