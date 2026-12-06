'use strict';

const db = require('../db');
const security = require('../security');
const settingsService = require('./settings');
const { badRequest } = require('../util');

const CART_COOKIE = 'nb_cart';

async function resolveCart(req, res) {
  if (req.user) {
    const existing = await db.one('SELECT * FROM carts WHERE user_id = $1', [req.user.id]);
    if (existing) return existing;
    return db.one('INSERT INTO carts (user_id) VALUES ($1) RETURNING *', [req.user.id]);
  }

  let guestToken = req.cookies ? req.cookies[CART_COOKIE] : null;
  if (!guestToken) {
    guestToken = security.randomToken(16);
    res.cookie(CART_COOKIE, guestToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: require('../config').isProduction,
      maxAge: 30 * 24 * 60 * 60 * 1000,
      path: '/'
    });
  }
  const existing = await db.one('SELECT * FROM carts WHERE guest_token = $1', [guestToken]);
  if (existing) return existing;
  return db.one('INSERT INTO carts (guest_token) VALUES ($1) RETURNING *', [guestToken]);
}

async function loadCart(cartId) {
  const rows = await db.many(
    `SELECT ci.id, ci.product_id, ci.quantity, ci.options,
            p.name_uz, p.name_ru, p.image_url, p.price, p.is_available, p.slug
       FROM cart_items ci
       JOIN products p ON p.id = ci.product_id
      WHERE ci.cart_id = $1
      ORDER BY ci.created_at`,
    [cartId]
  );

  const items = [];
  for (const row of rows) {
    const optionIds = Array.isArray(row.options) ? row.options.map((option) => Number(option.id || option)) : [];
    const optionRows = optionIds.length
      ? await db.many('SELECT id, name_uz, name_ru, price FROM product_options WHERE id = ANY($1::int[])', [optionIds])
      : [];
    const unitPrice = row.price + optionRows.reduce((sum, option) => sum + option.price, 0);
    items.push({
      id: row.id,
      product_id: row.product_id,
      slug: row.slug,
      name_uz: row.name_uz,
      name_ru: row.name_ru,
      image_url: row.image_url,
      base_price: row.price,
      unit_price: unitPrice,
      quantity: row.quantity,
      options: optionRows,
      line_total: unitPrice * row.quantity,
      is_available: row.is_available
    });
  }

  const settings = await settingsService.getSettings();
  const subtotal = items.reduce((sum, item) => sum + item.line_total, 0);
  let deliveryFee = Number(settings.delivery_fee || 0);
  if (settings.free_delivery_from && subtotal >= Number(settings.free_delivery_from)) deliveryFee = 0;
  if (!items.length) deliveryFee = 0;

  return {
    items,
    item_count: items.reduce((sum, item) => sum + item.quantity, 0),
    subtotal,
    delivery_fee: deliveryFee,
    total: subtotal + deliveryFee,
    min_order: Number(settings.min_order || 0),
    free_delivery_from: Number(settings.free_delivery_from || 0)
  };
}

async function addItem(cartId, { productId, quantity = 1, optionIds = [] }) {
  const product = await db.one('SELECT * FROM products WHERE id = $1', [productId]);
  if (!product) throw badRequest('Product not found', 'PRODUCT_NOT_FOUND');
  if (!product.is_available) throw badRequest('Product is not available', 'PRODUCT_UNAVAILABLE');

  const ids = [...new Set(optionIds.map(Number).filter(Boolean))].sort((a, b) => a - b);
  const options = ids.length
    ? await db.many('SELECT id, price FROM product_options WHERE id = ANY($1::int[]) AND product_id = $2', [ids, productId])
    : [];
  const unitPrice = product.price + options.reduce((sum, option) => sum + option.price, 0);
  const optionsKey = ids.join(',');
  const qty = Math.max(1, Math.min(99, Number(quantity) || 1));

  await db.query(
    `INSERT INTO cart_items (cart_id, product_id, quantity, options, options_key, unit_price)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (cart_id, product_id, options_key)
     DO UPDATE SET quantity = LEAST(cart_items.quantity + EXCLUDED.quantity, 99)`,
    [cartId, productId, qty, JSON.stringify(ids.map((id) => ({ id }))), optionsKey, unitPrice]
  );
  await db.query('UPDATE carts SET updated_at = now() WHERE id = $1', [cartId]);
}

async function updateItem(cartId, itemId, quantity) {
  const qty = Number(quantity);
  if (!Number.isInteger(qty) || qty < 1 || qty > 99) throw badRequest('Invalid quantity', 'INVALID_QUANTITY');
  const updated = await db.one(
    'UPDATE cart_items SET quantity = $3 WHERE id = $1 AND cart_id = $2 RETURNING *',
    [itemId, cartId, qty]
  );
  if (!updated) throw badRequest('Cart item not found', 'CART_ITEM_NOT_FOUND');
}

async function removeItem(cartId, itemId) {
  await db.query('DELETE FROM cart_items WHERE id = $1 AND cart_id = $2', [itemId, cartId]);
}

async function clearCart(cartId) {
  await db.query('DELETE FROM cart_items WHERE cart_id = $1', [cartId]);
}

/** Move a guest cart onto the user's cart after login. */
async function mergeGuestCart(guestToken, userId) {
  if (!guestToken) return;
  const guestCart = await db.one('SELECT * FROM carts WHERE guest_token = $1', [guestToken]);
  if (!guestCart) return;
  let userCart = await db.one('SELECT * FROM carts WHERE user_id = $1', [userId]);
  if (!userCart) {
    userCart = await db.one('INSERT INTO carts (user_id) VALUES ($1) RETURNING *', [userId]);
  }
  const items = await db.many('SELECT * FROM cart_items WHERE cart_id = $1', [guestCart.id]);
  for (const item of items) {
    await db.query(
      `INSERT INTO cart_items (cart_id, product_id, quantity, options, options_key, unit_price)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (cart_id, product_id, options_key)
       DO UPDATE SET quantity = LEAST(cart_items.quantity + EXCLUDED.quantity, 99)`,
      [userCart.id, item.product_id, item.quantity, JSON.stringify(item.options), item.options_key, item.unit_price]
    );
  }
  await db.query('DELETE FROM carts WHERE id = $1', [guestCart.id]);
}

module.exports = { CART_COOKIE, resolveCart, loadCart, addItem, updateItem, removeItem, clearCart, mergeGuestCart };
