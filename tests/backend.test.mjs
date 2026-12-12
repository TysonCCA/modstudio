import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createApp} from '../backend.mjs';
import {createMemoryRepository} from '../repository.mjs';

// Synthetic test credentials only. Every Discord call is replaced by a local stub.
const credentials = {username: 'creator', password: 'synthetic-only-passphrase'};
const env = {ADMIN_USER: credentials.username, ADMIN_PASSWORD: credentials.password};
async function setup(t, options = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'modstudio-auth-test-'));
  const files = {
    'login.html': '<!doctype html><html lang="de" data-runtime="preview"><body>Login</body></html>',
    'login.css': 'body { color: white; }',
    'login.js': '/* login */',
    'favicon.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
    'studio.html': '<!doctype html><html lang="de" data-runtime="preview"><body><a href="./index.html">Website</a><script src="./demo-api.js" defer></script><script src="./studio.js" defer></script></body></html>',
    'compare.html': '<html lang="de"><script src="./demo-api.js" defer></script><script src="./compare.js" defer></script></html>',
    'style.css': '/* studio */',
    'studio.js': '/* studio */',
    'live-api.js': '/* session adapter */',
    'demo-api.js': '/* local drafts */',
  };
  await Promise.all(Object.entries(files).map(([name, value]) => writeFile(join(directory, name), value)));
  const calls = [];
  const discordFetch = async (url, request) => {
    calls.push({url, request});
    if (url.endsWith('/channels')) return new Response(JSON.stringify([{id: '1581314690166947000', name: 'releases', type: 0}]));
    return new Response(JSON.stringify({id: '1581314690166947001'}));
  };
  const server = createApp({env, discordFetch, assetRoot: pathToFileURL(directory + '/'), ...options});
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await rm(directory, {recursive: true, force: true});
  });
  const request = (path, {json, cookie, csrf, headers = {}, ...init} = {}) => fetch(base + path, {
    redirect: 'manual',
    ...init,
    ...(json !== undefined ? {method: 'POST', body: JSON.stringify(json)} : {}),
    headers: {
      ...(json !== undefined ? {'Content-Type': 'application/json', Origin: base} : {}),
      ...(cookie ? {Cookie: cookie} : {}),
      ...(csrf ? {'X-CSRF-Token': csrf} : {}),
      ...headers,
    },
  });
  const login = async (priorCookie, headers) => {
    const response = await request('/api/auth/login', {json: credentials, cookie: priorCookie, headers});
    assert.equal(response.status, 200);
    const cookieHeader = response.headers.get('set-cookie');
    return {cookie: cookieHeader.split(';')[0], cookieHeader, ...(await response.json())};
  };
  return {request, login, calls, base};
}

