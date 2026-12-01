// Native release candidate: lossless presentation, no new applicability rules.
import {ASAResolver as PreviousResolver} from './asa_resolver_v0_09_9c2.js';
import {preview} from './selection_order_v0_09_9e1.js';
import {lookupReplacement} from './replacement_lookup_v0_09_9f.js';
export {InvalidQueryError,normalizeQuery} from './asa_resolver_v0_09_8c.js';
export const VERSION='0.10';
const LABELS={NS:'Not Supplied',SIK:'Supplied In Kit',SIR:'Supplied In Roll'};
export function present(result,relationshipLookup){
 const shadow=result.shadow??{},supply=result.supply_presentation,ordinary=result.ordinary_extension,equipment=result.equipment_presentation,baseline=shadow.blockers??[];
 let channel='none',route=null,rows=[],blockers=[];
 if(supply){channel='supply_presentation';route=supply.route;rows=supply.candidate_rows.map(r=>r.source_row);blockers=supply.blockers;}
 else if(ordinary){channel='ordinary_extension';route=ordinary.route;rows=ordinary.candidate_rows;blockers=ordinary.blockers;}
 else if(equipment){channel='equipment_presentation';route=equipment.route;rows=equipment.candidate_rows;blockers=equipment.blockers;}
 else if(shadow.selected_rows?.length){channel='shadow';route=shadow.status;rows=shadow.selected_rows;blockers=baseline;}
 const out=[],relations=Object.create(null),disc=shadow.disc??null,catalogue=shadow.catalogue??null;
 for(const r of rows){const p=r.physical,part=p.part_number??null,code=p.supply_condition??null;let display=r.experimental.display_part_number??null;
  const masked=code==='NS'||display==='*'||part==='*';if(code==='NS'||code==='SIK'&&part==='*')display='*';
  let key=null;if(!masked&&typeof part==='string'&&part.length>=1&&part.length<=17&&!/[^A-Z0-9]/.test(part)){key=part;if(!Object.hasOwn(relations,key))relations[key]=relationshipLookup(key);}
  const relation=relations[key]??{},target=relation.pbook_immediate??null,targetBook=target?(relation.records?.[target]?.pbook??null):null;
  out.push({identity:{disc,catalogue,offset:r.offset},stored_part_number:part,display_part_number:display,quantity:p.quantity??null,supply_code:code,supply_label:LABELS[code]??null,opc:p.opc??null,feature:r.feature_english?.text??null,start_date:p.start_date??null,end_date:p.end_date??null,relationship_key:key,immediate_replacement:target,immediate_replacement_pbook:targetBook,source_row:r,confirmed_fitment:false});
 }
 const status=out.length?(out.length===1?'single_candidate':'review_alternatives'):result.status!=='research_only'?result.status:baseline.length||shadow.status!=='experimental_shadow'?'unresolved_no_candidate':'no_candidate_under_supported_rules';
 return {status,channel,route,physical_rows:out,physical_row_count:out.length,display_tokens:[...new Set(out.map(r=>r.display_part_number).filter(x=>x!==null))].sort(),blockers,baseline_blockers:baseline,ordering:preview(rows),relationships:relations,confirmed_parts:[],automatic_substitution:false,predicted_asa_ui_mode:null,predicted_asa_ui_count:null};
}
export class ASAResolver extends PreviousResolver{
 lookupReplacement(partNumber){return lookupReplacement(this.database,partNumber);}
 async resolve(query){const result=await super.resolve(query);return {...result,version:VERSION,presentation_v0_10:present(result,p=>this.lookupReplacement(p))};}
}
