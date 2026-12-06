'use strict';

const db = require('../db');
const realtime = require('../realtime');
const settingsService = require('./settings');
const telegram = require('./telegram');
const notify = require('./notify');
const { badRequest, conflict, notFound, orderNumber, haversineKm } = require('../util');

const STATUS_LABELS = {
  NEW: 'Yangi buyurtma',
  ACCEPTED: 'Qabul qilindi',
  COOKING: 'Tayyorlanmoqda',
  READY: 'Tayyor',
  READY_FOR_PICKUP: 'Kuryer kutilmoqda',
  COURIER_ASSIGNED: 'Kuryer biriktirildi',
  AT_RESTAURANT: 'Kuryer restoranda',
  PICKED_UP: "Yo'lda",
  ARRIVED: 'Kuryer yetib keldi',
  DELIVERED: 'Yetkazildi',
  CANCELLED: 'Bekor qilindi'
};

const ACTIVE_STATUSES = [
  'NEW', 'ACCEPTED', 'COOKING', 'READY', 'READY_FOR_PICKUP',
  'COURIER_ASSIGNED', 'AT_RESTAURANT', 'PICKED_UP', 'ARRIVED'
];

function money(value) {
  return Number(value || 0);
}

async function findOrder(id) {
  const order = await db.one(
    `SELECT o.*, c.full_name AS customer_full_name, c.phone AS customer_phone,
            cu.full_name AS courier_name, cu.phone AS courier_phone, cu.photo_url AS courier_photo,
            cp.rating AS courier_rating, cp.vehicle_type AS courier_vehicle,
            cp.current_lat AS courier_lat, cp.current_lng AS courier_lng,
            cp.location_updated_at AS courier_location_at,
            cp.status AS courier_status
       FROM orders o
       LEFT JOIN users c ON c.id = o.customer_id
       LEFT JOIN users cu ON cu.id = o.courier_id
       LEFT JOIN courier_profiles cp ON cp.user_id = o.courier_id
      WHERE o.id = $1`,
    [id]
  );
  if (!order) return null;
  order.items = await db.many('SELECT * FROM order_items WHERE order_id = $1 ORDER BY id', [id]);
  order.history = await db.many(
    `SELECT h.status, h.note, h.created_at, u.full_name AS changed_by_name
       FROM order_status_history h LEFT JOIN users u ON u.id = h.changed_by
      WHERE h.order_id = $1 ORDER BY h.created_at`,
    [id]
  );
  return order;
}

async function findOrderByNumber(number) {
  const row = await db.one('SELECT id FROM orders WHERE order_number = $1', [number]);
  return row ? findOrder(row.id) : null;
}

async function recordEvent(client, orderId, type, actorId, payload = {}) {
  await client.query(
    'INSERT INTO order_events (order_id, type, actor_id, payload) VALUES ($1, $2, $3, $4)',
    [orderId, type, actorId || null, payload]
  );
}

async function recordHistory(client, orderId, status, actorId, note) {
  await client.query(
    'INSERT INTO order_status_history (order_id, status, changed_by, note) VALUES ($1, $2, $3, $4)',
    [orderId, status, actorId || null, note || null]
  );
}