test('login and its assets are public; studio/API requests require a session without browser Basic Auth', async t => {
  const app = await setup(t);
  const login = await app.request('/login');
  assert.equal(login.status, 200);
  assert.match(await login.text(), /data-runtime="live"/);
  assert.equal(login.headers.get('www-authenticate'), null);
  assert.equal(login.headers.get('cache-control'), 'no-store');
  assert.match(login.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  for (const path of ['/login.css', '/login.js', '/favicon.svg']) assert.equal((await app.request(path)).status, 200);
  const page = await app.request('/studio.html');
  assert.equal(page.status, 303);
  assert.equal(page.headers.get('location'), '/login');
  const api = await app.request('/api/auth/session');
  assert.equal(api.status, 401);
  assert.equal(api.headers.get('set-cookie'), null, 'A late unauthenticated response must not erase a newer session cookie');
  assert.equal((await api.json()).code, 'SESSION_REQUIRED');
  assert.equal((await app.request('/api/live/channels')).status, 401);
  assert.equal(app.calls.length, 0);
});

test('login creates an HttpOnly session and enables the studio while Discord is unconfigured', async t => {
  const app = await setup(t);
  const auth = await app.login();
  assert.equal(auth.user, 'creator');
  assert.equal(auth.authenticated, true);
  assert.equal(auth.capabilities.publish, false);
  assert.match(auth.cookieHeader, /HttpOnly/);
  assert.match(auth.cookieHeader, /SameSite=Lax/);
  assert.match(auth.cookieHeader, /Max-Age=43200/);
  assert.equal(auth.csrfToken.length, 43);
  assert.ok(auth.expiresAt > Date.now());
  const status = await app.request('/api/auth/session', {cookie: auth.cookie});
  assert.equal(status.status, 200);
  assert.equal((await status.json()).csrfToken, auth.csrfToken);
  const page = await app.request('/studio.html', {cookie: auth.cookie});
  const html = await page.text();
  assert.equal(page.status, 200);
  assert.match(html, /data-runtime="live"/);
  assert.match(html, /demo-api\.js.*live-api\.js.*studio\.js/);
  assert.match(html, /https:\/\/tysoncca\.github\.io\/modstudio\//);
  const compare = await app.request('/compare.html', {cookie: auth.cookie});
  assert.match(await compare.text(), /data-runtime="live"/);
  assert.equal((await app.request('/api/live/channels', {cookie: auth.cookie})).status, 503);
  assert.equal(app.calls.length, 0);
});

test('Render uses a host-only Secure session cookie and its configured origin', async t => {
  const origin = 'https://modstudio.example';
  const app = await setup(t, {env: {...env, RENDER: 'true', RENDER_EXTERNAL_URL: origin}});
  const auth = await app.login(undefined, {Origin: origin});
  assert.match(auth.cookieHeader, /^__Host-modstudio_session=/);
  assert.match(auth.cookieHeader, /; Secure/);
  assert.doesNotMatch(auth.cookieHeader, /Domain=/);
  const response = await app.request('/api/auth/logout', {method: 'POST', cookie: auth.cookie, csrf: auth.csrfToken, headers: {Origin: origin}});
  assert.equal(response.status, 200);
  assert.match(response.headers.get('set-cookie'), /Max-Age=0.*Secure/);
});

test('invalid credentials and cross-origin logins do not create a session', async t => {
  const app = await setup(t);
  const wrong = await app.request('/api/auth/login', {json: {...credentials, password: 'incorrect'}});
  assert.equal(wrong.status, 401);
  assert.equal(wrong.headers.get('set-cookie'), null);
  assert.equal(wrong.headers.get('www-authenticate'), null);
  const origin = await app.request('/api/auth/login', {json: credentials, headers: {Origin: 'https://unrelated.example'}});
  assert.equal(origin.status, 403);
  const crossSite = await app.request('/api/auth/login', {json: credentials, headers: {'Sec-Fetch-Site': 'cross-site'}});
  assert.equal(crossSite.status, 403);
  const nonJSON = await app.request('/api/auth/login', {method: 'POST', body: 'username=creator&password=x', headers: {'Content-Type': 'application/x-www-form-urlencoded'}});
  assert.equal(nonJSON.status, 415);
});

test('mutating routes require CSRF and a matching origin; logout revokes the session', async t => {
  const app = await setup(t);
  const auth = await app.login();
  const missing = await app.request('/api/auth/logout', {method: 'POST', cookie: auth.cookie});
  assert.equal(missing.status, 403);
  const wrong = await app.request('/api/auth/logout', {method: 'POST', cookie: auth.cookie, csrf: 'incorrect'});
  assert.equal(wrong.status, 403);
  const origin = await app.request('/api/auth/logout', {method: 'POST', cookie: auth.cookie, csrf: auth.csrfToken, headers: {Origin: 'https://unrelated.example'}});
  assert.equal(origin.status, 403);
  const logout = await app.request('/api/auth/logout', {method: 'POST', cookie: auth.cookie, csrf: auth.csrfToken, headers: {Origin: app.base}});
  assert.equal(logout.status, 200);
  assert.match(logout.headers.get('set-cookie'), /Max-Age=0/);
  assert.equal((await app.request('/api/auth/session', {cookie: auth.cookie})).status, 401);
});

test('sessions expire after the configured lifetime and renewed logins revoke the former cookie', async t => {
  let now = Date.now();
  const app = await setup(t, {clock: () => now, sessionDuration: 1000});
  const first = await app.login();
  const second = await app.login(first.cookie);
  assert.notEqual(first.cookie, second.cookie);
  assert.notEqual(first.csrfToken, second.csrfToken);
  assert.equal((await app.request('/api/auth/session', {cookie: first.cookie})).status, 401);
  assert.equal((await app.request('/api/auth/session', {cookie: second.cookie})).status, 200);
  now += 1001;
  assert.equal((await app.request('/api/auth/session', {cookie: second.cookie})).status, 401);
});

test('failed login attempts are rate-limited with a bounded retry window', async t => {
  let now = Date.now();
  const app = await setup(t, {clock: () => now});
  for (let count = 0; count < 10; count++) {
    const response = await app.request('/api/auth/login', {json: {...credentials, password: 'incorrect'}});
    assert.equal(response.status, 401);
    await response.json();
  }
  const limited = await app.request('/api/auth/login', {json: credentials});
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get('retry-after'), '60');
  now += 60_001;
  const auth = await app.login();
  assert.equal(auth.ok, true);
});

test('unconfigured admin still gets the login design with a useful unavailable status', async t => {
  const app = await setup(t, {env: {}});
  assert.equal((await app.request('/login')).status, 200);
  assert.deepEqual(await (await app.request('/api/auth/status')).json(), {ready: false});
  assert.equal((await app.request('/api/auth/login', {json: credentials})).status, 503);
});

test('authenticated publishing retains guild scope and suppresses mentions using only a stub transport', async t => {
  const app = await setup(t, {repository:createMemoryRepository(),bot:{status:async()=>({state:'ready',readyForPublish:true,bot:{id:'1581314690166947002'},guild:{id:'1580091665119580000'},channels:[{id:'1581314690166947000',name:'releases',sendable:true}]}),stop:async()=>{}},env: {...env, DISCORD_APPLICATION_ID:'1581314690166947002',DISCORD_GUILD_ID: '1580091665119580000', DISCORD_BOT_TOKEN: 'synthetic-discord-token-not-a-real-secret'}});
  const auth = await app.login();
  const draft=await (await app.request('/api/items',{json:{title:'Preview release',description:'A controlled local test @everyone',blocks:[{type:'text',content:'Details'}]},cookie:auth.cookie,csrf:auth.csrfToken})).json();
  const data = {channel: '1581314690166947000', id:draft.id};
  assert.equal((await app.request('/api/live/publish', {json: data, cookie: auth.cookie})).status, 403);
  assert.equal(app.calls.length, 0);
  const response = await app.request('/api/live/publish', {json: data, cookie: auth.cookie, csrf: auth.csrfToken});
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.match(result.url, /^https:\/\/discord\.com\/channels\/1580091665119580000\//);
  assert.equal(app.calls.length, 1);
  assert.equal(app.calls[0].request.method, 'POST');
  const payload = JSON.parse(app.calls[0].request.body);
  assert.deepEqual(payload.allowed_mentions, {parse: []});
  assert.equal(payload.flags, 32768);
  assert.equal((await app.request('/api/live/publish', {json: {...data, channel: '1581314690166947999'}, cookie: auth.cookie, csrf: auth.csrfToken})).status, 403);
  assert.equal(app.calls.filter(call => call.request.method === 'POST').length, 1);
});

test('unsupported roles and oversized component content fail before a Discord request', async t => {
  const app = await setup(t,{repository:createMemoryRepository()});
  const auth = await app.login();
  for (const item of [{title: 'Exclusive', role: '1581314690166947000'}, {title: 'Too many', blocks: Array.from({length: 13}, () => ({type: 'divider'}))}]) {
    const saved=await app.request('/api/items',{json:item,cookie:auth.cookie,csrf:auth.csrfToken});
    if(item.blocks){assert.equal(saved.status,400);continue;}
    const draft=await saved.json();
    const response = await app.request('/api/live/publish', {json: {channel: '1581314690166947000', id:draft.id}, cookie: auth.cookie, csrf: auth.csrfToken});
    assert.equal(response.status, 400);
  }
  assert.equal(app.calls.length, 0);
});


test('oversized and malformed login bodies get clear errors without creating sessions', async t => {
  const app = await setup(t);
  const oversized = await app.request('/api/auth/login', {json: {...credentials, password: 'x'.repeat(5000)}});
  assert.equal(oversized.status, 413);
  const malformed = await app.request('/api/auth/login', {method: 'POST', body: '{invalid', headers: {'Content-Type': 'application/json'}});
  assert.equal(malformed.status, 400);
  assert.equal((await app.request('/api/auth/session')).status, 401);
});
