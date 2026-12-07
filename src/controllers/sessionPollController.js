// ============================================================
// src/controllers/sessionPollController.js
// Mirrors: session_poll.php
// ============================================================
'use strict';

const { query }        = require('../config/db');
const { jsonResponse } = require('../utils/response');

// Mirrors: GET /backend/session_poll.php?session_id=N&user_id=N
async function poll(req, res) {
  const sessionId = parseInt(req.query.session_id || '0', 10);
  if (!sessionId) {
    return jsonResponse(res, { success: false, message: 'session_id required.' }, 400);
  }

  // 1. Check if the whole session was closed
  const sessionResult = await query(
    'SELECT status, closed_at FROM class_sessions WHERE session_id = $1',
    [sessionId]
  );

  if (!sessionResult.rows.length) {
    return jsonResponse(res, { success: false, message: 'Session not found.' }, 404);
  }

  const sessionData   = sessionResult.rows[0];
  const sessionClosed = sessionData.status === 'closed';

  // 2. Check if this specific user was booted
  const userId    = parseInt(req.query.user_id || req.session?.user_id || '0', 10);
  let isBooted    = false;
  let bootReason  = '';
  let bootedAt    = null;

  if (userId) {
    try {
      const bootResult = await query(
        `SELECT reason, booted_at FROM session_boots
         WHERE session_id = $1 AND user_id = $2
         ORDER BY booted_at DESC LIMIT 1`,
        [sessionId, userId]
      );
      if (bootResult.rows.length) {
        isBooted   = true;
        bootReason = bootResult.rows[0].reason;
        bootedAt   = bootResult.rows[0].booted_at;
      }
    } catch (err) {
      // session_boots table may not exist on older schemas — silently ignore
      // Run migration_add_status.sql to create the table.
    }
  }

  // 3. Current attendance status for this user
  let attendanceStatus = null;
  if (userId) {
    const attResult = await query(
      'SELECT status, tap_time FROM attendance_logs WHERE session_id = $1 AND user_id = $2 LIMIT 1',
      [sessionId, userId]
    );
    if (attResult.rows.length) {
      attendanceStatus = attResult.rows[0];
    }
  }

  // 4. Live tapped count (useful for admin panels)
  const cntResult = await query(
    'SELECT COUNT(*) FROM attendance_logs WHERE session_id = $1',
    [sessionId]
  );
  const tappedCount = parseInt(cntResult.rows[0].count, 10);

  return jsonResponse(res, {
    success:        true,
    session_id:     sessionId,
    session_status: sessionData.status,
    session_closed: sessionClosed,
    closed_at:      sessionData.closed_at,
    is_booted:      isBooted,
    boot_reason:    bootReason,
    booted_at:      bootedAt,
    attendance:     attendanceStatus,
    tapped_count:   tappedCount,
    polled_at:      new Date().toISOString(),
  });
}

module.exports = { poll };
