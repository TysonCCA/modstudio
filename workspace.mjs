import {randomUUID} from 'node:crypto';

// Default policy; MAX_UPLOAD_BYTES can override it for each running application.
export const MAX_ASSET_BYTES = 1024 * 1024 * 1024;
// Neon single-PUT ceiling: https://neon.com/docs/storage/overview#limits
export const MAX_SINGLE_PUT_BYTES = 5 * 1024 * 1024 * 1024;
export const MAX_ATTACHMENTS = 20;
export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const IMAGE_EXTENSIONS = {png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',gif:'image/gif'};
const TYPES = {zip:'application/zip',rar:'application/vnd.rar','7z':'application/x-7z-compressed'};
export function problem(message, status=400) { const error=new Error(message);error.status=status;throw error; }
export function resolveUploadLimit(value) {
  if(value===undefined||value===null)return MAX_ASSET_BYTES;
  const raw=String(value).trim(),bytes=/^\d+$/.test(raw)?Number(raw):NaN;
  if(!Number.isSafeInteger(bytes)||bytes<1||bytes>MAX_SINGLE_PUT_BYTES)throw Error(`MAX_UPLOAD_BYTES muss eine ganze Byte-Anzahl zwischen 1 und ${MAX_SINGLE_PUT_BYTES} (5 GiB) sein.`);
  return bytes;
}
export function uploadLimitLabel(bytes) {
  for(const [unit,divisor] of [['GiB',1024**3],['MiB',1024**2],['KiB',1024]])if(bytes%divisor===0)return `${bytes/divisor} ${unit}`;
  return `${new Intl.NumberFormat('de-DE').format(bytes)} Byte`;
}
export function validateUploadSize(size,maxBytes=MAX_ASSET_BYTES) {
  if(!Number.isSafeInteger(size)||size<=0)problem('Leere oder ungültige Dateien können nicht hochgeladen werden.');
  if(size>maxBytes)problem(`Eine Datei darf höchstens ${uploadLimitLabel(maxBytes)} groß sein.`,413);
}
const text=(value,max=1000)=>typeof value==='string'?value.trim().slice(0,max):'';
export function httpsURL(value) { try { const url=new URL(value);return url.protocol==='https:'&&!url.username&&!url.password?url.href.slice(0,2000):''; } catch{return '';} }
export function assetURL(origin,id) { return `${origin}/files/${id}`; }
export function assetView(asset, origin) { return {id:asset.id,name:asset.name,size:asset.size,mime:asset.mime,url:assetURL(origin,asset.id),kind:asset.kind,status:asset.status,createdAt:asset.createdAt}; }
export function safeName(value) {
  const name=String(value||'').normalize('NFKC').split(/[\\/]/).at(-1).replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,'').trim().replace(/\s+/g,' ');
  if(!name||name==='.'||name==='..')problem('Bitte wähle eine Datei mit einem gültigen Namen.');
  if(name.length>160){const extension=name.match(/\.[a-z0-9]{1,12}$/i)?.[0]||'';return name.slice(0,160-extension.length)+extension;}
  return name;
}
export function uploadRecord(input, origin, now=Date.now(), maxBytes=MAX_ASSET_BYTES) {
  const name=safeName(input.name),size=Number(input.size),extension=name.split('.').at(-1).toLowerCase();
  validateUploadSize(size,maxBytes);
  const imageMime=IMAGE_EXTENSIONS[extension];
  if(input.kind==='image'&&!imageMime)problem('Für Bilder sind PNG, JPEG, WebP und GIF erlaubt.',415);
  const kind=imageMime?'image':'file';
  const mime=imageMime||TYPES[extension]||'application/octet-stream';
  const id=randomUUID();
  return {id,name,size,mime,kind,extension,status:'pending',url:assetURL(origin,id),key:`assets/${id}/${name}`,uploadKey:`staging/${id}/${name}`,createdAt:new Date(now).toISOString()};
}
export function validatePrefix(asset, prefix) {
  const bytes=Buffer.from(prefix);
  let valid=true;
  if(asset.mime==='image/png')valid=bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  else if(asset.mime==='image/jpeg')valid=bytes[0]===255&&bytes[1]===216&&bytes[2]===255;
  else if(asset.mime==='image/webp')valid=bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP';
  else if(asset.mime==='image/gif')valid=['GIF87a','GIF89a'].includes(bytes.toString('ascii',0,6));
  else if(asset.extension==='zip')valid=bytes[0]===80&&bytes[1]===75&&((bytes[2]===3&&bytes[3]===4)||(bytes[2]===5&&bytes[3]===6)||(bytes[2]===7&&bytes[3]===8));
  else if(asset.extension==='rar')valid=bytes.subarray(0,7).equals(Buffer.from([82,97,114,33,26,7,0]))||bytes.subarray(0,8).equals(Buffer.from([82,97,114,33,26,7,1,0]));
  if(!valid)problem('Die Dateisignatur passt nicht zum Dateityp. Wähle die Originaldatei mit der richtigen Endung.',415);
}
function managedId(value, origin) { try{const url=new URL(value);if(url.origin!==origin)return '';return url.pathname.match(/^\/files\/([0-9a-f-]+)$/i)?.[1]||'';}catch{return '';} }
export async function normalizeItem(input, previous, repository, origin, now=Date.now()) {
  const id=previous?.id||(input.id&&UUID.test(input.id)?input.id:randomUUID());
  const title=text(input.title,160);if(!title)problem('Bitte gib einen Titel ein.');
  const type=input.type==='message'?'message':'mod';
  const result={id,type,title,published:input.published===true,featured:input.featured===true};
  for(const [key,max] of Object.entries({subtitle:200,category:100,version:100,description:2400,extra:650,buttonLabel:80,footer:300,tags:500,requirements:2000,license:500,role:32}))result[key]=text(Array.isArray(input[key])?input[key].join(', '):input[key],max);
  result.color=/^#[0-9a-f]{6}$/i.test(input.color||'')?input.color:'#b4a1ed';
  if(result.role&&result.published)problem('Rollenabhängige Downloads können noch nicht öffentlich veröffentlicht werden.');
  const references=new Set(),memo=new Map();
  async function resolve(id,kind) {
    if(!UUID.test(id))problem('Eine Dateiverknüpfung ist ungültig.');
    const asset=memo.get(id)||await repository.getAsset(id);
    if(!asset||asset.status!=='ready')problem('Eine verknüpfte Datei fehlt oder ist noch nicht fertig hochgeladen.',409);
    if(kind==='image'&&asset.kind!=='image')problem('Dieses Feld benötigt eine Bilddatei.');
    memo.set(id,asset);references.add(id);return assetView(asset,origin);
  }
  for(const key of ['banner','before','after','download']) {
    const assetId=input[key+'AssetId']||managedId(input[key],origin);
    if(assetId){const asset=await resolve(assetId,key==='download'?'file':'image');result[key+'AssetId']=asset.id;result[key]=asset.url;}
    else{const raw=text(input[key],2000);if(raw&&!httpsURL(raw))problem('Links müssen vollständige HTTPS-Adressen ohne Zugangsdaten sein.');result[key]=httpsURL(raw);result[key+'AssetId']='';}
  }
  const attachments=Array.isArray(input.attachments)?input.attachments:[];
  if(attachments.length>MAX_ATTACHMENTS)problem(`Maximal ${MAX_ATTACHMENTS} Dateien pro Release.`);
  result.attachments=[];
  for(const raw of attachments){const asset=await resolve(typeof raw==='string'?raw:raw?.id);if(!result.attachments.some(a=>a.id===asset.id))result.attachments.push(asset);}
  const blocks=Array.isArray(input.blocks)?input.blocks:[];
  if(blocks.length>12)problem('Maximal zwölf zusätzliche Blöcke sind möglich.');
  result.blocks=[];
  for(const block of blocks){
    if(!block||!['text','image','divider','button'].includes(block.type))continue;
    const normalized={type:block.type};
    if(block.type==='text')normalized.content=text(block.content,650);
    if(block.type==='image'||block.type==='button'){
      const assetId=block.assetId||managedId(block.url,origin);
      if(assetId){const asset=await resolve(assetId,block.type==='image'?'image':'file');normalized.assetId=asset.id;normalized.url=asset.url;}
      else{if(block.url&&!httpsURL(block.url))problem('Zusätzliche Blöcke benötigen vollständige HTTPS-Links.');normalized.url=httpsURL(block.url);}
      if(block.type==='image')normalized.caption=text(block.caption,160);else normalized.label=text(block.label,80);
    }
    result.blocks.push(normalized);
  }
  const timestamp=new Date(now).toISOString();
  result.createdAt=previous?.createdAt||timestamp;result.updatedAt=timestamp;result.date=previous?.date||timestamp;
  return {item:result,assetIds:[...references]};
}
export function publicItem(item) {
  if(item.type!=='mod'||item.published!==true||item.role)return null;
  const output={};
  for(const key of ['id','title','subtitle','category','version','description','extra','buttonLabel','footer','tags','requirements','license','color','createdAt','updatedAt','date'])output[key]=item[key];
  output.featured=item.featured===true;output.published=true;output.type='mod';output.locked=false;
  for(const key of ['banner','before','after','download'])output[key]=httpsURL(item[key]);
  output.attachments=(item.attachments||[]).filter(asset=>httpsURL(asset.url)).map(({id,name,size,mime,url,kind})=>({id,name,size,mime,url,kind}));
  return output;
}
export function normalizeSettings(input, previous) {
  return {...previous,brand:text(input.brand??previous.brand,60)||'MOD STUDIO',tagline:text(input.tagline??previous.tagline,200),accent:/^#[0-9a-f]{6}$/i.test(input.accent||'')?input.accent:previous.accent};
}
export function referencedAssetIds(item, origin) {
  const ids=new Set();for(const key of ['banner','before','after','download']){const id=item[key+'AssetId']||managedId(item[key],origin);if(id)ids.add(id);}
  for(const asset of item.attachments||[])if(asset.id)ids.add(asset.id);
  for(const block of item.blocks||[]){const id=block.assetId||managedId(block.url,origin);if(id)ids.add(id);}
  return [...ids];
}
