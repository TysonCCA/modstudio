import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createApp} from '../backend.mjs';
import {createMemoryRepository} from '../repository.mjs';
import {MAX_ASSET_BYTES, MAX_SINGLE_PUT_BYTES, resolveUploadLimit} from '../workspace.mjs';
import {disposition} from '../object-storage.mjs';

const origin='https://studio.example';
const env={ADMIN_USER:'creator',ADMIN_PASSWORD:'synthetic-storage-test-passphrase',PUBLIC_ORIGIN:origin,CATALOG_ORIGIN:'https://tysoncca.github.io',DISCORD_APPLICATION_ID:'1581314690166947002',DISCORD_GUILD_ID:'1580091665119580000',DISCORD_BOT_TOKEN:'synthetic-token-for-local-stub-transport'};
const zip=Buffer.from([80,75,3,4,0,0,0,0,0,0,0,0]);
const png=Buffer.from([137,80,78,71,13,10,26,10,0,0,0,0]);
const rar=Buffer.from([82,97,114,33,26,7,1,0,0,0]);
function memoryStorage(){
 const objects=new Map(),pending=new Map();let promotions=0;
 return {objects,pending,get promotions(){return promotions;},
  async signUpload(asset){pending.set(asset.id,structuredClone(asset));return {url:'https://storage.example/'+encodeURIComponent(asset.uploadKey),method:'PUT',headers:{'Content-Type':asset.mime},expiresAt:Date.now()+600000};},
  // Large-file tests model provider metadata while retaining only a short signature.
  put(id,bytes,mime,size=bytes.length){const asset=pending.get(id);objects.set(asset.uploadKey,{bytes:Buffer.from(bytes),size,mime:mime||asset.mime});},
  async inspect(key){const object=objects.get(key);if(!object)throw Error('Missing object');return {size:object.size,mime:object.mime,etag:createHash('md5').update(object.bytes).digest('hex')};},
  async prefix(key){if(!objects.has(key))throw Error('Missing object');return objects.get(key).bytes.subarray(0,32);},
  async promote(asset,etag){const object=objects.get(asset.uploadKey);if((await this.inspect(asset.uploadKey)).etag!==etag)throw Error('Object changed');objects.set(asset.key,{bytes:Buffer.from(object.bytes),size:object.size,mime:object.mime});promotions++;},
  async signDownload(asset){return 'https://storage.example/download/'+asset.id+'?disposition='+encodeURIComponent(disposition(asset));},
  async delete(key){objects.delete(key);},
 };
}
async function setup(t,options={}){
 const repository=options.repository||createMemoryRepository(),store=options.store||memoryStorage(),messages=[];
 let rejectPublish=false;
 const discordFetch=async(url,request)=>{
  if(url.endsWith('/channels'))return new Response(JSON.stringify([{id:'1581314690166947000',name:'releases',type:0}]));
  if(url.endsWith('/messages')){if(rejectPublish)return new Response('{}',{status:403});messages.push(JSON.parse(request.body));return new Response(JSON.stringify({id:'1581314690166947001'}));}
  throw Error('Unexpected mocked endpoint');
 };
 let botState={state:'ready',readyForPublish:true,bot:{id:env.DISCORD_APPLICATION_ID},guild:{id:env.DISCORD_GUILD_ID},channels:[{id:'1581314690166947000',name:'releases',sendable:true}],detail:'Checked'};
 const statusOptions=[];
 const bot={status:async opts=>{statusOptions.push(opts);return structuredClone(botState);},stop:async()=>{}};
 const server=createApp({env,repository,objectStorage:store,discordFetch,bot,...options.appOptions});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const base='http://127.0.0.1:'+server.address().port;
 t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
 const request=(path,{json,cookie,csrf,headers={},...init}={})=>fetch(base+path,{redirect:'manual',...init,...(json!==undefined?{method:'POST',body:JSON.stringify(json)}:{}),headers:{...(json!==undefined?{'Content-Type':'application/json',Origin:origin}:{}),...(cookie?{Cookie:cookie}:{}),...(csrf?{'X-CSRF-Token':csrf}:{}),...headers}});
 const response=await request('/api/auth/login',{json:{username:env.ADMIN_USER,password:env.ADMIN_PASSWORD}});assert.equal(response.status,200);
 const auth={cookie:response.headers.get('set-cookie').split(';')[0],csrf:(await response.json()).csrfToken};
 const post=(path,json)=>request(path,{json,...auth});
 const upload=async(name,bytes,kind='file')=>{const response=await post('/api/uploads/init',{name,size:bytes.length,mime:'application/octet-stream',kind});assert.equal(response.status,201);const data=await response.json();store.put(data.asset.id,bytes);const complete=await post('/api/uploads/complete',{id:data.asset.id});assert.equal(complete.status,200);return (await complete.json()).asset;};
 return {repository,store,server,request,post,auth,upload,messages,statusOptions,setBotState(value){botState=value;},setPublishFailure(value){rejectPublish=value;}};
}

