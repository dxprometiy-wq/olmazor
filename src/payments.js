'use strict';

const express = require('express');
const db = require('../db');
const config = require('../config');
const session = require('../session');
const security = require('../security');
const ordersService = require('../services/orders');
const realtime = require('../realtime');
const notify = require('../services/notify');
const { asyncHandler, badRequest, forbidden, notFound, conflict } = require('../util');

const router = express.Router();

const PROVIDERS = ['cash', 'click', 'payme', 'uzum'];

async function orderForCheckout(user, orderId) {
  const order = await ordersService.findOrder(orderId);
  if (!order) throw notFound('Order not found', 'ORDER_NOT_FOUND');
  if (order.customer_id !== user.id) throw forbidden();
  return order;
}

function paymeAuthHeader() {
  return `Basic ${Buffer.from(`Paycom:${config.payme.key}`).toString('base64')}`;
}

// ---------------------------------------------------------------------------
// Start a payment
// ---------------------------------------------------------------------------
router.post('/:orderId/init', session.requireAuth, asyncHandler(async (req, res) => {
  const provider = String(req.body.provider || '').toLowerCase();
  if (!PROVIDERS.includes(provider)) throw badRequest('Unknown payment provider', 'INVALID_PROVIDER');

  const order = await orderForCheckout(req.user, req.params.orderId);
  if (order.payment_status === 'paid') throw conflict('Buyurtma allaqachon to\'langan', 'ALREADY_PAID');
  if (order.status === 'CANCELLED') throw conflict('Buyurtma bekor qilingan', 'ORDER_CANCELLED');

  if (provider !== 'cash' && order.payment_method !== provider) {
    throw badRequest('Buyurtma uchun tanlangan to\'lov usuli boshqacha', 'PAYMENT_METHOD_MISMATCH');
  }

  if (provider === 'cash') {
    const payment = await db.one(
      `INSERT INTO payments (order_id, provider, amount, status) VALUES ($1, 'cash', $2, 'pending') RETURNING *`,
      [order.id, order.total]
    );
    await db.query('UPDATE orders SET payment_status = $2, updated_at = now() WHERE id = $1', [order.id, 'pending']);
    return res.json({ ok: true, provider, payment, redirect_url: null });
  }

  if (provider === 'click' && !config.click.enabled) {
    return res.status(503).json({ error: 'provider_not_configured', message: 'CLICK_* environment variables are not set' });
  }
  if (provider === 'payme' && !config.payme.enabled) {
    return res.status(503).json({ error: 'provider_not_configured', message: 'PAYME_* environment variables are not set' });
  }
  if (provider === 'uzum' && !config.uzum.enabled) {
    return res.status(503).json({ error: 'provider_not_configured', message: 'UZUM_* environment variables are not set' });
  }

  const existing = await db.one(
    `SELECT * FROM payments WHERE order_id = $1 AND provider = $2 AND status = 'pending'
      ORDER BY created_at DESC LIMIT 1`,
    [order.id, provider]
  );
  const payment = existing || await db.one(
    `INSERT INTO payments (order_id, provider, amount, status) VALUES ($1, $2, $3, 'pending') RETURNING *`,
    [order.id, provider, order.total]
  );
  await db.query('UPDATE orders SET payment_status = $2, updated_at = now() WHERE id = $1', [order.id, 'pending']);

  let redirectUrl = null;
  if (provider === 'click') {
    const params = new URLSearchParams({
      service_id: config.click.serviceId,
      merchant_id: config.click.merchantId,
      amount: String(order.total),
      transaction_param: order.order_number,
      return_url: `${config.publicUrl}/tracking.html?id=${order.id}`
    });
    redirectUrl = `https://my.click.uz/services/pay?${params.toString()}`;
  } else if (provider === 'payme') {
    const payload = [
      `m=${config.payme.merchantId}`,
      `ac.order_id=${order.id}`,
      `a=${order.total * 100}`,
      'l=uz',
      `c=${config.publicUrl}/tracking.html?id=${order.id}`
    ].join(';');
    redirectUrl = `https://checkout.paycom.uz/${Buffer.from(payload).toString('base64')}`;
  } else if (provider === 'uzum') {
    redirectUrl = `${config.uzum.apiUrl}?merchant_id=${encodeURIComponent(config.uzum.merchantId)}&order_id=${encodeURIComponent(order.id)}&amount=${order.total}`;
  }

  res.json({ ok: true, provider, payment, redirect_url: redirectUrl });
}));

