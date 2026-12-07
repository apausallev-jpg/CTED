import { api, esc, fmtDateTime, fmtTime, statusPill } from './api.js';

export function mountStudentDashboard({ root }) {
  root.innerHTML = `
    <div class="tabs">
      <button class="tab-btn active" data-tab="overview">Overview &amp; Stats</button>
      <button class="tab-btn" data-tab="history">Attendance History</button>
      <button class="tab-btn" data-tab="notifs">Notifications <span id="notifBadge" class="pill" style="padding:2px 8px;margin-left:4px;">0</span></button>
      <button class="tab-btn" data-tab="session">Live Session Check</button>
    </div>
    <div id="studentTabBody"></div>
  `;

  const body = root.querySelector('#studentTabBody');
  const notifBadge = root.querySelector('#notifBadge');

  async function showOverview() {
    const [profRes, statsRes] = await Promise.all([
      api('/backend/student_dashboard.php/profile'),
      api('/api/me/attendance-summary'),
    ]);
    const p = profRes.data?.profile || {};
    const st = statsRes.data?.stats || {};
    const bySub = statsRes.data?.by_subject || [];

    body.innerHTML = `
      <section class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">Attendance Rate</div>
          <div class="kpi-value t-info">${esc(st.attendance_rate ?? 0)}%</div>
          <div class="kpi-sub">${esc(st.total_sessions ?? 0)} total sessions</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Present</div>
          <div class="kpi-value t-ok">${esc(st.present_count ?? 0)}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Late</div>
          <div class="kpi-value t-late">${esc(st.late_count ?? 0)}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Absent</div>
          <div class="kpi-value t-bad">${esc(st.absent_count ?? 0)}</div>
        </div>
      </section>

      <div class="grid-2">
        <section class="card">
          <h3 class="card-title mb-12">My Profile</h3>
          <div class="small" style="display:grid;gap:8px;">
            <div><span class="muted">Student ID:</span> <strong>${esc(p.student_id)}</strong></div>
            <div><span class="muted">Name:</span> <strong>${esc(p.first_name)} ${esc(p.last_name)}</strong></div>
            <div><span class="muted">Email:</span> ${esc(p.email || '—')}</div>
            <div><span class="muted">Contact:</span> ${esc(p.contact_no || '—')}</div>
            <div><span class="muted">Assigned RFID UID:</span> <code>${esc(p.card_uid || 'Not assigned')}</code></div>
            <div><span class="muted">Account Status:</span> ${statusPill(p.status)}</div>
          </div>
        </section>

        <section class="card">
          <h3 class="card-title mb-12">Attendance by Subject</h3>
          <div class="table-wrap">
            <table>
              <thead>
                <tr><th>Code</th><th>Subject</th><th>Total</th><th>Present</th><th>Late</th><th>Absent</th></tr>
              </thead>
              <tbody>
                ${bySub.length ? bySub.map(r => `
                  <tr>
                    <td><strong>${esc(r.subject_code)}</strong></td>
                    <td>${esc(r.subject_name)}</td>
                    <td>${esc(r.total)}</td>
                    <td>${esc(r.present)}</td>
                    <td>${esc(r.late)}</td>
                    <td>${esc(r.absent)}</td>
                  </tr>
                `).join('') : '<tr><td colspan="6" class="muted">No attendance records yet.</td></tr>'}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    `;
  }

  async function showHistory() {
    const { data } = await api('/backend/student_dashboard.php/attendance?limit=50');
    const rows = data?.attendance || [];
    body.innerHTML = `
      <section class="card">
        <h3 class="card-title mb-12">Recent Attendance History</h3>
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>Date</th><th>Subject</th><th>Section</th><th>Schedule</th><th>Tap Time</th><th>Method</th><th>Status</th></tr>
            </thead>
            <tbody>
              ${rows.length ? rows.map(r => `
                <tr>
                  <td>${esc(String(r.session_date || '').slice(0, 10))}</td>
                  <td><strong>${esc(r.subject_code)}</strong> — ${esc(r.subject_name)}</td>
                  <td>${esc(r.section_name)}</td>
                  <td>${esc(fmtTime(r.start_time))} – ${esc(fmtTime(r.end_time))}</td>
                  <td>${esc(fmtDateTime(r.tap_time))}</td>
                  <td>${esc(r.recorded_by)}</td>
                  <td>${statusPill(r.status)}</td>
                </tr>
              `).join('') : '<tr><td colspan="7" class="muted">No attendance logs yet.</td></tr>'}
            </tbody>
          </table>
        </div>
      </section>
    `;
  }

  async function showNotifications() {
    const { data } = await api('/backend/student_dashboard.php/notifications');
    const rows = data?.notifications || [];
    notifBadge.textContent = data?.unread ?? 0;
    body.innerHTML = `
      <section class="card">
        <div class="card-header">
          <h3 class="card-title">Notifications</h3>
          <span class="small muted">Unread before opening: ${esc(data?.unread ?? 0)}</span>
        </div>
        <div class="tap-feed">
          ${rows.length ? rows.map(n => `
            <div class="feed-item">
              <div>
                <div><strong>${esc(n.title)}</strong></div>
                <div class="small muted">${esc(n.message)}</div>
              </div>
              <div class="small muted" style="text-align:right;">${esc(fmtDateTime(n.created_at))}</div>
            </div>
          `).join('') : '<div class="muted small">No notifications yet.</div>'}
        </div>
      </section>
    `;
  }

  function showSessionCheck() {
    body.innerHTML = `
      <section class="card" style="max-width:540px;">
        <h3 class="card-title mb-12">Live Session &amp; Boot Poll</h3>
        <form id="pollForm" class="tap-input-row">
          <input id="pollSessionId" class="input" type="number" min="1" placeholder="Enter Session ID (e.g. 1)" required />
          <button class="btn btn-primary" type="submit">Check Status</button>
        </form>
        <div id="pollOut" class="mt-12 small muted">Enter a class session ID to check live status.</div>
      </section>
    `;
    body.querySelector('#pollForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const sid = body.querySelector('#pollSessionId').value.trim();
      const { ok, data } = await api(`/backend/session_poll.php?session_id=${encodeURIComponent(sid)}`);
      const out = body.querySelector('#pollOut');
      if (!ok || !data?.success) {
        out.innerHTML = `<div class="alert alert-err">${esc(data?.message || 'Unable to poll session.')}</div>`;
        return;
      }
      out.innerHTML = `
        <div class="alert ${data.is_booted ? 'alert-err' : 'alert-ok'}">
          <div><strong>Session #${esc(data.session_id)}</strong> — ${statusPill(data.session_status)} • Tapped Count: ${esc(data.tapped_count)}</div>
          <div class="mt-12">Booted: <strong>${data.is_booted ? `YES (${esc(data.boot_reason)})` : 'No'}</strong></div>
          <div>My Attendance: ${data.attendance ? `${statusPill(data.attendance.status)} (${esc(fmtDateTime(data.attendance.tap_time))})` : 'Not recorded yet'}</div>
        </div>
      `;
    });
  }

  const handlers = { overview: showOverview, history: showHistory, notifs: showNotifications, session: showSessionCheck };
  root.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      root.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      handlers[btn.dataset.tab]();
    });
  });

  showOverview();
}
