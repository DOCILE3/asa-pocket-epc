// Opt-in research annotation; no changes to the v0.09.8c shadow.
import {ASAResolver as PreviousResolver} from './asa_resolver_v0_09_8c.js';
import {blockIndex} from './applicability.js';
export const VERSION='0.09.9a3';
const has=(o,k)=>Object.hasOwn(o,k);
export function ordinaryExtension(result){
 const b=result.shadow,vs=result.original.vehicles;
 if(!b||vs.length!==1||b.parts?.length||b.selected_offsets?.length)return null;
 const v=vs[0],sp=v.vehicle.specification,period=blockIndex(sp.production_code);
 if(!v.vehicle.reference_complete||!v.catalogue.selected||!sp.classification||!sp.model||period===null)return null;
 let unresolvedOpc;
 const options=v.options,missingOpc=options.status==='missing_key';
 if(missingOpc){if(b.status!=='blocked'||b.blockers.length!==1||b.blockers[0]!=='outside_tested_option_or_vehicle_scope'||!sp.opc||!Array.isArray(options.key)||options.key.length!==2||options.key[0]!==sp.model||options.key[1]!==sp.opc||['classification_rows','group_rows','matching_conditions','candidate_options'].some(k=>!Array.isArray(options[k])||options[k].length!==0)||!v.vehicle.conflicting_reference_values||typeof v.vehicle.conflicting_reference_values!=="object"||Array.isArray(v.vehicle.conflicting_reference_values)||Object.keys(v.vehicle.conflicting_reference_values).length!==0)return null;unresolvedOpc=false;}
 else if(options.status!=='single_candidate_set')return null;
 else if(b.status==='partial_shadow_unresolved')unresolvedOpc=false;
 else if(b.status==='blocked'&&b.blockers.length===1&&b.blockers[0]==='open_ended_opc_condition')unresolvedOpc=true;
 else return null;
 const possible=v.rows.filter(r=>{const p=r.physical,c=r.experimental.checks,start=blockIndex(p.start_date),end=blockIndex(p.end_date);
 const context=r.model_context_candidate;
 if(c.model==='mismatch'&&context&&context!==sp.model&&(p.model===context||(!has(p,'model')&&v.rows.some(h=>h.offset===r.header_offset&&h.physical.model===context))))return false;
 if(c.date==='outside'&&start!==null&&end!==null&&start<=end&&(period<start-1||period>end+1))return false;
 return true;});
 if(possible.length!==1)return null;
 const r=possible[0],p=r.physical,c=r.experimental.checks,start=blockIndex(p.start_date),end=blockIndex(p.end_date),book=r.pbook??{};
 if(p.model!==sp.model||r.model_context_candidate!==sp.model||!p.part_number||p.part_number==='*'||!p.quantity||p.feature_description_id!==41865||r.feature_english?.text!=='ALL'||['classifications','opc','applicable_codes'].some(k=>has(p,k))||!book.physical||!Object.keys(book.physical).length||book.replacement||book.replacement_trace?.status!=='no_further_stored_link'||book.spn||book.spn_flag||start===null||period<start)return null;
 if(Object.entries({model:'match',classification:'unknown',feature:'unknown',colour:'absent',option:'absent'}).some(([k,a])=>c[k]!==a))return null;
 if(!missingOpc&&!unresolvedOpc&&(b.blockers.length!==1||typeof b.blockers[0]!=='object'||b.blockers[0]?.offset!==r.offset||b.blockers[0]?.reason!=='non_opc_conditions_unresolved'))return null;
 let route,blockers;
 if(!missingOpc&&r.mask==='fb20'&&!has(p,'end_date')&&!has(p,'supply_condition')&&c.date==='unknown'&&c.supply==='absent'){route='open_end_all';blockers=['open_end_applicability_experimental'];}
 else if(!unresolvedOpc&&r.mask==='ffa0'&&p.supply_condition==='SIR'&&end!==null&&start<=period&&period<=end&&c.date==='exact'&&c.supply==='known_sample'){route='sir_all';blockers=['supply_semantics_unresolved','orderability_unresolved'];}
 else return null;
 if(missingOpc){route='sir_all_missing_opc';blockers.push('missing_opc_key_unresolved');}
 if(unresolvedOpc)blockers.push('open_ended_opc_condition');
 return {status:'candidate_only',route,candidate_parts:[p.part_number],candidate_rows:[r],blockers,confirmed_parts:[],predicted_ui_count:null,baseline_status:b.status,baseline_blockers:b.blockers};
}
export function annotate(result){return {...result,version:VERSION,ordinary_extension:ordinaryExtension(result)};}
export class ASAResolver extends PreviousResolver{async resolve(query){return annotate(await super.resolve(query));}}
