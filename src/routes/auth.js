'use strict';

const express = require('express');
const crypto = require('crypto');

const db = require('../db');
const config = require('../config');
const security = require('../security');
const session = require('../session');
const sms = require('../services/sms');
const telegram = require('../services/telegram');
const cartService = require('../services/cart');
const { asyncHandler, badRequest, forbidden, unauthorized, conflict, notFound } = require('../util');

const router = express.Router();

const OTP_TTL_SECONDS = 300;
const OTP_MAX_ATTEMPTS = 5;
const OTP_RESEND_COOLDOWN_SECONDS = 60;

function publicUser(user) {
  return {
    id: user.id,
    phone: user.phone,
    email: user.email,
    full_name: user.full_name,
    photo_url: user.photo_url,
    language: user.language,
    role: user.role || user.role_code,
    status: user.status,
    telegram_id: user.telegram_id,
    created_at: user.created_at
  };
}

async function findUserById(id) {
  return db.one(
    `SELECT u.*, r.code AS role FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = $1`,
    [id]
  );
}

async function findUserByPhone(phone) {
  return db.one(
    `SELECT u.*, r.code AS role FROM users u JOIN roles r ON r.id = u.role_id WHERE u.phone = $1`,
    [phone]
  );
}

// ---------------------------------------------------------------------------
// Customer registration / login with SMS one-time code
// ---------------------------------------------------------------------------
router.post('/otp/request', asyncHandler(async (req, res) => {
  const phone = security.normalizePhone(req.body.phone);
  if (!phone) throw badRequest("Telefon raqam formati: +998XXXXXXXXX", 'INVALID_PHONE');

  const ipLimit = security.rateLimit(`otp-ip:${req.ip}`, 20, 10 * 60 * 1000);
  if (!ipLimit.allowed) {
    return res.status(429).json({ error: 'rate_limited', message: 'Juda ko\'p so\'rov. Keyinroq urinib ko\'ring.', retry_after_ms: ipLimit.retryAfterMs });
  }
  const phoneLimit = security.rateLimit(`otp-phone:${phone}`, 3, 10 * 60 * 1000);
  if (!phoneLimit.allowed) {
    return res.status(429).json({ error: 'rate_limited', message: 'Bu raqamga juda ko\'p kod yuborildi.', retry_after_ms: phoneLimit.retryAfterMs });
  }

  const recent = await db.one(
    `SELECT created_at FROM otp_verifications
      WHERE phone = $1 AND consumed_at IS NULL
      ORDER BY created_at DESC LIMIT 1`,
    [phone]
  );
  if (recent && (Date.now() - new Date(recent.created_at).getTime()) < OTP_RESEND_COOLDOWN_SECONDS * 1000) {
    const wait = Math.ceil((OTP_RESEND_COOLDOWN_SECONDS * 1000 - (Date.now() - new Date(recent.created_at).getTime())) / 1000);
    return res.status(429).json({ error: 'cooldown', message: `Qayta yuborish uchun ${wait} soniya kuting.`, retry_after_seconds: wait });
  }

  const code = sms.createOtp();
  const codeHash = await security.hashOtp(code);
  const expiresAt = new Date(Date.now() + OTP_TTL_SECONDS * 1000);

  await db.query(
    `UPDATE otp_verifications SET consumed_at = now()
      WHERE phone = $1 AND consumed_at IS NULL`,
    [phone]
  );
  await db.query(
    `INSERT INTO otp_verifications (phone, code_hash, purpose, expires_at, ip)
     VALUES ($1, $2, 'login', $3, $4)`,
    [phone, codeHash, expiresAt, req.ip]
  );

  let delivery = { delivered: false };
  try {
    delivery = await sms.sendSms(phone, sms.verificationText(code));
  } catch (error) {
    console.error('[auth] SMS delivery failed:', error.message);
    return res.status(502).json({
      error: 'sms_failed',
      message: 'SMS yuborilmadi. Iltimos, keyinroq qayta urinib ko\'ring.'
    });
  }

  res.json({
    ok: true,
    phone,
    expires_in: OTP_TTL_SECONDS,
    delivered: Boolean(delivery.delivered),
    ...(config.allowDevOtpResponse ? { dev_code: code, dev_notice: 'Development mode: SMS gateway is not configured.' } : {})
  });
}));

