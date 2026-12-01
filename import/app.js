const $=id=>document.getElementById(id);
let worker, imageURL;
const fmt=n=>(n/1024/1024).toFixed(1)+' MiB';
const controls=[...document.querySelectorAll('[data-action]')];
function run(action){
 if(worker)return;
 const file=$('db-file').files[0];
 if(action==='import'&&!file){$('status').textContent='Choose the v8.1 illustration SQLite file first.';return;}
 if(action==='clear'&&!confirm('Remove only this test’s stored companion copy?'))return;
 if(imageURL){URL.revokeObjectURL(imageURL);imageURL=undefined;}
 $('diagram').hidden=true;
 $('details').textContent='';
 for(const button of controls)button.disabled=true;
 $('pause').disabled=action!=='import';
 $('status').textContent='Opening test storage…';
 worker=new Worker('./import-worker.mjs',{type:'module'});
 function finish(){
   worker.terminate();worker=undefined;
   for(const button of controls)button.disabled=false;
   $('pause').disabled=true;
 }
 worker.onmessage=({data})=>{
   if(data.type==='progress'){
     $('status').textContent=data.phase+' · '+fmt(data.bytes);
     $('progress').value=data.bytes;
     return;
   }
   finish();
   if(data.type==='error'){$('status').textContent=data.name+': '+data.message;return;}
   const r=data.result;
   if(r.empty){$('progress').value=0;$('status').textContent='No companion copy found.';return;}
   if(r.asset){
     imageURL=URL.createObjectURL(new Blob([r.asset.png_blob],{type:'image/png'}));
     $('diagram').src=imageURL;$('diagram').hidden=false;
     $('status').textContent='SQLite opened read-only. Diagram and hotspot found.';
     $('details').textContent='142_0103E2AB1T · '+r.asset.width+' × '+r.asset.height+' · PNC '+r.hotspot.pnc;
     return;
   }
   $('progress').value=r.bytes;
   $('status').textContent=(r.paused?'Paused · ':'')+fmt(r.bytes)+' verified and checkpointed · '+fmt(r.stored)+' stored'+
     (r.ready?' · Ready to open SQLite.':'');
 };
 worker.onerror=()=>{finish();$('status').textContent='The import worker stopped. Reopen this page and inspect saved progress.';};
 worker.postMessage({action,file:action==='import'?file:undefined});
}
for(const button of controls)button.onclick=()=>run(button.dataset.action);
$('pause').onclick=()=>worker?.postMessage({action:'pause'});
run('inspect');
