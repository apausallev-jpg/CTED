// ============================================================
// src/controllers/scheduleAdminController.js
// Mirrors: schedule_admin.php — Admin Schedule Override & Boot API
// ============================================================
'use strict';

const { query, auditLog, auditedTransaction } = require('../config/db');
const { jsonResponse }    = require('../utils/response');
const { broadcastLive }   = require('../utils/liveBus');

// ── HELPER: findConflicts — mirrors PHP findConflicts() function ──
async function findConflicts(readerId, day, startTime, endTime, excludeId) {
  // Normalize to HH:MM — mirrors PHP substr($startTime, 0, 5)
  const s = startTime.slice(0, 5);
  const e = endTime.slice(0, 5);

  const result = await query(
    `SELECT s.schedule_id, s.day_of_week,
            s.start_time::text, s.end_time::text,
            sub.subject_name, sec.section_name,
            u.first_name || ' ' || u.last_name AS faculty_name
     FROM schedules s
     JOIN subjects sub ON sub.subject_id = s.subject_id
     JOIN sections sec ON sec.section_id = s.section_id
     JOIN users    u   ON u.user_id      = s.faculty_id
     WHERE s.reader_id   = $1
       AND s.day_of_week = $2
       AND s.is_active   = TRUE
       AND s.schedule_id != $3
       AND (
           ($4::time >= s.start_time AND $5::time <  s.end_time)
           OR ($6::time >  s.start_time AND $7::time <= s.end_time)
           OR ($8::time <= s.start_time AND $9::time >= s.end_time)
       )`,
    [readerId, day, excludeId, s, s, e, e, s, e]
  );
  return result.rows;
}

// ── LIST SCHEDULES ───────────────────────────────────────────
// Mirrors: schedule_admin.php?action=list_schedules
async function listSchedules(req, res) {
  const search    = req.query.search || '';
  const dayFilter = req.query.day    || '';
  const like      = `%${search}%`;

  let sql = `
    SELECT
        s.schedule_id, s.day_of_week,
        s.start_time::text AS start_time, s.end_time::text AS end_time,
        s.late_minutes, s.is_active, s.is_weekend_session,
        sub.subject_id, sub.subject_code, sub.subject_name,
        sec.section_id, sec.section_name,
        rr.reader_id, rr.reader_code, rr.location AS room_location, rr.weekend_restricted,
        u.user_id AS faculty_id,
        u.first_name || ' ' || u.last_name AS faculty_name,
        u.student_id AS faculty_code,
        i.instructor_id, i.department,
        i.rfid_uid AS instructor_rfid_uid,
        (SELECT COUNT(*) FROM enrollments e WHERE e.section_id = s.section_id) AS enrolled_count,
        (SELECT cs.status FROM class_sessions cs
         WHERE cs.schedule_id = s.schedule_id AND cs.session_date = CURRENT_DATE LIMIT 1) AS today_session_status,
        (SELECT cs.session_id FROM class_sessions cs
         WHERE cs.schedule_id = s.schedule_id AND cs.session_date = CURRENT_DATE LIMIT 1) AS today_session_id
    FROM schedules s
    JOIN subjects    sub ON sub.subject_id = s.subject_id
    JOIN sections    sec ON sec.section_id = s.section_id
    JOIN rfid_readers rr ON rr.reader_id   = s.reader_id
    JOIN users         u ON u.user_id       = s.faculty_id
    LEFT JOIN instructors i ON i.user_id    = s.faculty_id
    WHERE (
        sub.subject_name ILIKE $1 OR sub.subject_code ILIKE $2
        OR sec.section_name ILIKE $3 OR u.last_name ILIKE $4
        OR rr.reader_code ILIKE $5
    )`;

  const params = [like, like, like, like, like];

  if (dayFilter) {
    sql += ` AND s.day_of_week = $${params.length + 1}`;
    params.push(dayFilter);
  }

  sql += `
    ORDER BY
        CASE s.day_of_week
            WHEN 'Monday' THEN 1 WHEN 'Tuesday' THEN 2 WHEN 'Wednesday' THEN 3
            WHEN 'Thursday' THEN 4 WHEN 'Friday' THEN 5
            WHEN 'Saturday' THEN 6 WHEN 'Sunday' THEN 7
        END, s.start_time`;

  const result = await query(sql, params);
  return jsonResponse(res, { success: true, schedules: result.rows });
}

