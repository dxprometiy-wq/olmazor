'use strict';

const db = require('../db');
const realtime = require('../realtime');
const settingsService = require('./settings');
const ordersService = require('./orders');
const telegram = require('./telegram');
const notify = require('./notify');
const { conflict, notFound, haversineKm } = require('../util');

const ASSIGNABLE_STATUSES = ['READY', 'READY_FOR_PICKUP'];
const AUDIO_STATUSES = ['COURIER_ASSIGNED', 'AT_RESTAURANT', 'PICKED_UP', 'ARRIVED'];

function shortAddress(order) {
  return [order.address, order.house && `uy ${order.house}`].filter(Boolean).join(', ');
}

/**
 * Online, approved couriers that have no active delivery, ranked by distance to
 * the restaurant and then by workload.
 */
async function eligibleCouriers({ lat, lng, excludeUserIds = [], limit = 2 }) {
  return db.many(
    `SELECT cp.id AS profile_id, cp.user_id, cp.vehicle_type, cp.status, cp.rating,
            cp.completed_deliveries, cp.current_lat, cp.current_lng,
            u.full_name, u.phone,
            CASE
              WHEN cp.current_lat IS NULL OR cp.current_lng IS NULL THEN 9999
              ELSE 6371 * acos(LEAST(1,
                cos(radians($1)) * cos(radians(cp.current_lat::float)) *
                cos(radians(cp.current_lng::float) - radians($2)) +
                sin(radians($1)) * sin(radians(cp.current_lat::float))))
            END AS distance_km
       FROM courier_profiles cp
       JOIN users u ON u.id = cp.user_id
      WHERE cp.is_approved = true
        AND cp.status = 'online'
        AND u.status = 'active'
        AND (cp.last_heartbeat_at IS NULL OR cp.last_heartbeat_at > now() - interval '3 minutes')
        AND NOT EXISTS (
          SELECT 1 FROM courier_assignments ca
           WHERE ca.courier_id = cp.user_id AND ca.status = 'active')
        AND NOT (cp.user_id = ANY($3::uuid[]))
      ORDER BY distance_km ASC, cp.completed_deliveries ASC
      LIMIT $4`,
    [Number(lat), Number(lng), excludeUserIds, Math.max(1, Number(limit) || 2)]
  );
}

async function buildOffer(order, settings, candidate, expiresAt, wave) {
  const pickupDistance = candidate.distance_km;
  const deliveryDistance = order.lat && order.lng && candidate.current_lat
    ? haversineKm(candidate.current_lat, candidate.current_lng, order.lat, order.lng)
    : null;
  const items = await db.many('SELECT name_uz, quantity FROM order_items WHERE order_id = $1', [order.id]);
  return {
    order_id: order.id,
    order_number: order.order_number,
    wave,
    items_count: items.reduce((sum, item) => sum + item.quantity, 0),
    items: items.map((item) => `${item.quantity}x ${item.name_uz}`),
    total: order.total,
    delivery_fee: order.delivery_fee,
    payment_method: order.payment_method,
    note: order.delivery_note,
    customer: {
      name: order.customer_name,
      address: shortAddress(order),
      lat: order.lat ? Number(order.lat) : null,
      lng: order.lng ? Number(order.lng) : null
    },
    restaurant: {
      name: settings.restaurant_name,
      address: settings.address,
      lat: Number(settings.lat),
      lng: Number(settings.lng)
    },
    pickup_distance_km: pickupDistance ? Number(pickupDistance.toFixed(2)) : null,
    delivery_distance_km: deliveryDistance ? Number(deliveryDistance.toFixed(2)) : null,
    eta_minutes: order.eta_minutes || settings.default_eta_minutes,
    expires_at: expiresAt,
    offer_seconds: settings.dispatch_offer_seconds
  };
}

/**
 * Begin (or retry) courier dispatch for an order.
 * Invites the N nearest eligible couriers simultaneously.
 */
