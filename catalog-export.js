'use strict';
(() => {
  const button = document.querySelector('#exportCatalog');
  if (!button) return;
  const note = document.querySelector('#exportCatalogStatus');
  const backend = 'https://modstudio-discord.onrender.com';
  function publicURL(value) {
    if (typeof value !== 'string' || !value.trim()) return '';
    try {
      const url = new URL(value, value.startsWith('/files/') ? backend : location.href);
      return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
    } catch { return ''; }
  }
  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      const response = await fetch('/api/public', { cache: 'no-store' });
      if (!response.ok) throw new Error('Veröffentlichte Releases konnten nicht geladen werden.');
      const data = await response.json();
      const items = Array.isArray(data) ? data : data.mods;
      if (!Array.isArray(items)) throw new Error('Der Katalog hat ein ungültiges Format.');
      const allowed = ['id', 'title', 'subtitle', 'category', 'version', 'description', 'extra', 'tags', 'requirements', 'license', 'buttonLabel', 'featured', 'date', 'createdAt', 'updatedAt', 'downloadAssetId'];
      const links = ['banner', 'before', 'after', 'download'];
      const seen = new Set();
      const mods = items.filter(mod => mod && typeof mod.id === 'string' && typeof mod.title === 'string' && mod.id.trim() && mod.title.trim() &&
        (!mod.type || mod.type === 'mod') && mod.published !== false && !mod.role && !mod.locked && !seen.has(mod.id) && seen.add(mod.id)).map(mod => {
        const out = {};
        for (const key of allowed) {
          if (typeof mod[key] === 'string' || typeof mod[key] === 'boolean') out[key] = mod[key];
          else if (key === 'tags' && Array.isArray(mod[key])) out[key] = mod[key].filter(tag => typeof tag === 'string');
        }
        for (const key of links) {
          const url = publicURL(mod[key]);
          if (url) out[key] = url;
        }
        const seenURLs = new Set();
        out.attachments = (Array.isArray(mod.attachments) ? mod.attachments : []).filter(file => file && typeof file === 'object').flatMap(file => {
          const url = publicURL(file.url);
          if (!url || seenURLs.has(url)) return [];
          seenURLs.add(url);
          const attachment = { url };
          for (const key of ['id', 'name', 'mime', 'kind']) if (typeof file[key] === 'string') attachment[key] = file[key];
          if (Number.isSafeInteger(file.size) && file.size >= 0) attachment.size = file.size;
          return [attachment];
        });
        if (!out.attachments.length) delete out.attachments;
        return out;
      });
      if (!mods.length) {
        note.textContent = 'Noch keine öffentlichen Releases zum Exportieren. Veröffentliche zuerst eine Mod in der Collection.';
        return;
      }
      if (!confirm('Öffentlichen Ersatzstand als catalog.json herunterladen? Er enthält die veröffentlichten Texte, Bildlinks und Dateilinks.')) return;
      const blob = new Blob([JSON.stringify({ mods, updatedAt: new Date().toISOString() }, null, 2) + '\n'], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'catalog.json';
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      note.textContent = mods.length + ' öffentliche Releases einschließlich ihrer Dateilinks exportiert. Die Website lädt automatisch den Live-Katalog; diese Datei dient als Ersatzstand für catalog.json.';
    } catch (error) {
      note.textContent = error.message || 'Der Katalog konnte nicht exportiert werden.';
    } finally { button.disabled = false; }
  });
})();
