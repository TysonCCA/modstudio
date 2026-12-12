'use strict';
let studioState=null,activePage='composer';const manage=$('#management');
function openComposer(){activePage='composer';manage.hidden=true;$('#composer').hidden=false;$('.header-controls').hidden=false;$('.mobile-view-switch').hidden=false;$('#pageLabel').textContent='Composer';document.querySelectorAll('[data-page]').forEach(x=>x.classList.remove('active'));}
window.openComposer=openComposer;
function make(tag,txt,cls){return el(tag,txt,cls);}
function action(label,fn,cls){const b=make('button',label,cls);b.type='button';b.onclick=()=>task(b,fn);return b;}
function section(title,sub){const p=make('section','','panel');p.append(make('div',sub,'eyebrow'),make('h2',title));return p;}
function labelInput(label,value='',type='text'){const l=make('label',label),n=make(type==='textarea'?'textarea':'input');if(type!=='textarea')n.type=type;n.value=value;n.setAttribute('aria-label',label);l.append(n);return [l,n];}
function renderBlocks(){const root=$('#blocks');root.replaceChildren();$('#blockCount').textContent=blocks.length+' / 12';if(!blocks.length){const empty=make('div','','components-empty');empty.append(make('strong','So individuell wie dein Release.'),document.createTextNode('Ergänze Text, Bilder, Trennlinien oder eigene Links.'));root.append(empty);}blocks.forEach((b,index)=>{const box=make('div','','block-editor');box.draggable=true;box.ondragstart=event=>{if(['INPUT','TEXTAREA'].includes(event.target.tagName)){event.preventDefault();return;}event.dataTransfer.setData('text/plain',String(index));event.dataTransfer.effectAllowed='move';};box.ondragover=event=>event.preventDefault();box.ondrop=event=>{event.preventDefault();const raw=event.dataTransfer.getData('text/plain');if(!/^\d+$/.test(raw))return;const from=Number(raw);if(from<0||from>=blocks.length||from===index)return;blocks.splice(index,0,blocks.splice(from,1)[0]);renderBlocks();preview();markDirty();};const top=make('div','','block-top'),names={text:'TEXT',image:'BILD',divider:'TRENNLINIE',button:'BUTTON'};top.append(make('span',String(index+1).padStart(2,'0')+' / '+(names[b.type]||'BLOCK'),'eyebrow'));const controls=make('div','','actions');for(const [label,delta] of [['↑',-1],['↓',1]]){const button=action(label,async()=>{if(index+delta<0||index+delta>=blocks.length)return;[blocks[index],blocks[index+delta]]=[blocks[index+delta],blocks[index]];renderBlocks();preview();markDirty();});button.disabled=index+delta<0||index+delta>=blocks.length;button.setAttribute('aria-label','Block '+(index+1)+(delta<0?' nach oben':' nach unten'));controls.append(button);}const remove=action('×',async()=>{blocks.splice(index,1);renderBlocks();preview();markDirty();},'danger');remove.setAttribute('aria-label','Block '+(index+1)+' entfernen');controls.append(remove);top.append(controls);box.append(top);const fields=b.type==='text'?[['content','Text · Discord Markdown','textarea']]:b.type==='image'?[['url','Bild-URL','url'],['caption','Bildbeschreibung','text']]:b.type==='button'?[['label','Button-Text','text'],['url','Ziel-URL','url']]:[];for(const [key,label,type] of fields){const [lab,n]=labelInput(label,b[key]||'',type);if(key==='content')n.maxLength=650;if(key==='label')n.maxLength=80;if(type==='url')n.placeholder='https://…';n.oninput=()=>{b[key]=n.value;preview();markDirty();};box.append(lab);}if(b.type==='divider')box.append(make('p','Eine feine Trennlinie gibt deiner Nachricht Struktur.','muted small'));root.append(box);});document.querySelectorAll('[data-add]').forEach(b=>b.disabled=blocks.length>=12);}
window.renderBlocks=renderBlocks;
for(const b of document.querySelectorAll('[data-add]'))b.onclick=()=>{if(blocks.length>=12)return say('Maximal 12 zusätzliche Blöcke.');blocks.push({type:b.dataset.add});renderBlocks();preview();markDirty();};renderBlocks();
const templates={
 release:{title:'Ein neuer Look für FiveM',subtitle:'MOD COLLECTION / RELEASE',category:'Visuals',version:'v1.0.0',description:'**Dein nächstes Upgrade.**\n\nBeschreibe hier deinen Mod und die wichtigsten Details.',extra:'**Installation**\n1. Sichere deine ursprünglichen Dateien.\n2. Folge der mitgelieferten Anleitung.'},
 update:{title:'Das nächste Update ist da',subtitle:'RELEASE / CHANGELOG',description:'**Was ist neu?**\n• Neue Funktionen\n• Verbesserungen\n• Fehlerbehebungen',extra:'**Installation**\nBeachte die Hinweise beim Wechsel von der vorherigen Version.'},
 rules:{title:'Ein guter Ort für alle.',subtitle:'COMMUNITY / REGELN',description:'**01 — Respekt**\nBehandle andere so, wie du selbst behandelt werden möchtest.\n\n**02 — Privatsphäre**\nTeile keine persönlichen Daten anderer Mitglieder.\n\n**03 — Downloads**\nBeachte die Nutzungsbedingungen der einzelnen Mods.'},
 faq:{title:'Gut zu wissen.',subtitle:'SUPPORT / FAQ',description:'**Wo finde ich die Mods?**\nIn unserer Mod Collection.\n\n**Wo bekomme ich Unterstützung?**\nFrag uns direkt in der Discord Community.'},
 announce:{title:'Neuigkeiten aus dem Studio',subtitle:'COMMUNITY / NEWS',description:'Was steht an? Teile deine Ankündigung mit der Community.'},
 welcome:{title:'Schön, dass du da bist.',subtitle:'WELCOME TO MOD STUDIO',description:'Entdecke die Mod Collection, lerne die Community kennen und mach FiveM zu deinem eigenen Erlebnis.'}
};
$('#template').onchange=event=>{const template=templates[event.target.value];if(!template)return;if((field('title').value||field('description').value)&&!confirm('Titel und Beschreibung durch diese Vorlage ersetzen?')){event.target.value='';return;}for(const [key,value] of Object.entries(template))field(key).value=value;preview();markDirty();event.target.value='';};$('#itemSearch').oninput=renderItems;
$('#duplicate').onclick=event=>task(event.currentTarget,async()=>{if(!current)throw Error('Speichere deinen Entwurf zuerst, um ihn zu duplizieren.');if(dirty)await save();const copy=await api('/api/studio/duplicate',{id:current});await refresh();select(copy,copy.type,true);say('Eine eigene Kopie ist bereit.');});
$('#deleteItem').onclick=event=>task(event.currentTarget,async()=>{if(!current)throw Error('Dieser Entwurf wurde noch nicht gespeichert.');if(!confirm(isLive?'Diesen Entwurf löschen? Er wird auch aus dem Website-Katalog entfernt. Bereits gesendete Discord-Nachrichten bleiben bestehen.':'Diesen lokalen Entwurf löschen? Bereits veröffentlichte Nachrichten und der Website-Katalog bleiben bestehen.'))return;await api('/api/studio/delete',{id:current});await refresh();select(null,'mod',true);say(isLive?'Der Entwurf wurde aus dem Workspace gelöscht.':'Der lokale Entwurf wurde gelöscht.');});
async function loadState(){studioState=await api('/api/studio/state');const s=studioState.settings;window.brandName=String(s.brand||'MOD STUDIO').slice(0,40);window.brandAccent=/^#[0-9a-f]{6}$/i.test(s.accent)?s.accent:'#b4a1ed';document.documentElement.style.setProperty('--accent',window.brandAccent);const brand=document.querySelector('.brand div');brand.replaceChildren(document.createTextNode(window.brandName),make('small','CREATOR WORKSPACE'));document.querySelector('.bot strong').textContent=window.brandName;document.querySelector('.mark').textContent=window.brandName.slice(0,1);document.querySelector('.avatar').textContent=window.brandName.slice(0,1);return studioState;}
function listRow(title,sub,buttons=[]){const row=make('div','','record'),text=make('div');text.append(make('strong',title),make('p',sub,'muted small'));row.append(text,...buttons);return row;}
function localDate(value){const date=new Date(value);return Number.isNaN(date.getTime())?'Lokal gespeichert':new Intl.DateTimeFormat('de-DE',{dateStyle:'medium',timeStyle:'short'}).format(date);}
async function showPage(page){activePage=page;manage.hidden=false;$('#composer').hidden=true;$('.header-controls').hidden=true;$('.mobile-view-switch').hidden=true;document.querySelectorAll('[data-page]').forEach(x=>x.classList.toggle('active',x.dataset.page===page));$('#newMod').classList.remove('active');$('#newMsg').classList.remove('active');$('#heading').replaceChildren(document.createTextNode(page==='overview'?'Dein Workspace':'Deine Handschrift'),make('span','.','heading-dot'));$('#pageDescription').textContent=page==='overview'?'Alles, was du erschaffst. An einem Ort.':'Mach das Studio zu deinem eigenen.';$('#pageLabel').textContent=page==='overview'?'Übersicht':'Einstellungen';say('');closeSidebar();manage.replaceChildren(make('p','Workspace wird geladen …','muted'));await Promise.all([loadState(),refresh()]);if(activePage!==page)return;manage.replaceChildren();const state=studioState,s=state.settings;if(page==='overview'){
 const metrics=make('div','','metric-grid');for(const [label,num,caption] of [['MOD RELEASES',items.filter(x=>x.type==='mod').length,isLive?'Im Workspace gespeichert':'Lokale Entwürfe'],['NACHRICHTEN',items.filter(x=>x.type==='message').length,'Bereit für deine Ideen'],['IM KATALOG',items.filter(x=>x.published&&x.type==='mod'&&!x.role).length,isLive?'Auf der Website sichtbar':'Für den Export freigegeben']]){const p=make('div','','panel metric');p.append(make('div',label,'eyebrow'),make('strong',String(num)),make('small',caption));metrics.append(p);}manage.append(metrics);
 const releases=section('Deine letzten Entwürfe.','KEEP CREATING');for(const item of items.slice(0,12))releases.append(listRow(item.title,(item.type==='mod'?'Mod Release':'Nachricht')+' · '+localDate(item.updatedAt||item.createdAt),[action('Bearbeiten ↗',async()=>select(item))]));if(!items.length){releases.append(make('p','Hier ist noch Platz für deine nächste Idee.','empty-management'),action('Ersten Release erstellen',async()=>select(null,'mod'),'primary'));}manage.append(releases);
 const activity=section('Was zuletzt passiert ist.','WORKSPACE ACTIVITY');for(const entry of state.audit.slice(0,8))activity.append(listRow(entry.action,entry.detail+' · '+localDate(entry.at)));if(!state.audit.length)activity.append(make('p','Deine Aktivitäten erscheinen hier, sobald du einen Entwurf speicherst.','empty-management'));manage.append(activity);return;}
 const identity=section('Eine klare Identität.','YOUR BRAND'),inputs={};for(const [key,label,type] of [['brand','Studio-Name','text'],['tagline','Dein Leitsatz','text'],['accent','Standard-Akzentfarbe','color']]){const [lab,n]=labelInput(label,s[key],type);if(type==='text')n.maxLength=key==='brand'?40:150;if(type==='color'){n.style.width='64px';n.style.height='40px';n.style.padding='4px';n.style.border='1px solid var(--line)';n.style.borderRadius='8px';n.style.background='transparent';}inputs[key]=n;identity.append(lab);}identity.append(make('p',isLive?'Diese Einstellungen gelten für deinen Workspace und neue Entwürfe.':'Diese Einstellungen gelten für die Vorschau und neue Entwürfe in diesem Browser.','muted small'),action('Design speichern',async()=>{const brand=inputs.brand.value.trim();if(!brand)throw Error('Gib deinem Studio einen Namen.');await api('/api/studio/settings',{brand,tagline:inputs.tagline.value.trim(),accent:inputs.accent.value});await loadState();say('Dein Studio-Design wurde gespeichert.');},'primary'));manage.append(identity);
 const access=section(isLive?'Dein Creator-Zugang.':'Die lokale Vorschau.','YOUR WORKSPACE');access.append(listRow('Arbeitsbereich',isLive?'Angemeldetes Creator Studio':'Öffentliche Vorschau ohne Anmeldung',[make('span',isLive?'Angemeldet':'Demo','tag')]));access.append(listRow('Entwürfe',isLive?'Dauerhaft im Workspace gespeichert':'In diesem Browser gespeichert'));access.append(listRow('Discord-Versand',isLive?(state.configured?.['Discord backend']?'Versand konfiguriert · Kanalzugriff wird beim Laden geprüft.':'Noch nicht für den Versand konfiguriert.'):'Im angemeldeten Creator Studio verfügbar.'));if(!isLive){const a=make('a','Creator-Login öffnen ↗','button-link');a.href='https://modstudio-discord.onrender.com/login';access.append(a);}manage.append(access);
 const backup=section('Deine Arbeit, gesichert.','WORKSPACE BACKUP');backup.append(make('p','Exportiere Entwürfe, Dateiverweise und Studio-Einstellungen als JSON. Die Dateien selbst sind nicht im Backup enthalten.','muted'),action('Workspace exportieren',async()=>{const data=await api('/api/studio/export',{}),a=make('a'),objectURL=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)+'\n'],{type:'application/json'}));a.href=objectURL;a.download='mod-studio-workspace.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(objectURL),1000);say('Dein Workspace-Export ist bereit.');}));
 const transfer=make('div','','migration-tools');
 transfer.append(action('Backup importieren',async()=>chooseWorkspaceBackup()),action('Altes Browser-Backup herunterladen',async()=>downloadLegacyBackup()));
 backup.append(transfer,make('p',isLive?'Importierte Einträge werden als neue, unveröffentlichte Entwürfe angelegt. Bestehende Entwürfe und das alte Browser-Backup bleiben erhalten.':'Ein Import erstellt neue lokale Entwürfe. Deine vorhandenen Daten bleiben erhalten.','muted small'));
 const progress=make('p','','import-progress');progress.id='workspaceImportProgress';progress.setAttribute('role','status');backup.append(progress);manage.append(backup);
}
for(const b of document.querySelectorAll('[data-page]'))b.onclick=()=>task(b,()=>showPage(b.dataset.page));
loadState().then(()=>{if(!current&&!dirty&&field('footer').value==='MOD STUDIO'){field('footer').value=window.brandName;field('color').value=window.brandAccent;preview();}}).catch(error=>say(error.message,'error'));

