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

// Passenger Car B, group 11-100. Desktop ASA confirms these models for the
// three gasket PNCs. Keep the exceptions tied to the audited source records.
const sedanGasketModels = ['C61A', 'C62A', 'C63A', 'C64A', 'C72A', 'C73A', 'C74A'];
const gasketApplications = new Map([
  ['A0166500A', {
    offsets: [620693, 423495],
    models: ['C11V', 'C12V', 'C12W', 'C14V', 'C14W', 'C32V', 'C34V', 'C34W', 'C37W'],
  }],
  ['A0267600A', {offsets: [638129, 415665, 6279], models: sedanGasketModels}],
  ['A0367100A', {offsets: [602777, 400100, 6069], models: sedanGasketModels}],
]);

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

function sharedCatalogueModels(db, rows) {
  const fallbackRows = rows.filter(row => row.catalogue && !row.model_context?.trim()
    && row.scope_main != null && row.scope_sub != null);
  if (!fallbackRows.length) return new Map();

  const scopeKey = (catalogue, main, sub) => JSON.stringify([catalogue, main, sub]);
  const scopes = new Map();
  for (const {catalogue, scope_main, scope_sub} of fallbackRows) {
    scopes.set(scopeKey(catalogue, scope_main, scope_sub), [catalogue, scope_main, scope_sub]);
  }
  // A shared subgroup qualifies only when every VINFO model has that subgroup.
  const sql = `WITH scopes AS (
    SELECT json_extract(value,'$[0]') AS catalogue,
      json_extract(value,'$[1]') AS main, json_extract(value,'$[2]') AS sub
    FROM json_each(?)
  ), declared AS (
    SELECT DISTINCT v.catalogue, TRIM(v.model) AS model
    FROM vinfo v
    WHERE v.catalogue IN (SELECT catalogue FROM scopes) AND NULLIF(TRIM(v.model),'') IS NOT NULL
  )
  SELECT s.catalogue, s.main, s.sub, d.model,
    EXISTS (
      SELECT 1 FROM catalogue_source cs
      JOIN group_record g INDEXED BY group_lookup
        ON g.disc=cs.disc AND g.catalogue=cs.catalogue AND g.model=d.model
      WHERE cs.catalogue=s.catalogue
        AND CAST(g.main AS INTEGER)=s.main AND CAST(g.sub AS INTEGER)=s.sub
    ) AS has_subgroup
  FROM scopes s JOIN declared d USING(catalogue)
  ORDER BY d.model`;
  const results = db.exec({sql, bind:[JSON.stringify([...scopes.values()])],
    rowMode:'object', returnValue:'resultRows'});
  const byScope = new Map();
  for (const {catalogue, main, sub, model, has_subgroup} of results) {
    const key = scopeKey(catalogue, main, sub);
    if (!byScope.has(key)) byScope.set(key, {models:[], complete:true});
    const scope = byScope.get(key);
    scope.models.push(model);
    if (!has_subgroup) scope.complete = false;
  }
  const shared = new Map();
  for (const row of fallbackRows) {
    const scope = byScope.get(scopeKey(row.catalogue, row.scope_main, row.scope_sub));
    if (scope?.complete && scope.models.length > 1) shared.set(row, scope.models);
  }
  return shared;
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

function findPartsBySpec(db, params) {
  const query = String(params?.query ?? '').trim();
  if (!query || query.length > 80) throw Error('Enter up to 80 characters of a part spec.');
  const matches = db.exec({
    sql: `SELECT TRIM(spec.text) AS spec, pm.part_number AS partNumber, TRIM(name.text) AS partName
      FROM part_master pm
      JOIN description spec ON spec.language='GB' AND spec.id=json_extract(pm.physical_json,'$.part_spec')
      LEFT JOIN description name ON name.language='GB' AND name.id=json_extract(pm.physical_json,'$.representative_name')
      WHERE INSTR(UPPER(spec.text), UPPER(?))>0
      ORDER BY TRIM(spec.text), pm.part_number`,
    bind:[query], rowMode:'object', returnValue:'resultRows',
  });
  const groups = new Map();
  for (const {spec, partNumber, partName} of matches) {
    if (!groups.has(spec)) groups.set(spec, {spec, parts:[]});
    groups.get(spec).parts.push({partNumber, partName});
  }
  return {groups:[...groups.values()]};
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
  if(['/api/find-part','/api/find-part-spec'].includes(request.path))return navigator.locks.request(main.dir,async()=>{
    const root=await navigator.storage.getDirectory();
    sqlite??=await init();
    return withReader(root,main,async mainDb=>{
      if (request.path === '/api/find-part-spec') return findPartsBySpec(mainDb, request.params);
      useDatabase(mainDb);
      try {
        const partNumber=String(request.params?.partNumber??'').trim().toUpperCase();
        if(!/^[A-Z0-9]{1,17}$/.test(partNumber))throw Error('Enter an exact alphanumeric part number.');
        const applicationSql=`SELECT cr.model_context,cr.catalogue,cr.pnc,d.text AS pnc_description,
          cr.main_group,cr.sub_group,cr.start_date,cr.end_date,cr.quantity,cr.opc,
          CASE WHEN cr.main_group IS NOT NULL AND cr.sub_group IS NOT NULL THEN cr.main_group ELSE h.main_group END AS scope_main,
          CASE WHEN cr.main_group IS NOT NULL AND cr.sub_group IS NOT NULL THEN cr.sub_group ELSE h.sub_group END AS scope_sub,
          cr.classifications_json,COUNT(*) AS source_rows,MIN(cr.offset) AS source_offset
          FROM catalogue_record cr LEFT JOIN pnc pn ON pn.code=cr.pnc
          LEFT JOIN description d ON d.language='GB' AND d.id=pn.description_id
          LEFT JOIN catalogue_record h ON NULLIF(TRIM(cr.model_context),'') IS NULL
            AND (cr.main_group IS NULL OR cr.sub_group IS NULL)
            AND h.catalogue=cr.catalogue AND h.pnc=cr.pnc AND h.offset=cr.header_offset
          WHERE cr.part_number=?
          GROUP BY cr.model_context,cr.catalogue,cr.pnc,d.text,cr.main_group,cr.sub_group,
            cr.start_date,cr.end_date,cr.quantity,cr.opc,cr.classifications_json,scope_main,scope_sub
          ORDER BY cr.model_context,cr.catalogue,cr.pnc,cr.main_group,cr.sub_group,cr.start_date,cr.end_date,cr.opc`;
        const partRows=mainDb.exec({sql:applicationSql,bind:[partNumber],rowMode:'object',returnValue:'resultRows'});
        const fallbackModels = singleCatalogueModels(mainDb, partRows);
        const sharedModels = sharedCatalogueModels(mainDb, partRows);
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
        const optionCodes=[...new Set(partRows.map(row=>row.opc).filter(Boolean))];
        const optionNames=new Map();
        if(optionCodes.length){
          const labels=mainDb.exec({sql:`SELECT o.code, d.text FROM oinfo o
            JOIN description d ON d.language='GB' AND d.id=o.description_id
            WHERE o.code IN (SELECT value FROM json_each(?))`,
            bind:[JSON.stringify(optionCodes)],rowMode:'object',returnValue:'resultRows'});
          for(const label of labels) optionNames.set(label.code,label.text?.trim());
        }
        const applications=partRows.map(row=>{
          const {source_offset, ...application}=row;
          const model = applicableModel(row);
          const key=model+'\u0000'+row.catalogue;
          const gasket = gasketApplications.get(row.catalogue);
          const gasketException = !model && row.scope_main === 11 && row.scope_sub === 100
            && row.source_rows === 1 && gasket?.offsets.includes(source_offset);
          let codes=[];
          try { codes=JSON.parse(row.classifications_json??'[]')??[]; } catch {}
          const names=labelsByScope.get(key)??new Map();
          return {...application,applicable_model:model,option_name:optionNames.get(row.opc),
            shared_applicable_models:gasketException ? gasket.models : sharedModels.get(row),
            classifications:codes.map(code=>({code,name:names.get(code)??''}))};
        });
        const evidence=lookupReplacement('stored-catalogue',partNumber);
        const primary=evidence.records[partNumber];
        const replacement=evidence.pbook_immediate;
        const target=evidence.records[replacement];
        // Match Find A Part's exact lookup, including catalogue-only records.
        const replacementUnavailable=!!replacement && !target?.pbook && !target?.rep &&
          !mainDb.exec({sql:'SELECT 1 FROM catalogue_record WHERE part_number=? LIMIT 1',
            bind:[replacement],rowMode:'object',returnValue:'resultRows'}).length;
        const rep=primary?.rep?.physical;
        return {
          partNumber,
          found:partRows.length>0||evidence.status!=='not_found',
          partApplications:applications,
          partDetails:primary?.pbook?.descriptions??null,
          replacement,replacementUnavailable,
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
