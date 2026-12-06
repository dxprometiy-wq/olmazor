'use strict';

const config = require('./config');
const db = require('./db');
const security = require('./security');
const { parseCookies } = require('./util');

const COOKIE_NAME = 'nb_session';

const STAFF_ROLES = ['super_admin', 'admin', 'manager', 'chef', 'courier'];

const ROLE_PERMISSIONS = {
  super_admin: ['*'],
  admin: [
    'orders.view', 'orders.manage', 'dispatch.manage', 'products.manage',
    'employees.manage', 'customers.manage', 'payments.view', 'inventory.manage',
    'settings.manage', 'reports.view'
  ],
  manager: [
    'orders.view', 'orders.manage', 'dispatch.manage', 'products.manage',
    'customers.manage', 'payments.view', 'inventory.manage', 'reports.view'
  ],
  chef: ['orders.view', 'orders.manage'],
  courier: [],
  customer: []
};

function cookieOptions(expiresAt) {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProduction,
    path: '/',
    expires: expiresAt
  };
}

/** Create a session row and set the HTTP-only cookie. */
async function createSession(req, res, user) {
  const token = security.randomToken(32);
  const expiresAt = new Date(Date.now() + config.sessionDays * 24 * 60 * 60 * 1000);
  await db.query(
    `INSERT INTO sessions (user_id, token_hash, user_agent, ip, expires_at)
     VALUES ($1, $2, $3, $4, $5)`,
    [user.id, security.sha256(token), (req.headers['user-agent'] || '').slice(0, 250), req.ip, expiresAt]
  );
  res.cookie(COOKIE_NAME, token, cookieOptions(expiresAt));
  await db.query('UPDATE users SET last_login_at = now() WHERE id = $1', [user.id]);
  return token;
}

async function destroySession(req, res) {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[COOKIE_NAME];
  if (token) {
    await db.query('UPDATE sessions SET revoked_at = now() WHERE token_hash = $1', [security.sha256(token)]);
  }
  res.clearCookie(COOKIE_NAME, { path: '/' });
}

async function getUserFromToken(token) {
  if (!token) return null;
  return db.one(
    `SELECT u.id, u.phone, u.email, u.full_name, u.photo_url, u.language, u.status,
            u.telegram_id, u.created_at, r.code AS role, r.name_uz AS role_name_uz,
            s.id AS session_id, s.expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       JOIN roles r ON r.id = u.role_id
      WHERE s.token_hash = $1
        AND s.revoked_at IS NULL
        AND s.expires_at > now()
        AND u.status <> 'suspended'`,
    [security.sha256(token)]
  );
}

function tokenFromRequest(req) {
  const cookies = parseCookies(req.headers.cookie);
  return cookies[COOKIE_NAME] || null;
}

async function getUserFromRequest(req) {
  try {
    return await getUserFromToken(tokenFromRequest(req));
  } catch (error) {
    console.error('[session] lookup failed:', error.message);
    return null;
  }
}

/** Express middleware: attach req.user when a valid session exists. */
async function attachUser(req, res, next) {
  const user = await getUserFromRequest(req);
  req.user = user;
  if (user) {
    // Sliding "last seen", written at most once every five minutes.
    db.query(
      `UPDATE sessions SET last_seen_at = now()
        WHERE id = $1 AND last_seen_at < now() - interval '5 minutes'`,
      [user.session_id]
    ).catch(() => {});
  }
  next();
}

function requireAuth(req, res, next) {
  if (!req.user) return next(require('./util').unauthorized());
  next();
}

function hasPermission(user, permission) {
  if (!user) return false;
  const list = ROLE_PERMISSIONS[user.role] || [];
  return list.includes('*') || list.includes(permission);
}

function requireRole(...roles) {
  const allowed = roles.flat();
  return (req, res, next) => {
    if (!req.user) return next(require('./util').unauthorized());
    if (!allowed.includes(req.user.role)) return next(require('./util').forbidden());
    next();
  };
}

function requirePermission(permission) {
  return (req, res, next) => {
    if (!req.user) return next(require('./util').unauthorized());
    if (!hasPermission(req.user, permission)) return next(require('./util').forbidden());
    next();
  };
}

function isStaff(user) {
  return Boolean(user && STAFF_ROLES.includes(user.role));
}

module.exports = {
  COOKIE_NAME,
  STAFF_ROLES,
  ROLE_PERMISSIONS,
  createSession,
  destroySession,
  getUserFromToken,
  getUserFromRequest,
  attachUser,
  requireAuth,
  requireRole,
  requirePermission,
  hasPermission,
  isStaff
};
