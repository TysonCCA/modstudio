// Real publisher + session transport, layered over the browser's local draft adapter.
(() => {
  if (document.documentElement.dataset.runtime !== 'live') return;
  const localFetch = window.fetch.bind(window);
  const nativeFetch = (window.ModStudioNativeFetch || window.fetch).bind(window);
  const jsonResponse = (data, status = 200) => new Response(JSON.stringify(data), {status, headers: {'Content-Type': 'application/json'}});
  let activeSession = null;
  let leaving = false;
  function expired() {
    activeSession = null;
    if (leaving) return;
    leaving = true;
    window.dispatchEvent(new CustomEvent('modstudio:session-expired'));
    location.replace('/login?reason=expired');
  }
  async function session() {
    if (activeSession && activeSession.expiresAt > Date.now()) return activeSession;
    const response = await nativeFetch('/api/auth/session', {credentials: 'same-origin', cache: 'no-store'});
    if (response.status === 401) { expired(); throw new Error('Deine Sitzung ist abgelaufen. Bitte melde dich erneut an.'); }
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Deine Sitzung konnte nicht geladen werden.');
    activeSession = data;
    return data;
  }
  async function request(path, data) {
    const auth = await session();
    const options = {credentials: 'same-origin', cache: 'no-store'};
    if (data !== undefined) Object.assign(options, {method: 'POST', headers: {'Content-Type': 'application/json', 'X-CSRF-Token': auth.csrfToken}, body: JSON.stringify(data)});
    const response = await nativeFetch(path, options);
    if (response.status === 401) expired();
    return response;
  }
  const ready = session();
  ready.catch(() => {}); // The caller presents errors; prevent a second unhandled rejection.
  window.ModStudioAuth = Object.freeze({
    ready,
    session,
    async logout() {
      const response = await request('/api/auth/logout', {});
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
    if (url.pathname.startsWith('/api/auth/') || url.pathname.startsWith('/api/live/')) return nativeFetch(input, options);
    try {
      if (url.pathname === '/api/channels') return await request('/api/live/channels');
      if (url.pathname === '/api/publish') {
        const data = typeof options.body === 'string' ? JSON.parse(options.body) : {};
        const drafts = await (await localFetch('/api/items')).json();
        const item = drafts.find(draft => draft.id === data.id);
        if (!item) return jsonResponse({error: 'Entwurf nicht gefunden.'}, 404);
        return await request('/api/live/publish', {item, channel: data.channel, edit: Boolean(data.edit)});
      }
      if (url.pathname === '/api/studio/state') {
        const response = await localFetch(input, options);
        if (!response.ok) return response;
        const data = await response.json();
        const auth = await ready;
        data.configured = {'Discord backend': Boolean(auth.capabilities?.publish), 'Local preview': false, 'Local drafts': true};
        data.session = {user: auth.user, expiresAt: auth.expiresAt};
        return jsonResponse(data);
      }
      return await localFetch(input, options);
    } catch (error) {
      return jsonResponse({error: error.message || 'Die Anfrage ist fehlgeschlagen.'}, 503);
    }
  };
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && activeSession && activeSession.expiresAt <= Date.now()) session().catch(() => {});
  });
})();
