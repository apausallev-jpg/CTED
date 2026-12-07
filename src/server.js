// ============================================================
// src/server.js — Express application entry point
// ============================================================
'use strict';

require('dotenv').config();

const path    = require('path');
const express = require('express');
const session = require('express-session');
const routes  = require('./routes');

const app  = express();
const PORT = parseInt(process.env.PORT || '8000', 10);

// ── Body parsing ─────────────────────────────────────────────
app.use(express.json());
app.use(express.urlencoded({ extended: false }));

// ── CORS — mirrors PHP's Access-Control headers ──────────────
// In PHP every file emitted these headers via jsonResponse().
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin',  '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');

  // Handle preflight (mirrors the OPTIONS exit in every PHP file)
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

// ── Sessions — mirrors PHP session_start() ───────────────────
app.use(session({
  secret:            process.env.SESSION_SECRET || 'change_this_secret',
  resave:            false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    secure:   process.env.NODE_ENV === 'production',
    maxAge:   8 * 60 * 60 * 1000, // 8 hours
  },
}));

// ── Routes ───────────────────────────────────────────────────
app.use('/', routes);

// ── Two separate frontend entry systems ──────────────────────
// System 1: /        -> Real-time RFID Tap Terminal & Live Monitor (no login)
// System 2: /portal  -> Login / Register + Admin, Faculty & Student Dashboards
const publicDir = path.join(__dirname, '../public');
app.get('/',       (req, res) => res.sendFile(path.join(publicDir, 'index.html')));
app.get('/portal', (req, res) => res.sendFile(path.join(publicDir, 'portal.html')));
app.use(express.static(publicDir));

// ── 404 fallthrough ──────────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({ success: false, message: 'Endpoint not found.' });
});

// ── Global error handler ─────────────────────────────────────
// Mirrors PHP's set_exception_handler in db_connection.php
app.use((err, req, res, _next) => {
  console.error('Unhandled error:', err);
  res.status(500).json({ success: false, message: `Server error: ${err.message}` });
});

app.listen(PORT, () => {
  console.log(`CTED RFID Attendance API running on http://localhost:${PORT}`);
});

module.exports = app;
