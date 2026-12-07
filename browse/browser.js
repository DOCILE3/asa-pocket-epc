const worker = new Worker('./worker.mjs',{type:'module'});
const pending=new Map();
let nextId=0, failure;
worker.onmessage=({data})=>{
  const request=pending.get(data.id);
  if(!request)return;
  pending.delete(data.id);
  if(data.error)request.reject(Error(data.error));else request.resolve(data.result);
};
worker.onerror=()=>{
  failure=Error('The browser database worker stopped. Reload and try again.');
  for(const task of pending.values()) task.reject(failure);
  pending.clear();
};
export function get(path,params={}){
  if(failure)return Promise.reject(failure);
  return new Promise((resolve,reject)=>{
    const id=++nextId;
    pending.set(id,{resolve,reject});
    worker.postMessage({id,path,params});
  });
}

export async function loadImage(img,id,isCurrent) {
  const bytes=await get('/api/image',{id});
  if(!isCurrent())return;
  releaseImage(img);
  const url=URL.createObjectURL(new Blob([bytes],{type:'image/png'}));
  img.dataset.url=url;
  img.src=url;
}
export function releaseImage(img){
  if(img.dataset.url){URL.revokeObjectURL(img.dataset.url);delete img.dataset.url;}
  img.removeAttribute('src');
}

const storage=document.getElementById('catalogue-storage');
export async function refreshDatabaseStatus() {
  try {
    await get('/api/status');
    storage.textContent='Both installed databases are ready.';
    document.getElementById('storage-links').hidden=true;
  } catch(e) {
    storage.textContent=e.message;
    document.getElementById('storage-links').hidden=false;
  }
}
refreshDatabaseStatus();


if('serviceWorker' in navigator){
  navigator.serviceWorker.register('./sw.js').catch(()=>{});
  navigator.serviceWorker.addEventListener('message',({data})=>{
    if(data?.type==='asa-browse-cached')document.getElementById('offline-shell').textContent='Browse page cached for offline use.';
  });
  const tellWorker=()=>{
    const controller=navigator.serviceWorker.controller;
    if(controller?.scriptURL===new URL('./sw.js',document.baseURI).href)controller.postMessage('cache-status');
  };
  navigator.serviceWorker.addEventListener('controllerchange',tellWorker);
  tellWorker();
}
