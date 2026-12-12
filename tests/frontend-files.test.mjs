import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {webcrypto} from 'node:crypto';

const liveSource=await readFile(new URL('../live-api.js',import.meta.url),'utf8');
const uploadSource=await readFile(new URL('../uploads.js',import.meta.url),'utf8');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
async function until(predicate){for(let i=0;i<60;i++){if(predicate())return;await tick();}assert.fail('Expected asynchronous operation did not finish.');}
const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}});

function liveContext(respond){
 const nativeCalls=[],localCalls=[],redirects=[];
 const nativeFetch=async(path,options={})=>{nativeCalls.push({path,options});if(path==='/api/auth/session')return json({authenticated:true,user:'admin',csrfToken:'test-csrf-token',expiresAt:Date.now()+60_000});return respond(path,options);};
 const context={URL,Headers,Response,Date,JSON,Error,CustomEvent:class{constructor(type){this.type=type;}},document:{documentElement:{dataset:{runtime:'live'}},addEventListener(){}},location:{origin:'https://studio.example',href:'https://studio.example/studio.html',replace:path=>redirects.push(path)},dispatchEvent(){},fetch:async(...args)=>{localCalls.push(args);return json({source:'local'});},ModStudioNativeFetch:nativeFetch};
 context.window=context;vm.createContext(context);vm.runInContext(liveSource,context);
 return {context,nativeCalls,localCalls,redirects};
}

test('live draft saves use server and CSRF; server failure never becomes a local success',async()=>{
 const harness=liveContext(()=>json({error:'Database unavailable'},503));
 await harness.context.ModStudioAuth.ready;
 const response=await harness.context.fetch('/api/items',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({title:'Release'})});
 assert.equal(response.status,503);
 assert.equal((await response.json()).error,'Database unavailable');
 const save=harness.nativeCalls.find(call=>call.path==='/api/items');
 assert.equal(save.options.headers.get('X-CSRF-Token'),'test-csrf-token');
 assert.equal(save.options.credentials,'same-origin');
 assert.equal(harness.localCalls.length,0);
});

test('publishing sends the persistent draft ID and cancellation signals reach API requests',async()=>{
 const harness=liveContext(()=>json({ok:true}));
 await harness.context.ModStudioAuth.ready;
 const signal=new AbortController().signal;
 await harness.context.fetch('/api/publish',{method:'POST',body:JSON.stringify({id:'draft-id',channel:'123456789012345678',item:{title:'untrusted copy'}}),signal});
 const call=harness.nativeCalls.find(entry=>entry.path==='/api/live/publish');
 assert.deepEqual(JSON.parse(call.options.body),{id:'draft-id',channel:'123456789012345678',edit:false});
 assert.equal(call.options.signal,signal);
 assert.equal(harness.nativeCalls.some(entry=>entry.path==='/api/items'),false);
});

