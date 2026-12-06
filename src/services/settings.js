'use strict';

const db = require('../db');
const config = require('../config');

const DEFAULTS = {
  restaurant_name: 'NANO BURGER',
  phone: '+998 90 000 00 00',
  email: 'hello@nanoburger.uz',
  address: "Toshkent, Amir Temur ko'chasi 1",
  lat: config.restaurant.lat,
  lng: config.restaurant.lng,
  currency: 'UZS',
  default_language: 'uz',
  working_hours: { open: '10:00', close: '23:00', days: 'mon-sun' },
  delivery_fee: 12000,
  free_delivery_from: 150000,
  min_order: 25000,
  default_eta_minutes: 35,
  dispatch_invite_count: config.dispatch.inviteCount,
  dispatch_offer_seconds: config.dispatch.offerSeconds,
  dispatch_retry_seconds: config.dispatch.retrySeconds,
  arrival_radius_meters: config.dispatch.arrivalRadius,
  chat_close_after_delivery_minutes: 30,
  courier_speed_kmh: 25,
  support_phone: '+998 90 000 00 00',
  about_uz: "NANO BURGER - Toshkentdagi premium burger oshxonasi. Har bir buyurtma yangi mahsulotlardan, aniq retsept bo'yicha tayyorlanadi.",
  about_ru: 'NANO BURGER - премиальная бургерная в Ташкенте. Каждый заказ готовится из свежих продуктов по точному рецепту.'
};

let cache = null;
let cacheAt = 0;

async function getSettings(force = false) {
  if (!force && cache && Date.now() - cacheAt < 5000) return cache;
  const rows = await db.many('SELECT key, value FROM restaurant_settings');
  const settings = { ...DEFAULTS };
  rows.forEach((row) => {
    settings[row.key] = row.value;
  });
  cache = settings;
  cacheAt = Date.now();
  return settings;
}

async function updateSettings(patch, userId) {
  const keys = Object.keys(patch || {});
  if (!keys.length) return getSettings(true);
  for (const key of keys) {
    if (!(key in DEFAULTS)) continue;
    await db.query(
      `INSERT INTO restaurant_settings (key, value) VALUES ($1, $2)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [key, JSON.stringify(patch[key])]
    );
  }
  cache = null;
  return getSettings(true);
}

function invalidate() {
  cache = null;
}

module.exports = { DEFAULTS, getSettings, updateSettings, invalidate };