// ── SCHEDULE DETAIL ──────────────────────────────────────────
// Mirrors: schedule_admin.php?action=schedule_detail
async function scheduleDetail(req, res) {
  const sid = parseInt(req.query.schedule_id || '0', 10);
  if (!sid) return jsonResponse(res, { success: false, message: 'schedule_id required.' }, 400);

  const schedResult = await query(
    `SELECT s.*,
            s.start_time::text AS start_time, s.end_time::text AS end_time,
            sub.subject_code, sub.subject_name,
            sec.section_name,
            rr.reader_code, rr.location AS room_location, rr.weekend_restricted,
            u.first_name || ' ' || u.last_name AS faculty_name,
            i.department, i.rfid_uid AS instructor_rfid_uid
     FROM schedules s
     JOIN subjects    sub ON sub.subject_id = s.subject_id
     JOIN sections    sec ON sec.section_id = s.section_id
     JOIN rfid_readers rr ON rr.reader_id   = s.reader_id
     JOIN users         u ON u.user_id       = s.faculty_id
     LEFT JOIN instructors i ON i.user_id    = s.faculty_id
     WHERE s.schedule_id = $1`,
    [sid]
  );

  if (!schedResult.rows.length) {
    return jsonResponse(res, { success: false, message: 'Schedule not found.' }, 404);
  }
  const schedule = schedResult.rows[0];

  const studentsResult = await query(
    `SELECT u.user_id, u.student_id, u.first_name, u.last_name,
            rc.card_uid,
            (SELECT al.status FROM attendance_logs al
             JOIN class_sessions cs ON cs.session_id = al.session_id
             WHERE cs.schedule_id = $1 AND cs.session_date = CURRENT_DATE
               AND al.user_id = u.user_id LIMIT 1) AS today_status,
            (SELECT al.tap_time FROM attendance_logs al
             JOIN class_sessions cs ON cs.session_id = al.session_id
             WHERE cs.schedule_id = $2 AND cs.session_date = CURRENT_DATE
               AND al.user_id = u.user_id LIMIT 1) AS tap_time
     FROM enrollments e
     JOIN users u ON u.user_id = e.user_id
     LEFT JOIN rfid_cards rc ON rc.user_id = u.user_id AND rc.is_active = TRUE
     WHERE e.section_id = $3
     ORDER BY u.last_name, u.first_name`,
    [sid, sid, schedule.section_id]
  );

  return jsonResponse(res, { success: true, schedule, students: studentsResult.rows });
}

// ── LIVE SESSIONS TODAY ──────────────────────────────────────
// Mirrors: schedule_admin.php?action=live_sessions
async function liveSessions(req, res) {
  const result = await query(
    `SELECT cs.session_id, cs.session_date::text, cs.opened_at, cs.status,
            s.schedule_id, s.day_of_week, s.start_time::text, s.end_time::text,
            s.is_weekend_session,
            sub.subject_code, sub.subject_name,
            sec.section_name, rr.reader_code, rr.location AS room_location,
            u.first_name || ' ' || u.last_name AS faculty_name,
            COUNT(al.log_id) AS tapped_count,
            (SELECT COUNT(*) FROM enrollments e WHERE e.section_id = s.section_id) AS enrolled_count
     FROM class_sessions cs
     JOIN schedules    s   ON s.schedule_id   = cs.schedule_id
     JOIN subjects     sub ON sub.subject_id  = s.subject_id
     JOIN sections     sec ON sec.section_id  = s.section_id
     JOIN rfid_readers rr  ON rr.reader_id    = s.reader_id
     JOIN users        u   ON u.user_id        = s.faculty_id
     LEFT JOIN attendance_logs al ON al.session_id = cs.session_id
     WHERE cs.session_date = CURRENT_DATE
     GROUP BY cs.session_id, s.schedule_id, sub.subject_id, sec.section_id, rr.reader_id, u.user_id
     ORDER BY cs.opened_at DESC`
  );

  return jsonResponse(res, { success: true, sessions: result.rows });
}