router.post('/otp/verify', asyncHandler(async (req, res) => {
  const phone = security.normalizePhone(req.body.phone);
  const code = String(req.body.code || '').replace(/\D/g, '');
  if (!phone) throw badRequest('Invalid phone', 'INVALID_PHONE');
  if (code.length !== 6) throw badRequest('Kod 6 xonali bo\'lishi kerak', 'INVALID_CODE');

  const verifyLimit = security.rateLimit(`otp-verify:${phone}`, 12, 10 * 60 * 1000);
  if (!verifyLimit.allowed) {
    return res.status(429).json({ error: 'rate_limited', message: 'Juda ko\'p urinish. Keyinroq urinib ko\'ring.' });
  }

  const record = await db.one(
    `SELECT * FROM otp_verifications
      WHERE phone = $1 AND consumed_at IS NULL
      ORDER BY created_at DESC LIMIT 1`,
    [phone]
  );
  if (!record) throw badRequest('Kod topilmadi. Qaytadan so\'rang.', 'OTP_NOT_FOUND');
  if (new Date(record.expires_at).getTime() < Date.now()) {
    throw badRequest('Kod muddati tugagan. Qaytadan so\'rang.', 'OTP_EXPIRED');
  }
  if (record.attempts >= OTP_MAX_ATTEMPTS) {
    throw badRequest('Urinishlar soni tugadi. Yangi kod so\'rang.', 'OTP_ATTEMPTS_EXCEEDED');
  }

  const valid = await security.verifyOtp(code, record.code_hash);
  if (!valid) {
    await db.query('UPDATE otp_verifications SET attempts = attempts + 1 WHERE id = $1', [record.id]);
    const left = OTP_MAX_ATTEMPTS - record.attempts - 1;
    throw badRequest(`Kod noto'g'ri. ${Math.max(0, left)} urinish qoldi.`, 'INVALID_CODE');
  }

  await db.query('UPDATE otp_verifications SET consumed_at = now() WHERE id = $1', [record.id]);

  let user = await findUserByPhone(phone);
  if (!user) {
    const customerRole = await db.one("SELECT id FROM roles WHERE code = 'customer'");
    user = await db.one(
      `INSERT INTO users (role_id, phone, full_name, phone_verified_at, language)
       VALUES ($1, $2, $3, now(), 'uz')
       RETURNING *, 'customer' AS role`,
      [customerRole.id, phone, req.body.full_name || null]
    );
    await db.query(
      `INSERT INTO audit_logs (user_id, action, entity, entity_id, ip, user_agent)
       VALUES ($1, 'customer_registered', 'users', $2, $3, $4)`,
      [user.id, user.id, req.ip, (req.headers['user-agent'] || '').slice(0, 250)]
    );
  } else if (user.status === 'suspended') {
    throw forbidden('Hisobingiz bloklangan. Qo\'llab-quvvatlash xizmatiga murojaat qiling.', 'ACCOUNT_SUSPENDED');
  }

  const guestToken = req.cookies ? req.cookies[cartService.CART_COOKIE] : null;
  if (guestToken) {
    await cartService.mergeGuestCart(guestToken, user.id).catch((error) => {
      console.error('[auth] cart merge failed:', error.message);
    });
    res.clearCookie(cartService.CART_COOKIE, { path: '/' });
  }

  await session.createSession(req, res, user);
  const fresh = await findUserById(user.id);
  res.json({ ok: true, user: publicUser(fresh) });
}));

