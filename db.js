'use strict';

const { Pool } = require('pg');
const config = require('./config');

const pool = new Pool({
  connectionString: config.databaseUrl,
  ssl: config.databaseSsl ? { rejectUnauthorized: false } : false,
  max: 10,
  idleTimeoutMillis: 30000
});

pool.on('error', (error) => {
  console.error('[db] idle client error:', error.message);
});

async function query(text, params) {
  return pool.query(text, params);
}

async function one(text, params) {
  const result = await pool.query(text, params);
  return result.rows[0] || null;
}

async function many(text, params) {
  const result = await pool.query(text, params);
  return result.rows;
}

/**
 * Run a callback inside a single database transaction.
 * Everything is rolled back when the callback throws.
 */
async function withTransaction(callback) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (_) { /* connection already gone */ }
    throw error;
  } finally {
    client.release();
  }
}

async function close() {
  await pool.end();
}

module.exports = { pool, query, one, many, withTransaction, close };
