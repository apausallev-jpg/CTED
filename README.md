# CTED RFID Attendance System — Node.js Migration
## College of Teacher Education

PHP → Node.js/Express migration. Zero logic drift from the original PHP source.

---

## 📁 Project Structure

```
cted_rfid_node/
├── src/
│   ├── server.js                     ← Express app + session + CORS
│   ├── config/
│   │   └── db.js                     ← pg Pool + auditLog() helper
│   ├── middlewares/
│   │   └── auth.js                   ← requireAuth / requireAdmin / requireFaculty
│   ├── controllers/
│   │   ├── authController.js         ← login, register, logout
│   │   ├── dashboardController.js    ← Admin dashboard (all ?action= handlers)
│   │   ├── rfidController.js         ← Core RFID tap handler
│   │   ├── studentController.js      ← Student dashboard
│   │   ├── sessionPollController.js  ← Real-time boot/session polling
│   │   ├── facultyController.js      ← Faculty class + attendance + manual mark
│   │   └── scheduleAdminController.js ← Schedule CRUD + instructor management
│   ├── routes/
│   │   └── index.js                  ← All Express routes (mirrors PHP ?action= dispatch)
│   └── utils/
│       └── response.js               ← jsonResponse() helper
├── .env.example
├── package.json
└── README.md
```

---

## ⚙️ Setup

### 1. Install dependencies
```bash
npm install
```

### 2. Configure environment
```bash
cp .env.example .env
# Edit .env with your PostgreSQL credentials and a strong SESSION_SECRET
```

### 3. Initialize a fresh local database

In pgAdmin 4, connect to your PostgreSQL server and create `cted_attendance_db`.
Open **Query Tool** for that database, then open and execute the entire
`FinalSetup.sql` file. It combines `Schema.sql`, `AdvancedCriteria.sql`, and
`SetupLocal.sql` in one transaction. Use `FinalSetup.sql` for a fresh database.

`Schema.sql` was reconstructed from the Node.js app queries. From this folder, with PostgreSQL on your PATH, run:

```bash
createdb -h localhost -U postgres cted_attendance_db
psql -X -v ON_ERROR_STOP=1 -h localhost -U postgres -d cted_attendance_db -f Schema.sql
psql -X -v ON_ERROR_STOP=1 -h localhost -U postgres -d cted_attendance_db -f AdvancedCriteria.sql
psql -X -v ON_ERROR_STOP=1 -h localhost -U postgres -d cted_attendance_db -f SetupLocal.sql
```

Set `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, and `DB_PASS` in `.env` to match
your PostgreSQL server. Use `DB_SSL=false` for the workspace's local instance.
Set `CTED_ADMIN_PASSWORD` to a password you choose, run `node src/seedAdmin.js`,
then remove the seed password from `.env`. The default admin login ID is `ADMIN-001`.

For the workspace's existing local instance, use host `127.0.0.1`, port
`55432`, database `cted_attendance_db`, and user `cted_local`. Run
`./Start-Local.ps1` in PowerShell to start the local instance and the app.
If the base schema exists and the advanced objects are missing, apply
`AdvancedCriteria.sql`. Run `VerifySchema.sql` and `VerifyAdvancedCriteria.sql`
in Query Tool to check the installed schema. With psql, use
`psql -X -v ON_ERROR_STOP=1` and the target database settings. Verification
rows are rolled back.

### Use a Supabase database

Run `FinalSetup.sql` in **SQL Editor → New query** in a Supabase project that
does not already contain the `attendance` schema. This creates a fresh
installation. The Node.js backend connects through PostgreSQL, so leave
`attendance` out of the Data API's exposed schemas.

From **Connect → Session pooler**, copy the host and username. In a separate
PowerShell terminal opened in `cted_rfid_node`, use the following settings.
Download the project's database CA certificate from Supabase's database
settings and set its path below.

```powershell
$env:DB_HOST = 'PASTE_SESSION_POOLER_HOST'
$env:DB_PORT = '5432'
$env:DB_NAME = 'postgres'
$env:DB_USER = 'PASTE_SESSION_POOLER_USER'
$env:DB_SSL = 'true'
$env:DB_SSL_CA_FILE = 'C:/path/to/downloaded-database-ca.crt'
$env:DB_PASS = [System.Net.NetworkCredential]::new('', (Read-Host 'Supabase database password' -AsSecureString)).Password
$env:PORT = '8001'
```

Run `node -e "const {pool}=require('./src/config/db');pool.query('SELECT current_database(), count(*) FROM attendance.rfid_readers').then(r=>console.log(r.rows)).catch(e=>{console.error(e.message);process.exitCode=1}).finally(()=>pool.end())"`
to verify the connection. In the same terminal, set `CTED_ADMIN_PASSWORD` and
run `node src/seedAdmin.js` to create the cloud database's admin. Then run
`npm.cmd start` and open `http://localhost:8001/portal`. These settings apply
to this terminal session. Use `Start-Local.ps1` from a separate terminal for
the local instance.

