// Shared fetch & formatting helpers for both System 1 and System 2

export async function api(url, options = {}) {
  const opts = {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  };
  if (opts.body && typeof opts.body !== 'string') {
    opts.body = JSON.stringify(opts.body);
  }
  const res = await fetch(url, opts);
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = { success: false, message: `HTTP ${res.status}` };
  }
  return { ok: res.ok, status: res.status, data };
}

export function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function fmtTime(val) {
  if (!val) return '—';
  // Handle HH:MM:SS time strings
  if (/^\d{2}:\d{2}(:\d{2})?$/.test(val)) {
    const [h, m] = val.split(':').map(Number);
    const d = new Date();
    d.setHours(h, m, 0, 0);
    return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
  }
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return String(val);
  return d.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    timeZone: 'Asia/Manila',
  });
}

export function fmtDateTime(val) {
  if (!val) return '—';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return String(val);
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Manila',
  });
}

export function statusPill(status) {
  const s = String(status || '').toLowerCase();
  const cls = ['present', 'late', 'absent', 'open', 'closed', 'pending', 'active'].includes(s)
    ? `status-${s}`
    : 'status-closed';
  return `<span class="status-badge ${cls}">${esc(s || 'unknown')}</span>`;
}
