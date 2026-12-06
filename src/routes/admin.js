'use strict';

const express = require('express');
const path = require('path');
const fs = require('fs');
const multer = require('multer');

const db = require('../db');
const session = require('../session');
const security = require('../security');
const dispatch = require('../services/dispatch');
const settingsService = require('../services/settings');
const ordersService = require('../services/orders');
const realtime = require('../realtime');
const { asyncHandler, badRequest, notFound, conflict, forbidden } = require('../util');

const router = express.Router();

router.use(session.requireAuth, session.requireRole('super_admin', 'admin', 'manager'));

function audit(req, action, entity, entityId, meta = {}) {
  db.query(
    `INSERT INTO audit_logs (user_id, action, entity, entity_id, ip, user_agent, meta)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [req.user.id, action, entity, entityId ? String(entityId) : null, req.ip,
      (req.headers['user-agent'] || '').slice(0, 250), meta]
  ).catch(() => {});
}

function intOrNull(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.round(parsed) : null;
}

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------
router.get('/stats', asyncHandler(async (req, res) => {
  const today = await db.one(
    `SELECT
       count(*) FILTER (WHERE created_at > CURRENT_DATE)::int AS orders_today,
       COALESCE(sum(total) FILTER (WHERE status = 'DELIVERED' AND delivered_at > CURRENT_DATE), 0)::int AS revenue_today,
       count(*) FILTER (WHERE status NOT IN ('DELIVERED','CANCELLED'))::int AS active_orders,
       count(*) FILTER (WHERE status = 'NEW')::int AS new_orders,
       count(*) FILTER (WHERE status = 'READY_FOR_PICKUP' AND courier_id IS NULL)::int AS waiting_courier,
       COALESCE(round(avg(total) FILTER (WHERE status = 'DELIVERED' AND delivered_at > now() - interval '30 days'))::int, 0) AS avg_check
     FROM orders`
  );
  const totals = await db.one(
    `SELECT
       (SELECT count(*)::int FROM users u JOIN roles r ON r.id = u.role_id WHERE r.code = 'customer') AS customers,
       (SELECT count(*)::int FROM courier_profiles WHERE status = 'online') AS couriers_online,
       (SELECT count(*)::int FROM courier_profiles WHERE is_approved) AS couriers_total,
       (SELECT count(*)::int FROM ingredients WHERE stock <= low_stock_threshold) AS low_stock,
       (SELECT count(*)::int FROM orders WHERE status = 'DELIVERED') AS delivered_all,
       (SELECT COALESCE(sum(total),0)::int FROM orders WHERE status = 'DELIVERED') AS revenue_all`
  );
  const series = await db.many(
    `SELECT to_char(d.day, 'YYYY-MM-DD') AS day,
            COALESCE(count(o.id), 0)::int AS orders,
            COALESCE(sum(o.total) FILTER (WHERE o.status = 'DELIVERED'), 0)::int AS revenue
       FROM generate_series(CURRENT_DATE - interval '6 days', CURRENT_DATE, interval '1 day') AS d(day)
       LEFT JOIN orders o ON o.created_at::date = d.day
      GROUP BY d.day ORDER BY d.day`
  );
  const topProducts = await db.many(
    `SELECT oi.name_uz, sum(oi.quantity)::int AS sold, sum(oi.line_total)::int AS revenue
       FROM order_items oi JOIN orders o ON o.id = oi.order_id
      WHERE o.status = 'DELIVERED'
      GROUP BY oi.name_uz ORDER BY sold DESC LIMIT 6`
  );
  const recent = await db.many(
    `SELECT o.id, o.order_number, o.status, o.total, o.payment_method, o.created_at, u.full_name AS customer
       FROM orders o LEFT JOIN users u ON u.id = o.customer_id
      ORDER BY o.created_at DESC LIMIT 8`
  );
  res.json({ today, totals, series, topProducts, recent });
}));

// ---------------------------------------------------------------------------
// Orders & dispatch monitor
// ---------------------------------------------------------------------------
router.get('/orders', asyncHandler(async (req, res) => {
  const values = [];
  const conditions = [];
  if (req.query.status) {
    values.push(String(req.query.status).split(','));
    conditions.push(`o.status = ANY($${values.length}::text[])`);
  }
  if (req.query.search) {
    values.push(`%${String(req.query.search).toLowerCase()}%`);
    conditions.push(`(lower(o.order_number) LIKE $${values.length} OR lower(o.customer_name) LIKE $${values.length} OR o.phone LIKE $${values.length})`);
  }
  values.push(Math.min(200, Number(req.query.limit) || 50));
  const rows = await db.many(
    `SELECT o.*, u.full_name AS customer_full_name, cu.full_name AS courier_name
       FROM orders o
       LEFT JOIN users u ON u.id = o.customer_id
       LEFT JOIN users cu ON cu.id = o.courier_id
      ${conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''}
      ORDER BY o.created_at DESC
      LIMIT $${values.length}`,
    values
  );
  res.json({ orders: rows });
}));

router.get('/orders/:id', asyncHandler(async (req, res) => {
  const order = await ordersService.findOrder(req.params.id);
  if (!order) throw notFound('Order not found', 'ORDER_NOT_FOUND');
  const assignments = await db.many(
    `SELECT ca.*, u.full_name AS courier_name
       FROM courier_assignments ca JOIN users u ON u.id = ca.courier_id
      WHERE ca.order_id = $1 ORDER BY ca.started_at DESC`,
    [order.id]
  );
  res.json({
    order: { ...ordersService.publicOrder(order, { id: req.user.id, role: 'admin' }), assignments }
  });
}));

router.post('/orders/:id/cancel', asyncHandler(async (req, res) => {
  const order = await ordersService.findOrder(req.params.id);
  if (!order) throw notFound('Order not found', 'ORDER_NOT_FOUND');
  if (['DELIVERED', 'CANCELLED'].includes(order.status)) throw conflict('Buyurtma yakunlangan', 'ORDER_FINISHED');

  await db.withTransaction(async (client) => {
    const locked = await client.query('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [order.id]);
    if (['DELIVERED', 'CANCELLED'].includes(locked.rows[0].status)) throw conflict('Buyurtma yakunlangan', 'ORDER_FINISHED');
    await client.query(
      `UPDATE orders SET status = 'CANCELLED', cancelled_at = now(), cancel_reason = $2, updated_at = now() WHERE id = $1`,
      [order.id, req.body.reason || 'admin_cancelled']
    );
    await client.query(
      `UPDATE courier_assignments SET status = 'cancelled', ended_at = now(), ended_reason = 'order_cancelled'
        WHERE order_id = $1 AND status = 'active'`,
      [order.id]
    );
    if (order.courier_id) {
      await client.query("UPDATE courier_profiles SET status = 'online' WHERE user_id = $1", [order.courier_id]);
    }
    await ordersService.recordHistory(client, order.id, 'CANCELLED', req.user.id, req.body.reason || 'Administrator bekor qildi');
    await ordersService.recordEvent(client, order.id, 'ORDER_CANCELLED', req.user.id, { reason: req.body.reason });
  });

  await ordersService.broadcastOrder(order.id, 'ORDER_CANCELLED', { reason: 'admin_cancelled' });
  audit(req, 'order_cancelled', 'orders', order.id, { reason: req.body.reason });
  res.json({ ok: true });
}));

router.post('/orders/:id/assign', asyncHandler(async (req, res) => {
  const courierUserId = req.body.courier_id;
  if (!courierUserId) throw badRequest('courier_id is required', 'COURIER_REQUIRED');
  const result = await dispatch.assignManual(req.params.id, courierUserId, req.user.id);
  audit(req, 'order_assigned_manual', 'orders', req.params.id, { courier_id: courierUserId });
  res.json(result);
}));

router.post('/orders/:id/unassign', asyncHandler(async (req, res) => {
  const result = await dispatch.cancelAssignment(req.params.id, req.user.id, req.body.reason || 'manual_cancel');
  audit(req, 'order_assignment_cancelled', 'orders', req.params.id, {});
  res.json(result);
}));

router.get('/dispatch', asyncHandler(async (req, res) => {
  const waiting = await db.many(
    `SELECT o.id, o.order_number, o.total, o.address, o.created_at, o.handover_at,
            o.status, o.eta_minutes
       FROM orders o
      WHERE o.courier_id IS NULL AND o.status = 'READY_FOR_PICKUP'
      ORDER BY o.handover_at NULLS LAST, o.created_at`
  );
  const offers = await db.many(
    `SELECT d.id, d.order_id, d.wave, d.status, d.distance_km, d.expires_at, d.created_at,
            o.order_number, u.full_name AS courier_name, cp.status AS courier_status
       FROM courier_dispatch_requests d
       JOIN orders o ON o.id = d.order_id
       JOIN courier_profiles cp ON cp.id = d.courier_id
       JOIN users u ON u.id = cp.user_id
      WHERE d.created_at > now() - interval '30 minutes'
      ORDER BY d.created_at DESC
      LIMIT 100`
  );
  const active = await db.many(
    `SELECT o.id, o.order_number, o.status, o.total, o.address, o.assigned_at,
            u.full_name AS courier_name, cp.status AS courier_status,
            cp.current_lat, cp.current_lng, cp.location_updated_at
       FROM orders o
       JOIN users u ON u.id = o.courier_id
       JOIN courier_profiles cp ON cp.user_id = o.courier_id
      WHERE o.status IN ('COURIER_ASSIGNED','AT_RESTAURANT','PICKED_UP','ARRIVED')
      ORDER BY o.assigned_at DESC`
  );
  const online = await db.many(
    `SELECT cp.user_id, cp.status, cp.rating, cp.completed_deliveries, u.full_name, u.phone,
            cp.current_lat, cp.current_lng, cp.last_heartbeat_at,
            (SELECT count(*)::int FROM courier_assignments ca WHERE ca.courier_id = cp.user_id AND ca.status = 'active') AS active_count
       FROM courier_profiles cp JOIN users u ON u.id = cp.user_id
      WHERE cp.is_approved AND u.status = 'active'
      ORDER BY cp.status, u.full_name`
  );
  res.json({ waiting, offers, active, couriers: online });
}));

// ---------------------------------------------------------------------------
// Couriers & customers
// ---------------------------------------------------------------------------
router.get('/couriers', asyncHandler(async (req, res) => {
  const rows = await db.many(
    `SELECT cp.*, u.full_name, u.phone, u.email, u.status AS user_status, u.photo_url, u.created_at,
            (SELECT count(*)::int FROM orders o WHERE o.courier_id = cp.user_id AND o.status = 'DELIVERED') AS delivered,
            (SELECT count(*)::int FROM orders o WHERE o.courier_id = cp.user_id AND o.status IN ('COURIER_ASSIGNED','AT_RESTAURANT','PICKED_UP','ARRIVED')) AS active_orders
       FROM courier_profiles cp JOIN users u ON u.id = cp.user_id
      ORDER BY cp.status, u.created_at DESC`
  );
  res.json({ couriers: rows });
}));

router.get('/couriers/live', asyncHandler(async (req, res) => {
  const rows = await db.many(
    `SELECT cp.user_id, cp.status, cp.current_lat, cp.current_lng, cp.location_updated_at,
            u.full_name, o.id AS order_id, o.order_number, o.lat AS order_lat, o.lng AS order_lng, o.status AS order_status
       FROM courier_profiles cp
       JOIN users u ON u.id = cp.user_id
       LEFT JOIN courier_assignments ca ON ca.courier_id = cp.user_id AND ca.status = 'active'
       LEFT JOIN orders o ON o.id = ca.order_id
      WHERE cp.is_approved AND cp.status IN ('online','busy')`
  );
  res.json({ couriers: rows });
}));

router.post('/couriers/:userId/approve', asyncHandler(async (req, res) => {
  const updated = await db.one(
    `UPDATE courier_profiles SET is_approved = true WHERE user_id = $1 RETURNING *`,
    [req.params.userId]
  );
  if (!updated) throw notFound('Courier not found', 'COURIER_NOT_FOUND');
  await db.query("UPDATE users SET status = 'active' WHERE id = $1 AND status = 'pending'", [req.params.userId]);
  realtime.emitToUser(req.params.userId, 'COURIER_APPROVED', {});
  audit(req, 'courier_approved', 'courier_profiles', req.params.userId);
  res.json({ ok: true, courier: updated });
}));

router.patch('/couriers/:userId', asyncHandler(async (req, res) => {
  const { vehicle_type, plate_number, is_approved, status } = req.body;
  const updated = await db.one(
    `UPDATE courier_profiles
        SET vehicle_type = COALESCE($2, vehicle_type),
            plate_number = COALESCE($3, plate_number),
            is_approved = COALESCE($4, is_approved),
            status = COALESCE($5, status)
      WHERE user_id = $1 RETURNING *`,
    [req.params.userId, vehicle_type || null, plate_number || null,
      typeof is_approved === 'boolean' ? is_approved : null,
      ['online', 'offline', 'busy'].includes(status) ? status : null]
  );
  if (!updated) throw notFound('Courier not found', 'COURIER_NOT_FOUND');
  audit(req, 'courier_updated', 'courier_profiles', req.params.userId, req.body);
  res.json({ ok: true, courier: updated });
}));

router.get('/customers', asyncHandler(async (req, res) => {
  const rows = await db.many(
    `SELECT u.id, u.phone, u.full_name, u.status, u.language, u.created_at, u.last_login_at,
            count(o.id)::int AS orders_count,
            COALESCE(sum(o.total) FILTER (WHERE o.status = 'DELIVERED'), 0)::int AS total_spent,
            max(o.created_at) AS last_order_at
       FROM users u
       JOIN roles r ON r.id = u.role_id
       LEFT JOIN orders o ON o.customer_id = u.id
      WHERE r.code = 'customer'
      GROUP BY u.id
      ORDER BY u.created_at DESC
      LIMIT 200`
  );
  res.json({ customers: rows });
}));

router.patch('/customers/:id/status', asyncHandler(async (req, res) => {
  const status = String(req.body.status || '');
  if (!['active', 'suspended'].includes(status)) throw badRequest('Invalid status', 'INVALID_STATUS');
  const updated = await db.one(
    `UPDATE users SET status = $2, updated_at = now()
      WHERE id = $1 AND role_id = (SELECT id FROM roles WHERE code = 'customer') RETURNING id, status`,
    [req.params.id, status]
  );
  if (!updated) throw notFound('Customer not found', 'CUSTOMER_NOT_FOUND');
  if (status === 'suspended') {
    await db.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [req.params.id]);
  }
  audit(req, 'customer_status_changed', 'users', req.params.id, { status });
  res.json({ ok: true, customer: updated });
}));

// ---------------------------------------------------------------------------
// Employees
// ---------------------------------------------------------------------------
const EMPLOYEE_ROLES = ['manager', 'chef', 'courier', 'admin', 'super_admin'];

router.get('/employees', asyncHandler(async (req, res) => {
  const rows = await db.many(
    `SELECT u.id, u.full_name, u.email, u.phone, u.status, u.created_at, u.last_login_at,
            r.code AS role, e.position, e.hired_at, e.approved_at,
            cp.status AS courier_status, cp.is_approved AS courier_approved
       FROM users u
       JOIN roles r ON r.id = u.role_id
       LEFT JOIN employees e ON e.user_id = u.id
       LEFT JOIN courier_profiles cp ON cp.user_id = u.id
      WHERE r.code = ANY($1::text[])
      ORDER BY u.created_at DESC`,
    [EMPLOYEE_ROLES]
  );
  res.json({ employees: rows });
}));

router.post('/employees', asyncHandler(async (req, res) => {
  const roleCode = String(req.body.role || '');
  if (!EMPLOYEE_ROLES.includes(roleCode)) throw badRequest('Invalid role', 'INVALID_ROLE');
  if (roleCode === 'super_admin' && req.user.role !== 'super_admin') throw forbidden('Faqat super admin yarata oladi');

  const fullName = String(req.body.full_name || '').trim();
  const email = String(req.body.email || '').trim().toLowerCase() || null;
  const phone = security.normalizePhone(req.body.phone);
  const password = String(req.body.password || '');
  if (!fullName) throw badRequest('Ism kiritilishi shart', 'NAME_REQUIRED');
  if (!email && !phone) throw badRequest('Email yoki telefon kerak', 'CONTACT_REQUIRED');
  if (password.length < 8) throw badRequest('Parol kamida 8 belgi', 'WEAK_PASSWORD');

  const role = await db.one('SELECT id FROM roles WHERE code = $1', [roleCode]);
  const passwordHash = await security.hashPassword(password);

  const created = await db.withTransaction(async (client) => {
    const user = await client.query(
      `INSERT INTO users (role_id, phone, email, full_name, password_hash, status)
       VALUES ($1, $2, $3, $4, $5, 'active') RETURNING *`,
      [role.id, phone, email, fullName, passwordHash]
    );
    const row = user.rows[0];
    await client.query(
      `INSERT INTO employees (user_id, position, hired_at, created_by, approved_at)
       VALUES ($1, $2, CURRENT_DATE, $3, now())`,
      [row.id, req.body.position || roleCode, req.user.id]
    );
    if (roleCode === 'courier') {
      await client.query(
        `INSERT INTO courier_profiles (user_id, vehicle_type, plate_number, is_approved)
         VALUES ($1, $2, $3, $4)`,
        [row.id, req.body.vehicle_type || 'bike', req.body.plate_number || null, Boolean(req.body.approved)]
      );
    }
    return row;
  });

  audit(req, 'employee_created', 'users', created.id, { role: roleCode });
  res.status(201).json({ ok: true, employee: { id: created.id, full_name: created.full_name, role: roleCode } });
}));

router.patch('/employees/:id', asyncHandler(async (req, res) => {
  const updated = await db.one(
    `UPDATE users SET status = COALESCE($2, status), full_name = COALESCE($3, full_name), updated_at = now()
      WHERE id = $1 RETURNING id, status, full_name`,
    [req.params.id, ['active', 'suspended', 'pending'].includes(req.body.status) ? req.body.status : null,
      req.body.full_name || null]
  );
  if (!updated) throw notFound('Employee not found', 'EMPLOYEE_NOT_FOUND');
  if (req.body.status === 'suspended') {
    await db.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [req.params.id]);
  }
  audit(req, 'employee_updated', 'users', req.params.id, req.body);
  res.json({ ok: true, employee: updated });
}));

router.post('/employees/:id/reset-password', asyncHandler(async (req, res) => {
  const password = String(req.body.password || '');
  if (password.length < 8) throw badRequest('Parol kamida 8 belgi', 'WEAK_PASSWORD');
  const hash = await security.hashPassword(password);
  const updated = await db.one('UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1 RETURNING id', [req.params.id, hash]);
  if (!updated) throw notFound('Employee not found', 'EMPLOYEE_NOT_FOUND');
  await db.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1', [req.params.id]);
  audit(req, 'employee_password_reset', 'users', req.params.id);
  res.json({ ok: true });
}));

// ---------------------------------------------------------------------------
// Products & categories
// ---------------------------------------------------------------------------
router.get('/products', asyncHandler(async (req, res) => {
  const rows = await db.many(
    `SELECT p.*, c.name_uz AS category_name FROM products p
       LEFT JOIN categories c ON c.id = p.category_id
      ORDER BY p.category_id, p.sort_order, p.id`
  );
  res.json({ products: rows });
}));

router.post('/products', asyncHandler(async (req, res) => {
  const nameUz = String(req.body.name_uz || '').trim();
  if (!nameUz) throw badRequest('name_uz is required', 'NAME_REQUIRED');
  const slug = String(req.body.slug || nameUz.toLowerCase().replace(/[^a-z0-9\u0400-\u04FF]+/gi, '-').replace(/^-|-$/g, ''))
    + '-' + Math.floor(Math.random() * 900 + 100);
  const price = intOrNull(req.body.price);
  if (price === null || price < 0) throw badRequest('price is required', 'PRICE_REQUIRED');

  const oldPrice = intOrNull(req.body.old_price);
  const discount = oldPrice && oldPrice > price ? Math.round(((oldPrice - price) / oldPrice) * 100) : (intOrNull(req.body.discount_percent) || 0);

  const product = await db.one(
    `INSERT INTO products (category_id, slug, name_uz, name_ru, description_uz, description_ru,
       ingredients_uz, ingredients_ru, image_url, price, old_price, discount_percent, rating,
       is_available, is_popular, is_new, prep_minutes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING *`,
    [intOrNull(req.body.category_id), slug, nameUz, req.body.name_ru || nameUz,
      req.body.description_uz || null, req.body.description_ru || null,
      req.body.ingredients_uz || null, req.body.ingredients_ru || null,
      req.body.image_url || null, price, oldPrice, discount,
      req.body.rating || 0, req.body.is_available !== false,
      Boolean(req.body.is_popular), Boolean(req.body.is_new), intOrNull(req.body.prep_minutes) || 15]
  );
  audit(req, 'product_created', 'products', product.id);
  res.status(201).json({ ok: true, product });
}));

router.patch('/products/:id', asyncHandler(async (req, res) => {
  const allowed = ['name_uz', 'name_ru', 'description_uz', 'description_ru', 'ingredients_uz', 'ingredients_ru',
    'image_url', 'price', 'old_price', 'discount_percent', 'rating', 'is_available', 'is_popular',
    'is_new', 'prep_minutes', 'category_id', 'sort_order'];
  const sets = [];
  const values = [req.params.id];
  for (const key of allowed) {
    if (req.body[key] === undefined) continue;
    values.push(req.body[key]);
    sets.push(`${key} = $${values.length}`);
  }
  if (!sets.length) throw badRequest('Nothing to update', 'NO_CHANGES');
  sets.push('updated_at = now()');
  const product = await db.one(
    `UPDATE products SET ${sets.join(', ')} WHERE id = $1 RETURNING *`,
    values
  );
  if (!product) throw notFound('Product not found', 'PRODUCT_NOT_FOUND');
  audit(req, 'product_updated', 'products', req.params.id, req.body);
  res.json({ ok: true, product });
}));

router.delete('/products/:id', asyncHandler(async (req, res) => {
  const deleted = await db.one('UPDATE products SET is_available = false, updated_at = now() WHERE id = $1 RETURNING id', [req.params.id]);
  if (!deleted) throw notFound('Product not found', 'PRODUCT_NOT_FOUND');
  audit(req, 'product_archived', 'products', req.params.id);
  res.json({ ok: true });
}));

router.post('/products/:id/options', asyncHandler(async (req, res) => {
  const option = await db.one(
    `INSERT INTO product_options (product_id, group_name, name_uz, name_ru, price, is_default)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [req.params.id, req.body.group_name || 'extra', req.body.name_uz, req.body.name_ru || req.body.name_uz,
      intOrNull(req.body.price) || 0, Boolean(req.body.is_default)]
  );
  res.status(201).json({ ok: true, option });
}));

