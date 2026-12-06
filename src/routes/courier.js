'use strict';

const express = require('express');
const db = require('../db');
const session = require('../session');
const ordersService = require('../services/orders');
const dispatch = require('../services/dispatch');
const settingsService = require('../services/settings');
const realtime = require('../realtime');
const notify = require('../services/notify');
const { asyncHandler, conflict, notFound, forbidden, badRequest, haversineKm, num } = require('../util');

const router = express.Router();

router.use(session.requireAuth, session.requireRole('courier', 'admin', 'super_admin'));

async function profileFor(userId) {
  const profile = await db.one(
    `SELECT cp.*, u.full_name, u.phone, u.photo_url, u.status AS user_status
       FROM courier_profiles cp JOIN users u ON u.id = cp.user_id
      WHERE cp.user_id = $1`,
    [userId]
  );
  if (!profile) throw notFound('Courier profile not found', 'COURIER_NOT_FOUND');
  return profile;
}

async function activeAssignment(userId) {
  return db.one(
    `SELECT o.* FROM courier_assignments ca
       JOIN orders o ON o.id = ca.order_id
      WHERE ca.courier_id = $1 AND ca.status = 'active'
      LIMIT 1`,
    [userId]
  );
}

router.get('/me', asyncHandler(async (req, res) => {
  const profile = await profileFor(req.user.id);
  const active = await activeAssignment(req.user.id);

  const stats = await db.one(
    `SELECT
       count(*) FILTER (WHERE status = 'DELIVERED' AND delivered_at > CURRENT_DATE)::int AS today,
       count(*) FILTER (WHERE status = 'DELIVERED' AND delivered_at > now() - interval '7 days')::int AS week,
       count(*) FILTER (WHERE status = 'DELIVERED')::int AS total,
       COALESCE(sum(total) FILTER (WHERE status = 'DELIVERED' AND delivered_at > CURRENT_DATE), 0)::int AS today_value
     FROM orders WHERE courier_id = $1`,
    [req.user.id]
  );

  let activeOrder = null;
  if (active) {
    const full = await ordersService.findOrder(active.id);
    activeOrder = ordersService.publicOrder(full, req.user);
    activeOrder.pickup_confirmed = Boolean(full.pickup_confirmed_at);
  }

  const offers = await db.many(
    `SELECT d.order_id, d.expires_at, d.distance_km, o.order_number, o.total, o.address
       FROM courier_dispatch_requests d
       JOIN courier_profiles cp ON cp.id = d.courier_id
       JOIN orders o ON o.id = d.order_id
      WHERE cp.user_id = $1 AND d.status = 'pending' AND d.expires_at > now()
      ORDER BY d.created_at DESC`,
    [req.user.id]
  );

  res.json({
    profile,
    active_order: activeOrder,
    offers,
    stats,
    settings: await settingsService.getSettings()
  });
}));

router.post('/status', asyncHandler(async (req, res) => {
  const status = String(req.body.status || '');
  if (!['online', 'offline', 'busy'].includes(status)) throw badRequest('Invalid status', 'INVALID_STATUS');
  const profile = await profileFor(req.user.id);
  if (!profile.is_approved) throw forbidden('Kuryer tasdiqlanmagan', 'COURIER_NOT_APPROVED');

  const active = await activeAssignment(req.user.id);
  if (status === 'offline' && active) {
    throw conflict('Faol yetkazib berish bor. Avval uni yakunlang.', 'ACTIVE_DELIVERY');
  }
  if (status === 'busy' && !active) {
    throw conflict('Faol yetkazib berish yo\'q', 'NO_ACTIVE_DELIVERY');
  }

  const updated = await db.one(
    `UPDATE courier_profiles
        SET status = $2, last_heartbeat_at = now(),
            current_lat = COALESCE($3, current_lat), current_lng = COALESCE($4, current_lng),
            location_updated_at = CASE WHEN $3::numeric IS NULL THEN location_updated_at ELSE now() END
      WHERE user_id = $1 RETURNING *`,
    [req.user.id, status, num(req.body.lat), num(req.body.lng)]
  );
  await db.query(
    `INSERT INTO courier_availability (courier_id, status, reason) VALUES ($1, $2, $3)`,
    [profile.id, status, 'manual']
  );
  realtime.emitToAdmins('COURIER_STATUS_CHANGED', {
    courier_id: req.user.id,
    full_name: profile.full_name,
    status
  });
  res.json({ ok: true, profile: updated });
}));

