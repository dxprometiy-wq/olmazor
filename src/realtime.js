'use strict';

const { Server } = require('socket.io');
const db = require('./db');
const session = require('./session');
const { parseCookies } = require('./util');

let io = null;

const ACTIVE_DELIVERY_STATUSES = ['COURIER_ASSIGNED', 'AT_RESTAURANT', 'PICKED_UP', 'ARRIVED'];

function getIO() {
  return io;
}

function emitToUser(userId, event, payload) {
  if (!io || !userId) return;
  io.to(`user:${userId}`).emit(event, payload);
}

function emitToRole(roleCode, event, payload) {
  if (!io) return;
  io.to(`role:${roleCode}`).emit(event, payload);
}

function emitToAdmins(event, payload) {
  ['super_admin', 'admin', 'manager'].forEach((role) => emitToRole(role, event, payload));
}

function emitToOrder(orderId, event, payload) {
  if (!io) return;
  io.to(`order:${orderId}`).emit(event, payload);
}

function emitToConversation(conversationId, event, payload) {
  if (!io) return;
  io.to(`conversation:${conversationId}`).emit(event, payload);
}

async function loadOrderForUser(orderId, user) {
  const order = await db.one('SELECT * FROM orders WHERE id = $1', [orderId]);
  if (!order) return null;
  if (user.role === 'customer') return order.customer_id === user.id ? order : null;
  if (user.role === 'courier') return order.courier_id === user.id ? order : null;
  if (session.isStaff(user)) return order;
  return null;
}

async function conversationForUser(orderId, user) {
  const conversation = await db.one('SELECT * FROM chat_conversations WHERE order_id = $1', [orderId]);
  if (!conversation) return null;
  if (conversation.customer_id === user.id || conversation.courier_id === user.id) return conversation;
  if (session.isStaff(user)) return conversation;
  return null;
}