// ── SESSION STUDENTS (boot panel) ───────────────────────────
// Mirrors: schedule_admin.php?action=session_students
async function sessionStudents(req, res) {
  const sid = parseInt(req.query.session_id || '0', 10);
  if (!sid) return jsonResponse(res, { success: false, message: 'session_id required.' }, 400);

  const result = await query(
    `SELECT al.log_id, al.status, al.tap_time, al.recorded_by,
            u.user_id, u.student_id,
            u.first_name || ' ' || u.last_name AS full_name,
            EXISTS (
                SELECT 1 FROM session_boots sb
                WHERE sb.session_id = al.session_id AND sb.user_id = al.user_id
            ) AS is_booted
     FROM attendance_logs al
     JOIN users u ON u.user_id = al.user_id
     WHERE al.session_id = $1
     ORDER BY al.tap_time ASC`,
    [sid]
  );

  return jsonResponse(res, { success: true, students: result.rows });
}

// ── CONFLICT CHECK ───────────────────────────────────────────
// Mirrors: schedule_admin.php?action=conflict_check
async function conflictCheck(req, res) {
  const readerId  = parseInt(req.query.reader_id         || '0', 10);
  const day       = req.query.day        || '';
  const startTime = (req.query.start_time || '').slice(0, 5);
  const endTime   = (req.query.end_time   || '').slice(0, 5);
  const excludeId = parseInt(req.query.exclude_schedule_id || '0', 10);

  if (!readerId || !day || !startTime || !endTime) {
    return jsonResponse(res, { success: false, message: 'reader_id, day, start_time, end_time required.' }, 400);
  }

  const conflicts = await findConflicts(readerId, day, startTime, endTime, excludeId);
  return jsonResponse(res, { success: true, has_conflict: conflicts.length > 0, conflicts });
}

// ── LOOKUP HELPERS ───────────────────────────────────────────
async function allInstructors(req, res) {
  const result = await query(
    `SELECT u.user_id, u.student_id,
            u.first_name || ' ' || u.last_name AS name,
            COALESCE(i.department, 'CTE') AS department
     FROM users u
     LEFT JOIN instructors i ON i.user_id = u.user_id
     WHERE u.role='faculty' AND u.is_active=TRUE
     ORDER BY u.last_name`
  );
  return jsonResponse(res, { success: true, instructors: result.rows });
}

async function allSections(req, res) {
  const result = await query(
    'SELECT section_id, section_name FROM sections ORDER BY section_name'
  );
  return jsonResponse(res, { success: true, sections: result.rows });
}

async function allSubjects(req, res) {
  const result = await query(
    'SELECT subject_id, subject_code, subject_name FROM subjects ORDER BY subject_code'
  );
  return jsonResponse(res, { success: true, subjects: result.rows });
}

async function allReaders(req, res) {
  const result = await query(
    'SELECT reader_id, reader_code, location, weekend_restricted FROM rfid_readers WHERE is_active=TRUE ORDER BY reader_code'
  );
  return jsonResponse(res, { success: true, readers: result.rows });
}

// ── CREATE SCHEDULE ──────────────────────────────────────────
// Mirrors: schedule_admin.php?action=create_schedule (POST)
async function createSchedule(req, res) {
  const body     = req.body || {};
  const adminId  = req.session.user_id;
  const required = ['subject_id','section_id','faculty_id','reader_id','day_of_week','start_time','end_time'];

  for (const f of required) {
    if (!body[f]) return jsonResponse(res, { success: false, message: `Field '${f}' is required.` }, 400);
  }

  const validDays = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
  if (!validDays.includes(body.day_of_week)) {
    return jsonResponse(res, { success: false, message: 'Invalid day_of_week. Must be Monday–Sunday.' }, 400);
  }

  const forceOverride = !!body.force_override;
  const isWeekend     = ['Saturday','Sunday'].includes(body.day_of_week);
  const createStart   = body.start_time.slice(0, 5);
  const createEnd     = body.end_time.slice(0, 5);

  if (!forceOverride) {
    const conflicts = await findConflicts(parseInt(body.reader_id, 10), body.day_of_week, createStart, createEnd, 0);
    if (conflicts.length) {
      return jsonResponse(res, {
        success:  false, conflict: true,
        message:  'Schedule conflict detected. Use force_override=true to proceed.',
        conflicts,
      }, 409);
    }
  }

  const result = await query(
    `INSERT INTO schedules (subject_id, section_id, faculty_id, reader_id,
                            day_of_week, start_time, end_time, late_minutes,
                            is_weekend_session, is_active)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,TRUE) RETURNING schedule_id`,
    [
      parseInt(body.subject_id, 10),
      parseInt(body.section_id, 10),
      parseInt(body.faculty_id, 10),
      parseInt(body.reader_id,  10),
      body.day_of_week,
      body.start_time,
      body.end_time,
      parseInt(body.late_minutes || '15', 10),
      isWeekend,
    ]
  );

  const newId = result.rows[0].schedule_id;
  await auditLog(adminId, 'create_schedule', 'schedules', newId, {
    force_override: forceOverride, is_weekend: isWeekend, body,
  }, req.ip);

  return jsonResponse(res, { success: true, message: 'Schedule created.', schedule_id: newId });
}

