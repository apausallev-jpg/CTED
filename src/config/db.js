// ============================================================
// src/config/db.js — Database connection + helpers
// Mirrors: db_connection.php
// ============================================================
'use strict';

require('dotenv').config();
const { readFileSync } = require('node:fs');
const { Pool } = require('pg');

const sslEnabled = process.env.DB_SSL === 'true';
const caPath = process.env.DB_SSL_CA_FILE;

const pool = new Pool({
  host:     process.env.DB_HOST || 'localhost',
  port:     parseInt(process.env.DB_PORT || '5432', 10),
  database: process.env.DB_NAME || 'cted_attendance_db',
  user:     process.env.DB_USER || 'postgres',
  password: process.env.DB_PASS || '',
  ssl: sslEnabled ? {
    rejectUnauthorized: true,
    ca: caPath ? readFileSync(caPath, 'utf8') : undefined,
  } : false,
  onConnect: client => client.query("SET search_path TO attendance, public; SET TIME ZONE 'Asia/Manila'"),
});

pool.on('error', (err) => {
  console.error('Unexpected DB pool error:', err);
});

/**
 * Execute a parameterised query.
 * Mirrors the PDO prepare/execute pattern throughout the PHP source.
 *
 * @param {string} text   SQL string (use $1, $2 … placeholders)
 * @param {Array}  params Parameter values
 * @returns {Promise<import('pg').QueryResult>}
 */
async function query(text, params = []) {
  return pool.query(text, params);
}

async function auditedTransaction(actorId, work) {
  const client = await pool.connect();
  let connectionError;
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('attendance.actor_id', $1, true)", [String(actorId)]);
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      connectionError = rollbackError;
    }
    throw error;
  } finally {
    client.release(connectionError);
  }
}

/**
 * Write an entry to audit_logs.
 * Mirrors: auditLog() in db_connection.php
 */
async function auditLog(userId, action, tableName = '', recordId = 0, details = {}, ipAddress = null) {
  try {
    await query(
      `INSERT INTO audit_logs (user_id, action, table_name, record_id, details, ip_address)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
      [
        userId   || null,
        action,
        tableName,
        recordId || null,
        Object.keys(details).length ? JSON.stringify(details) : null,
        ipAddress || null,
      ]
    );
  } catch (err) {
    // Swallow — audit failures must never break the main flow
    console.error('auditLog error:', err.message);
  }
}

module.exports = { pool, query, auditLog, auditedTransaction };
