const VERSION='asa-pocket-shell-0.6.63';
const FILES=['./','./index.html','./style.css?v=58','./app.js?v=56','./split-packs.js?v=13','./generic-v81.js?v=2','./generic-v81-layout.json','./model-browse.js?v=12','./model-illustrations.js?v=9','./resolver.js','./resolver.js?v=39','./manifest.webmanifest','./icon.svg','./icon-180.png','./icon-192.png','./icon-512.png'];
const LAZY_FILES=['./sqlite-reader.worker.js?v=3','./resolver-v098c-orchestrator.js','./resolver-v098c-sqlite-adapter.js','./resolver-v098c-applicability.js','./vendor/sqlite-wasm-3.54.1/sqlite3.mjs','./vendor/sqlite-wasm-3.54.1/sqlite3.wasm'];
self.addEventListener('install',event=>{
 event.waitUntil(caches.open(VERSION).then(cache=>cache.addAll(FILES)));
 self.skipWaiting();
});
self.addEventListener('activate',event=>{
 event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith('asa-pocket-shell-')&&key!==VERSION).map(key=>caches.delete(key)))).then(()=>self.clients.claim()));
});
self.addEventListener('fetch',event=>{
 const url=new URL(event.request.url);
 if(event.request.method!=='GET'||url.origin!==self.location.origin)return;
 if(event.request.mode==='navigate'){
  const root=new URL('./',self.registration.scope);
  if(url.pathname!==root.pathname&&url.pathname!==root.pathname+'index.html')return;
  event.respondWith(fetch(event.request).catch(async()=>{
   const cache=await caches.open(VERSION);
   return (await cache.match(root.href))||Response.error();
  }));return;
 }
 const allowed=new Set([...FILES,...LAZY_FILES].map(file=>new URL(file,self.registration.scope).href));
 if(!allowed.has(url.href))return;
 const lazy=LAZY_FILES.some(file=>new URL(file,self.registration.scope).href===url.href);
 event.respondWith(caches.open(VERSION).then(async cache=>{const cached=await cache.match(event.request);if(cached)return cached;const response=await fetch(event.request);if(lazy&&response.ok)await cache.put(event.request,response.clone());return response;}));
});