### Advanced database requirements

| Object | Parameters and result | Purpose and API usage |
| --- | --- | --- |
| `attendance_status` | Start time, tap time, grace minutes → text | Classifies RFID taps |
| `student_attendance_rate` | User ID → numeric | Calculates the student dashboard percentage, excluding excused marks |
| `session_attendance_count` | Session ID → bigint | Counts present and late check-ins in the session report |
| `lookup_active_card` | Card UID → table | Resolves an active card and account for RFID taps |
| `is_student_enrolled` | User ID, section ID → boolean | Validates faculty manual attendance |
| `assign_card` | User ID, UID | Replaces a user's active card and rejects cards assigned to someone else |
| `activate_student_card` | Student ID, UID | Assigns the card and activates a pending student in one transaction |
| `close_session` | Session ID | Closes a session and preserves its original closing time on retry |
| `remove_session_student` | Session ID, user ID, reason | Removes attendance, records the removal, and creates a notification |
| `deactivate_schedule` | Schedule ID | Soft-deletes the schedule and closes its open sessions |

The five AFTER row triggers are `audit_attendance_changes`,
`audit_schedule_changes`, `audit_session_changes`, `audit_card_changes`, and
`audit_reader_changes`. Each trigger fires on INSERT, UPDATE, or DELETE and calls
the shared `audit_row_change` trigger function. It records the timestamp, row ID,
before and after values, and the actor when the API sets one in the transaction.

The five views are `attendance_report` for daily logs, `session_summary` for
counts by session, `active_readers` for reader lookup, `active_student_roster`
for section membership, and `audit_activity` for audit records with actor names.

The API runs multi-step procedures inside an explicit transaction. For example,
if a UID belongs to another user, the assignment returns HTTP 409 and rolls back
card changes, account activation, and the trigger's audit rows. A missing record
returns HTTP 404. Unexpected errors return a generic HTTP 500 response.

### REST API for the final demonstration

Sign in using an active admin account before calling admin endpoints. The
browser and Postman use the session cookie returned by login.

| Method and route | PostgreSQL operation |
| --- | --- |
| POST `/api/auth/login` | User lookup and sign-in audit |
| GET `/api/kiosk` | Reader, schedule, and attendance queries |
| POST `/api/attendance/taps` | Active card function, reader view, attendance status function, insert and trigger |
| GET `/api/me/attendance-summary` | Attendance-rate function for the signed-in user |
| GET `/api/schedules` | Schedule list |
| POST `/api/schedules` | Validated schedule insert and audit trigger |
| PUT `/api/schedules/:scheduleId` | Validated schedule update and audit trigger |
| DELETE `/api/schedules/:scheduleId` | Soft-delete procedure and session/schedule audit triggers |
| POST `/api/cards/assignments` | Card assignment and activation procedures with rollback |
| POST `/api/sessions/close` | Session close procedure |
| POST `/api/sessions/removals` | Attendance removal, notification, and audit |
| GET `/api/reports/attendance?date=2026-12-07` | Daily attendance view |
| GET `/api/reports/sessions` | Session summary view and checked-in count function |
| GET `/api/audit-logs` | Audit activity view |
| GET `/api/sections/:sectionId/roster` | Active student roster view |

Representative requests

- POST `/api/cards/assignments` with `{"user_id":2,"card_uid":"0001234567"}`.
  An existing student returns HTTP 200 with `success: true` on assignment.
  A UID assigned to another user returns HTTP 409.
- POST `/api/attendance/taps` with
  `{"reader_code":"CTE-LAPTOP","card_uid":"0001234567"}`. A valid tap in an active
  class returns HTTP 200 with the computed attendance status. An unknown card or
  a missing active class returns HTTP 404.
- DELETE `/api/schedules/1` has no body. An existing schedule returns HTTP 200
  with `{"success":true,"message":"Schedule deactivated."}`. A missing schedule
  returns HTTP 404.

Import `CTED.postman_collection.json` into Postman and set its local variables
to your demonstration accounts and records. Capture successful and unsuccessful
responses in Postman for the submission.

### 4. Start the server
```bash
# Development (auto-restarts)
npm run dev

# Production
npm start
```

Server starts at **http://localhost:8000**

