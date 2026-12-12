'use strict';
(() => {
  const root = document.querySelector('#uploadDropzone');
  if (!root) return;
  const targets = ['banner', 'before', 'after', 'download'];
  const imageTypes = {png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif'};
  let config = {enabled: false, maxBytes: 0, maxAttachments: 20, imageTypes: Object.values(imageTypes)};
  let assets = [];
  let attachments = [];
  let associations = {};
  let epoch = 0;
  let libraryTarget = 'attachments';
  let pickerTarget = 'attachments';
  let running = 0;
  let dragDepth = 0;
  const jobs = [];
  const picker = $('#uploadPicker');
  const queue = $('#uploadQueue');
  const bytes = value => {
    const n = Math.max(0, Number(value) || 0);
    if (n < 1024) return n + ' B';
    if (n < 1024 ** 2) return (n / 1024).toLocaleString('de-DE', {maximumFractionDigits: 1}) + ' KiB';
    return (n / 1024 ** 2).toLocaleString('de-DE', {maximumFractionDigits: 1}) + ' MiB';
  };
  const isImage = asset => asset?.kind === 'image' || config.imageTypes.includes(asset?.mime);
  const findAsset = id => assets.find(asset => asset.id === id);
  const errorMessage = error => error?.message || 'Die Datei konnte nicht hochgeladen werden.';
  const active = job => ['queued', 'preparing', 'uploading', 'verifying'].includes(job.state);
  const pendingForDraft = () => jobs.some(job => job.epoch === epoch && active(job));
  const assetUrl = asset => url(asset?.url);
  const button = (text, onClick, className = '') => {
    const b = el('button', text, className);
    b.type = 'button';
    b.onclick = onClick;
    return b;
  };
  async function json(path, body, signal) {
    const response = await fetch(path, {method: body === undefined ? 'GET' : 'POST', headers: body === undefined ? undefined : {'Content-Type': 'application/json'}, body: body === undefined ? undefined : JSON.stringify(body), signal});
    let data;
    try { data = await response.json(); } catch { throw Error('Die Server-Antwort konnte nicht gelesen werden.'); }
    if (!response.ok) throw Error(data.error || 'Der Server konnte die Datei nicht verarbeiten.');
    return data;
  }
  function updateConfigUI() {
    $('#chooseFiles').disabled = !config.enabled;
    document.querySelectorAll('[data-upload-target]').forEach(b => b.disabled = !config.enabled);
    root.classList.toggle('upload-disabled', !config.enabled);
    if (!isLive) $('#uploadLimit').textContent = 'Echte Uploads sind im angemeldeten Creator Studio verfügbar.';
    else if (!config.enabled) $('#uploadLimit').textContent = 'Der Dateispeicher ist noch nicht verfügbar. Deine Entwürfe bleiben erhalten.';
    else $('#uploadLimit').textContent = 'Bis ' + bytes(config.maxBytes) + ' pro Datei · bis zu ' + config.maxAttachments + ' Anhänge pro Release';
    renderAttachments();
  }
  function syncLabels() {
    for (const target of targets) {
      const label = document.querySelector('[data-asset-label="' + target + '"]');
      const id = associations[target];
      const asset = findAsset(id) || attachments.find(a => a.id === id);
      if (label) label.textContent = asset ? asset.name + ' · ' + bytes(asset.size) : id ? 'Gespeicherte Datei zugeordnet' : '';
    }
  }
  function setTarget(asset, target) {
    if (!asset || asset.status !== 'ready' || !assetUrl(asset)) throw Error('Diese Datei ist noch nicht verfügbar.');
    if (['attachments','download'].includes(target) && !attachments.some(a=>a.id===asset.id) && attachments.length>=config.maxAttachments) throw Error('Maximal '+config.maxAttachments+' Anhänge pro Release.');
    if (target !== 'attachments') {
      if (target !== 'download' && !isImage(asset)) throw Error('Für Banner und Vergleich werden PNG, JPG, WebP oder GIF benötigt.');
      associations[target] = asset.id;
      field(target).value = asset.url;
    }
    if (target === 'attachments' || target === 'download') {
      if (!attachments.some(a => a.id === asset.id)) {
        if (attachments.length >= config.maxAttachments) throw Error('Maximal ' + config.maxAttachments + ' Anhänge pro Release.');
        attachments.push(asset);
      }
      if (target === 'attachments' && !field('download').value) {
        associations.download = asset.id;
        field('download').value = asset.url;
      }
    }
    markDirty();
    preview();
    syncLabels();
    renderAttachments();
    renderLibrary();
  }
  function removeAttachment(id) {
    attachments = attachments.filter(a => a.id !== id);
    if (associations.download === id) { delete associations.download; field('download').value = ''; }
    markDirty(); preview(); syncLabels(); renderAttachments(); renderLibrary();
  }
  function renderAttachments() {
    const list = $('#draftAttachments');
    list.replaceChildren();
    $('#attachmentCount').textContent = attachments.length + ' / ' + config.maxAttachments;
    if (!attachments.length) {
      list.append(el('p', 'Noch keine Dateien zugeordnet. Lade Dateien hoch oder wähle sie aus deiner Bibliothek.', 'attachments-empty'));
      return;
    }
    for (const attachment of attachments) {
      const asset = findAsset(attachment.id) || attachment;
      const row = el('div', '', 'attachment-row');
      const badge = el('span', String(asset.name || 'FILE').split('.').pop().slice(0,5).toUpperCase(), 'file-badge');
      const text = el('div', '', 'attachment-info');
      text.append(el('strong', asset.name || 'Datei'), el('small', bytes(asset.size) + (associations.download === asset.id ? ' · Hauptdownload' : ' · Anhang')));
      const controls = el('div', '', 'attachment-actions');
      const main = button(associations.download === asset.id ? 'Hauptdatei' : 'Als Hauptdatei', () => { try { setTarget({...asset, status: 'ready'}, 'download'); } catch (error) { say(errorMessage(error), 'error'); } });
      main.disabled = associations.download === asset.id;
      const remove = button('Entfernen', () => removeAttachment(asset.id), 'text-button');
      remove.setAttribute('aria-label', asset.name + ' aus diesem Release entfernen');
      controls.append(main, remove);
      row.append(badge, text, controls);
      list.append(row);
    }
  }
  function renderLibrary() {
    const list = $('#assetLibrary');
    list.replaceChildren();
    const query = $('#assetSearch').value.toLocaleLowerCase('de');
    const ready = assets.filter(asset => !jobs.some(job => job.assetId === asset.id && active(job)));
    $('#libraryCount').textContent = String(ready.length);
    const filtered = ready.filter(asset => String(asset.name).toLocaleLowerCase('de').includes(query) && (!['banner','before','after'].includes(libraryTarget) || isImage(asset)));
    if (!filtered.length) { list.append(el('p', !isLive ? 'Die lokale Vorschau verwendet Bild- und Downloadlinks.' : query ? 'Keine passende Datei gefunden.' : 'Hier erscheinen deine hochgeladenen Dateien.', 'attachments-empty')); return; }
    if (libraryTarget !== 'attachments') {
      const names = {banner:'Banner',before:'Vorher-Bild',after:'Nachher-Bild',download:'Hauptdownload'};
      const note = el('div', '', 'library-target');
      note.append(el('span', 'Auswählen als: ' + names[libraryTarget]), button('Alle Dateien', () => { libraryTarget = 'attachments'; renderLibrary(); }, 'text-button'));
      list.append(note);
    }
    for (const asset of filtered) {
      const row = el('div', '', 'library-row');
      if (isImage(asset) && asset.status === 'ready') { const img = el('img'); img.src = asset.url; img.alt = ''; img.loading = 'lazy'; img.referrerPolicy = 'no-referrer'; row.append(img); }
      else row.append(el('span', String(asset.name).split('.').pop().slice(0,5).toUpperCase(), 'file-badge'));
      const text = el('div', '', 'attachment-info');
      text.append(el('strong', asset.name), el('small', bytes(asset.size) + (asset.status !== 'ready' ? ' · Unvollständiger Upload' : '')));
      const controls = el('div', '', 'attachment-actions');
      if (asset.status === 'ready') controls.append(button('Verwenden', () => { try { setTarget(asset, libraryTarget); say('Datei dem Release zugeordnet. Speichere deinen Entwurf, um die Zuordnung zu übernehmen.'); } catch (error) { say(errorMessage(error), 'error'); } }));
      const remove = button('Löschen', () => task(remove, async () => {
        if (!confirm('„' + asset.name + '“ dauerhaft aus dem Dateispeicher löschen? Verwendete Dateien können nicht gelöscht werden.')) return;
        await json('/api/uploads/delete', {id: asset.id});
        assets = assets.filter(a => a.id !== asset.id);
        renderLibrary(); say('Die Datei wurde gelöscht.');
      }), 'text-button danger');
      remove.disabled = attachments.some(a => a.id === asset.id) || Object.values(associations).includes(asset.id);
      if (remove.disabled) remove.title = 'Diese Datei ist im aktuellen Entwurf zugeordnet.';
      controls.append(remove); row.append(text, controls); list.append(row);
    }
  }
  async function reloadAssets() {
    if (!isLive) { renderLibrary(); return; }
    const data = await json('/api/assets');
    assets = Array.isArray(data) ? data : data.assets || [];
    attachments = attachments.map(attachment => findAsset(attachment.id) || attachment);
    syncLabels(); renderAttachments(); renderLibrary();
  }
  function renderQueue() {
    queue.hidden = !jobs.length;
    queue.replaceChildren();
    for (const job of jobs) {
      const row = el('div', '', 'upload-job ' + job.state);
      const top = el('div', '', 'upload-job-top');
      const details = el('div', '', 'attachment-info');
      details.append(el('strong', job.name), el('small', job.label));
      top.append(details);
      if (active(job)) top.append(button('Abbrechen', () => cancelJob(job), 'text-button'));
      else if (job.state === 'error' && job.file) top.append(button('Erneut versuchen', () => retryJob(job), 'text-button'));
      else top.append(button('×', () => { const index=jobs.indexOf(job); if(index>=0)jobs.splice(index,1); renderQueue(); }, 'text-button'));
      row.append(top);
      if (active(job)) {
        const progress = el('progress'); progress.max = job.total || 1;
        progress.setAttribute('aria-label', 'Upload von ' + job.name);
        if (job.state === 'uploading' && job.computable) progress.value = job.loaded;
        row.append(progress);
      }
      queue.append(row);
    }
  }
  function cancelJob(job) {
    job.canceled = true;
    job.controller?.abort();
    job.state = 'canceled';
    job.label = 'Abgebrochen';
    job.file = null;
    renderQueue();
  }
  function retryJob(job) {
    if (!config.enabled) { say('Der Dateispeicher ist noch nicht verfügbar.', 'error'); return; }
    job.state = 'queued'; job.label = 'Wartet auf Upload'; job.loaded = 0; job.canceled = false; job.assetId = null; job.controller = null;
    renderQueue(); pump();
  }
  async function removePending(job) {
    if (!job.assetId) return;
    try { await json('/api/uploads/delete', {id: job.assetId}); } catch { /* A verified or otherwise referenced file stays manageable in the library. */ }
  }
  function putFile(job, spec) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      const cancel = () => { xhr.abort(); reject(new DOMException('Upload abgebrochen.', 'AbortError')); };
      const cleanup = () => job.controller.signal.removeEventListener('abort', cancel);
      xhr.open(spec.method || 'PUT', spec.url, true);
      xhr.withCredentials = false;
      for (const [name, value] of Object.entries(spec.headers || {})) xhr.setRequestHeader(name, value);
      xhr.upload.onprogress = event => {
        if (job.canceled) return;
        job.loaded = event.loaded; job.total = event.total || job.file.size; job.computable = event.lengthComputable;
        job.label = event.lengthComputable ? Math.min(100, Math.floor(event.loaded/event.total*100)) + '% übertragen · ' + bytes(event.loaded) + ' / ' + bytes(event.total) : bytes(event.loaded) + ' übertragen';
        renderQueue();
      };
      xhr.onload = () => { cleanup(); if (xhr.status >= 200 && xhr.status < 300) resolve(); else reject(Error('Dateiübertragung fehlgeschlagen (Status ' + xhr.status + '). Bitte erneut versuchen.')); };
      xhr.onerror = () => { cleanup(); reject(Error('Verbindung zum Dateispeicher unterbrochen. Bitte erneut versuchen.')); };
      xhr.onabort = () => { cleanup(); reject(new DOMException('Upload abgebrochen.', 'AbortError')); };
      xhr.ontimeout = () => { cleanup(); reject(Error('Die Übertragung hat zu lange gedauert. Bitte erneut versuchen.')); };
      xhr.timeout = 20 * 60 * 1000;
      job.controller.signal.addEventListener('abort', cancel, {once:true});
      if (job.controller.signal.aborted) { cancel(); return; }
      xhr.send(job.file);
    });
  }
  async function upload(job) {
    job.controller = new AbortController();
    try {
      job.state = 'preparing'; job.label = 'Upload wird vorbereitet …'; renderQueue();
      const ext = job.name.split('.').pop().toLowerCase();
      const mime = imageTypes[ext] || job.file.type || 'application/octet-stream';
      const kind = config.imageTypes.includes(mime) ? 'image' : 'file';
      const prepared = await json('/api/uploads/init', {name:job.name,size:job.file.size,mime,kind}, job.controller.signal);
      job.assetId = prepared.asset.id;
      if (job.canceled) throw new DOMException('Upload abgebrochen.', 'AbortError');
      if (prepared.maxBytes && job.file.size > prepared.maxBytes) throw Error('Diese Datei überschreitet das aktuelle Limit von ' + bytes(prepared.maxBytes) + '.');
      const uploadUrl = new URL(prepared.upload.url);
      if (uploadUrl.protocol !== 'https:') throw Error('Der Dateispeicher hat keine gültige Upload-Adresse geliefert.');
      job.state = 'uploading'; job.label = 'Datei wird übertragen …'; renderQueue();
      await putFile(job, prepared.upload);
      if (job.canceled) throw new DOMException('Upload abgebrochen.', 'AbortError');
      job.state = 'verifying'; job.label = 'Übertragen · wird jetzt geprüft und gespeichert …'; renderQueue();
      const completed = await json('/api/uploads/complete', {id:job.assetId}, job.controller.signal);
      if (job.canceled) throw new DOMException('Upload abgebrochen.', 'AbortError');
      const asset = completed.asset;
      if (!asset || asset.status !== 'ready' || !assetUrl(asset)) throw Error('Die Datei wurde noch nicht erfolgreich bestätigt. Bitte erneut versuchen.');
      assets = [asset, ...assets.filter(a => a.id !== asset.id)];
      job.assetId = null;
      if (job.epoch === epoch) {
        try { setTarget(asset, job.target); job.label = 'Hochgeladen & zugeordnet · ' + bytes(asset.size); }
        catch (error) { job.label = 'Hochgeladen · in Bibliothek gespeichert. ' + errorMessage(error); }
      } else { job.label = 'Hochgeladen · in der Bibliothek verfügbar'; }
      job.state = 'done'; job.file = null;
      renderLibrary(); renderQueue();
    } catch (error) {
      const canceled = job.canceled || error.name === 'AbortError';
      job.state = canceled ? 'canceled' : 'error'; job.label = canceled ? 'Abgebrochen' : errorMessage(error);
      await removePending(job);
      if (canceled) job.file = null;
      renderQueue();
    }
  }
  function pump() {
    while (running < 2) {
      const next = jobs.find(job => job.state === 'queued');
      if (!next) return;
      running++;
      next.state = 'preparing';
      upload(next).finally(() => { running--; pump(); });
    }
  }
  function enqueue(files, target = 'attachments') {
    if (!config.enabled) { say(isLive ? 'Der Dateispeicher ist noch nicht verfügbar.' : 'Öffne den Creator-Login, um echte Dateien hochzuladen.', 'error'); return; }
    for (const file of files) {
      const job = {id:crypto.randomUUID(),file,name:file.name,total:file.size,loaded:0,state:'queued',label:'Wartet auf Upload',target,epoch,canceled:false,controller:null,assetId:null};
      if (!file.size) { job.state='error';job.label='Die Datei ist leer.';job.file=null; }
      else if (file.size>config.maxBytes) { job.state='error';job.label='Zu groß: '+bytes(file.size)+' · Limit '+bytes(config.maxBytes);job.file=null; }
      else if (['banner','before','after'].includes(target) && !imageTypes[file.name.split('.').pop().toLowerCase()] && !config.imageTypes.includes(file.type)) { job.state='error';job.label='Für dieses Bild bitte PNG, JPG, WebP oder GIF auswählen.';job.file=null; }
      else if (['attachments','download'].includes(target) && attachments.length+jobs.filter(j=>j.epoch===epoch&&active(j)&&['attachments','download'].includes(j.target)).length>=config.maxAttachments) {job.state='error';job.label='Maximal '+config.maxAttachments+' Anhänge pro Release.';job.file=null;}
      jobs.push(job);
    }
    renderQueue(); pump();
  }
  function choose(target) {
    if (!config.enabled) return;
    pickerTarget = target;
    picker.multiple = target === 'attachments';
    picker.accept = ['banner','before','after'].includes(target) ? config.imageTypes.join(',') : '';
    picker.value = '';
    picker.click();
  }
  $('#chooseFiles').onclick = () => choose('attachments');
  picker.onchange = () => { enqueue([...picker.files], pickerTarget); picker.value=''; };
  document.querySelectorAll('[data-upload-target]').forEach(b => b.onclick = () => choose(b.dataset.uploadTarget));
  document.querySelectorAll('[data-library-target]').forEach(b => b.onclick = () => { libraryTarget=b.dataset.libraryTarget; $('.asset-library').open=true; renderLibrary(); $('.asset-library').scrollIntoView({block:'nearest',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'}); });
  $('#assetSearch').oninput = renderLibrary;
  $('#refreshAssets').onclick = event => task(event.currentTarget, reloadAssets);
  root.addEventListener('dragenter', event => { event.preventDefault(); if(config.enabled){dragDepth++;root.classList.add('drag-over');} });
  root.addEventListener('dragover', event => { event.preventDefault(); if(event.dataTransfer)event.dataTransfer.dropEffect=config.enabled?'copy':'none'; });
  root.addEventListener('dragleave', event => { event.preventDefault(); dragDepth=Math.max(0,dragDepth-1);if(!dragDepth)root.classList.remove('drag-over'); });
  root.addEventListener('drop', event => { event.preventDefault();dragDepth=0;root.classList.remove('drag-over');enqueue([...(event.dataTransfer?.files||[])], 'attachments'); });
  for (const target of targets) field(target).addEventListener('input', () => {
    const asset = findAsset(associations[target]) || attachments.find(a=>a.id===associations[target]);
    if (associations[target] && (!asset || field(target).value.trim()!==asset.url)) { delete associations[target]; syncLabels(); renderAttachments(); }
  });
  window.ModStudioUploads = Object.freeze({
    setDraft(item) {
      epoch++;
      attachments = Array.isArray(item?.attachments) ? structuredClone(item.attachments) : [];
      associations = {};
      for(const target of targets)if(item?.[target+'AssetId'])associations[target]=item[target+'AssetId'];
      libraryTarget='attachments';
      syncLabels();renderAttachments();renderLibrary();
    },
    snapshot() {
      const data={attachments:attachments.map(a=>({id:a.id,name:a.name,size:a.size,mime:a.mime,url:a.url,kind:a.kind,status:a.status||'ready'}))};
      for(const target of targets)data[target+'AssetId']=associations[target]||null;
      return data;
    },
    cancelAll() { for (const job of jobs.filter(active)) cancelJob(job); },
    busy: pendingForDraft,
    hasActiveUploads: () => jobs.some(active),
    refresh: reloadAssets,
  });
  updateConfigUI();renderLibrary();
  if(isLive) json('/api/uploads/config').then(data=>{config={...config,...data};updateConfigUI();return reloadAssets();}).catch(error=>{updateConfigUI();$('#uploadLimit').textContent=errorMessage(error);});
})();
