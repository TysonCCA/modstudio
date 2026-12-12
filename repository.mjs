import {readFile} from 'node:fs/promises';

export const DEFAULT_SETTINGS = Object.freeze({brand: 'MOD STUDIO', tagline: 'Curated FiveM modifications', accent: '#b4a1ed', roles: []});
const copy = value => structuredClone(value);

export async function createNeonRepository(connectionString, migrationConnectionString = connectionString) {
  const {neon} = await import('@neondatabase/serverless');
  const sql = neon(connectionString);
  const migrationSQL = neon(migrationConnectionString);
  const migration = await readFile(new URL('./migrations/001-storage.sql', import.meta.url), 'utf8');
  await migrationSQL.transaction(migration.split('-- statement-breakpoint').map(statement => migrationSQL.query(statement, [])));
  const get = async (table, id) => (await sql.query(`SELECT data FROM ${table} WHERE id = $1`, [id]))[0]?.data || null;
  // Table names above are internal constants; all application values remain query parameters.
  return {
    persistent: true,
    async listItems() { return (await sql.query('SELECT data FROM modstudio_items ORDER BY updated_at DESC', [])).map(row => row.data); },
    getItem: id => get('modstudio_items', id),
    async saveItem(item, assetIds) {
      const isPublic = item.type === 'mod' && item.published === true && !item.role;
      await sql.transaction([
        sql.query('INSERT INTO modstudio_items(id,data,created_at,updated_at) VALUES($1,$2::jsonb,$3,$4) ON CONFLICT(id) DO UPDATE SET data=excluded.data,updated_at=excluded.updated_at', [item.id, JSON.stringify(item), item.createdAt, item.updatedAt]),
        sql.query('DELETE FROM modstudio_asset_refs WHERE item_id=$1', [item.id]),
        sql.query('INSERT INTO modstudio_asset_refs(item_id,asset_id,is_public) SELECT $1,id,$3 FROM unnest($2::uuid[]) AS id', [item.id, assetIds, isPublic]),
      ]);
      return item;
    },
    async deleteItem(id) { return (await sql.query('DELETE FROM modstudio_items WHERE id=$1 RETURNING data', [id]))[0]?.data || null; },
    async listAssets() { return (await sql.query('SELECT data FROM modstudio_assets ORDER BY created_at DESC', [])).map(row => row.data); },
    getAsset: id => get('modstudio_assets', id),
    async createAsset(asset) { await sql.query('INSERT INTO modstudio_assets(id,status,data,created_at,updated_at) VALUES($1,$2,$3::jsonb,$4,$4)', [asset.id, asset.status, JSON.stringify(asset), asset.createdAt]); return asset; },
    async readyAsset(asset) { return (await sql.query("UPDATE modstudio_assets SET status='ready',data=$2::jsonb,updated_at=now() WHERE id=$1 RETURNING data", [asset.id, JSON.stringify(asset)]))[0]?.data || null; },
    async deleteAsset(id) {
      try {
        const result = await sql.transaction([
          sql.query('DELETE FROM modstudio_asset_grants WHERE expires_at IS NOT NULL AND expires_at <= now()', []),
          sql.query('DELETE FROM modstudio_assets WHERE id=$1 AND NOT EXISTS(SELECT 1 FROM modstudio_asset_refs WHERE asset_id=$1) AND NOT EXISTS(SELECT 1 FROM modstudio_asset_grants WHERE asset_id=$1) RETURNING data', [id]),
        ]);
        return result[1][0]?.data || null;
      } catch (error) { if (error.code === '23503') return null; throw error; }
    },
    async isAssetPublic(id) {
      const rows = await sql.query('SELECT EXISTS(SELECT 1 FROM modstudio_asset_refs WHERE asset_id=$1 AND is_public=true) OR EXISTS(SELECT 1 FROM modstudio_asset_grants WHERE asset_id=$1 AND (expires_at IS NULL OR expires_at>now())) AS visible', [id]);
      return rows[0]?.visible === true;
    },
    async grantAssets(ids, grantId, expiresAt) { if (ids.length) await sql.query('INSERT INTO modstudio_asset_grants(grant_id,asset_id,expires_at) SELECT $1,id,$3::timestamptz FROM unnest($2::uuid[]) AS id ON CONFLICT DO NOTHING', [grantId, ids, expiresAt]); },
    async confirmGrant(grantId, messageId) { await sql.query('UPDATE modstudio_asset_grants SET expires_at=NULL,message_id=$2 WHERE grant_id=$1', [grantId, messageId]); },
    async revokeGrant(grantId) { await sql.query('DELETE FROM modstudio_asset_grants WHERE grant_id=$1', [grantId]); },
    async getSettings() { return {...DEFAULT_SETTINGS, ...((await get('modstudio_settings', 1)) || {})}; },
    async saveSettings(settings) { await sql.query('INSERT INTO modstudio_settings(id,data) VALUES(1,$1::jsonb) ON CONFLICT(id) DO UPDATE SET data=excluded.data,updated_at=now()', [JSON.stringify(settings)]); return settings; },
    async audit(action, detail) {
      await sql.transaction([
        sql.query('INSERT INTO modstudio_audit(action,detail) VALUES($1,$2)', [action, detail]),
        sql.query('DELETE FROM modstudio_audit WHERE id NOT IN(SELECT id FROM modstudio_audit ORDER BY id DESC LIMIT 250)', []),
      ]);
    },
    async getAudit() { return (await sql.query('SELECT action,detail,created_at AS at FROM modstudio_audit ORDER BY id DESC LIMIT 100', [])).map(row => ({...row, at: new Date(row.at).toISOString()})); },
  };
}