---

## 🗺️ PHP → Node.js Endpoint Map

| PHP file | Method | PHP `?action=` | Node.js route |
|---|---|---|---|
| `login.php` | POST | `login` | `POST /backend/login.php` |
| `login.php` | POST | `register` | `POST /backend/register.php` |
| `logout.php` | POST/GET | — | `POST /backend/logout.php` |
| `dashboard.php` | GET | `stats` | `GET /backend/dashboard.php/stats` |
| `dashboard.php` | GET | `logs` | `GET /backend/dashboard.php/logs` |
| `dashboard.php` | GET | `students` | `GET /backend/dashboard.php/students` |
| `dashboard.php` | GET | `pending_students` | `GET /backend/dashboard.php/pending_students` |
| `dashboard.php` | GET | `readers` | `GET /backend/dashboard.php/readers` |
| `dashboard.php` | GET | `schedules` | `GET /backend/dashboard.php/schedules` |
| `dashboard.php` | GET | `subjects` | `GET /backend/dashboard.php/subjects` |
| `dashboard.php` | GET | `sections` | `GET /backend/dashboard.php/sections` |
| `dashboard.php` | GET | `pending_instructors` | `GET /backend/dashboard.php/pending_instructors` |
| `dashboard.php` | GET | `audit` | `GET /backend/dashboard.php/audit` |
| `dashboard.php` | POST | `assign_uid` | `POST /backend/dashboard.php/assign_uid` |
| `dashboard.php` | POST | `assign_card` | `POST /backend/dashboard.php/assign_card` |
| `dashboard.php` | POST | `approve_instructor` | `POST /backend/dashboard.php/approve_instructor` |
| `rfid_tap.php` | POST | — | `POST /backend/rfid_tap.php` |
| `student_dashboard.php` | GET | `profile` | `GET /backend/student_dashboard.php/profile` |
| `student_dashboard.php` | GET | `stats` | `GET /backend/student_dashboard.php/stats` |
| `student_dashboard.php` | GET | `attendance` | `GET /backend/student_dashboard.php/attendance` |
| `student_dashboard.php` | GET | `notifications` | `GET /backend/student_dashboard.php/notifications` |
| `session_poll.php` | GET | — | `GET /backend/session_poll.php` |
| `faculty_api.php` | GET | `classes` | `GET /backend/faculty_api.php/classes` |
| `faculty_api.php` | GET | `attendance` | `GET /backend/faculty_api.php/attendance` |
| `faculty_api.php` | POST | `manual_mark` | `POST /backend/faculty_api.php/manual_mark` |
| `schedule_admin.php` | GET | `list_schedules` | `GET /backend/schedule_admin.php/list_schedules` |
| `schedule_admin.php` | GET | `schedule_detail` | `GET /backend/schedule_admin.php/schedule_detail` |
| `schedule_admin.php` | GET | `live_sessions` | `GET /backend/schedule_admin.php/live_sessions` |
| `schedule_admin.php` | GET | `session_students` | `GET /backend/schedule_admin.php/session_students` |
| `schedule_admin.php` | GET | `conflict_check` | `GET /backend/schedule_admin.php/conflict_check` |
| `schedule_admin.php` | GET | `all_instructors` | `GET /backend/schedule_admin.php/all_instructors` |
| `schedule_admin.php` | GET | `all_sections` | `GET /backend/schedule_admin.php/all_sections` |
| `schedule_admin.php` | GET | `all_subjects` | `GET /backend/schedule_admin.php/all_subjects` |
| `schedule_admin.php` | GET | `all_readers` | `GET /backend/schedule_admin.php/all_readers` |
| `schedule_admin.php` | GET | `list_instructors` | `GET /backend/schedule_admin.php/list_instructors` |
| `schedule_admin.php` | GET | `instructor_detail` | `GET /backend/schedule_admin.php/instructor_detail` |
| `schedule_admin.php` | POST | `create_schedule` | `POST /backend/schedule_admin.php/create_schedule` |
| `schedule_admin.php` | POST | `update_schedule` | `POST /backend/schedule_admin.php/update_schedule` |
| `schedule_admin.php` | POST | `delete_schedule` | `POST /backend/schedule_admin.php/delete_schedule` |
| `schedule_admin.php` | POST | `boot_user` | `POST /backend/schedule_admin.php/boot_user` |
| `schedule_admin.php` | POST | `close_session` | `POST /backend/schedule_admin.php/close_session` |
| `schedule_admin.php` | POST | `create_instructor` | `POST /backend/schedule_admin.php/create_instructor` |
| `schedule_admin.php` | POST | `update_instructor` | `POST /backend/schedule_admin.php/update_instructor` |
| `schedule_admin.php` | POST | `assign_instructor_rfid` | `POST /backend/schedule_admin.php/assign_instructor_rfid` |
| `schedule_admin.php` | POST | `deactivate_instructor` | `POST /backend/schedule_admin.php/deactivate_instructor` |

