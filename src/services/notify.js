'use strict';

const db = require('../db');
const realtime = require('../realtime');
const config = require('../config');
const webpush = require('./webpush');

/** Persist a notification, push it over the socket and (optionally) Web Push. */
async function notifyUser(userId, { type, title, body, data = {}, sound = false }) {
  if (!userId) return null;
  try {
    const notification = await db.one(
      `INSERT INTO notifications (user_id, type, title, body, data)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [userId, type, title, body || null, data]
    );
    realtime.emitToUser(userId, 'NOTIFICATION', {
      id: notification.id,
      type,
      title,
      body,
      data,
      sound,
      created_at: notification.created_at
    });
    webpush.sendToUser(userId, { title, body, data, type }).catch(() => {});
    return notification;
  } catch (error) {
    console.error('[notify] failed:', error.message);
    return null;
  }
}

async function notifyRole(roleCode, payload) {
  try {
    const users = await db.many(
      `SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id
        WHERE r.code = $1 AND u.status = 'active'`,
      [roleCode]
    );
    await Promise.all(users.map((u) => notifyUser(u.id, payload)));
  } catch (error) {
    console.error('[notify] role broadcast failed:', error.message);
  }
}

async function notifyStaff(payload) {
  await Promise.all(['super_admin', 'admin', 'manager'].map((role) => notifyRole(role, payload)));
}

module.exports = { notifyUser, notifyRole, notifyStaff, config };