test('persistent item and settings routes require the session and CSRF, never use a local fallback',async t=>{
 const app=await setup(t);
 assert.equal((await app.request('/api/items')).status,401);
 assert.equal((await app.request('/api/items',{json:{title:'Draft'},cookie:app.auth.cookie})).status,403);
 const item=await (await app.post('/api/items',{title:'Shared release',type:'mod',description:'Persisted'})).json();
 assert.ok(item.id);
 assert.equal((await (await app.request('/api/items',{...app.auth})).json())[0].id,item.id);
 assert.equal((await app.repository.getItem(item.id)).description,'Persisted');
 await app.post('/api/studio/settings',{brand:'MY STUDIO',tagline:'Server saved',accent:'#abcdef',injectedSecret:'must not persist'});
 assert.equal((await app.repository.getSettings()).brand,'MY STUDIO');
 assert.equal((await app.repository.getSettings()).injectedSecret,undefined);
 const missing=await setup(t,{appOptions:{repository:undefined,objectStorage:undefined,env:{...env,DATABASE_URL:''}}});
 const unavailable=await missing.request('/api/items',{...missing.auth});
 assert.equal(unavailable.status,503);
 assert.match((await unavailable.json()).error,/Speicher/);
});

test('ZIP upload validates metadata and header before promotion, returns only stable file metadata',async t=>{
 const app=await setup(t);
 assert.equal((await app.request('/api/uploads/init',{json:{name:'mod.zip',size:zip.length}})).status,401);
 const large=await app.post('/api/uploads/init',{name:'huge.zip',size:MAX_ASSET_BYTES+1});assert.equal(large.status,413);
 const init=await (await app.post('/api/uploads/init',{name:'folder\\mod.zip',size:zip.length,mime:'application/x-zip-compressed',kind:'file'})).json();
 assert.equal(init.asset.name,'mod.zip');assert.equal(init.asset.mime,'application/zip');assert.equal(init.asset.status,'pending');
 assert.equal(init.asset.key,undefined);assert.equal(init.asset.uploadKey,undefined);assert.equal(init.upload.method,'PUT');
 assert.equal(init.upload.headers['Content-Type'],'application/zip');
 assert.equal((await app.request('/files/'+init.asset.id,{...app.auth})).status,404);
 app.store.put(init.asset.id,zip);
 const completed=await (await app.post('/api/uploads/complete',{id:init.asset.id})).json();
 assert.equal(completed.asset.status,'ready');assert.equal(completed.asset.url,origin+'/files/'+init.asset.id);
 assert.equal((await app.request('/files/'+init.asset.id)).status,404);
 const download=await app.request('/files/'+init.asset.id,{...app.auth});assert.equal(download.status,302);
 assert.match(decodeURIComponent(download.headers.get('location')),/attachment; filename="mod.zip"/);
 assert.equal((await app.post('/api/uploads/complete',{id:init.asset.id})).status,200);assert.equal(app.store.promotions,1);
 // Reusing a temporary upload URL can only change its staging object, never the finalized key.
 app.store.put(init.asset.id,Buffer.from('changed after finish'));
 const internal=await app.repository.getAsset(init.asset.id);
 assert.deepEqual(app.store.objects.get(internal.key).bytes,zip);
});