router.post('/offers/:orderId/accept', asyncHandler(async (req, res) => {
  const result = await dispatch.acceptOffer(req.params.orderId, req.user.id);
  res.json(result);
}));

router.post('/offers/:orderId/decline', asyncHandler(async (req, res) => {
  const result = await dispatch.declineOffer(req.params.orderId, req.user.id);
  res.json(result);
}));

async function courierOrder(req) {
  const order = await ordersService.findOrder(req.params.id);
  if (!order) throw notFound('Order not found', 'ORDER_NOT_FOUND');
  if (order.courier_id !== req.user.id && !['admin', 'super_admin'].includes(req.user.role)) {
    throw forbidden('Bu buyurtma sizga biriktirilmagan', 'NOT_YOUR_ORDER');
  }
  return order;
}

router.post('/orders/:id/at-restaurant', asyncHandler(async (req, res) => {
  const order = await courierOrder(req);
  if (order.status !== 'COURIER_ASSIGNED') throw conflict('Holat mos emas', 'INVALID_STATUS');

  await db.withTransaction(async (client) => {
    await client.query(
      `UPDATE orders SET status = 'AT_RESTAURANT', at_restaurant_at = now(), updated_at = now()
        WHERE id = $1 AND status = 'COURIER_ASSIGNED'`,
      [order.id]
    );
    await ordersService.recordHistory(client, order.id, 'AT_RESTAURANT', req.user.id, 'Kuryer restoranga yetib keldi');
    await ordersService.recordEvent(client, order.id, 'COURIER_AT_RESTAURANT', req.user.id, {});
  });

  await ordersService.broadcastOrder(order.id, 'COURIER_AT_RESTAURANT', {});
  notify.notifyRole('chef', {
    type: 'COURIER_ARRIVED_RESTAURANT',
    title: `Kuryer restoranda - ${order.order_number}`,
    body: 'Taomni kuryerga topshirishni tasdiqlang',
    data: { order_id: order.id },
    sound: true
  }).catch(() => {});
  res.json({ ok: true });
}));

router.post('/orders/:id/picked-up', asyncHandler(async (req, res) => {
  const order = await courierOrder(req);
  if (order.status !== 'AT_RESTAURANT') throw conflict('Holat mos emas', 'INVALID_STATUS');
  if (!order.pickup_confirmed_at) {
    throw conflict('Oshxona topshirishni tasdiqlamagan', 'PICKUP_NOT_CONFIRMED');
  }

  await db.withTransaction(async (client) => {
    await client.query(
      `UPDATE orders SET status = 'PICKED_UP', picked_up_at = now(), updated_at = now()
        WHERE id = $1 AND status = 'AT_RESTAURANT'`,
      [order.id]
    );
    await ordersService.recordHistory(client, order.id, 'PICKED_UP', req.user.id, 'Kuryer taomni oldi');
    await ordersService.recordEvent(client, order.id, 'ORDER_PICKED_UP', req.user.id, {});
  });

  await ordersService.broadcastOrder(order.id, 'ORDER_PICKED_UP', {});
  if (order.customer_id) {
    await notify.notifyUser(order.customer_id, {
      type: 'ORDER_PICKED_UP',
      title: 'Kuryer yo\'lda',
      body: `${order.order_number} - kuryer taomni olib yo'lga chiqdi`,
      data: { order_id: order.id }
    }).catch(() => {});
  }
  res.json({ ok: true });
}));

