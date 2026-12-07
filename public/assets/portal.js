import { api, esc } from './api.js';
import { mountAdminDashboard } from './adminView.js';
import { mountFacultyDashboard } from './facultyView.js';
import { mountStudentDashboard } from './studentView.js';

const authSection      = document.getElementById('authSection');
const dashboardSection = document.getElementById('dashboardSection');
const userPill         = document.getElementById('userPill');
const logoutBtn        = document.getElementById('logoutBtn');
const authAlert        = document.getElementById('authAlert');

const showLoginTab     = document.getElementById('showLoginTab');
const showRegisterTab  = document.getElementById('showRegisterTab');
const loginForm        = document.getElementById('loginForm');
const registerForm     = document.getElementById('registerForm');
const regRole          = document.getElementById('regRole');
const facultyFields    = document.getElementById('facultyFields');

const modal            = document.getElementById('portalModal');
const modalTitle       = document.getElementById('modalTitle');
const modalBody        = document.getElementById('modalBody');
document.getElementById('modalCloseBtn').addEventListener('click', () => modal.classList.remove('open'));
modal.addEventListener('click', (e) => {
  if (e.target === modal) modal.classList.remove('open');
});

export function openModal(title, html) {
  modalTitle.textContent = title;
  modalBody.innerHTML = html;
  modal.classList.add('open');
  return modalBody;
}

export function closeModal() {
  modal.classList.remove('open');
}

function showAuthMsg(msg, ok = false) {
  authAlert.style.display = 'block';
  authAlert.className = `alert ${ok ? 'alert-ok' : 'alert-err'}`;
  authAlert.textContent = msg;
}

showLoginTab.addEventListener('click', () => {
  showLoginTab.classList.add('active');
  showRegisterTab.classList.remove('active');
  loginForm.style.display = 'block';
  registerForm.style.display = 'none';
  authAlert.style.display = 'none';
});

showRegisterTab.addEventListener('click', () => {
  showRegisterTab.classList.add('active');
  showLoginTab.classList.remove('active');
  registerForm.style.display = 'block';
  loginForm.style.display = 'none';
  authAlert.style.display = 'none';
});

regRole.addEventListener('change', () => {
  facultyFields.style.display = regRole.value === 'faculty' ? 'grid' : 'none';
});

function renderLoggedOut() {
  authSection.style.display = 'block';
  dashboardSection.style.display = 'none';
  dashboardSection.innerHTML = '';
  userPill.style.display = 'none';
  logoutBtn.style.display = 'none';
}

function renderRoleDashboard(user) {
  authSection.style.display = 'none';
  dashboardSection.style.display = 'block';
  userPill.style.display = 'inline-flex';
  userPill.innerHTML = `${esc(user.name)} <span class="status-badge status-open">${esc(user.role)}</span>`;
  logoutBtn.style.display = 'inline-flex';

  const ctx = { user, root: dashboardSection, openModal, closeModal };
  if (user.role === 'admin') return mountAdminDashboard(ctx);
  if (user.role === 'faculty') return mountFacultyDashboard(ctx);
  return mountStudentDashboard(ctx);
}

loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  authAlert.style.display = 'none';
  const student_id = document.getElementById('loginId').value.trim();
  const password   = document.getElementById('loginPass').value;
  const submitBtn  = loginForm.querySelector('button[type="submit"]');

  submitBtn.disabled = true;
  submitBtn.textContent = 'Signing in…';
  try {
    const { ok, data } = await api('/backend/login.php', {
      method: 'POST',
      body: { student_id, password },
    });

    if (ok && data?.success && data.user) {
      renderRoleDashboard(data.user);
    } else {
      showAuthMsg(data?.message || 'Sign-in failed. Check your ID and password.');
    }
  } catch {
    showAuthMsg('Cannot reach the server. Check that it is running, then try again.');
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = 'Sign in';
  }
});

registerForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  authAlert.style.display = 'none';

  const payload = {
    role:           regRole.value,
    student_id:     document.getElementById('regId').value.trim(),
    first_name:     document.getElementById('regFirst').value.trim(),
    last_name:      document.getElementById('regLast').value.trim(),
    email:          document.getElementById('regEmail').value.trim(),
    password:       document.getElementById('regPass').value,
    gender:         document.getElementById('regGender').value,
    contact_no:     document.getElementById('regContact').value.trim(),
    department:     document.getElementById('regDept').value.trim(),
    specialization: document.getElementById('regSpec').value.trim(),
  };

  const submitBtn = registerForm.querySelector('button[type="submit"]');
  submitBtn.disabled = true;
  submitBtn.textContent = 'Creating account…';
  try {
    const { ok, data } = await api('/backend/register.php', {
      method: 'POST',
      body: payload,
    });

    if (ok && data?.success) {
      registerForm.reset();
      facultyFields.style.display = 'none';
      showAuthMsg(data.message, true);
    } else {
      showAuthMsg(data?.message || 'Could not create the account. Check the form and try again.');
    }
  } catch {
    showAuthMsg('Cannot reach the server. Check that it is running, then try again.');
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = 'Create account';
  }
});

logoutBtn.addEventListener('click', async () => {
  await api('/backend/logout.php', { method: 'POST' });
  renderLoggedOut();
});


// Show / hide password (eye buttons)
document.querySelectorAll('[data-toggle-pw]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const input = document.getElementById(btn.dataset.togglePw);
    if (!input) return;
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    btn.setAttribute('aria-pressed', String(show));
    btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  });
});

// Boot: restore existing session if logged in
(async () => {
  const { ok, data } = await api('/backend/me.php');
  if (ok && data?.authenticated && data.user) {
    renderRoleDashboard(data.user);
  } else {
    renderLoggedOut();
  }
})();