test('default 1 GiB policy accepts 228.3 MiB RAR metadata through verified completion',async t=>{
 const app=await setup(t),size=Math.ceil(228.3*1024*1024);
 const config=await (await app.request('/api/uploads/config',{...app.auth})).json();
 assert.equal(config.maxBytes,1024**3);assert.equal(config.enabled,true);
 const response=await app.post('/api/uploads/init',{name:'mods.rar',size,kind:'file'});
 assert.equal(response.status,201);
 const initial=await response.json();assert.equal(initial.maxBytes,config.maxBytes);assert.equal(initial.asset.size,size);
 assert.equal(app.store.pending.get(initial.asset.id).size,size);
 app.store.put(initial.asset.id,rar,undefined,size);
 const completed=await app.post('/api/uploads/complete',{id:initial.asset.id});
 assert.equal(completed.status,200);
 const asset=(await completed.json()).asset;
 assert.equal(asset.status,'ready');assert.equal(asset.size,size);assert.equal(asset.mime,'application/vnd.rar');
 assert.equal((await app.request('/files/'+asset.id)).status,404);
 assert.equal(app.store.promotions,1);
 assert.ok([...app.store.objects.values()].every(object=>object.bytes.length<=32));
});

test('MAX_UPLOAD_BYTES override governs config, init, errors and pending completion after a limit change',async t=>{
 const limit=512*1024*1024,app=await setup(t,{appOptions:{env:{...env,MAX_UPLOAD_BYTES:String(limit)}}});
 const config=await (await app.request('/api/uploads/config',{...app.auth})).json();assert.equal(config.maxBytes,limit);
 const tooLarge=await app.post('/api/uploads/init',{name:'too-large.zip',size:limit+1});
 assert.equal(tooLarge.status,413);assert.match((await tooLarge.json()).error,/512 MiB/);assert.equal(app.store.pending.size,0);
 const initial=await (await app.post('/api/uploads/init',{name:'boundary.zip',size:limit})).json();
 assert.equal(initial.maxBytes,limit);app.store.put(initial.asset.id,zip,undefined,limit);
 assert.equal((await app.post('/api/uploads/complete',{id:initial.asset.id})).status,200);
 const pending=await (await app.post('/api/uploads/init',{name:'pending.zip',size:128*1024*1024})).json();
 app.store.put(pending.asset.id,zip,undefined,pending.asset.size);
 const smaller=await setup(t,{repository:app.repository,store:app.store,appOptions:{env:{...env,MAX_UPLOAD_BYTES:String(64*1024*1024)}}});
 const denied=await smaller.post('/api/uploads/complete',{id:pending.asset.id});
 assert.equal(denied.status,413);assert.match((await denied.json()).error,/64 MiB/);
 assert.equal((await app.repository.getAsset(pending.asset.id)).status,'pending');
 assert.equal((await smaller.request('/files/'+pending.asset.id,{...smaller.auth})).status,404);
 assert.equal(app.store.promotions,1);
});

test('upload policy rejects invalid configuration and enforces the 5 GiB single-PUT ceiling',async t=>{
 assert.equal(resolveUploadLimit(undefined),1024**3);
 assert.equal(resolveUploadLimit(String(MAX_SINGLE_PUT_BYTES)),5*1024**3);
 assert.equal(resolveUploadLimit(' 268435456 '),256*1024*1024);
 for(const value of ['', '0', '-1', '1.5', '1e9', '1 GiB', 'Infinity', 'NaN', String(MAX_SINGLE_PUT_BYTES+1), String(Number.MAX_SAFE_INTEGER)]){
  assert.throws(()=>createApp({env:{...env,MAX_UPLOAD_BYTES:value}}),/MAX_UPLOAD_BYTES/);
 }
 const app=await setup(t,{appOptions:{env:{...env,MAX_UPLOAD_BYTES:String(MAX_SINGLE_PUT_BYTES)}}});
 const config=await (await app.request('/api/uploads/config',{...app.auth})).json();assert.equal(config.maxBytes,MAX_SINGLE_PUT_BYTES);
 const accepted=await app.post('/api/uploads/init',{name:'maximum.zip',size:MAX_SINGLE_PUT_BYTES});
 assert.equal(accepted.status,201);assert.equal((await accepted.json()).maxBytes,MAX_SINGLE_PUT_BYTES);
 const denied=await app.post('/api/uploads/init',{name:'over-ceiling.zip',size:MAX_SINGLE_PUT_BYTES+1});
 assert.equal(denied.status,413);assert.match((await denied.json()).error,/5 GiB/);
});