function publicOrder(order, viewer) {
  if (!order) return null;
  const isOwner = viewer && order.customer_id === viewer.id;
  const isCourier = viewer && order.courier_id === viewer.id;
  const staff = viewer && ['super_admin', 'admin', 'manager', 'chef'].includes(viewer.role);
  const base = {
    id: order.id,
    order_number: order.order_number,
    status: order.status,
    status_label: STATUS_LABELS[order.status] || order.status,
    subtotal: order.subtotal,
    delivery_fee: order.delivery_fee,
    discount: order.discount,
    total: order.total,
    payment_method: order.payment_method,
    payment_status: order.payment_status,
    customer_name: order.customer_name,
    address: order.address,
    house: order.house,
    entrance: order.entrance,
    floor: order.floor,
    apartment: order.apartment,
    delivery_note: order.delivery_note,
    lat: order.lat,
    lng: order.lng,
    promo_code: order.promo_code,
    eta_minutes: order.eta_minutes,
    distance_km: order.distance_km,
    created_at: order.created_at,
    accepted_at: order.accepted_at,
    cooking_at: order.cooking_at,
    ready_at: order.ready_at,
    handover_at: order.handover_at,
    assigned_at: order.assigned_at,
    at_restaurant_at: order.at_restaurant_at,
    pickup_confirmed_at: order.pickup_confirmed_at,
    picked_up_at: order.picked_up_at,
    arrived_at: order.arrived_at,
    delivered_at: order.delivered_at,
    cancelled_at: order.cancelled_at,
    items: order.items || [],
    history: order.history || (staff || isOwner ? order.history : undefined)
  };

  if (staff || isOwner) base.phone = order.phone;
  if (staff) {
    base.customer_id = order.customer_id;
    base.courier_id = order.courier_id;
    base.customer_phone = order.customer_phone;
  }
  if (isCourier || staff) {
    base.customer_phone = order.phone || order.customer_phone;
    base.customer_full_name = order.customer_name || order.customer_full_name;
  }
  if (order.courier_id && (isOwner || staff || isCourier)) {
    base.courier = {
      id: order.courier_id,
      full_name: order.courier_name,
      photo_url: order.courier_photo,
      rating: order.courier_rating,
      vehicle_type: order.courier_vehicle,
      status: order.courier_status,
      phone: staff || isCourier ? order.courier_phone : undefined,
      last_location: order.courier_lat ? {
        lat: Number(order.courier_lat),
        lng: Number(order.courier_lng),
        recorded_at: order.courier_location_at
      } : null
    };
  }
  return base;
}

/**
 * Create an order from a validated cart payload. Prices always come from the
 * database, never from the browser.
 */
