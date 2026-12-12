import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {createHash, randomBytes, timingSafeEqual} from 'node:crypto';
import {pathToFileURL} from 'node:url';

const ID = /^\d{17,20}$/;
const SESSION_DURATION = 12 * 60 * 60 * 1000;
const SESSION_LIMIT = 128;
const LOGIN_WINDOW = 60 * 1000;
const LOGIN_LIMIT = 10;
const MAX_LIMITERS = 1024;
const ROOT = new URL('./', import.meta.url);
const digest = value => createHash('sha256').update(value).digest();
const equal = (left, right) => timingSafeEqual(digest(String(left)), digest(String(right)));
const makeToken = () => randomBytes(32).toString('base64url');

function fail(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  throw error;
}
function str(value, max = 1000) { return typeof value === 'string' ? value.trim().slice(0, max) : ''; }
function safeURL(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href.slice(0, 2000) : '';
  } catch { return ''; }
}
function payload(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) fail('Nachricht fehlt.');
  const title = str(item.title, 160);
  if (!title) fail('Titel fehlt.');
  const parts = [], buttons = [];
  let textCount = 0;
  const addText = value => { if (value) { textCount += value.length; parts.push({type: 10, content: value}); } };
  const separator = () => parts.push({type: 14, divider: true, spacing: 1});
  const media = value => { const url = safeURL(value); if (url) parts.push({type: 12, items: [{media: {url}}]}); };
  const button = (label, value) => {
    const url = safeURL(value);
    if (!url) return;
    if (buttons.length >= 5) fail('Maximal fünf Link-Buttons inklusive Download und Community sind möglich.');
    buttons.push({type: 2, style: 5, label: str(label, 80) || 'Öffnen', url});
  };
  addText(str(item.subtitle, 200));
  addText('## ' + title);
  addText([str(item.category, 100), str(item.version, 100)].filter(Boolean).join(' · '));
  media(item.banner);
  addText(str(item.description, 2400));
  if (item.extra) { separator(); addText(str(item.extra, 650)); }
  if (!item.banner) { media(item.before); media(item.after); }
  // Match the editor's limit; reject oversized content instead of silently dropping blocks.
  const blocks = Array.isArray(item.blocks) ? item.blocks : [];
  if (blocks.length > 12) fail('Maximal 12 zusätzliche Blöcke sind möglich.');
  for (const block of blocks) {
    if (!block) continue;
    if (block.type === 'text') addText(str(block.content, 650));
    else if (block.type === 'image') media(block.url);
    else if (block.type === 'divider') separator();
    else if (block.type === 'button') button(block.label, block.url);
  }
  if (item.role) fail('Exklusive Downloads benötigen eine separate Zugriffskontrolle.');
  if (item.download) button(item.buttonLabel || 'Download', item.download);
  button('Discord Community', 'https://discord.gg/4xsXZFhyDQ');
  if (buttons.length) parts.push({type: 1, components: buttons});
  addText(str(item.footer, 300));
  if (textCount > 4000) fail('Die Nachricht enthält mehr als 4000 Zeichen. Kürze die Textblöcke.');
  if (parts.length > 23) fail('Zu viele Komponenten. Kürze die Nachricht vor dem Senden.');
  const accent = /^#[0-9a-f]{6}$/i.test(item.color || '') ? parseInt(item.color.slice(1), 16) : 0xb5a0ff;
  return {flags: 32768, components: [{type: 17, accent_color: accent, components: parts}], allowed_mentions: {parse: []}};
}

const PUBLIC_FILES = new Map([
  ['/login.css', ['login.css', 'text/css; charset=utf-8']],
  ['/login.js', ['login.js', 'text/javascript; charset=utf-8']],
  ['/favicon.svg', ['favicon.svg', 'image/svg+xml']],
]);
const PRIVATE_FILES = new Map([
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/studio.js', ['studio.js', 'text/javascript; charset=utf-8']],
  ['/advanced.js', ['advanced.js', 'text/javascript; charset=utf-8']],
  ['/compare.js', ['compare.js', 'text/javascript; charset=utf-8']],
  ['/catalog-export.js', ['catalog-export.js', 'text/javascript; charset=utf-8']],
  ['/demo-api.js', ['demo-api.js', 'text/javascript; charset=utf-8']],
  ['/live-api.js', ['live-api.js', 'text/javascript; charset=utf-8']],
]);

