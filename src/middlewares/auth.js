// ============================================================
// src/middlewares/auth.js
// Mirrors: session guard checks in dashboard.php,
//          schedule_admin.php, faculty_api.php, student_dashboard.php
// ============================================================
'use strict';

const { jsonResponse } = require('../utils/response');

/** Require a valid session (any authenticated user). */
function requireAuth(req, res, next) {
  if (!req.session || !req.session.user_id) {
    return jsonResponse(res, { success: false, message: 'Login required.' }, 401);
  }
  next();
}

/** Require admin role. Mirrors: $_SESSION['role'] !== 'admin' guard. */
function requireAdmin(req, res, next) {
  if (!req.session || req.session.role !== 'admin') {
    return jsonResponse(res, { success: false, message: 'Admin access required.' }, 403);
  }
  next();
}

/** Require faculty role. Mirrors: $_SESSION['role'] !== 'faculty' guard. */
function requireFaculty(req, res, next) {
  if (!req.session || req.session.role !== 'faculty') {
    return jsonResponse(res, { success: false, message: 'Faculty access required.' }, 403);
  }
  next();
}

module.exports = { requireAuth, requireAdmin, requireFaculty };
