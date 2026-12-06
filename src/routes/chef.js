'use strict';

const express = require('express');
const db = require('../db');
const session = require('../session');
const ordersService = require('../services/orders');
const dispatch = require('../services/dispatch');
const realtime = require('../realtime');
const notify = require('../services/notify');
const { asyncHandler, conflict, notFound, forbidden } = require('../util');

const router = express.Router();

router.use(session.requireAuth, session.requireRole('chef', 'admin', 'super_admin', 'manager'));

const KITCHEN_STATUSES = ['NEW', 'ACCEPTED', 'COOKING', 'READY', 'READY_FOR_PICKUP', 'AT_RESTAURANT'];

router.get('/orders', asyncHandler(async (req, res) => {
  const rows = await db.many(
    `SELECT o.*, u.full_name AS customer_full_name, u.phone AS customer_phone,
            cu.full_name AS courier_name, cu.phone AS courier_phone
       FROM orders o
       LEFT JOIN users u ON u.id = o.customer_id
       LEFT JOIN users cu ON cu.id = o.courier_id
      WHERE o.status = ANY($1::text[])
      ORDER BY o.created_at ASC`,
    [KITCHEN_STATUSES]
  );

  const orders = [];
  for (const row of rows) {
    const order = ordersService.publicOrder(row, { id: null, role: 'chef' });
    order.items = await db.many('SELECT * FROM order_items WHERE order_id = $1 ORDER BY id', [row.id]);
    order.customer_phone = row.phone || row.customer_phone;
    order.customer_full_name = row.customer_name || row.customer_full_name;
    order.courier_name = row.courier_name;
    orders.push(order);
  }

  const counts = await db.one(
    `SELECT
       count(*) FILTER (WHERE status = 'NEW')::int AS new_orders,
       count(*) FILTER (WHERE status = 'ACCEPTED')::int AS accepted,
       count(*) FILTER (WHERE status = 'COOKING')::int AS cooking,
       count(*) FILTER (WHERE status = 'READY')::int AS ready,
       count(*) FILTER (WHERE status = 'READY_FOR_PICKUP')::int AS waiting_courier,
       count(*) FILTER (WHERE status = 'AT_RESTAURANT')::int AS at_restaurant,
       count(*) FILTER (WHERE status NOT IN ('DELIVERED','CANCELLED') AND created_at > now() - interval '24 hours')::int AS today_active,
       count(*) FILTER (WHERE status = 'DELIVERED' AND delivered_at > CURRENT_DATE)::int AS delivered_today
     FROM orders`
  );

  const couriers = await db.many(
    `SELECT cp.user_id, cp.status, u.full_name
       FROM courier_profiles cp JOIN users u ON u.id = cp.user_id
      WHERE cp.is_approved = true ORDER BY cp.status`
  );

  res.json({ orders, counts, couriers });
}));

async function loadOrder(id) {
  const order = await ordersService.findOrder(id);
  if (!order) throw notFound('Order not found', 'ORDER_NOT_FOUND');
  return order;
}

async function notifyCustomer(orderId, title, body, type = 'ORDER_STATUS') {
  const order = await db.one('SELECT customer_id, order_number FROM orders WHERE id = $1', [orderId]);
  if (order && order.customer_id) {
    await notify.notifyUser(order.customer_id, {
      type,
      title,
      body: body || order.order_number,
      data: { order_id: orderId }
    });
  }
}

