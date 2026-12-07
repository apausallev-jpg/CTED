// ============================================================
// src/controllers/studentController.js
// Mirrors: student_dashboard.php
// ============================================================
'use strict';

const { query }        = require('../config/db');
const { jsonResponse } = require('../utils/response');

// ── PROFILE ──────────────────────────────────────────────────
// Mirrors: student_dashboard.php?action=profile
async function profile(req, res) {
  const userId = req.session.user_id;

  const result = await query(
    `SELECT u.*, rc.card_uid
     FROM users u
     LEFT JOIN rfid_cards rc ON rc.user_id = u.user_id AND rc.is_active = TRUE
     WHERE u.user_id = $1`,
    [userId]
  );

  const user = result.rows[0];
  if (user) delete user.password_hash; // never expose the hash

  return jsonResponse(res, { success: true, profile: user });
}

// ── ATTENDANCE STATS ─────────────────────────────────────────
// Mirrors: student_dashboard.php?action=stats
async function stats(req, res) {
  const userId = req.session.user_id;

  const statsResult = await query(
    `SELECT
       COUNT(*) AS total_sessions,
       COUNT(CASE WHEN al.status='present' THEN 1 END) AS present_count,
       COUNT(CASE WHEN al.status='late'    THEN 1 END) AS late_count,
       COUNT(CASE WHEN al.status='absent'  THEN 1 END) AS absent_count,
       student_attendance_rate($1) AS attendance_rate
     FROM attendance_logs al WHERE al.user_id = $1`,
    [userId]
  );

  const bySubjectResult = await query(
    `SELECT sub.subject_code, sub.subject_name,
            COUNT(*) AS total,
            COUNT(CASE WHEN al.status='present' THEN 1 END) AS present,
            COUNT(CASE WHEN al.status='late'    THEN 1 END) AS late,
            COUNT(CASE WHEN al.status='absent'  THEN 1 END) AS absent
     FROM attendance_logs al
     JOIN class_sessions cs ON cs.session_id = al.session_id
     JOIN schedules sc      ON sc.schedule_id = cs.schedule_id
     JOIN subjects sub      ON sub.subject_id = sc.subject_id
     WHERE al.user_id = $1
     GROUP BY sub.subject_id, sub.subject_code, sub.subject_name
     ORDER BY sub.subject_code`,
    [userId]
  );

  return jsonResponse(res, {
    success:    true,
    stats:      statsResult.rows[0],
    by_subject: bySubjectResult.rows,
  });
}

// ── ATTENDANCE LOGS ──────────────────────────────────────────
// Mirrors: student_dashboard.php?action=attendance
async function attendance(req, res) {
  const userId = req.session.user_id;
  const limit  = parseInt(req.query.limit  || '30', 10);
  const offset = parseInt(req.query.offset || '0',  10);

  const result = await query(
    `SELECT al.log_id, al.tap_time, al.status, al.recorded_by,
            sub.subject_code, sub.subject_name,
            sec.section_name, cs.session_date,
            sc.start_time, sc.end_time
     FROM attendance_logs al
     JOIN class_sessions cs ON cs.session_id = al.session_id
     JOIN schedules sc      ON sc.schedule_id = cs.schedule_id
     JOIN subjects sub      ON sub.subject_id = sc.subject_id
     JOIN sections sec      ON sec.section_id = sc.section_id
     WHERE al.user_id = $1
     ORDER BY al.tap_time DESC
     LIMIT $2 OFFSET $3`,
    [userId, limit, offset]
  );

  return jsonResponse(res, { success: true, attendance: result.rows });
}

// ── NOTIFICATIONS ────────────────────────────────────────────
// Mirrors: student_dashboard.php?action=notifications
// FIX mirror: Count unread BEFORE marking as read (original bug was it always returned 0)
async function notifications(req, res) {
  const userId = req.session.user_id;

  const notifsResult = await query(
    `SELECT * FROM notifications WHERE user_id = $1
     ORDER BY created_at DESC LIMIT 20`,
    [userId]
  );

  // FIX: query count BEFORE marking as read
  const unreadResult = await query(
    'SELECT COUNT(*) FROM notifications WHERE user_id = $1 AND is_read = FALSE',
    [userId]
  );
  const unreadCount = parseInt(unreadResult.rows[0].count, 10);

  // Now mark all as read
  await query(
    'UPDATE notifications SET is_read = TRUE WHERE user_id = $1 AND is_read = FALSE',
    [userId]
  );

  return jsonResponse(res, {
    success:       true,
    notifications: notifsResult.rows,
    unread:        unreadCount,
  });
}

module.exports = { profile, stats, attendance, notifications };
