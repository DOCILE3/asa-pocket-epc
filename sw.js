const CACHE='asa-v3-project-shell-3.2.35-complete-part-spec-results';
const PREFIXES=['asa-pocket-shell-','asa-v3-project-shell-'];
const BASE=new URL(self.registration.scope);
const PATHS=["./appearance.js","./theme.css","./icon-180.png","./icon-192.png","./icon-512.png","./icon.svg","./index.html","./manifest.webmanifest","./browse/app.js","./browse/search-tabs.js","./browse/applicable-models.js","./browse/pnc-popup.js","./browse/browse-catalogue.js","./browse/parts-list.js","./browse/settings-data-packs.js","./browse/browser.js","./browse/catalogue.mjs","./browse/vehicle-name-filters.mjs","./browse/vehicle-name-data-v1.mjs","./browse/catalogue-dates.mjs","./browse/vehicle-year-data-v1.mjs","./browse/index.html","./browse/reader-vfs.mjs","./browse/style.css","./browse/sw.js","./browse/worker.mjs","./catalogue-import/app.js","./catalogue-import/import-worker.mjs","./catalogue-import/index.html","./catalogue-import/manifest.mjs","./catalogue-import/resolver-db.mjs","./catalogue-import/vendor/applicability.js","./catalogue-import/vendor/asa_resolver_v0_09_8c.js","./catalogue-import/vendor/asa_resolver_v0_09_9a3.js","./catalogue-import/vendor/asa_resolver_v0_09_9b.js","./catalogue-import/vendor/asa_resolver_v0_09_9c2.js","./catalogue-import/vendor/asa_resolver_v0_10.js","./catalogue-import/vendor/asa_resolver.js","./catalogue-import/vendor/binary.js","./catalogue-import/vendor/replacement_lookup_v0_09_9f.js","./catalogue-import/vendor/selection_order_v0_09_9e1.js","./catalogue-import/vendor/sqlite_adapter.js","./import/app.js","./import/import-worker.mjs","./import/index.html","./import/manifest.mjs","./import/reader-vfs.mjs","./wasm/NOTICE.txt","./wasm/sqlite3.mjs","./wasm/sqlite3.wasm"];
const URLS=PATHS.map(path=>new URL(path,BASE).href);
const ALLOWED=new Set(URLS.map(value=>new URL(value).pathname));
self.addEventListener('install',event=>{
  event.waitUntil(caches.open(CACHE).then(cache=>
    cache.addAll(URLS.map(url=>new Request(url,{cache:'reload'})))).then(()=>self.skipWaiting()));
});
self.addEventListener('activate',event=>{
  event.waitUntil(caches.keys()
    .then(keys=>Promise.all(keys.filter(key=>PREFIXES.some(prefix=>key.startsWith(prefix)&&key!==CACHE)).map(key=>caches.delete(key))))
    .then(()=>self.clients.claim()));
});
self.addEventListener('fetch',event=>{
  const request=event.request;
  const url=new URL(request.url);
  if(request.method!=='GET'||url.origin!==BASE.origin||!url.pathname.startsWith(BASE.pathname))return;
  if(request.mode==='navigate'){
    event.respondWith((async()=>{
      const cache=await caches.open(CACHE);
      try{
        const response=await fetch(request);
        if(response.ok)await cache.put(request,response.clone());
        return response;
      }catch(error){
        const cached=await cache.match(request,{ignoreSearch:true});
        if(cached)return cached;
        let relative=url.pathname.slice(BASE.pathname.length);
        while(relative.startsWith("/"))relative=relative.slice(1);
        while(relative.endsWith("/"))relative=relative.slice(0,-1);
        const fallback=relative==='browse'?'./browse/index.html':relative==='import'?'./import/index.html':relative==='catalogue-import'?'./catalogue-import/index.html':relative===''||relative==='index.html'?'./index.html':null;
        if(fallback){const page=await cache.match(new URL(fallback,BASE));if(page)return page;}
        throw error;
      }
    })());
    return;
  }
  if(!ALLOWED.has(url.pathname))return;
  event.respondWith(caches.open(CACHE).then(async cache=>{
    const cached=await cache.match(request,{ignoreSearch:true});
    if(cached)return cached;
    const response=await fetch(request);
    if(response.ok)await cache.put(request,response.clone());
    return response;
  }));
});
