// ============================================================
// src/controllers/facultyController.js
// Mirrors: faculty_api.php
// ============================================================
'use strict';

const { query, auditLog } = require('../config/db');
const { jsonResponse }    = require('../utils/response');
const { broadcastLive }   = require('../utils/liveBus');

// ── GET ASSIGNED CLASSES ─────────────────────────────────────
// Mirrors: faculty_api.php?action=classes
async function classes(req, res) {
  const facultyId = req.session.user_id;

  const classesResult = await query(
    `SELECT s.schedule_id, sub.subject_name, sub.subject_code,
            sec.section_name, s.day_of_week,
            s.start_time::text AS start_time,
            s.end_time::text   AS end_time,
            r.location,
            (SELECT COUNT(*) FROM enrollments e WHERE e.section_id = s.section_id) AS enrolled_count,
            (SELECT COUNT(*) FROM attendance_logs al
             JOIN class_sessions cs ON cs.session_id = al.session_id
             WHERE cs.schedule_id = s.schedule_id
               AND cs.session_date = CURRENT_DATE
               AND al.status = 'present') AS present_today,
            (SELECT COUNT(*) FROM attendance_logs al
             JOIN class_sessions cs ON cs.session_id = al.session_id
             WHERE cs.schedule_id = s.schedule_id
               AND cs.session_date = CURRENT_DATE
               AND al.status = 'late') AS late_today
     FROM schedules s
     JOIN subjects sub ON s.subject_id = sub.subject_id
     JOIN sections sec ON s.section_id = sec.section_id
     LEFT JOIN rfid_readers r ON s.reader_id = r.reader_id
     WHERE s.faculty_id = $1 AND s.is_active = TRUE
     ORDER BY
         CASE s.day_of_week
             WHEN 'Monday'    THEN 1 WHEN 'Tuesday'  THEN 2
             WHEN 'Wednesday' THEN 3 WHEN 'Thursday' THEN 4
             WHEN 'Friday'    THEN 5 WHEN 'Saturday' THEN 6
             WHEN 'Sunday'    THEN 7
         END, s.start_time`,
    [facultyId]
  );

  const todayResult = await query(
    `SELECT
       COUNT(CASE WHEN al.status = 'present' THEN 1 END) AS present_today,
       COUNT(CASE WHEN al.status = 'late'    THEN 1 END) AS late_today
     FROM attendance_logs al
     JOIN class_sessions cs ON cs.session_id = al.session_id
     JOIN schedules s ON s.schedule_id = cs.schedule_id
     WHERE s.faculty_id = $1 AND cs.session_date = CURRENT_DATE`,
    [facultyId]
  );

  return jsonResponse(res, {
    success:     true,
    classes:     classesResult.rows,
    today_stats: todayResult.rows[0],
  });
}

// ── GET ATTENDANCE FOR A SPECIFIC SCHEDULE ──────────────────
// Mirrors: faculty_api.php?action=attendance&schedule_id=N
async function attendance(req, res) {
  const facultyId = req.session.user_id;
  const schedId   = parseInt(req.query.schedule_id || '0', 10);

  if (!schedId) {
    return jsonResponse(res, { success: false, message: 'schedule_id required.' }, 400);
  }

  // Security check: ensure this faculty owns the schedule
  const checkResult = await query(
    `SELECT is_student_enrolled($3, section_id) AS enrolled
     FROM schedules WHERE schedule_id = $1 AND faculty_id = $2 AND is_active`,
    [schedId, facultyId, studentId]
  );
  if (!checkResult.rows.length) {
    return jsonResponse(res, { success: false, message: 'Unauthorized schedule.' }, 403);
  }

  // FIX mirror: include u.user_id so frontend can call manual_mark correctly
  const logsResult = await query(
    `SELECT al.log_id, u.user_id, u.first_name, u.last_name,
            u.student_id, al.tap_time, al.status,
            cs.session_date::text AS session_date
     FROM attendance_logs al
     JOIN class_sessions cs ON al.session_id = cs.session_id
     JOIN users u            ON al.user_id    = u.user_id
     WHERE cs.schedule_id = $1
     ORDER BY al.tap_time DESC`,
    [schedId]
  );

  // Return enrolled students so faculty can mark absent ones
  const enrolledResult = await query(
    `SELECT u.user_id, u.student_id, u.first_name, u.last_name, rc.card_uid
     FROM enrollments e
     JOIN users u ON u.user_id = e.user_id
     LEFT JOIN rfid_cards rc ON rc.user_id = u.user_id AND rc.is_active = TRUE
     WHERE e.section_id = (SELECT section_id FROM schedules WHERE schedule_id = $1)
     ORDER BY u.last_name, u.first_name`,
    [schedId]
  );

  return jsonResponse(res, {
    success:  true,
    logs:     logsResult.rows,
    enrolled: enrolledResult.rows,
  });
}

// ── MANUAL OVERRIDE ──────────────────────────────────────────
// Mirrors: faculty_api.php?action=manual_mark (POST)
async function manualMark(req, res) {
  const facultyId = req.session.user_id;
  const body      = req.body || {};
  const studentId = body.student_id  ?? null;  // this is user_id (int)
  const schedId   = body.schedule_id ?? null;
  const status    = body.status      ?? 'present';

  if (!studentId || !schedId) {
    return jsonResponse(res, { success: false, message: 'Missing student_id or schedule_id.' }, 400);
  }

  const validStatuses = ['present', 'late', 'absent'];
  if (!validStatuses.includes(status)) {
    return jsonResponse(res, { success: false, message: 'Invalid status value.' }, 400);
  }

  // Verify this faculty owns the schedule
  const check = await query(
    'SELECT 1 FROM schedules WHERE schedule_id = $1 AND faculty_id = $2',
    [schedId, facultyId]
  );
  if (!check.rows.length) {
    return jsonResponse(res, { success: false, message: 'Unauthorized schedule.' }, 403);
  }
  if (!check.rows[0].enrolled) {
    return jsonResponse(res, { success: false, message: 'Student is not enrolled in this section.' }, 400);
  }

  // Find or create today's class session
  const sessionResult = await query(
    `SELECT session_id FROM class_sessions
     WHERE schedule_id = $1 AND session_date = CURRENT_DATE`,
    [schedId]
  );

  let sessionId;
  if (!sessionResult.rows.length) {
    const newSess = await query(
      `INSERT INTO class_sessions (schedule_id, session_date, opened_at, status)
       VALUES ($1, CURRENT_DATE, NOW(), 'open') RETURNING session_id`,
      [schedId]
    );
    sessionId = newSess.rows[0].session_id;
  } else {
    sessionId = sessionResult.rows[0].session_id;
  }

  await query(
    `INSERT INTO attendance_logs (session_id, user_id, status, tap_time, recorded_by)
     VALUES ($1, $2, $3, NOW(), 'manual')
     ON CONFLICT (session_id, user_id) DO UPDATE
         SET status = EXCLUDED.status,
             tap_time = NOW(),
             recorded_by = 'manual'`,
    [sessionId, parseInt(studentId, 10), status]
  );

  await auditLog(facultyId, 'manual_attendance', 'attendance_logs', parseInt(studentId, 10), {
    schedule_id: schedId,
    status,
  }, req.ip);

  broadcastLive('session', { type: 'manual_mark', schedule_id: schedId, user_id: parseInt(studentId, 10), status });

  return jsonResponse(res, { success: true, message: 'Attendance updated manually.' });
}

module.exports = { classes, attendance, manualMark };