// Explicitly injected in tests only; production never silently falls back to memory.
export function createMemoryRepository() {
  const items = new Map(), assets = new Map(), refs = new Map(), grants = new Map();
  let settings = {...DEFAULT_SETTINGS}, audit = [];
  return {
    persistent: false,
    async listItems() { return [...items.values()].map(copy); },
    async getItem(id) { return copy(items.get(id) || null); },
    async saveItem(item, ids) { for (const id of ids) if (!assets.has(id)) throw Error('Missing asset'); items.set(item.id, copy(item)); refs.set(item.id, new Set(ids)); return copy(item); },
    async deleteItem(id) { const item = items.get(id); items.delete(id); refs.delete(id); return copy(item || null); },
    async listAssets() { return [...assets.values()].map(copy); },
    async getAsset(id) { return copy(assets.get(id) || null); },
    async createAsset(asset) { assets.set(asset.id, copy(asset)); return copy(asset); },
    async readyAsset(asset) { if (!assets.has(asset.id)) return null; assets.set(asset.id, copy(asset)); return copy(asset); },
    async deleteAsset(id) { if ([...refs.values()].some(set => set.has(id)) || [...grants.values()].some(grant => grant.ids.has(id) && (!grant.expiresAt || Date.parse(grant.expiresAt) > Date.now()))) return null; const asset=assets.get(id);assets.delete(id);return copy(asset||null); },
    async isAssetPublic(id) { return [...refs].some(([itemId, ids]) => ids.has(id) && items.get(itemId)?.type === 'mod' && items.get(itemId)?.published === true && !items.get(itemId)?.role) || [...grants.values()].some(grant => grant.ids.has(id) && (!grant.expiresAt || Date.parse(grant.expiresAt) > Date.now())); },
    async grantAssets(ids, grantId, expiresAt) { grants.set(grantId, {ids: new Set(ids), expiresAt}); },
    async confirmGrant(grantId, messageId) { const grant=grants.get(grantId); if(grant)Object.assign(grant,{expiresAt:null,messageId}); },
    async revokeGrant(grantId) { grants.delete(grantId); },
    async getSettings() { return copy(settings); },
    async saveSettings(value) { settings=copy(value);return copy(settings); },
    async audit(action, detail) { audit.unshift({action,detail,at:new Date().toISOString()});audit=audit.slice(0,250); },
    async getAudit() { return copy(audit); },
  };
}