router.post('/orders/:id/accept', asyncHandler(async (req, res) => {
  const id = req.params.id;

  const updated = await db.withTransaction(async (client) => {
    const result = await client.query('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [id]);
    const order = result.rows[0];
    if (!order) throw notFound('Order not found', 'ORDER_NOT_FOUND');
    if (order.status !== 'NEW') throw conflict('Buyurtma allaqachon qabul qilingan', 'INVALID_STATUS');

    await client.query(
      `UPDATE orders SET status = 'ACCEPTED', accepted_at = now(), updated_at = now() WHERE id = $1`,
      [id]
    );
    await ordersService.recordHistory(client, id, 'ACCEPTED', req.user.id, 'Oshpaz qabul qildi');
    await ordersService.recordEvent(client, id, 'ORDER_ACCEPTED', req.user.id, {});

    // Consume recipe ingredients for this order.
    const items = await client.query('SELECT product_id, quantity FROM order_items WHERE order_id = $1', [id]);
    for (const item of items.rows) {
      if (!item.product_id) continue;
      const recipes = await client.query(
        'SELECT ingredient_id, quantity FROM product_recipes WHERE product_id = $1',
        [item.product_id]
      );
      for (const recipe of recipes.rows) {
        const delta = Number(recipe.quantity) * item.quantity;
        await client.query(
          'UPDATE ingredients SET stock = stock - $2, updated_at = now() WHERE id = $1',
          [recipe.ingredient_id, delta]
        );
        await client.query(
          `INSERT INTO inventory_movements (ingredient_id, delta, reason, order_id, created_by)
           VALUES ($1, $2, 'order_consumption', $3, $4)`,
          [recipe.ingredient_id, -delta, id, req.user.id]
        );
      }
    }
    return order;
  });

  await ordersService.broadcastOrder(id, 'ORDER_ACCEPTED', {});
  await notifyCustomer(id, `Buyurtma qabul qilindi ${updated.order_number}`, 'Oshxona buyurtmangizni qabul qildi');

  const lowStock = await db.many(
    'SELECT id, name_uz, stock, low_stock_threshold FROM ingredients WHERE stock <= low_stock_threshold'
  );
  if (lowStock.length) {
    notify.notifyStaff({
      type: 'LOW_STOCK',
      title: 'Omborda kam qoldi',
      body: lowStock.map((row) => `${row.name_uz} (${row.stock})`).join(', '),
      data: { ingredients: lowStock.map((row) => row.id) }
    }).catch(() => {});
  }

  res.json({ ok: true });
}));

router.post('/orders/:id/cooking', asyncHandler(async (req, res) => {
  await loadOrder(req.params.id);
  await db.withTransaction(async (client) => {
    const result = await client.query('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [req.params.id]);
    const order = result.rows[0];
    if (!['ACCEPTED', 'NEW'].includes(order.status)) throw conflict('Holat mos emas', 'INVALID_STATUS');
    await client.query(
      `UPDATE orders SET status = 'COOKING', cooking_at = now(), accepted_at = COALESCE(accepted_at, now()), updated_at = now()
        WHERE id = $1`,
      [req.params.id]
    );
    await ordersService.recordHistory(client, req.params.id, 'COOKING', req.user.id, 'Tayyorlash boshlandi');
    await ordersService.recordEvent(client, req.params.id, 'ORDER_COOKING', req.user.id, {});
  });
  await ordersService.broadcastOrder(req.params.id, 'ORDER_COOKING', {});
  await notifyCustomer(req.params.id, 'Buyurtmangiz tayyorlanmoqda', 'Oshpaz tayyorlashni boshladi');
  res.json({ ok: true });
}));

router.post('/orders/:id/ready', asyncHandler(async (req, res) => {
  const order = await loadOrder(req.params.id);
  if (['NEW', 'ACCEPTED'].includes(order.status)) throw conflict('Avval buyurtmani qabul qiling', 'INVALID_STATUS');
  await db.withTransaction(async (client) => {
    const result = await client.query('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [req.params.id]);
    const current = result.rows[0];
    if (!['COOKING', 'READY'].includes(current.status)) throw conflict('Holat mos emas', 'INVALID_STATUS');
    await client.query(
      `UPDATE orders SET status = 'READY', ready_at = now(), updated_at = now() WHERE id = $1`,
      [req.params.id]
    );
    await ordersService.recordHistory(client, req.params.id, 'READY', req.user.id, 'Taom tayyor');
    await ordersService.recordEvent(client, req.params.id, 'ORDER_READY', req.user.id, {});
  });
  await ordersService.broadcastOrder(req.params.id, 'ORDER_READY', {});
  await notifyCustomer(req.params.id, 'Buyurtmangiz tayyor', 'Kuryer biriktirilishini kuting');
  res.json({ ok: true });
}));

/** KURYERGA TOPSHIRISH - starts the real dispatch workflow. */
router.post('/orders/:id/handover', asyncHandler(async (req, res) => {
  const order = await loadOrder(req.params.id);
  if (!['READY', 'READY_FOR_PICKUP'].includes(order.status)) {
    throw conflict('Buyurtma hali tayyor emas', 'INVALID_STATUS');
  }
  const result = await dispatch.startDispatch(req.params.id, { actorId: req.user.id });
  res.json(result);
}));

/** Chef confirms the food was physically handed to the courier. */
router.post('/orders/:id/confirm-pickup', asyncHandler(async (req, res) => {
  const order = await loadOrder(req.params.id);
  if (!order.courier_id) throw conflict('Kuryer biriktirilmagan', 'NO_COURIER');
  if (!['AT_RESTAURANT', 'COURIER_ASSIGNED'].includes(order.status)) {
    throw conflict('Kuryer hali restoranga yetib kelmagan', 'INVALID_STATUS');
  }

  await db.withTransaction(async (client) => {
    const result = await client.query('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [req.params.id]);
    if (!['AT_RESTAURANT', 'COURIER_ASSIGNED'].includes(result.rows[0].status)) {
      throw conflict('Holat o\'zgargan', 'INVALID_STATUS');
    }
    await client.query(
      `UPDATE orders SET pickup_confirmed_at = now(), updated_at = now() WHERE id = $1`,
      [req.params.id]
    );
    await ordersService.recordHistory(client, req.params.id, 'PICKUP_CONFIRMED', req.user.id, 'Oshxona taomni kuryerga topshirdi');
    await ordersService.recordEvent(client, req.params.id, 'PICKUP_CONFIRMED', req.user.id, {});
  });

  realtime.emitToUser(order.courier_id, 'PICKUP_CONFIRMED', { order_id: req.params.id });
  await ordersService.broadcastOrder(req.params.id, 'PICKUP_CONFIRMED', {});
  notify.notifyUser(order.courier_id, {
    type: 'PICKUP_CONFIRMED',
    title: 'Taom topshirildi',
    body: `${order.order_number} - buyurtmani olib ketishingiz mumkin`,
    data: { order_id: req.params.id }
  }).catch(() => {});
  res.json({ ok: true });
}));

module.exports = router;