router.get('/:orderId/status', session.requireAuth, asyncHandler(async (req, res) => {
  const order = await ordersService.findOrder(req.params.orderId);
  if (!order) throw notFound('Order not found', 'ORDER_NOT_FOUND');
  const allowed = order.customer_id === req.user.id || session.isStaff(req.user);
  if (!allowed) throw forbidden();
  const payments = await db.many('SELECT * FROM payments WHERE order_id = $1 ORDER BY created_at DESC', [order.id]);
  res.json({ payment_status: order.payment_status, payments });
}));

// ---------------------------------------------------------------------------
// CLICK SHOP-API (Click calls us)
// ---------------------------------------------------------------------------
function clickSign(params, action) {
  const base = [
    params.click_trans_id,
    params.service_id,
    config.click.secretKey,
    params.merchant_trans_id,
    action === '1' ? (params.merchant_prepare_id || '') : '',
    params.amount,
    params.action,
    params.sign_time
  ].join('');
  return security.md5(base);
}

async function findClickOrder(merchantTransId) {
  return db.one(
    'SELECT * FROM orders WHERE order_number = $1 OR id::text = $1 LIMIT 1',
    [String(merchantTransId)]
  );
}

router.post('/click/prepare', asyncHandler(async (req, res) => {
  const params = req.body || {};
  const fail = (error, note) => res.json({
    click_trans_id: params.click_trans_id,
    merchant_trans_id: params.merchant_trans_id,
    error,
    error_note: note
  });

  if (!config.click.secretKey) return fail(-1, 'Click is not configured');
  if (String(params.service_id) !== String(config.click.serviceId)) return fail(-2, 'Invalid service_id');
  if (String(params.action) !== '0') return fail(-3, 'Invalid action');
  if (!security.constantTimeEqual(clickSign(params, '0'), String(params.sign_string || ''))) {
    return fail(-1, 'SIGN CHECK FAILED');
  }

  const order = await findClickOrder(params.merchant_trans_id);
  if (!order) return fail(-5, 'Order not found');
  if (order.payment_status === 'paid') return fail(-4, 'Already paid');
  if (order.status === 'CANCELLED') return fail(-9, 'Order cancelled');
  if (Math.round(Number(params.amount)) !== Number(order.total)) return fail(-2, 'Incorrect amount');

  const payment = await db.one(
    `INSERT INTO payments (order_id, provider, amount, status, provider_tx_id, payload)
     VALUES ($1, 'click', $2, 'pending', $3, $4) RETURNING *`,
    [order.id, order.total, String(params.click_trans_id), params]
  );
  await db.query("UPDATE orders SET payment_status = 'pending', updated_at = now() WHERE id = $1", [order.id]);

  res.json({
    click_trans_id: params.click_trans_id,
    merchant_trans_id: params.merchant_trans_id,
    merchant_prepare_id: Number(payment.prepare_ref),
    error: 0,
    error_note: 'Success'
  });
}));

