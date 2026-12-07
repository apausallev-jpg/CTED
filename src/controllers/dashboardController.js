// ============================================================
// src/controllers/dashboardController.js
// Mirrors: dashboard.php
// All ?action= branches translated to named handler functions.
// ============================================================
'use strict';

const { query, auditLog, auditedTransaction } = require('../config/db');
const { jsonResponse }    = require('../utils/response');

// ── STATS ────────────────────────────────────────────────────
// Mirrors: dashboard.php?action=stats
async function stats(req, res) {
  let date = req.query.date || new Date().toISOString().split('T')[0];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) date = new Date().toISOString().split('T')[0];

  const statsResult = await query(
    `SELECT
       (SELECT COUNT(*) FROM users WHERE role='student' AND is_active=TRUE) AS total_students,
       (SELECT COUNT(*) FROM attendance_logs al
        JOIN class_sessions cs ON cs.session_id = al.session_id
        WHERE cs.session_date = $1 AND al.status='present') AS present_today,
       (SELECT COUNT(*) FROM attendance_logs al
        JOIN class_sessions cs ON cs.session_id = al.session_id
        WHERE cs.session_date = $2 AND al.status='late') AS late_today,
       (SELECT COUNT(*) FROM class_sessions WHERE session_date = $3) AS sessions_today`,
    [date, date, date]
  );

  const weeklyResult = await query(
    `SELECT cs.session_date::text AS date,
            COUNT(CASE WHEN al.status='present' THEN 1 END) AS present,
            COUNT(CASE WHEN al.status='late'    THEN 1 END) AS late,
            COUNT(CASE WHEN al.status='absent'  THEN 1 END) AS absent
     FROM class_sessions cs
     LEFT JOIN attendance_logs al ON al.session_id = cs.session_id
     WHERE cs.session_date >= CURRENT_DATE - INTERVAL '6 days'
     GROUP BY cs.session_date ORDER BY cs.session_date`
  );

  return jsonResponse(res, {
    success: true,
    stats:   statsResult.rows[0],
    weekly:  weeklyResult.rows,
  });
}

// ── DAILY ATTENDANCE LOGS ────────────────────────────────────
// Mirrors: dashboard.php?action=logs
async function logs(req, res) {
  let date   = req.query.date || new Date().toISOString().split('T')[0];
  const limit  = parseInt(req.query.limit  || '50', 10);
  const offset = parseInt(req.query.offset || '0',  10);

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) date = new Date().toISOString().split('T')[0];

  const sectionId = req.query.section_id || null;
  const filters = [date, sectionId];
  if (req.query.format === 'csv') {
    const { rows } = await query(`${attendanceReportQuery} ORDER BY r.tap_time DESC, r.log_id DESC`, filters);
    const headers = ['Date', 'Student ID', 'Name', 'Subject Code', 'Subject', 'Section', 'Tap Time (UTC)', 'Status', 'Method'];
    const data = rows.map(row => [
      date, row.student_id, `${row.first_name} ${row.last_name}`, row.subject_code, row.subject_name,
      row.section_name, row.tap_time.toISOString(), row.status, row.recorded_by,
    ]);
    const csv = [headers, ...data].map(row => row.map(csvCell).join(',')).join('\r\n');
    return res.type('text/csv').attachment(`attendance-${date}.csv`).send(`\uFEFF${csv}\r\n`);
  }

  const logsResult = await query(
    `${attendanceReportQuery} ORDER BY r.tap_time DESC, r.log_id DESC LIMIT $3 OFFSET $4`,
    [...filters, limit, offset]
  );

  const countResult = await query(
    `SELECT COUNT(*) FROM attendance_logs al
     JOIN class_sessions cs ON cs.session_id = al.session_id
     JOIN schedules sc ON sc.schedule_id = cs.schedule_id
     WHERE cs.session_date = $1 AND ($2::integer IS NULL OR sc.section_id = $2)`,
    filters
  );

  return jsonResponse(res, {
    success: true,
    logs:    logsResult.rows,
    total:   parseInt(countResult.rows[0].count, 10),
  });
}

const attendanceReportQuery = `
  SELECT r.*, al.card_uid, sub.subject_name
  FROM attendance_report r
  JOIN attendance_logs al USING (log_id)
  JOIN subjects sub USING (subject_code)
  JOIN schedules sc ON sc.schedule_id = r.schedule_id
  WHERE r.session_date = $1 AND ($2::integer IS NULL OR sc.section_id = $2)`;

