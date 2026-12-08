import init from '../wasm/sqlite3.mjs';
import {registerReader} from './reader-vfs.mjs';
import {useDatabase} from '../catalogue-import/resolver-db.mjs';
import mainManifest from '../catalogue-import/manifest.mjs';
import companionManifest from '../import/manifest.mjs';
import {createCatalogue} from './catalogue.mjs';
import {lookupReplacement} from '../catalogue-import/vendor/replacement_lookup_v0_09_9f.js';

const specs=[
  {name:'catalogue',dir:'asa-v3-catalogue-import-v1',file:'catalogue.sqlite',
    signature:0x41534139,manifest:mainManifest,label:'Main catalogue'},
  {name:'illustrations',dir:'asa-v3-companion-import-v1',file:'companion.sqlite',
    signature:0x41534138,manifest:companionManifest,label:'Illustration companion'},
  
];
const history=new Map();
let sqlite;

function unavailablePack(message) {
  return Object.assign(new Error(message), {name:'UnavailableDataPack'});
}

async function committedFile(root,spec,existingDirectory) {
  let dir,file,log;
  try{
    dir=existingDirectory??await root.getDirectoryHandle(spec.dir);
    file=await dir.getFileHandle(spec.file);
    log=await (await dir.getFileHandle('checkpoints.bin')).getFile();
  }catch(e){
    if(e.name==='NotFoundError')throw unavailablePack(spec.label+' is missing. Open Settings → Data pack to import it.');
    throw e;
  }
  const count=spec.manifest.hashes.length;
  if(log.size!==count*8)throw unavailablePack(spec.label+' import has not finished. Select the same file in Settings to resume.');
  const entries=new DataView(await log.arrayBuffer());
  for(let i=0;i<count;i++){
    if(entries.getUint32(8*i)!==spec.signature || entries.getUint32(8*i+4)!==i+1)
      throw unavailablePack(spec.label+' has an incomplete checkpoint.');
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

async function dataPackStatus(root,spec) {
  let directory,handle;
  try {
    directory=await root.getDirectoryHandle(spec.dir);
    const file=await committedFile(root,spec,directory);
    handle=await file.createSyncAccessHandle();
    const installed=handle.getSize()===spec.manifest.size;
    return {
      hasCopy:true,
      installed,
      status:installed ? 'Stored on this device' : 'Stored file size is incorrect. Check the import.',
    };
  } catch(error) {
    const status=!directory && error.name==='NotFoundError' ? 'No data pack imported on this device.'
      : error.message || 'Could not check storage.';
    const unavailable=error.name==='NotFoundError'||error.name==='UnavailableDataPack';
    return {hasCopy:Boolean(directory),installed:unavailable?false:null,status};
  } finally {
    handle?.close();
  }
}

async function dispatch(request){
  if(!navigator.storage?.getDirectory || !navigator.locks?.request)throw Error('Required browser storage APIs are unavailable.');
  const [main,companion]=specs;
  if(request.path==='/api/data-pack-status'){
    const root=await navigator.storage.getDirectory();
    return Promise.all(specs.map(spec=>navigator.locks.request(spec.dir,async()=>({
      name:spec.name,...await dataPackStatus(root,spec),
    }))));
  }
  // Importers take the same named locks. Always acquire them in this order.
  if(request.path==='/api/find-part')return navigator.locks.request(main.dir,async()=>{
    const root=await navigator.storage.getDirectory();
    sqlite??=await init();
    return withReader(root,main,async mainDb=>{
      useDatabase(mainDb);
      try {
        const partNumber=String(request.params?.partNumber??'').trim().toUpperCase();
        if(!/^[A-Z0-9]{1,17}$/.test(partNumber))throw Error('Enter an exact alphanumeric part number or PNC.');
        const applicationSql=`SELECT cr.model_context,cr.catalogue,cr.pnc,d.text AS pnc_description,
          cr.main_group,cr.sub_group,cr.start_date,cr.end_date,cr.quantity,cr.opc,COUNT(*) AS source_rows
          FROM catalogue_record cr LEFT JOIN pnc pn ON pn.code=cr.pnc
          LEFT JOIN description d ON d.language='GB' AND d.id=pn.description_id
          WHERE cr.part_number=?
          GROUP BY cr.model_context,cr.catalogue,cr.pnc,d.text,cr.main_group,cr.sub_group,
            cr.start_date,cr.end_date,cr.quantity,cr.opc
          ORDER BY cr.model_context,cr.catalogue,cr.pnc,cr.main_group,cr.sub_group,cr.start_date,cr.end_date,cr.opc LIMIT 501`;
        const partRows=mainDb.exec({sql:applicationSql,bind:[partNumber],rowMode:'object',returnValue:'resultRows'});
        const catalogueIds=mainDb.exec({sql:'SELECT DISTINCT catalogue FROM catalogue_source ORDER BY catalogue',rowMode:'object',returnValue:'resultRows'});
        const pncRows=[];
        const pncSql=`SELECT cr.model_context,cr.catalogue,cr.pnc,d.text AS pnc_description,
          cr.part_number,cr.main_group,cr.sub_group,cr.start_date,cr.end_date,cr.quantity,cr.opc,COUNT(*) AS source_rows
          FROM catalogue_record cr INDEXED BY cat_pnc LEFT JOIN pnc pn ON pn.code=cr.pnc
          LEFT JOIN description d ON d.language='GB' AND d.id=pn.description_id
          WHERE cr.catalogue=? AND cr.pnc=?
          GROUP BY cr.model_context,cr.catalogue,cr.pnc,d.text,cr.part_number,cr.main_group,
            cr.sub_group,cr.start_date,cr.end_date,cr.quantity,cr.opc
          ORDER BY cr.model_context,cr.part_number,cr.main_group,cr.sub_group,cr.start_date,cr.end_date,cr.opc LIMIT 501`;
        for(const {catalogue} of catalogueIds){
          const rows=mainDb.exec({sql:pncSql,bind:[catalogue,partNumber],rowMode:'object',returnValue:'resultRows'});
          pncRows.push(...rows);
          if(pncRows.length>500)break;
        }
        const evidence=lookupReplacement('stored-catalogue',partNumber);
        const primary=evidence.records[partNumber];
        const rep=primary?.rep?.physical;
        return {
          partNumber,
          found:partRows.length>0||pncRows.length>0||evidence.status!=='not_found',
          partApplications:partRows.slice(0,500),
          partApplicationsTruncated:partRows.length>500,
          pncApplications:pncRows.slice(0,500),
          pncApplicationsTruncated:pncRows.length>500,
          partDetails:primary?.pbook?.descriptions??null,
          replacement:evidence.pbook_immediate,
          replacementTrace:evidence.pbook_trace,
          relatedParts:[...(rep?.next??[]).map(item=>({...item,relation:'recorded next reference'})),
            ...(rep?.previous??[]).map(item=>({...item,relation:'recorded previous reference'}))],
          evidenceStatus:evidence.status,
          confirmedFitment:false,
          confirmedInterchangeability:false,
        };
      } finally { useDatabase(undefined); }
    });
  });
  return navigator.locks.request(main.dir,()=>navigator.locks.request(companion.dir,async()=>{
    const root=await navigator.storage.getDirectory();
    sqlite??=await init();
    return withReader(root,main,mainDb=>withReader(root,companion,async images=>{
      useDatabase(mainDb);
      try{
        const service=createCatalogue(images,history,mainDb);
        const query=queryFor(request);
        switch(request.path){
          case '/api/browse': return service.browse(query.get('chassis'));
          case '/api/generic/models': return service.genericModels();
          case '/api/generic/classifications': return service.genericClassifications(query);
          case '/api/generic/browse': return service.genericBrowse(query.get('model'), query.get('classification') ?? '', service.genericScope(query));
          case '/api/generic/parts': return service.genericParts(query);
          case '/api/subgroup-thumbnail': return service.subgroupThumbnail(query.get('group')??'',query.get('subgroup')??'');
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
