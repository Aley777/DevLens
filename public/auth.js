const form = document.querySelector('#auth-form');
const loginTab = document.querySelector('#login-tab');
const registerTab = document.querySelector('#register-tab');
const title = document.querySelector('#auth-title');
const copy = document.querySelector('#auth-copy');
const nameField = document.querySelector('#name-field');
const confirmField = document.querySelector('#confirm-field');
const password = document.querySelector('#password');
const confirmPassword = document.querySelector('#confirm-password');
const submit = document.querySelector('#submit-button');
const error = document.querySelector('#auth-error');
const footnote = document.querySelector('#auth-footnote');
let mode = 'login';

function setMode(next) {
  mode = next;
  const registering = mode === 'register';
  loginTab.classList.toggle('active', !registering);
  registerTab.classList.toggle('active', registering);
  loginTab.setAttribute('aria-selected', String(!registering));
  registerTab.setAttribute('aria-selected', String(registering));
  nameField.hidden = !registering;
  confirmField.hidden = !registering;
  document.querySelector('#name').required = registering;
  confirmPassword.required = registering;
  password.autocomplete = registering ? 'new-password' : 'current-password';
  title.textContent = registering ? 'Create your account.' : 'Welcome back.';
  copy.textContent = registering ? 'Start understanding your codebase with DevLens.' : 'Sign in to explore your codebase insights.';
  submit.innerHTML = registering ? 'Create account <span aria-hidden="true">→</span>' : 'Sign in <span aria-hidden="true">→</span>';
  footnote.textContent = registering ? 'Your repositories and analyses are private to your account.' : 'Your workspace is private to your account.';
  error.hidden = true;
}

loginTab.addEventListener('click', () => setMode('login'));
registerTab.addEventListener('click', () => setMode('register'));

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  error.hidden = true;
  const values = new FormData(form);
  const payload = {
    name: String(values.get('name') || '').trim(),
    email: String(values.get('email') || '').trim(),
    password: String(values.get('password') || ''),
  };
  if (mode === 'register' && payload.password !== String(values.get('confirmPassword') || '')) {
    error.textContent = 'The passwords do not match.';
    error.hidden = false;
    return;
  }
  submit.disabled = true;
  submit.textContent = mode === 'register' ? 'Creating account…' : 'Signing in…';
  try {
    const response = await fetch(`/api/auth/${mode}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(payload),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Unable to authenticate. Please try again.');
    window.location.replace('/');
  } catch (err) {
    error.textContent = err.message;
    error.hidden = false;
  } finally {
    submit.disabled = false;
    setMode(mode);
  }
});

// If the browser already has a valid session, skip the login screen.
fetch('/api/auth/me', { credentials: 'same-origin' }).then((response) => {
  if (response.ok) window.location.replace('/');
}).catch(() => {});
