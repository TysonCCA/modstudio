(() => {
  'use strict';
  const form = document.querySelector('#login-form');
  const username = document.querySelector('#username');
  const password = document.querySelector('#password');
  const toggle = document.querySelector('#toggle-password');
  const submit = document.querySelector('#login-submit');
  const status = document.querySelector('#login-status');
  const caps = document.querySelector('#caps-notice');
  const label = submit.querySelector('.submit-label');
  const live = document.documentElement.dataset.runtime === 'live';
  let busy = false;

  document.querySelector('#current-year').textContent = String(new Date().getFullYear());

  function showStatus(message, informational = false) {
    status.textContent = message;
    status.classList.toggle('info', informational);
    status.hidden = !message;
  }

  function setBusy(value) {
    busy = value;
    submit.disabled = value;
    submit.setAttribute('aria-busy', String(value));
    form.setAttribute('aria-busy', String(value));
    username.readOnly = value;
    password.readOnly = value;
    label.textContent = value ? 'Studio wird geöffnet …' : 'Studio öffnen';
  }

  toggle.addEventListener('click', () => {
    const show = password.type === 'password';
    password.type = show ? 'text' : 'password';
    toggle.setAttribute('aria-pressed', String(show));
    toggle.setAttribute('aria-label', show ? 'Passwort verbergen' : 'Passwort anzeigen');
  });

  for (const event of ['keyup', 'keydown']) {
    password.addEventListener(event, e => { caps.hidden = !e.getModifierState?.('CapsLock'); });
  }
  password.addEventListener('blur', () => { caps.hidden = true; });
  form.addEventListener('input', () => {
    username.removeAttribute('aria-invalid');
    password.removeAttribute('aria-invalid');
    password.removeAttribute('aria-describedby');
    if (!busy) showStatus('');
  });

  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (busy || !live || !form.reportValidity()) return;
    showStatus('');
    setBusy(true);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 25000);
    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify({ username: username.value.trim(), password: password.value }),
        signal: controller.signal
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 401) {
          username.setAttribute('aria-invalid', 'true');
          password.setAttribute('aria-invalid', 'true');
          password.setAttribute('aria-describedby', 'login-status');
        }
        const message = response.status === 429
          ? 'Zu viele Anmeldeversuche. Bitte warte kurz und versuche es erneut.'
          : data.error || 'Die Anmeldung ist gerade nicht möglich. Bitte versuche es erneut.';
        throw new Error(message);
      }
      if (!data.ok) throw new Error('Die Anmeldung konnte nicht bestätigt werden. Bitte erneut versuchen.');
      // Session stays in its HttpOnly cookie. Never persist credentials or tokens in browser storage.
      password.value = '';
      location.replace('/studio.html');
    } catch (error) {
      showStatus(error.name === 'AbortError'
        ? 'Das Studio braucht gerade etwas länger. Bitte versuche es in einem Moment erneut.'
        : error instanceof TypeError
          ? 'Die Verbindung zum Studio wurde unterbrochen. Bitte versuche es erneut.'
          : error.message);
      setBusy(false);
      status.focus({ preventScroll: true });
    } finally { clearTimeout(timeout); }
  });

  if (!live) {
    form.hidden = true;
    document.querySelector('#preview-notice').hidden = false;
    return;
  }

  document.querySelector('#preview-notice').hidden = true;
  form.hidden = false;
  const params = new URLSearchParams(location.search);
  if (params.get('reason') === 'expired') showStatus('Deine Sitzung ist abgelaufen. Melde dich erneut an.', true);
  if (params.get('reason') === 'logout' || params.get('loggedout') === '1') showStatus('Du bist abgemeldet. Bis zum nächsten Release.', true);

  const card = document.querySelector('.login-card');
  if (window.matchMedia('(pointer: fine) and (prefers-reduced-motion: no-preference)').matches) {
    let frame = 0;
    card.addEventListener('pointermove', event => {
      if (frame) cancelAnimationFrame(frame);
      const { clientX, clientY } = event;
      frame = requestAnimationFrame(() => {
        const box = card.getBoundingClientRect();
        card.style.setProperty('--light-x', `${(clientX - box.left) / box.width * 100}%`);
        card.style.setProperty('--light-y', `${(clientY - box.top) / box.height * 100}%`);
        frame = 0;
      });
    });
    card.addEventListener('pointerleave', () => {
      if (frame) cancelAnimationFrame(frame);
      card.style.removeProperty('--light-x');
      card.style.removeProperty('--light-y');
    });
  }
})();
