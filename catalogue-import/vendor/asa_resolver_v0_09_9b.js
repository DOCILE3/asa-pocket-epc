// Native experimental presentation extension; no change to baseline selection.
import {ASAResolver as PreviousResolver} from './asa_resolver_v0_09_9a3.js';
import {blockIndex} from './applicability.js';
export const VERSION='0.09.9b';
const labels={NS:'Not Supplied',SIK:'Supplied In Kit',SIR:'Supplied In Roll'};
const has=(o,k)=>Object.hasOwn(o,k), eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b), empty=a=>Array.isArray(a)&&a.length===0;
const sameSet=(a,b)=>{const x=new Set(a),y=new Set(b);return x.size===y.size&&[...x].every(k=>y.has(k));};
function projection(r){const p=r.physical,book=r.pbook??{},code=p.supply_condition;return {offset:r.offset,stored_part_number:p.part_number,display_part_number:code==='NS'?'*':p.part_number,marker_origin:{NS:'masked_stored_number',SIK:'literal_placeholder',SIR:'not_masked'}[code],quantity:p.quantity,supply_code:code,supply_label:labels[code],part_spec:book.descriptions?.part_spec?.text??null,feature:r.feature_english?.text??null,start_date:p.start_date??null,end_date:p.end_date??null,source_row:r};}
export function presentation(result){
 const b=result.shadow,vs=result.original.vehicles;
 if(!b||vs.length!==1||b.parts?.length||b.selected_offsets?.length||result.confirmed_parts?.length)return null;
 const v=vs[0],vehicle=v.vehicle,sp=vehicle.specification,period=blockIndex(sp.production_code),conflicts=vehicle.conflicting_reference_values;
 if(!vehicle.reference_complete||!v.catalogue.selected||!sp.model||!sp.classification||period===null||!conflicts||typeof conflicts!=='object'||Array.isArray(conflicts))return null;
 const e=result.ordinary_extension;let rows=[],extra=[],route;
 if(e&&['sir_all','sir_all_missing_opc'].includes(e.route)){rows=e.candidate_rows;route='sir_existing_candidate';extra=[...e.blockers];if(rows.length!==1||rows[0].physical.supply_condition!=='SIR')return null;}
 else{
  if(e)return null;
  const opts=v.options,allrows=v.rows;rows=allrows.filter(r=>r.experimental.retained===true);const offsets=rows.map(r=>r.offset);
  if(!rows.length||new Set(allrows.map(r=>r.offset)).size!==allrows.length)return null;
  const codes=new Set(rows.map(r=>r.physical.supply_condition));let branch;
  if(codes.size===1&&codes.has('NS')&&b.status==='partial_shadow_unresolved'&&opts.status==='single_candidate_set'){
   route='ns_masked_candidates';const bs=b.blockers,excluded=b.excluded??[];
   if(bs.some(z=>!z||typeof z!=='object'||z.reason!=='non_opc_conditions_unresolved')||!sameSet(bs.map(z=>z.offset),offsets)||excluded.some(z=>!['non_opc_conflict','not_in_bounded_branches'].includes(z.reason)))return null;
   if(!sameSet(excluded.map(z=>z.offset),allrows.filter(r=>!offsets.includes(r.offset)).map(r=>r.offset)))return null;
   const branches=b.branches??[];if(branches.length!==1||!empty(b.policy?.date_adjustments))return null;branch=branches[0];extra=['physical_selection_unresolved','orderability_not_assessed'];
   if(Object.keys(conflicts).length){
    if(!eq(Object.keys(conflicts),['production_code'])||!conflicts.production_code?.length)return null;
    const alt=conflicts.production_code.map(x=>blockIndex(x.value));if(alt.some(x=>x===null))return null;
    const inside=(p,a,k1,k2)=>{const lo=blockIndex(p[k1]),hi=blockIndex(p[k2]);return lo===null||hi===null||lo>hi?null:lo<=a&&a<=hi;};
    for(const r of allrows){const p=r.physical,base=inside(p,period,'start_date','end_date');if(base===null||alt.some(a=>inside(p,a,'start_date','end_date')!==base))return null;}
    if([period,...alt].some(a=>inside(branch.condition,a,'start','end')!==true))return null;
    extra.push('reference_production_conflict_retained');
   }
  }else if(codes.size===1&&codes.has('SIK')&&b.status==='blocked'&&eq(b.blockers,['outside_tested_option_or_vehicle_scope'])&&opts.status==='missing_key'){
   route='sik_literal_candidates';const ext=b.extension??{},bs=ext.envelope_blockers??[];
   if(Object.keys(conflicts).length||!sp.opc||!eq(opts.key,[sp.model,sp.opc])||['classification_rows','group_rows','matching_conditions','candidate_options'].some(k=>!empty(opts[k])))return null;
   if(!sameSet(ext.excluded_offsets??[],allrows.filter(r=>!offsets.includes(r.offset)).map(r=>r.offset))||!sameSet(bs.map(z=>z.offset),offsets)||bs.some(z=>z.reason!=='unresolved_non_opc_or_empty_field'||Object.keys(z.checks??{}).length!==2||z.checks.feature!=='unknown'||z.checks.supply!=='known_sample'))return null;
   if(new Set(rows.map(r=>JSON.stringify([r.header_offset,r.physical.feature_description_id,r.physical.start_date,r.physical.end_date]))).size!==1)return null;
   extra=['missing_opc_key_unresolved','feature_membership_unresolved','kit_relationship_unresolved','quantity_semantics_unresolved'];
  }else return null;
  for(const r of rows){const p=r.physical,c=r.experimental.checks,lo=blockIndex(p.start_date),hi=blockIndex(p.end_date),book=r.pbook??{};
   if(r.model_context_candidate!==sp.model||r.pnc_context!==result.pnc||lo===null||hi===null||!(lo<=period&&period<=hi)||!p.quantity||has(p,'applicable_codes')||Object.entries({model:'match',date:'exact',colour:'absent',supply:'known_sample'}).some(([k,a])=>c[k]!==a))return null;
   if(book.replacement||book.spn||book.spn_flag)return null;
   if(route==='ns_masked_candidates'){
    if(!p.part_number||p.part_number==='*'||!book.physical||!Object.keys(book.physical).length||book.replacement_trace?.status!=='no_further_stored_link')return null;
    if(c.option==='absent'){if(has(p,'opc'))return null;}else if(c.option!=='match'||!p.opc||!branch.options.includes(p.opc)||/^[ST]/.test(p.opc))return null;
    if(c.classification==='match'&&c.feature==='absent'&&p.classifications?.includes(sp.classification)&&!has(p,'feature_description_id')&&['ff90','0f90','0fd0'].includes(r.mask)){}
    else if(c.classification==='unknown'&&c.feature==='unknown'&&!has(p,'classifications')&&p.feature_description_id===41865&&r.feature_english?.text==='ALL'&&!has(p,'opc')&&r.mask==='ffa0'){if(!extra.includes('classification_feature_unresolved'))extra.push('classification_feature_unresolved');}
    else return null;
   }else if(p.part_number!=='*'||!['CC','02'].includes(p.quantity)||c.classification!=='match'||!p.classifications?.includes(sp.classification)||c.feature!=='unknown'||c.option!=='absent'||has(p,'opc')||r.feature_english?.text!=='5FM/T'||!['ffb0','0fb0'].includes(r.mask)||Object.keys(book).length)return null;
  }
  if(route==='ns_masked_candidates'&&rows.length>1)extra.push('multiple_physical_alternatives');
 }
 const projected=[...rows].sort((a,b)=>a.offset-b.offset).map(projection);
 return {status:'candidate_presentation_only',route,disc:b.disc,catalogue:b.catalogue,display_tokens:[...new Set(projected.map(r=>r.display_part_number))].sort(),candidate_rows:projected,blockers:extra,baseline_blockers:b.blockers,confirmed_parts:[],predicted_ui_count:null,reference_conflicts:conflicts};
}
export function annotate(result){return {...result,version:VERSION,supply_presentation:presentation(result)};}
export class ASAResolver extends PreviousResolver{async resolve(query){return annotate(await super.resolve(query));}}