class Element {
 constructor(tag='div',text=''){this.tagName=tag.toUpperCase();this.textContent=text;this.children=[];this.dataset={};this.style={};this.hidden=false;this.disabled=false;this.value='';this.files=[];this.attrs={};this.handlers={};this.classList={add(){},remove(){},toggle(){}};}
 append(...nodes){this.children.push(...nodes);}
 replaceChildren(...nodes){this.children=nodes;}
 setAttribute(key,value){this.attrs[key]=String(value);}
 addEventListener(name,fn){this.handlers[name]=fn;}
 click(){this.onclick?.({currentTarget:this});}
 scrollIntoView(){}
}
function uploadContext({limit=100,completeStatus=200,restoredPending=false}={}){
 const nodes=new Map(),fields=new Map(),calls=[],puts=[];
 let currentLimit=limit;
 let currentCompleteStatus=completeStatus;
 const node=selector=>{if(!nodes.has(selector))nodes.set(selector,new Element());return nodes.get(selector);};
 let completeResolve;
 const completed=new Promise(resolve=>completeResolve=resolve);
 const asset={id:'11111111-1111-4111-8111-111111111111',name:'mod.zip',size:10,mime:'application/zip',url:'https://studio.example/files/11111111-1111-4111-8111-111111111111',kind:'file',status:'ready'};
 const fetch=async(path,options={})=>{
  calls.push({path,options});
  if(path==='/api/uploads/config')return json({enabled:true,maxBytes:currentLimit,maxAttachments:20,imageTypes:['image/png','image/jpeg','image/webp','image/gif']});
  if(path==='/api/assets')return json(restoredPending?[{...asset,status:'pending'}]:[]);
  if(path==='/api/uploads/init'){const input=JSON.parse(options.body);Object.assign(asset,{name:input.name,size:input.size,mime:input.mime});return json({asset:{...asset,status:'pending'},upload:{url:'https://objects.example/presigned',method:'PUT',headers:{'Content-Type':asset.mime},expiresAt:Date.now()+2*60*60*1000},maxBytes:currentLimit},201);}
  if(path==='/api/uploads/complete'){await completed;if(currentCompleteStatus==='network')throw new TypeError('Network interrupted');return currentCompleteStatus===200?json({asset}):json({error:currentCompleteStatus===415?'File signature rejected':'Completion temporarily unavailable'},currentCompleteStatus);}
  if(path==='/api/uploads/delete')return json({ok:true});
  throw Error('Unexpected mocked route '+path);
 };
 class XHR {
  constructor(){this.upload={};this.headers={};puts.push(this);}
  open(method,url){this.method=method;this.url=url;}
  setRequestHeader(name,value){this.headers[name]=value;}
  send(file){this.file=file;}
  abort(){this.onabort?.();}
  progress(loaded,total){this.upload.onprogress?.({loaded,total,lengthComputable:true});}
  finish(status=200){this.status=status;this.onload?.();}
 }
 const context={URL,Response,JSON,Date,Error,Number,Object,Array,Promise,Math,AbortController,DOMException,XMLHttpRequest:XHR,crypto:webcrypto,structuredClone,isLive:true,fetch,document:{querySelector:node,querySelectorAll:()=>[]},$:node,el:(tag,text='',cls='')=>{const e=new Element(tag,text);e.className=cls;return e;},field:key=>{if(!fields.has(key))fields.set(key,new Element('input'));return fields.get(key);},url:value=>{try{const u=new URL(value);return u.protocol==='https:'?u.href:'';}catch{return '';}},markDirty(){},preview(){},say(){},task:async(b,fn)=>fn(),confirm:()=>true,matchMedia:()=>({matches:false})};
 context.window=context;vm.createContext(context);vm.runInContext(uploadSource,context);
 return {context,nodes,calls,puts,asset,setLimit(value){currentLimit=value;},setCompleteStatus(value){currentCompleteStatus=value;},complete:()=>completeResolve(),async ready(){await until(()=>calls.some(c=>c.path==='/api/assets'));await tick();},pick(size=10,name='mod.zip'){const picker=node('#uploadPicker');picker.files=[{name,size,type:name.endsWith('.rar')?'application/vnd.rar':'application/zip'}];picker.onchange();}};
}

test('upload does not mark a file ready at 100% transfer; server verification must finish',async()=>{
 const harness=uploadContext();await harness.ready();harness.pick();
 await until(()=>harness.puts[0]?.file);
 const xhr=harness.puts[0];assert.equal(xhr.withCredentials,false);assert.equal(xhr.headers['Content-Type'],'application/zip');
 xhr.progress(10,10);xhr.finish();
 await until(()=>harness.calls.some(c=>c.path==='/api/uploads/complete'));
 assert.equal(harness.context.ModStudioUploads.snapshot().attachments.length,0);
 assert.equal(harness.context.ModStudioUploads.busy(),true);
 harness.complete();await until(()=>!harness.context.ModStudioUploads.busy());
 const saved=harness.context.ModStudioUploads.snapshot();assert.equal(saved.attachments.length,1);assert.equal(saved.downloadAssetId,harness.asset.id);
});

test('rejected verification keeps bad uploads out of draft attachments and cleans pending metadata',async()=>{
 const harness=uploadContext({completeStatus:415});await harness.ready();harness.pick();await until(()=>harness.puts[0]?.file);
 harness.puts[0].finish();harness.complete();await until(()=>!harness.context.ModStudioUploads.hasActiveUploads());
 assert.equal(harness.context.ModStudioUploads.snapshot().attachments.length,0);
 assert.equal(harness.calls.some(c=>c.path==='/api/uploads/delete'),true);
});

test('oversize files are rejected before signing or transferring bytes',async()=>{
 const harness=uploadContext({limit:8});await harness.ready();harness.pick(10);await tick();
 assert.equal(harness.calls.some(c=>c.path==='/api/uploads/init'),false);assert.equal(harness.puts.length,0);assert.equal(harness.context.ModStudioUploads.hasActiveUploads(),false);
});

test('a finished upload from a previous editor never attaches itself to the next draft',async()=>{
 const harness=uploadContext();await harness.ready();harness.pick();await until(()=>harness.puts[0]?.file);
 harness.context.ModStudioUploads.setDraft({title:'Another release',attachments:[]});
 harness.puts[0].finish();harness.complete();await until(()=>!harness.context.ModStudioUploads.hasActiveUploads());
 assert.equal(harness.context.ModStudioUploads.snapshot().attachments.length,0);assert.equal(harness.context.ModStudioUploads.snapshot().downloadAssetId,null);
});

