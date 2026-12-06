'use strict';

const crypto = require('crypto');
const config = require('./config');

const SCRYPT_KEYLEN = 64;

function scrypt(password, salt) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, SCRYPT_KEYLEN, (error, derived) => {
      if (error) reject(error);
      else resolve(derived);
    });
  });
}

/** Store passwords as scrypt hashes: scrypt$<salt hex>$<hash hex> */
async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = await scrypt(String(password), salt);
  return `scrypt$${salt}$${derived.toString('hex')}`;
}

async function verifyPassword(password, stored) {
  if (!stored || typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const derived = await scrypt(String(password), parts[1]);
  return constantTimeEqual(derived.toString('hex'), parts[2]);
}

/** One-time codes are stored hashed too. */
async function hashOtp(code) {
  return hashPassword(String(code));
}

async function verifyOtp(code, stored) {
  return verifyPassword(String(code), stored);
}

function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('hex');
}

function randomDigits(length) {
  let out = '';
  const bytes = crypto.randomBytes(length);
  for (let i = 0; i < length; i += 1) out += String(bytes[i] % 10);
  return out;
}

function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function md5(value) {
  return crypto.createHash('md5').update(String(value)).digest('hex');
}

function hmac(algorithm, key, value) {
  return crypto.createHmac(algorithm, key).update(value).digest();
}

function hex(buffer) {
  return Buffer.from(buffer).toString('hex');
}

/** Constant-time string comparison that also works for different lengths. */
function constantTimeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  if (left.length !== right.length) {
    // Still do a comparison to keep timing stable for equal-length inputs.
    crypto.timingSafeEqual(left, left);
    return false;
  }
  return crypto.timingSafeEqual(left, right);
}

/**
 * Normalise an Uzbek phone number to +998XXXXXXXXX.
 * Accepts "90 123 45 67", "+998 90 123 45 67", "998901234567" ...
 */
function normalizePhone(input) {
  if (!input) return null;
  const digits = String(input).replace(/\D/g, '');
  let local;
  if (digits.length === 12 && digits.startsWith('998')) local = digits.slice(3);
  else if (digits.length === 9) local = digits;
  else return null;
  if (!/^[0-9]{9}$/.test(local)) return null;
  const prefixes = ['20', '33', '50', '55', '71', '77', '88', '90', '91', '93', '94', '95', '97', '98', '99'];
  if (!prefixes.includes(local.slice(0, 2))) return null;
  return `+998${local}`;
}

/** Simple in-memory sliding window rate limiter (per key). */
const buckets = new Map();
function rateLimit(key, limit, windowMs) {
  const now = Date.now();
  const entry = buckets.get(key);
  if (!entry || now - entry.start > windowMs) {
    buckets.set(key, { start: now, count: 1 });
    return { allowed: true, remaining: limit - 1, retryAfterMs: 0 };
  }
  entry.count += 1;
  if (entry.count > limit) {
    return { allowed: false, remaining: 0, retryAfterMs: windowMs - (now - entry.start) };
  }
  return { allowed: true, remaining: limit - entry.count, retryAfterMs: 0 };
}

function clearRateLimit(key) {
  buckets.delete(key);
}

/** VAPID / WebRTC helpers are configured from the environment only. */
const webrtcConfig = () => {
  const iceServers = [{ urls: config.webrtc.stun }];
  if (config.webrtc.turn && config.webrtc.turnUsername) {
    iceServers.push({
      urls: config.webrtc.turn,
      username: config.webrtc.turnUsername,
      credential: config.webrtc.turnCredential
    });
  }
  return { iceServers };
};

module.exports = {
  hashPassword,
  verifyPassword,
  hashOtp,
  verifyOtp,
  randomToken,
  randomDigits,
  sha256,
  md5,
  hmac,
  hex,
  constantTimeEqual,
  normalizePhone,
  rateLimit,
  clearRateLimit,
  webrtcConfig
};
