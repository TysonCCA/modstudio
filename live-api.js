// Authenticated server transport. The local adapter is retained only for an explicit legacy import.
(() => {
  if (document.documentElement.dataset.runtime !== 'live') return;
  const localFetch = window.fetch.bind(window);
  const nativeFetch = (window.ModStudioNativeFetch || window.fetch).bind(window);
  const jsonResponse = (data, status = 200) => new Response(JSON.stringify(data), {status, headers: {'Content-Type': 'application/json'}});
  let activeSession = null;
  let leaving = false;
  let sessionPromise = null;
  function expired() {
    activeSession = null;
    if (leaving) return;
    leaving = true;
    window.dispatchEvent(new CustomEvent('modstudio:session-expired'));
    location.replace('/login?reason=expired');
  }
  async function session() {
    if (activeSession && activeSession.expiresAt > Date.now()) return activeSession;
    if (sessionPromise) return sessionPromise;
    sessionPromise = (async () => {
      const response = await nativeFetch('/api/auth/session', {credentials: 'same-origin', cache: 'no-store'});
      if (response.status === 401) { expired(); throw new Error('Deine Sitzung ist abgelaufen. Bitte melde dich erneut an.'); }
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Deine Sitzung konnte nicht geladen werden.');
      activeSession = data;
      return data;
    })();
    try { return await sessionPromise; } finally { sessionPromise = null; }
  }
  async function request(path, options = {}) {
    const auth = await session();
    const method = String(options.method || 'GET').toUpperCase();
    const headers = new Headers(options.headers || {});
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) headers.set('X-CSRF-Token', auth.csrfToken);
    const response = await nativeFetch(path, {...options, method, headers, credentials: 'same-origin', cache: 'no-store'});
    if (response.status === 401) expired();
    return response;
  }
  const ready = session();
  ready.catch(() => {});
  window.ModStudioAuth = Object.freeze({
    ready,
    session,
    request,
    async logout() {
      const response = await request('/api/auth/logout', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: '{}'});
      if (!response.ok && response.status !== 401) {
        const data = await response.json();
        throw new Error(data.error || 'Abmelden fehlgeschlagen.');
      }
      activeSession = null;
      leaving = true;
      location.replace('/login?reason=logout');
    },
  });
  window.fetch = async (input, options = {}) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url, location.href);
    if (url.origin !== location.origin || !url.pathname.startsWith('/api/')) return localFetch(input, options);
    if (url.pathname.startsWith('/api/auth/')) return nativeFetch(input, options);
    try {
      if (url.pathname === '/api/channels') return await request('/api/live/channels', options);
      if (url.pathname === '/api/publish') {
        const data = typeof options.body === 'string' ? JSON.parse(options.body) : {};
        return await request('/api/live/publish', {...options, method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({id: data.id, channel: data.channel, edit: Boolean(data.edit)})});
      }
      // There is deliberately no local fallback on persistence errors: a failed server save must stay visible.
      return await request(url.pathname + url.search, options);
    } catch (error) {
      if (error.name === 'AbortError') throw error;
      return jsonResponse({error: error.message || 'Die Anfrage ist fehlgeschlagen.'}, 503);
    }
  };
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && activeSession && activeSession.expiresAt <= Date.now()) session().catch(() => {});
  });
})();