test('a large upload with mismatched final-copy size never becomes ready or accessible',async t=>{
 const app=await setup(t),size=256*1024*1024;
 const initial=await (await app.post('/api/uploads/init',{name:'copy-mismatch.zip',size})).json();
 app.store.put(initial.asset.id,zip,undefined,size);
 const promote=app.store.promote.bind(app.store);
 app.store.promote=async(asset,etag)=>{await promote(asset,etag);app.store.objects.get(asset.key).size=size-1;};
 const completed=await app.post('/api/uploads/complete',{id:initial.asset.id});
 assert.equal(completed.status,503);
 assert.match((await completed.json()).error,/endgültig gespeichert/);
 assert.equal((await app.repository.getAsset(initial.asset.id)).status,'pending');
 assert.equal((await app.request('/files/'+initial.asset.id,{...app.auth})).status,404);
 assert.equal((await app.request('/files/'+initial.asset.id)).status,404);
 assert.equal((await app.post('/api/items',{title:'Unverified file',attachments:[{id:initial.asset.id}]})).status,409);
});

test('mismatched size, MIME and file signatures stay private and cannot be attached',async t=>{
 const app=await setup(t);
 for(const [bytes,mime,expected] of [[Buffer.from('bad'),undefined,413],[zip,'text/html',415],[Buffer.alloc(zip.length),undefined,415]]){
  const initial=await (await app.post('/api/uploads/init',{name:'bad.zip',size:zip.length,kind:'file'})).json();
  app.store.put(initial.asset.id,bytes,mime);
  assert.equal((await app.post('/api/uploads/complete',{id:initial.asset.id})).status,expected);
  assert.equal((await app.request('/files/'+initial.asset.id,{...app.auth})).status,404);
  assert.equal((await app.post('/api/items',{title:'Unfinished',attachments:[{id:initial.asset.id}]})).status,409);
 }
 assert.equal(app.store.promotions,0);
});

test('public catalog and file access follow persisted publication and exclude internal metadata',async t=>{
 const app=await setup(t),image=await app.upload('before.png',png,'image'),file=await app.upload('pack.zip',zip);
 const draft=await (await app.post('/api/items',{title:'A release',type:'mod',bannerAssetId:image.id,downloadAssetId:file.id,attachments:[file],published:false})).json();
 assert.equal(draft.banner,image.url);assert.equal(draft.download,file.url);
 assert.deepEqual((await (await app.request('/api/catalog')).json()).mods,[]);
 assert.equal((await app.request('/files/'+file.id)).status,404);
 const published=await (await app.post('/api/items',{...draft,published:true})).json();
 const response=await app.request('/api/catalog',{headers:{Origin:'https://tysoncca.github.io'}});
 assert.equal(response.headers.get('access-control-allow-origin'),'https://tysoncca.github.io');
 assert.equal(response.headers.get('access-control-allow-credentials'),null);
 const catalog=await response.json();assert.equal(catalog.mods.length,1);assert.equal(catalog.mods[0].attachments[0].name,'pack.zip');
 assert.equal(catalog.mods[0].role,undefined);assert.equal(catalog.mods[0].attachments[0].key,undefined);
 assert.equal((await app.request('/files/'+file.id)).status,302);assert.equal((await app.request('/files/'+image.id)).status,302);
 assert.equal((await (await app.request('/api/public')).json()).length,1);
 await app.post('/api/items',{...published,published:false});
 assert.equal((await app.request('/files/'+file.id)).status,404);
 assert.deepEqual((await (await app.request('/api/catalog')).json()).mods,[]);
});