// ── UPDATE SCHEDULE ──────────────────────────────────────────
// Mirrors: schedule_admin.php?action=update_schedule (POST)
async function updateSchedule(req, res) {
  const body    = req.body || {};
  const adminId = req.session.user_id;
  const schedId = Number(req.params.scheduleId ?? body.schedule_id);

  if (!Number.isSafeInteger(schedId) || schedId < 1) return jsonResponse(res, { success: false, message: 'schedule_id required.' }, 400);

  const checkResult = await query('SELECT schedule_id FROM schedules WHERE schedule_id=$1', [schedId]);
  if (!checkResult.rows.length) return jsonResponse(res, { success: false, message: 'Schedule not found.' }, 404);

  const currResult = await query(
    `SELECT schedule_id, subject_id, section_id, faculty_id, reader_id,
            day_of_week, late_minutes, is_active, is_weekend_session,
            start_time::text AS start_time, end_time::text AS end_time
     FROM schedules WHERE schedule_id=$1`,
    [schedId]
  );
  const current = currResult.rows[0];

  const forceOverride = !!body.force_override;
  const readerId  = parseInt(body.reader_id   || current.reader_id,   10);
  const day       = body.day_of_week          || current.day_of_week;
  const rawStart  = body.start_time           || current.start_time;
  const rawEnd    = body.end_time             || current.end_time;
  const startTime = rawStart.slice(0, 5);
  const endTime   = rawEnd.slice(0, 5);

  const validDays = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
  if (!validDays.includes(day)) {
    return jsonResponse(res, { success: false, message: 'Invalid day_of_week.' }, 400);
  }

  let conflictWarning = [];
  if (!forceOverride) {
    conflictWarning = await findConflicts(readerId, day, startTime, endTime, schedId);
    if (conflictWarning.length) {
      return jsonResponse(res, {
        success: false, conflict: true,
        message: 'Schedule conflict detected. Set force_override=true to apply admin override.',
        conflicts: conflictWarning,
      }, 409);
    }
  }

  const isWeekend = ['Saturday','Sunday'].includes(day);

  await query(
    `UPDATE schedules SET
        subject_id = $1, section_id = $2, faculty_id = $3, reader_id = $4,
        day_of_week = $5, start_time = $6, end_time = $7,
        late_minutes = $8, is_weekend_session = $9, is_active = $10
     WHERE schedule_id = $11`,
    [
      parseInt(body.subject_id  || current.subject_id,  10),
      parseInt(body.section_id  || current.section_id,  10),
      parseInt(body.faculty_id  || current.faculty_id,  10),
      readerId, day, startTime, endTime,
      parseInt(body.late_minutes ?? current.late_minutes, 10),
      isWeekend,
      body.is_active !== undefined ? !!body.is_active : current.is_active,
      schedId,
    ]
  );

  await auditLog(adminId, 'update_schedule', 'schedules', schedId, {
    force_override: forceOverride, conflict_warning: conflictWarning,
    is_weekend: isWeekend, changes: body,
  }, req.ip);

  return jsonResponse(res, {
    success: true,
    message: forceOverride && conflictWarning.length
      ? 'Schedule updated (override applied — conflict logged).'
      : 'Schedule updated.',
    conflict_warning: conflictWarning.length ? conflictWarning : null,
  });
}