// Dependency injection keeps auth checks testable without secrets or a live Discord request.
export function createApp({env = process.env, clock = Date.now, discordFetch = globalThis.fetch, assetRoot = ROOT, sessionDuration = SESSION_DURATION} = {}) {
  const guild = env.DISCORD_GUILD_ID || '';
  const token = env.DISCORD_BOT_TOKEN || '';
  const password = env.ADMIN_PASSWORD || '';
  const username = env.ADMIN_USER || 'admin';
  const authReady = password.length >= 16 && username.length > 0;
  const publisherReady = ID.test(guild) && token.length > 30;
  const secure = env.RENDER === 'true' || env.NODE_ENV === 'production' || /^https:/.test(env.RENDER_EXTERNAL_URL || '');
  const cookieName = secure ? '__Host-modstudio_session' : 'modstudio_session';
  const sessions = new Map();
  const failures = new Map();
  let globalWindow = {until: clock() + LOGIN_WINDOW, count: 0};
  const securityHeaders = {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' https: data: blob:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    ...(secure ? {'Strict-Transport-Security': 'max-age=31536000'} : {}),
  };
  const reply = (req, res, status, data, type = 'application/json; charset=utf-8', extra = {}) => {
    res.writeHead(status, {...securityHeaders, 'Content-Type': type, ...extra});
    res.end(req.method === 'HEAD' ? undefined : type.startsWith('application/json') ? JSON.stringify(data) : data);
  };
  const redirect = (req, res, path) => reply(req, res, 303, '', 'text/plain; charset=utf-8', {Location: path});
  const cookie = (value, maxAge) => `${cookieName}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
  const clearCookie = () => cookie('', 0);
  function sessionKey(req) {
    const match = String(req.headers.cookie || '').split(';').map(part => part.trim()).find(part => part.startsWith(cookieName + '='));
    if (!match) return '';
    const value = match.slice(cookieName.length + 1);
    return /^[A-Za-z0-9_-]{43}$/.test(value) ? digest(value).toString('hex') : '';
  }
  function cleanup() {
    const now = clock();
    for (const [key, session] of sessions) if (session.expiresAt <= now) sessions.delete(key);
    for (const [key, limit] of failures) if (limit.until <= now) failures.delete(key);
  }
  function currentSession(req) {
    const key = sessionKey(req);
    const session = key && sessions.get(key);
    if (!session) return null;
    if (session.expiresAt <= clock()) { sessions.delete(key); return null; }
    return session;
  }
  const sessionData = session => ({authenticated: true, user: username, csrfToken: session.csrfToken, expiresAt: session.expiresAt, capabilities: {publish: publisherReady}});
  function checkOrigin(req) {
    // Never trust arbitrary forwarded headers. Render's external URL is platform configuration.
    const canonical = env.PUBLIC_ORIGIN || env.RENDER_EXTERNAL_URL;
    const expected = canonical ? new URL(canonical).origin : `${secure ? 'https' : 'http'}://${req.headers.host}`;
    if (req.headers['sec-fetch-site'] === 'cross-site' || (req.headers.origin && req.headers.origin !== expected)) fail('Diese Anfrage ist nicht erlaubt. Lade das Studio neu.', 403);
  }
  function checkCSRF(req, session) {
    checkOrigin(req);
    const provided = req.headers['x-csrf-token'];
    if (typeof provided !== 'string' || provided.length > 128 || !equal(provided, session.csrfToken)) fail('Deine Sitzung konnte nicht bestätigt werden. Lade die Seite neu.', 403);
  }
  async function readJSON(req, limit = 65536) {
    if (!String(req.headers['content-type'] || '').toLowerCase().startsWith('application/json')) fail('JSON erforderlich.', 415);
    checkOrigin(req);
    if (Number(req.headers['content-length']) > limit) { req.resume(); fail('Die Anfrage ist zu groß.', 413); }
    const chunks = [];
    let size = 0;
    for await (const chunk of req.iterator({destroyOnReturn: false})) {
      size += chunk.length;
      if (size > limit) { req.resume(); fail('Die Anfrage ist zu groß.', 413); }
      chunks.push(chunk);
    }
    let data;
    try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { fail('Ungültiges JSON.'); }
    if (!data || typeof data !== 'object' || Array.isArray(data)) fail('Ungültige Anfrage.');
    return data;
  }
  function loginLimit(req, res) {
    const now = clock();
    const ip = req.socket.remoteAddress || 'unknown';
    if (globalWindow.until <= now) globalWindow = {until: now + LOGIN_WINDOW, count: 0};
    const prior = failures.get(ip);
    if ((prior && prior.until > now && prior.count >= LOGIN_LIMIT) || globalWindow.count >= 100) {
      const retry = Math.max(1, Math.ceil(((prior && prior.count >= LOGIN_LIMIT ? prior.until : globalWindow.until) - now) / 1000));
      reply(req, res, 429, {error: 'Zu viele Anmeldeversuche. Bitte warte kurz und versuche es erneut.', retryAfter: retry}, undefined, {'Retry-After': String(retry)});
      return false;
    }
    // Bounded bookkeeping; a full map falls back to the global limiter.
    if (failures.size < MAX_LIMITERS || failures.has(ip)) failures.set(ip, prior && prior.until > now ? {...prior, count: prior.count + 1} : {until: now + LOGIN_WINDOW, count: 1});
    globalWindow.count++;
    return true;
  }
  async function discord(path, method = 'GET', body) {
    if (!publisherReady) fail('Der Discord-Versand ist noch nicht konfiguriert.', 503);
    let response;
    try {
      response = await discordFetch('https://discord.com/api/v10' + path, {method, headers: {Authorization: 'Bot ' + token, 'Content-Type': 'application/json'}, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(12000)});
    } catch { fail('Discord ist gerade nicht erreichbar.', 502); }
    if (!response.ok) {
      if (response.status === 429) fail('Discord-Ratenlimit erreicht. Bitte später erneut versuchen.', 429);
      if (response.status === 401) fail('Discord-Bot-Zugangsdaten ungültig.', 502);
      if (response.status === 403 || response.status === 404) fail('Bot hat keinen Zugriff auf den Server oder Kanal.', 403);
      if (response.status === 400) fail('Discord hat die Nachricht abgelehnt. Prüfe Inhalte, Bilder und Länge.', 400);
      fail('Discord API meldet einen Fehler.', 502);
    }
    return response.status === 204 ? null : response.json();
  }
  async function channels() {
    const result = await discord('/guilds/' + guild + '/channels');
    if (!Array.isArray(result)) fail('Discord hat eine ungültige Antwort geliefert.', 502);
    return result.filter(channel => [0, 5].includes(channel.type)).map(channel => ({id: channel.id, name: channel.name}));
  }
  const readAsset = name => readFile(new URL(name, assetRoot));
  function liveHTML(html) {
    html = html.replace(/<html([^>]*)>/i, (_match, attrs) => `<html${attrs.replace(/\sdata-runtime="[^"]*"/i, '')} data-runtime="live">`);
    if (!html.includes('src="./live-api.js"')) html = html.replace(/(<script\s+src="\.\/demo-api\.js"[^>]*><\/script>)/, '$1<script src="./live-api.js" defer></script>');
    return html.replaceAll('href="./index.html"', 'href="https://tysoncca.github.io/modstudio/"');
  }
  const server = http.createServer(async (req, res) => {
    try {
      cleanup();
      const path = new URL(req.url, 'http://localhost').pathname;
      const isRead = req.method === 'GET' || req.method === 'HEAD';
      if (path === '/health' && isRead) return reply(req, res, 200, {ok: true, configured: authReady && publisherReady});
      if (path === '/api/auth/status' && isRead) return reply(req, res, 200, {ready: authReady});
      if (PUBLIC_FILES.has(path) && isRead) {
        const [name, type] = PUBLIC_FILES.get(path);
        return reply(req, res, 200, await readAsset(name), type);
      }
      if ((path === '/login' || path === '/login.html') && isRead) {
        if (currentSession(req)) return redirect(req, res, '/studio.html');
        const html = liveHTML((await readAsset('login.html')).toString('utf8'));
        return reply(req, res, 200, html, 'text/html; charset=utf-8');
      }
      if (path === '/api/auth/login' && req.method === 'POST') {
        if (!authReady) return reply(req, res, 503, {error: 'Der Login wird gerade eingerichtet. Bitte versuche es später erneut.'});
        checkOrigin(req);
        if (!loginLimit(req, res)) return;
        const data = await readJSON(req, 4096);
        const candidateUser = typeof data.username === 'string' ? data.username.trim() : '';
        const candidatePassword = typeof data.password === 'string' ? data.password : '';
        const validUser = equal(candidateUser, username);
        const validPassword = equal(candidatePassword, password);
        if (!validUser || !validPassword) return reply(req, res, 401, {error: 'Benutzername oder Passwort stimmt nicht.'});
        failures.delete(req.socket.remoteAddress || 'unknown');
        sessions.delete(sessionKey(req));
        while (sessions.size >= SESSION_LIMIT) sessions.delete(sessions.keys().next().value);
        const sessionToken = makeToken();
        const session = {csrfToken: makeToken(), expiresAt: clock() + sessionDuration};
        sessions.set(digest(sessionToken).toString('hex'), session);
        return reply(req, res, 200, {ok: true, ...sessionData(session)}, undefined, {'Set-Cookie': cookie(sessionToken, Math.floor(sessionDuration / 1000))});
      }
      const session = currentSession(req);
      if (!session) {
        // A stale parallel request must not clear a cookie issued by a newer login.
        if (path.startsWith('/api/')) return reply(req, res, 401, {error: 'Bitte melde dich erneut an.', code: 'SESSION_REQUIRED'});
        return redirect(req, res, '/login');
      }
      if (path === '/api/auth/session' && isRead) return reply(req, res, 200, sessionData(session));
      if (path === '/api/auth/logout' && req.method === 'POST') {
        checkCSRF(req, session);
        sessions.delete(sessionKey(req));
        return reply(req, res, 200, {ok: true}, undefined, {'Set-Cookie': clearCookie()});
      }
      if (path === '/api/live/channels' && req.method === 'GET') return reply(req, res, 200, await channels());
      if (path === '/api/live/publish' && req.method === 'POST') {
        checkCSRF(req, session);
        const data = await readJSON(req);
        if (!ID.test(data.channel || '')) fail('Wähle einen gültigen Discord-Kanal.');
        // Validate the draft before any remote work; never silently ignore unsupported fields.
        const message = payload(data.item);
        if (data.edit) fail('Bearbeiten vorhandener Nachrichten wird in dieser Version nicht unterstützt.');
        if (!(await channels()).some(channel => channel.id === data.channel)) fail('Kanal gehört nicht zum konfigurierten Server.', 403);
        const result = await discord('/channels/' + data.channel + '/messages', 'POST', message);
        return reply(req, res, 200, {id: result.id, url: 'https://discord.com/channels/' + guild + '/' + data.channel + '/' + result.id});
      }
      if (!isRead) return reply(req, res, 405, {error: 'Methode nicht erlaubt.'}, undefined, {Allow: 'GET, HEAD'});
      if (path === '/' || path === '/studio.html' || path === '/compare.html') {
        const name = path === '/compare.html' ? 'compare.html' : 'studio.html';
        return reply(req, res, 200, liveHTML((await readAsset(name)).toString('utf8')), 'text/html; charset=utf-8');
      }
      if (PRIVATE_FILES.has(path)) {
        const [name, type] = PRIVATE_FILES.get(path);
        return reply(req, res, 200, await readAsset(name), type);
      }
      return reply(req, res, 404, {error: 'Nicht gefunden.'});
    } catch (error) {
      if (!res.headersSent) reply(req, res, error.status || 500, {error: error.status ? error.message : 'Interner Serverfehler.'});
      else res.end();
    }
  });
  server.requestTimeout = 30_000;
  server.headersTimeout = 15_000;
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = createApp();
  server.listen(Number(process.env.PORT || 3000), '0.0.0.0', () => console.log('Mod Studio is listening.'));
}
