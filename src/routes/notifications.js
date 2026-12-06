'use strict';

const express = require('express');
const db = require('../db');
const session = require('../session');
const config = require('../config');
const { asyncHandler, badRequest } = require('../util');

const router = express.Router();

router.use(session.requireAuth);

router.get('/', asyncHandler(async (req, res) => {
  const notifications = await db.many(
    `SELECT * FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50`,
    [req.user.id]
  );
  const unread = await db.one(
    'SELECT count(*)::int AS count FROM notifications WHERE user_id = $1 AND is_read = false',
    [req.user.id]
  );
  res.json({ notifications, unread: unread.count });
}));

router.post('/:id/read', asyncHandler(async (req, res) => {
  await db.query(
    'UPDATE notifications SET is_read = true WHERE id = $1 AND user_id = $2',
    [req.params.id, req.user.id]
  );
  res.json({ ok: true });
}));

router.post('/read-all', asyncHandler(async (req, res) => {
  await db.query('UPDATE notifications SET is_read = true WHERE user_id = $1 AND is_read = false', [req.user.id]);
  res.json({ ok: true });
}));

router.get('/push/key', (req, res) => {
  res.json({ enabled: config.vapid.enabled, publicKey: config.vapid.publicKey });
});

router.post('/push/subscribe', asyncHandler(async (req, res) => {
  const subscription = req.body && req.body.subscription ? req.body.subscription : req.body;
  if (!subscription || !subscription.endpoint) throw badRequest('Invalid subscription', 'INVALID_SUBSCRIPTION');
  await db.query(
    `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth`,
    [req.user.id, subscription.endpoint,
      subscription.keys ? subscription.keys.p256dh : null,
      subscription.keys ? subscription.keys.auth : null]
  );
  res.status(201).json({ ok: true });
}));

router.delete('/push/subscribe', asyncHandler(async (req, res) => {
  if (req.body && req.body.endpoint) {
    await db.query('DELETE FROM push_subscriptions WHERE endpoint = $1 AND user_id = $2', [req.body.endpoint, req.user.id]);
  }
  res.json({ ok: true });
}));

module.exports = router;
