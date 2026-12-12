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
function uploadContext({limit=100,completeStatus=200}={}){
 const nodes=new Map(),fields=new Map(),calls=[],puts=[];
 const node=selector=>{if(!nodes.has(selector))nodes.set(selector,new Element());return nodes.get(selector);};
 let completeResolve;
 const completed=new Promise(resolve=>completeResolve=resolve);
 const asset={id:'11111111-1111-4111-8111-111111111111',name:'mod.zip',size:10,mime:'application/zip',url:'https://studio.example/files/11111111-1111-4111-8111-111111111111',kind:'file',status:'ready'};
 const fetch=async(path,options={})=>{
  calls.push({path,options});
  if(path==='/api/uploads/config')return json({enabled:true,maxBytes:limit,maxAttachments:20,imageTypes:['image/png','image/jpeg','image/webp','image/gif']});
  if(path==='/api/assets')return json([]);
  if(path==='/api/uploads/init')return json({asset:{...asset,status:'pending'},upload:{url:'https://objects.example/presigned',method:'PUT',headers:{'Content-Type':'application/zip'}},maxBytes:limit},201);
  if(path==='/api/uploads/complete'){await completed;return completeStatus===200?json({asset}):json({error:'File signature rejected'},completeStatus);}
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
 return {context,nodes,calls,puts,asset,complete:()=>completeResolve(),async ready(){await until(()=>calls.some(c=>c.path==='/api/assets'));await tick();},pick(size=10){const picker=node('#uploadPicker');picker.files=[{name:'mod.zip',size,type:'application/zip'}];picker.onchange();}};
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