router.get('/categories', asyncHandler(async (req, res) => {
  const rows = await db.many('SELECT * FROM categories ORDER BY sort_order, id');
  res.json({ categories: rows });
}));

router.post('/categories', asyncHandler(async (req, res) => {
  const nameUz = String(req.body.name_uz || '').trim();
  if (!nameUz) throw badRequest('name_uz is required', 'NAME_REQUIRED');
  const slug = String(req.body.slug || nameUz.toLowerCase().replace(/[^a-z0-9]+/g, '-')).replace(/^-|-$/g, '')
    || `category-${Date.now()}`;
  const category = await db.one(
    `INSERT INTO categories (slug, name_uz, name_ru, icon, sort_order, is_active)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [slug, nameUz, req.body.name_ru || nameUz, req.body.icon || null, intOrNull(req.body.sort_order) || 0, req.body.is_active !== false]
  );
  res.status(201).json({ ok: true, category });
}));

router.patch('/categories/:id', asyncHandler(async (req, res) => {
  const category = await db.one(
    `UPDATE categories SET name_uz = COALESCE($2, name_uz), name_ru = COALESCE($3, name_ru),
            icon = COALESCE($4, icon), sort_order = COALESCE($5, sort_order), is_active = COALESCE($6, is_active)
      WHERE id = $1 RETURNING *`,
    [req.params.id, req.body.name_uz || null, req.body.name_ru || null, req.body.icon || null,
      intOrNull(req.body.sort_order), typeof req.body.is_active === 'boolean' ? req.body.is_active : null]
  );
  if (!category) throw notFound('Category not found', 'CATEGORY_NOT_FOUND');
  res.json({ ok: true, category });
}));

router.delete('/categories/:id', asyncHandler(async (req, res) => {
  const updated = await db.one('UPDATE categories SET is_active = false WHERE id = $1 RETURNING id', [req.params.id]);
  if (!updated) throw notFound('Category not found', 'CATEGORY_NOT_FOUND');
  res.json({ ok: true });
}));

// ---------------------------------------------------------------------------
// Payments, inventory, promocodes, reviews
// ---------------------------------------------------------------------------
router.get('/payments', asyncHandler(async (req, res) => {
  const rows = await db.many(
    `SELECT p.*, o.order_number, o.customer_name
       FROM payments p JOIN orders o ON o.id = p.order_id
      ORDER BY p.created_at DESC LIMIT 200`
  );
  const summary = await db.one(
    `SELECT COALESCE(sum(amount) FILTER (WHERE status = 'paid'), 0)::int AS paid_total,
            count(*) FILTER (WHERE status = 'paid')::int AS paid_count,
            count(*) FILTER (WHERE status = 'pending')::int AS pending_count
       FROM payments`
  );
  res.json({ payments: rows, summary });
}));

router.get('/transactions', asyncHandler(async (req, res) => {
  const rows = await db.many(
    `SELECT t.*, o.order_number FROM transactions t
       LEFT JOIN orders o ON o.id = t.order_id
      ORDER BY t.created_at DESC LIMIT 200`
  );
  res.json({ transactions: rows });
}));

router.get('/inventory', asyncHandler(async (req, res) => {
  const ingredients = await db.many('SELECT * FROM ingredients ORDER BY name_uz');
  const movements = await db.many(
    `SELECT m.*, i.name_uz AS ingredient_name, u.full_name AS created_by_name
       FROM inventory_movements m
       JOIN ingredients i ON i.id = m.ingredient_id
       LEFT JOIN users u ON u.id = m.created_by
      ORDER BY m.created_at DESC LIMIT 100`
  );
  res.json({ ingredients, movements });
}));

router.post('/inventory', asyncHandler(async (req, res) => {
  const ingredient = await db.one(
    `INSERT INTO ingredients (name_uz, name_ru, unit, stock, low_stock_threshold, cost_per_unit, supplier)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [req.body.name_uz, req.body.name_ru || req.body.name_uz, req.body.unit || 'g',
      Number(req.body.stock) || 0, Number(req.body.low_stock_threshold) || 0,
      Number(req.body.cost_per_unit) || 0, req.body.supplier || null]
  );
  res.status(201).json({ ok: true, ingredient });
}));