function initRealtime(httpServer) {
  io = new Server(httpServer, {
    cors: { origin: true, credentials: true },
    maxHttpBufferSize: 200000
  });

  io.use(async (socket, next) => {
    const user = await session.getUserFromRequest(socket.request);
    socket.user = user || null;
    socket.courierProfile = null;
    next();
  });

  io.on('connection', async (socket) => {
    const user = socket.user;
    if (!user) {
      socket.join('public');
      // Answer explicitly so clients are not left waiting forever.
      socket.on('order:subscribe', (orderId, ack) => ack && ack({ ok: false, error: 'unauthorized' }));
      socket.on('chat:join', (orderId, ack) => ack && ack({ ok: false, error: 'unauthorized' }));
      return;
    }

    socket.join(`user:${user.id}`);
    socket.join(`role:${user.role}`);
    socket.emit('CONNECTED', { user: { id: user.id, role: user.role, full_name: user.full_name } });

    if (user.role === 'courier') {
      try {
        const profile = await db.one('SELECT * FROM courier_profiles WHERE user_id = $1', [user.id]);
        socket.courierProfile = profile;
        if (profile) {
          await db.query(
            `INSERT INTO courier_sessions (courier_id, socket_id, ip, user_agent)
             VALUES ($1, $2, $3, $4)`,
            [profile.id, socket.id, socket.request.socket.remoteAddress, (socket.request.headers['user-agent'] || '').slice(0, 250)]
          );
          await db.query('UPDATE courier_profiles SET last_heartbeat_at = now() WHERE id = $1', [profile.id]);
          socket.join(`courier:${profile.id}`);
          const active = await db.one(
            `SELECT order_id FROM courier_assignments WHERE courier_id = $1 AND status = 'active' LIMIT 1`,
            [user.id]
          );
          socket.emit('COURIER_STATE', { profile, activeOrderId: active ? active.order_id : null });
        }
      } catch (error) {
        console.error('[socket] courier setup failed:', error.message);
      }
    }

    // --- order room subscription ------------------------------------------
    socket.on('order:subscribe', async (orderId, ack) => {
      try {
        const order = await loadOrderForUser(orderId, user);
        if (!order) return ack && ack({ ok: false, error: 'forbidden' });
        socket.join(`order:${orderId}`);
        ack && ack({ ok: true });
      } catch (error) {
        ack && ack({ ok: false, error: error.message });
      }
    });

    // --- courier heartbeat -------------------------------------------------
    socket.on('courier:heartbeat', async () => {
      if (!socket.courierProfile) return;
      await db.query('UPDATE courier_profiles SET last_heartbeat_at = now() WHERE id = $1', [socket.courierProfile.id]);
    });

    // --- live courier location (active deliveries only) --------------------
    socket.on('courier:location', async (payload, ack) => {
      try {
        if (user.role !== 'courier' || !socket.courierProfile) {
          return ack && ack({ ok: false, error: 'forbidden' });
        }
        const lat = Number(payload && payload.lat);
        const lng = Number(payload && payload.lng);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
          return ack && ack({ ok: false, error: 'invalid_coordinates' });
        }
        const assignment = await db.one(
          `SELECT o.* FROM courier_assignments ca
             JOIN orders o ON o.id = ca.order_id
            WHERE ca.courier_id = $1 AND ca.status = 'active'
            LIMIT 1`,
          [user.id]
        );
        if (!assignment || !ACTIVE_DELIVERY_STATUSES.includes(assignment.status)) {
          return ack && ack({ ok: false, error: 'no_active_delivery' });
        }
        const accuracy = payload.accuracy !== undefined ? Number(payload.accuracy) : null;
        await db.query(
          `INSERT INTO courier_locations (courier_id, order_id, lat, lng, accuracy)
           VALUES ($1, $2, $3, $4, $5)`,
          [socket.courierProfile.id, assignment.id, lat, lng, accuracy]
        );
        await db.query(
          `UPDATE courier_profiles
              SET current_lat = $2, current_lng = $3, location_updated_at = now(), last_heartbeat_at = now()
            WHERE id = $1`,
          [socket.courierProfile.id, lat, lng]
        );
        const packet = {
          order_id: assignment.id,
          courier_id: user.id,
          lat,
          lng,
          accuracy,
          recorded_at: new Date().toISOString()
        };
        emitToOrder(assignment.id, 'COURIER_LOCATION_UPDATED', packet);
        io.to('role:admin').to('role:super_admin').to('role:manager').emit('COURIER_LOCATION_UPDATED', packet);
        ack && ack({ ok: true });
      } catch (error) {
        ack && ack({ ok: false, error: error.message });
      }
    });

    // --- chat --------------------------------------------------------------
    socket.on('chat:join', async (orderId, ack) => {
      const conversation = await conversationForUser(orderId, user);
      if (!conversation) return ack && ack({ ok: false, error: 'forbidden' });
      socket.join(`conversation:${conversation.id}`);
      ack && ack({ ok: true, conversationId: conversation.id, status: conversation.status });
    });

    socket.on('chat:message', async (payload, ack) => {
      try {
        const orderId = payload && payload.orderId;
        const body = String((payload && payload.body) || '').trim().slice(0, 2000);
        if (!body) return ack && ack({ ok: false, error: 'empty_message' });
        const conversation = await conversationForUser(orderId, user);
        if (!conversation) return ack && ack({ ok: false, error: 'forbidden' });
        if (conversation.status !== 'open') return ack && ack({ ok: false, error: 'conversation_closed' });

        const message = await db.one(
          `INSERT INTO chat_messages (conversation_id, sender_id, body)
           VALUES ($1, $2, $3) RETURNING *`,
          [conversation.id, user.id, body]
        );
        const packet = {
          id: message.id,
          conversation_id: conversation.id,
          order_id: orderId,
          sender_id: user.id,
          sender_name: user.full_name,
          body: message.body,
          created_at: message.created_at,
          delivered_at: new Date().toISOString()
        };
        emitToConversation(conversation.id, 'NEW_CHAT_MESSAGE', packet);
        const otherId = conversation.customer_id === user.id ? conversation.courier_id : conversation.customer_id;
        if (otherId) {
          emitToUser(otherId, 'NEW_CHAT_MESSAGE', packet);
          emitToUser(otherId, 'CHAT_NOTIFICATION', { order_id: orderId, body });
        }
        ack && ack({ ok: true, message: packet });
      } catch (error) {
        ack && ack({ ok: false, error: error.message });
      }
    });

    socket.on('chat:read', async (payload, ack) => {
      try {
        const conversation = await conversationForUser(payload && payload.orderId, user);
        if (!conversation) return ack && ack({ ok: false });
        await db.query(
          `UPDATE chat_messages SET read_at = now()
            WHERE conversation_id = $1 AND sender_id <> $2 AND read_at IS NULL`,
          [conversation.id, user.id]
        );
        emitToConversation(conversation.id, 'CHAT_READ', { conversation_id: conversation.id, reader_id: user.id });
        ack && ack({ ok: true });
      } catch (error) {
        ack && ack({ ok: false });
      }
    });

    // --- voice calls (WebRTC signaling only, no audio is stored) -----------
    socket.on('voice:call', async (payload, ack) => {
      try {
        const conversation = await conversationForUser(payload && payload.orderId, user);
        if (!conversation) return ack && ack({ ok: false, error: 'forbidden' });
        if (conversation.status !== 'open') return ack && ack({ ok: false, error: 'conversation_closed' });
        const calleeId = conversation.customer_id === user.id ? conversation.courier_id : conversation.customer_id;
        if (!calleeId) return ack && ack({ ok: false, error: 'callee_unavailable' });

        const call = await db.one(
          `INSERT INTO voice_call_sessions (conversation_id, caller_id, callee_id)
           VALUES ($1, $2, $3) RETURNING *`,
          [conversation.id, user.id, calleeId]
        );
        const packet = {
          call_id: call.id,
          conversation_id: conversation.id,
          order_id: conversation.order_id,
          caller_id: user.id,
          caller_name: user.full_name,
          created_at: call.created_at
        };
        emitToUser(calleeId, 'INCOMING_VOICE_CALL', packet);
        emitToConversation(conversation.id, 'VOICE_CALL_RINGING', packet);
        ack && ack({ ok: true, call });
      } catch (error) {
        ack && ack({ ok: false, error: error.message });
      }
    });

    socket.on('voice:accept', async (payload, ack) => {
      try {
        const call = await db.one(
          `UPDATE voice_call_sessions
              SET status = 'accepted', accepted_at = now()
            WHERE id = $1 AND callee_id = $2 AND status = 'ringing'
            RETURNING *`,
          [payload && payload.callId, user.id]
        );
        if (!call) return ack && ack({ ok: false, error: 'call_not_found' });
        const packet = { call_id: call.id, order_id: null, conversation_id: call.conversation_id, accepted_by: user.id };
        emitToUser(call.caller_id, 'VOICE_CALL_ACCEPTED', packet);
        emitToConversation(call.conversation_id, 'VOICE_CALL_ACCEPTED', packet);
        ack && ack({ ok: true });
      } catch (error) {
        ack && ack({ ok: false, error: error.message });
      }
    });

    socket.on('voice:reject', async (payload, ack) => {
      const call = await db.one(
        `UPDATE voice_call_sessions SET status = 'rejected', ended_at = now(), ended_by = $2
          WHERE id = $1 AND status = 'ringing' RETURNING *`,
        [payload && payload.callId, user.id]
      );
      if (call) {
        emitToUser(call.caller_id, 'VOICE_CALL_REJECTED', { call_id: call.id });
        emitToConversation(call.conversation_id, 'VOICE_CALL_ENDED', { call_id: call.id, reason: 'rejected' });
      }
      ack && ack({ ok: Boolean(call) });
    });

    socket.on('voice:end', async (payload, ack) => {
      const call = await db.one(
        `UPDATE voice_call_sessions SET status = 'ended', ended_at = now(), ended_by = $2
          WHERE id = $1 AND (caller_id = $2 OR callee_id = $2) AND status IN ('ringing', 'accepted')
          RETURNING *`,
        [payload && payload.callId, user.id]
      );
      if (call) {
        const otherId = call.caller_id === user.id ? call.callee_id : call.caller_id;
        const packet = { call_id: call.id, ended_by: user.id };
        emitToUser(otherId, 'VOICE_CALL_ENDED', packet);
        emitToConversation(call.conversation_id, 'VOICE_CALL_ENDED', packet);
      }
      ack && ack({ ok: Boolean(call) });
    });

    socket.on('webrtc:signal', async (payload, ack) => {
      try {
        const call = await db.one(
          `SELECT * FROM voice_call_sessions
            WHERE id = $1 AND (caller_id = $2 OR callee_id = $2) AND status IN ('ringing', 'accepted')`,
          [payload && payload.callId, user.id]
        );
        if (!call) return ack && ack({ ok: false, error: 'call_not_found' });
        const otherId = call.caller_id === user.id ? call.callee_id : call.caller_id;
        emitToUser(otherId, 'WEBRTC_SIGNAL', {
          call_id: call.id,
          from: user.id,
          signal: payload.signal
        });
        ack && ack({ ok: true });
      } catch (error) {
        ack && ack({ ok: false, error: error.message });
      }
    });

    socket.on('disconnect', async () => {
      if (!socket.courierProfile) return;
      try {
        await db.query(
          `UPDATE courier_sessions SET disconnected_at = now()
            WHERE socket_id = $1 AND disconnected_at IS NULL`,
          [socket.id]
        );
      } catch (error) {
        console.error('[socket] disconnect cleanup failed:', error.message);
      }
    });
  });

  return io;
}

module.exports = {
  initRealtime,
  getIO,
  emitToUser,
  emitToRole,
  emitToAdmins,
  emitToOrder,
  emitToConversation,
  loadOrderForUser,
  ACTIVE_DELIVERY_STATUSES
};
