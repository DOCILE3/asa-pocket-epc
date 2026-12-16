const CACHE='asa-v3-combined-browse-3.2.35-complete-part-spec-results';
const BASE=new URL('../',self.location.href);
const FILES=["appearance.js","theme.css","browse/","browse/index.html","browse/style.css","browse/app.js","browse/search-tabs.js","browse/applicable-models.js","browse/pnc-popup.js","browse/browse-catalogue.js","browse/parts-list.js","browse/settings-data-packs.js","catalogue-import/import-worker.mjs","import/import-worker.mjs","import/reader-vfs.mjs","browse/browser.js","browse/worker.mjs","browse/reader-vfs.mjs","browse/catalogue.mjs","browse/vehicle-name-filters.mjs","browse/vehicle-name-data-v1.mjs","browse/catalogue-dates.mjs","browse/vehicle-year-data-v1.mjs","wasm/sqlite3.mjs","wasm/sqlite3.wasm","catalogue-import/manifest.mjs","catalogue-import/resolver-db.mjs","import/manifest.mjs","catalogue-import/vendor/applicability.js","catalogue-import/vendor/asa_resolver.js","catalogue-import/vendor/asa_resolver_v0_09_8c.js","catalogue-import/vendor/asa_resolver_v0_09_9a3.js","catalogue-import/vendor/asa_resolver_v0_09_9b.js","catalogue-import/vendor/asa_resolver_v0_09_9c2.js","catalogue-import/vendor/asa_resolver_v0_10.js","catalogue-import/vendor/binary.js","catalogue-import/vendor/replacement_lookup_v0_09_9f.js","catalogue-import/vendor/selection_order_v0_09_9e1.js","catalogue-import/vendor/sqlite_adapter.js","manifest.webmanifest","icon.svg","icon-192.png","icon-512.png"].map(path=>new URL(path,BASE).href);
const PATHS=new Set(FILES.map(value=>new URL(value).pathname));
self.addEventListener('install',event=>{
  event.waitUntil(caches.open(CACHE).then(cache=>
    cache.addAll(FILES.map(url=>new Request(url,{cache:'reload'})))).then(()=>self.skipWaiting()));
});
self.addEventListener('activate',event=>{
  event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith('asa-v3-combined-browse-')&&key!==CACHE).map(key=>caches.delete(key)))).then(()=>self.clients.claim()));
});
self.addEventListener('fetch',event=>{
  const url=new URL(event.request.url);
  if(event.request.method!=='GET'||url.origin!==BASE.origin||!PATHS.has(url.pathname))return;
  event.respondWith(caches.open(CACHE).then(cache=>cache.match(event.request,{ignoreSearch:true})).then(response=>response??fetch(event.request)));
});
