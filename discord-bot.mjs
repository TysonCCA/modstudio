const ID = /^\d{17,20}$/;
const API = 'https://discord.com/api/v10';
const PERMISSIONS = {ViewChannel: 1024n, SendMessages: 2048n, EmbedLinks: 16384n, AttachFiles: 32768n};
export const BOT_PERMISSIONS = Object.values(PERMISSIONS).reduce((a, b) => a | b, 0n).toString();
const LABELS = {ViewChannel: 'Kanal ansehen', SendMessages: 'Nachrichten senden', EmbedLinks: 'Links einbetten', AttachFiles: 'Dateien anhängen'};

export function makeBotInvite(applicationId, guildId) {
  if (!ID.test(applicationId || '') || !ID.test(guildId || '')) return '';
  const url = new URL('https://discord.com/oauth2/authorize');
  url.search = new URLSearchParams({client_id: applicationId, scope: 'bot applications.commands', permissions: BOT_PERMISSIONS, guild_id: guildId, disable_guild_select: 'true', integration_type: '0'}).toString();
  return url.href;
}

export function channelPermissions(guild, member, channel) {
  const roles = Array.isArray(guild.roles) ? guild.roles : [];
  const memberRoles = new Set([guild.id, ...(member.roles || [])]);
  let bits = roles.filter(role => memberRoles.has(role.id)).reduce((acc, role) => acc | BigInt(role.permissions || '0'), 0n);
  if (guild.owner_id === member.user?.id || (bits & 8n) === 8n) return {sendable: true, missingPermissions: []};
  const overwrites = channel.permission_overwrites || [];
  const everyone = overwrites.find(overwrite => overwrite.id === guild.id && Number(overwrite.type) === 0);
  if (everyone) bits = (bits & ~BigInt(everyone.deny || '0')) | BigInt(everyone.allow || '0');
  let deny = 0n, allow = 0n;
  for (const overwrite of overwrites) {
    if (Number(overwrite.type) === 0 && overwrite.id !== guild.id && memberRoles.has(overwrite.id)) {
      deny |= BigInt(overwrite.deny || '0'); allow |= BigInt(overwrite.allow || '0');
    }
  }
  bits = (bits & ~deny) | allow;
  const own = overwrites.find(overwrite => Number(overwrite.type) === 1 && overwrite.id === member.user?.id);
  if (own) bits = (bits & ~BigInt(own.deny || '0')) | BigInt(own.allow || '0');
  const missingPermissions = Object.entries(PERMISSIONS).filter(([, bit]) => (bits & bit) !== bit).map(([name]) => LABELS[name]);
  return {sendable: missingPermissions.length === 0, missingPermissions};
}

function safeSite(value, fallback) {
  try { const url = new URL(value); if (url.protocol === 'https:' && !url.username && !url.password) return url.href; } catch {}
  return fallback;
}

export const MODSTUDIO_COMMAND = {
  name: 'modstudio', description: 'Mod Studio öffnen und den Bot prüfen', type: 1,
  options: [
    {type: 1, name: 'mods', description: 'Die veröffentlichten FiveM-Mods öffnen'},
    {type: 1, name: 'status', description: 'Bot-Verbindung prüfen'},
    {type: 1, name: 'hilfe', description: 'So funktionieren Mods und Creator Studio'},
  ],
};

// Every reply is ephemeral. Only an explicit publish action in the signed-in studio posts to a channel.
export async function handleModStudioInteraction(interaction, {guildId, siteUrl, connected}) {
  if (!interaction.isChatInputCommand?.() || interaction.commandName !== 'modstudio') return false;
  if (interaction.guildId !== guildId) {
    await interaction.reply({content: 'Dieser Bot ist für einen anderen Mod-Studio-Server eingerichtet.', flags: 64, allowedMentions: {parse: []}});
    return true;
  }
  const sub = interaction.options.getSubcommand();
  let content;
  if (sub === 'mods') content = `**MOD STUDIO**\nFiveM-Mods, Downloads und Vorher-Nachher-Vergleiche:\n${siteUrl}`;
  else if (sub === 'status') content = connected ? 'Mod Studio ist mit Discord verbunden. Nachrichten werden im Creator Studio erstellt und gezielt veröffentlicht.' : 'Die Discord-Verbindung wird gerade wiederhergestellt.';
  else content = `**Mod Studio · Hilfe**\n/modstudio mods – öffnet die Sammlung.\n/modstudio status – prüft die Verbindung.\n\nCreator erstellen Beiträge, laden Dateien hoch und wählen im geschützten Studio den Zielkanal. Downloads findest du auf ${siteUrl}`;
  await interaction.reply({content, flags: 64, allowedMentions: {parse: []}});
  return true;
}

