// Native opt-in manual equipment alternatives; no alteration of prior decisions.
import {ASAResolver as PreviousResolver} from './asa_resolver_v0_09_9b.js';
import {blockIndex} from './applicability.js';
export const VERSION='0.09.9c2';
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b),empty=a=>Array.isArray(a)&&!a.length,has=(o,k)=>Object.hasOwn(o,k),sorted=a=>[...a].sort((x,y)=>x-y);
export function equipmentPresentation(result){
 const b=result.shadow,vs=result.original.vehicles;
 if(!b||vs.length!==1||result.status!=='research_only'||result.confirmed_parts?.length||b.confirmed_parts?.length||b.parts?.length||b.selected_offsets?.length||result.ordinary_extension||result.supply_presentation||b.status!=='blocked'||!eq(b.blockers,['outside_tested_option_or_vehicle_scope']))return null;
 const v=vs[0],vehicle=v.vehicle,sp=vehicle.specification,opts=v.options,period=blockIndex(sp.production_code),ext=b.extension??{},policy=b.policy??{};
 if(!vehicle.reference_complete||!eq(vehicle.conflicting_reference_values,{})||!v.catalogue.selected||!sp.model||!sp.classification||!sp.opc||period===null)return null;
 if(!['missing_key','no_exact_condition'].includes(opts.status)||!eq(opts.key,[sp.model,sp.opc])||!empty(opts.matching_conditions)||!empty(opts.candidate_options)||!['not_applicable','no_valid_bounded_branch'].includes(policy.year_reason))return null;
 if(opts.status==='missing_key'){if(!empty(opts.classification_rows)||!empty(opts.group_rows))return null;}
 else{if(!opts.group_rows?.length)return null;for(const g of opts.group_rows)for(const c of g.conditions){if(c.classification!==sp.classification)continue;const lo=blockIndex(c.start),hi=blockIndex(c.end);if(lo===null||hi===null||lo>hi||lo<=period&&period<=hi)return null;}}
 if(ext.unsupported_equipment_boundary!=='tagged_only_or_st'||!empty(ext.all_offsets)||!empty(ext.envelope_blockers))return null;
 const rows=[],excluded=[],allrows=v.rows;
 if(new Set(allrows.map(r=>r.offset)).size!==allrows.length)return null;
 for(const r of allrows){const p=r.physical,c=r.experimental.checks,book=r.pbook??{};
  if(['model','classification','colour'].some(k=>c[k]==='mismatch')||c.date==='outside'){excluded.push(r.offset);continue;}
  const lo=blockIndex(p.start_date),hi=blockIndex(p.end_date);
  if(!p.part_number||p.part_number.startsWith('*')||p.quantity!=='01'||lo===null||hi===null||!(lo<=period&&period<=hi)||r.model_context_candidate!==sp.model||r.pnc_context!==result.pnc||!p.classifications?.includes(sp.classification)||['feature_description_id','supply_condition','applicable_codes'].some(k=>has(p,k))||Object.entries({model:'match',classification:'match',date:'exact',feature:'absent',supply:'absent',colour:'absent'}).some(([k,val])=>c[k]!==val)||!book.physical||!Object.keys(book.physical).length||book.replacement||book.spn||book.spn_flag||book.replacement_trace?.status!=='no_further_stored_link')return null;
  if(has(p,'opc')){if(typeof p.opc!=='string'||!(/^[A-Z0-9]{3}$/.test(p.opc))||p.opc.length!==3||c.option!=='unknown')return null;}else if(c.option!=='absent')return null;
  rows.push(r);
 }
 if(rows.length<2||rows.length>5||!eq(sorted(rows.map(r=>r.offset)),sorted(ext.envelope_offsets??[]))||!eq(sorted(excluded),sorted(ext.excluded_offsets??[])))return null;
 const tiers=[new Set(),new Set(),new Set()],tags=new Set();for(const r of rows){const p=r.physical,tag=p.opc;tiers[!tag?0:/^[ST]/.test(tag)?2:1].add(p.part_number);if(tag)tags.add(tag);}
 const parts=new Set(tiers.flatMap(x=>[...x]));if(!eq([...tags].sort(),ext.envelope_tags)||parts.size<2||tiers.some((a,i)=>tiers.slice(i+1).some(b=>[...a].some(p=>b.has(p)))))return null;
 const [blank,ordinary,st]=tiers.map(x=>x.size);if(!(st&&(blank||ordinary)||!st&&!blank&&ordinary&&tags.size>1))return null;
 rows.sort((a,b)=>a.offset-b.offset);
 return {status:'candidate_manual_selection',route:'unknown_equipment_complete_envelope',disc:b.disc,catalogue:b.catalogue,option_status:opts.status,equipment_membership:'unknown',candidate_parts:[...parts].sort(),candidate_rows:rows,blockers:['equipment_membership_unresolved','display_order_unresolved'],baseline_blockers:b.blockers,confirmed_parts:[],predicted_ui_count:null,row_order:'physical_offset_not_ASA_order'};
}
export function annotate(result){return {...result,version:VERSION,equipment_presentation:equipmentPresentation(result)};}
export class ASAResolver extends PreviousResolver{async resolve(query){return annotate(await super.resolve(query));}}
