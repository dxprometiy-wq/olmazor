'use strict';

const crypto = require('crypto');
const config = require('./config');

class AppError extends Error {
  constructor(status, code, message, details) {
    super(message || code);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function badRequest(message, code = 'BAD_REQUEST', details) {
  return new AppError(400, code, message, details);
}

function unauthorized(message = 'Authentication required', code = 'UNAUTHORIZED') {
  return new AppError(401, code, message);
}

function forbidden(message = 'Access denied', code = 'FORBIDDEN') {
  return new AppError(403, code, message);
}

function notFound(message = 'Not found', code = 'NOT_FOUND') {
  return new AppError(404, code, message);
}

function conflict(message = 'Conflict', code = 'CONFLICT', details) {
  return new AppError(409, code, message, details);
}

/** Wrap async route handlers so rejections reach the error middleware. */
const asyncHandler = (handler) => (req, res, next) => {
  Promise.resolve(handler(req, res, next)).catch(next);
};

/** Great-circle distance between two coordinates, in kilometres. */
function haversineKm(lat1, lng1, lat2, lng2) {
  if ([lat1, lng1, lat2, lng2].some((v) => v === null || v === undefined || Number.isNaN(Number(v)))) {
    return null;
  }
  const toRad = (deg) => (Number(deg) * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(Number(lat2) - Number(lat1));
  const dLng = toRad(Number(lng2) - Number(lng1));
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function parseCookies(header) {
  const result = {};
  if (!header) return result;
  header.split(';').forEach((part) => {
    const index = part.indexOf('=');
    if (index < 0) return;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (!key) return;
    try {
      result[key] = decodeURIComponent(value);
    } catch (_) {
      result[key] = value;
    }
  });
  return result;
}

function orderNumber() {
  const now = new Date();
  const stamp = `${String(now.getFullYear()).slice(2)}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
  const suffix = crypto.randomInt(1000, 9999);
  return `NB-${stamp}-${suffix}`;
}

function num(value) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function publicBaseUrl(req) {
  return config.publicUrl;
}

module.exports = {
  AppError,
  badRequest,
  unauthorized,
  forbidden,
  notFound,
  conflict,
  asyncHandler,
  haversineKm,
  parseCookies,
  orderNumber,
  num,
  publicBaseUrl
};