// Import is always an explicit copy operation. The original browser record is never modified.
let importRunning=false;
const migrationMarkerKey='mod-studio-browser-imported-v1';
function downloadJSONText(text,name){const objectURL=URL.createObjectURL(new Blob([text],{type:'application/json'})),a=make('a');a.href=objectURL;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(objectURL),1000);}
function downloadLegacyBackup(){const data=window.ModStudioLocalDrafts?.export();if(!data)throw Error('Kein Browser-Backup verfügbar.');downloadJSONText(data,'mod-studio-browser-backup.json');}
function readImportMarkers(){try{const raw=JSON.parse(localStorage.getItem(migrationMarkerKey)||'{}');return raw&&typeof raw==='object'&&!Array.isArray(raw)?raw:{};}catch{return {};}}
async function fingerprint(item){const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(item)));return Array.from(new Uint8Array(hash),byte=>byte.toString(16).padStart(2,'0')).join('');}
function importProgress(message){const banner=$('#migrationProgress'),settings=$('#workspaceImportProgress');if(banner)banner.textContent=message;if(settings)settings.textContent=message;}
async function importDrafts(source,{legacy=false}={}){
 if(importRunning)throw Error('Ein Import läuft bereits.');
 const list=Array.isArray(source)?source:Array.isArray(source?.items)?source.items:Array.isArray(source?.mods)?source.mods:null;
 if(!list)throw Error('Das Backup muss eine Liste von Entwürfen enthalten.');
 if(!list.length)throw Error('Dieses Backup enthält keine Entwürfe.');
 if(list.length>500)throw Error('Bitte teile Backups mit mehr als 500 Entwürfen in kleinere Dateien auf.');
 importRunning=true;
 const markers=readImportMarkers();let imported=0,skipped=0;const failures=[];
 try{
  for(let index=0;index<list.length;index++){
   const entry=list[index];
   if(!entry||typeof entry!=='object'||!String(entry.title||'').trim()){failures.push('Eintrag '+(index+1)+': Titel fehlt.');continue;}
   const hash=legacy?await fingerprint(entry):null;
   if(hash&&markers[hash]){skipped++;continue;}
   importProgress('Importiere '+(index+1)+' / '+list.length+' · '+String(entry.title));
   const draft=structuredClone(entry);delete draft.id;delete draft.createdAt;delete draft.updatedAt;draft.published=false;draft.type=draft.type==='message'?'message':'mod';
   try{
    const saved=await api('/api/items',draft);imported++;
    if(hash){markers[hash]={id:saved.id,at:new Date().toISOString()};try{localStorage.setItem(migrationMarkerKey,JSON.stringify(markers));}catch{/* The preserved original backup remains available even if import markers cannot be written. */}}
   }catch(error){failures.push(String(entry.title)+': '+error.message);if([401,403,429,500,502,503].includes(error.status)){const remaining=list.length-index-1;if(remaining)failures.push(remaining+' weitere Einträge wurden nach dem Serverfehler nicht bearbeitet.');break;}}
  }
  await refresh();
  const summary=imported+' Entwürfe importiert.'+(skipped?' '+skipped+' bereits importierte übersprungen.':'')+(failures.length?'\nNicht importiert: '+failures.join('\n'):'')+'\nDeine Originaldaten bleiben unverändert.';
  importProgress(summary);say(imported?'Import abgeschlossen. Neue Einträge sind als Entwürfe gespeichert.':'Es wurden keine neuen Entwürfe importiert.',failures.length?'error':'info');
  if(legacy)await showLegacyMigration(false);
 }finally{importRunning=false;}
}
function chooseWorkspaceBackup(){const input=make('input');input.type='file';input.accept='.json,application/json';input.onchange=async()=>{const file=input.files?.[0];if(!file)return;if(file.size>10*1024*1024){say('Das JSON-Backup darf maximal 10 MiB groß sein.','error');return;}try{const content=JSON.parse(await file.text());await importDrafts(content);}catch(error){say(error.message||'Das Backup konnte nicht importiert werden.','error');}};input.click();}
async function showLegacyMigration(clearProgress=true){
 if(!isLive||!window.ModStudioLocalDrafts)return;
 const info=window.ModStudioLocalDrafts.inspect();
 if(!info.present||(!info.error&&!info.state?.items?.length))return;
 const box=$('#migrationNotice');box.hidden=false;
 $('#exportLocalDrafts').onclick=()=>{try{downloadLegacyBackup();}catch(error){say(error.message,'error');}};
 if(info.error){$('#migrationTitle').textContent='Dein bisheriges Browser-Backup ist noch vorhanden.';$('#migrationDescription').textContent=info.error;$('#importLocalDrafts').disabled=true;return;}
 const markers=readImportMarkers();let pending=0;for(const item of info.state.items)if(!markers[await fingerprint(item)])pending++;
 $('#migrationTitle').textContent=info.state.items.length+' frühere Browser-Entwürfe gefunden';
 $('#migrationDescription').textContent=pending?pending+' davon können als neue Entwürfe in deinen Workspace übernommen werden. Die ursprünglichen Browserdaten bleiben erhalten.':'Diese Browser-Entwürfe wurden bereits importiert. Das ursprüngliche Backup bleibt hier verfügbar.';
 $('#importLocalDrafts').disabled=!pending;
 $('#importLocalDrafts').onclick=async event=>{await task(event.currentTarget,()=>importDrafts(window.ModStudioLocalDrafts.inspect().state,{legacy:true}));await showLegacyMigration(false);};
 if(clearProgress)$('#migrationProgress').textContent='';
}
showLegacyMigration().catch(error=>say(error.message,'error'));

