'use strict';

const express = require('express');
const db = require('../db');
const config = require('../config');
const session = require('../session');
const settingsService = require('../services/settings');
const { asyncHandler, notFound, badRequest } = require('../util');

const router = express.Router();

function mapProduct(row) {
  return {
    id: row.id,
    slug: row.slug,
    category_id: row.category_id,
    category_slug: row.category_slug,
    name_uz: row.name_uz,
    name_ru: row.name_ru,
    description_uz: row.description_uz,
    description_ru: row.description_ru,
    ingredients_uz: row.ingredients_uz,
    ingredients_ru: row.ingredients_ru,
    image_url: row.image_url,
    price: row.price,
    old_price: row.old_price,
    discount_percent: row.discount_percent,
    rating: Number(row.rating),
    review_count: row.review_count,
    is_available: row.is_available,
    is_popular: row.is_popular,
    is_new: row.is_new,
    prep_minutes: row.prep_minutes
  };
}

router.get('/categories', asyncHandler(async (req, res) => {
  const categories = await db.many(
    `SELECT c.*, (SELECT count(*)::int FROM products p WHERE p.category_id = c.id AND p.is_available) AS product_count
       FROM categories c
      WHERE c.is_active = true
      ORDER BY c.sort_order, c.id`
  );
  res.json({ categories });
}));

router.get('/products', asyncHandler(async (req, res) => {
  const conditions = ['p.is_available = true'];
  const values = [];

  if (req.query.category) {
    values.push(req.query.category);
    conditions.push(`c.slug = $${values.length}`);
  }
  if (req.query.search) {
    values.push(`%${String(req.query.search).trim().toLowerCase()}%`);
    conditions.push(`(lower(p.name_uz) LIKE $${values.length} OR lower(p.name_ru) LIKE $${values.length} OR lower(p.description_uz) LIKE $${values.length})`);
  }
  if (req.query.popular === 'true') conditions.push('p.is_popular = true');
  if (req.query.new === 'true') conditions.push('p.is_new = true');
  if (req.query.discounted === 'true') conditions.push('p.discount_percent > 0');

  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 100));
  values.push(limit);

  const rows = await db.many(
    `SELECT p.*, c.slug AS category_slug
       FROM products p
       LEFT JOIN categories c ON c.id = p.category_id
      WHERE ${conditions.join(' AND ')}
      ORDER BY p.sort_order, p.id
      LIMIT $${values.length}`,
    values
  );

  const favoriteIds = req.user
    ? (await db.many('SELECT product_id FROM favorites WHERE user_id = $1', [req.user.id])).map((row) => row.product_id)
    : [];

  res.json({
    products: rows.map((row) => ({ ...mapProduct(row), is_favorite: favoriteIds.includes(row.id) })),
    total: rows.length
  });
}));

router.get('/products/:id', asyncHandler(async (req, res) => {
  const row = await db.one(
    `SELECT p.*, c.slug AS category_slug FROM products p
       LEFT JOIN categories c ON c.id = p.category_id
      WHERE p.id = $1 OR p.slug = $2 LIMIT 1`,
    [Number(req.params.id) || 0, String(req.params.id)]
  );
  if (!row) throw notFound('Product not found', 'PRODUCT_NOT_FOUND');
  const options = await db.many(
    'SELECT id, group_name, name_uz, name_ru, price, is_default FROM product_options WHERE product_id = $1 ORDER BY sort_order, id',
    [row.id]
  );
  const favorite = req.user
    ? await db.one('SELECT 1 FROM favorites WHERE user_id = $1 AND product_id = $2', [req.user.id, row.id])
    : null;
  const related = await db.many(
    `SELECT id, name_uz, name_ru, image_url, price, discount_percent, rating
       FROM products
      WHERE category_id = $1 AND id <> $2 AND is_available = true
      ORDER BY is_popular DESC, sort_order LIMIT 4`,
    [row.category_id, row.id]
  );
  res.json({
    product: { ...mapProduct(row), options, is_favorite: Boolean(favorite) },
    related
  });
}));

router.get('/favorites', session.requireAuth, asyncHandler(async (req, res) => {
  const rows = await db.many(
    `SELECT p.*, c.slug AS category_slug FROM favorites f
       JOIN products p ON p.id = f.product_id
       LEFT JOIN categories c ON c.id = p.category_id
      WHERE f.user_id = $1 ORDER BY f.created_at DESC`,
    [req.user.id]
  );
  res.json({ products: rows.map((row) => ({ ...mapProduct(row), is_favorite: true })) });
}));