// ---------------------------------------------------------------------------
// Staff login
// ---------------------------------------------------------------------------
router.post('/staff/login', asyncHandler(async (req, res) => {
  const identifier = String(req.body.email || req.body.identifier || '').trim();
  const password = String(req.body.password || '');
  if (!identifier || !password) throw badRequest('Email/telefon va parol kerak', 'CREDENTIALS_REQUIRED');

  const limit = security.rateLimit(`staff-login:${req.ip}:${identifier.toLowerCase()}`, 8, 10 * 60 * 1000);
  if (!limit.allowed) {
    return res.status(429).json({ error: 'rate_limited', message: 'Juda ko\'p urinish. 10 daqiqadan keyin urinib ko\'ring.' });
  }

  const user = await db.one(
    `SELECT u.*, r.code AS role FROM users u JOIN roles r ON r.id = u.role_id
      WHERE lower(u.email) = lower($1) OR u.phone = $2
      LIMIT 1`,
    [identifier, security.normalizePhone(identifier) || identifier]
  );

  if (!user || !user.password_hash) throw unauthorized('Login yoki parol noto\'g\'ri', 'INVALID_CREDENTIALS');
  const valid = await security.verifyPassword(password, user.password_hash);
  if (!valid) {
    await db.query(
      `INSERT INTO audit_logs (user_id, action, entity, entity_id, ip, user_agent, meta)
       VALUES ($1, 'staff_login_failed', 'users', $2, $3, $4, '{}')`,
      [user.id, user.id, req.ip, (req.headers['user-agent'] || '').slice(0, 250)]
    );
    throw unauthorized('Login yoki parol noto\'g\'ri', 'INVALID_CREDENTIALS');
  }
  if (user.status === 'suspended') throw forbidden('Hisob bloklangan', 'ACCOUNT_SUSPENDED');
  if (user.status === 'pending') throw forbidden('Hisob hali tasdiqlanmagan', 'ACCOUNT_PENDING');
  if (!session.STAFF_ROLES.includes(user.role)) throw forbidden('Bu bo\'lim faqat xodimlar uchun', 'STAFF_ONLY');

  const guestToken = req.cookies ? req.cookies[cartService.CART_COOKIE] : null;
  if (guestToken) {
    await cartService.mergeGuestCart(guestToken, user.id).catch(() => {});
    res.clearCookie(cartService.CART_COOKIE, { path: '/' });
  }

  await session.createSession(req, res, user);
  await db.query(
    `INSERT INTO audit_logs (user_id, action, entity, entity_id, ip, user_agent)
     VALUES ($1, 'staff_login', 'users', $2, $3, $4)`,
    [user.id, user.id, req.ip, (req.headers['user-agent'] || '').slice(0, 250)]
  );

  res.json({ ok: true, user: publicUser(user), redirect: `/${user.role === 'courier' ? 'courier' : user.role === 'chef' ? 'chef' : 'admin'}` });
}));

router.get('/setup/status', asyncHandler(async (req, res) => {
  const existing = await db.one(
    `SELECT count(*)::int AS count FROM users u JOIN roles r ON r.id = u.role_id
      WHERE r.code IN ('super_admin','admin','manager','chef','courier')`
  );
  res.json({ needs_setup: existing.count === 0 });
}));

/** One-time initial super admin bootstrap (only while no staff account exists). */
router.post('/staff/setup', asyncHandler(async (req, res) => {
  const existing = await db.one(
    `SELECT count(*)::int AS count FROM users u JOIN roles r ON r.id = u.role_id
      WHERE r.code IN ('super_admin','admin','manager','chef','courier')`
  );
  if (existing.count > 0) throw conflict('Boshlang\'ich sozlash allaqachon bajarilgan', 'SETUP_COMPLETED');

  const email = String(req.body.email || config.adminEmail || '').trim();
  const password = String(req.body.password || config.adminPassword || '');
  const fullName = String(req.body.full_name || 'Super Admin').trim();
  if (!email || password.length < 8) {
    throw badRequest('Email va kamida 8 belgidan iborat parol kerak', 'INVALID_SETUP');
  }

  const role = await db.one("SELECT id FROM roles WHERE code = 'super_admin'");
  const passwordHash = await security.hashPassword(password);
  const user = await db.one(
    `INSERT INTO users (role_id, email, full_name, password_hash, status)
     VALUES ($1, lower($2), $3, $4, 'active') RETURNING *`,
    [role.id, email, fullName, passwordHash]
  );
  await db.query(
    'INSERT INTO employees (user_id, position, hired_at, approved_at) VALUES ($1, $2, CURRENT_DATE, now())',
    [user.id, 'Super Admin']
  );
  await session.createSession(req, res, { ...user, role: 'super_admin' });
  res.status(201).json({ ok: true, user: publicUser({ ...user, role: 'super_admin' }) });
}));