// ── DELETE SCHEDULE (soft) ───────────────────────────────────
// Mirrors: schedule_admin.php?action=delete_schedule (POST)
async function deleteSchedule(req, res) {
  const schedId = Number(req.params.scheduleId ?? req.body?.schedule_id);
  if (!Number.isSafeInteger(schedId) || schedId < 1) return jsonResponse(res, { success: false, message: 'schedule_id required.' }, 400);

  await auditedTransaction(req.session.user_id, client =>
    client.query('CALL deactivate_schedule($1)', [schedId])
  );
  await auditLog(req.session.user_id, 'delete_schedule', 'schedules', schedId, {}, req.ip);
  return jsonResponse(res, { success: true, message: 'Schedule deactivated.' });
}

// ── BOOT USER ────────────────────────────────────────────────
// Mirrors: schedule_admin.php?action=boot_user (POST)
async function bootUser(req, res) {
  const adminId   = req.session.user_id;
  const sessionId = parseInt(req.body?.session_id || '0', 10);
  const userId    = parseInt(req.body?.user_id    || '0', 10);
  const reason    = (req.body?.reason || 'Removed by administrator').trim();

  if (!sessionId || !userId) {
    return jsonResponse(res, { success: false, message: 'session_id and user_id are required.' }, 400);
  }

  await auditedTransaction(adminId, client =>
    client.query('CALL remove_session_student($1, $2, $3)', [sessionId, userId, reason])
  );

  await auditLog(adminId, 'boot_user', 'class_sessions', sessionId, {
    session_id: sessionId, user_id: userId, reason,
  }, req.ip);

  broadcastLive('session', { type: 'boot_user', session_id: sessionId, user_id: userId });

  return jsonResponse(res, { success: true, message: 'User has been booted from the session.' });
}

// ── CLOSE SESSION ────────────────────────────────────────────
// Mirrors: schedule_admin.php?action=close_session (POST)
async function closeSession(req, res) {
  const sessionId = parseInt(req.body?.session_id || '0', 10);
  if (!sessionId) return jsonResponse(res, { success: false, message: 'session_id required.' }, 400);

  await auditedTransaction(req.session.user_id, client =>
    client.query('CALL close_session($1)', [sessionId])
  );
  await auditLog(req.session.user_id, 'close_session', 'class_sessions', sessionId, {}, req.ip);
  broadcastLive('session', { type: 'close_session', session_id: sessionId });
  return jsonResponse(res, { success: true, message: 'Session closed.' });
}

// ── LIST INSTRUCTORS ─────────────────────────────────────────
// Mirrors: schedule_admin.php?action=list_instructors
async function listInstructors(req, res) {
  const search = req.query.search || '';
  const like   = `%${search}%`;

  const result = await query(
    `SELECT
         i.instructor_id, i.instructor_code, i.full_name, i.department,
         i.specialization, i.email, i.contact_no,
         i.rfid_uid, i.rfid_assigned_at, i.is_active,
         i.created_at, i.updated_at,
         u.user_id, u.student_id AS faculty_login_id, u.is_active AS account_active,
         (SELECT COUNT(*) FROM schedules s WHERE s.faculty_id = i.user_id AND s.is_active = TRUE) AS active_schedules
     FROM instructors i
     LEFT JOIN users u ON u.user_id = i.user_id
     WHERE (
         i.full_name ILIKE $1 OR i.instructor_code ILIKE $2
         OR i.department ILIKE $3 OR i.email ILIKE $4
     )
     ORDER BY i.full_name`,
    [like, like, like, like]
  );

  const countResult = await query('SELECT COUNT(*) FROM instructors WHERE is_active = TRUE');
  return jsonResponse(res, {
    success:     true,
    instructors: result.rows,
    total:       parseInt(countResult.rows[0].count, 10),
  });
}

