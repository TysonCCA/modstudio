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
  const pageTitle = 'MOD STUDIO — Dein Spiel. Dein Stil.';
  let mods = [];
  let loading = false;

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
      const url = new URL(value, location.href);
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
      (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0));
    result.textContent = list.length + ' ' + (list.length === 1 ? 'Release' : 'Releases');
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
    const download = safeURL(mod.download);
    const actions = node('div', null, 'actions');
    if (download && !mod.role && !mod.locked) {
      const anchor = link(mod.buttonLabel || 'Download', download, 'btn primary');
      anchor.append(icon('arrow-up'));
      actions.append(anchor);
    } else actions.append(node('p', 'Für dieses Release ist noch kein öffentlicher Download hinterlegt.', 'sub'));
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
  function route() {
    const id = new URLSearchParams(location.search).get('mod');
    if (id) {
      const mod = mods.find(mod => mod.id === id);
      if (mod) { detail(mod); return; }
      filters.hidden = true;
      const notice = empty('Dieses Release ist nicht verfügbar.', 'Vielleicht wurde es verschoben oder noch nicht veröffentlicht.', { kicker: 'RELEASE NICHT GEFUNDEN' });
      notice.append(routeLink('Zur Collection', null));
      result.textContent = 'Nicht gefunden';
      document.title = 'Release nicht verfügbar · MOD STUDIO';
      return;
    }
    draw();
  }
  async function start() {
    if (loading) return;
    loading = true;
    result.textContent = 'Collection wird geladen …';
    try {
      const response = await fetch('./catalog.json', { cache: 'no-cache' });
      if (!response.ok) throw new Error('Katalog nicht erreichbar');
      const data = await response.json();
      if (!data || !Array.isArray(data.mods)) throw new Error('Ungültiger Katalog');
      const seen = new Set();
      mods = data.mods.filter(mod => mod && typeof mod.id === 'string' && mod.id.trim() && typeof mod.title === 'string' &&
        mod.title.trim() && mod.published !== false && !mod.role && !mod.locked && !seen.has(mod.id) && seen.add(mod.id));
      category.replaceChildren(new Option('Alle Kategorien', ''));
      for (const value of [...new Set(mods.map(mod => mod.category).filter(value => typeof value === 'string' && value))].sort()) {
        category.append(new Option(value, value));
      }
      route();
    } catch {
      filters.hidden = true;
      result.textContent = 'Collection gerade nicht verfügbar';
      const notice = empty('Ein kurzer Zwischenstopp.', 'Die Collection konnte gerade nicht geladen werden. Versuch es noch einmal.', { kicker: 'VERBINDUNG UNTERBROCHEN' });
      notice.append(button('Erneut versuchen', start), document.createTextNode(' '), link('Zum Discord ↗', invite));
    } finally { loading = false; }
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
  if (window.matchMedia('(pointer: fine)').matches) {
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