test('canceling an active upload never attaches it and prevents the verification request',async()=>{
 const harness=uploadContext();await harness.ready();harness.pick();await until(()=>harness.puts[0]?.file);
 harness.context.ModStudioUploads.cancelAll();await tick();await tick();
 assert.equal(harness.context.ModStudioUploads.hasActiveUploads(),false);assert.equal(harness.context.ModStudioUploads.snapshot().attachments.length,0);
 assert.equal(harness.calls.some(c=>c.path==='/api/uploads/complete'),false);
});

const GiB=1024**3,MiB=1024**2;
const visibleText=node=>[node.textContent,...descendants(node).map(child=>child.textContent)].join(' ');

test('a 228.3 MiB RAR starts under the 1 GiB server limit and stays unready until verified',async()=>{
 const size=Math.round(228.3*MiB),harness=uploadContext({limit:GiB});await harness.ready();
 assert.match(harness.nodes.get('#uploadLimit').textContent,/Bis 1 GiB pro Datei/);
 assert.doesNotMatch(harness.nodes.get('#uploadLimit').textContent,/1024 MiB/);
 harness.pick(size,'mods.rar');await until(()=>harness.puts[0]?.file);
 const xhr=harness.puts[0],init=harness.calls.find(call=>call.path==='/api/uploads/init');
 assert.equal(JSON.parse(init.options.body).size,size);assert.equal(xhr.file.size,size);assert.equal(xhr.file.name,'mods.rar');
 assert.equal(xhr.timeout,2*60*60*1000);assert.equal(xhr.headers['Content-Type'],'application/vnd.rar');
 xhr.progress(size,size);assert.match(visibleText(harness.nodes.get('#uploadQueue')),/228,3 MiB/);
 xhr.finish();await until(()=>harness.calls.some(call=>call.path==='/api/uploads/complete'));
 assert.equal(harness.context.ModStudioUploads.snapshot().attachments.length,0);
 harness.complete();await until(()=>!harness.context.ModStudioUploads.hasActiveUploads());
 assert.equal(harness.context.ModStudioUploads.snapshot().attachments[0].size,size);
});

test('a file above the effective 1 GiB limit stays blocked before signing or sending bytes',async()=>{
 const harness=uploadContext({limit:GiB});await harness.ready();harness.pick(GiB+1,'mods.rar');await tick();
 assert.equal(harness.calls.some(call=>call.path==='/api/uploads/init'),false);assert.equal(harness.puts.length,0);
 assert.match(visibleText(harness.nodes.get('#uploadQueue')),/Limit 1 GiB/);
});

test('an already-open tab refreshes a stale 100 MiB limit before rejecting the selected archive',async()=>{
 const harness=uploadContext({limit:100*MiB});await harness.ready();harness.setLimit(GiB);
 harness.pick(Math.round(228.3*MiB),'mods.rar');await until(()=>harness.puts[0]?.file);
 assert.equal(harness.calls.filter(call=>call.path==='/api/uploads/config').length,2);
 assert.match(harness.nodes.get('#uploadLimit').textContent,/1 GiB/);
 harness.context.ModStudioUploads.cancelAll();await tick();
});

test('an oversized rejected File can be retried after the server limit changes without being selected again',async()=>{
 const size=Math.round(228.3*MiB),harness=uploadContext({limit:100*MiB});await harness.ready();harness.pick(size,'mods.rar');await tick();
 assert.equal(harness.puts.length,0);
 const retry=descendants(harness.nodes.get('#uploadQueue')).find(node=>node.tagName==='BUTTON'&&node.textContent==='Erneut versuchen');
 assert.ok(retry,'The rejected File must be retained for an explicit retry.');
 harness.setLimit(GiB);await retry.onclick();await until(()=>harness.puts[0]?.file);
 assert.equal(harness.puts[0].file.name,'mods.rar');assert.equal(harness.puts[0].file.size,size);
 assert.equal(harness.calls.filter(call=>call.path==='/api/uploads/config').length,3);
 harness.context.ModStudioUploads.cancelAll();await tick();
});