// ---------------------------------------------------------------------------
// Telegram Mini App login (server-side initData validation only)
// ---------------------------------------------------------------------------
router.post('/telegram', asyncHandler(async (req, res) => {
  if (!config.telegram.token) {
    return res.status(503).json({
      error: 'telegram_not_configured',
      message: 'TELEGRAM_BOT_TOKEN sozlanmagan. Mini App autentifikatsiyasi ishlamaydi.'
    });
  }
  const result = telegram.validateInitData(req.body.initData, config.telegram.token);
  if (!result.ok) return res.status(401).json({ error: 'invalid_init_data', message: result.error });

  const tg = result.user;
  const phone = security.normalizePhone(tg.phone_number);
  let user = await db.one(
    `SELECT u.*, r.code AS role FROM users u JOIN roles r ON r.id = u.role_id
      WHERE u.telegram_id = $1 OR ($2::text IS NOT NULL AND u.phone = $2)
      LIMIT 1`,
    [tg.id, phone]
  );

  if (!user) {
    const customerRole = await db.one("SELECT id FROM roles WHERE code = 'customer'");
    const fullName = [tg.first_name, tg.last_name].filter(Boolean).join(' ') || tg.username || 'Telegram user';
    user = await db.one(
      `INSERT INTO users (role_id, phone, full_name, telegram_id, phone_verified_at, language)
       VALUES ($1, $2, $3, $4, $5, 'uz')
       RETURNING *, 'customer' AS role`,
      [customerRole.id, phone, fullName, tg.id, phone ? new Date() : null]
    );
  } else if (user.status === 'suspended') {
    throw forbidden('Hisob bloklangan', 'ACCOUNT_SUSPENDED');
  } else if (!user.telegram_id) {
    await db.query('UPDATE users SET telegram_id = $2 WHERE id = $1 AND telegram_id IS NULL', [user.id, tg.id]);
  }

  await session.createSession(req, res, user);
  res.json({ ok: true, user: publicUser(user) });
}));