router.post('/orders/:id/arrived', asyncHandler(async (req, res) => {
  const order = await courierOrder(req);
  if (order.status !== 'PICKED_UP') throw conflict('Holat mos emas', 'INVALID_STATUS');

  const settings = await settingsService.getSettings();
  const radius = Number(settings.arrival_radius_meters) || 500;
  const lat = num(req.body.lat);
  const lng = num(req.body.lng);
  const accuracy = num(req.body.accuracy);

  let distance = null;
  let override = false;

  if (order.lat && order.lng && lat !== null && lng !== null) {
    distance = haversineKm(lat, lng, order.lat, order.lng);
    const within = distance !== null && distance * 1000 <= radius;
    const poorAccuracy = accuracy !== null && accuracy > 150 && distance !== null && distance * 1000 <= radius * 2;
    const staffOverride = ['admin', 'super_admin', 'manager'].includes(req.user.role);
    if (!within && !poorAccuracy && !staffOverride) {
      throw conflict(
        `Manzilga ${Math.round(distance * 1000)} m qoldi. Yaqinlashib qayta urinib ko'ring.`,
        'TOO_FAR',
        { distance_m: Math.round(distance * 1000), radius_m: radius }
      );
    }
    override = !within;
  }

  await db.withTransaction(async (client) => {
    await client.query(
      `UPDATE orders SET status = 'ARRIVED', arrived_at = now(), updated_at = now()
        WHERE id = $1 AND status = 'PICKED_UP'`,
      [order.id]
    );
    await client.query(
      `INSERT INTO order_events (order_id, type, actor_id, payload)
       VALUES ($1, 'COURIER_ARRIVED', $2, $3)`,
      [order.id, req.user.id, JSON.stringify({
        lat, lng, accuracy,
        distance_m: distance === null ? null : Math.round(distance * 1000),
        manual_override: override
      })]
    );
    await ordersService.recordHistory(client, order.id, 'ARRIVED', req.user.id, 'Kuryer manzilga yetib keldi');
  });

  await ordersService.broadcastOrder(order.id, 'COURIER_ARRIVED', {});
  if (order.customer_id) {
    await notify.notifyUser(order.customer_id, {
      type: 'COURIER_ARRIVED',
      title: 'Kuryer manzilingizga yetib keldi',
      body: `${order.order_number} - kuryer sizni kutmoqda`,
      data: { order_id: order.id },
      sound: true
    }).catch(() => {});
  }
  res.json({ ok: true, distance_m: distance === null ? null : Math.round(distance * 1000), override });
}));

router.post('/orders/:id/delivered', asyncHandler(async (req, res) => {
  const order = await courierOrder(req);
  if (order.status !== 'ARRIVED') throw conflict('Avval "YETIB KELDIM" tugmasini bosing', 'INVALID_STATUS');

  await db.withTransaction(async (client) => {
    const updated = await client.query(
      `UPDATE orders
          SET status = 'DELIVERED', delivered_at = now(), updated_at = now(),
              payment_status = CASE WHEN payment_method = 'cash' THEN 'paid' ELSE payment_status END
        WHERE id = $1 AND status = 'ARRIVED'
        RETURNING *`,
      [order.id]
    );
    if (!updated.rowCount) throw conflict('Holat o\'zgargan', 'INVALID_STATUS');

    await client.query(
      `UPDATE courier_assignments SET status = 'completed', ended_at = now()
        WHERE order_id = $1 AND status = 'active'`,
      [order.id]
    );
    await client.query(
      `UPDATE courier_profiles
          SET status = 'online', completed_deliveries = completed_deliveries + 1
        WHERE user_id = $1`,
      [req.user.id]
    );
    await client.query(
      `UPDATE payments SET status = 'paid', updated_at = now()
        WHERE order_id = $1 AND provider = 'cash' AND status <> 'paid'`,
      [order.id]
    );
    await ordersService.recordHistory(client, order.id, 'DELIVERED', req.user.id, 'Buyurtma topshirildi');
    await ordersService.recordEvent(client, order.id, 'ORDER_DELIVERED', req.user.id, {});
  });

  await ordersService.broadcastOrder(order.id, 'ORDER_DELIVERED', {});
  if (order.customer_id) {
    await notify.notifyUser(order.customer_id, {
      type: 'ORDER_DELIVERED',
      title: 'Buyurtmangiz yetkazildi',
      body: 'Xizmatimizni baholang - fikringiz biz uchun muhim',
      data: { order_id: order.id, review: true },
      sound: true
    }).catch(() => {});
  }
  realtime.emitToAdmins('ORDER_DELIVERED', { order_id: order.id, total: order.total });
  res.json({ ok: true });
}));

router.get('/orders', asyncHandler(async (req, res) => {
  const limit = Math.min(100, Number(req.query.limit) || 30);
  const rows = await db.many(
    `SELECT * FROM orders WHERE courier_id = $1 ORDER BY created_at DESC LIMIT $2`,
    [req.user.id, limit]
  );
  const orders = [];
  for (const row of rows) {
    const order = ordersService.publicOrder(row, req.user);
    order.items = await db.many('SELECT name_uz, quantity FROM order_items WHERE order_id = $1', [row.id]);
    orders.push(order);
  }
  res.json({ orders });
}));

module.exports = router;
