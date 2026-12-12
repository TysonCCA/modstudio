import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {BOT_PERMISSIONS, makeBotInvite, channelPermissions, createDiscordBot, handleModStudioInteraction} from '../discord-bot.mjs';

const guildId = '1580091665119580312', applicationId = '1581314690166947912';
const env = {DISCORD_GUILD_ID: guildId, DISCORD_APPLICATION_ID: applicationId, DISCORD_BOT_TOKEN: 'test-secret-that-must-never-be-returned-1234567'};
const guild = {id: guildId, name: 'Test server', roles: [{id: guildId, permissions: BOT_PERMISSIONS}]};
const member = {user: {id: applicationId}, roles: []};
const channel = {id: '1581314690166947913', name: 'mods', type: 0, permission_overwrites: []};
const response = (data, status = 200) => ({ok: status >= 200 && status < 300, status, json: async () => data});
function fetcher(overrides = {}, calls = []) {
  return async (url, options) => {
    calls.push({url, method: options?.method || 'GET'});
    const path = new URL(url).pathname.replace('/api/v10', '');
    if (path in overrides) return overrides[path];
    if (path === '/users/@me') return response({id: applicationId, username: 'Mod-Studio', bot: true});
    if (path === '/guilds/' + guildId) return response(guild);
    if (path.endsWith('/members/' + applicationId)) return response(member);
    if (path.endsWith('/channels')) return response([channel]);
    throw new Error('Unexpected Discord API route: ' + path);
  };
}

test('invite is scoped to the supplied server and never requests Administrator', () => {
  const url = new URL(makeBotInvite(applicationId, guildId));
  assert.equal(url.origin, 'https://discord.com');
  assert.equal(url.searchParams.get('guild_id'), guildId);
  assert.equal(url.searchParams.get('disable_guild_select'), 'true');
  assert.equal(url.searchParams.get('scope'), 'bot applications.commands');
  assert.equal(BigInt(url.searchParams.get('permissions')) & 8n, 0n);
  assert.equal(makeBotInvite('bad', guildId), '');
});

test('channel permissions apply everyone, aggregated roles and member overwrites in Discord order', () => {
  const rolesGuild = {...guild, roles: [...guild.roles, {id: 'role-a', permissions: '0'}, {id: 'role-b', permissions: '0'}]};
  const who = {...member, roles: ['role-a', 'role-b']};
  const denied = {...channel, permission_overwrites: [{id: guildId, type: 0, deny: '2048', allow: '0'}]};
  assert.equal(channelPermissions(rolesGuild, who, denied).sendable, false);
  const restored = {...denied, permission_overwrites: [...denied.permission_overwrites, {id: 'role-a', type: 0, deny: '2048', allow: '0'}, {id: 'role-b', type: 0, deny: '0', allow: '2048'}]};
  assert.equal(channelPermissions(rolesGuild, who, restored).sendable, true);
  restored.permission_overwrites.push({id: applicationId, type: 1, deny: '1024', allow: '0'});
  assert.deepEqual(channelPermissions(rolesGuild, who, restored).missingPermissions, ['Kanal ansehen']);
  assert.equal(channelPermissions({...guild, roles: [{id: guildId, permissions: '8'}]}, member, restored).sendable, true);
});

test('status verifies identity, membership and permissions with read-only requests, caches and never returns secrets', async () => {
  const calls = [];
  const bot = createDiscordBot({env, fetchImpl: fetcher({}, calls)});
  const status = await bot.status();
  assert.equal(status.state, 'ready');
  assert.equal(status.readyForPublish, true);
  assert.equal(status.gateway.connected, false);
  assert.equal(status.channels[0].sendable, true);
  assert.equal(JSON.stringify(status).includes(env.DISCORD_BOT_TOKEN), false);
  await bot.status();
  assert.equal(calls.length, 4);
  assert.ok(calls.every(call => call.method === 'GET'));
});

test('invalid token and wrong application fail closed without gateway login attempts', async () => {
  let factoryCalls = 0;
  const denied = createDiscordBot({env, fetchImpl: fetcher({'/users/@me': response({}, 401)}), clientFactory: async () => {factoryCalls++;}});
  assert.equal((await denied.status()).state, 'invalid_token');
  await denied.start();
  assert.equal(factoryCalls, 0);
  assert.equal(denied.snapshot().state, 'blocked');
  const wrong = createDiscordBot({env, fetchImpl: fetcher({'/users/@me': response({id: '12345678901234567', bot: true})})});
  assert.equal((await wrong.status()).state, 'application_mismatch');
});

test('absent guild and insufficient channel permissions remain distinguishable', async () => {
  const absent = createDiscordBot({env, fetchImpl: fetcher({['/guilds/' + guildId]: response({}, 403)})});
  assert.equal((await absent.status()).state, 'not_installed');
  const restricted = {...channel, permission_overwrites: [{id: guildId, type: 0, deny: '2048', allow: '0'}]};
  const limited = createDiscordBot({env, fetchImpl: fetcher({['/guilds/' + guildId + '/channels']: response([restricted])})});
  assert.equal((await limited.status()).state, 'missing_permissions');
  assert.equal((await limited.status()).readyForPublish, false);
});