test('a timed-out large transfer reports failure, cleans pending state, and never starts verification',async()=>{
 const harness=uploadContext({limit:GiB});await harness.ready();harness.pick(GiB,'large.zip');await until(()=>harness.puts[0]?.file);
 harness.puts[0].ontimeout();await until(()=>!harness.context.ModStudioUploads.hasActiveUploads());
 assert.match(visibleText(harness.nodes.get('#uploadQueue')),/innerhalb von 2 Stunden/);
 assert.equal(harness.context.ModStudioUploads.snapshot().attachments.length,0);
 assert.equal(harness.calls.some(call=>call.path==='/api/uploads/complete'),false);
 assert.equal(harness.calls.some(call=>call.path==='/api/uploads/delete'),true);
});

test('a completed PUT survives a 503 and retries verification without another signature or transfer',async()=>{
 const harness=uploadContext({limit:GiB,completeStatus:503});await harness.ready();harness.pick(Math.round(228.3*MiB),'mods.rar');await until(()=>harness.puts[0]?.file);
 harness.puts[0].finish();harness.complete();await until(()=>!harness.context.ModStudioUploads.hasActiveUploads());
 assert.equal(harness.context.ModStudioUploads.snapshot().attachments.length,0);
 assert.equal(harness.calls.some(call=>call.path==='/api/uploads/delete'),false);
 assert.match(visibleText(harness.nodes.get('#uploadQueue')),/Bestätigung offen/);
 const finish=descendants(harness.nodes.get('#uploadQueue')).find(node=>node.tagName==='BUTTON'&&node.textContent==='Upload abschließen');assert.ok(finish);
 harness.setCompleteStatus(200);await finish.onclick();
 assert.equal(harness.puts.length,1);assert.equal(harness.calls.filter(call=>call.path==='/api/uploads/init').length,1);
 assert.equal(harness.calls.filter(call=>call.path==='/api/uploads/complete').length,2);
 assert.equal(harness.context.ModStudioUploads.snapshot().attachments.length,1);
});

test('a fresh authenticated page can finalize a pending library asset without the original File',async()=>{
 const harness=uploadContext({restoredPending:true});await harness.ready();
 const finish=descendants(harness.nodes.get('#assetLibrary')).find(node=>node.tagName==='BUTTON'&&node.textContent==='Upload abschließen');assert.ok(finish);
 harness.complete();await finish.onclick();
 assert.equal(harness.puts.length,0);assert.equal(harness.calls.some(call=>call.path==='/api/uploads/init'),false);
 assert.equal(harness.context.ModStudioUploads.snapshot().attachments.length,0,'Recovery must wait for an explicit new draft association.');
 const use=descendants(harness.nodes.get('#assetLibrary')).find(node=>node.tagName==='BUTTON'&&node.textContent==='Verwenden');assert.ok(use);use.onclick();
 assert.equal(harness.context.ModStudioUploads.snapshot().attachments.length,1);
});

test('auth expiry or a network failure during verification preserves the transferred pending object',async()=>{
 for(const completeStatus of [401,'network']){
  const harness=uploadContext({completeStatus});await harness.ready();harness.pick();await until(()=>harness.puts[0]?.file);
  harness.puts[0].finish();harness.complete();await until(()=>!harness.context.ModStudioUploads.hasActiveUploads());
  assert.equal(harness.calls.some(call=>call.path==='/api/uploads/delete'),false,String(completeStatus));
  assert.equal(harness.context.ModStudioUploads.snapshot().attachments.length,0);
  assert.ok(descendants(harness.nodes.get('#assetLibrary')).some(node=>node.tagName==='BUTTON'&&node.textContent==='Upload abschließen'));
 }
});

test('intentional cancellation during verification still cleans the transferred pending object',async()=>{
 const harness=uploadContext();await harness.ready();harness.pick();await until(()=>harness.puts[0]?.file);
 harness.puts[0].finish();await until(()=>harness.calls.some(call=>call.path==='/api/uploads/complete'));
 harness.context.ModStudioUploads.cancelAll();harness.complete();await tick();await tick();
 assert.equal(harness.calls.some(call=>call.path==='/api/uploads/delete'),true);
 assert.equal(harness.context.ModStudioUploads.snapshot().attachments.length,0);
});

