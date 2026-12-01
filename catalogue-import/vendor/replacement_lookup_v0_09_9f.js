import {Buffer} from './binary.js';
// Native read-only PBOOK and REP evidence. No automatic substitution.
import {SQLiteAdapter} from './sqlite_adapter.js';
export function lookupReplacement(database,partNumber){
 if(typeof partNumber!=='string'||!partNumber.length||partNumber.length>17||/[^A-Z0-9]/.test(partNumber))throw Error('exact uppercase alphanumeric part number required');
 const db=new SQLiteAdapter(database);
 try{
  const rep=k=>{const r=db.get('SELECT * FROM replacement_record WHERE part_number=?',k);return r?{offset:r.offset,length:r.raw.length,raw_hex:Buffer.from(r.raw).toString('hex'),physical:JSON.parse(r.physical_json)}:null;};
  const p=db.master(partNumber),r=rep(partNumber),trace=p?.replacement_trace??null,targets=r?.physical.next??[],prev=r?.physical.previous??[],keys=[...new Set([partNumber,...(trace?.path??[]),...[...targets,...prev].map(x=>x.part_number).filter(Boolean)])].sort();
  const records=Object.fromEntries(keys.map(k=>[k,{pbook:db.master(k),rep:rep(k)}])),immediate=p?.replacement??null;
  const relation=!targets.length?'no_rep_next_group':!immediate?'no_stored_pbook_link':targets.some(x=>x.part_number===immediate)?'pbook_target_in_rep_next':'pbook_target_not_in_rep_next';
  return {version:'0.09.9f',part_number:partNumber,status:p||r?'literal_relationship_evidence':'not_found',pbook_immediate:immediate,pbook_trace:trace,comparison:relation,records,confirmed_interchangeability:false,automatic_substitution:false,orderability:'unknown',rep_flag_semantics:'unresolved'};
 }finally{db.close();}
}
