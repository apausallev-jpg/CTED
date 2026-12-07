// ============================================================
// src/routes/index.js — All route definitions
//
// PHP used a single flat file per endpoint with ?action= dispatch.
// Here each action becomes a named Express route, grouped by domain.
// Endpoint PATHS are preserved exactly.
// ============================================================
'use strict';

const express  = require('express');
const router   = express.Router();

const { requireAuth, requireAdmin, requireFaculty } = require('../middlewares/auth');

const authCtrl          = require('../controllers/authController');
const dashCtrl          = require('../controllers/dashboardController');
const rfidCtrl          = require('../controllers/rfidController');
const studentCtrl       = require('../controllers/studentController');
const sessionPollCtrl   = require('../controllers/sessionPollController');
const facultyCtrl       = require('../controllers/facultyController');
const scheduleAdminCtrl = require('../controllers/scheduleAdminController');
const kioskCtrl         = require('../controllers/kioskController');

// ── Async wrapper — converts thrown errors to 500 JSON ──────
// Mirrors PHP's set_exception_handler in db_connection.php
const wrap = fn => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(err => {
    const errors = {
      '22023': [400, 'Invalid request parameters.'],
      '22P02': [400, 'Invalid request parameters.'],
      '23503': [400, 'A referenced record does not exist.'],
      '23505': [409, 'The record conflicts with an existing assignment.'],
      '23514': [400, 'The record violates a data constraint.'],
      P0002: [404, err.message],
    };
    const [status, message] = errors[err.code] || [500, 'An unexpected server error occurred.'];
    if (status === 500) console.error(err);
    res.status(status).json({ success: false, message });
  });

router.post('/api/auth/login', wrap(authCtrl.login));
router.post('/api/attendance/taps', wrap(rfidCtrl.rfidTap));
router.get('/api/kiosk', wrap(kioskCtrl.feed));
router.get('/api/me/attendance-summary', requireAuth, wrap(studentCtrl.stats));
router.get('/api/reports/attendance', requireAdmin, wrap(dashCtrl.logs));
router.get('/api/audit-logs', requireAdmin, wrap(dashCtrl.audit));
router.get('/api/schedules', requireAdmin, wrap(scheduleAdminCtrl.listSchedules));
router.post('/api/schedules', requireAdmin, wrap(scheduleAdminCtrl.createSchedule));
router.put('/api/schedules/:scheduleId', requireAdmin, wrap(scheduleAdminCtrl.updateSchedule));
router.delete('/api/schedules/:scheduleId', requireAdmin, wrap(scheduleAdminCtrl.deleteSchedule));
router.post('/api/cards/assignments', requireAdmin, wrap(dashCtrl.assignUid));
router.post('/api/sessions/close', requireAdmin, wrap(scheduleAdminCtrl.closeSession));
router.post('/api/sessions/removals', requireAdmin, wrap(scheduleAdminCtrl.bootUser));
router.get('/api/reports/sessions', requireAdmin, wrap(dashCtrl.sessionReport));
router.get('/api/sections/:sectionId/roster', requireAdmin, wrap(dashCtrl.sectionRoster));
router.post('/api/subjects', requireAdmin, wrap(dashCtrl.createSubject));
router.post('/api/sections', requireAdmin, wrap(dashCtrl.createSection));
router.post('/api/sections/:sectionId/enrollments', requireAdmin, wrap(dashCtrl.enrollStudent));

// ============================================================
// AUTH  — mirrors login.php + logout.php
// ============================================================
router.post('/backend/login.php',  wrap(authCtrl.login));
router.post('/backend/logout.php', wrap(authCtrl.logout));
router.get('/backend/me.php',      wrap(authCtrl.me));
// Register is on the same login endpoint in PHP (?action=register)
// Exposed here as a distinct POST for clean REST
router.post('/backend/register.php', wrap(authCtrl.register));

// ============================================================
// PUBLIC REAL-TIME KIOSK  (System 1 — No login required)
// ============================================================
router.get('/backend/kiosk_feed.php',   wrap(kioskCtrl.feed));
router.get('/backend/kiosk_stream.php', kioskCtrl.stream);

// ============================================================
// ADMIN DASHBOARD  — mirrors dashboard.php?action=
// ============================================================
const adminRouter = express.Router();
adminRouter.use(requireAdmin);