router.post('/click/complete', asyncHandler(async (req, res) => {
  const params = req.body || {};
  const fail = (error, note) => res.json({
    click_trans_id: params.click_trans_id,
    merchant_trans_id: params.merchant_trans_id,
    error,
    error_note: note
  });

  if (!config.click.secretKey) return fail(-1, 'Click is not configured');
  if (String(params.service_id) !== String(config.click.serviceId)) return fail(-2, 'Invalid service_id');
  if (String(params.action) !== '1') return fail(-3, 'Invalid action');
  if (!security.constantTimeEqual(clickSign(params, '1'), String(params.sign_string || ''))) {
    return fail(-1, 'SIGN CHECK FAILED');
  }

  const order = await findClickOrder(params.merchant_trans_id);
  if (!order) return fail(-5, 'Order not found');

  const payment = await db.one(
    `SELECT * FROM payments WHERE order_id = $1 AND provider = 'click' AND prepare_ref = $2`,
    [order.id, Number(params.merchant_prepare_id) || 0]
  );
  if (!payment) return fail(-6, 'Prepare record not found');
  if (String(params.error) !== '0') {
    await db.query("UPDATE payments SET status = 'failed', updated_at = now() WHERE id = $1", [payment.id]);
    await db.query("UPDATE orders SET payment_status = 'failed', updated_at = now() WHERE id = $1", [order.id]);
    return fail(0, 'Payment failed at Click');
  }

  if (payment.status !== 'paid') {
    await db.query(
      `UPDATE payments SET status = 'paid', updated_at = now(), payload = payload || $2::jsonb WHERE id = $1`,
      [payment.id, JSON.stringify(params)]
    );
    await db.query("UPDATE orders SET payment_status = 'paid', updated_at = now() WHERE id = $1", [order.id]);
    await db.query(
      `INSERT INTO transactions (payment_id, order_id, type, amount, state, provider, raw)
       VALUES ($1, $2, 'payment', $3, 'completed', 'click', $4)`,
      [payment.id, order.id, order.total, params]
    );
    await ordersService.broadcastOrder(order.id, 'PAYMENT_PAID', { provider: 'click' });
    if (order.customer_id) {
      notify.notifyUser(order.customer_id, {
        type: 'PAYMENT_PAID',
        title: 'To\'lov muvaffaqiyatli',
        body: `Click orqali ${order.total.toLocaleString('ru-RU')} UZS to'landi`,
        data: { order_id: order.id }
      }).catch(() => {});
    }
  }

  res.json({
    click_trans_id: params.click_trans_id,
    merchant_trans_id: params.merchant_trans_id,
    merchant_confirm_id: Number(payment.prepare_ref),
    error: 0,
    error_note: 'Success'
  });
}));

// ---------------------------------------------------------------------------
// PAYME Merchant API (JSON-RPC 2.0)
// ---------------------------------------------------------------------------
function rpcResult(res, id, result) {
  res.json({ jsonrpc: '2.0', id, result });
}
function rpcError(res, id, code, message, data) {
  res.json({
    jsonrpc: '2.0',
    id,
    error: {
      code,
      message: typeof message === 'string'
        ? { uz: message, ru: message, en: message }
        : message,
      ...(data ? { data } : {})
    }
  });
}

function paymeAuthorized(req) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Basic ')) return false;
  const decoded = Buffer.from(header.slice(6), 'base64').toString();
  const index = decoded.indexOf(':');
  if (index < 0) return false;
  return decoded.slice(0, index) === 'Paycom'
    && security.constantTimeEqual(decoded.slice(index + 1), config.payme.key);
}

