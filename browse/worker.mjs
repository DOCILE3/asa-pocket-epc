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

function singleCatalogueModels(db, rows) {
  const catalogues = [...new Set(rows
    .filter(row => row.catalogue && !row.model_context?.trim())
    .map(row => row.catalogue))];
  if (!catalogues.length) return new Map();

  // Require one model in VINFO and corroborating labelled rows in this catalogue.
  // A conflicting model anywhere in the catalogue rules out the fallback.
  const sql = `WITH declared AS (
    SELECT catalogue, MIN(TRIM(model)) AS model
    FROM vinfo
    WHERE catalogue IN (SELECT value FROM json_each(?)) AND NULLIF(TRIM(model),'') IS NOT NULL
    GROUP BY catalogue
    HAVING COUNT(DISTINCT TRIM(model)) = 1
  )
  SELECT d.catalogue, d.model FROM declared d
  WHERE EXISTS (
    SELECT 1 FROM catalogue_record cr
    WHERE cr.catalogue = d.catalogue AND TRIM(cr.model_context) = d.model
  ) AND NOT EXISTS (
    SELECT 1 FROM catalogue_record cr
    WHERE cr.catalogue = d.catalogue AND NULLIF(TRIM(cr.model_context),'') <> d.model
  )`;
  const supported = db.exec({sql, bind:[JSON.stringify(catalogues)], rowMode:'object', returnValue:'resultRows'});
  return new Map(supported.map(({catalogue, model}) => [catalogue, model]));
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
        if(!/^[A-Z0-9]{1,17}$/.test(partNumber))throw Error('Enter an exact alphanumeric part number.');
        const applicationSql=`SELECT cr.model_context,cr.catalogue,cr.pnc,d.text AS pnc_description,
          cr.main_group,cr.sub_group,cr.start_date,cr.end_date,cr.quantity,cr.opc,
          cr.classifications_json,COUNT(*) AS source_rows
          FROM catalogue_record cr LEFT JOIN pnc pn ON pn.code=cr.pnc
          LEFT JOIN description d ON d.language='GB' AND d.id=pn.description_id
          WHERE cr.part_number=?
          GROUP BY cr.model_context,cr.catalogue,cr.pnc,d.text,cr.main_group,cr.sub_group,
            cr.start_date,cr.end_date,cr.quantity,cr.opc,cr.classifications_json
          ORDER BY cr.model_context,cr.catalogue,cr.pnc,cr.main_group,cr.sub_group,cr.start_date,cr.end_date,cr.opc LIMIT 501`;
        const partRows=mainDb.exec({sql:applicationSql,bind:[partNumber],rowMode:'object',returnValue:'resultRows'});
        const fallbackModels = singleCatalogueModels(mainDb, partRows);
        const applicableModel = row => row.model_context?.trim() || fallbackModels.get(row.catalogue) || null;
        const models=[...new Set(partRows.map(applicableModel).filter(Boolean))];
        const labelsByScope=new Map();
        if(models.length){
          const labels=mainDb.exec({sql:`SELECT DISTINCT v.model,v.catalogue,json_extract(item.value,'$.code') AS code,d.text
            FROM vinfo v JOIN json_each(v.record_json,'$.physical.classifications') item
            LEFT JOIN description d ON d.language='GB' AND d.id=json_extract(item.value,'$.description_id')
            WHERE v.model IN (SELECT value FROM json_each(?)) ORDER BY v.model,v.catalogue,code,d.text`,
            bind:[JSON.stringify(models)],rowMode:'object',returnValue:'resultRows'});
          for(const label of labels){
            const key=label.model+'\u0000'+label.catalogue;
            if(!labelsByScope.has(key))labelsByScope.set(key,new Map());
            labelsByScope.get(key).set(label.code,label.text?.trim()??'');
          }
        }
        const applications=partRows.map(row=>{
          const model = applicableModel(row);
          const key=model+'\u0000'+row.catalogue;
          let codes=[];
          try { codes=JSON.parse(row.classifications_json??'[]')??[]; } catch {}
          const names=labelsByScope.get(key)??new Map();
          return {...row,applicable_model:model,classifications:codes.map(code=>({code,name:names.get(code)??''}))};
        });
        const evidence=lookupReplacement('stored-catalogue',partNumber);
        const primary=evidence.records[partNumber];
        const rep=primary?.rep?.physical;
        return {
          partNumber,
          found:partRows.length>0||evidence.status!=='not_found',
          partApplications:applications.slice(0,500),
          partApplicationsTruncated:partRows.length>500,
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
          case '/api/part-thumbnail': return service.partThumbnail(query.get('partNumber'));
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
