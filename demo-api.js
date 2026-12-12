// Local-only adapter for the static GitHub Pages preview. No secrets, no Discord API calls.
(() => {
 const key='mod-studio-pages-demo-v1';
 const fresh=()=>({items:[],settings:{brand:'MOD STUDIO',tagline:'Curated FiveM modifications',accent:'#a78bfa',supportRole:'',ticketCategory:'',ticketTitle:'Support',ticketText:'How can we help?',roles:[]},stats:{},audit:[]});
 const read=()=>{try{return JSON.parse(localStorage.getItem(key))||fresh();}catch{return fresh();}};
 const write=s=>localStorage.setItem(key,JSON.stringify(s));
 const log=(s,action,detail)=>s.audit.unshift({action,detail,at:new Date().toISOString()});
 const response=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}});
 const realFetch=window.fetch.bind(window);
 window.fetch=async (input,opts={})=>{
  const u=new URL(typeof input==='string'?input:input.url,location.href);
  if(u.origin!==location.origin||!u.pathname.startsWith('/api/'))return realFetch(input,opts);
  const p=u.pathname,s=read(),post=opts.method==='POST';
  try{
   if(p==='/api/upload')return response({error:'Datei-Uploads benötigen das Backend. Nutze in der Demo eine öffentliche HTTPS-Bild-URL.'},400);
   const d=post&&typeof opts.body==='string'?JSON.parse(opts.body):{};
   if(p==='/api/items'){
    if(!post)return response(s.items);
    if(!String(d.title||'').trim())return response({error:'Bitte einen Titel eingeben.'},400);
    const item={...d,id:d.id||crypto.randomUUID()};
    s.items=[item,...s.items.filter(x=>x.id!==item.id)];log(s,'Draft saved',item.title);write(s);return response(item);
   }
   if(p==='/api/studio/state')return response({settings:s.settings,stats:s.stats,audit:s.audit,jobs:[],tickets:[],configured:{'Discord backend':false,'Local preview':true}});
   if(p==='/api/studio/settings'){s.settings={...s.settings,...d};write(s);return response(s.settings);}
   if(p==='/api/studio/export')return response(s);
   if(p==='/api/studio/duplicate'){const x=s.items.find(x=>x.id===d.id);if(!x)return response({error:'Entwurf nicht gefunden.'},404);s.items.unshift({...x,id:crypto.randomUUID(),title:x.title+' (Kopie)',published:false});write(s);return response({ok:true});}
   if(p==='/api/studio/delete'){s.items=s.items.filter(x=>x.id!==d.id);write(s);return response({ok:true});}
   if(p==='/api/branding')return response({brand:s.settings.brand,tagline:s.settings.tagline,accent:s.settings.accent});
   if(p==='/api/public')return response(s.items.filter(x=>x.type==='mod'&&x.published&&!x.role).map(x=>({...x,locked:false})));
   if(p==='/api/view')return response({ok:true});
   return response({error:'Diese Funktion benötigt das Node.js-Backend und einen verbundenen Discord-Bot.'},501);
  }catch(e){return response({error:e.message},400);}
 };
})();