// ---------------------------------------------------------------------------
// Session helpers
// ---------------------------------------------------------------------------
router.get('/me', asyncHandler(async (req, res) => {
  if (!req.user) return res.status(200).json({ user: null });
  const addresses = await db.many(
    'SELECT * FROM user_addresses WHERE user_id = $1 ORDER BY is_default DESC, created_at DESC',
    [req.user.id]
  );
  const counts = req.user.role === 'customer'
    ? await db.one(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE status NOT IN ('DELIVERED','CANCELLED'))::int AS active
         FROM orders WHERE customer_id = $1`,
      [req.user.id]
    )
    : { total: 0, active: 0 };
  res.json({ user: publicUser(req.user), addresses, orders: counts });
}));

router.patch('/me', session.requireAuth, asyncHandler(async (req, res) => {
  const fullName = req.body.full_name !== undefined ? String(req.body.full_name).trim().slice(0, 120) : undefined;
  const language = ['uz', 'ru'].includes(req.body.language) ? req.body.language : undefined;
  const photoUrl = req.body.photo_url !== undefined ? String(req.body.photo_url).slice(0, 500) : undefined;

  if (fullName !== undefined && fullName.length < 2) throw badRequest('Ism kamida 2 ta belgidan iborat bo\'lsin', 'INVALID_NAME');

  // Phone: customers must verify the new number by SMS (/phone/request + /phone/confirm);
  // staff accounts sign in with a password, so they may change it directly.
  let phone;
  if (req.body.phone !== undefined && String(req.body.phone).trim() !== '') {
    if (!session.isStaff(req.user)) {
      throw badRequest('Telefon raqamni SMS kod orqali tasdiqlang', 'PHONE_VERIFY_REQUIRED');
    }
    phone = security.normalizePhone(req.body.phone);
    if (!phone) throw badRequest('Telefon raqam formati: +998XXXXXXXXX', 'INVALID_PHONE');
    if (phone !== req.user.phone) {
      const taken = await db.one('SELECT id FROM users WHERE phone = $1 AND id <> $2', [phone, req.user.id]);
      if (taken) throw conflict('Bu telefon raqam boshqa hisobga biriktirilgan', 'PHONE_TAKEN');
    }
  }

  const updated = await db.one(
    `UPDATE users
        SET full_name = COALESCE($2, full_name),
            language = COALESCE($3, language),
            photo_url = COALESCE($4, photo_url),
            phone = COALESCE($5, phone),
            updated_at = now()
      WHERE id = $1
      RETURNING *`,
    [req.user.id, fullName, language, photoUrl, phone]
  );
  if (phone && phone !== req.user.phone) {
    await db.query(
      `INSERT INTO audit_logs (user_id, action, entity, entity_id, ip, user_agent)
       VALUES ($1, 'phone_changed', 'users', $2, $3, $4)`,
      [req.user.id, req.user.id, req.ip, (req.headers['user-agent'] || '').slice(0, 250)]
    );
  }
  res.json({ ok: true, user: publicUser({ ...updated, role: req.user.role }) });
}));

// Customer phone change: step 1 - send a code to the NEW number.
router.post('/phone/request', session.requireAuth, asyncHandler(async (req, res) => {
  const phone = security.normalizePhone(req.body.phone);
  if (!phone) throw badRequest('Telefon raqam formati: +998XXXXXXXXX', 'INVALID_PHONE');
  if (phone === req.user.phone) throw badRequest('Bu sizning joriy raqamingiz', 'SAME_PHONE');

  const taken = await db.one('SELECT id FROM users WHERE phone = $1 AND id <> $2', [phone, req.user.id]);
  if (taken) throw conflict('Bu telefon raqam boshqa hisobga biriktirilgan', 'PHONE_TAKEN');

  const userLimit = security.rateLimit(`phone-change:${req.user.id}`, 5, 10 * 60 * 1000);
  if (!userLimit.allowed) {
    return res.status(429).json({ error: 'rate_limited', message: 'Juda ko\'p so\'rov. Keyinroq urinib ko\'ring.' });
  }

  const recent = await db.one(
    `SELECT created_at FROM otp_verifications
      WHERE phone = $1 AND purpose = 'phone_change' AND consumed_at IS NULL
      ORDER BY created_at DESC LIMIT 1`,
    [phone]
  );
  if (recent && (Date.now() - new Date(recent.created_at).getTime()) < OTP_RESEND_COOLDOWN_SECONDS * 1000) {
    const wait = Math.ceil((OTP_RESEND_COOLDOWN_SECONDS * 1000 - (Date.now() - new Date(recent.created_at).getTime())) / 1000);
    return res.status(429).json({ error: 'cooldown', message: `Qayta yuborish uchun ${wait} soniya kuting.`, retry_after_seconds: wait });
  }

  const code = sms.createOtp();
  const codeHash = await security.hashOtp(code);
  await db.query(
    `UPDATE otp_verifications SET consumed_at = now()
      WHERE phone = $1 AND purpose = 'phone_change' AND consumed_at IS NULL`,
    [phone]
  );
  await db.query(
    `INSERT INTO otp_verifications (phone, code_hash, purpose, expires_at, ip)
     VALUES ($1, $2, 'phone_change', $3, $4)`,
    [phone, codeHash, new Date(Date.now() + OTP_TTL_SECONDS * 1000), req.ip]
  );

  let delivery = { delivered: false };
  try {
    delivery = await sms.sendSms(phone, sms.verificationText(code));
  } catch (error) {
    console.error('[auth] SMS delivery failed:', error.message);
    return res.status(502).json({ error: 'sms_failed', message: 'SMS yuborilmadi. Keyinroq qayta urinib ko\'ring.' });
  }
  res.json({
    ok: true,
    phone,
    expires_in: OTP_TTL_SECONDS,
    delivered: Boolean(delivery.delivered),
    ...(config.allowDevOtpResponse ? { dev_code: code, dev_notice: 'Development mode: SMS gateway is not configured.' } : {})
  });
}));

// Customer phone change: step 2 - confirm the code and switch the number.
router.post('/phone/confirm', session.requireAuth, asyncHandler(async (req, res) => {
  const phone = security.normalizePhone(req.body.phone);
  const code = String(req.body.code || '').replace(/\D/g, '');
  if (!phone) throw badRequest('Invalid phone', 'INVALID_PHONE');
  if (code.length !== 6) throw badRequest('Kod 6 xonali bo\'lishi kerak', 'INVALID_CODE');

  const limit = security.rateLimit(`phone-confirm:${req.user.id}`, 12, 10 * 60 * 1000);
  if (!limit.allowed) {
    return res.status(429).json({ error: 'rate_limited', message: 'Juda ko\'p urinish. Keyinroq urinib ko\'ring.' });
  }

  const record = await db.one(
    `SELECT * FROM otp_verifications
      WHERE phone = $1 AND purpose = 'phone_change' AND consumed_at IS NULL
      ORDER BY created_at DESC LIMIT 1`,
    [phone]
  );
  if (!record) throw badRequest('Kod topilmadi. Qaytadan so\'rang.', 'OTP_NOT_FOUND');
  if (new Date(record.expires_at).getTime() < Date.now()) throw badRequest('Kod muddati tugagan. Qaytadan so\'rang.', 'OTP_EXPIRED');
  if (record.attempts >= OTP_MAX_ATTEMPTS) throw badRequest('Urinishlar soni tugadi. Yangi kod so\'rang.', 'OTP_ATTEMPTS_EXCEEDED');

  const valid = await security.verifyOtp(code, record.code_hash);
  if (!valid) {
    await db.query('UPDATE otp_verifications SET attempts = attempts + 1 WHERE id = $1', [record.id]);
    throw badRequest(`Kod noto'g'ri. ${Math.max(0, OTP_MAX_ATTEMPTS - record.attempts - 1)} urinish qoldi.`, 'INVALID_CODE');
  }

  const taken = await db.one('SELECT id FROM users WHERE phone = $1 AND id <> $2', [phone, req.user.id]);
  if (taken) throw conflict('Bu telefon raqam boshqa hisobga biriktirilgan', 'PHONE_TAKEN');

  await db.query('UPDATE otp_verifications SET consumed_at = now() WHERE id = $1', [record.id]);
  const updated = await db.one(
    `UPDATE users SET phone = $2, phone_verified_at = now(), updated_at = now()
      WHERE id = $1 RETURNING *`,
    [req.user.id, phone]
  );
  await db.query(
    `INSERT INTO audit_logs (user_id, action, entity, entity_id, ip, user_agent)
     VALUES ($1, 'phone_changed', 'users', $2, $3, $4)`,
    [req.user.id, req.user.id, req.ip, (req.headers['user-agent'] || '').slice(0, 250)]
  );
  res.json({ ok: true, user: publicUser({ ...updated, role: req.user.role }) });
}));

router.post('/password', session.requireAuth, asyncHandler(async (req, res) => {
  const current = String(req.body.current_password || '');
  const next = String(req.body.new_password || '');
  if (next.length < 8) throw badRequest('Yangi parol kamida 8 belgi bo\'lishi kerak', 'WEAK_PASSWORD');
  const user = await db.one('SELECT * FROM users WHERE id = $1', [req.user.id]);
  if (user.password_hash && !(await security.verifyPassword(current, user.password_hash))) {
    throw unauthorized('Joriy parol noto\'g\'ri', 'INVALID_PASSWORD');
  }
  const hash = await security.hashPassword(next);
  await db.query('UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1', [user.id, hash]);
  await db.query(
    `INSERT INTO audit_logs (user_id, action, entity, entity_id, ip) VALUES ($1, 'password_changed', 'users', $2, $3)`,
    [user.id, user.id, req.ip]
  );
  res.json({ ok: true });
}));

router.post('/logout', asyncHandler(async (req, res) => {
  await session.destroySession(req, res);
  res.json({ ok: true });
}));

// ---------------------------------------------------------------------------
// Saved addresses
// ---------------------------------------------------------------------------
router.get('/addresses', session.requireAuth, asyncHandler(async (req, res) => {
  const addresses = await db.many(
    'SELECT * FROM user_addresses WHERE user_id = $1 ORDER BY is_default DESC, created_at DESC',
    [req.user.id]
  );
  res.json({ addresses });
}));

router.post('/addresses', session.requireAuth, asyncHandler(async (req, res) => {
  const { address, label, house, entrance, floor, apartment, instructions, lat, lng, is_default } = req.body;
  if (!address || String(address).trim().length < 5) throw badRequest('Manzilni kiriting', 'INVALID_ADDRESS');
  if (is_default) {
    await db.query('UPDATE user_addresses SET is_default = false WHERE user_id = $1', [req.user.id]);
  }
  const created = await db.one(
    `INSERT INTO user_addresses (user_id, label, address, house, entrance, floor, apartment, instructions, lat, lng, is_default)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
    [req.user.id, label || 'Uy', address, house || null, entrance || null, floor || null,
      apartment || null, instructions || null, lat ?? null, lng ?? null, Boolean(is_default)]
  );
  res.status(201).json({ ok: true, address: created });
}));

router.delete('/addresses/:id', session.requireAuth, asyncHandler(async (req, res) => {
  const deleted = await db.one(
    'DELETE FROM user_addresses WHERE id = $1 AND user_id = $2 RETURNING id',
    [req.params.id, req.user.id]
  );
  if (!deleted) throw notFound('Address not found', 'ADDRESS_NOT_FOUND');
  res.json({ ok: true });
}));

module.exports = { router, publicUser, findUserById, findUserByPhone };