async function startDispatch(orderId, { actorId = null, wave = 1, excludeUserIds = [] } = {}) {
  const order = await ordersService.findOrder(orderId);
  if (!order) throw notFound('Order not found', 'ORDER_NOT_FOUND');
  if (order.courier_id) return { ok: true, already_assigned: true, order_id: orderId };

  const settings = await settingsService.getSettings();
  const inviteCount = Math.max(1, Number(settings.dispatch_invite_count) || 2);

  // Prefer couriers that were not invited yet for this order.
  const previouslyInvited = await db.many(
    `SELECT DISTINCT cp.user_id
       FROM courier_dispatch_requests r
       JOIN courier_profiles cp ON cp.id = r.courier_id
      WHERE r.order_id = $1`,
    [orderId]
  );
  const excluded = [...new Set([
    ...excludeUserIds,
    ...previouslyInvited.map((row) => row.user_id)
  ])];

  let candidates = await eligibleCouriers({
    lat: settings.lat,
    lng: settings.lng,
    excludeUserIds: excluded,
    limit: inviteCount
  });

  // Everyone has already been invited once -> allow a new wave after the retry
  // delay instead of silently dropping the order.
  let retryWave = false;
  if (!candidates.length && previouslyInvited.length) {
    candidates = await eligibleCouriers({
      lat: settings.lat,
      lng: settings.lng,
      excludeUserIds,
      limit: inviteCount
    });
    retryWave = candidates.length > 0;
  }

  if (!candidates.length) {
    // Keep the order waiting, tell the admins. The sweeper keeps retrying.
    const waiting = await db.withTransaction(async (client) => {
      const current = await client.query('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [orderId]);
      const row = current.rows[0];
      if (!row || row.courier_id) return false;
      if (!ASSIGNABLE_STATUSES.includes(row.status)) return false;
      await client.query(
        `UPDATE orders SET status = 'READY_FOR_PICKUP',
                handover_at = COALESCE(handover_at, now()), updated_at = now()
          WHERE id = $1`,
        [orderId]
      );
      await ordersService.recordEvent(client, orderId, 'COURIER_DISPATCH_WAITING', actorId, { reason: 'no_couriers' });
      await ordersService.recordHistory(client, orderId, 'READY_FOR_PICKUP', actorId, 'Kuryer qidirilmoqda');
      return true;
    });

    if (waiting) {
      await notify.notifyStaff({
        type: 'DISPATCH_WAITING',
        title: `Kuryer topilmadi - ${order.order_number}`,
        body: "Buyurtma navbatda qoldi. Kuryerlar onlayn bo'lishi bilan yuboriladi.",
        data: { order_id: orderId },
        sound: true
      });
      telegram.notifyAdmin(`NANO BURGER: ${order.order_number} uchun onlayn kuryer yo'q. Buyurtma navbatda.`)
        .catch(() => {});
      await ordersService.broadcastOrder(orderId, 'COURIER_DISPATCH_WAITING', { reason: 'no_couriers' });
    }
    return { ok: true, invited: [], waiting: true, order_id: orderId };
  }

  const expiresAt = new Date(Date.now() + Number(settings.dispatch_offer_seconds) * 1000);
  const requests = [];
  const effectiveWave = retryWave
    ? (await db.one('SELECT COALESCE(MAX(wave), 0) + 1 AS wave FROM courier_dispatch_requests WHERE order_id = $1', [orderId])).wave
    : wave;

  const locked = await db.withTransaction(async (client) => {
    const current = await client.query('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [orderId]);
    const row = current.rows[0];
    if (!row) throw notFound('Order not found', 'ORDER_NOT_FOUND');
    if (row.courier_id) return { already: true };
    if (!ASSIGNABLE_STATUSES.includes(row.status)) {
      throw conflict('Buyurtma kuryerga topshirish bosqichida emas', 'INVALID_STATUS');
    }
    await client.query(
      `UPDATE orders SET status = 'READY_FOR_PICKUP',
              handover_at = COALESCE(handover_at, now()), updated_at = now()
        WHERE id = $1`,
      [orderId]
    );
    await ordersService.recordHistory(client, orderId, 'READY_FOR_PICKUP', actorId, 'Kuryerga topshirildi');
    await ordersService.recordEvent(client, orderId, 'COURIER_DISPATCH_STARTED', actorId, {
      wave: effectiveWave,
      invited: candidates.map((c) => c.user_id)
    });

    const created = [];
    for (const candidate of candidates) {
      const inserted = await client.query(
        `INSERT INTO courier_dispatch_requests (order_id, courier_id, wave, distance_km, expires_at)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (order_id, courier_id, wave) DO NOTHING
         RETURNING *`,
        [orderId, candidate.profile_id, effectiveWave, candidate.distance_km, expiresAt]
      );
      if (inserted.rows[0]) created.push({ request: inserted.rows[0], candidate });
    }
    return { created };
  });

  if (locked.already) return { ok: true, already_assigned: true, order_id: orderId };

  const fresh = await ordersService.findOrder(orderId);
  for (const { candidate } of locked.created) {
    const offer = await buildOffer(fresh, settings, candidate, expiresAt, effectiveWave);
    realtime.emitToUser(candidate.user_id, 'COURIER_OFFER_RECEIVED', offer);
    realtime.emitToUser(candidate.user_id, 'COURIER_RING', offer);
    requests.push(candidate.user_id);
    notify.notifyUser(candidate.user_id, {
      type: 'COURIER_OFFER',
      title: `Yangi yetkazib berish - ${fresh.order_number}`,
      body: `${offer.customer.address || 'Manzil'} - ${Math.round(fresh.total).toLocaleString('ru-RU')} UZS`,
      data: { order_id: orderId },
      sound: true
    }).catch(() => {});
  }

  await ordersService.broadcastOrder(orderId, 'COURIER_DISPATCH_STARTED', {
    wave: effectiveWave,
    invited: requests,
    expires_at: expiresAt
  });

  return { ok: true, invited: requests, wave: effectiveWave, expires_at: expiresAt, order_id: orderId };
}

/**
 * Atomically accept a dispatch offer. Only one courier can ever win: the order
 * row is locked, courier_id is updated with a null guard, and a partial unique
 * index on courier_assignments backs the same rule at the storage layer.
 */
async function acceptOffer(orderId, courierUserId) {
  const result = await db.withTransaction(async (client) => {
    const orderResult = await client.query('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [orderId]);
    const order = orderResult.rows[0];
    if (!order) throw notFound('Order not found', 'ORDER_NOT_FOUND');

    if (order.courier_id) {
      if (order.courier_id === courierUserId) {
        return { alreadyYours: true, order };
      }
      throw conflict('Buyurtma allaqachon boshqa kuryerga biriktirilgan', 'ORDER_ALREADY_ASSIGNED');
    }

    const profile = await client.query(
      'SELECT * FROM courier_profiles WHERE user_id = $1 FOR UPDATE',
      [courierUserId]
    );
    const courier = profile.rows[0];
    if (!courier) throw conflict('Kuryer profili topilmadi', 'COURIER_NOT_FOUND');
    if (!courier.is_approved) throw conflict('Kuryer tasdiqlanmagan', 'COURIER_NOT_APPROVED');

    const offerResult = await client.query(
      `SELECT * FROM courier_dispatch_requests
        WHERE order_id = $1 AND courier_id = $2 AND status = 'pending'
        FOR UPDATE`,
      [orderId, courier.id]
    );
    const offer = offerResult.rows[0];
    if (!offer) throw conflict('Bu buyurtma uchun taklif topilmadi', 'OFFER_NOT_AVAILABLE');
    if (new Date(offer.expires_at).getTime() < Date.now()) {
      await client.query(
        "UPDATE courier_dispatch_requests SET status = 'expired', responded_at = now() WHERE id = $1",
        [offer.id]
      );
      throw conflict('Taklif muddati tugagan', 'OFFER_EXPIRED');
    }

    const updated = await client.query(
      `UPDATE orders
          SET courier_id = $2, status = 'COURIER_ASSIGNED', assigned_at = now(), updated_at = now()
        WHERE id = $1 AND courier_id IS NULL
        RETURNING *`,
      [orderId, courierUserId]
    );
    if (!updated.rowCount) {
      throw conflict('Buyurtma allaqachon boshqa kuryerga biriktirilgan', 'ORDER_ALREADY_ASSIGNED');
    }

    await client.query(
      "UPDATE courier_dispatch_requests SET status = 'accepted', responded_at = now() WHERE id = $1",
      [offer.id]
    );
    await client.query(
      `UPDATE courier_dispatch_requests
          SET status = 'superseded', responded_at = now()
        WHERE order_id = $1 AND id <> $2 AND status = 'pending'
        RETURNING courier_id`,
      [orderId, offer.id]
    );
    await client.query("UPDATE courier_profiles SET status = 'busy' WHERE user_id = $1", [courierUserId]);

    await client.query(
      `INSERT INTO courier_assignments (order_id, courier_id, status) VALUES ($1, $2, 'active')`,
      [orderId, courierUserId]
    );
    await client.query(
      `INSERT INTO chat_conversations (order_id, customer_id, courier_id)
       VALUES ($1, $2, $3)
       ON CONFLICT (order_id) DO UPDATE
          SET courier_id = EXCLUDED.courier_id, status = 'open', closed_at = NULL`,
      [orderId, order.customer_id, courierUserId]
    );
    await ordersService.recordHistory(client, orderId, 'COURIER_ASSIGNED', courierUserId, 'Kuryer buyurtmani qabul qildi');
    await ordersService.recordEvent(client, orderId, 'COURIER_ASSIGNED', courierUserId, {
      courier_id: courierUserId,
      wave: offer.wave,
      distance_km: offer.distance_km
    });

    const losers = await client.query(
      `SELECT courier_id FROM courier_dispatch_requests
        WHERE order_id = $1 AND status = 'superseded'`,
      [orderId]
    );
    return { order: updated.rows[0], losers: losers.rows.map((row) => row.courier_id) };
  });

  if (result.alreadyYours) {
    return { ok: true, already_assigned: true, order_id: orderId };
  }

  const losers = (result.losers || []).length
    ? await db.many(
      `SELECT user_id FROM courier_profiles WHERE id = ANY($1::uuid[])`,
      [result.losers]
    )
    : [];

  losers.forEach((loser) => {
    realtime.emitToUser(loser.user_id, 'COURIER_OFFER_CLOSED', {
      order_id: orderId,
      reason: 'assigned_to_other_courier'
    });
  });

  const full = await ordersService.broadcastOrder(orderId, 'COURIER_ASSIGNED', {
    courier_id: courierUserId
  });

  if (full) {
    notify.notifyUser(courierUserId, {
      type: 'COURIER_ASSIGNED',
      title: 'Buyurtma sizga biriktirildi',
      body: `${full.order_number} - ${shortAddress(full)}`,
      data: { order_id: orderId }
    }).catch(() => {});
    if (full.customer_id) {
      notify.notifyUser(full.customer_id, {
        type: 'COURIER_ASSIGNED',
        title: 'Kuryer biriktirildi',
        body: `${full.courier_name || 'Kuryer'} buyurtmangizni olib ketmoqda`,
        data: { order_id: orderId }
      }).catch(() => {});
    }
  }

  return { ok: true, order_id: orderId, order: full };
}

async function declineOffer(orderId, courierUserId) {
  const profile = await db.one('SELECT * FROM courier_profiles WHERE user_id = $1', [courierUserId]);
  if (!profile) throw notFound('Courier profile not found', 'COURIER_NOT_FOUND');
  const declined = await db.one(
    `UPDATE courier_dispatch_requests
        SET status = 'declined', responded_at = now()
      WHERE order_id = $1 AND courier_id = $2 AND status = 'pending'
      RETURNING *`,
    [orderId, profile.id]
  );
  if (!declined) return { ok: false, reason: 'offer_not_pending' };

  await db.query(
    "INSERT INTO order_events (order_id, type, actor_id, payload) VALUES ($1, 'COURIER_OFFER_DECLINED', $2, $3)",
    [orderId, courierUserId, JSON.stringify({ courier_id: courierUserId })]
  );

  // When every invited courier declines, the sweeper starts the next wave after
  // the configured retry delay (it never re-invites the same courier at once).
  return { ok: true };
}

/** Admin manual assignment - bypasses the offer flow but keeps the same guards. */
async function assignManual(orderId, courierUserId, actorId) {
  const result = await db.withTransaction(async (client) => {
    const orderResult = await client.query('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [orderId]);
    const order = orderResult.rows[0];
    if (!order) throw notFound('Order not found', 'ORDER_NOT_FOUND');
    if (['DELIVERED', 'CANCELLED'].includes(order.status)) {
      throw conflict('Buyurtma yakunlangan', 'ORDER_FINISHED');
    }
    if (order.courier_id) throw conflict('Buyurtma allaqachon kuryerga biriktirilgan', 'ORDER_ALREADY_ASSIGNED');

    const profile = await client.query('SELECT * FROM courier_profiles WHERE user_id = $1 FOR UPDATE', [courierUserId]);
    if (!profile.rows[0]) throw notFound('Courier not found', 'COURIER_NOT_FOUND');

    const updated = await client.query(
      `UPDATE orders SET courier_id = $2, status = 'COURIER_ASSIGNED', assigned_at = now(), updated_at = now()
        WHERE id = $1 AND courier_id IS NULL RETURNING *`,
      [orderId, courierUserId]
    );
    if (!updated.rowCount) throw conflict('Buyurtma allaqachon biriktirilgan', 'ORDER_ALREADY_ASSIGNED');

    await client.query(
      `UPDATE courier_dispatch_requests SET status = 'superseded', responded_at = now()
        WHERE order_id = $1 AND status = 'pending'`,
      [orderId]
    );
    await client.query("UPDATE courier_profiles SET status = 'busy' WHERE user_id = $1", [courierUserId]);
    await client.query(
      `INSERT INTO courier_assignments (order_id, courier_id, status) VALUES ($1, $2, 'active')`,
      [orderId, courierUserId]
    );
    await client.query(
      `INSERT INTO chat_conversations (order_id, customer_id, courier_id)
       VALUES ($1, $2, $3)
       ON CONFLICT (order_id) DO UPDATE
          SET courier_id = EXCLUDED.courier_id, status = 'open', closed_at = NULL`,
      [orderId, order.customer_id, courierUserId]
    );
    await ordersService.recordHistory(client, orderId, 'COURIER_ASSIGNED', actorId, 'Administrator tomonidan biriktirildi');
    await ordersService.recordEvent(client, orderId, 'COURIER_ASSIGNED_MANUAL', actorId, { courier_id: courierUserId });
    return updated.rows[0];
  });

  const full = await ordersService.broadcastOrder(orderId, 'COURIER_ASSIGNED', { courier_id: courierUserId, manual: true });
  notify.notifyUser(courierUserId, {
    type: 'COURIER_ASSIGNED',
    title: 'Sizga buyurtma biriktirildi',
    body: `Administrator tomonidan - ${result.order_number}`,
    data: { order_id: orderId }
  }).catch(() => {});
  return { ok: true, order: full };
}

async function cancelAssignment(orderId, actorId, reason = 'reassigned') {
  const cancelled = await db.withTransaction(async (client) => {
    const order = await client.query('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [orderId]);
    const row = order.rows[0];
    if (!row) throw notFound('Order not found', 'ORDER_NOT_FOUND');
    if (!row.courier_id) throw conflict('Buyurtmaga kuryer biriktirilmagan', 'NO_ASSIGNMENT');

    await client.query(
      `UPDATE courier_assignments SET status = 'cancelled', ended_at = now(), ended_reason = $2
        WHERE order_id = $1 AND status = 'active'`,
      [orderId, reason]
    );
    await client.query(
      `UPDATE orders SET courier_id = NULL, status = 'READY_FOR_PICKUP', assigned_at = NULL, updated_at = now()
        WHERE id = $1`,
      [orderId]
    );
    await client.query("UPDATE courier_profiles SET status = 'online' WHERE user_id = $1", [row.courier_id]);
    await ordersService.recordHistory(client, orderId, 'READY_FOR_PICKUP', actorId, 'Biriktirish bekor qilindi');
    await ordersService.recordEvent(client, orderId, 'COURIER_ASSIGNMENT_CANCELLED', actorId, { reason });
    return row.courier_id;
  });

  realtime.emitToUser(cancelled, 'COURIER_ASSIGNMENT_CANCELLED', { order_id: orderId, reason });
  await ordersService.broadcastOrder(orderId, 'COURIER_ASSIGNMENT_CANCELLED', { reason });
  return { ok: true };
}

/**
 * Background sweeper: expires stale offers, retries waiting orders, closes old
 * chats and marks silent couriers offline.
 */
let sweeper = null;
function startDispatchSweeper(intervalMs = 3000) {
  if (sweeper) return sweeper;
  sweeper = setInterval(async () => {
    try {
      const expired = await db.many(
        `UPDATE courier_dispatch_requests
            SET status = 'expired', responded_at = now()
          WHERE status = 'pending' AND expires_at < now()
          RETURNING order_id, courier_id`
      );

      const orderIds = [...new Set(expired.map((row) => row.order_id))];
      if (expired.length) {
        const profiles = await db.many(
          'SELECT id, user_id FROM courier_profiles WHERE id = ANY($1::uuid[])',
          [expired.map((row) => row.courier_id)]
        );
        const byProfile = new Map(profiles.map((profile) => [profile.id, profile.user_id]));
        expired.forEach((row) => {
          const userId = byProfile.get(row.courier_id);
          if (userId) realtime.emitToUser(userId, 'COURIER_OFFER_EXPIRED', { order_id: row.order_id });
        });
      }

      for (const orderId of orderIds) {
        const pending = await db.one(
          "SELECT count(*)::int AS count FROM courier_dispatch_requests WHERE order_id = $1 AND status = 'pending'",
          [orderId]
        );
        if (pending.count > 0) continue;
        const order = await db.one(
          `SELECT * FROM orders WHERE id = $1 AND courier_id IS NULL AND status = 'READY_FOR_PICKUP'`,
          [orderId]
        );
        if (!order) continue;
        const settings = await settingsService.getSettings();
        await startDispatch(orderId, { wave: 1 }).catch((error) => {
          console.error('[dispatch] sweep retry failed:', error.message);
        });
      }

      // Orders that are ready for handover but have no live offer (server
      // restarted, all couriers declined, no courier online earlier).
      const settings = await settingsService.getSettings();
      const waiting = await db.many(
        `SELECT o.id FROM orders o
          WHERE o.courier_id IS NULL
            AND o.status = 'READY_FOR_PICKUP'
            AND o.handover_at IS NOT NULL
            AND o.handover_at < now() - ($1::int * interval '1 second')
            AND NOT EXISTS (
              SELECT 1 FROM courier_dispatch_requests r
               WHERE r.order_id = o.id AND r.status = 'pending')
          ORDER BY o.handover_at
          LIMIT 5`,
        [Math.max(5, Number(settings.dispatch_retry_seconds))]
      );
      for (const row of waiting) {
        await startDispatch(row.id, { wave: 1 }).catch(() => {});
      }

      // Close chats some time after delivery.
      await db.query(
        `UPDATE chat_conversations c
            SET status = 'closed', closed_at = now()
           FROM orders o
          WHERE c.order_id = o.id
            AND c.status = 'open'
            AND o.status = 'DELIVERED'
            AND o.delivered_at < now() - ($1::int * interval '1 minute')`,
        [Number(settings.chat_close_after_delivery_minutes) || 30]
      );

      // Silence detection: an online courier with no heartbeat for 5 minutes and
      // no active delivery is marked offline.
      await db.query(
        `UPDATE courier_profiles cp
            SET status = 'offline'
          WHERE cp.status = 'online'
            AND cp.last_heartbeat_at IS NOT NULL
            AND cp.last_heartbeat_at < now() - interval '5 minutes'
            AND NOT EXISTS (
              SELECT 1 FROM courier_assignments ca
               WHERE ca.courier_id = cp.user_id AND ca.status = 'active')`
      );
    } catch (error) {
      console.error('[dispatch] sweeper error:', error.message);
    }
  }, intervalMs);
  sweeper.unref?.();
  return sweeper;
}

module.exports = {
  ASSIGNABLE_STATUSES,
  AUDIO_STATUSES,
  eligibleCouriers,
  startDispatch,
  acceptOffer,
  declineOffer,
  assignManual,
  cancelAssignment,
  startDispatchSweeper,
  shortAddress
};
