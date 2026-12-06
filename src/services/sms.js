'use strict';

const config = require('../config');
const security = require('../security');

/**
 * SMS delivery.
 *
 * Provider "console" (development): the code is written to the server log and,
 * outside production, returned to the browser so the flow can be tested.
 * Provider "http": a generic JSON gateway - adapt `sendHttp` to your operator.
 */
async function sendSms(phone, text) {
  if (config.sms.enabled) {
    const response = await fetch(config.sms.apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.sms.apiKey}`
      },
      body: JSON.stringify({
        phone,
        message: text,
        from: config.sms.sender
      })
    });
    if (!response.ok) {
      const body = await response.text().catch(() => '');
      throw new Error(`SMS gateway responded ${response.status}: ${body.slice(0, 200)}`);
    }
    return { delivered: true, provider: config.sms.provider };
  }

  if (config.sms.provider === 'console') {
    console.log(`[sms:console] ${phone} -> ${text}`);
    return { delivered: false, provider: 'console', dev: true };
  }

  throw new Error('SMS provider is not configured');
}

function verificationText(code) {
  return `NANO BURGER tasdiqlash kodi: ${code}. Kod 5 daqiqa amal qiladi. Hech kimga aytmang.`;
}

function createOtp() {
  return security.randomDigits(6);
}

module.exports = { sendSms, verificationText, createOtp };