router.patch('/inventory/:id', asyncHandler(async (req, res) => {
  const ingredient = await db.one(
    `UPDATE ingredients SET name_uz = COALESCE($2, name_uz), name_ru = COALESCE($3, name_ru),
            unit = COALESCE($4, unit), low_stock_threshold = COALESCE($5, low_stock_threshold),
            cost_per_unit = COALESCE($6, cost_per_unit), supplier = COALESCE($7, supplier), updated_at = now()
      WHERE id = $1 RETURNING *`,
    [req.params.id, req.body.name_uz || null, req.body.name_ru || null, req.body.unit || null,
      req.body.low_stock_threshold !== undefined ? Number(req.body.low_stock_threshold) : null,
      req.body.cost_per_unit !== undefined ? Number(req.body.cost_per_unit) : null,
      req.body.supplier || null]
  );
  if (!ingredient) throw notFound('Ingredient not found', 'INGREDIENT_NOT_FOUND');
  res.json({ ok: true, ingredient });
}));

router.post('/inventory/:id/movement', asyncHandler(async (req, res) => {
  const delta = Number(req.body.delta);
  if (!Number.isFinite(delta) || delta === 0) throw badRequest('delta is required', 'DELTA_REQUIRED');
  const ingredient = await db.one(
    'UPDATE ingredients SET stock = stock + $2, updated_at = now() WHERE id = $1 RETURNING *',
    [req.params.id, delta]
  );
  if (!ingredient) throw notFound('Ingredient not found', 'INGREDIENT_NOT_FOUND');
  await db.query(
    `INSERT INTO inventory_movements (ingredient_id, delta, reason, created_by) VALUES ($1,$2,$3,$4)`,
    [req.params.id, delta, req.body.reason || 'manual_adjustment', req.user.id]
  );
  res.json({ ok: true, ingredient });
}));