test('gateway setup registers only its own command and replies only to configured guild interactions', async () => {
  const commands = [], replies = [];
  const client = new EventEmitter();
  let ready = false, destroyed = false;
  client.isReady = () => ready;
  client.guilds = {cache: new Map([[guildId, {commands: {create: async command => {commands.push(command);}}}]])};
  client.login = async () => {ready = true; client.emit('clientReady');};
  client.destroy = async () => {destroyed = true;};
  const bot = createDiscordBot({env, fetchImpl: fetcher(), clientFactory: async () => client});
  await bot.start();
  assert.equal(bot.snapshot().connected, true);
  assert.equal(commands.length, 1);
  assert.equal(commands[0].name, 'modstudio');
  const interaction = {isChatInputCommand: () => true, commandName: 'modstudio', guildId, options: {getSubcommand: () => 'mods'}, reply: async payload => replies.push(payload)};
  await handleModStudioInteraction(interaction, {guildId, siteUrl: 'https://tysoncca.github.io/modstudio/', connected: true});
  assert.equal(replies[0].flags, 64);
  assert.deepEqual(replies[0].allowedMentions, {parse: []});
  await handleModStudioInteraction({...interaction, guildId: '12345678901234567'}, {guildId, siteUrl: 'https://tysoncca.github.io/modstudio/', connected: true});
  assert.match(replies[1].content, /anderen/);
  await bot.stop();
  assert.equal(destroyed, true);
  assert.equal(bot.snapshot().connected, false);
});

function gatewayClient({register = async () => {}} = {}) {
  const client = new EventEmitter();
  client.logins = 0;
  client.destroyed = 0;
  let ready = false;
  client.isReady = () => ready;
  client.guilds = {cache: new Map([[guildId, {commands: {create: register}}]])};
  client.login = async () => {client.logins++; ready = true; client.emit('clientReady');};
  client.destroy = async () => {client.destroyed++; ready = false;};
  return client;
}
async function waitFor(check) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (check()) return;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.fail('Expected state transition did not occur');
}

test('temporary identity outage retries instead of permanently blocking a valid bot', async t => {
  const normal = fetcher();
  let failed = false, factoryCalls = 0;
  const client = gatewayClient();
  const bot = createDiscordBot({env, retryDelay: 5, fetchImpl: async (url, options) => {
    if (!failed && url.endsWith('/users/@me')) {failed = true; throw new Error('Temporary outage');}
    return normal(url, options);
  }, clientFactory: async () => {factoryCalls++; return client;}});
  t.after(() => bot.stop());
  await bot.start();
  assert.equal(bot.snapshot().state, 'retrying');
  assert.equal(factoryCalls, 0);
  await waitFor(() => bot.snapshot().connected);
  assert.equal(factoryCalls, 1);
  assert.equal(client.logins, 1);
});

test('stop while the identity probe is pending cannot start a gateway afterwards', async () => {
  let release, factoryCalls = 0;
  const gate = new Promise(resolve => {release = resolve;});
  const normal = fetcher();
  const bot = createDiscordBot({env, fetchImpl: async (url, options) => {
    if (url.endsWith('/users/@me')) await gate;
    return normal(url, options);
  }, clientFactory: async () => {factoryCalls++; return gatewayClient();}});
  const starting = bot.start();
  await bot.stop();
  release();
  await starting;
  assert.equal(factoryCalls, 0);
  assert.equal(bot.snapshot().state, 'stopped');
  assert.equal(bot.snapshot().connected, false);
});

test('stop during client creation destroys the late client before login', async () => {
  let release, entered;
  const gate = new Promise(resolve => {release = resolve;});
  const factoryStarted = new Promise(resolve => {entered = resolve;});
  const client = gatewayClient();
  const bot = createDiscordBot({env, fetchImpl: fetcher(), clientFactory: async () => {
    entered(); await gate; return client;
  }});
  const starting = bot.start();
  await factoryStarted;
  await bot.stop();
  release();
  await starting;
  assert.equal(client.logins, 0);
  assert.equal(client.destroyed, 1);
  assert.equal(bot.snapshot().state, 'stopped');
});

test('start during a Discord.js reconnect keeps one client and ignores late events after stop', async () => {
  let factoryCalls = 0, registrations = 0;
  const client = gatewayClient({register: async () => {registrations++;}});
  const bot = createDiscordBot({env, fetchImpl: fetcher(), clientFactory: async () => {factoryCalls++; return client;}});
  await bot.start();
  client.emit('shardDisconnect');
  assert.equal(bot.snapshot().state, 'reconnecting');
  await bot.start();
  assert.equal(factoryCalls, 1);
  assert.equal(client.destroyed, 0);
  client.emit('shardResume');
  assert.equal(bot.snapshot().connected, true);
  await bot.stop();
  const before = registrations;
  client.emit('clientReady');
  client.emit('shardResume');
  await Promise.resolve();
  assert.equal(bot.snapshot().state, 'stopped');
  assert.equal(bot.snapshot().connected, false);
  assert.equal(registrations, before);
});

test('transient slash-command registration failure retries without a second gateway login', async t => {
  let registrations = 0;
  const client = gatewayClient({register: async () => {
    registrations++;
    if (registrations === 1) throw new Error('Temporary registration failure');
  }});
  const bot = createDiscordBot({env, retryDelay: 5, fetchImpl: fetcher(), clientFactory: async () => client});
  t.after(() => bot.stop());
  await bot.start();
  await waitFor(() => bot.snapshot().commandsReady);
  assert.equal(registrations, 2);
  assert.equal(client.logins, 1);
  assert.equal(bot.snapshot().connected, true);
});