export function createDiscordBot({env = process.env, fetchImpl = globalThis.fetch, clientFactory, clock = Date.now, retryDelay = 60000} = {}) {
  const token = env.DISCORD_BOT_TOKEN || '';
  const guildId = env.DISCORD_GUILD_ID || '';
  const applicationId = env.DISCORD_APPLICATION_ID || '';
  const siteUrl = safeSite(env.PUBLIC_SITE_URL, 'https://tysoncca.github.io/modstudio/');
  const inviteUrl = makeBotInvite(applicationId, guildId);
  const configured = !!inviteUrl && token.length > 30;
  const gateway = {state: 'stopped', connected: false, commandsReady: false, lastReadyAt: null, error: ''};
  let cached = null, cacheTime = -Infinity, pending = null, client = null, startPromise = null, retryTimer = null, commandRetryTimer = null, commandPromise = null, stopping = false;

  async function api(path) {
    let response;
    try { response = await fetchImpl(API + path, {headers: {Authorization: 'Bot ' + token}, signal: AbortSignal.timeout(12000)}); }
    catch { const error = new Error('unreachable'); error.status = 0; throw error; }
    if (!response.ok) { const error = new Error('discord_request_failed'); error.status = response.status; throw error; }
    return response.json();
  }
  function base() {
    return {configured, state: 'not_configured', label: 'Einrichtung fehlt', detail: 'Bot-Anwendung, Server und Zugang müssen im Backend hinterlegt sein.', applicationId, guildId, inviteUrl, bot: null, guild: null, readyForPublish: false, channels: [], gateway: {...gateway}, checkedAt: new Date(clock()).toISOString()};
  }
  async function probe() {
    const result = base();
    if (!configured) return result;
    let user;
    try { user = await api('/users/@me'); }
    catch (error) {
      return {...result, state: error.status === 401 ? 'invalid_token' : 'unreachable', label: error.status === 401 ? 'Bot-Zugang abgelehnt' : 'Discord nicht erreichbar', detail: error.status === 401 ? 'Discord lehnt den hinterlegten Bot-Zugang ab. Mit diesem Zugang kann der Bot weder verbinden noch Nachrichten senden.' : error.status === 429 ? 'Discord begrenzt gerade Anfragen. Bitte in Kürze erneut prüfen.' : 'Die Verbindung zu Discord konnte gerade nicht geprüft werden.'};
    }
    if (!user.bot || user.id !== applicationId) return {...result, state: 'application_mismatch', label: 'Andere Bot-Anwendung', detail: 'Der Zugang gehört nicht zur hinterlegten Mod-Studio-Anwendung. Die Einrichtung muss im Backend zusammenpassen.'};
    result.bot = {id: user.id, username: user.username, avatar: user.avatar ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=128` : null};
    let guild, member, channels;
    try {
      [guild, member, channels] = await Promise.all([api('/guilds/' + guildId), api('/guilds/' + guildId + '/members/' + user.id), api('/guilds/' + guildId + '/channels')]);
    } catch (error) {
      const missing = error.status === 403 || error.status === 404;
      return {...result, state: missing ? 'not_installed' : 'unreachable', label: missing ? 'Serverzugriff fehlt' : 'Prüfung unterbrochen', detail: missing ? 'Füge den Bot deinem Discord-Server hinzu und prüfe anschließend die Verbindung erneut.' : 'Der Bot-Zugang funktioniert, aber die Serverrechte konnten gerade nicht geprüft werden.'};
    }
    if (!Array.isArray(channels) || !Array.isArray(guild.roles) || !Array.isArray(member.roles)) return {...result, state: 'unreachable', label: 'Unvollständige Discord-Antwort', detail: 'Die Kanalrechte konnten nicht zuverlässig geprüft werden.'};
    result.guild = {id: guild.id, name: guild.name};
    result.channels = channels.filter(channel => [0, 5].includes(channel.type)).map(channel => ({id: channel.id, name: channel.name, ...channelPermissions(guild, member, channel)}));
    result.readyForPublish = result.channels.some(channel => channel.sendable);
    result.state = result.readyForPublish ? 'ready' : 'missing_permissions';
    result.label = result.readyForPublish ? 'Versand bereit' : 'Kanalrechte fehlen';
    result.detail = result.readyForPublish ? 'Der Bot ist auf deinem Server. Mindestens ein Kanal erlaubt Nachrichten, Bilder und Dateien.' : 'Erlaube dem Bot in einem Textkanal: Kanal ansehen, Nachrichten senden, Links einbetten und Dateien anhängen.';
    return result;
  }
  async function status({force = false} = {}) {
    if (!force && cached && clock() - cacheTime < 15000) return {...cached, gateway: {...gateway}};
    if (!pending) pending = probe().then(value => {cached = value; cacheTime = clock(); return value;}).catch(() => ({...base(), state: 'unreachable', label: 'Prüfung fehlgeschlagen', detail: 'Discord konnte gerade nicht zuverlässig geprüft werden.'})).finally(() => {pending = null;});
    return {...await pending, gateway: {...gateway}};
  }
  function scheduleCommandRetry() {
    if (stopping || commandRetryTimer || !client) return;
    commandRetryTimer = setTimeout(() => {commandRetryTimer = null; void registerCommand();}, retryDelay);
    commandRetryTimer.unref?.();
  }
  async function registerCommand() {
    if (!client?.isReady?.() || stopping) return;
    if (commandPromise) return commandPromise;
    const active = client;
    const guild = active.guilds.cache.get(guildId);
    if (!guild) {gateway.commandsReady = false; return;}
    commandPromise = (async () => {
      try {
        // Creating the same name upserts this one command without deleting any unrelated command.
        await guild.commands.create(MODSTUDIO_COMMAND);
        if (stopping || client !== active || !active.guilds.cache.has(guildId)) return;
        gateway.commandsReady = true; gateway.error = '';
        clearTimeout(commandRetryTimer); commandRetryTimer = null;
      } catch {
        if (stopping || client !== active) return;
        gateway.commandsReady = false; gateway.error = 'Slash-Befehl konnte auf diesem Server noch nicht eingerichtet werden.';
        scheduleCommandRetry();
      }
    })().finally(() => {commandPromise = null;});
    return commandPromise;
  }
  function scheduleRetry() {
    if (stopping || retryTimer) return;
    retryTimer = setTimeout(() => {retryTimer = null; void start();}, retryDelay);
    retryTimer.unref?.();
  }
  async function connect() {
    const verified = await status({force: true});
    if (stopping) return;
    // A temporary outage can occur before a bot identity was returned. It must remain retryable.
    if (verified.state === 'unreachable') {gateway.state = 'retrying'; gateway.error = verified.detail; scheduleRetry(); return;}
    if (!verified.bot || ['invalid_token', 'application_mismatch', 'not_configured'].includes(verified.state)) {
      gateway.state = 'blocked'; gateway.error = verified.detail; return;
    }
    gateway.state = 'connecting'; gateway.error = '';
    let candidate = null;
    try {
      if (clientFactory) candidate = await clientFactory();
      else {
        const {Client, GatewayIntentBits, ActivityType} = await import('discord.js');
        if (stopping) return;
        candidate = new Client({intents: [GatewayIntentBits.Guilds], presence: {status: 'online', activities: [{name: 'Mod Studio', type: ActivityType.Watching}]}, rest: {timeout: 15000}});
      }
      if (stopping) {try {await candidate?.destroy?.();} catch {} return;}
      client = candidate;
      const active = () => !stopping && client === candidate;
      candidate.on('clientReady', () => {
        if (!active()) return;
        gateway.state = 'connected'; gateway.connected = true; gateway.lastReadyAt = new Date(clock()).toISOString(); gateway.error = ''; cacheTime = -Infinity;
        void registerCommand();
      });
      candidate.on('guildCreate', guild => {if (active() && guild.id === guildId) {cacheTime = -Infinity; void registerCommand();}});
      candidate.on('guildAvailable', guild => {if (active() && guild.id === guildId && !gateway.commandsReady) {cacheTime = -Infinity; void registerCommand();}});
      candidate.on('guildDelete', guild => {
        if (active() && guild.id === guildId) {cacheTime = -Infinity; gateway.commandsReady = false; clearTimeout(commandRetryTimer); commandRetryTimer = null;}
      });
      candidate.on('shardDisconnect', () => {if (active()) {gateway.connected = false; gateway.state = 'reconnecting';}});
      candidate.on('shardResume', () => {
        if (!active()) return;
        gateway.connected = true; gateway.state = 'connected'; gateway.error = '';
        if (!gateway.commandsReady) void registerCommand();
      });
      candidate.on('error', () => {if (active()) gateway.error = 'Discord-Verbindungsfehler. Der Client versucht die Verbindung wiederherzustellen.';});
      candidate.on('shardError', () => {if (active()) gateway.error = 'Discord-Gateway momentan nicht erreichbar.';});
      candidate.on('interactionCreate', interaction => {
        if (!active()) return;
        void handleModStudioInteraction(interaction, {guildId, siteUrl, connected: gateway.connected}).catch(() => {
          if (active()) gateway.error = 'Ein Slash-Befehl konnte nicht beantwortet werden.';
        });
      });
      await candidate.login(token);
    } catch {
      try {await candidate?.destroy?.();} catch {}
      if (client === candidate) client = null;
      if (stopping) return;
      gateway.connected = false; gateway.state = 'retrying'; gateway.error = 'Discord-Anmeldung fehlgeschlagen. Die Webseite bleibt verfügbar.';
      scheduleRetry();
    }
  }
  async function start() {
    // An existing client owns its Discord.js reconnect cycle; never create a second gateway client.
    if (stopping || !configured || gateway.connected || client || startPromise) return startPromise;
    clearTimeout(retryTimer); retryTimer = null;
    startPromise = connect().finally(() => {startPromise = null;});
    return startPromise;
  }
  async function stop() {
    stopping = true; clearTimeout(retryTimer); retryTimer = null;
    clearTimeout(commandRetryTimer); commandRetryTimer = null;
    const active = client; client = null;
    try {await active?.destroy?.();} catch {}
    gateway.connected = false; gateway.state = 'stopped'; gateway.commandsReady = false;
  }
  return {status, start, stop, snapshot: () => ({...gateway}), invite: () => ({applicationId, guildId, inviteUrl, permissions: BOT_PERMISSIONS})};
}