router.get('/promocodes', asyncHandler(async (req, res) => {
  const promocodes = await db.many('SELECT * FROM promocodes ORDER BY created_at DESC');
  res.json({ promocodes });
}));

router.post('/promocodes', asyncHandler(async (req, res) => {
  const code = String(req.body.code || '').trim().toUpperCase();
  if (!code) throw badRequest('code is required', 'CODE_REQUIRED');
  const promo = await db.one(
    `INSERT INTO promocodes (code, type, value, min_total, max_uses, valid_to, is_active)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [code, req.body.type === 'fixed' ? 'fixed' : 'percent', intOrNull(req.body.value) || 0,
      intOrNull(req.body.min_total) || 0, intOrNull(req.body.max_uses) || null,
      req.body.valid_to || null, req.body.is_active !== false]
  );
  res.status(201).json({ ok: true, promocode: promo });
}));

router.patch('/promocodes/:id', asyncHandler(async (req, res) => {
  const promo = await db.one(
    `UPDATE promocodes SET is_active = COALESCE($2, is_active), value = COALESCE($3, value),
            max_uses = COALESCE($4, max_uses), valid_to = COALESCE($5, valid_to)
      WHERE id = $1 RETURNING *`,
    [req.params.id, typeof req.body.is_active === 'boolean' ? req.body.is_active : null,
      intOrNull(req.body.value), intOrNull(req.body.max_uses), req.body.valid_to || null]
  );
  if (!promo) throw notFound('Promocode not found', 'PROMO_NOT_FOUND');
  res.json({ ok: true, promocode: promo });
}));

router.get('/reviews', asyncHandler(async (req, res) => {
  const rows = await db.many(
    `SELECT r.*, o.order_number, u.full_name AS customer_name
       FROM reviews r
       LEFT JOIN orders o ON o.id = r.order_id
       LEFT JOIN users u ON u.id = r.customer_id
      ORDER BY r.created_at DESC LIMIT 200`
  );
  res.json({ reviews: rows });
}));

router.patch('/reviews/:id', asyncHandler(async (req, res) => {
  const review = await db.one(
    'UPDATE reviews SET is_published = $2 WHERE id = $1 RETURNING *',
    [req.params.id, Boolean(req.body.is_published)]
  );
  if (!review) throw notFound('Review not found', 'REVIEW_NOT_FOUND');
  res.json({ ok: true, review });
}));

// ---------------------------------------------------------------------------
// Media library
// ---------------------------------------------------------------------------
const uploadsDir = path.join(__dirname, '..', '..', 'public', 'uploads');
fs.mkdirSync(uploadsDir, { recursive: true });
const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, uploadsDir),
    filename: (req, file, cb) => {
      const safe = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '-').slice(-60);
      cb(null, `${Date.now()}-${safe}`);
    }
  }),
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ok = /^image\/(jpeg|png|webp|gif)$/.test(file.mimetype) || /^video\/(mp4|webm)$/.test(file.mimetype);
    cb(ok ? null : new Error('Only images and mp4/webm videos are allowed'), ok);
  }
});

router.get('/media', asyncHandler(async (req, res) => {
  const media = await db.many(
    `SELECT m.*, u.full_name AS uploaded_by_name FROM media_files m
       LEFT JOIN users u ON u.id = m.uploaded_by
      ORDER BY m.created_at DESC LIMIT 200`
  );
  res.json({ media });
}));

router.post('/media', upload.single('file'), asyncHandler(async (req, res) => {
  if (!req.file) throw badRequest('file is required', 'FILE_REQUIRED');
  const url = `/uploads/${req.file.filename}`;
  const media = await db.one(
    `INSERT INTO media_files (filename, url, mime, size, kind, uploaded_by)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [req.file.originalname, url, req.file.mimetype, req.file.size,
      req.file.mimetype.startsWith('video') ? 'video' : 'image', req.user.id]
  );
  res.status(201).json({ ok: true, media });
}));

