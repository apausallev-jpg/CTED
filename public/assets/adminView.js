import { api, esc, fmtDateTime, fmtTime, statusPill } from './api.js';

export function mountAdminDashboard({ root, openModal, closeModal }) {
  root.innerHTML = `
    <div class="tabs">
      <button class="tab-btn active" data-tab="overview">Overview &amp; Logs</button>
      <button class="tab-btn" data-tab="live">Live Sessions &amp; Boot</button>
      <button class="tab-btn" data-tab="schedules">Schedules</button>
      <button class="tab-btn" data-tab="approvals">Approvals &amp; RFID Cards</button>
      <button class="tab-btn" data-tab="instructors">Instructors</button>
      <button class="tab-btn" data-tab="catalog">Rooms, Subjects &amp; Audit</button>
    </div>
    <div id="adminTabBody"></div>
  `;

  const body = root.querySelector('#adminTabBody');
  const todayIso = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Manila' }).format();

  // ── 1. Overview & Daily Logs ───────────────────────────────
  async function showOverview(dateVal = todayIso, sectionId = '') {
    const filters = new URLSearchParams({ date: dateVal, section_id: sectionId });
    const [statsRes, logsRes, sectionsRes] = await Promise.all([
      api(`/backend/dashboard.php/stats?date=${encodeURIComponent(dateVal)}`),
      api(`/api/reports/attendance?${filters}&limit=50`),
      api('/backend/dashboard.php/sections'),
    ]);

    const st = statsRes.data?.stats || {};
    const weekly = statsRes.data?.weekly || [];
    const logs = logsRes.data?.logs || [];

    body.innerHTML = `
      <div class="card-header">
        <h3 class="card-title">Dashboard Overview</h3>
        <div class="row-actions">
          <input id="overviewDate" class="input" type="date" value="${esc(dateVal)}" style="width:auto;" />
          <select id="overviewSection" class="select" aria-label="Attendance section">
            <option value="">All sections</option>
            ${(sectionsRes.data?.sections || []).map(section => `
              <option value="${esc(section.section_id)}" ${String(section.section_id) === sectionId ? 'selected' : ''}>${esc(section.section_name)}</option>
            `).join('')}
          </select>
          <button id="overviewFilterBtn" class="btn btn-sm btn-primary" type="button">Apply filters</button>
          <button id="overviewExportBtn" class="btn btn-sm" type="button">Download CSV</button>
        </div>
      </div>

      <section class="kpi-grid">
        <div class="kpi-card"><div class="kpi-label">Active Students</div><div class="kpi-value">${esc(st.total_students ?? 0)}</div></div>
        <div class="kpi-card"><div class="kpi-label">Present (${esc(dateVal)})</div><div class="kpi-value t-ok">${esc(st.present_today ?? 0)}</div></div>
        <div class="kpi-card"><div class="kpi-label">Late (${esc(dateVal)})</div><div class="kpi-value t-late">${esc(st.late_today ?? 0)}</div></div>
        <div class="kpi-card"><div class="kpi-label">Sessions (${esc(dateVal)})</div><div class="kpi-value t-info">${esc(st.sessions_today ?? 0)}</div></div>
      </section>

      <div class="grid-2">
        <section class="card">
          <h4 class="card-title mb-12">7-Day Attendance Summary</h4>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Date</th><th>Present</th><th>Late</th><th>Absent</th></tr></thead>
              <tbody>
                ${weekly.length ? weekly.map(w => `
                  <tr>
                    <td>${esc(w.date)}</td>
                    <td class="t-ok">${esc(w.present)}</td>
                    <td class="t-late">${esc(w.late)}</td>
                    <td class="t-bad">${esc(w.absent)}</td>
                  </tr>
                `).join('') : '<tr><td colspan="4" class="muted">No session activity in the last 7 days.</td></tr>'}
              </tbody>
            </table>
          </div>
        </section>

        <section class="card">
          <h4 class="card-title mb-12">Attendance Logs (${esc(logsRes.data?.total ?? 0)})</h4>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Student</th><th>Subject</th><th>Section</th><th>Method</th><th>Tap Time</th><th>Status</th></tr></thead>
              <tbody>
                ${logs.length ? logs.map(l => `
                  <tr>
                    <td>${esc(l.first_name)} ${esc(l.last_name)} <span class="muted small">(${esc(l.student_id)})</span></td>
                    <td>${esc(l.subject_code)}</td>
                    <td>${esc(l.section_name)}</td>
                    <td>${esc(l.recorded_by)}</td>
                    <td>${esc(fmtDateTime(l.tap_time))}</td>
                    <td>${statusPill(l.status)}</td>
                  </tr>
                `).join('') : '<tr><td colspan="6" class="muted">No attendance logs for this date.</td></tr>'}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    `;

    body.querySelector('#overviewFilterBtn').addEventListener('click', () => {
      showOverview(body.querySelector('#overviewDate').value || todayIso, body.querySelector('#overviewSection').value);
    });
    body.querySelector('#overviewExportBtn').addEventListener('click', () => {
      const exportFilters = new URLSearchParams({
        date: body.querySelector('#overviewDate').value || todayIso,
        section_id: body.querySelector('#overviewSection').value,
        format: 'csv',
      });
      window.location.assign(`/api/reports/attendance?${exportFilters}`);
    });
  }

  // ── 2. Live Sessions & Boot ────────────────────────────────
  async function showLiveSessions() {
    const { data } = await api('/backend/schedule_admin.php/live_sessions');
    const sessions = data?.sessions || [];

    body.innerHTML = `
      <section class="card">
        <div class="card-header">
          <h3 class="card-title">Today's Class Sessions</h3>
          <button id="refreshLiveBtn" class="btn btn-sm" type="button">Refresh</button>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Status</th><th>Subject</th><th>Section</th><th>Instructor</th><th>Room</th><th>Time</th><th>Tapped</th><th>Actions</th></tr></thead>
            <tbody>
              ${sessions.length ? sessions.map(s => `
                <tr>
                  <td>${statusPill(s.status)}</td>
                  <td><strong>${esc(s.subject_code)}</strong> — ${esc(s.subject_name)}</td>
                  <td>${esc(s.section_name)}</td>
                  <td>${esc(s.faculty_name)}</td>
                  <td>${esc(s.reader_code)}</td>
                  <td>${esc(fmtTime(s.start_time))} – ${esc(fmtTime(s.end_time))}</td>
                  <td>${esc(s.tapped_count)} / ${esc(s.enrolled_count)}</td>
                  <td class="row-actions">
                    <button class="btn btn-sm" data-inspect="${s.session_id}">Students</button>
                    ${s.status === 'open' ? `<button class="btn btn-sm btn-danger" data-close-sess="${s.session_id}">Close</button>` : ''}
                  </td>
                </tr>
              `).join('') : '<tr><td colspan="8" class="muted">No sessions opened today yet.</td></tr>'}
            </tbody>
          </table>
        </div>
      </section>
    `;

    body.querySelector('#refreshLiveBtn').addEventListener('click', showLiveSessions);

    body.querySelectorAll('[data-close-sess]').forEach(btn => {
      btn.addEventListener('click', async () => {
        await api('/backend/schedule_admin.php/close_session', {
          method: 'POST',
          body: { session_id: Number(btn.dataset.closeSess) },
        });
        showLiveSessions();
      });
    });

    body.querySelectorAll('[data-inspect]').forEach(btn => {
      btn.addEventListener('click', () => inspectSessionStudents(Number(btn.dataset.inspect)));
    });
  }

  async function inspectSessionStudents(sessionId) {
    const { data } = await api(`/backend/schedule_admin.php/session_students?session_id=${sessionId}`);
    const students = data?.students || [];

    const mBody = openModal(`Session #${sessionId} — Checked-in Students`, `
      <div id="bootMsg" style="display:none;"></div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Student</th><th>Status</th><th>Tap Time</th><th>Action</th></tr></thead>
          <tbody>
            ${students.length ? students.map(st => `
              <tr>
                <td>${esc(st.full_name)} <span class="muted small">(${esc(st.student_id)})</span></td>
                <td>${statusPill(st.status)}</td>
                <td>${esc(fmtDateTime(st.tap_time))}</td>
                <td>
                  <button class="btn btn-sm btn-danger" data-boot-uid="${st.user_id}">Boot</button>
                </td>
              </tr>
            `).join('') : '<tr><td colspan="4" class="muted">No students tapped in this session.</td></tr>'}
          </tbody>
        </table>
      </div>
    `);

    mBody.querySelectorAll('[data-boot-uid]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const reason = prompt('Reason for removing student from session:', 'Removed by administrator');
        if (reason === null) return;
        const res = await api('/backend/schedule_admin.php/boot_user', {
          method: 'POST',
          body: { session_id: sessionId, user_id: Number(btn.dataset.bootUid), reason },
        });
        if (res.ok && res.data?.success) {
          inspectSessionStudents(sessionId);
          showLiveSessions();
        } else {
          const msg = mBody.querySelector('#bootMsg');
          msg.style.display = 'block';
          msg.className = 'alert alert-err';
          msg.textContent = res.data?.message || 'Failed to boot user.';
        }
      });
    });
  }

  // ── 3. Schedules CRUD ──────────────────────────────────────
  async function showSchedules() {
    const [schedRes, subRes, secRes, instRes, readRes] = await Promise.all([
      api('/backend/schedule_admin.php/list_schedules'),
      api('/backend/schedule_admin.php/all_subjects'),
      api('/backend/schedule_admin.php/all_sections'),
      api('/backend/schedule_admin.php/all_instructors'),
      api('/backend/schedule_admin.php/all_readers'),
    ]);

    const schedules   = schedRes.data?.schedules || [];
    const subjects    = subRes.data?.subjects || [];
    const sections    = secRes.data?.sections || [];
    const instructors = instRes.data?.instructors || [];
    const readers     = readRes.data?.readers || [];
    const days = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];

    body.innerHTML = `
      <div class="grid-2">
        <section class="card">
          <h3 class="card-title mb-12">Create Class Schedule</h3>
          <div id="schedMsg" style="display:none;"></div>
          <form id="createSchedForm">
            <div class="form-grid">
              <div>
                <label class="field-label">Subject</label>
                <select name="subject_id" class="select" required>
                  ${subjects.map(s => `<option value="${s.subject_id}">${esc(s.subject_code)} — ${esc(s.subject_name)}</option>`).join('')}
                </select>
              </div>
              <div>
                <label class="field-label">Section</label>
                <select name="section_id" class="select" required>
                  ${sections.map(s => `<option value="${s.section_id}">${esc(s.section_name)}</option>`).join('')}
                </select>
              </div>
              <div>
                <label class="field-label">Instructor (Active Faculty)</label>
                <select name="faculty_id" class="select" required>
                  ${instructors.length
                    ? instructors.map(i => `<option value="${i.user_id}">${esc(i.name)} (${esc(i.student_id)})</option>`).join('')
                    : '<option value="">No active faculty accounts yet</option>'}
                </select>
              </div>
              <div>
                <label class="field-label">RFID Reader / Room</label>
                <select name="reader_id" class="select" required>
                  ${readers.map(r => `<option value="${r.reader_id}">${esc(r.reader_code)} — ${esc(r.location)}</option>`).join('')}
                </select>
              </div>
              <div>
                <label class="field-label">Day of Week</label>
                <select name="day_of_week" class="select" required>
                  ${days.map(d => `<option value="${d}">${d}</option>`).join('')}
                </select>
              </div>
              <div>
                <label class="field-label">Late Grace (mins)</label>
                <input name="late_minutes" class="input" type="number" min="0" value="15" required />
              </div>
              <div>
                <label class="field-label">Start Time</label>
                <input name="start_time" class="input" type="time" value="08:00" required />
              </div>
              <div>
                <label class="field-label">End Time</label>
                <input name="end_time" class="input" type="time" value="09:30" required />
              </div>
            </div>
            <label class="small muted mt-12" style="display:flex;align-items:center;gap:8px;cursor:pointer;">
              <input type="checkbox" name="force_override" />
              Force override if room/time conflicts exist
            </label>
            <button class="btn btn-primary mt-12" type="submit" ${!instructors.length ? 'disabled' : ''}>Create Schedule</button>
          </form>
        </section>

        <section class="card">
          <div class="card-header">
            <h3 class="card-title">All Schedules (${esc(schedules.length)})</h3>
            <button id="schedRefreshBtn" class="btn btn-sm" type="button">Refresh</button>
          </div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Day</th><th>Time</th><th>Subject</th><th>Section</th><th>Instructor</th><th>Reader</th><th>Status</th><th></th></tr></thead>
              <tbody>
                ${schedules.length ? schedules.map(s => `
                  <tr>
                    <td>${esc(s.day_of_week)}</td>
                    <td>${esc(fmtTime(s.start_time))}–${esc(fmtTime(s.end_time))}</td>
                    <td><strong>${esc(s.subject_code)}</strong></td>
                    <td>${esc(s.section_name)}</td>
                    <td>${esc(s.faculty_name)}</td>
                    <td>${esc(s.reader_code)}</td>
                    <td>${statusPill(s.is_active ? 'active' : 'closed')}</td>
                    <td>
                      ${s.is_active ? `<button class="btn btn-sm btn-danger" data-del-sched="${s.schedule_id}">Deactivate</button>` : ''}
                    </td>
                  </tr>
                `).join('') : '<tr><td colspan="8" class="muted">No schedules created yet.</td></tr>'}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    `;

    body.querySelector('#schedRefreshBtn').addEventListener('click', showSchedules);

    body.querySelector('#createSchedForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const payload = {
        subject_id:     Number(fd.get('subject_id')),
        section_id:     Number(fd.get('section_id')),
        faculty_id:     Number(fd.get('faculty_id')),
        reader_id:      Number(fd.get('reader_id')),
        day_of_week:    fd.get('day_of_week'),
        start_time:     fd.get('start_time'),
        end_time:       fd.get('end_time'),
        late_minutes:   Number(fd.get('late_minutes')),
        force_override: fd.get('force_override') === 'on',
      };
      const res = await api('/api/schedules', { method: 'POST', body: payload });
      const msg = body.querySelector('#schedMsg');
      msg.style.display = 'block';
      msg.className = `alert ${res.ok && res.data?.success ? 'alert-ok' : 'alert-err'}`;
      msg.textContent = res.data?.message || 'Done';
      if (res.ok && res.data?.success) showSchedules();
    });

    body.querySelectorAll('[data-del-sched]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const res = await api(`/api/schedules/${Number(btn.dataset.delSched)}`, {
          method: 'DELETE',
        });
        if (res.ok && res.data?.success) {
          showSchedules();
        } else {
          const msg = body.querySelector('#schedMsg');
          msg.style.display = 'block';
          msg.className = 'alert alert-err';
          msg.textContent = res.data?.message || 'Could not deactivate the schedule.';
        }
      });
    });
  }

  // ── 4. Approvals & RFID Cards ──────────────────────────────
  async function showApprovals(search = '') {
    const [pStu, pInst, activeStu] = await Promise.all([
      api(`/backend/dashboard.php/pending_students?search=${encodeURIComponent(search)}`),
      api(`/backend/dashboard.php/pending_instructors?search=${encodeURIComponent(search)}`),
      api(`/backend/dashboard.php/students?search=${encodeURIComponent(search)}`),
    ]);

    const pendStudents    = pStu.data?.students || [];
    const pendInstructors = pInst.data?.instructors || [];
    const students        = activeStu.data?.students || [];

    body.innerHTML = `
      <div class="card-header">
        <h3 class="card-title">Pending Approvals &amp; RFID Assignment</h3>
        <div class="row-actions">
          <input id="approvalSearch" class="input" type="text" value="${esc(search)}" placeholder="Search name or ID…" style="width:220px;" />
          <button id="approvalSearchBtn" class="btn btn-sm btn-primary" type="button">Search</button>
        </div>
      </div>

      <div id="approvalMsg" style="display:none;"></div>

      <div class="grid-2">
        <section class="card">
          <h4 class="card-title mb-12">Pending Students (${esc(pStu.data?.pending_count ?? 0)})</h4>
          <div class="table-wrap">
            <table>
              <thead><tr><th>ID</th><th>Name</th><th>Assign RFID UID</th></tr></thead>
              <tbody>
                ${pendStudents.length ? pendStudents.map(u => `
                  <tr>
                    <td>${esc(u.student_id)}</td>
                    <td>${esc(u.first_name)} ${esc(u.last_name)}</td>
                    <td class="row-actions">
                      <input class="input" style="padding:5px 8px;width:130px;" placeholder="Card UID" id="stu_uid_${u.user_id}" />
                      <button class="btn btn-sm btn-primary" data-approve-stu="${u.user_id}">Approve</button>
                    </td>
                  </tr>
                `).join('') : '<tr><td colspan="3" class="muted">No pending student registrations.</td></tr>'}
              </tbody>
            </table>
          </div>
        </section>

        <section class="card">
          <h4 class="card-title mb-12">Pending Instructors (${esc(pInst.data?.pending_count ?? 0)})</h4>
          <div class="table-wrap">
            <table>
              <thead><tr><th>ID</th><th>Name</th><th>Assign RFID UID</th></tr></thead>
              <tbody>
                ${pendInstructors.length ? pendInstructors.map(u => `
                  <tr>
                    <td>${esc(u.student_id)}</td>
                    <td>${esc(u.first_name)} ${esc(u.last_name)}</td>
                    <td class="row-actions">
                      <input class="input" style="padding:5px 8px;width:130px;" placeholder="Card UID" id="inst_uid_${u.user_id}" />
                      <button class="btn btn-sm btn-primary" data-approve-inst="${u.user_id}">Approve</button>
                    </td>
                  </tr>
                `).join('') : '<tr><td colspan="3" class="muted">No pending instructor registrations.</td></tr>'}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <section class="card mt-16">
        <h4 class="card-title mb-12">Active Students (${esc(students.length)})</h4>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Student ID</th><th>Name</th><th>Email</th><th>RFID UID</th><th>Reassign Card</th></tr></thead>
            <tbody>
              ${students.length ? students.map(s => `
                <tr>
                  <td>${esc(s.student_id)}</td>
                  <td>${esc(s.first_name)} ${esc(s.last_name)}</td>
                  <td>${esc(s.email || '—')}</td>
                  <td><code>${esc(s.card_uid || '—')}</code></td>
                  <td class="row-actions">
                    <input class="input" style="padding:5px 8px;width:130px;" placeholder="New UID" id="re_uid_${s.user_id}" />
                    <button class="btn btn-sm" data-reassign-stu="${s.user_id}">Update</button>
                  </td>
                </tr>
              `).join('') : '<tr><td colspan="5" class="muted">No active students yet.</td></tr>'}
            </tbody>
          </table>
        </div>
      </section>
    `;

    body.querySelector('#approvalSearchBtn').addEventListener('click', () => {
      showApprovals(body.querySelector('#approvalSearch').value.trim());
    });

    async function handleAssign(endpoint, userId, inputId) {
      const cardUid = body.querySelector(`#${inputId}`)?.value.trim();
      const msg = body.querySelector('#approvalMsg');
      if (!cardUid) {
        msg.style.display = 'block';
        msg.className = 'alert alert-err';
        msg.textContent = 'Please enter an RFID Card UID first.';
        return;
      }
      const res = await api(endpoint, { method: 'POST', body: { user_id: userId, card_uid: cardUid } });
      msg.style.display = 'block';
      msg.className = `alert ${res.ok && res.data?.success ? 'alert-ok' : 'alert-err'}`;
      msg.textContent = res.data?.message || 'Done';
      if (res.ok && res.data?.success) showApprovals(search);
    }

    body.querySelectorAll('[data-approve-stu]').forEach(b => {
      b.addEventListener('click', () => handleAssign('/backend/dashboard.php/assign_uid', Number(b.dataset.approveStu), `stu_uid_${b.dataset.approveStu}`));
    });
    body.querySelectorAll('[data-reassign-stu]').forEach(b => {
      b.addEventListener('click', () => handleAssign('/backend/dashboard.php/assign_uid', Number(b.dataset.reassignStu), `re_uid_${b.dataset.reassignStu}`));
    });
    body.querySelectorAll('[data-approve-inst]').forEach(b => {
      b.addEventListener('click', () => handleAssign('/backend/dashboard.php/approve_instructor', Number(b.dataset.approveInst), `inst_uid_${b.dataset.approveInst}`));
    });
  }

  // ── 5. Instructors Management ──────────────────────────────
  async function showInstructors() {
    const { data } = await api('/backend/schedule_admin.php/list_instructors');
    const list = data?.instructors || [];

    body.innerHTML = `
      <div class="grid-2">
        <section class="card">
          <h3 class="card-title mb-12">Add Instructor Profile</h3>
          <div id="instMsg" style="display:none;"></div>
          <form id="createInstForm">
            <div class="form-grid">
              <div><label class="field-label">Full Name *</label><input name="full_name" class="input" required /></div>
              <div><label class="field-label">Department *</label><input name="department" class="input" value="College of Teacher Education" required /></div>
              <div><label class="field-label">Specialization</label><input name="specialization" class="input" /></div>
              <div><label class="field-label">Email</label><input name="email" class="input" type="email" /></div>
              <div><label class="field-label">Contact No.</label><input name="contact_no" class="input" /></div>
              <div><label class="field-label">RFID UID</label><input name="rfid_uid" class="input" /></div>
            </div>
            <button class="btn btn-primary mt-12" type="submit">Create Instructor</button>
          </form>
        </section>

        <section class="card">
          <h3 class="card-title mb-12">Instructors (${esc(data?.total ?? list.length)})</h3>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Code</th><th>Name</th><th>Department</th><th>RFID UID</th><th>Schedules</th><th>Status</th><th></th></tr></thead>
              <tbody>
                ${list.length ? list.map(i => `
                  <tr>
                    <td>${esc(i.instructor_code)}</td>
                    <td>${esc(i.full_name)}</td>
                    <td>${esc(i.department)}</td>
                    <td><code>${esc(i.rfid_uid || '—')}</code></td>
                    <td>${esc(i.active_schedules)}</td>
                    <td>${statusPill(i.is_active ? 'active' : 'closed')}</td>
                    <td class="row-actions">
                      <button class="btn btn-sm" data-inst-rfid="${i.instructor_id}">RFID</button>
                      ${i.is_active ? `<button class="btn btn-sm btn-danger" data-inst-off="${i.instructor_id}">Deactivate</button>` : ''}
                    </td>
                  </tr>
                `).join('') : '<tr><td colspan="7" class="muted">No instructors yet.</td></tr>'}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    `;

    body.querySelector('#createInstForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const res = await api('/backend/schedule_admin.php/create_instructor', {
        method: 'POST',
        body: Object.fromEntries(fd.entries()),
      });
      const msg = body.querySelector('#instMsg');
      msg.style.display = 'block';
      msg.className = `alert ${res.ok && res.data?.success ? 'alert-ok' : 'alert-err'}`;
      msg.textContent = res.data?.message || 'Done';
      if (res.ok && res.data?.success) showInstructors();
    });

    body.querySelectorAll('[data-inst-rfid]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const uid = prompt('Enter new RFID UID for instructor:');
        if (!uid) return;
        await api('/backend/schedule_admin.php/assign_instructor_rfid', {
          method: 'POST',
          body: { instructor_id: Number(btn.dataset.instRfid), rfid_uid: uid.trim() },
        });
        showInstructors();
      });
    });

    body.querySelectorAll('[data-inst-off]').forEach(btn => {
      btn.addEventListener('click', async () => {
        await api('/backend/schedule_admin.php/deactivate_instructor', {
          method: 'POST',
          body: { instructor_id: Number(btn.dataset.instOff) },
        });
        showInstructors();
      });
    });
  }

  // ── 6. Readers, Subjects, Sections & Audit Logs ────────────
  async function showCatalog(feedback = '') {
    const [rRes, subRes, secRes, audRes] = await Promise.all([
      api('/backend/dashboard.php/readers'),
      api('/backend/dashboard.php/subjects'),
      api('/backend/dashboard.php/sections'),
      api('/api/audit-logs?limit=40'),
    ]);

    const readers  = rRes.data?.readers || [];
    const subjects = subRes.data?.subjects || [];
    const sections = secRes.data?.sections || [];
    const audit    = audRes.data?.logs || [];

    body.innerHTML = `
      <div class="grid-2">
        <section class="card">
          <h4 class="card-title mb-12">RFID Readers (${esc(readers.length)})</h4>
          <div class="table-wrap mb-12">
            <table>
              <thead><tr><th>Code</th><th>Location</th><th>Weekend Restricted</th><th>Status</th></tr></thead>
              <tbody>
                ${readers.map(r => `
                  <tr>
                    <td><strong>${esc(r.reader_code)}</strong></td>
                    <td>${esc(r.location)}</td>
                    <td>${r.weekend_restricted ? 'Yes' : 'No'}</td>
                    <td>${statusPill(r.is_active ? 'active' : 'closed')}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>

          <h4 class="card-title mb-12">Subjects (${esc(subjects.length)}) &amp; Sections (${esc(sections.length)})</h4>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Subject Code</th><th>Subject Name</th></tr></thead>
              <tbody>
                ${subjects.map(s => `<tr><td><strong>${esc(s.subject_code)}</strong></td><td>${esc(s.subject_name)}</td></tr>`).join('')}
              </tbody>
            </table>
          </div>
          <div class="mt-12 small muted">Sections: ${sections.map(s => esc(s.section_name)).join(' • ')}</div>
          <form id="createSubjectForm" class="mt-12">
            <h4 class="card-title mb-12">Add subject</h4>
            <label>Subject code <input class="input" name="subject_code" required /></label>
            <label>Subject name <input class="input" name="subject_name" required /></label>
            <button class="btn btn-sm btn-primary mt-12" type="submit">Add subject</button>
          </form>
          <form id="createSectionForm" class="mt-12">
            <h4 class="card-title mb-12">Add section</h4>
            <label>Section name <input class="input" name="section_name" required /></label>
            <button class="btn btn-sm btn-primary mt-12" type="submit">Add section</button>
          </form>
          <form id="enrollStudentForm" class="mt-12">
            <h4 class="card-title mb-12">Enroll student</h4>
            <label>Active student ID <input class="input" name="student_id" required /></label>
            <label>Section
              <select class="select" name="section_id" required>
                <option value="">Choose a section</option>
                ${sections.map(section => `<option value="${esc(section.section_id)}">${esc(section.section_name)}</option>`).join('')}
              </select>
            </label>
            <button class="btn btn-sm btn-primary mt-12" type="submit">Enroll student</button>
          </form>
          <p id="catalogFeedback" class="small mt-12" role="status">${esc(feedback)}</p>
        </section>

        <section class="card">
          <h4 class="card-title mb-12">Recent Audit Logs</h4>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Action</th><th>User</th><th>Table</th><th>Time</th></tr></thead>
              <tbody>
                ${audit.length ? audit.map(a => `
                  <tr>
                    <td><strong>${esc(a.action)}</strong></td>
                    <td>${esc(a.user_name || a.student_id || 'System')}</td>
                    <td>${esc(a.table_name || '—')}</td>
                    <td>${esc(fmtDateTime(a.created_at))}</td>
                  </tr>
                `).join('') : '<tr><td colspan="4" class="muted">No audit logs yet.</td></tr>'}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    `;
    const status = body.querySelector('#catalogFeedback');
    const forms = [
      ['#createSubjectForm', () => '/api/subjects', 'Subject added.'],
      ['#createSectionForm', () => '/api/sections', 'Section added.'],
      ['#enrollStudentForm', fields => `/api/sections/${encodeURIComponent(fields.section_id)}/enrollments`, 'Student enrolled.'],
    ];
    for (const [selector, endpoint, successMessage] of forms) {
      const form = body.querySelector(selector);
      form.addEventListener('submit', async event => {
        event.preventDefault();
        const fields = Object.fromEntries(new FormData(form));
        const button = form.querySelector('button');
        button.disabled = true;
        try {
          const { ok, data } = await api(endpoint(fields), { method: 'POST', body: fields });
          if (!form.isConnected) return;
          if (ok && data?.success) {
            await showCatalog(successMessage);
          } else {
            status.textContent = data?.message || 'Unable to save.';
          }
        } catch {
          status.textContent = 'Unable to reach the server. Try again.';
        } finally {
          button.disabled = false;
        }
      });
    }
  }

  const handlers = {
    overview:    () => showOverview(),
    live:        showLiveSessions,
    schedules:   showSchedules,
    approvals:   () => showApprovals(),
    instructors: showInstructors,
    catalog:     showCatalog,
  };

  root.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      root.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      handlers[btn.dataset.tab]();
    });
  });

  showOverview();
}