---

## 🔄 PHP → JS Technical Mapping

| PHP pattern | Node.js equivalent |
|---|---|
| `$_SESSION['user_id']` | `req.session.user_id` |
| `$_GET['action']` | Sub-route path segment (`/action_name`) |
| `$_GET['param']` | `req.query.param` |
| `json_decode(file_get_contents('php://input'))` | `req.body` (via `express.json()`) |
| `PDO::prepare()->execute()` | `query(sql, params)` via `pg.Pool` |
| `$stmt->fetchAll()` | `result.rows` |
| `$stmt->fetch()` | `result.rows[0]` |
| `$stmt->fetchColumn()` | `result.rows[0].count` |
| `jsonResponse(['success'=>true], 200)` | `jsonResponse(res, { success: true }, 200)` |
| `auditLog(...)` | `await auditLog(...)` |
| `password_hash($pw, BCRYPT, ['cost'=>12])` | `bcrypt.hash(pw, 12)` |
| `password_verify($pw, $hash)` | `bcrypt.compare(pw, hash)` |
| `session_regenerate_id(true)` | `req.session.regenerate(cb)` |
| `date('Y-m-d')` | `new Date().toISOString().split('T')[0]` |
| `new DateTime('now', new DateTimeZone('Asia/Manila'))` | `new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Manila' }))` |
| `pgBool($value)` | Native JS boolean passed directly to `pg` driver |
| `foreach` loop | `.forEach()` / `for...of` |
| `array_map` | `.map()` |
| PHP `??` null coalescing | JS `??` null coalescing |

---

## 🔒 Security — All PHP fixes preserved

- Passwords hashed with bcrypt cost 12
- Session regenerated on login (session fixation prevention)
- RBAC: `requireAdmin`, `requireFaculty`, `requireAuth` middleware
- SQL injection prevented via `pg` parameterised queries (`$1, $2, …`)
- All actions logged in `audit_logs`
- DB credentials from environment variables only
- CORS headers on all responses
- OPTIONS preflight handled before any auth check

---

## 🐛 PHP Bug Fixes — All preserved in Node.js

| Original Bug | Fix carried over |
|---|---|
| Unread notification count queried AFTER marking read → always 0 | Count before UPDATE in `studentController.js` |
| Missing `SET search_path TO attendance, public` | Set in `db.js` pool `connect` event |
| `session_regenerate_id(true)` missing | `req.session.regenerate()` in `authController.js` |
| Faculty register not creating `instructors` row | Auto-create block in `authController.js` |
| OPTIONS preflight before session_start | OPTIONS handled in global CORS middleware before any route |
| `approve_instructor` not syncing `rfid_uid` to `instructors` table | Preserved in `dashboardController.js` |

## System diagrams

### System architecture

```mermaid
flowchart LR
    Browser[Browser kiosk and portal] <-->|HTTP and live stream| API[Express REST API]
    API <-->|Parameterized SELECT and CALL| DB[(PostgreSQL attendance schema)]
    DB --- Objects[PL/pgSQL functions, procedures, triggers, and views]
```

The kiosk and portal use the same Express service. The backend validates requests and role permissions before calling PostgreSQL. Attendance changes are sent to subscribed browsers after the database returns.

### Hierarchical input, process, and output model

```mermaid
flowchart TD
    CTED[CTED Attendance] --> Auth[Accounts]
    CTED --> Setup[Schedule and card management]
    CTED --> Attend[Attendance]
    CTED --> Reports[Reporting and audit]
    Auth --> A[Credentials ? authenticate ? session]
    Setup --> B[Card and schedule details ? validate and save ? assignment or schedule]
    Attend --> C[Card UID or manual mark ? validate and record ? attendance result]
    Reports --> D[Date or session ? query views and functions ? summary and audit rows]
```

The four branches map user inputs to the operations that produce a session, assignment, attendance result, or report.

### Data flow diagram

The context view shows external actors. Level 1 expands the system into the processes and persistent data stores used during an attendance cycle.

```mermaid
flowchart LR
    S[Student] -->|Credentials and card UID| X[CTED Attendance]
    F[Faculty] -->|Credentials and manual marks| X
    A[Admin] -->|Approvals, schedules, and filters| X
    X -->|Attendance and notifications| S
    X -->|Class roster and marks| F
    X -->|Reports and audit| A
```

