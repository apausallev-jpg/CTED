import { api, esc, fmtTime, statusPill } from './api.js';

const readerGrid        = document.getElementById('readerGrid');
const tapForm           = document.getElementById('tapForm');
const cardUidInput      = document.getElementById('cardUidInput');
const tapSubmitBtn      = document.getElementById('tapSubmitBtn');
const tapResult         = document.getElementById('tapResult');
const tapFeed           = document.getElementById('tapFeed');
const todayBody         = document.getElementById('todaySchedulesBody');
const todayDayBadge     = document.getElementById('todayDayBadge');
const sseStatus         = document.getElementById('sseStatus');
const sseLabel          = document.getElementById('sseLabel');
const manilaClock       = document.getElementById('manilaClock');
const soundToggle       = document.getElementById('soundToggle');
const autoFocusToggle   = document.getElementById('autoFocusToggle');
const liveBanner        = document.getElementById('liveBanner');

let selectedReaderCode = localStorage.getItem('cted_selected_reader') || '';
let lastLogIds = new Set();

// ── Live Manila Clock ────────────────────────────────────────
function tickClock() {
  const now = new Date();
  manilaClock.textContent = now.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    timeZone: 'Asia/Manila',
  }) + ' PHT';
}
tickClock();
setInterval(tickClock, 1000);

// ── Audio Tone Feedback ──────────────────────────────────────
function playTone(kind) {
  if (!soundToggle.checked) return;
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.type = kind === 'error' ? 'sawtooth' : 'sine';
    osc.frequency.value = kind === 'present' ? 880 : kind === 'late' ? 620 : 260;
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.22);
    osc.start();
    osc.stop(ctx.currentTime + 0.23);
  } catch {
    // Ignore audio context restrictions
  }
}

// ── Render Readers ───────────────────────────────────────────
function renderReaders(readers) {
  if (!readers.length) {
    readerGrid.innerHTML = '<div class="muted small">No active RFID readers found.</div>';
    return;
  }
  if (!selectedReaderCode || !readers.some(r => r.reader_code === selectedReaderCode)) {
    selectedReaderCode = readers[0].reader_code;
    localStorage.setItem('cted_selected_reader', selectedReaderCode);
  }
  readerGrid.innerHTML = readers.map(r => `
    <button type="button"
      class="reader-tile ${r.reader_code === selectedReaderCode ? 'active' : ''}"
      data-reader="${esc(r.reader_code)}">
      <div class="r-code">${esc(r.reader_code)}</div>
      <div class="r-loc">${esc(r.location)}${r.weekend_restricted ? ' • No Weekend' : ''}</div>
    </button>
  `).join('');

  readerGrid.querySelectorAll('.reader-tile').forEach(btn => {
    btn.addEventListener('click', () => {
      selectedReaderCode = btn.dataset.reader;
      localStorage.setItem('cted_selected_reader', selectedReaderCode);
      renderReaders(readers);
      if (autoFocusToggle.checked) cardUidInput.focus();
    });
  });
}

// ── Render Today's Schedules ─────────────────────────────────
function renderSchedules(rows) {
  if (!rows.length) {
    todayBody.innerHTML = '<tr><td colspan="6" class="muted">No active schedules for today.</td></tr>';
    return;
  }
  todayBody.innerHTML = rows.map(s => `
    <tr>
      <td>
        ${s.is_live_now
          ? '<span class="status-badge status-open">LIVE NOW</span>'
          : '<span class="status-badge status-closed">Scheduled</span>'}
      </td>
      <td><strong>${esc(s.subject_code)}</strong><div class="small muted">${esc(s.subject_name)}</div></td>
      <td>${esc(s.section_name)}</td>
      <td>${esc(s.reader_code)}<div class="small muted">${esc(s.room_location)}</div></td>
      <td>${esc(fmtTime(s.start_time))} – ${esc(fmtTime(s.end_time))}</td>
      <td><strong>${esc(s.today_tapped_count)}</strong> / ${esc(s.enrolled_count)}</td>
    </tr>
  `).join('');
}

// ── Render Recent Taps Feed ──────────────────────────────────
function renderFeed(taps) {
  if (!taps.length) {
    tapFeed.innerHTML = '<div class="muted small">No check-ins recorded today yet.</div>';
    return;
  }
  const incomingIds = new Set(taps.map(t => t.log_id));
  tapFeed.innerHTML = taps.map(t => {
    const isNew = lastLogIds.size > 0 && !lastLogIds.has(t.log_id);
    return `
      <div class="feed-item ${isNew ? 'new-flash' : ''}">
        <div>
          <div><strong>${esc(t.student_name)}</strong> <span class="muted small">(${esc(t.student_id)})</span></div>
          <div class="small muted">
            ${esc(t.subject_code)} • ${esc(t.section_name)} • ${esc(t.reader_code)} (${esc(t.room_location)})
          </div>
        </div>
        <div style="text-align:right;">
          ${statusPill(t.status)}
          <div class="small muted" style="margin-top:4px;">${esc(fmtTime(t.tap_time))}</div>
        </div>
      </div>
    `;
  }).join('');
  lastLogIds = incomingIds;
}