test('referenced assets cannot be deleted; deleting a draft releases unshared assets',async t=>{
 const app=await setup(t),file=await app.upload('pack.rar',Buffer.from([82,97,114,33,26,7,1,0,0,0]));
 const item=await (await app.post('/api/items',{title:'Uses file',attachments:[file]})).json();
 assert.equal((await app.post('/api/uploads/delete',{id:file.id})).status,409);
 assert.equal((await app.post('/api/studio/delete',{id:item.id})).status,200);
 assert.equal((await app.post('/api/uploads/delete',{id:file.id})).status,200);
 assert.equal(await app.repository.getAsset(file.id),null);
 assert.equal((await app.request('/files/'+file.id,{...app.auth})).status,404);
});

test('Discord publishing uses the saved draft and grants media access only for successful delivery',async t=>{
 const app=await setup(t),file=await app.upload('pack.zip',zip);
 const item=await (await app.post('/api/items',{title:'Persisted title',type:'mod',attachments:[file]})).json();
 app.setPublishFailure(true);
 const failed=await app.post('/api/live/publish',{id:item.id,channel:'1581314690166947000'});
 assert.equal(failed.status,403);assert.equal(await app.repository.isAssetPublic(file.id),false);
 app.setPublishFailure(false);
 const sent=await app.post('/api/live/publish',{id:item.id,channel:'1581314690166947000',item:{title:'Untrusted body override'}});
 assert.equal(sent.status,200);assert.equal(app.messages.length,1);
 const serialized=JSON.stringify(app.messages[0]);assert.match(serialized,/Persisted title/);assert.doesNotMatch(serialized,/Untrusted body override/);assert.match(serialized,/pack.zip/);
 assert.equal(await app.repository.isAssetPublic(file.id),true);assert.equal((await app.request('/files/'+file.id)).status,302);
 assert.equal((await app.post('/api/uploads/delete',{id:file.id})).status,409);
 assert.deepEqual((await (await app.request('/api/catalog')).json()).mods,[]);
});

test('asset links cannot be forged, duplicate drafts keep references and reset public status',async t=>{
 const app=await setup(t),image=await app.upload('after.png',png,'image');
 const forged=await app.post('/api/items',{title:'Missing file',bannerAssetId:'11111111-1111-4111-8111-111111111111'});assert.equal(forged.status,409);
 const invalid=await app.post('/api/items',{title:'Wrong image',attachments:Array.from({length:21},()=>image)});assert.equal(invalid.status,400);
 const item=await (await app.post('/api/items',{title:'Original',bannerAssetId:image.id,published:true})).json();
 const duplicated=await (await app.post('/api/studio/duplicate',{id:item.id})).json();assert.notEqual(duplicated.id,item.id);assert.equal(duplicated.banner,image.url);assert.equal(duplicated.published,false);
 const exported=await (await app.request('/api/studio/export',{...app.auth})).json();assert.equal(exported.items.length,2);assert.equal(exported.assets[0].key,undefined);assert.equal(exported.assets[0].uploadKey,undefined);
 assert.equal(JSON.stringify(exported).includes(env.ADMIN_PASSWORD),false);assert.equal(JSON.stringify(exported).includes(env.DISCORD_BOT_TOKEN),false);
});