async function createOrder({ user, payload }) {
  const items = Array.isArray(payload.items) ? payload.items : [];
  if (!items.length) throw badRequest('Cart is empty', 'EMPTY_CART');

  const settings = await settingsService.getSettings();
  const productIds = [...new Set(items.map((item) => Number(item.product_id)))];
  const products = await db.many('SELECT * FROM products WHERE id = ANY($1::int[])', [productIds]);
  const productMap = new Map(products.map((product) => [product.id, product]));
  const optionRows = await db.many(
    'SELECT * FROM product_options WHERE product_id = ANY($1::int[])',
    [productIds]
  );
  const optionMap = new Map(optionRows.map((option) => [option.id, option]));

  const lines = [];
  let subtotal = 0;

  for (const item of items) {
    const product = productMap.get(Number(item.product_id));
    const quantity = Math.max(1, Math.min(99, Number(item.quantity) || 1));
    if (!product) throw badRequest(`Product ${item.product_id} not found`, 'PRODUCT_NOT_FOUND');
    if (!product.is_available) throw conflict(`${product.name_uz} hozircha mavjud emas`, 'PRODUCT_UNAVAILABLE');

    const chosen = (Array.isArray(item.options) ? item.options : [])
      .map((id) => optionMap.get(Number(id)))
      .filter((option) => option && option.product_id === product.id);

    const optionsTotal = chosen.reduce((sum, option) => sum + option.price, 0);
    const unitPrice = product.price + optionsTotal;
    const lineTotal = unitPrice * quantity;
    subtotal += lineTotal;

    lines.push({
      product_id: product.id,
      name_uz: product.name_uz,
      name_ru: product.name_ru,
      image_url: product.image_url,
      unit_price: unitPrice,
      quantity,
      options: chosen.map((option) => ({ id: option.id, name_uz: option.name_uz, name_ru: option.name_ru, price: option.price })),
      line_total: lineTotal,
      prep_minutes: product.prep_minutes
    });
  }

  if (subtotal < Number(settings.min_order || 0)) {
    throw badRequest(`Minimal buyurtma summasi ${settings.min_order} UZS`, 'MIN_ORDER');
  }

  let deliveryFee = Number(settings.delivery_fee || 0);
  if (settings.free_delivery_from && subtotal >= Number(settings.free_delivery_from)) deliveryFee = 0;

  let discount = 0;
  let promoCode = null;
  if (payload.promo_code) {
    const promo = await db.one(
      `SELECT * FROM promocodes
        WHERE upper(code) = upper($1) AND is_active = true
          AND (valid_to IS NULL OR valid_to > now())
          AND (max_uses IS NULL OR uses < max_uses)`,
      [String(payload.promo_code).trim()]
    );
    if (!promo) throw badRequest('Promokod yaroqsiz', 'PROMO_INVALID');
    if (subtotal < promo.min_total) throw badRequest('Promokod uchun minimal summa yetarli emas', 'PROMO_MIN_TOTAL');
    discount = promo.type === 'percent' ? Math.round((subtotal * promo.value) / 100) : promo.value;
    discount = Math.min(discount, subtotal);
    promoCode = promo.code;
  }

  const total = Math.max(0, subtotal + deliveryFee - discount);
  const maxPrep = Math.max(...lines.map((line) => line.prep_minutes || 15), 15);
  const eta = Number(settings.default_eta_minutes || 35) + Math.max(0, maxPrep - 15);

  const result = await db.withTransaction(async (client) => {
    let order = null;
    for (let attempt = 0; attempt < 5 && !order; attempt += 1) {
      try {
        const inserted = await client.query(
          `INSERT INTO orders (
             order_number, customer_id, status, subtotal, delivery_fee, discount, total,
             payment_method, customer_name, phone, address, house, entrance, floor, apartment,
             delivery_note, lat, lng, promo_code, eta_minutes, prep_minutes
           ) VALUES ($1,$2,'NEW',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
           RETURNING *`,
          [
            orderNumber(), user.id, subtotal, deliveryFee, discount, total,
            payload.payment_method || 'cash',
            payload.customer_name || user.full_name,
            payload.phone || user.phone,
            payload.address, payload.house || null, payload.entrance || null,
            payload.floor || null, payload.apartment || null,
            payload.delivery_note || null,
            payload.lat ?? null, payload.lng ?? null,
            promoCode, eta, maxPrep
          ]
        );
        order = inserted.rows[0];
      } catch (error) {
        if (error.code !== '23505') throw error; // duplicate order number -> retry
      }
    }
    if (!order) throw conflict('Could not allocate an order number', 'ORDER_NUMBER_FAILED');

    for (const line of lines) {
      await client.query(
        `INSERT INTO order_items (order_id, product_id, name_uz, name_ru, image_url, unit_price, quantity, options, line_total)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [order.id, line.product_id, line.name_uz, line.name_ru, line.image_url,
          line.unit_price, line.quantity, JSON.stringify(line.options), line.line_total]
      );
    }

    if (promoCode) {
      await client.query('UPDATE promocodes SET uses = uses + 1 WHERE upper(code) = upper($1)', [promoCode]);
    }

    // Cash orders get their payment record up front; it is settled on delivery.
    if ((payload.payment_method || 'cash') === 'cash') {
      await client.query(
        `INSERT INTO payments (order_id, provider, amount, status) VALUES ($1, 'cash', $2, 'pending')`,
        [order.id, total]
      );
    }

    await recordHistory(client, order.id, 'NEW', user.id, 'Buyurtma yaratildi');
    await recordEvent(client, order.id, 'ORDER_CREATED', user.id, { total });
    return order;
  });

  const full = await findOrder(result.id);

  // Real-time: kitchen and admins get the order immediately.
  const kitchenPayload = publicOrder(full, { id: null, role: 'chef' });
  realtime.emitToRole('chef', 'NEW_ORDER', kitchenPayload);
  realtime.emitToAdmins('NEW_ORDER', kitchenPayload);
  realtime.emitToUser(user.id, 'ORDER_CREATED', publicOrder(full, user));

  // Telegram group notification must never cancel the order.
  telegram.notifyNewOrder(full, full.items).catch((error) => {
    console.error('[telegram] order notification failed:', error.message);
  });

  notify.notifyRole('chef', {
    type: 'NEW_ORDER',
    title: `Yangi buyurtma ${full.order_number}`,
    body: `${full.customer_name || 'Mijoz'} - ${Math.round(full.total).toLocaleString('ru-RU')} UZS`,
    data: { order_id: full.id },
    sound: true
  }).catch(() => {});

  return publicOrder(full, user);
}

/** Guarded status transition. Returns null when the current status does not match. */
async function transition(orderId, allowedFrom, toStatus, { actorId, note, timestampField, extraSql } = {}) {
  return db.withTransaction(async (client) => {
    const current = await client.query('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [orderId]);
    const order = current.rows[0];
    if (!order) throw notFound('Order not found', 'ORDER_NOT_FOUND');
    if (!allowedFrom.includes(order.status)) {
      throw conflict(`Buyurtma holati "${STATUS_LABELS[order.status] || order.status}" - bu amalni bajarib bo'lmaydi`, 'INVALID_STATUS');
    }
    const sets = ['status = $2', 'updated_at = now()'];
    const values = [orderId, toStatus];
    let index = 3;
    if (timestampField) {
      sets.push(`${timestampField} = now()`);
    }
    if (extraSql) {
      sets.push(extraSql.replace(/\$next/g, `$${index}`));
    }
    const updated = await client.query(
      `UPDATE orders SET ${sets.join(', ')} WHERE id = $1 RETURNING *`,
      values
    );
    await recordHistory(client, orderId, toStatus, actorId, note);
    await recordEvent(client, orderId, `ORDER_${toStatus}`, actorId, { from: order.status, to: toStatus, note });
    return updated.rows[0];
  });
}

/** Broadcast an order to everyone who is allowed to see it. */
async function broadcastOrder(orderId, event, extra = {}) {
  const full = await findOrder(orderId);
  if (!full) return null;
  const staffView = publicOrder(full, { id: null, role: 'admin' });
  realtime.emitToOrder(orderId, event, { ...staffView, ...extra });
  realtime.emitToOrder(orderId, 'ORDER_UPDATED', { ...staffView, ...extra });
  ['chef', 'admin', 'super_admin', 'manager'].forEach((role) => {
    realtime.emitToRole(role, event, { ...staffView, ...extra });
    realtime.emitToRole(role, 'ORDER_UPDATED', { ...staffView, ...extra });
  });
  if (full.courier_id) realtime.emitToUser(full.courier_id, 'ORDER_UPDATED', { ...staffView, ...extra });
  if (full.customer_id) realtime.emitToUser(full.customer_id, 'ORDER_UPDATED', publicOrder(full, { id: full.customer_id, role: 'customer' }));
  return full;
}

async function trackingPayload(order, viewer) {
  const settings = await settingsService.getSettings();
  const payload = publicOrder(order, viewer);
  payload.courier_position = order.courier_lat ? {
    lat: Number(order.courier_lat),
    lng: Number(order.courier_lng),
    recorded_at: order.courier_location_at
  } : null;
  payload.restaurant = {
    name: settings.restaurant_name,
    lat: Number(settings.lat),
    lng: Number(settings.lng),
    address: settings.address
  };
  if (order.courier_lat && order.lat) {
    const km = haversineKm(order.courier_lat, order.courier_lng, order.lat, order.lng);
    payload.route_km = km ? Number(km.toFixed(2)) : null;
    payload.eta_minutes = km ? Math.max(1, Math.round((km / Number(settings.courier_speed_kmh || 25)) * 60)) : null;
  }
  return payload;
}

module.exports = {
  STATUS_LABELS,
  ACTIVE_STATUSES,
  findOrder,
  findOrderByNumber,
  createOrder,
  publicOrder,
  recordEvent,
  recordHistory,
  transition,
  broadcastOrder,
  trackingPayload,
  money
};
