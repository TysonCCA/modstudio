'use strict';
(() => {
  const $ = selector => document.querySelector(selector);
  const grid = $('#catalog-grid');
  const search = $('#search');
  const category = $('#category');
  const sort = $('#sort');
  const result = $('#result-count');
  const filters = $('#catalog-filters');
  const invite = 'https://discord.gg/4xsXZFhyDQ';
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const pageTitle = document.body.dataset.page === 'compare' ? 'Collection · MOD STUDIO' : 'MOD STUDIO — Dein Spiel. Dein Stil.';
  const backendOrigin = 'https://modstudio-discord.onrender.com';
  const catalogEndpoint = location.origin === backendOrigin || document.documentElement.dataset.runtime === 'live'
    ? '/api/catalog' : backendOrigin + '/api/catalog';
  const syncStatus = $('#catalog-sync');
  let mods = [];
  let loading = false;
  let hasCatalog = false;
  let catalogState = 'loading';
  let catalogUpdatedAt = '';


  function node(tag, text, className) {
    const element = document.createElement(tag);
    if (text != null) element.textContent = String(text);
    if (className) element.className = className;
    return element;
  }
  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    svg.classList.add('icon');
    svg.setAttribute('aria-hidden', 'true');
    use.setAttribute('href', '#' + name);
    svg.append(use);
    return svg;
  }
  function safeURL(value) {
    if (typeof value !== 'string' || !value.trim()) return '';
    try {
      const url = new URL(value, value.startsWith('/files/') ? backendOrigin : location.href);
      return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
    } catch { return ''; }
  }
  function link(text, href, className = 'btn') {
    const anchor = node('a', text, className);
    anchor.href = href;
    return anchor;
  }
  function image(src, alt) {
    const element = node('img');
    element.src = src;
    element.alt = alt;
    element.loading = 'lazy';
    element.decoding = 'async';
    return element;
  }
  function button(text, handler, className = 'btn') {
    const element = node('button', text, className);
    element.type = 'button';
    element.addEventListener('click', handler);
    return element;
  }
  function tags(mod) {
    const group = node('div', null, 'tags');
    const values = Array.isArray(mod.tags) ? mod.tags : String(mod.tags || '').split(',');
    for (const value of values.map(value => String(value).trim()).filter(Boolean).slice(0, 8)) {
      group.append(node('span', value, 'tag'));
    }
    return group;
  }
  function empty(title, description, { discord = false, kicker = 'THE COLLECTION', reset = false } = {}) {
    const element = node('div', null, 'empty');
    const art = node('div', null, 'empty-art');
    art.setAttribute('aria-hidden', 'true');
    art.append(icon('mark-icon'));
    element.append(art, node('span', kicker, 'empty-kicker'), node('h3', title), node('p', description));
    if (discord) {
      const anchor = link('Auf Discord dabei sein', invite);
      anchor.prepend(icon('discord-icon'));
      anchor.append(icon('arrow-up'));
      element.append(anchor);
    }
    if (reset) {
      element.append(button('Filter zurücksetzen', () => {
        search.value = '';
        category.value = '';
        sort.value = 'featured';
        draw();
        search.focus();
      }));
    }
    grid.replaceChildren(element);
    return element;
  }
  function catalogURL(id) {
    const url = new URL(location.href);
    url.searchParams.delete('id');
    if (id) url.searchParams.set('mod', id);
    else url.searchParams.delete('mod');
    url.hash = 'collection';
    return url;
  }
  function routeLink(text, id, className = 'btn') {
    const anchor = link(text, catalogURL(id).href, className);
    anchor.addEventListener('click', event => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      history.pushState(null, '', anchor.href);
      route();
      $('#collection').scrollIntoView({ behavior: reducedMotion.matches ? 'instant' : 'smooth' });
    });
    return anchor;
  }
  function draw() {
    if (!hasCatalog) return;
    filters.hidden = false;
    document.title = pageTitle;
    const query = search.value.toLocaleLowerCase('de').trim();
    const list = mods.filter(mod => (
      (!category.value || category.value === mod.category) &&
      [mod.title, mod.category, mod.description, Array.isArray(mod.tags) ? mod.tags.join(' ') : mod.tags]
        .join(' ').toLocaleLowerCase('de').includes(query)
    ));
    if (sort.value === 'name') list.sort((a, b) => a.title.localeCompare(b.title, 'de'));
    else list.sort((a, b) => (sort.value === 'featured' ? Number(!!b.featured) - Number(!!a.featured) : 0) ||
      (Date.parse(b.date || b.createdAt) || 0) - (Date.parse(a.date || a.createdAt) || 0));
    result.textContent = list.length + ' ' + (list.length === 1 ? 'Release' : 'Releases') + (catalogState === 'snapshot' || catalogState === 'stale' ? ' · gespeicherter Stand' : '');
    if (!list.length) {
      empty(mods.length ? 'Noch nicht dein Look?' : 'Gutes braucht eine eigene Handschrift.',
        mods.length ? 'Zu diesen Filtern gibt es gerade kein Release. Versuch einen anderen Suchbegriff oder setze die Filter zurück.' :
          'Die ersten Releases erscheinen hier, sobald sie bereit sind. Sei auf Discord dabei und erfahre, wenn es losgeht.',
        { discord: !mods.length, kicker: mods.length ? 'KEINE TREFFER' : 'DIE COLLECTION ENTSTEHT', reset: !!mods.length });
      return;
    }
    grid.replaceChildren();
    for (const mod of list) {
      const card = node('article', null, 'mod');
      const cover = node('div', null, 'cover');
      const body = node('div', null, 'modbody');
      const src = safeURL(mod.banner || mod.after || mod.before);
      if (src) {
        const photo = image(src, mod.title);
        photo.addEventListener('error', () => cover.replaceChildren(node('span', 'MOD STUDIO')), { once: true });
        cover.append(photo);
      } else cover.append(node('span', 'MOD STUDIO'));
      const view = routeLink('Release ansehen', mod.id);
      view.setAttribute('aria-label', mod.title + ' — Release ansehen');
      view.append(icon('arrow-up'));
      body.append(node('span', [mod.category, mod.version, mod.featured ? 'HIGHLIGHT' : ''].filter(Boolean).join(' / '), 'eyebrow'),
        node('h3', mod.title), node('p', String(mod.subtitle || mod.description || '').slice(0, 150)), tags(mod), view);
      card.append(cover, body);
      grid.append(card);
    }
  }
  function detail(mod) {
    filters.hidden = true;
    grid.replaceChildren();
    const content = node('article', null, 'detail');
    content.append(routeLink('← Zur Collection', null, 'textlink'),
      node('div', [mod.category, mod.version].filter(Boolean).join(' / '), 'eyebrow'),
      node('h2', mod.title), node('p', mod.subtitle || '', 'sub'), tags(mod));
    const before = safeURL(mod.before);
    const after = safeURL(mod.after);
    if (before && after) {
      const comparison = node('div', null, 'comparison');
      comparison.setAttribute('role', 'group');
      comparison.setAttribute('aria-label', 'Vorher-Nachher-Vergleich für ' + mod.title);
      const first = image(before, 'Original vor der Modifikation');
      const last = image(after, 'Ansicht nach der Modifikation');
      first.className = 'before';
      const labels = node('div', null, 'labels');
      labels.append(node('span', 'VORHER'), node('span', 'NACHHER'));
      const range = node('input');
      range.type = 'range';
      range.min = '0';
      range.max = '100';
      range.value = '50';
      range.setAttribute('aria-label', 'Anteil des Originalbildes');
      const set = value => {
        const percentage = Math.max(0, Math.min(100, Number(value)));
        range.value = String(percentage);
        range.setAttribute('aria-valuetext', percentage + ' Prozent Original, ' + (100 - percentage) + ' Prozent modifiziert');
        comparison.style.setProperty('--position', percentage + '%');
      };
      set(50);
      range.addEventListener('input', () => set(range.value));
      comparison.append(last, first, node('div', null, 'line'), labels, range);
      const controls = node('div', null, 'comparebuttons');
      controls.append(button('Vorher', () => set(100)), button('50 / 50', () => set(50)), button('Nachher', () => set(0)));
      const hint = node('p', 'Zieh den Regler oder verwende die Pfeiltasten für den direkten Vergleich.', 'sub');
      hint.setAttribute('role', 'status');
      for (const photo of [first, last]) photo.addEventListener('error', () => {
        hint.textContent = 'Ein Vergleichsbild konnte nicht geladen werden. Versuche es später erneut.';
      }, { once: true });
      if (comparison.requestFullscreen) controls.append(button('Vollbild', async () => {
        try { await comparison.requestFullscreen(); }
        catch { hint.textContent = 'Vollbild ist in diesem Browser gerade nicht verfügbar.'; }
      }));
      content.append(comparison, controls, hint);
    } else {
      const src = safeURL(mod.banner || mod.after || mod.before);
      if (src) {
        const photo = image(src, mod.title);
        photo.className = 'heroimg';
        photo.addEventListener('error', () => photo.replaceWith(node('p', 'Die Vorschau konnte nicht geladen werden.', 'sub')), { once: true });
        content.append(photo);
      }
    }
    for (const [title, value] of [['Beschreibung', mod.description], ['Installation / Changelog', mod.extra],
      ['Voraussetzungen', mod.requirements], ['Lizenz / Nutzung', mod.license]]) {
      if (value) content.append(node('h3', title), node('p', value, 'description'));
    }
    content.append(downloadSection(mod));
    const actions = node('div', null, 'actions');
    actions.append(link('Support auf Discord ↗', invite));
    const shareStatus = node('p', null, 'sub');
    shareStatus.id = 'share-status';
    shareStatus.setAttribute('role', 'status');
    if (navigator.clipboard) actions.append(button('Link kopieren', async () => {
      try {
        await navigator.clipboard.writeText(location.href);
        shareStatus.textContent = 'Release-Link kopiert.';
      } catch { shareStatus.textContent = 'Bitte kopiere die Adresse aus dem Browser.'; }
    }));
    content.append(actions, shareStatus);
    grid.append(content);
    result.textContent = 'Release-Details';
    document.title = mod.title + ' · MOD STUDIO';
  }
  function formatBytes(value) {
    if (!Number.isSafeInteger(value) || value < 0) return '';
    if (value === 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    const unit = Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1);
    const size = value / (1024 ** unit);
    return size.toLocaleString('de-DE', { maximumFractionDigits: unit > 0 && size < 100 ? 1 : 0 }) + ' ' + units[unit];
  }
  function fileType(file) {
    const extension = String(file.name || '').match(/\.([a-z0-9]{1,10})$/i)?.[1];
    if (extension) return extension.toUpperCase();
    const mimeTypes = {
      'application/zip': 'ZIP', 'application/x-zip-compressed': 'ZIP',
      'application/vnd.rar': 'RAR', 'application/x-rar-compressed': 'RAR',
      'application/x-7z-compressed': '7Z', 'application/pdf': 'PDF',
      'text/plain': 'TXT', 'image/png': 'PNG', 'image/jpeg': 'JPG',
      'image/webp': 'WEBP', 'image/gif': 'GIF', 'application/octet-stream': 'DATEI'
    };
    return mimeTypes[file.mime] || (String(file.mime || '').startsWith('image/') ? 'BILD' : 'DATEI');
  }
  function fileNameFromURL(url) {
    try {
      const path = new URL(url).pathname;
      if (path.startsWith('/files/')) return '';
      const name = decodeURIComponent(path.split('/').pop() || '');
      return /\.[a-z0-9]{1,10}$/i.test(name) ? name : '';
    } catch { return ''; }
  }
  function releaseFiles(mod) {
    if (mod.role || mod.locked) return [];
    const attachments = (Array.isArray(mod.attachments) ? mod.attachments : []).filter(file => file && typeof file === 'object');
    const primaryURL = safeURL(mod.download);
    const seen = new Set();
    const files = [];
    if (primaryURL) {
      const meta = attachments.find(file => safeURL(file.url) === primaryURL || (mod.downloadAssetId && file.id === mod.downloadAssetId)) || {};
      files.push({ ...meta, url: primaryURL, name: String(meta.name || fileNameFromURL(primaryURL) || mod.buttonLabel || 'Hauptdownload'), primary: true });
      seen.add(primaryURL);
    }
    for (const file of attachments) {
      const url = safeURL(file.url);
      if (!url || seen.has(url)) continue;
      seen.add(url);
      files.push({ ...file, url, name: String(file.name || fileNameFromURL(url) || 'Datei'), primary: false });
    }
    return files;
  }
  function downloadSection(mod) {
    const section = node('section', null, 'release-files');
    section.setAttribute('aria-label', 'Downloads für ' + mod.title);
    const files = releaseFiles(mod);
    section.append(node('h3', 'Downloads'));
    if (!files.length) {
      section.append(node('p', 'Für dieses Release ist noch keine öffentliche Datei hinterlegt.', 'sub'));
      return section;
    }
    const allSizesKnown = files.every(file => Number.isSafeInteger(file.size) && file.size >= 0);
    const size = allSizesKnown ? formatBytes(files.reduce((sum, file) => sum + file.size, 0)) : '';
    section.append(node('p', files.length + (files.length === 1 ? ' Datei' : ' Dateien') + (size ? ' · ' + size + ' gesamt' : ''), 'sub'));
    const list = node('ul', null, 'download-list');
    for (const file of files) {
      const row = node('li', null, 'download-file' + (file.primary ? ' primary-file' : ''));
      const type = fileType(file);
      const badge = node('span', type, 'file-badge');
      badge.setAttribute('aria-hidden', 'true');
      const info = node('div', null, 'file-info');
      info.append(node('strong', file.name), node('span', [file.primary ? 'Hauptdatei' : '', type, formatBytes(file.size)].filter(Boolean).join(' · ')));
      const action = link(file.primary ? (mod.buttonLabel || 'Herunterladen') : 'Herunterladen', file.url, file.primary ? 'btn primary file-download' : 'btn file-download');
      action.setAttribute('aria-label', file.name + ' herunterladen');
      const destination = new URL(file.url);
      const managedFile = destination.origin === backendOrigin &&
        /^\/files\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(destination.pathname) && file.kind !== 'image';
      if (managedFile) {
        // Cross-origin downloads use the backend's attachment disposition; no empty tab is needed.
        if (destination.origin === location.origin) action.download = file.name;
      } else {
        action.target = '_blank';
        action.rel = 'noopener noreferrer';
      }
      action.append(icon('arrow-up'));
      row.append(badge, info, action);
      list.append(row);
    }
    section.append(list);
    return section;
  }
  function route() {
    if (!hasCatalog) return;
    const query = new URLSearchParams(location.search);
    const id = query.get('mod') || query.get('id');
    if (id) {
      const mod = mods.find(mod => mod.id === id);
      if (mod) { detail(mod); return; }
      filters.hidden = true;
      const oldSnapshot = catalogState === 'snapshot' || catalogState === 'stale';
      const notice = empty(oldSnapshot ? 'Dieses Release fehlt im gespeicherten Stand.' : 'Dieses Release ist nicht verfügbar.',
        oldSnapshot ? 'Der aktuelle Katalog ist gerade nicht erreichbar. Lade ihn erneut, um neuere Releases zu sehen.' : 'Vielleicht wurde es verschoben oder noch nicht veröffentlicht.',
        { kicker: oldSnapshot ? 'AKTUELLER STAND FEHLT' : 'RELEASE NICHT GEFUNDEN' });
      if (oldSnapshot) notice.append(button('Aktuellen Katalog laden', start), document.createTextNode(' '));
      notice.append(routeLink('Zur Collection', null));
      result.textContent = oldSnapshot ? 'Aktueller Stand nicht erreichbar' : 'Nicht gefunden';
      document.title = 'Release nicht verfügbar · MOD STUDIO';
      return;
    }
    draw();
  }
  function normalizeCatalog(data) {
    if (!data || !Array.isArray(data.mods)) throw new Error('Ungültiger Katalog');
    const seen = new Set();
    const entries = data.mods.filter(mod => mod && typeof mod.id === 'string' && mod.id.trim() && typeof mod.title === 'string' &&
      mod.title.trim() && (!mod.type || mod.type === 'mod') && mod.published !== false && !mod.role && !mod.locked && !seen.has(mod.id) && seen.add(mod.id));
    return { mods: entries, updatedAt: typeof data.updatedAt === 'string' && Number.isFinite(Date.parse(data.updatedAt)) ? data.updatedAt : '' };
  }
  async function fetchCatalog(url, timeout) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const response = await fetch(url, { cache: 'no-store', credentials: 'omit', headers: { Accept: 'application/json' }, signal: controller.signal });
      if (!response.ok) throw new Error('Katalog nicht erreichbar');
      return normalizeCatalog(await response.json());
    } finally { clearTimeout(timer); }
  }
  function showSync(state, message, allowRefresh = true) {
    catalogState = state;
    if (!syncStatus) return;
    syncStatus.hidden = false;
    syncStatus.dataset.state = state;
    const label = node('p', message);
    syncStatus.replaceChildren(label);
    if (allowRefresh) {
      const refresh = button(state === 'live' ? 'Aktualisieren' : 'Erneut versuchen', start, 'catalog-refresh');
      refresh.disabled = loading;
      syncStatus.append(refresh);
    } else syncStatus.append(node('span', null, 'sync-spinner'));
  }
  function applyCatalog(data, state) {
    mods = data.mods;
    catalogUpdatedAt = data.updatedAt;
    hasCatalog = true;
    catalogState = state;
    const previousCategory = category.value;
    category.replaceChildren(new Option('Alle Kategorien', ''));
    for (const value of [...new Set(mods.map(mod => mod.category).filter(value => typeof value === 'string' && value))].sort()) {
      category.append(new Option(value, value));
    }
    if (Array.from(category.options).some(option => option.value === previousCategory)) category.value = previousCategory;
    route();
  }
  function unavailable() {
    filters.hidden = true;
    result.textContent = 'Aktueller Stand nicht erreichbar';
    const notice = empty('Die Verbindung braucht einen Moment.',
      'Der aktuelle Katalog ist gerade nicht erreichbar. Es liegt auch kein veröffentlichter Ersatzstand vor. Versuch es erneut oder schau auf Discord vorbei.',
      { kicker: 'COLLECTION NICHT ERREICHBAR' });
    notice.append(button('Erneut versuchen', start), document.createTextNode(' '), link('Zum Discord ↗', invite));
  }
  async function start() {
    if (loading) return;
    loading = true;
    if (!hasCatalog) { filters.hidden = true; result.textContent = 'Aktueller Katalog wird geladen …'; }
    showSync('loading', hasCatalog ? 'Aktuellen Stand abrufen …' : 'Verbindung zur Live-Collection wird hergestellt …', false);
    const slowNotice = setTimeout(() => showSync('loading', 'Die Verbindung braucht etwas länger. Der aktuelle Stand wird weiter geladen …', false), 6000);
    // Fetch the published static backup in parallel; it never replaces a successful live response.
    const backup = fetchCatalog('./catalog.json', 8000).then(value => ({ ok: true, value }), () => ({ ok: false }));
    try {
      const data = await fetchCatalog(catalogEndpoint, 20000);
      applyCatalog(data, 'live');
      const checked = new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
      showSync('live', 'Live-Collection · gerade um ' + checked + ' aktualisiert');
    } catch {
      if (hasCatalog) {
        showSync('stale', 'Der aktuelle Katalog ist gerade nicht erreichbar. Du siehst den zuletzt geladenen Stand.');
        route();
      } else {
        const fallback = await backup;
        if (fallback.ok && fallback.value.mods.length) {
          applyCatalog(fallback.value, 'snapshot');
          const dated = catalogUpdatedAt ? ' vom ' + new Date(catalogUpdatedAt).toLocaleDateString('de-DE') : '';
          showSync('snapshot', 'Live-Verbindung unterbrochen · veröffentlichter Ersatzstand' + dated + '. Neuere Releases können fehlen.');
        } else {
          showSync('error', 'Der aktuelle Katalog konnte nicht geladen werden.');
          unavailable();
        }
      }
    } finally {
      clearTimeout(slowNotice);
      loading = false;
      syncStatus?.querySelectorAll('button').forEach(button => { button.disabled = false; });
    }
  }

  for (const [element, event] of [[search, 'input'], [category, 'change'], [sort, 'change']]) element.addEventListener(event, draw);
  window.addEventListener('popstate', () => { if (!loading) route(); });

  const menuToggle = $('.menu-toggle');
  const menu = $('#main-nav');
  document.documentElement.classList.add('js-menu');
  function closeMenu() {
    menu.dataset.open = 'false';
    menuToggle.setAttribute('aria-expanded', 'false');
    menuToggle.setAttribute('aria-label', 'Menü öffnen');
  }
  menuToggle.addEventListener('click', () => {
    const expanded = menuToggle.getAttribute('aria-expanded') !== 'true';
    menuToggle.setAttribute('aria-expanded', String(expanded));
    menuToggle.setAttribute('aria-label', expanded ? 'Menü schließen' : 'Menü öffnen');
    menu.dataset.open = String(expanded);
  });
  menu.addEventListener('click', event => { if (event.target.closest('a')) closeMenu(); });
  document.addEventListener('click', event => { if (!event.target.closest('.header-shell')) closeMenu(); });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && menuToggle.getAttribute('aria-expanded') === 'true') { closeMenu(); menuToggle.focus(); }
  });
  window.matchMedia('(min-width: 621px)').addEventListener('change', closeMenu);

  if ('IntersectionObserver' in window && !reducedMotion.matches) {
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) if (entry.isIntersecting) {
        entry.target.classList.add('is-visible');
        observer.unobserve(entry.target);
      }
    }, { threshold: 0.08, rootMargin: '0px 0px -15px 0px' });
    document.querySelectorAll('[data-reveal]').forEach(element => {
      if (element.getBoundingClientRect().top > window.innerHeight - 20) element.classList.add('will-reveal');
      observer.observe(element);
    });
    reducedMotion.addEventListener('change', () => {
      if (reducedMotion.matches) {
        observer.disconnect();
        document.querySelectorAll('.will-reveal').forEach(element => element.classList.add('is-visible'));
      }
    });
  }
  const art = $('.hero-art');
  if (art && window.matchMedia('(pointer: fine)').matches) {
    let frame = 0;
    art.addEventListener('pointermove', event => {
      if (reducedMotion.matches || frame) return;
      frame = requestAnimationFrame(() => {
        const bounds = art.getBoundingClientRect();
        art.style.setProperty('--move-x', ((event.clientX - bounds.left) / bounds.width - 0.5) * 7 + 'deg');
        art.style.setProperty('--move-y', ((event.clientY - bounds.top) / bounds.height - 0.5) * -5 + 'deg');
        frame = 0;
      });
    });
    art.addEventListener('pointerleave', () => {
      cancelAnimationFrame(frame);
      frame = 0;
      art.style.setProperty('--move-x', '0deg');
      art.style.setProperty('--move-y', '0deg');
    });
  }
  start();
})();