// ── INSTRUCTOR DETAIL ────────────────────────────────────────
// Mirrors: schedule_admin.php?action=instructor_detail
async function instructorDetail(req, res) {
  const iid = parseInt(req.query.instructor_id || '0', 10);
  if (!iid) return jsonResponse(res, { success: false, message: 'instructor_id required.' }, 400);

  const instrResult = await query(
    `SELECT i.*, u.student_id AS faculty_login_id, u.is_active AS account_active
     FROM instructors i
     LEFT JOIN users u ON u.user_id = i.user_id
     WHERE i.instructor_id = $1`,
    [iid]
  );

  if (!instrResult.rows.length) {
    return jsonResponse(res, { success: false, message: 'Instructor not found.' }, 404);
  }
  const instructor = instrResult.rows[0];

  const schedResult = await query(
    `SELECT s.schedule_id, s.day_of_week,
            s.start_time::text, s.end_time::text,
            s.is_weekend_session, s.is_active,
            sub.subject_code, sub.subject_name, sec.section_name, rr.reader_code
     FROM schedules s
     JOIN subjects    sub ON sub.subject_id = s.subject_id
     JOIN sections    sec ON sec.section_id = s.section_id
     JOIN rfid_readers rr ON rr.reader_id   = s.reader_id
     WHERE s.faculty_id = $1 AND s.is_active = TRUE
     ORDER BY
         CASE s.day_of_week
             WHEN 'Monday' THEN 1 WHEN 'Tuesday' THEN 2 WHEN 'Wednesday' THEN 3
             WHEN 'Thursday' THEN 4 WHEN 'Friday' THEN 5
             WHEN 'Saturday' THEN 6 WHEN 'Sunday' THEN 7
         END, s.start_time`,
    [instructor.user_id ?? 0]
  );

  return jsonResponse(res, { success: true, instructor, schedules: schedResult.rows });
}

// ── CREATE INSTRUCTOR ────────────────────────────────────────
// Mirrors: schedule_admin.php?action=create_instructor (POST)
async function createInstructor(req, res) {
  const body    = req.body || {};
  const adminId = req.session.user_id;

  if (!body.full_name || !body.department) {
    return jsonResponse(res, { success: false, message: "Fields 'full_name' and 'department' are required." }, 400);
  }

  const userId = body.user_id ? parseInt(body.user_id, 10) : null;

  const lastCodeResult = await query(
    'SELECT instructor_code FROM instructors ORDER BY instructor_id DESC LIMIT 1'
  );
  const lastCode = lastCodeResult.rows[0]?.instructor_code || null;
  const nextNum  = lastCode ? (parseInt(lastCode.slice(-4), 10) + 1) : 1;
  const code     = `FAC-${new Date().getFullYear()}-${String(nextNum).padStart(4, '0')}`;

  const email = body.email?.trim() || null;
  if (email) {
    const eCheck = await query('SELECT 1 FROM instructors WHERE email=$1', [email]);
    if (eCheck.rows.length) {
      return jsonResponse(res, { success: false, message: 'Email already in use by another instructor.' }, 409);
    }
  }

  const rfidUid = body.rfid_uid?.trim() || null;
  if (rfidUid) {
    const rCheck = await query('SELECT 1 FROM instructors WHERE rfid_uid=$1', [rfidUid]);
    if (rCheck.rows.length) {
      return jsonResponse(res, { success: false, message: 'RFID UID already assigned to another instructor.' }, 409);
    }
  }

  const result = await query(
    `INSERT INTO instructors (user_id, instructor_code, full_name, department,
                              specialization, email, contact_no, rfid_uid,
                              rfid_assigned_at, is_active)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8, CASE WHEN $9::text IS NOT NULL THEN NOW() ELSE NULL END, TRUE)
     RETURNING instructor_id`,
    [
      userId, code,
      body.full_name.trim(), body.department.trim(),
      body.specialization?.trim() || null,
      email,
      body.contact_no?.trim() || null,
      rfidUid, rfidUid,
    ]
  );

  const newId = result.rows[0].instructor_id;
  await auditLog(adminId, 'create_instructor', 'instructors', newId, {
    full_name: body.full_name, rfid_uid: rfidUid, department: body.department,
  }, req.ip);

  return jsonResponse(res, {
    success: true, message: 'Instructor created.',
    instructor_id: newId, instructor_code: code,
  });
}