adminRouter.get('/stats',               wrap(dashCtrl.stats));
adminRouter.get('/logs',                wrap(dashCtrl.logs));
adminRouter.get('/students',            wrap(dashCtrl.students));
adminRouter.get('/pending_students',    wrap(dashCtrl.pendingStudents));
adminRouter.get('/readers',             wrap(dashCtrl.readers));
adminRouter.get('/schedules',           wrap(dashCtrl.schedules));
adminRouter.get('/subjects',            wrap(dashCtrl.subjects));
adminRouter.get('/sections',            wrap(dashCtrl.sections));
adminRouter.get('/pending_instructors', wrap(dashCtrl.pendingInstructors));
adminRouter.get('/audit',               wrap(dashCtrl.audit));
adminRouter.post('/assign_uid',         wrap(dashCtrl.assignUid));
adminRouter.post('/assign_card',        wrap(dashCtrl.assignCard));       // legacy alias
adminRouter.post('/approve_instructor', wrap(dashCtrl.approveInstructor));

router.use('/backend/dashboard.php', adminRouter);

// ============================================================
// SCHEDULE ADMIN  — mirrors schedule_admin.php?action=
// ============================================================
const schedRouter = express.Router();
schedRouter.use(requireAdmin);

schedRouter.get('/list_schedules',          wrap(scheduleAdminCtrl.listSchedules));
schedRouter.get('/schedule_detail',         wrap(scheduleAdminCtrl.scheduleDetail));
schedRouter.get('/live_sessions',           wrap(scheduleAdminCtrl.liveSessions));
schedRouter.get('/session_students',        wrap(scheduleAdminCtrl.sessionStudents));
schedRouter.get('/conflict_check',          wrap(scheduleAdminCtrl.conflictCheck));
schedRouter.get('/all_instructors',         wrap(scheduleAdminCtrl.allInstructors));
schedRouter.get('/all_sections',            wrap(scheduleAdminCtrl.allSections));
schedRouter.get('/all_subjects',            wrap(scheduleAdminCtrl.allSubjects));
schedRouter.get('/all_readers',             wrap(scheduleAdminCtrl.allReaders));
schedRouter.get('/list_instructors',        wrap(scheduleAdminCtrl.listInstructors));
schedRouter.get('/instructor_detail',       wrap(scheduleAdminCtrl.instructorDetail));
schedRouter.post('/create_schedule',        wrap(scheduleAdminCtrl.createSchedule));
schedRouter.post('/update_schedule',        wrap(scheduleAdminCtrl.updateSchedule));
schedRouter.post('/delete_schedule',        wrap(scheduleAdminCtrl.deleteSchedule));
schedRouter.post('/boot_user',              wrap(scheduleAdminCtrl.bootUser));
schedRouter.post('/close_session',          wrap(scheduleAdminCtrl.closeSession));
schedRouter.post('/create_instructor',      wrap(scheduleAdminCtrl.createInstructor));
schedRouter.post('/update_instructor',      wrap(scheduleAdminCtrl.updateInstructor));
schedRouter.post('/assign_instructor_rfid', wrap(scheduleAdminCtrl.assignInstructorRfid));
schedRouter.post('/deactivate_instructor',  wrap(scheduleAdminCtrl.deactivateInstructor));

router.use('/backend/schedule_admin.php', schedRouter);

// ============================================================
// RFID TAP  — mirrors rfid_tap.php
// ============================================================
router.post('/backend/rfid_tap.php', wrap(rfidCtrl.rfidTap));

// ============================================================
// STUDENT DASHBOARD  — mirrors student_dashboard.php?action=
// ============================================================
const studentRouter = express.Router();
studentRouter.use(requireAuth);

studentRouter.get('/profile',       wrap(studentCtrl.profile));
studentRouter.get('/stats',         wrap(studentCtrl.stats));
studentRouter.get('/attendance',    wrap(studentCtrl.attendance));
studentRouter.get('/notifications', wrap(studentCtrl.notifications));

router.use('/backend/student_dashboard.php', studentRouter);

// ============================================================
// SESSION POLL  — mirrors session_poll.php
// ============================================================
router.get('/backend/session_poll.php', requireAuth, wrap(sessionPollCtrl.poll));

// ============================================================
// FACULTY API  — mirrors faculty_api.php?action=
// ============================================================
const facultyRouter = express.Router();
facultyRouter.use(requireFaculty);

facultyRouter.get('/classes',      wrap(facultyCtrl.classes));
facultyRouter.get('/attendance',   wrap(facultyCtrl.attendance));
facultyRouter.post('/manual_mark', wrap(facultyCtrl.manualMark));

router.use('/backend/faculty_api.php', facultyRouter);

module.exports = router;
