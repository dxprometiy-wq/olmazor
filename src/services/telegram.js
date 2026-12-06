'use strict';

const crypto = require('crypto');
const config = require('../config');

const API = 'https://api.telegram.org';

async function callTelegram(method, payload) {
  if (!config.telegram.token) return { ok: false, skipped: true, reason: 'TELEGRAM_BOT_TOKEN is not set' };
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const response = await fetch(`${API}/bot${config.telegram.token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    clearTimeout(timer);
    const body = await response.json().catch(() => ({}));
    if (!response.ok || body.ok === false) {
      console.error(`[telegram] ${method} failed:`, body.description || response.status);
      return { ok: false, error: body.description || `HTTP ${response.status}` };
    }
    return { ok: true, result: body.result };
  } catch (error) {
    console.error(`[telegram] ${method} error:`, error.message);
    return { ok: false, error: error.message };
  }
}

function formatMoney(amount) {
  return `${Number(amount || 0).toLocaleString('ru-RU')} UZS`;
}

function paymentLabel(method) {
  return {
    cash: 'Naqd pul',
    click: 'Click',
    payme: 'Payme',
    uzum: 'Uzum'
  }[method] || method;
}

function orderText(order, items) {
  const lines = [];
  lines.push('NANO BURGER - YANGI BUYURTMA');
  lines.push(`Buyurtma: ${order.order_number}`);
  lines.push(`Mijoz: ${order.customer_name || '-'}`);
  lines.push(`Telefon: ${order.phone || '-'}`);
  lines.push('---');
  (items || []).forEach((item) => {
    const options = Array.isArray(item.options) && item.options.length
      ? ` (${item.options.map((o) => o.name_uz || o.name || o).join(', ')})`
      : '';
    lines.push(`${item.quantity} x ${item.name_uz}${options} = ${formatMoney(item.line_total)}`);
  });
  lines.push('---');
  lines.push(`Jami: ${formatMoney(order.total)}`);
  lines.push(`To'lov: ${paymentLabel(order.payment_method)}`);
  const address = [order.address, order.house && `uy ${order.house}`, order.entrance && `kirish ${order.entrance}`,
    order.floor && `qavat ${order.floor}`, order.apartment && `xonadon ${order.apartment}`]
    .filter(Boolean).join(', ');
  lines.push(`Manzil: ${address || '-'}`);
  if (order.delivery_note) lines.push(`Izoh: ${order.delivery_note}`);
  lines.push(`Vaqt: ${new Date(order.created_at).toLocaleString('uz-UZ')}`);
  return lines.join('\n');
}

/** Send a new order to the configured Telegram group. Never throws. */
async function notifyNewOrder(order, items) {
  if (!config.telegram.groupChatId) {
    return { ok: false, skipped: true, reason: 'GROUP_CHAT_ID is not set' };
  }
  return callTelegram('sendMessage', {
    chat_id: config.telegram.groupChatId,
    text: orderText(order, items),
    disable_web_page_preview: true
  });
}

async function notifyAdmin(text) {
  if (!config.telegram.adminChatId) return { ok: false, skipped: true, reason: 'ADMIN_CHAT_ID is not set' };
  return callTelegram('sendMessage', { chat_id: config.telegram.adminChatId, text });
}

async function sendMessage(chatId, text, extra = {}) {
  if (!chatId) return { ok: false, skipped: true };
  return callTelegram('sendMessage', { chat_id: chatId, text, ...extra });
}

/**
 * Validate Telegram Mini App initData exactly as Telegram documents it.
 * https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
 */
function validateInitData(initData, botToken, maxAgeSeconds = 86400) {
  if (!initData || typeof initData !== 'string') return { ok: false, error: 'initData is missing' };
  if (!botToken) return { ok: false, error: 'TELEGRAM_BOT_TOKEN is not configured' };

  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) return { ok: false, error: 'hash is missing' };
  params.delete('hash');

  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');

  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const expected = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
  const expectedBuffer = Buffer.from(expected);
  const hashBuffer = Buffer.from(hash);
  if (expectedBuffer.length !== hashBuffer.length || !crypto.timingSafeEqual(expectedBuffer, hashBuffer)) {
    return { ok: false, error: 'Signature is invalid' };
  }

  const authDate = Number(params.get('auth_date') || 0);
  if (!authDate || (Date.now() / 1000 - authDate) > maxAgeSeconds) {
    return { ok: false, error: 'initData has expired' };
  }

  let user = null;
  try {
    user = JSON.parse(params.get('user') || 'null');
  } catch (_) {
    user = null;
  }
  if (!user || !user.id) return { ok: false, error: 'Telegram user is missing' };

  return { ok: true, user, authDate };
}

module.exports = {
  callTelegram,
  notifyNewOrder,
  notifyAdmin,
  sendMessage,
  validateInitData,
  orderText
};