// ── UPDATE INSTRUCTOR ────────────────────────────────────────
// Mirrors: schedule_admin.php?action=update_instructor (POST)
async function updateInstructor(req, res) {
  const body    = req.body || {};
  const adminId = req.session.user_id;
  const iid     = parseInt(body.instructor_id || '0', 10);

  if (!iid) return jsonResponse(res, { success: false, message: 'instructor_id required.' }, 400);

  const currResult = await query('SELECT * FROM instructors WHERE instructor_id=$1', [iid]);
  if (!currResult.rows.length) {
    return jsonResponse(res, { success: false, message: 'Instructor not found.' }, 404);
  }
  const current = currResult.rows[0];

  const email = body.email !== undefined ? (body.email?.trim() || null) : current.email;
  if (email && email !== current.email) {
    const eCheck = await query('SELECT 1 FROM instructors WHERE email=$1 AND instructor_id!=$2', [email, iid]);
    if (eCheck.rows.length) {
      return jsonResponse(res, { success: false, message: 'Email already in use.' }, 409);
    }
  }

  await query(
    `UPDATE instructors SET
         full_name = $1, department = $2, specialization = $3,
         email = $4, contact_no = $5, user_id = $6
     WHERE instructor_id = $7`,
    [
      body.full_name      ?? current.full_name,
      body.department     ?? current.department,
      body.specialization !== undefined ? (body.specialization?.trim() || null) : current.specialization,
      email,
      body.contact_no !== undefined ? (body.contact_no?.trim() || null) : current.contact_no,
      body.user_id !== undefined ? (parseInt(body.user_id, 10) || null) : current.user_id,
      iid,
    ]
  );

  await auditLog(adminId, 'update_instructor', 'instructors', iid, body, req.ip);
  return jsonResponse(res, { success: true, message: 'Instructor updated.' });
}

// ── ASSIGN INSTRUCTOR RFID ───────────────────────────────────
// Mirrors: schedule_admin.php?action=assign_instructor_rfid (POST)
async function assignInstructorRfid(req, res) {
  const adminId = req.session.user_id;
  const iid     = parseInt(req.body?.instructor_id || '0', 10);
  const rfidUid = (req.body?.rfid_uid || '').trim();

  if (!iid || !rfidUid) {
    return jsonResponse(res, { success: false, message: 'instructor_id and rfid_uid are required.' }, 400);
  }

  const dupCheck = await query(
    'SELECT instructor_id, full_name FROM instructors WHERE rfid_uid=$1 AND instructor_id!=$2',
    [rfidUid, iid]
  );
  if (dupCheck.rows.length) {
    return jsonResponse(res, {
      success: false,
      message: `RFID UID '${rfidUid}' is already assigned to ${dupCheck.rows[0].full_name}.`,
    }, 409);
  }

  await query(
    'UPDATE instructors SET rfid_uid=$1, rfid_assigned_at=NOW() WHERE instructor_id=$2',
    [rfidUid, iid]
  );

  await auditLog(adminId, 'assign_instructor_rfid', 'instructors', iid, { rfid_uid: rfidUid }, req.ip);
  return jsonResponse(res, { success: true, message: 'RFID UID assigned to instructor.' });
}

// ── DEACTIVATE INSTRUCTOR ────────────────────────────────────
// Mirrors: schedule_admin.php?action=deactivate_instructor (POST)
async function deactivateInstructor(req, res) {
  const iid = parseInt(req.body?.instructor_id || '0', 10);
  if (!iid) return jsonResponse(res, { success: false, message: 'instructor_id required.' }, 400);

  await query('UPDATE instructors SET is_active=FALSE WHERE instructor_id=$1', [iid]);
  await auditLog(req.session.user_id, 'deactivate_instructor', 'instructors', iid, {}, req.ip);
  return jsonResponse(res, { success: true, message: 'Instructor deactivated.' });
}

module.exports = {
  listSchedules, scheduleDetail, liveSessions, sessionStudents,
  conflictCheck, allInstructors, allSections, allSubjects, allReaders,
  createSchedule, updateSchedule, deleteSchedule,
  bootUser, closeSession,
  listInstructors, instructorDetail,
  createInstructor, updateInstructor, assignInstructorRfid, deactivateInstructor,
};
