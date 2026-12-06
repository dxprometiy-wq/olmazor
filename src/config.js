'use strict';

require('dotenv').config();

const env = process.env;
const num = (value, fallback) => (value !== undefined && value !== '' && !Number.isNaN(Number(value)) ? Number(value) : fallback);
const nodeEnv = env.NODE_ENV || 'development';
const port = num(env.PORT, 3000);

const smsProvider = (env.SMS_PROVIDER || 'console').toLowerCase();

module.exports = {
  nodeEnv,
  isProduction: nodeEnv === 'production',
  port,
  publicUrl: env.PUBLIC_URL || `http://localhost:${port}`,
  databaseUrl: env.DATABASE_URL || 'postgres://postgres:postgres@127.0.0.1:5432/nano_burger',
  databaseSsl: env.DATABASE_SSL === 'true' || String(env.DATABASE_URL || '').includes('sslmode=require'),
  sessionSecret: env.SESSION_SECRET || 'dev-only-insecure-session-secret',
  sessionDays: num(env.SESSION_DAYS, 30),
  adminEmail: env.ADMIN_EMAIL || '',
  adminPassword: env.ADMIN_PASSWORD || '',

  telegram: {
    token: env.TELEGRAM_BOT_TOKEN || '',
    adminChatId: env.ADMIN_CHAT_ID || '',
    groupChatId: env.GROUP_CHAT_ID || '',
    get enabled() { return Boolean(this.token); }
  },

  sms: {
    provider: smsProvider,
    apiUrl: env.SMS_API_URL || '',
    apiKey: env.SMS_API_KEY || '',
    sender: env.SMS_SENDER || 'NANO BURGER',
    get enabled() { return this.provider !== 'console' && this.provider !== 'disabled' && Boolean(this.apiUrl); }
  },
  // Development convenience: when no real SMS gateway is configured the OTP is
  // written to the server log and echoed in the API response so the flow can be
  // tested. Never enabled in production.
  allowDevOtpResponse: nodeEnv !== 'production' && smsProvider === 'console',

  click: {
    serviceId: env.CLICK_SERVICE_ID || '',
    merchantId: env.CLICK_MERCHANT_ID || '',
    secretKey: env.CLICK_SECRET_KEY || '',
    get enabled() { return Boolean(this.serviceId && this.merchantId && this.secretKey); }
  },
  payme: {
    merchantId: env.PAYME_MERCHANT_ID || '',
    key: env.PAYME_KEY || env.PAYME_TEST_KEY || '',
    get enabled() { return Boolean(this.merchantId && this.key); }
  },
  uzum: {
    merchantId: env.UZUM_MERCHANT_ID || '',
    secretKey: env.UZUM_SECRET_KEY || '',
    apiUrl: env.UZUM_API_URL || '',
    get enabled() { return Boolean(this.merchantId && this.secretKey); }
  },

  vapid: {
    publicKey: env.VAPID_PUBLIC || '',
    privateKey: env.VAPID_PRIVATE || '',
    subject: env.VAPID_SUBJECT || 'mailto:admin@nanoburger.uz',
    get enabled() { return Boolean(this.publicKey && this.privateKey); }
  },

  webrtc: {
    stun: env.STUN_SERVER_URL || 'stun:stun.l.google.com:19302',
    turn: env.TURN_SERVER_URL || '',
    turnUsername: env.TURN_USERNAME || '',
    turnCredential: env.TURN_CREDENTIAL || ''
  },

  storage: {
    endpoint: env.STORAGE_ENDPOINT || '',
    bucket: env.STORAGE_BUCKET || '',
    accessKey: env.STORAGE_ACCESS_KEY || '',
    secretKey: env.STORAGE_SECRET_KEY || ''
  },

  mapProvider: env.MAP_PROVIDER || 'leaflet',
  mapApiKey: env.MAP_API_KEY || '',

  dispatch: {
    inviteCount: num(env.DISPATCH_INVITE_COUNT, 2),
    offerSeconds: num(env.DISPATCH_OFFER_SECONDS, 45),
    retrySeconds: num(env.DISPATCH_RETRY_SECONDS, 20),
    arrivalRadius: num(env.ARRIVAL_RADIUS_METERS, 500)
  },

  restaurant: {
    name: 'NANO BURGER',
    lat: 41.311081,
    lng: 69.240562,
    phone: '+998 90 000 00 00'
  }
};