router.post('/favorites/:productId', session.requireAuth, asyncHandler(async (req, res) => {
  const productId = Number(req.params.productId);
  const product = await db.one('SELECT id FROM products WHERE id = $1', [productId]);
  if (!product) throw notFound('Product not found', 'PRODUCT_NOT_FOUND');
  await db.query(
    'INSERT INTO favorites (user_id, product_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
    [req.user.id, productId]
  );
  res.json({ ok: true, is_favorite: true });
}));

router.delete('/favorites/:productId', session.requireAuth, asyncHandler(async (req, res) => {
  await db.query('DELETE FROM favorites WHERE user_id = $1 AND product_id = $2', [req.user.id, Number(req.params.productId)]);
  res.json({ ok: true, is_favorite: false });
}));

router.get('/reviews', asyncHandler(async (req, res) => {
  const limit = Math.min(50, Number(req.query.limit) || 8);
  const rows = await db.many(
    `SELECT r.id, r.rating, r.comment, r.created_at, u.full_name AS customer_name
       FROM reviews r
       LEFT JOIN users u ON u.id = r.customer_id
      WHERE r.is_published = true AND r.comment IS NOT NULL AND length(r.comment) > 0
      ORDER BY r.created_at DESC
      LIMIT $1`,
    [limit]
  );
  const reviews = rows.map((row) => {
    const name = row.customer_name || 'Mijoz';
    const parts = name.trim().split(/\s+/);
    return {
      id: row.id,
      rating: row.rating,
      comment: row.comment,
      created_at: row.created_at,
      author: parts.length > 1 ? `${parts[0]} ${parts[1][0]}.` : parts[0]
    };
  });
  const summary = await db.one(
    'SELECT count(*)::int AS count, COALESCE(round(avg(rating)::numeric, 1), 0) AS average FROM reviews WHERE is_published = true'
  );
  res.json({ reviews, summary: { count: summary.count, average: Number(summary.average) } });
}));

router.get('/restaurant', asyncHandler(async (req, res) => {
  const settings = await settingsService.getSettings();
  const zones = await db.many('SELECT id, name, fee, min_order, eta_minutes FROM delivery_zones WHERE is_active ORDER BY id');
  res.json({
    name: settings.restaurant_name,
    phone: settings.phone,
    email: settings.email,
    address: settings.address,
    lat: Number(settings.lat),
    lng: Number(settings.lng),
    working_hours: settings.working_hours,
    delivery_fee: Number(settings.delivery_fee),
    free_delivery_from: Number(settings.free_delivery_from),
    min_order: Number(settings.min_order),
    default_eta_minutes: Number(settings.default_eta_minutes),
    about_uz: settings.about_uz,
    about_ru: settings.about_ru,
    zones,
    gallery: [
      '/assets/images/interior.jpg',
      '/assets/images/hero.jpg',
      '/assets/images/promo-combo.jpg',
      '/assets/images/promo-pizza.jpg'
    ]
  });
}));

router.get('/config', asyncHandler(async (req, res) => {
  res.json({
    currency: 'UZS',
    languages: ['uz', 'ru'],
    default_language: 'uz',
    payments: {
      cash: true,
      click: config.click.enabled,
      payme: config.payme.enabled,
      uzum: config.uzum.enabled
    },
    telegram_mini_app: Boolean(config.telegram.token),
    push: { enabled: config.vapid.enabled, publicKey: config.vapid.publicKey },
    webrtc: {
      iceServers: require('../security').webrtcConfig().iceServers
    },
    map_provider: config.mapProvider,
    dev_otp: config.allowDevOtpResponse
  });
}));

router.get('/search-suggestions', asyncHandler(async (req, res) => {
  const term = String(req.query.q || '').trim();
  if (term.length < 2) return res.json({ suggestions: [] });
  const rows = await db.many(
    `SELECT id, name_uz, name_ru, image_url, price FROM products
      WHERE is_available = true AND (lower(name_uz) LIKE $1 OR lower(name_ru) LIKE $1)
      ORDER BY is_popular DESC LIMIT 6`,
    [`%${term.toLowerCase()}%`]
  );
  res.json({ suggestions: rows });
}));

module.exports = { router, mapProduct };
