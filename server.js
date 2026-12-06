'use strict';

require('dotenv').config();

const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const cookieParser = require('cookie-parser');

const config = require('./src/config');
const db = require('./src/db');
const session = require('./src/session');
const realtime = require('./src/realtime');
const dispatch = require('./src/services/dispatch');
const seed = require('./src/seed');
const { AppError } = require('./src/util');

const authRoutes = require('./src/routes/auth');
const catalogRoutes = require('./src/routes/catalog');
const cartRoutes = require('./src/routes/cart');
const orderRoutes = require('./src/routes/orders');
const chefRoutes = require('./src/routes/chef');
const courierRoutes = require('./src/routes/courier');
const adminRoutes = require('./src/routes/admin');
const paymentRoutes = require('./src/routes/payments');
const chatRoutes = require('./src/routes/chat');
const notificationRoutes = require('./src/routes/notifications');

async function applySchema() {
  const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  await db.query(schema);
}

function buildApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true }));
  app.use(cookieParser());

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'geolocation=(self), microphone=(self), camera=()');
    // Telegram Mini Apps are rendered inside an iframe, so framing has to be
    // allowed for Telegram origins (and only them).
    res.setHeader('Content-Security-Policy', [
      "frame-ancestors 'self' https://web.telegram.org https://*.telegram.org",
      "object-src 'none'",
      "base-uri 'self'"
    ].join('; '));
    next();
  });

  app.use(session.attachUser);

  app.get('/health', async (req, res) => {
    try {
      const result = await db.one('SELECT now() AS time');
      res.json({
        status: 'ok',
        time: result.time,
        environment: config.nodeEnv,
        telegram: config.telegram.enabled,
        sms: config.sms.enabled ? config.sms.provider : 'console',
        payments: {
          click: config.click.enabled,
          payme: config.payme.enabled,
          uzum: config.uzum.enabled
        }
      });
    } catch (error) {
      res.status(503).json({ status: 'db_unavailable', error: error.message });
    }
  });

  app.use('/api/auth', authRoutes.router);
  app.use('/api/catalog', catalogRoutes.router);
  app.use('/api/cart', cartRoutes);
  app.use('/api/orders', orderRoutes);
  app.use('/api/orders', chatRoutes);
  app.use('/api/chef', chefRoutes);
  app.use('/api/courier', courierRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/payments', paymentRoutes);
  app.use('/api/notifications', notificationRoutes);

  app.use(express.static(path.join(__dirname, 'public'), {
    extensions: ['html'],
    maxAge: config.isProduction ? '1h' : 0
  }));

  app.use('/api', (req, res) => {
    res.status(404).json({ error: 'not_found', message: `No API route for ${req.method} ${req.originalUrl}` });
  });

  // SPA-ish fallback for the storefront pages.
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    const indexFile = path.join(__dirname, 'public', 'index.html');
    if (fs.existsSync(indexFile)) return res.sendFile(indexFile);
    return next();
  });

  app.use((error, req, res, next) => { // eslint-disable-line no-unused-vars
    if (error instanceof AppError) {
      return res.status(error.status).json({
        error: error.code,
        message: error.message,
        ...(error.details ? { details: error.details } : {})
      });
    }
    if (error && error.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: 'file_too_large', message: 'Fayl hajmi 8 MB dan oshmasligi kerak' });
    }
    if (error && /Only images/.test(error.message || '')) {
      return res.status(400).json({ error: 'invalid_file_type', message: error.message });
    }
    console.error('[server] unhandled error:', error);
    if (res.headersSent) return;
    res.status(500).json({ error: 'internal_error', message: 'Server xatosi' });
  });

  return app;
}

async function start() {
  await applySchema();
  await seed.ensureSeed();

  const app = buildApp();
  const server = http.createServer(app);
  realtime.initRealtime(server);
  dispatch.startDispatchSweeper();

  server.listen(config.port, '0.0.0.0', () => {
    console.log(`NANO BURGER server listening on http://0.0.0.0:${config.port} (${config.nodeEnv})`);
    if (config.allowDevOtpResponse) {
      console.log('[auth] SMS provider is "console": OTP codes are printed here and returned by the API in development.');
    }
    if (!config.telegram.enabled) console.warn('[telegram] TELEGRAM_BOT_TOKEN is not set - notifications are skipped.');
  });

  const shutdown = async (signal) => {
    console.log(`[server] ${signal} received, shutting down`);
    server.close(() => {
      db.close().finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(0), 8000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  return server;
}

if (require.main === module) {
  start().catch((error) => {
    console.error('[server] failed to start:', error);
    process.exit(1);
  });
}

module.exports = { buildApp, start };