test('images are served inline; arbitrary files are served as attachments with safe UTF-8 filenames',()=>{
 assert.match(disposition({name:'Bild.png',kind:'image'}),/^inline;/);
 const header=disposition({name:'Schönes "Mod".zip',kind:'file'});assert.match(header,/^attachment;/);assert.match(header,/filename\*=UTF-8''Sch%C3%B6nes/);assert.doesNotMatch(header,/filename="Schönes "Mod"/);
});


test('direct publishing rejects a mismatched bot and a denied channel before public grants or sends',async t=>{
 const app=await setup(t),file=await app.upload('private.zip',zip);
 const item=await (await app.post('/api/items',{title:'Restricted',attachments:[file]})).json();
 const base={state:'ready',readyForPublish:true,bot:{id:env.DISCORD_APPLICATION_ID},guild:{id:env.DISCORD_GUILD_ID},channels:[{id:'1581314690166947000',name:'releases',sendable:true}]};
 app.setBotState({...base,bot:{id:'1581314690166947999'}});
 assert.equal((await app.post('/api/live/publish',{id:item.id,channel:'1581314690166947000'})).status,409);
 assert.equal((await app.request('/api/live/channels',{...app.auth})).status,409);
 app.setBotState({...base,channels:[{id:'1581314690166947000',name:'releases',sendable:false},{id:'1581314690166947009',name:'allowed',sendable:true}]});
 assert.equal((await app.post('/api/live/publish',{id:item.id,channel:'1581314690166947000'})).status,403);
 assert.equal(app.messages.length,0);assert.equal(await app.repository.isAssetPublic(file.id),false);
 assert.ok(app.statusOptions.every(options=>options.force===true));
});

test('a confirmed Discord send never becomes a retry-inducing 500 when file grant persistence fails',async t=>{
 const app=await setup(t),file=await app.upload('files.zip',zip);
 const item=await (await app.post('/api/items',{title:'Delivered',attachments:[file]})).json();
 let confirmations=0;app.repository.confirmGrant=async()=>{confirmations++;throw Error('Simulated database outage');};
 const response=await app.post('/api/live/publish',{id:item.id,channel:'1581314690166947000'});
 assert.equal(response.status,200);const result=await response.json();assert.match(result.url,/discord.com/);assert.match(result.warning,/nicht erneut senden/);assert.equal(app.messages.length,1);assert.equal(confirmations,3);
});


test('file HEAD checks the same private/public gate and returns safe metadata without a GET redirect',async t=>{
 const app=await setup(t),file=await app.upload('Privat \"Pack\".zip',zip);
 const privateHead=await app.request('/files/'+file.id,{method:'HEAD'});
 assert.equal(privateHead.status,404);
 assert.equal(privateHead.headers.get('content-disposition'),null);
 assert.equal(privateHead.headers.get('content-length'),null);
 assert.equal(privateHead.headers.get('location'),null);
 assert.equal(await privateHead.text(),'');
 const authenticatedHead=await app.request('/files/'+file.id,{method:'HEAD',...app.auth});
 assert.equal(authenticatedHead.status,200);
 assert.equal(authenticatedHead.headers.get('content-type'),'application/zip');
 assert.equal(authenticatedHead.headers.get('content-length'),String(zip.length));
 assert.equal(authenticatedHead.headers.get('content-disposition'),disposition(file));
 assert.equal(authenticatedHead.headers.get('location'),null);
 assert.equal(await authenticatedHead.text(),'');
 const saved=await (await app.post('/api/items',{title:'Public download',type:'mod',attachments:[file],published:true})).json();
 const publicHead=await app.request('/files/'+file.id,{method:'HEAD'});
 assert.equal(publicHead.status,200);
 assert.equal(publicHead.headers.get('content-type'),'application/zip');
 assert.equal(publicHead.headers.get('content-length'),String(zip.length));
 assert.equal(publicHead.headers.get('content-disposition'),disposition(file));
 assert.equal(publicHead.headers.get('location'),null);
 assert.equal(await publicHead.text(),'');
 const get=await app.request('/files/'+file.id);
 assert.equal(get.status,302);
 assert.match(get.headers.get('location'),/^https:\/\/storage\.example\/download\//);
 await app.post('/api/items',{...saved,published:false});
 assert.equal((await app.request('/files/'+file.id,{method:'HEAD'})).status,404);
 const absent=await app.request('/files/11111111-1111-4111-8111-111111111111',{method:'HEAD',...app.auth});
 assert.equal(absent.status,404);assert.equal(absent.headers.get('content-disposition'),null);
});
