// ============================================================
// src/controllers/authController.js
// Mirrors: login.php (login + register) and logout.php
// ============================================================
'use strict';

const bcrypt      = require('bcrypt');
const { query, auditLog } = require('../config/db');
const { jsonResponse }    = require('../utils/response');

// ── LOGIN ────────────────────────────────────────────────────
// Mirrors: login.php?action=login
async function login(req, res) {
  const { student_id, password } = req.body || {};

  if (!student_id || !password) {
    return jsonResponse(res, { success: false, message: 'Student ID and password are required.' }, 400);
  }

  const result = await query('SELECT * FROM users WHERE student_id = $1 LIMIT 1', [student_id.trim()]);
  const user   = result.rows[0];

  if (!user || !(await bcrypt.compare(password, user.password_hash))) {
    return jsonResponse(res, { success: false, message: 'Invalid Student ID or password.' }, 401);
  }

  // Pending / Inactive guard — mirrors PHP status checks
  const userStatus = user.status ?? (user.is_active ? 'active' : 'inactive');
  if (userStatus === 'pending') {
    return jsonResponse(res, {
      success: false,
      message: 'Your account is pending approval. An admin must assign your RFID card before you can log in.',
      status:  'pending',
    }, 403);
  }
  if (userStatus === 'inactive' || !user.is_active) {
    return jsonResponse(res, { success: false, message: 'Your account has been deactivated. Contact an administrator.' }, 403);
  }

  // Regenerate session to prevent session fixation — mirrors session_regenerate_id(true)
  req.session.regenerate((err) => {
    if (err) {
      return jsonResponse(res, { success: false, message: 'Session error.' }, 500);
    }

    req.session.user_id    = user.user_id;
    req.session.student_id = user.student_id;
    req.session.role       = user.role;
    req.session.name       = `${user.first_name} ${user.last_name}`;

    auditLog(user.user_id, 'login', '', 0, {}, req.ip);

    return jsonResponse(res, {
      success: true,
      message: 'Login successful.',
      user: {
        user_id:    user.user_id,
        student_id: user.student_id,
        name:       req.session.name,
        role:       user.role,
      },
    });
  });
}

// ── REGISTER ─────────────────────────────────────────────────
// Mirrors: login.php?action=register
async function register(req, res) {
  const body = req.body || {};
  const required = ['student_id', 'first_name', 'last_name', 'password'];

  for (const f of required) {
    if (!body[f]) {
      return jsonResponse(res, { success: false, message: `Field '${f}' is required.` }, 400);
    }
  }

  const studentId = body.student_id.trim();
  const password  = body.password;

  // Validate student ID format: letters, numbers, dashes, 3–20 chars
  if (!/^[A-Za-z0-9\-]{3,20}$/.test(studentId)) {
    return jsonResponse(res, {
      success: false,
      message: 'Student ID may only contain letters, numbers, and dashes (3–20 characters).',
    }, 400);
  }

  if (password.length < 8) {
    return jsonResponse(res, { success: false, message: 'Password must be at least 8 characters.' }, 400);
  }

  // Check student ID uniqueness
  const idCheck = await query('SELECT 1 FROM users WHERE student_id = $1', [studentId]);
  if (idCheck.rows.length) {
    return jsonResponse(res, { success: false, message: 'Student ID already registered.' }, 409);
  }

  // Check email uniqueness (only when provided)
  const email = body.email?.trim() || null;
  if (email) {
    const emailCheck = await query('SELECT 1 FROM users WHERE email = $1', [email]);
    if (emailCheck.rows.length) {
      return jsonResponse(res, { success: false, message: 'Email address is already registered.' }, 409);
    }
  }

  // Map 'instructor' UI value → 'faculty' DB value, mirrors PHP logic
  let role = body.role || 'student';
  if (role === 'instructor') role = 'faculty';
  if (!['student', 'faculty'].includes(role)) role = 'student';

  const hash = await bcrypt.hash(password, 12);

  const insertResult = await query(
    `INSERT INTO users (student_id, first_name, last_name, email, password_hash,
                        gender, date_of_birth, address, guardian_name, contact_no,
                        role, is_active, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,FALSE,'pending') RETURNING user_id`,
    [
      studentId,
      body.first_name.trim(),
      body.last_name.trim(),
      email,
      hash,
      body.gender         || null,
      body.date_of_birth  || null,
      body.address        || null,
      body.guardian_name  || null,
      body.contact_no     || null,
      role,
    ]
  );

  const newUserId = insertResult.rows[0].user_id;
  await auditLog(newUserId, 'register', 'users', newUserId, {}, req.ip);

  // ── FIX mirror: Auto-create instructors row for faculty registrations ──
  // Mirrors the auto-create block in login.php
  if (role === 'faculty') {
    try {
      const lastCodeResult = await query(
        'SELECT instructor_code FROM instructors ORDER BY instructor_id DESC LIMIT 1'
      );
      const lastCode = lastCodeResult.rows[0]?.instructor_code || null;
      const nextNum  = lastCode ? (parseInt(lastCode.slice(-4), 10) + 1) : 1;
      const year     = new Date().getFullYear();
      const code     = `FAC-${year}-${String(nextNum).padStart(4, '0')}`;
      const fullName = `${body.first_name.trim()} ${body.last_name.trim()}`;

      await query(
        `INSERT INTO instructors (user_id, instructor_code, full_name, department,
                                  specialization, email, contact_no,
                                  rfid_uid, rfid_assigned_at, is_active)
         VALUES ($1,$2,$3,$4,$5,$6,$7,NULL,NULL,TRUE)`,
        [
          newUserId,
          code,
          fullName,
          body.department     || 'College of Teacher Education',
          body.specialization || null,
          email,
          body.contact_no     || null,
        ]
      );

      await auditLog(newUserId, 'auto_create_instructor', 'instructors', newUserId, {
        instructor_code: code,
        full_name: fullName,
      }, req.ip);
    } catch (err) {
      // Log but do not fail — users row was already committed
      await auditLog(newUserId, 'auto_create_instructor_failed', 'instructors', newUserId, {
        error: err.message,
      }, req.ip);
    }
  }

  return jsonResponse(res, {
    success: true,
    message: 'Registration successful! Your account is pending admin approval. You will be able to log in once your RFID card has been assigned.',
    user_id: newUserId,
  });
}

// ── SESSION CHECK ────────────────────────────────────────────
async function me(req, res) {
  if (!req.session || !req.session.user_id) {
    return jsonResponse(res, { success: true, authenticated: false, user: null });
  }
  return jsonResponse(res, {
    success: true,
    authenticated: true,
    user: {
      user_id:    req.session.user_id,
      student_id: req.session.student_id,
      name:       req.session.name,
      role:       req.session.role,
    },
  });
}

// ── LOGOUT ───────────────────────────────────────────────────
// Mirrors: logout.php
async function logout(req, res) {
  await auditLog(req.session?.user_id || null, 'logout', '', 0, {}, req.ip);
  req.session.destroy(() => {
    jsonResponse(res, { success: true, message: 'Logged out successfully.' });
  });
}

module.exports = { login, register, logout, me };
