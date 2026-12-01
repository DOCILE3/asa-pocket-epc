import init from '../wasm/sqlite3.mjs';
import {registerReader} from './reader-vfs.mjs';
import manifest from './manifest.mjs';

const DIR='asa-v3-companion-import-v1', FILE='companion.sqlite', LOG='checkpoints.bin';
const SIGNATURE=0x41534138;
const {size,blockSize,hashes}=manifest;
let sqlite, paused=false;
const send=(type,extra={})=>postMessage({type,...extra});
const progress=(phase,bytes)=>send('progress',{phase,bytes});
const root=()=>navigator.storage.getDirectory();

async function folder(create=false){
  try{return await (await root()).getDirectoryHandle(DIR,{create});}
  catch(e){if(!create && e.name==='NotFoundError')return null;throw e;}
}
async function withFiles(dir,create,fn){
  const db=await (await dir.getFileHandle(FILE,{create})).createSyncAccessHandle();
  try{
    const log=await (await dir.getFileHandle(LOG,{create})).createSyncAccessHandle();
    try{return await fn(db,log);}finally{log.close();}
  }finally{db.close();}
}
const at=index=>Math.min(index*blockSize,size);
function state(db,log){
  const stored=db.getSize(), length=log.getSize();
  if(length>hashes.length*8 || stored>size)throw Error('Unexpected staging size. Clear the companion test before starting again.');
  const entries=new Uint8Array(length);
  if(length && log.read(entries,{at:0})!==length)throw Error('Short checkpoint read.');
  const markers=new DataView(entries.buffer);
  let count=0;
  while((count+1)*8<=length && markers.getUint32(count*8)===SIGNATURE &&
        markers.getUint32(count*8+4)===count+1)count++;
  const bytes=at(count);
  if(stored<bytes)throw Error('Stored file is shorter than the last checkpoint.');
  return {count,bytes,stored,ready:count===hashes.length && stored===size};
}
async function matches(bytes,index){
  const value=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
  const actual=Array.from(value,n=>n.toString(16).padStart(2,'0')).join('');
  if(actual!==hashes[index])throw Error('SHA-256 mismatch at chunk '+(index+1)+'. Select the original v8.1 companion file.');
}
async function importFile(file){
  if(!(file instanceof File) || file.size!==size)throw Error('Select the exact v8.1 companion ('+size+' bytes).');
  // Verify very first bytes before creating or modifying staging files.
  await matches(await file.slice(0,at(1)).arrayBuffer(),0);
  const dir=await folder(true);
  return withFiles(dir,true,async(db,log)=>{
    const old=state(db,log);
    if(old.ready)return {...old,notice:'Companion already copied. Open the stored SQLite file.'};
    const readback=new Uint8Array(blockSize);
    for(let i=0;i<old.count;i++){
      const slice=readback.subarray(0,at(i+1)-at(i));
      if(db.read(slice,{at:at(i)})!==slice.length)throw Error('Short read verifying the saved copy.');
      await matches(slice,i);
      progress('Verifying saved chunks',at(i+1));
      if(paused)return {...state(db,log),paused:true};
    }
    db.truncate(old.bytes);db.flush();
    log.truncate(old.count*8);log.flush();
    const checkpoint=new DataView(new ArrayBuffer(8));
    for(let i=old.count;i<hashes.length;i++){
      if(paused)return {...state(db,log),paused:true};
      progress('Reading selected file',at(i));
      const bytes=new Uint8Array(await file.slice(at(i),at(i+1)).arrayBuffer());
      await matches(bytes,i);
      if(paused)return {...state(db,log),paused:true};
      if(db.write(bytes,{at:at(i)})!==bytes.length)throw Error('Short storage write.');
      db.flush();
      const copy=readback.subarray(0,bytes.length);
      if(db.read(copy,{at:at(i)})!==copy.length)throw Error('Short storage readback.');
      await matches(copy,i);
      checkpoint.setUint32(0,SIGNATURE);checkpoint.setUint32(4,i+1);
      if(log.write(new Uint8Array(checkpoint.buffer),{at:i*8})!==8)throw Error('Short checkpoint write.');
      log.flush();
      progress('Verified and checkpointed',at(i+1));
    }
    return state(db,log);
  });
}
async function open(){
  const dir=await folder();
  if(!dir)throw Error('No companion has been imported.');
  return withFiles(dir,false,async(handle,log)=>{
    if(!state(handle,log).ready)throw Error('Import has not finished.');
    progress('Opening SQLite read-only',size);
    sqlite??=await init();
    const unregister=registerReader(sqlite,handle);
    try {
      const db=new sqlite.oo1.DB('companion.sqlite','r','asa-companion-reader');
      try{
        db.exec('PRAGMA query_only=ON');
        const [asset]=db.exec({sql:'SELECT width,height,png_blob FROM illustration_png WHERE illustration_id=?',
          bind:['142_0103E2AB1T'],rowMode:'object',returnValue:'resultRows'});
        if(!asset || asset.width!==960 || asset.height!==1210 || !asset.png_blob?.length)throw Error('Known illustration not found.');
        const [hotspot]=db.exec({sql:'SELECT pnc FROM v81_hotspot_preview WHERE disc=? AND path=? AND pnc=? LIMIT 1',
          bind:['B','/M00/ILLUST/142/142_0103E2AB1T.TIF;1','62074L'],rowMode:'object',returnValue:'resultRows'});
        if(!hotspot)throw Error('Known hotspot not found.');
        return {asset,hotspot};
      }finally{db.close();}
    }finally{unregister();}
  });
}
self.onmessage=async({data})=>{
  if(data.action==='pause'){paused=true;return;}
  paused=false;
  try {
    if(!navigator.storage?.getDirectory || !navigator.locks?.request)throw Error('Required browser storage APIs are unavailable.');
    const result=await navigator.locks.request(DIR,async()=>{
      if(data.action==='import')return importFile(data.file);
      if(data.action==='open')return open();
      if(data.action==='clear'){
        try{await (await root()).removeEntry(DIR,{recursive:true});}catch(e){if(e.name!=='NotFoundError')throw e;}
        return {empty:true};
      }
      const dir=await folder();
      if(!dir)return {empty:true};
      return withFiles(dir,false,state);
    });
    send('complete',{result});
  }catch(e){send('error',{name:e.name,message:e.message});}
};