router.delete('/media/:id', asyncHandler(async (req, res) => {
  const media = await db.one('DELETE FROM media_files WHERE id = $1 RETURNING *', [req.params.id]);
  if (!media) throw notFound('Media not found', 'MEDIA_NOT_FOUND');
  const filePath = path.join(uploadsDir, path.basename(media.url));
  fs.unlink(filePath, () => {});
  res.json({ ok: true });
}));

// ---------------------------------------------------------------------------
// Settings, delivery zones, audit
// ---------------------------------------------------------------------------
router.get('/settings', asyncHandler(async (req, res) => {
  res.json({ settings: await settingsService.getSettings(true) });
}));

router.patch('/settings', asyncHandler(async (req, res) => {
  const settings = await settingsService.updateSettings(req.body, req.user.id);
  audit(req, 'settings_updated', 'restaurant_settings', null, req.body);
  res.json({ ok: true, settings });
}));

router.get('/zones', asyncHandler(async (req, res) => {
  const zones = await db.many('SELECT * FROM delivery_zones ORDER BY id');
  res.json({ zones });
}));

router.post('/zones', asyncHandler(async (req, res) => {
  const zone = await db.one(
    `INSERT INTO delivery_zones (name, fee, min_order, eta_minutes, polygon, is_active)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [req.body.name, intOrNull(req.body.fee) || 0, intOrNull(req.body.min_order) || 0,
      intOrNull(req.body.eta_minutes) || 35, req.body.polygon ? JSON.stringify(req.body.polygon) : null,
      req.body.is_active !== false]
  );
  res.status(201).json({ ok: true, zone });
}));

router.patch('/zones/:id', asyncHandler(async (req, res) => {
  const zone = await db.one(
    `UPDATE delivery_zones SET name = COALESCE($2, name), fee = COALESCE($3, fee),
            min_order = COALESCE($4, min_order), eta_minutes = COALESCE($5, eta_minutes),
            is_active = COALESCE($6, is_active)
      WHERE id = $1 RETURNING *`,
    [req.params.id, req.body.name || null, intOrNull(req.body.fee), intOrNull(req.body.min_order),
      intOrNull(req.body.eta_minutes), typeof req.body.is_active === 'boolean' ? req.body.is_active : null]
  );
  if (!zone) throw notFound('Zone not found', 'ZONE_NOT_FOUND');
  res.json({ ok: true, zone });
}));

router.delete('/zones/:id', asyncHandler(async (req, res) => {
  const zone = await db.one('DELETE FROM delivery_zones WHERE id = $1 RETURNING id', [req.params.id]);
  if (!zone) throw notFound('Zone not found', 'ZONE_NOT_FOUND');
  res.json({ ok: true });
}));

router.get('/conversations', asyncHandler(async (req, res) => {
  const rows = await db.many(
    `SELECT c.id, c.order_id, c.status, c.created_at, c.closed_at,
            o.order_number, o.status AS order_status,
            cu.full_name AS customer_name, co.full_name AS courier_name,
            (SELECT count(*)::int FROM chat_messages m WHERE m.conversation_id = c.id) AS messages_count,
            (SELECT max(created_at) FROM chat_messages m WHERE m.conversation_id = c.id) AS last_message_at
       FROM chat_conversations c
       JOIN orders o ON o.id = c.order_id
       LEFT JOIN users cu ON cu.id = c.customer_id
       LEFT JOIN users co ON co.id = c.courier_id
      ORDER BY COALESCE((SELECT max(created_at) FROM chat_messages m WHERE m.conversation_id = c.id), c.created_at) DESC
      LIMIT 100`
  );
  res.json({ conversations: rows });
}));

router.get('/audit-logs', asyncHandler(async (req, res) => {
  const logs = await db.many(
    `SELECT a.*, u.full_name, u.email FROM audit_logs a
       LEFT JOIN users u ON u.id = a.user_id
      ORDER BY a.created_at DESC LIMIT 200`
  );
  res.json({ logs });
}));

router.get('/reports/sales', asyncHandler(async (req, res) => {
  const days = Math.min(90, Number(req.query.days) || 14);
  const rows = await db.many(
    `SELECT to_char(d.day, 'YYYY-MM-DD') AS day,
            count(o.id)::int AS orders,
            COALESCE(sum(o.total) FILTER (WHERE o.status = 'DELIVERED'), 0)::int AS revenue,
            COALESCE(sum(o.delivery_fee) FILTER (WHERE o.status = 'DELIVERED'), 0)::int AS delivery_fees
       FROM generate_series(CURRENT_DATE - ($1::int - 1) * interval '1 day', CURRENT_DATE, interval '1 day') AS d(day)
       LEFT JOIN orders o ON o.created_at::date = d.day
      GROUP BY d.day ORDER BY d.day`,
    [days]
  );
  const byPayment = await db.many(
    `SELECT payment_method, count(*)::int AS count, COALESCE(sum(total),0)::int AS total
       FROM orders WHERE status = 'DELIVERED' GROUP BY payment_method`
  );
  res.json({ series: rows, by_payment: byPayment });
}));

module.exports = router;