router.post('/payme', asyncHandler(async (req, res) => {
  const { id, method, params } = req.body || {};
  if (!paymeAuthorized(req)) return rpcError(res, id, -32504, 'Avtorizatsiya xatosi');

  const orderByAccount = async (account) => {
    const accountOrderId = account && (account.order_id || account.orderId);
    if (!accountOrderId) return null;
    return db.one('SELECT * FROM orders WHERE id::text = $1', [String(accountOrderId)]);
  };

  try {
    if (method === 'CheckPerformTransaction') {
      const order = await orderByAccount(params && params.account);
      if (!order) return rpcError(res, id, -31050, 'Buyurtma topilmadi', { account: 'order_id' });
      if (order.status === 'CANCELLED') return rpcError(res, id, -31051, 'Buyurtma bekor qilingan', { account: 'order_id' });
      if (order.payment_status === 'paid') return rpcError(res, id, -31051, 'Buyurtma allaqachon to\'langan', { account: 'order_id' });
      if (Number(params.amount) !== Number(order.total) * 100) return rpcError(res, id, -31001, 'Noto\'g\'ri summa');
      return rpcResult(res, id, { allow: true });
    }

    if (method === 'CreateTransaction') {
      const existing = await db.one(
        "SELECT * FROM payments WHERE provider = 'payme' AND provider_tx_id = $1",
        [String(params.id)]
      );
      if (existing) {
        if (existing.status === 'paid') {
          return rpcResult(res, id, { create_time: Number(existing.payload.create_time), transaction: existing.id, state: 2 });
        }
        if (existing.status === 'pending') {
          return rpcResult(res, id, { create_time: Number(existing.payload.create_time), transaction: existing.id, state: 1 });
        }
        return rpcError(res, id, -31008, 'Tranzaksiyani bajarib bo\'lmaydi');
      }

      const order = await orderByAccount(params.account);
      if (!order) return rpcError(res, id, -31050, 'Buyurtma topilmadi', { account: 'order_id' });
      if (order.status === 'CANCELLED') return rpcError(res, id, -31051, 'Buyurtma bekor qilingan', { account: 'order_id' });
      if (order.payment_status === 'paid') return rpcError(res, id, -31051, 'Buyurtma allaqachon to\'langan', { account: 'order_id' });
      if (Number(params.amount) !== Number(order.total) * 100) return rpcError(res, id, -31001, 'Noto\'g\'ri summa');

      const createTime = Number(params.time) || Date.now();
      const payment = await db.one(
        `INSERT INTO payments (order_id, provider, amount, status, provider_tx_id, payload)
         VALUES ($1, 'payme', $2, 'pending', $3, $4) RETURNING *`,
        [order.id, order.total, String(params.id), { create_time: createTime, params }]
      );
      await db.query("UPDATE orders SET payment_status = 'pending', updated_at = now() WHERE id = $1", [order.id]);
      return rpcResult(res, id, { create_time: createTime, transaction: payment.id, state: 1 });
    }

    if (method === 'PerformTransaction') {
      const payment = await db.one(
        "SELECT * FROM payments WHERE provider = 'payme' AND provider_tx_id = $1",
        [String(params.id)]
      );
      if (!payment) return rpcError(res, id, -31003, 'Tranzaksiya topilmadi');
      if (payment.status === 'paid') {
        return rpcResult(res, id, {
          perform_time: Number(payment.payload.perform_time),
          transaction: payment.id,
          state: 2
        });
      }
      if (payment.status !== 'pending') return rpcError(res, id, -31008, 'Tranzaksiyani bajarib bo\'lmaydi');

      const performTime = Date.now();
      await db.query(
        `UPDATE payments SET status = 'paid', updated_at = now(), payload = payload || $2::jsonb WHERE id = $1`,
        [payment.id, JSON.stringify({ perform_time: performTime })]
      );
      await db.query("UPDATE orders SET payment_status = 'paid', updated_at = now() WHERE id = $1", [payment.order_id]);
      await db.query(
        `INSERT INTO transactions (payment_id, order_id, type, amount, state, provider, raw)
         VALUES ($1, $2, 'payment', $3, 'completed', 'payme', $4)`,
        [payment.id, payment.order_id, payment.amount, params]
      );
      await ordersService.broadcastOrder(payment.order_id, 'PAYMENT_PAID', { provider: 'payme' });
      return rpcResult(res, id, { perform_time: performTime, transaction: payment.id, state: 2 });
    }

    if (method === 'CancelTransaction') {
      const payment = await db.one(
        "SELECT * FROM payments WHERE provider = 'payme' AND provider_tx_id = $1",
        [String(params.id)]
      );
      if (!payment) return rpcError(res, id, -31003, 'Tranzaksiya topilmadi');
      const cancelTime = Date.now();
      const state = payment.status === 'paid' ? -2 : -1;
      await db.query(
        `UPDATE payments SET status = 'cancelled', updated_at = now(), payload = payload || $2::jsonb WHERE id = $1`,
        [payment.id, JSON.stringify({ cancel_time: cancelTime, reason: params.reason })]
      );
      await db.query(
        "UPDATE orders SET payment_status = 'refunded', updated_at = now() WHERE id = $1 AND status <> 'DELIVERED'",
        [payment.order_id]
      );
      await db.query(
        `INSERT INTO transactions (payment_id, order_id, type, amount, state, provider, raw)
         VALUES ($1, $2, 'refund', $3, 'cancelled', 'payme', $4)`,
        [payment.id, payment.order_id, payment.amount, params]
      );
      return rpcResult(res, id, { cancel_time: cancelTime, transaction: payment.id, state });
    }

    if (method === 'CheckTransaction') {
      const payment = await db.one(
        "SELECT * FROM payments WHERE provider = 'payme' AND provider_tx_id = $1",
        [String(params.id)]
      );
      if (!payment) return rpcError(res, id, -31003, 'Tranzaksiya topilmadi');
      const state = payment.status === 'paid' ? 2 : payment.status === 'cancelled' ? -1 : 1;
      return rpcResult(res, id, {
        create_time: Number(payment.payload.create_time) || null,
        perform_time: Number(payment.payload.perform_time) || 0,
        cancel_time: Number(payment.payload.cancel_time) || 0,
        transaction: payment.id,
        state,
        reason: null
      });
    }

    if (method === 'GetStatement') {
      const rows = await db.many(
        `SELECT p.* FROM payments p
          WHERE p.provider = 'payme'
            AND COALESCE((p.payload->>'create_time')::bigint, 0) BETWEEN $1 AND $2
          ORDER BY p.created_at`,
        [Number(params.from) || 0, Number(params.to) || Date.now()]
      );
      return rpcResult(res, id, {
        transactions: rows.map((payment) => ({
          id: payment.provider_tx_id,
          time: Number(payment.payload.create_time) || new Date(payment.created_at).getTime(),
          amount: payment.amount * 100,
          account: { order_id: payment.order_id },
          create_time: Number(payment.payload.create_time) || 0,
          perform_time: Number(payment.payload.perform_time) || 0,
          cancel_time: Number(payment.payload.cancel_time) || 0,
          transaction: payment.id,
          state: payment.status === 'paid' ? 2 : payment.status === 'cancelled' ? -1 : 1,
          reason: null
        }))
      });
    }

    return rpcError(res, id, -32601, 'Metod topilmadi');
  } catch (error) {
    console.error('[payme] handler error:', error.message);
    return rpcError(res, id, -32400, 'Tizim xatosi');
  }
}));

