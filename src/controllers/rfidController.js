// ============================================================
// src/controllers/rfidController.js
// Mirrors: rfid_tap.php — Core RFID attendance recording endpoint
// ============================================================
'use strict';

const { query, auditLog, auditedTransaction } = require('../config/db');
const { jsonResponse }    = require('../utils/response');
const { broadcastLive }   = require('../utils/liveBus');

const { getManilaNow } = require('../utils/manilaTime');

// ── RFID TAP ─────────────────────────────────────────────────
// Mirrors: POST rfid_tap.php
async function rfidTap(req, res) {
  const cardUid    = (req.body?.card_uid    || '').trim();
  const readerCode = (req.body?.reader_code || '').trim();

  if (!cardUid || !readerCode) {
    return jsonResponse(res, { success: false, message: 'card_uid and reader_code are required.' }, 400);
  }

  // 1. Validate RFID card
  const cardResult = await query(
    'SELECT * FROM lookup_active_card($1)',
    [cardUid]
  );

  if (!cardResult.rows.length) {
    await auditLog(null, 'rfid_tap_unknown', 'rfid_cards', 0, { card_uid: cardUid, reader: readerCode }, req.ip);
    broadcastLive('tap_attempt', { ok: false, reason: 'unrecognized', card_uid: cardUid, reader_code: readerCode, message: 'Unrecognized or inactive RFID card.' });
    return jsonResponse(res, { success: false, message: 'Unrecognized or inactive RFID card.' }, 404);
  }
  const card = cardResult.rows[0];

  // 2. Find reader — include weekend_restricted flag
  const readerResult = await query(
    `SELECT reader_id, reader_code, location, weekend_restricted
     FROM active_readers WHERE reader_code = $1`,
    [readerCode]
  );

  if (!readerResult.rows.length) {
    return jsonResponse(res, { success: false, message: 'Unknown reader code.' }, 404);
  }
  const reader = readerResult.rows[0];

  const { manilaTime, dayOfWeek, currentTime } = getManilaNow();

  // ── WEEKEND ACCESS CONTROL ────────────────────────────────
  // Mirrors PHP weekend_restricted logic
  const isWeekend = ['Saturday', 'Sunday'].includes(dayOfWeek);
  if (isWeekend && reader.weekend_restricted) {
    await auditLog(card.user_id, 'rfid_tap_weekend_blocked', 'rfid_readers', reader.reader_id, {
      card_uid: cardUid, reader: readerCode, day_of_week: dayOfWeek, reason: 'Reader is weekend-restricted',
    }, req.ip);
    return jsonResponse(res, {
      success: false,
      message: `Access denied. Reader '${readerCode}' does not allow weekend access on ${dayOfWeek}.`,
    }, 403);
  }

  // 4. Find active schedule for this reader at current day/time
  const schedResult = await query(
    `SELECT s.*, sub.subject_name, sub.subject_code, sec.section_name,
            s.is_weekend_session,
            u.first_name AS faculty_first, u.last_name AS faculty_last
     FROM schedules s
     JOIN subjects sub ON sub.subject_id = s.subject_id
     JOIN sections sec ON sec.section_id = s.section_id
     JOIN users u      ON u.user_id = s.faculty_id
     WHERE s.reader_id   = $1
       AND s.day_of_week = $2
       AND s.start_time <= $3::time
       AND s.end_time   >= $4::time
       AND s.is_active   = TRUE
     LIMIT 1`,
    [reader.reader_id, dayOfWeek, currentTime, currentTime]
  );

  if (!schedResult.rows.length) {
    const timeStr = manilaTime.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
    return jsonResponse(res, {
      success: false,
      message: `No active class at ${readerCode} on ${dayOfWeek} at ${timeStr}.`,
    }, 404);
  }
  const schedule = schedResult.rows[0];

  // 5. Get or create class session for today
  const session = await auditedTransaction(card.user_id, async client => {
    await client.query('SELECT schedule_id FROM schedules WHERE schedule_id = $1 FOR UPDATE', [schedule.schedule_id]);
    const { rows: [openSession] } = await client.query(
      `SELECT session_id FROM class_sessions
       WHERE schedule_id = $1 AND session_date = CURRENT_DATE AND status = 'open'
       ORDER BY session_id LIMIT 1`,
      [schedule.schedule_id]
    );
    if (openSession) return openSession;

    const { rows: [newSession] } = await client.query(
      `INSERT INTO class_sessions (schedule_id, session_date, opened_at, status)
       VALUES ($1, CURRENT_DATE, NOW(), 'open') RETURNING session_id`,
      [schedule.schedule_id]
    );
    return newSession;
  });

  // 6. Check for duplicate tap
  function duplicateTap(existing) {
    const student = `${card.first_name} ${card.last_name}`;
    broadcastLive('tap_attempt', {
      ok: false,
      reason: 'duplicate',
      student,
      reader_code: readerCode,
      status: existing.status,
      tap_time: existing.tap_time,
    });
    return jsonResponse(res, {
      success:  false,
      reason:   'duplicate',
      student,
      message:  `${student} already checked in for this session.`,
      status:   existing.status,
      tap_time: existing.tap_time,
    }, 409);
  }

  // 7. Determine present / late — mirrors PHP lateThreshold logic
  const { rows: [classification] } = await query(
    'SELECT attendance_status($1::time, $2::time, $3) AS status',
    [schedule.start_time, currentTime, schedule.late_minutes]
  );
  const attendanceStatus = classification.status;

  // 8. Record attendance
  const logResult = await query(
    `INSERT INTO attendance_logs (session_id, user_id, card_uid, tap_time, status, recorded_by)
     VALUES ($1,$2,$3,NOW(),$4,'rfid')
     ON CONFLICT (session_id, user_id) DO NOTHING RETURNING log_id, tap_time`,
    [session.session_id, card.user_id, cardUid, attendanceStatus]
  );
  if (!logResult.rowCount) {
    const { rows: [existing] } = await query(
      'SELECT status, tap_time FROM attendance_logs WHERE session_id = $1 AND user_id = $2',
      [session.session_id, card.user_id]
    );
    if (existing) return duplicateTap(existing);
    return jsonResponse(res, { success: false, message: 'Attendance changed. Scan the card again.' }, 409);
  }
  const log = logResult.rows[0];

  // 9. Build notification with weekend context — mirrors PHP notification block
  const tapTimeFormatted  = new Date(log.tap_time)
    .toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Manila' });
  const weekendNote = schedule.is_weekend_session ? ' [Weekend Session]' : '';

  const notifTitle = attendanceStatus === 'present'
    ? `✅ Attendance Recorded — ${schedule.subject_code}${weekendNote}`
    : `⚠️ Late Arrival — ${schedule.subject_code}${weekendNote}`;

  const startFormatted = new Date(`2000-01-01T${schedule.start_time}Z`)
    .toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
  const notifMessage = attendanceStatus === 'present'
    ? `You were marked PRESENT for ${schedule.subject_name} (${schedule.section_name}) at ${tapTimeFormatted} on ${dayOfWeek}.`
    : `You were marked LATE for ${schedule.subject_name} (${schedule.section_name}) at ${tapTimeFormatted}. Class started at ${startFormatted}.`;

  await query(
    'INSERT INTO notifications (user_id, title, message, type) VALUES ($1,$2,$3,$4)',
    [card.user_id, notifTitle, notifMessage, attendanceStatus]
  );

  await auditLog(card.user_id, 'rfid_tap', 'attendance_logs', log.log_id, {
    card_uid:           cardUid,
    reader:             readerCode,
    status:             attendanceStatus,
    day_of_week:        dayOfWeek,
    is_weekend:         isWeekend,
    is_weekend_session: !!schedule.is_weekend_session,
  }, req.ip);

  const tapPayload = {
    log_id:             log.log_id,
    student:            `${card.first_name} ${card.last_name}`,
    student_id:         card.student_id,
    subject:            schedule.subject_name,
    subject_code:       schedule.subject_code,
    section:            schedule.section_name,
    reader_code:        readerCode,
    room_location:      reader.location,
    status:             attendanceStatus,
    tap_time:           tapTimeFormatted,
    session_id:         session.session_id,
    day_of_week:        dayOfWeek,
    is_weekend_session: !!schedule.is_weekend_session,
  };

  broadcastLive('tap', tapPayload);

  return jsonResponse(res, {
    success: true,
    message: `${card.first_name} ${card.last_name} — ${attendanceStatus.toUpperCase()}`,
    data: tapPayload,
  });
}

module.exports = { rfidTap };