```mermaid
flowchart LR
    U[Users] --> P1[1 Authenticate]
    P1 <--> D1[(users)]
    A[Admin] --> P2[2 Manage schedules and cards]
    P2 <--> D2[(rfid_cards, rfid_readers, schedules, subjects, sections, instructors)]
    SF[Students and faculty] --> P3[3 Record attendance]
    D1 --> P3
    D2 --> P3
    D3[(enrollments)] --> P3
    P3 --> D4[(class_sessions, attendance_logs, session_boots, notifications)]
    P2 --> D5[(audit_logs)]
    P3 --> D5
    D4 --> P4[4 Retrieve reports]
    D5 --> P4
    P4 --> A
```

### Entity relationship diagram

```mermaid
erDiagram
    attendance_logs {
        integer log_id PK
        integer session_id FK
        integer user_id FK
        text card_uid
        timestamptz tap_time
        text status
        text recorded_by
        timestamptz created_at
    }
    audit_logs {
        integer audit_id PK
        integer user_id FK
        text action
        text table_name
        integer record_id
        jsonb details
        inet ip_address
        timestamptz created_at
    }
    class_sessions {
        integer session_id PK
        integer schedule_id FK
        date session_date
        timestamptz opened_at
        timestamptz closed_at
        text status
    }
    enrollments {
        integer enrollment_id PK
        integer user_id FK
        integer section_id FK
    }
    instructors {
        integer instructor_id PK
        integer user_id FK
        text instructor_code
        text full_name
        text department
        text specialization
        text email
        text contact_no
        text rfid_uid
        timestamptz rfid_assigned_at
        bool is_active
        timestamptz created_at
        timestamptz updated_at
    }
    notifications {
        integer notification_id PK
        integer user_id FK
        text title
        text message
        text type
        bool is_read
        timestamptz created_at
    }
    rfid_cards {
        integer card_id PK
        text card_uid
        integer user_id FK
        bool is_active
    }
    rfid_readers {
        integer reader_id PK
        text reader_code
        text location
        bool weekend_restricted
        bool is_active
    }
    schedules {
        integer schedule_id PK
        integer subject_id FK
        integer section_id FK
        integer faculty_id FK
        integer reader_id FK
        text day_of_week
        time start_time
        time end_time
        integer late_minutes
        bool is_weekend_session
        bool is_active
    }
    sections {
        integer section_id PK
        text section_name
    }
    session_boots {
        integer boot_id PK
        integer session_id FK
        integer user_id FK
        text reason
        timestamptz booted_at
    }
    subjects {
        integer subject_id PK
        text subject_code
        text subject_name
    }
    users {
        integer user_id PK
        text student_id
        text first_name
        text last_name
        text email
        text password_hash
        text gender
        date date_of_birth
        text address
        text guardian_name
        text contact_no
        text role
        text status
        bool is_active
        timestamptz created_at
        timestamptz updated_at
    }
    class_sessions ||--o{ attendance_logs : session_id
    users ||--o{ attendance_logs : user_id
    users o|--o{ audit_logs : user_id
    schedules ||--o{ class_sessions : schedule_id
    sections ||--o{ enrollments : section_id
    users ||--o{ enrollments : user_id
    users o|--o| instructors : user_id
    users ||--o{ notifications : user_id
    users ||--o{ rfid_cards : user_id
    users ||--o{ schedules : faculty_id
    rfid_readers ||--o{ schedules : reader_id
    sections ||--o{ schedules : section_id
    subjects ||--o{ schedules : subject_id
    class_sessions ||--o{ session_boots : session_id
    users ||--o{ session_boots : user_id
```

Users, subjects, sections, and readers are stored separately from schedules. Enrollments join students to sections and enforce a unique section?user pair. Session attendance and session removals each enforce a unique session?user pair. A linked instructor record is optional and unique per user. Foreign keys prevent orphaned schedule, session, card, and attendance records. Required fields and CHECK constraints enforce valid roles, statuses, and schedule times.

### Use case diagram

```mermaid
flowchart LR
    S[Student] --> Login([Sign in])
    F[Faculty] --> Login
    A[Admin] --> Login
    S --> Tap([Tap RFID card])
    S --> History([View attendance and notifications])
    F --> Roster([View assigned classes and mark attendance])
    A --> Cards([Approve students and assign cards])
    A --> Schedule([Manage schedules and sessions])
    A --> Reports([Review reports and audit history])
```

Students record and review their attendance, faculty manage attendance for their assigned classes, and administrators manage cards, accounts, schedules, and reports.
