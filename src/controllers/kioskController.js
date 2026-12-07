// ============================================================
// src/controllers/kioskController.js
// Public real-time feed + Server-Sent Events stream for System 1
// (Real-time RFID Kiosk & Live Attendance Monitor — no login)
// ============================================================
'use strict';

const { query }        = require('../config/db');
const { jsonResponse } = require('../utils/response');
const { liveBus }      = require('../utils/liveBus');

const { getManilaNow } = require('../utils/manilaTime');

// ── PUBLIC KIOSK FEED ────────────────────────────────────────
// GET /backend/kiosk_feed.php
async function feed(req, res) {
  const { manilaTime, dayOfWeek, currentTime } = getManilaNow();

  const [readersRes, schedulesRes, logsRes, summaryRes] = await Promise.all([
    query(
      `SELECT reader_id, reader_code, location, weekend_restricted
       FROM rfid_readers
       WHERE is_active = TRUE
       ORDER BY reader_code`
    ),
    query(
      `SELECT s.schedule_id, s.day_of_week,
              s.start_time::text AS start_time, s.end_time::text AS end_time,
              s.late_minutes, s.is_weekend_session,
              sub.subject_code, sub.subject_name,
              sec.section_name,
              rr.reader_id, rr.reader_code, rr.location AS room_location, rr.weekend_restricted,
              u.first_name || ' ' || u.last_name AS faculty_name,
              (s.start_time <= $2::time AND s.end_time >= $2::time) AS is_live_now,
              (SELECT cs.session_id FROM class_sessions cs
               WHERE cs.schedule_id = s.schedule_id AND cs.session_date = CURRENT_DATE
               LIMIT 1) AS today_session_id,
              (SELECT cs.status FROM class_sessions cs
               WHERE cs.schedule_id = s.schedule_id AND cs.session_date = CURRENT_DATE
               LIMIT 1) AS today_session_status,
              (SELECT COUNT(*)::int FROM attendance_logs al
               JOIN class_sessions cs ON cs.session_id = al.session_id
               WHERE cs.schedule_id = s.schedule_id AND cs.session_date = CURRENT_DATE) AS today_tapped_count,
              (SELECT COUNT(*)::int FROM enrollments e
               WHERE e.section_id = s.section_id) AS enrolled_count
       FROM schedules s
       JOIN subjects sub    ON sub.subject_id = s.subject_id
       JOIN sections sec    ON sec.section_id = s.section_id
       JOIN rfid_readers rr ON rr.reader_id   = s.reader_id
       JOIN users u         ON u.user_id      = s.faculty_id
       WHERE s.is_active = TRUE AND s.day_of_week = $1
       ORDER BY s.start_time ASC`,
      [dayOfWeek, currentTime]
    ),
    query(
      `SELECT al.log_id, al.tap_time, al.status, al.recorded_by,
              u.first_name || ' ' || u.last_name AS student_name,
              u.student_id, u.role,
              sub.subject_code, sub.subject_name,
              sec.section_name,
              rr.reader_code, rr.location AS room_location
       FROM attendance_logs al
       JOIN class_sessions cs ON cs.session_id = al.session_id
       JOIN schedules s       ON s.schedule_id = cs.schedule_id
       JOIN users u           ON u.user_id     = al.user_id
       JOIN subjects sub      ON sub.subject_id = s.subject_id
       JOIN sections sec      ON sec.section_id = s.section_id
       JOIN rfid_readers rr   ON rr.reader_id  = s.reader_id
       WHERE cs.session_date = CURRENT_DATE
       ORDER BY al.tap_time DESC
       LIMIT 30`
    ),
    query(
      `SELECT
         (SELECT COUNT(*)::int FROM attendance_logs al
          JOIN class_sessions cs ON cs.session_id = al.session_id
          WHERE cs.session_date = CURRENT_DATE AND al.status = 'present') AS present_today,
         (SELECT COUNT(*)::int FROM attendance_logs al
          JOIN class_sessions cs ON cs.session_id = al.session_id
          WHERE cs.session_date = CURRENT_DATE AND al.status = 'late') AS late_today,
         (SELECT COUNT(*)::int FROM attendance_logs al
          JOIN class_sessions cs ON cs.session_id = al.session_id
          WHERE cs.session_date = CURRENT_DATE) AS total_taps_today,
         (SELECT COUNT(*)::int FROM class_sessions
          WHERE session_date = CURRENT_DATE AND status = 'open') AS open_sessions`
    ),
  ]);

  return jsonResponse(res, {
    success:         true,
    server_time_iso: new Date().toISOString(),
    manila_day:      dayOfWeek,
    manila_time:     currentTime,
    manila_label:    manilaTime.toLocaleString('en-US', { dateStyle: 'full', timeStyle: 'medium' }),
    readers:         readersRes.rows,
    today_schedules: schedulesRes.rows,
    recent_taps:     logsRes.rows,
    summary:         summaryRes.rows[0],
  });
}

// ── REAL-TIME SSE STREAM ─────────────────────────────────────
// GET /backend/kiosk_stream.php
function stream(req, res) {
  res.setHeader('Content-Type',  'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection',    'keep-alive');
  res.flushHeaders?.();

  const send = (event, data) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  send('connected', { ok: true, timestamp: new Date().toISOString() });

  const onLive = (msg) => send(msg.event, msg);
  liveBus.on('live', onLive);

  const heartbeat = setInterval(() => {
    res.write(`: ping ${Date.now()}\n\n`);
  }, 25000);

  req.on('close', () => {
    clearInterval(heartbeat);
    liveBus.off('live', onLive);
  });
}

module.exports = { feed, stream };