// ---------------------------------------------------------------------------
// UZUM callback (signed webhook)
// ---------------------------------------------------------------------------
router.post('/uzum/callback', asyncHandler(async (req, res) => {
  if (!config.uzum.secretKey) {
    return res.status(503).json({ error: 'provider_not_configured' });
  }
  const raw = JSON.stringify(req.body || {});
  const signature = String(req.headers['x-signature'] || req.headers['signature'] || '');
  const expected = security.hex(security.hmac('sha256', config.uzum.secretKey, raw));
  if (!security.constantTimeEqual(expected, signature)) {
    return res.status(401).json({ error: 'invalid_signature' });
  }

  const payload = req.body || {};
  const orderId = payload.order_id || (payload.account && payload.account.order_id);
  const order = orderId ? await db.one('SELECT * FROM orders WHERE id::text = $1', [String(orderId)]) : null;
  if (!order) return res.status(404).json({ error: 'order_not_found' });

  if (['paid', 'success', 'completed'].includes(String(payload.status || '').toLowerCase())) {
    if (Number(payload.amount || order.total) !== Number(order.total)) {
      return res.status(400).json({ error: 'amount_mismatch' });
    }
    const payment = await db.one(
      `INSERT INTO payments (order_id, provider, amount, status, provider_tx_id, payload)
       VALUES ($1, 'uzum', $2, 'paid', $3, $4) RETURNING *`,
      [order.id, order.total, payload.transaction_id || null, payload]
    );
    await db.query("UPDATE orders SET payment_status = 'paid', updated_at = now() WHERE id = $1", [order.id]);
    await db.query(
      `INSERT INTO transactions (payment_id, order_id, type, amount, state, provider, raw)
       VALUES ($1, $2, 'payment', $3, 'completed', 'uzum', $4)`,
      [payment.id, order.id, order.total, payload]
    );
    await ordersService.broadcastOrder(order.id, 'PAYMENT_PAID', { provider: 'uzum' });
  }

  res.json({ ok: true });
}));

router.get('/providers/status', (req, res) => {
  res.json({
    click: config.click.enabled,
    payme: config.payme.enabled,
    uzum: config.uzum.enabled,
    payme_auth_header_example: config.payme.enabled ? paymeAuthHeader() : null
  });
});

module.exports = router;