// This status is a real server/Discord check; configured credentials alone never show a ready bot.
let checkedBotStatus=null;
async function checkBotStatus(){
 if(!isLive){$('#botStatusLabel').textContent='Lokale Vorschau';$('#botStatusDetail').textContent='Verbinde dich über den Creator-Login, um deinen Bot zu prüfen.';return;}
 const label=$('#botStatusLabel'),detail=$('#botStatusDetail'),box=$('#botConnection');
 label.textContent='Verbindung wird geprüft …';detail.textContent='Serverzugriff, Kanäle und Bot-Verbindung werden geprüft.';
 try{
  const data=await api('/api/bot/status');checkedBotStatus=data;
  label.textContent=data.label||'Verbindung geprüft';detail.textContent=data.detail||'';
  box.dataset.state=data.readyForPublish?'ready':data.state==='connecting'?'unknown':'error';
  if(data.gateway?.connected){detail.textContent+=(detail.textContent?' ':'')+(data.gateway.commandsReady?'Bot verbunden · Befehle bereit.':'Bot verbunden · Befehle werden eingerichtet.');}
  const invite=$('#inviteBot');
  try{const u=new URL(data.inviteUrl);if(u.origin==='https://discord.com'&&u.pathname.includes('/oauth2/authorize')){invite.href=u.href;invite.hidden=false;}else invite.hidden=true;}catch{invite.hidden=true;}
  if(data.bot?.username)document.querySelector('.bot strong').textContent=data.bot.username;
  let checkedAt=new Date(data.checkedAt||Date.now());if(Number.isNaN(checkedAt.getTime()))checkedAt=new Date();$('#botCheckedAt').textContent='Geprüft '+new Intl.DateTimeFormat('de-DE',{hour:'2-digit',minute:'2-digit',second:'2-digit'}).format(checkedAt);
  if(Array.isArray(data.channels)){const selected=$('#channels').value;$('#channels').replaceChildren(new Option('Kanal auswählen …',''),...data.channels.map(channel=>{const option=new Option('#'+channel.name+(channel.sendable===false?' · kein Sendezugriff':''),channel.id);option.disabled=channel.sendable===false;return option;}));if(data.channels.some(channel=>channel.id===selected&&channel.sendable!==false))$('#channels').value=selected;}
 }catch(error){checkedBotStatus=null;box.dataset.state='error';label.textContent='Verbindung nicht bestätigt';detail.textContent=error.message;$('#botCheckedAt').textContent='';throw error;}
}
$('#checkBotStatus').onclick=event=>task(event.currentTarget,checkBotStatus);
if(isLive)window.ModStudioAuth?.ready.then(()=>checkBotStatus()).catch(()=>{});else checkBotStatus();
