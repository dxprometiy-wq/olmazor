'use strict';

const express = require('express');
const db = require('../db');
const session = require('../session');
const realtime = require('../realtime');
const { asyncHandler, forbidden, notFound, conflict, badRequest } = require('../util');

const router = express.Router();

router.use(session.requireAuth);

async function conversationAccess(orderId, user) {
  const order = await db.one('SELECT * FROM orders WHERE id = $1', [orderId]);
  if (!order) throw notFound('Order not found', 'ORDER_NOT_FOUND');

  const isCustomer = order.customer_id === user.id;
  const isCourier = order.courier_id === user.id;
  if (!isCustomer && !isCourier && !session.isStaff(user)) {
    throw forbidden('Bu suhbatga ruxsat yo\'q', 'CHAT_FORBIDDEN');
  }

  let conversation = await db.one('SELECT * FROM chat_conversations WHERE order_id = $1', [orderId]);
  if (!conversation && order.courier_id) {
    conversation = await db.one(
      `INSERT INTO chat_conversations (order_id, customer_id, courier_id)
       VALUES ($1, $2, $3)
       ON CONFLICT (order_id) DO UPDATE SET courier_id = EXCLUDED.courier_id
       RETURNING *`,
      [orderId, order.customer_id, order.courier_id]
    );
  }
  if (!conversation) throw notFound('Suhbat hali ochilmagan', 'CHAT_NOT_OPEN');
  return { order, conversation };
}

router.get('/:id/chat', asyncHandler(async (req, res) => {
  const { order, conversation } = await conversationAccess(req.params.id, req.user);
  const messages = await db.many(
    `SELECT m.id, m.sender_id, m.body, m.created_at, m.read_at, u.full_name AS sender_name
       FROM chat_messages m LEFT JOIN users u ON u.id = m.sender_id
      WHERE m.conversation_id = $1 ORDER BY m.created_at ASC LIMIT 200`,
    [conversation.id]
  );
  res.json({
    conversation: {
      id: conversation.id,
      status: conversation.status,
      courier_id: order.courier_id,
      customer_id: order.customer_id,
      order_number: order.order_number
    },
    messages
  });
}));

router.post('/:id/chat', asyncHandler(async (req, res) => {
  const { order, conversation } = await conversationAccess(req.params.id, req.user);
  if (conversation.status !== 'open') throw conflict('Suhbat yopilgan', 'CHAT_CLOSED');
  const body = String(req.body.body || '').trim().slice(0, 2000);
  if (!body) throw badRequest('Xabar bo\'sh', 'EMPTY_MESSAGE');

  const message = await db.one(
    `INSERT INTO chat_messages (conversation_id, sender_id, body) VALUES ($1, $2, $3) RETURNING *`,
    [conversation.id, req.user.id, body]
  );
  const packet = {
    id: message.id,
    conversation_id: conversation.id,
    order_id: order.id,
    sender_id: req.user.id,
    sender_name: req.user.full_name,
    body: message.body,
    created_at: message.created_at
  };
  realtime.emitToConversation(conversation.id, 'NEW_CHAT_MESSAGE', packet);
  const otherId = conversation.customer_id === req.user.id ? conversation.courier_id : conversation.customer_id;
  if (otherId) realtime.emitToUser(otherId, 'NEW_CHAT_MESSAGE', packet);

  res.status(201).json({ ok: true, message: packet });
}));

router.post('/:id/chat/read', asyncHandler(async (req, res) => {
  const { conversation } = await conversationAccess(req.params.id, req.user);
  await db.query(
    `UPDATE chat_messages SET read_at = now()
      WHERE conversation_id = $1 AND sender_id <> $2 AND read_at IS NULL`,
    [conversation.id, req.user.id]
  );
  realtime.emitToConversation(conversation.id, 'CHAT_READ', {
    conversation_id: conversation.id,
    reader_id: req.user.id
  });
  res.json({ ok: true });
}));

module.exports = router;