const studioSource=await readFile(new URL('../studio.js',import.meta.url),'utf8');
const publicSource=await readFile(new URL('../site.js',import.meta.url),'utf8');
function rendererDOM(){
 const nodes=new Map();
 function element(tag='div',text=''){
  const node=new Element(tag,text);
  node.prepend=(...children)=>node.children.unshift(...children);
  node.getAttribute=name=>node.attrs[name];node.removeAttribute=name=>delete node.attrs[name];
  node.classList.contains=()=>false;node.style.setProperty=()=>{};node.focus=()=>{};
  node.querySelectorAll=tag=>descendants(node).filter(child=>child.tagName===tag.toUpperCase());
  Object.defineProperty(node,'options',{get:()=>node.children});
  return node;
 }
 const lookup=selector=>{if(!nodes.has(selector))nodes.set(selector,element());return nodes.get(selector);};
 const document={querySelector:lookup,querySelectorAll:()=>[],createElement:element,createElementNS:(_ns,tag)=>element(tag),createTextNode:text=>element('text',text),addEventListener(){},body:element('body'),documentElement:element('html')};
 return {nodes,lookup,element,document};
}
function descendants(element){return element.children.flatMap(child=>child instanceof Element?[child,...descendants(child)]:[]);}
const downloadId='11111111-1111-4111-8111-111111111111';
const imageId='22222222-2222-4222-8222-222222222222';
function downloadFixtures(origin){return [
 {id:downloadId,name:'mod.zip',kind:'file',url:origin+'/files/'+downloadId,size:10,mime:'application/zip'},
 {id:imageId,name:'preview.png',kind:'image',url:origin+'/files/'+imageId,size:20,mime:'image/png'},
 {name:'external.zip',kind:'file',url:'https://downloads.example/files/'+downloadId,size:30,mime:'application/zip'},
 {name:'other.zip',kind:'file',url:origin+'/other/file.zip',size:40,mime:'application/zip'},
];}

test('studio preview downloads same-origin managed files without opening an extra tab; images and external links remain separate',async()=>{
 const dom=rendererDOM(),fields=new Map(),assets=downloadFixtures('https://studio.example');
 const getField=name=>{if(!fields.has(name))fields.set(name,dom.element('input'));return fields.get(name);};
 for(const name of ['title','subtitle','category','version','banner','description','extra','type','download','role','footer','before','after','buttonLabel','color','published','featured'])getField(name);
 getField('color').value='#b4a1ed';getField('type').value='mod';
 const form=dom.lookup('#editor');form.elements={namedItem:getField};form.reset=()=>{};
 dom.document.documentElement.dataset.runtime='live';
 const context={...dom,document:dom.document,URL,Response,JSON,Error,Object,Array,String,structuredClone,
  location:{origin:'https://studio.example'},matchMedia:()=>({matches:false,addEventListener(){}}),addEventListener(){},
  FormData:class{*[Symbol.iterator](){for(const [name,field]of fields)yield [name,field.value];}},
  fetch:async()=>json([]),ModStudioUploads:{snapshot:()=>({attachments:assets}),setDraft(){}},confirm:()=>true};
 context.window=context;vm.createContext(context);vm.runInContext(studioSource,context);await tick();
 const links=descendants(dom.lookup('#preview')).filter(node=>node.tagName==='A');
 assert.equal(links.length,4);
 assert.equal(links[0].download,'mod.zip');assert.notEqual(links[0].target,'_blank');
 for(const link of links.slice(1)){assert.equal(link.target,'_blank');assert.equal(link.rel,'noopener noreferrer');assert.equal(link.download,undefined);}
});

test('public downloads avoid blank tabs only for trusted managed binary links, including cross-origin Pages links',async()=>{
 const origin='https://modstudio-discord.onrender.com',dom=rendererDOM(),assets=downloadFixtures(origin);
 dom.lookup('#sort').value='featured';dom.document.documentElement.dataset.runtime='preview';
 const context={document:dom.document,URL,URLSearchParams,Response,AbortController,setTimeout,clearTimeout,Date,JSON,Error,Object,Array,String,Number,Math,Set,
  location:new URL('https://tysoncca.github.io/modstudio/?mod=qa'),navigator:{},history:{},
  matchMedia:query=>({matches:query.includes('reduced-motion'),addEventListener(){}}),addEventListener(){},
  Option:function(text,value){const option=dom.element('option',text);option.value=value;return option;},
  fetch:async url=>json({mods:String(url).includes('/api/catalog')?[{id:'qa',title:'QA release',type:'mod',published:true,download:assets[0].url,attachments:assets}]:[]})};
 context.window=context;vm.createContext(context);vm.runInContext(publicSource,context);
 await until(()=>descendants(dom.lookup('#catalog-grid')).some(node=>node.className?.includes('file-download')));
 const links=descendants(dom.lookup('#catalog-grid')).filter(node=>node.className?.includes('file-download'));
 assert.equal(links.length,4);assert.notEqual(links[0].target,'_blank');
 // A cross-origin anchor relies on the server's Content-Disposition instead of a browser-only download attribute.
 assert.equal(links[0].download,undefined);
 for(const link of links.slice(1)){assert.equal(link.target,'_blank');assert.equal(link.rel,'noopener noreferrer');}
});
