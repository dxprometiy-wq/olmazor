'use strict';

const config = require('../config');
const db = require('../db');

let webpush = null;
if (config.vapid.enabled) {
  try {
    // Optional dependency: only needed when VAPID keys are configured.
    webpush = require('web-push');
    webpush.setVapidDetails(config.vapid.subject, config.vapid.publicKey, config.vapid.privateKey);
  } catch (error) {
    console.warn('[webpush] VAPID keys present but "web-push" is not installed. Run: npm i web-push');
    webpush = null;
  }
}

async function sendToUser(userId, payload) {
  if (!webpush) return { sent: 0 };
  const subscriptions = await db.many('SELECT * FROM push_subscriptions WHERE user_id = $1', [userId]);
  let sent = 0;
  await Promise.all(subscriptions.map(async (sub) => {
    try {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        JSON.stringify(payload)
      );
      sent += 1;
    } catch (error) {
      if (error.statusCode === 404 || error.statusCode === 410) {
        await db.query('DELETE FROM push_subscriptions WHERE id = $1', [sub.id]);
      }
    }
  }));
  return { sent };
}

module.exports = { sendToUser, enabled: Boolean(webpush) };