function csvCell(value) {
  const text = String(value ?? '');
  const safe = /^\s*[=+\-@]|^[\t\r\n]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

// ── ALL STUDENTS (active) ────────────────────────────────────
// Mirrors: dashboard.php?action=students
async function students(req, res) {
  const search = req.query.search || '';
  const limit  = parseInt(req.query.limit  || '50', 10);
  const offset = parseInt(req.query.offset || '0',  10);
  const like   = `%${search}%`;

  const result = await query(
    `SELECT u.user_id, u.student_id, u.first_name, u.last_name, u.email,
            u.gender, u.contact_no, u.is_active, u.status, u.created_at,
            rc.card_uid
     FROM users u
     LEFT JOIN rfid_cards rc ON rc.user_id = u.user_id AND rc.is_active = TRUE
     WHERE u.role = 'student'
       AND u.status = 'active'
       AND (u.first_name ILIKE $1 OR u.last_name ILIKE $2 OR u.student_id ILIKE $3)
     ORDER BY u.last_name, u.first_name
     LIMIT $4 OFFSET $5`,
    [like, like, like, limit, offset]
  );

  return jsonResponse(res, { success: true, students: result.rows });
}

// ── PENDING STUDENTS ─────────────────────────────────────────
// Mirrors: dashboard.php?action=pending_students
async function pendingStudents(req, res) {
  const search = req.query.search || '';
  const like   = `%${search}%`;

  const result = await query(
    `SELECT u.user_id, u.student_id, u.first_name, u.last_name, u.email,
            u.gender, u.contact_no, u.status, u.created_at
     FROM users u
     WHERE u.role = 'student'
       AND u.status = 'pending'
       AND (u.first_name ILIKE $1 OR u.last_name ILIKE $2 OR u.student_id ILIKE $3)
     ORDER BY u.created_at DESC`,
    [like, like, like]
  );

  const countResult = await query(
    "SELECT COUNT(*) FROM users WHERE role='student' AND status='pending'"
  );

  return jsonResponse(res, {
    success:       true,
    students:      result.rows,
    pending_count: parseInt(countResult.rows[0].count, 10),
  });
}

// ── ASSIGN UID + ACTIVATE ────────────────────────────────────
// Mirrors: dashboard.php?action=assign_uid (POST)
async function assignUid(req, res) {
  const uid  = req.body?.user_id;
  const cuid = (req.body?.card_uid || '').trim();

  if (!uid || !cuid) {
    return jsonResponse(res, { success: false, message: 'user_id and card_uid are required.' }, 400);
  }

  await auditedTransaction(req.session.user_id, client =>
    client.query('CALL activate_student_card($1, $2)', [uid, cuid])
  );

  await auditLog(req.session.user_id, 'assign_uid', 'rfid_cards', parseInt(uid, 10), {
    card_uid: cuid, activated_user_id: uid,
  }, req.ip);

  return jsonResponse(res, { success: true, message: 'RFID card assigned and student account activated.' });
}

// ── READERS ──────────────────────────────────────────────────
// Mirrors: dashboard.php?action=readers
async function readers(req, res) {
  const result = await query('SELECT * FROM rfid_readers ORDER BY reader_code');
  return jsonResponse(res, { success: true, readers: result.rows });
}

// ── SCHEDULES ────────────────────────────────────────────────
// Mirrors: dashboard.php?action=schedules
async function schedules(req, res) {
  const result = await query(
    `SELECT s.*, sub.subject_name, sub.subject_code,
            sec.section_name, rr.reader_code,
            u.first_name||' '||u.last_name AS faculty_name
     FROM schedules s
     JOIN subjects sub ON sub.subject_id = s.subject_id
     JOIN sections sec ON sec.section_id = s.section_id
     JOIN rfid_readers rr ON rr.reader_id = s.reader_id
     JOIN users u ON u.user_id = s.faculty_id
     ORDER BY s.day_of_week, s.start_time`
  );
  return jsonResponse(res, { success: true, schedules: result.rows });
}

// ── SUBJECTS ─────────────────────────────────────────────────
// Mirrors: dashboard.php?action=subjects
async function subjects(req, res) {
  const result = await query('SELECT * FROM subjects ORDER BY subject_code');
  return jsonResponse(res, { success: true, subjects: result.rows });
}

// ── SECTIONS ─────────────────────────────────────────────────
// Mirrors: dashboard.php?action=sections
async function sections(req, res) {
  const result = await query('SELECT * FROM sections ORDER BY section_name');
  return jsonResponse(res, { success: true, sections: result.rows });
}

// ── ASSIGN CARD (legacy alias) ───────────────────────────────
// Mirrors: dashboard.php?action=assign_card (POST)
async function assignCard(req, res) {
  const uid  = req.body?.user_id;
  const cuid = req.body?.card_uid;

  if (!uid || !cuid) {
    return jsonResponse(res, { success: false, message: 'user_id and card_uid are required.' }, 400);
  }

  await auditedTransaction(req.session.user_id, client =>
    client.query('CALL assign_card($1, $2)', [uid, cuid])
  );

  await auditLog(req.session.user_id, 'assign_card', 'rfid_cards', 0, { user_id: uid, card_uid: cuid }, req.ip);
  return jsonResponse(res, { success: true, message: 'RFID card assigned.' });
}

// ── PENDING INSTRUCTORS ──────────────────────────────────────
// Mirrors: dashboard.php?action=pending_instructors
async function pendingInstructors(req, res) {
  const search = req.query.search || '';
  const like   = `%${search}%`;

  const result = await query(
    `SELECT u.user_id, u.student_id, u.first_name, u.last_name,
            u.email, u.gender, u.contact_no, u.status, u.created_at, u.is_active
     FROM users u
     WHERE u.role = 'faculty'
       AND u.status = 'pending'
       AND (u.first_name ILIKE $1 OR u.last_name ILIKE $2 OR u.student_id ILIKE $3)
     ORDER BY u.created_at DESC`,
    [like, like, like]
  );

  const countResult = await query(
    "SELECT COUNT(*) FROM users WHERE role='faculty' AND status='pending'"
  );

  return jsonResponse(res, {
    success:       true,
    instructors:   result.rows,
    pending_count: parseInt(countResult.rows[0].count, 10),
  });
}

// ── APPROVE INSTRUCTOR ───────────────────────────────────────
// Mirrors: dashboard.php?action=approve_instructor (POST)
async function approveInstructor(req, res) {
  const uid  = req.body?.user_id;
  const cuid = (req.body?.card_uid || '').trim();

  if (!uid || !cuid) {
    return jsonResponse(res, { success: false, message: 'user_id and card_uid are required.' }, 400);
  }

  // Duplicate RFID check
  const dupCheck = await query(
    `SELECT rc.card_id, u.student_id FROM rfid_cards rc
     JOIN users u ON u.user_id = rc.user_id
     WHERE rc.card_uid = $1 AND rc.is_active = TRUE AND rc.user_id != $2`,
    [cuid, uid]
  );
  if (dupCheck.rows.length) {
    return jsonResponse(res, {
      success: false,
      message: `UID '${cuid}' is already assigned to ${dupCheck.rows[0].student_id}.`,
    }, 409);
  }

  await query('UPDATE rfid_cards SET is_active = FALSE WHERE user_id = $1', [uid]);
  await query(
    `INSERT INTO rfid_cards (card_uid, user_id, is_active) VALUES ($1,$2,TRUE)
     ON CONFLICT (card_uid) DO UPDATE SET user_id = EXCLUDED.user_id, is_active = TRUE`,
    [cuid, uid]
  );
  await query(
    `UPDATE users SET status = 'active', is_active = TRUE, updated_at = NOW()
     WHERE user_id = $1 AND status = 'pending'`,
    [uid]
  );

  // Sync rfid_uid into instructors table
  const instRow = await query('SELECT instructor_id FROM instructors WHERE user_id = $1 LIMIT 1', [uid]);

  if (instRow.rows.length) {
    await query(
      'UPDATE instructors SET rfid_uid = $1, rfid_assigned_at = NOW(), updated_at = NOW() WHERE user_id = $2',
      [cuid, uid]
    );
  } else {
    // Fallback: create instructors row for faculty registered before auto-create fix
    const userRow = await query(
      'SELECT first_name, last_name, email, contact_no FROM users WHERE user_id = $1 LIMIT 1',
      [uid]
    );
    if (userRow.rows.length) {
      const u = userRow.rows[0];
      const lastCodeResult = await query(
        'SELECT instructor_code FROM instructors ORDER BY instructor_id DESC LIMIT 1'
      );
      const lastCode = lastCodeResult.rows[0]?.instructor_code || null;
      const nextNum  = lastCode ? (parseInt(lastCode.slice(-4), 10) + 1) : 1;
      const code     = `FAC-${new Date().getFullYear()}-${String(nextNum).padStart(4, '0')}`;

      await query(
        `INSERT INTO instructors (user_id, instructor_code, full_name, department,
                                  email, contact_no, rfid_uid, rfid_assigned_at, is_active)
         VALUES ($1,$2,$3,'College of Teacher Education',$4,$5,$6,NOW(),TRUE)`,
        [uid, code, `${u.first_name} ${u.last_name}`.trim(), u.email, u.contact_no, cuid]
      );
    }
  }

  await auditLog(req.session.user_id, 'approve_instructor', 'rfid_cards', parseInt(uid, 10), {
    card_uid: cuid, activated_user_id: uid,
  }, req.ip);

  return jsonResponse(res, { success: true, message: 'RFID card assigned and instructor account activated.' });
}

// ── AUDIT LOGS ───────────────────────────────────────────────
// Mirrors: dashboard.php?action=audit
async function audit(req, res) {
  const limit  = parseInt(req.query.limit  || '50', 10);
  const offset = parseInt(req.query.offset || '0',  10);

  const result = await query(
    `SELECT * FROM audit_activity ORDER BY created_at DESC LIMIT $1 OFFSET $2`,
    [limit, offset]
  );

  return jsonResponse(res, { success: true, logs: result.rows });
}

async function sessionReport(req, res) {
  const result = await query(
    `SELECT s.*, session_attendance_count(s.session_id) AS checked_in
     FROM session_summary s ORDER BY session_date DESC, session_id DESC LIMIT 100`
  );
  return jsonResponse(res, { success: true, sessions: result.rows });
}

async function sectionRoster(req, res) {
  const result = await query(
    'SELECT * FROM active_student_roster WHERE section_id = $1 ORDER BY last_name, first_name',
    [req.params.sectionId]
  );
  return jsonResponse(res, { success: true, students: result.rows });
}

async function createSubject(req, res) {
  const { subject_code: code, subject_name: name } = req.body || {};
  if (typeof code !== 'string' || typeof name !== 'string' || !code.trim() || !name.trim()) {
    return jsonResponse(res, { success: false, message: 'Subject code and name are required.' }, 400);
  }
  const { rows: [subject] } = await query(
    'INSERT INTO subjects (subject_code, subject_name) VALUES ($1, $2) RETURNING *',
    [code.trim(), name.trim()]
  );
  return jsonResponse(res, { success: true, subject }, 201);
}

async function createSection(req, res) {
  const name = req.body?.section_name;
  if (typeof name !== 'string' || !name.trim()) {
    return jsonResponse(res, { success: false, message: 'Section name is required.' }, 400);
  }
  const { rows: [section] } = await query(
    'INSERT INTO sections (section_name) VALUES ($1) RETURNING *', [name.trim()]
  );
  return jsonResponse(res, { success: true, section }, 201);
}

async function enrollStudent(req, res) {
  const studentId = req.body?.student_id;
  if (typeof studentId !== 'string' || !studentId.trim()) {
    return jsonResponse(res, { success: false, message: 'Enter a student ID.' }, 400);
  }
  const result = await query(
    `INSERT INTO enrollments (user_id, section_id)
     SELECT u.user_id, s.section_id FROM users u CROSS JOIN sections s
     WHERE u.student_id = $1 AND u.role = 'student' AND u.is_active
       AND u.status = 'active' AND s.section_id = $2
     ON CONFLICT (section_id, user_id) DO UPDATE SET user_id = EXCLUDED.user_id
     RETURNING enrollment_id`,
    [studentId.trim(), req.params.sectionId]
  );
  if (!result.rowCount) {
    return jsonResponse(res, { success: false, message: 'Active student or section not found.' }, 404);
  }
  return jsonResponse(res, { success: true, message: 'Student enrolled.' });
}

module.exports = {
  stats, logs, students, pendingStudents, assignUid,
  readers, schedules, subjects, sections,
  assignCard, pendingInstructors, approveInstructor, audit,
  sessionReport, sectionRoster, createSubject, createSection, enrollStudent,
};