// ── Load Feed Snapshot ───────────────────────────────────────
async function loadFeed() {
  const { ok, data } = await api('/backend/kiosk_feed.php');
  if (!ok || !data?.success) return;

  const s = data.summary || {};
  document.getElementById('kpiTotal').textContent   = s.total_taps_today ?? 0;
  document.getElementById('kpiPresent').textContent = s.present_today ?? 0;
  document.getElementById('kpiLate').textContent    = s.late_today ?? 0;
  document.getElementById('kpiOpen').textContent    = s.open_sessions ?? 0;
  document.getElementById('kpiDay').textContent     = `${data.manila_day} • Asia/Manila`;
  todayDayBadge.textContent = data.manila_day || 'Today';

  renderReaders(data.readers || []);
  renderSchedules(data.today_schedules || []);
  renderFeed(data.recent_taps || []);
}

// ── Submit RFID Tap ──────────────────────────────────────────
tapForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const cardUid = cardUidInput.value.trim();
  if (!cardUid) return;

  tapSubmitBtn.disabled = true;
  const { ok, data } = await api('/api/attendance/taps', {
    method: 'POST',
    body: { card_uid: cardUid, reader_code: selectedReaderCode },
  });
  tapSubmitBtn.disabled = false;
  cardUidInput.value = '';
  if (autoFocusToggle.checked) cardUidInput.focus();

  if (ok && data?.success) {
    const d = data.data || {};
    const cls = d.status === 'late' ? 'ok-late' : 'ok-present';
    tapResult.className = `tap-result ${cls}`;
    tapResult.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;">
        <div>
          <div style="font-size:16px;font-weight:800;">${esc(d.student)} (${esc(d.student_id)})</div>
          <div class="small">${esc(d.subject_code)} — ${esc(d.subject)} (${esc(d.section)})</div>
          <div class="small muted">Reader: ${esc(d.reader_code)} • Recorded at ${esc(d.tap_time)}</div>
        </div>
        ${statusPill(d.status)}
      </div>
    `;
    playTone(d.status === 'late' ? 'late' : 'present');
    await loadFeed();
  } else if (data?.reason === 'duplicate') {
    tapResult.className = `tap-result ${data.status === 'late' ? 'ok-late' : 'ok-present'}`;
    tapResult.innerHTML = `
      <div><strong>Already checked in</strong> ${statusPill(data.status)}</div>
      <div class="small">${esc(data.student)} · First tap at ${esc(fmtTime(data.tap_time))}</div>
    `;
  } else {
    tapResult.className = 'tap-result err';
    tapResult.innerHTML = `
      <div style="font-weight:700;color:#fecaca;">Tap Not Recorded</div>
      <div class="small">${esc(data?.message || 'Unable to record RFID tap.')}</div>
    `;
    playTone('error');
  }
});

// Keep scanner input ready when enabled
document.addEventListener('click', (e) => {
  if (!autoFocusToggle.checked) return;
  if (['INPUT', 'BUTTON', 'A', 'LABEL', 'SELECT'].includes(e.target.tagName)) return;
  cardUidInput.focus();
});

document.getElementById('refreshFeedBtn').addEventListener('click', loadFeed);

// ── Real-Time SSE Stream ─────────────────────────────────────
function connectStream() {
  const es = new EventSource('/backend/kiosk_stream.php');

  es.addEventListener('connected', () => {
    sseStatus.className = 'pill pill-live';
    sseStatus.innerHTML = '<span class="dot dot-pulse"></span><span>LIVE STREAM</span>';
  });

  es.addEventListener('tap', (ev) => {
    try {
      const msg = JSON.parse(ev.data);
      const d = msg.payload || {};
      liveBanner.style.display = 'block';
      liveBanner.className = `alert ${d.status === 'late' ? 'alert-warn' : 'alert-ok'}`;
      liveBanner.textContent = `Live Tap: ${d.student} (${d.subject_code}) marked ${String(d.status || '').toUpperCase()} at ${d.tap_time}`;
    } catch {}
    loadFeed();
  });

  es.addEventListener('tap_attempt', (ev) => {
    try {
      const msg = JSON.parse(ev.data);
      const d = msg.payload || {};
      liveBanner.style.display = 'block';
      liveBanner.className = d.reason === 'duplicate' ? 'alert alert-ok' : 'alert alert-err';
      liveBanner.textContent = d.reason === 'duplicate'
        ? `${d.student} already checked in at ${fmtTime(d.tap_time)} (${d.status}).`
        : `Tap Alert (${d.reader_code || 'Reader'}): ${d.message || 'Unrecognized tap'}`;
    } catch {}
  });

  es.addEventListener('session', () => {
    loadFeed();
  });

  es.onerror = () => {
    sseStatus.className = 'pill pill-off';
    sseStatus.innerHTML = '<span class="dot"></span><span>RECONNECTING…</span>';
  };
}

loadFeed();
connectStream();
// Periodic safety sync every 15s (keeps schedule LIVE NOW indicators accurate as minutes pass)
setInterval(loadFeed, 15000);
