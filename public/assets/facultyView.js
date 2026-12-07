import { api, esc, fmtDateTime, fmtTime, statusPill } from './api.js';

export function mountFacultyDashboard({ root }) {
  root.innerHTML = `
    <section id="facKpis" class="kpi-grid"></section>
    <div class="grid-2">
      <section class="card">
        <div class="card-header">
          <h3 class="card-title">My Assigned Classes</h3>
          <button id="facRefreshBtn" class="btn btn-sm" type="button">Refresh</button>
        </div>
        <div id="facClassesList" class="tap-feed"></div>
      </section>

      <section class="card">
        <div class="card-header">
          <h3 id="facDetailTitle" class="card-title">Class Roster &amp; Attendance</h3>
        </div>
        <div id="facDetailBody" class="small muted">Select a class on the left to view logs or mark attendance manually.</div>
      </section>
    </div>
  `;

  const facKpis        = root.querySelector('#facKpis');
  const facClassesList = root.querySelector('#facClassesList');
  const facDetailTitle = root.querySelector('#facDetailTitle');
  const facDetailBody  = root.querySelector('#facDetailBody');
  let activeSchedId = null;

  async function loadClasses() {
    const { ok, data } = await api('/backend/faculty_api.php/classes');
    if (!ok || !data?.success) {
      facClassesList.innerHTML = `<div class="alert alert-err">${esc(data?.message || 'Unable to load classes.')}</div>`;
      return;
    }

    const classes = data.classes || [];
    const ts = data.today_stats || {};
    facKpis.innerHTML = `
      <div class="kpi-card">
        <div class="kpi-label">Assigned Classes</div>
        <div class="kpi-value">${esc(classes.length)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Present Today</div>
        <div class="kpi-value t-ok">${esc(ts.present_today ?? 0)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Late Today</div>
        <div class="kpi-value t-late">${esc(ts.late_today ?? 0)}</div>
      </div>
    `;

    if (!classes.length) {
      facClassesList.innerHTML = '<div class="muted small">No active schedules assigned to your account.</div>';
      return;
    }

    facClassesList.innerHTML = classes.map(c => `
      <div class="feed-item${activeSchedId === c.schedule_id ? ' selected' : ''}" style="cursor:pointer;" data-sid="${c.schedule_id}">
        <div>
          <div><strong>${esc(c.subject_code)}</strong> — ${esc(c.subject_name)}</div>
          <div class="small muted">${esc(c.section_name)} • ${esc(c.day_of_week)} ${esc(fmtTime(c.start_time))}–${esc(fmtTime(c.end_time))}</div>
          <div class="small muted">Room: ${esc(c.location || '—')} • Enrolled: ${esc(c.enrolled_count)}</div>
        </div>
        <div style="text-align:right;">
          <div class="small t-ok">Present: ${esc(c.present_today)}</div>
          <div class="small t-late">Late: ${esc(c.late_today)}</div>
        </div>
      </div>
    `).join('');

    facClassesList.querySelectorAll('[data-sid]').forEach(el => {
      el.addEventListener('click', () => {
        activeSchedId = Number(el.dataset.sid);
        loadClasses();
        loadClassAttendance(activeSchedId);
      });
    });
  }

  async function loadClassAttendance(scheduleId) {
    facDetailTitle.textContent = `Schedule #${scheduleId} — Roster & Logs`;
    facDetailBody.innerHTML = '<div class="muted small">Loading…</div>';

    const { ok, data } = await api(`/backend/faculty_api.php/attendance?schedule_id=${scheduleId}`);
    if (!ok || !data?.success) {
      facDetailBody.innerHTML = `<div class="alert alert-err">${esc(data?.message || 'Failed to load attendance.')}</div>`;
      return;
    }

    const enrolled = data.enrolled || [];
    const logs     = data.logs || [];

    facDetailBody.innerHTML = `
      <div id="facMarkMsg" style="display:none;"></div>
      <h4 style="margin:0 0 8px;">Enrolled Students (Manual Override for Today)</h4>
      <div class="table-wrap mb-12">
        <table>
          <thead><tr><th>Student ID</th><th>Name</th><th>RFID UID</th><th>Manual Mark</th></tr></thead>
          <tbody>
            ${enrolled.length ? enrolled.map(st => `
              <tr>
                <td>${esc(st.student_id)}</td>
                <td>${esc(st.first_name)} ${esc(st.last_name)}</td>
                <td><code>${esc(st.card_uid || '—')}</code></td>
                <td class="row-actions">
                  <button class="btn btn-sm" data-mark="present" data-uid="${st.user_id}">Present</button>
                  <button class="btn btn-sm btn-warning" data-mark="late" data-uid="${st.user_id}">Late</button>
                  <button class="btn btn-sm btn-danger" data-mark="absent" data-uid="${st.user_id}">Absent</button>
                </td>
              </tr>
            `).join('') : '<tr><td colspan="4" class="muted">No enrolled students in this section.</td></tr>'}
          </tbody>
        </table>
      </div>

      <h4 style="margin:14px 0 8px;">Recorded Attendance Logs</h4>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Date</th><th>Student</th><th>Status</th><th>Tap Time</th></tr></thead>
          <tbody>
            ${logs.length ? logs.map(l => `
              <tr>
                <td>${esc(l.session_date)}</td>
                <td>${esc(l.first_name)} ${esc(l.last_name)} <span class="muted small">(${esc(l.student_id)})</span></td>
                <td>${statusPill(l.status)}</td>
                <td>${esc(fmtDateTime(l.tap_time))}</td>
              </tr>
            `).join('') : '<tr><td colspan="4" class="muted">No logs yet for this schedule.</td></tr>'}
          </tbody>
        </table>
      </div>
    `;

    facDetailBody.querySelectorAll('[data-mark]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const res = await api('/backend/faculty_api.php/manual_mark', {
          method: 'POST',
          body: {
            student_id:  Number(btn.dataset.uid),
            schedule_id: scheduleId,
            status:      btn.dataset.mark,
          },
        });
        const msgBox = facDetailBody.querySelector('#facMarkMsg');
        msgBox.style.display = 'block';
        msgBox.className = `alert ${res.ok && res.data?.success ? 'alert-ok' : 'alert-err'}`;
        msgBox.textContent = res.data?.message || 'Done';
        if (res.ok && res.data?.success) {
          loadClasses();
          loadClassAttendance(scheduleId);
        }
      });
    });
  }

  root.querySelector('#facRefreshBtn').addEventListener('click', loadClasses);
  loadClasses();
}
