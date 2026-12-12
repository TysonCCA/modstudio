import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {createHash, randomBytes, timingSafeEqual} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {createNeonRepository} from './repository.mjs';
import {createS3Storage, hasStorageConfig, disposition} from './object-storage.mjs';
import {createDiscordBot} from './discord-bot.mjs';
import {resolveUploadLimit, validateUploadSize, MAX_ATTACHMENTS, IMAGE_TYPES, UUID, uploadRecord, validatePrefix, assetView, normalizeItem, normalizeSettings, publicItem, referencedAssetIds} from './workspace.mjs';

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

function integrationFailure(area,error){
  const clean=value=>String(value||'').replace(/[^a-zA-Z0-9_-]/g,'').slice(0,64);
  console.error('Mod Studio integration failure',{area,name:clean(error?.name),code:clean(error?.code),status:Number(error?.$metadata?.httpStatusCode||error?.status)||null});
}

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
  if (Array.isArray(item.attachments) && item.attachments.length) {
    const links=item.attachments.map(asset=>{const target=safeURL(asset.url);const name=str(asset.name,160).replace(/[\[\]()*_`]/g,'');return target?'• ['+name+']('+target+')':'';}).filter(Boolean);
    if(links.length)addText('### Dateien\n'+links.join('\n'));
  }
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
  ['/site.css', ['site.css', 'text/css; charset=utf-8']],
  ['/site.js', ['site.js', 'text/javascript; charset=utf-8']],
  ['/compare.js', ['compare.js', 'text/javascript; charset=utf-8']],
  ['/catalog.json', ['catalog.json', 'application/json; charset=utf-8']],
]);
const PRIVATE_FILES = new Map([
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/studio.js', ['studio.js', 'text/javascript; charset=utf-8']],
  ['/advanced.js', ['advanced.js', 'text/javascript; charset=utf-8']],
  ['/compare.js', ['compare.js', 'text/javascript; charset=utf-8']],
  ['/catalog-export.js', ['catalog-export.js', 'text/javascript; charset=utf-8']],
  ['/demo-api.js', ['demo-api.js', 'text/javascript; charset=utf-8']],
  ['/live-api.js', ['live-api.js', 'text/javascript; charset=utf-8']],
  ['/uploads.js', ['uploads.js', 'text/javascript; charset=utf-8']],
]);

// Dependency injection keeps auth checks testable without secrets or a live Discord request.
export function createApp({env = process.env, clock = Date.now, discordFetch = globalThis.fetch, assetRoot = ROOT, sessionDuration = SESSION_DURATION, repository: injectedRepository, objectStorage: injectedStorage, bot: injectedBot} = {}) {
  const maxUploadBytes = resolveUploadLimit(env.MAX_UPLOAD_BYTES);
  const guild = env.DISCORD_GUILD_ID || '';
  const token = env.DISCORD_BOT_TOKEN || '';
  const password = env.ADMIN_PASSWORD || '';
  const username = env.ADMIN_USER || 'admin';
  const authReady = password.length >= 16 && username.length > 0;
  const applicationId=env.DISCORD_APPLICATION_ID||'';
  const publisherReady = ID.test(guild) && ID.test(applicationId) && token.length > 30;
  const persistenceConfigured = Boolean(injectedRepository || env.DATABASE_URL);
  const uploadConfigured = persistenceConfigured && Boolean(injectedStorage || hasStorageConfig(env));
  const bot = injectedBot || createDiscordBot({env, fetchImpl: discordFetch});
  let repositoryPromise, storagePromise;
  async function repository() {
    if (!persistenceConfigured) fail('Der dauerhafte Workspace-Speicher ist noch nicht eingerichtet.', 503);
    try { return await (repositoryPromise ||= Promise.resolve(injectedRepository || createNeonRepository(env.DATABASE_URL, env.DATABASE_URL_UNPOOLED || env.DATABASE_URL))); }
    catch (error) { integrationFailure('database-init',error);repositoryPromise=null; fail('Der Workspace-Speicher ist momentan nicht erreichbar. Deine Änderung wurde nicht bestätigt.',503); }
  }
  async function storage() {
    if (!uploadConfigured) fail('Der Dateispeicher ist noch nicht eingerichtet.',503);
    try { return await (storagePromise ||= Promise.resolve(injectedStorage || createS3Storage(env))); }
    catch (error) { integrationFailure('storage-init',error);storagePromise=null; fail('Der Dateispeicher ist momentan nicht erreichbar. Bitte versuche es erneut.',503); }
  }
  const canonicalOrigin = req => new URL(env.PUBLIC_ORIGIN || env.RENDER_EXTERNAL_URL || `http://${req.headers.host}`).origin;
  const catalogOrigin = new URL(env.CATALOG_ORIGIN || 'https://tysoncca.github.io').origin;
  const publicCors = req => req.headers.origin === catalogOrigin ? {'Access-Control-Allow-Origin':catalogOrigin,'Access-Control-Allow-Methods':'GET, HEAD, OPTIONS','Access-Control-Allow-Headers':'Accept','Vary':'Origin'} : {};
  const log = (repo,action,detail) => { void repo.audit(action,detail).catch(()=>{}); };
  let storageOrigin='';try{storageOrigin=env.AWS_ENDPOINT_URL_S3?new URL(env.AWS_ENDPOINT_URL_S3).origin:'';}catch{}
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
    'Content-Security-Policy': `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' https: data: blob:; connect-src 'self' ${storageOrigin}; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`,
    ...(secure ? {'Strict-Transport-Security': 'max-age=31536000'} : {}),
  };
  const reply = (req, res, status, data, type = 'application/json; charset=utf-8', extra = {}) => {
    res.writeHead(status, {...securityHeaders, 'Content-Type': type, ...extra});
    res.end(req.method === 'HEAD' ? undefined : Buffer.isBuffer(data) ? data : type.startsWith('application/json') ? JSON.stringify(data) : data);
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
  const sessionData = session => ({authenticated: true, user: username, csrfToken: session.csrfToken, expiresAt: session.expiresAt, capabilities: {publish: publisherReady, persistence: persistenceConfigured, uploads: uploadConfigured}});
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
    const verified=await bot.status({force:true});
    if(verified.state!=='ready'||verified.readyForPublish!==true){
      const status=verified.state==='invalid_token'?502:['not_installed','missing_permissions'].includes(verified.state)?403:verified.state==='application_mismatch'?409:503;
      fail(verified.detail||'Die Bot-Verbindung ist noch nicht zum Veröffentlichen bereit.',status);
    }
    if(!ID.test(applicationId)||verified.bot?.id!==applicationId||verified.guild?.id!==guild)fail('Die Bot-Anwendung oder der Server passt nicht zur Mod-Studio-Konfiguration.',409);
    return (Array.isArray(verified.channels)?verified.channels:[]).filter(channel=>channel.sendable===true).map(channel=>({id:channel.id,name:channel.name}));
  }
  const readAsset = name => readFile(new URL(name, assetRoot));
  function liveHTML(html) {
    html = html.replace(/<html([^>]*)>/i, (_match, attrs) => `<html${attrs.replace(/\sdata-runtime="[^"]*"/i, '')} data-runtime="live">`);
    if (!html.includes('src="./live-api.js"')) html = html.replace(/(<script\s+src="\.\/demo-api\.js"[^>]*><\/script>)/, '$1<script src="./live-api.js" defer></script>');
    return html.replaceAll('href="./index.html"', 'href="https://tysoncca.github.io/modstudio/"');
  }
  const server = http.createServer(async (req, res) => {
    let corsHeaders={};
    try {
      cleanup();
      const path = new URL(req.url, 'http://localhost').pathname;
      const isRead = req.method === 'GET' || req.method === 'HEAD';
      if (path === '/health' && isRead) return reply(req, res, 200, {ok: true, configured: authReady && publisherReady, persistence:persistenceConfigured, uploads:uploadConfigured});
      if (path === '/api/auth/status' && isRead) return reply(req, res, 200, {ready: authReady});
      if (['/api/catalog','/api/public','/api/branding'].includes(path)) {
        corsHeaders=publicCors(req);
        if(req.method==='OPTIONS')return reply(req,res,204,'','text/plain',corsHeaders);
        if(!isRead)return reply(req,res,405,{error:'Methode nicht erlaubt.'},undefined,{...corsHeaders,Allow:'GET, HEAD, OPTIONS'});
        const repo=await repository();
        if(path==='/api/branding'){const settings=await repo.getSettings();return reply(req,res,200,{brand:settings.brand,tagline:settings.tagline,accent:settings.accent},undefined,corsHeaders);}
        const mods=(await repo.listItems()).map(publicItem).filter(Boolean);
        const updatedAt=mods.reduce((latest,item)=>item.updatedAt>latest?item.updatedAt:latest,'1970-01-01T00:00:00.000Z');
        return reply(req,res,200,path==='/api/catalog'?{mods,updatedAt}:mods,undefined,corsHeaders);
      }
      if(path==='/compare.html'&&isRead)return reply(req,res,200,liveHTML((await readAsset('compare.html')).toString('utf8')),'text/html; charset=utf-8');
      if(path.startsWith('/files/')&&isRead){
        const id=path.slice('/files/'.length);if(!UUID.test(id))return reply(req,res,404,{error:'Datei nicht gefunden.'});
        const repo=await repository(),asset=await repo.getAsset(id);
        if(!asset||asset.status!=='ready'||(!currentSession(req)&&!await repo.isAssetPublic(id)))return reply(req,res,404,{error:'Datei nicht gefunden.'});
        // HEAD metadata is served here: a GET-presigned URL cannot authorize a HEAD request.
        if(req.method==='HEAD')return reply(req,res,200,'',asset.mime,{'Content-Length':String(asset.size),'Content-Disposition':disposition(asset)});
        let destination;try{destination=await (await storage()).signDownload(asset);}catch(error){if(error.status)throw error;fail('Die Datei kann gerade nicht geladen werden.',503);}
        return reply(req,res,302,'','text/plain; charset=utf-8',{Location:destination});
      }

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
      if (path === '/api/bot/status' && isRead) return reply(req,res,200,await bot.status());
      if (path === '/api/bot/invite' && isRead) return reply(req,res,200,bot.invite());
      if ((path === '/api/live/channels'||path==='/api/channels') && req.method === 'GET') return reply(req, res, 200, await channels());
      if (path === '/api/uploads/config' && isRead) {
        if(uploadConfigured)await storage();
        return reply(req,res,200,{enabled:uploadConfigured,maxBytes:maxUploadBytes,maxAttachments:MAX_ATTACHMENTS,imageTypes:IMAGE_TYPES,fileTypes:'any'});
      }
      if(path==='/api/assets'&&isRead){const repo=await repository();return reply(req,res,200,(await repo.listAssets()).map(asset=>assetView(asset,canonicalOrigin(req))));}
      if(path==='/api/uploads/init'&&req.method==='POST'){
        checkCSRF(req,session);const data=await readJSON(req),repo=await repository(),store=await storage();
        if((await repo.listAssets()).filter(asset=>asset.status==='pending').length>=30)fail('Es gibt bereits 30 offene Uploads. Entferne zuerst unvollständige Dateien aus deiner Mediathek.',409);
        const asset=uploadRecord(data,canonicalOrigin(req),clock(),maxUploadBytes);
        let upload;try{upload=await store.signUpload(asset);}catch{fail('Der Upload konnte nicht vorbereitet werden. Bitte erneut versuchen.',503);}
        await repo.createAsset(asset);
        return reply(req,res,201,{asset:assetView(asset,canonicalOrigin(req)),upload,maxBytes:maxUploadBytes});
      }
      if(path==='/api/uploads/complete'&&req.method==='POST'){
        checkCSRF(req,session);const data=await readJSON(req);if(!UUID.test(data.id||''))fail('Ungültige Datei-ID.');
        const repo=await repository(),store=await storage(),asset=await repo.getAsset(data.id);
        if(!asset)fail('Upload nicht gefunden.',404);
        if(asset.status==='ready')return reply(req,res,200,{asset:assetView(asset,canonicalOrigin(req))});
        let details,prefix;
        try{details=await store.inspect(asset.uploadKey);prefix=await store.prefix(asset.uploadKey);}catch{fail('Der Upload ist noch nicht vollständig angekommen. Warte kurz oder lade die Datei erneut hoch.',409);}
        if(details.size!==asset.size)fail('Die hochgeladene Dateigröße stimmt nicht überein. Bitte lade die Datei erneut hoch.',413);
        validateUploadSize(details.size,maxUploadBytes);
        if(details.mime!==asset.mime)fail('Der Dateityp stimmt nicht mit dem vorbereiteten Upload überein.',415);
        validatePrefix(asset,prefix);
        try{await store.promote(asset,details.etag);const final=await store.inspect(asset.key);if(final.size!==asset.size||final.mime!==asset.mime)throw Error('Copy mismatch');}catch{fail('Die Datei konnte noch nicht endgültig gespeichert werden. Bitte Abschluss erneut versuchen.',503);}
        const ready=await repo.readyAsset({...asset,status:'ready',etag:details.etag,completedAt:new Date(clock()).toISOString()});
        if(!ready)fail('Upload wurde während des Speicherns entfernt.',409);
        try{await store.delete(asset.uploadKey);}catch{/* Immutable final file is valid; a stale staging key is never served. */}
        log(repo,'Datei hochgeladen',ready.name);
        return reply(req,res,200,{asset:assetView(ready,canonicalOrigin(req))});
      }
      if(path==='/api/uploads/delete'&&req.method==='POST'){
        checkCSRF(req,session);const data=await readJSON(req);if(!UUID.test(data.id||''))fail('Ungültige Datei-ID.');
        const repo=await repository(),store=await storage();if(!await repo.getAsset(data.id))fail('Datei nicht gefunden.',404);
        const removed=await repo.deleteAsset(data.id);if(!removed)fail('Diese Datei wird noch in einem Entwurf oder einer Discord-Nachricht verwendet. Entferne zuerst die Verknüpfung.',409);
        let cleanupPending=false;for(const key of [removed.key,removed.uploadKey])try{await store.delete(key);}catch{cleanupPending=true;}
        log(repo,'Datei entfernt',removed.name);return reply(req,res,200,{ok:true,cleanupPending});
      }
      if(path==='/api/items'&&isRead)return reply(req,res,200,await (await repository()).listItems());
      if(path.startsWith('/api/items/')&&isRead){const id=path.slice(11);if(!UUID.test(id))fail('Entwurf nicht gefunden.',404);const item=await (await repository()).getItem(id);if(!item)fail('Entwurf nicht gefunden.',404);return reply(req,res,200,item);}
      if(path==='/api/items'&&req.method==='POST'){
        checkCSRF(req,session);const data=await readJSON(req),repo=await repository();
        if(data.id&&!UUID.test(data.id))fail('Ungültige Entwurf-ID.');
        const previous=data.id?await repo.getItem(data.id):null;
        const normalized=await normalizeItem(data,previous,repo,canonicalOrigin(req),clock());
        const item=await repo.saveItem(normalized.item,normalized.assetIds);log(repo,'Entwurf gespeichert',item.title);
        return reply(req,res,200,item);
      }
      if(path==='/api/studio/delete'&&req.method==='POST'){
        checkCSRF(req,session);const data=await readJSON(req);if(!UUID.test(data.id||''))fail('Ungültige Entwurf-ID.');
        const repo=await repository(),removed=await repo.deleteItem(data.id);if(!removed)fail('Entwurf nicht gefunden.',404);
        log(repo,'Entwurf gelöscht',removed.title);return reply(req,res,200,{ok:true});
      }
      if(path==='/api/studio/duplicate'&&req.method==='POST'){
        checkCSRF(req,session);const data=await readJSON(req);if(!UUID.test(data.id||''))fail('Ungültige Entwurf-ID.');
        const repo=await repository(),source=await repo.getItem(data.id);if(!source)fail('Entwurf nicht gefunden.',404);
        const normalized=await normalizeItem({...source,id:'',title:source.title+' (Kopie)',published:false},null,repo,canonicalOrigin(req),clock());
        const item=await repo.saveItem(normalized.item,normalized.assetIds);log(repo,'Entwurf dupliziert',source.title);return reply(req,res,200,item);
      }
      if(path==='/api/studio/settings'&&(isRead||req.method==='POST')){
        const repo=await repository();if(isRead)return reply(req,res,200,await repo.getSettings());
        checkCSRF(req,session);const data=await readJSON(req),settings=normalizeSettings(data,await repo.getSettings());
        await repo.saveSettings(settings);log(repo,'Design gespeichert',settings.brand);return reply(req,res,200,settings);
      }
      if(path==='/api/studio/state'&&isRead){
        const repo=await repository(),[settings,audit,items,assets]=await Promise.all([repo.getSettings(),repo.getAudit(),repo.listItems(),repo.listAssets()]);
        return reply(req,res,200,{settings,audit,stats:{},jobs:[],tickets:[],persistent:true,configured:{'Discord backend':publisherReady,'Durable storage':persistenceConfigured,'Uploads':uploadConfigured},session:{user:username,expiresAt:session.expiresAt},counts:{items:items.length,assets:assets.length}});
      }
      if(path==='/api/studio/export'&&(isRead||req.method==='POST')){
        if(req.method==='POST')checkCSRF(req,session);const repo=await repository(),[settings,items,assets,audit]=await Promise.all([repo.getSettings(),repo.listItems(),repo.listAssets(),repo.getAudit()]);
        return reply(req,res,200,{version:3,exportedAt:new Date(clock()).toISOString(),settings,items,assets:assets.map(asset=>assetView(asset,canonicalOrigin(req))),audit});
      }
      if ((path === '/api/live/publish'||path==='/api/publish') && req.method === 'POST') {
        checkCSRF(req, session);const data = await readJSON(req);
        if (!ID.test(data.channel || '')) fail('Wähle einen gültigen Discord-Kanal.');
        if(!UUID.test(data.id||''))fail('Speichere den Entwurf vor dem Veröffentlichen.');
        const repo=await repository(),item=await repo.getItem(data.id);if(!item)fail('Entwurf nicht gefunden.',404);
        const message = payload(item);
        if (data.edit) fail('Bearbeiten vorhandener Nachrichten wird in dieser Version nicht unterstützt.');
        if (!(await channels()).some(channel => channel.id === data.channel)) fail('Kanal gehört nicht zum konfigurierten Server.', 403);
        const ids=referencedAssetIds(item,canonicalOrigin(req)),grantId=makeToken();
        // Discord must be able to fetch referenced media while validating the message.
        await repo.grantAssets(ids,grantId,new Date(clock()+15*60*1000).toISOString());
        let result;try{result=await discord('/channels/'+data.channel+'/messages','POST',message);}catch(error){try{await repo.revokeGrant(grantId);}catch{}throw error;}
        let warning='';
        if(ids.length)for(let attempt=0;attempt<3;attempt++){
          try{await repo.confirmGrant(grantId,result.id);break;}catch(error){
            const retryable=!error.code||/^08/.test(error.code)||['57P01','57P02','57P03','53300','40001','40P01'].includes(error.code);
            if(retryable&&attempt<2){await delay(150*(attempt+1));continue;}
            warning='Die Nachricht wurde gesendet. Die dauerhafte Freigabe ihrer Dateien konnte noch nicht bestätigt werden. Bitte nicht erneut senden; prüfe die Dateifreigabe im Workspace.';break;
          }
        }
        log(repo,'Discord-Nachricht veröffentlicht',item.title);
        return reply(req,res,200,{id:result.id,url:'https://discord.com/channels/'+guild+'/'+data.channel+'/'+result.id,...(warning?{warning}: {})});
      }
      if (!isRead) return reply(req, res, 405, {error: 'Methode nicht erlaubt.'}, undefined, {Allow: 'GET, HEAD'});
      if (path === '/' || path === '/studio.html') {
        const name = 'studio.html';
        return reply(req, res, 200, liveHTML((await readAsset(name)).toString('utf8')), 'text/html; charset=utf-8');
      }
      if (PRIVATE_FILES.has(path)) {
        const [name, type] = PRIVATE_FILES.get(path);
        return reply(req, res, 200, await readAsset(name), type);
      }
      return reply(req, res, 404, {error: 'Nicht gefunden.'});
    } catch (error) {
      if(!error.status)integrationFailure('request',error);
      if (!res.headersSent) reply(req, res, error.status || 500, {error: error.status ? error.message : 'Die Änderung konnte nicht bestätigt werden. Bitte lade den aktuellen Stand neu.'},undefined,corsHeaders);
      else res.end();
    }
  });
  server.bot = bot;
  server.once('close', () => { void bot.stop(); });
  server.requestTimeout = 30_000;
  server.headersTimeout = 15_000;
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = createApp();
  server.listen(Number(process.env.PORT || 3000), '0.0.0.0', () => { console.log('Mod Studio is listening.'); void server.bot.start(); });
}
