const $=id=>document.getElementById(id);
let worker;
const fmt=n=>(n/1024/1024).toFixed(1)+' MiB';
const controls=[...document.querySelectorAll('[data-action]')];
async function showStorageEstimate(){
  try{
    const {usage,quota}=await navigator.storage.estimate();
    if(Number.isFinite(usage) && Number.isFinite(quota)){
      $('storage-estimate').textContent='Browser storage estimate: '+fmt(Math.max(0,quota-usage))+' available for this site.';
    }
  }catch{ /* Storage estimates are optional. */ }
}
function run(action){
 if(worker)return;
 const file=$('db-file').files[0];
 if(action==='import'&&!file){$('status').textContent='Choose the main catalogue SQLite file first.';return;}
 if(action==='clear'&&!confirm('Remove only this test’s stored catalogue copy?'))return;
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
   void showStorageEstimate();
   if(data.type==='error'){$('status').textContent=data.name+': '+data.message;return;}
   const r=data.result;
   if(r.empty){$('progress').value=0;$('status').textContent='No catalogue copy found.';return;}
   if(r.lookup){
     const {lookup}=r;
     $('status').textContent='SQLite opened read-only. Resolver v'+lookup.version+' completed.';
     const heading=document.createElement('p');
     heading.textContent=lookup.chassis+' · PNC '+lookup.pnc+' · '+lookup.status;
     const list=document.createElement('ul');
     for(const row of lookup.parts){
       const li=document.createElement('li');
       li.textContent=(row.part??'Unknown part')+' · Qty '+(row.quantity??'—')+
         (row.replacement?' · Replacement evidence '+row.replacement:'');
       list.append(li);
     }
     const detail=document.createElement('p');
     detail.textContent=lookup.presentation+(lookup.parts.length?'':' · No candidate rows.');
     $('details').replaceChildren(heading,detail,list);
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
