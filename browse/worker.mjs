import init from '../wasm/sqlite3.mjs';
import {registerReader} from './reader-vfs.mjs';
import {useDatabase} from '../catalogue-import/resolver-db.mjs';
import mainManifest from '../catalogue-import/manifest.mjs';
import companionManifest from '../import/manifest.mjs';
import {createCatalogue} from './catalogue.mjs';

const specs=[
  {name:'catalogue',dir:'asa-v3-catalogue-import-v1',file:'catalogue.sqlite',
    signature:0x41534139,manifest:mainManifest,label:'Main catalogue'},
  {name:'illustrations',dir:'asa-v3-companion-import-v1',file:'companion.sqlite',
    signature:0x41534138,manifest:companionManifest,label:'Illustration companion'},
];
const history=new Map();
let sqlite;

async function committedFile(root,spec) {
  let dir,file,log;
  try{
    dir=await root.getDirectoryHandle(spec.dir);
    file=await dir.getFileHandle(spec.file);
    log=await (await dir.getFileHandle('checkpoints.bin')).getFile();
  }catch(e){
    if(e.name==='NotFoundError')throw Error(spec.label+' is missing in this Safari storage. Open its import page in this same browser.');
    throw e;
  }
  const count=spec.manifest.hashes.length;
  if(log.size!==count*8)throw Error(spec.label+' import has not finished. Inspect its saved progress first.');
  const entries=new DataView(await log.arrayBuffer());
  for(let i=0;i<count;i++){
    if(entries.getUint32(8*i)!==spec.signature || entries.getUint32(8*i+4)!==i+1)
      throw Error(spec.label+' has an incomplete checkpoint.');
  }
  return file;
}

async function withReader(root,spec,run) {
  const file=await committedFile(root,spec);
  const handle=await file.createSyncAccessHandle();
  try {
    if(handle.getSize()!==spec.manifest.size)throw Error(spec.label+' has an unexpected stored size.');
    const vfsName='asa-browse-'+spec.name;
    const unregister=registerReader(sqlite,handle,vfsName,spec.file);
    try{
      const db=new sqlite.oo1.DB(spec.file,'r',vfsName);
      try{db.exec('PRAGMA query_only=ON');return await run(db);}
      finally{db.close();}
    }finally{unregister();}
  }finally{handle.close();}
}

function queryFor(request){
  const query=new URLSearchParams(request.params);
  return query;
}

async function dispatch(request){
  if(!navigator.storage?.getDirectory || !navigator.locks?.request)throw Error('Required browser storage APIs are unavailable.');
  const [main,companion]=specs;
  // Importers take the same named locks. Always acquire them in this order.
  return navigator.locks.request(main.dir,()=>navigator.locks.request(companion.dir,async()=>{
    const root=await navigator.storage.getDirectory();
    sqlite??=await init();
    return withReader(root,main,mainDb=>withReader(root,companion,async images=>{
      useDatabase(mainDb);
      try{
        const service=createCatalogue(images,history);
        const query=queryFor(request);
        switch(request.path){
          case '/api/status': return {main:main.manifest.size,companion:companion.manifest.size};
          case '/api/browse': return service.browse(query.get('chassis'));
          case '/api/diagram': return service.diagram(query);
          case '/api/image': return service.image(query.get('id')??'');
          case '/api/parts': return await service.resolveParts(query);
          default: throw Error('Unknown browse request.');
        }
      }finally{useDatabase(undefined);}
    }));
  }));
}

self.onmessage=async({data})=>{
  try{
    const result=await dispatch(data);
    self.postMessage({id:data.id,result},result instanceof Uint8Array?[result.buffer]:[]);
  }catch(e){self.postMessage({id:data.id,error:e.message});}
};
