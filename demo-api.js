// Static preview adapter and explicit access to legacy browser drafts. Live work uses the server.
(() => {
 const key='mod-studio-pages-demo-v1';
 const fresh=()=>({items:[],settings:{brand:'MOD STUDIO',tagline:'Curated FiveM modifications',accent:'#b4a1ed',supportRole:'',ticketCategory:'',ticketTitle:'Support',ticketText:'How can we help?',roles:[]},stats:{},audit:[]});
 const read=()=>{const initial=fresh();try{const saved=JSON.parse(localStorage.getItem(key));if(!saved||typeof saved!=='object')return initial;return {...initial,...saved,items:Array.isArray(saved.items)?saved.items:[],settings:{...initial.settings,...saved.settings},stats:saved.stats&&typeof saved.stats==='object'?saved.stats:{},audit:Array.isArray(saved.audit)?saved.audit.slice(0,250):[]};}catch{return initial;}};
 const write=s=>{try{localStorage.setItem(key,JSON.stringify(s));}catch{throw Error('Dein Browser konnte den Entwurf nicht speichern. Prüfe den verfügbaren Website-Speicher und exportiere bei Bedarf ältere Entwürfe.');}};
 const log=(s,action,detail)=>{s.audit.unshift({action,detail,at:new Date().toISOString()});s.audit=s.audit.slice(0,250);};
 const response=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}});
 const realFetch=window.fetch.bind(window);
 window.ModStudioNativeFetch=realFetch;
 window.ModStudioLocalDrafts=Object.freeze({
  inspect(){
   try{const raw=localStorage.getItem(key);if(!raw)return {present:false,state:fresh(),raw:null};const state=JSON.parse(raw);if(!state||typeof state!=='object'||!Array.isArray(state.items))return {present:true,state:null,raw,error:'Das alte Browser-Backup hat ein unbekanntes Format.'};return {present:true,state:structuredClone(state),raw};}
   catch(error){return {present:true,state:null,raw:localStorage.getItem(key),error:'Das Browser-Backup konnte nicht gelesen werden. Exportiere es zur Wiederherstellung.'};}
  },
  export(){const raw=localStorage.getItem(key);return raw||JSON.stringify(fresh());}
 });
 window.fetch=async (input,opts={})=>{
  const u=new URL(typeof input==='string'||input instanceof URL?String(input):input.url,location.href);
  if(u.origin!==location.origin||!u.pathname.startsWith('/api/')||u.pathname.startsWith('/api/auth/')||u.pathname.startsWith('/api/live/'))return realFetch(input,opts);
  const p=u.pathname,s=read(),post=(opts.method||'GET').toUpperCase()==='POST';
  try{
   if(p==='/api/upload')return response({error:'Verwende einen direkten HTTPS-Link zu deiner gehosteten Datei.'},400);
   const d=post&&typeof opts.body==='string'?JSON.parse(opts.body):{};
   if(p==='/api/items'){
    if(!post)return response(s.items);
    if(!String(d.title||'').trim())return response({error:'Bitte einen Titel eingeben.'},400);
    const previous=s.items.find(x=>x.id===d.id),now=new Date().toISOString();
    const item={...d,title:String(d.title).trim(),id:d.id||crypto.randomUUID(),createdAt:previous?.createdAt||now,updatedAt:now,date:previous?.date||now};
    s.items=[item,...s.items.filter(x=>x.id!==item.id)];log(s,'Entwurf gespeichert',item.title);write(s);return response(item);
   }
   if(p==='/api/studio/state')return response({settings:s.settings,stats:s.stats,audit:s.audit,jobs:[],tickets:[],configured:{'Discord backend':false,'Local preview':true}});
   if(p==='/api/studio/settings'){s.settings={...s.settings,...d};log(s,'Design gespeichert',s.settings.brand);write(s);return response(s.settings);}
   if(p==='/api/studio/export')return response(s);
   if(p==='/api/studio/duplicate'){const x=s.items.find(x=>x.id===d.id);if(!x)return response({error:'Entwurf nicht gefunden.'},404);const item={...x,id:crypto.randomUUID(),title:x.title+' (Kopie)',published:false,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()};s.items.unshift(item);log(s,'Entwurf dupliziert',x.title);write(s);return response(item);}
   if(p==='/api/studio/delete'){const x=s.items.find(x=>x.id===d.id);s.items=s.items.filter(x=>x.id!==d.id);log(s,'Entwurf gelöscht',x?.title||'Entwurf');write(s);return response({ok:true});}
   if(p==='/api/branding')return response({brand:s.settings.brand,tagline:s.settings.tagline,accent:s.settings.accent});
   if(p==='/api/public')return response(s.items.filter(x=>x.type==='mod'&&x.published&&!x.role).map(x=>({...x,locked:false})));
   if(p==='/api/view')return response({ok:true});
   return response({error:'Diese Funktion ist im aktuellen Workspace nicht verfügbar.'},501);
  }catch(error){return response({error:error.message},400);}
 };
})();
