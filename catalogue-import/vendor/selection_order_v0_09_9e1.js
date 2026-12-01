// Optional presentation-only grouping. Offset sorting INSIDE a group is identity indexing, not predicted display order.
export function preview(rows){
 const blocked=reason=>({status:'order_unresolved',reason,groups:[],tie_order_unresolved:null,predicted_ui_count:null});
 if(!Array.isArray(rows)||rows.length<2)return blocked('not_multiple_rows');
 if(rows.some(r=>!r||typeof r!=='object'||Array.isArray(r)))return blocked('invalid_row');
 const offsets=rows.map(r=>r.offset);if(offsets.some(o=>!Number.isSafeInteger(o)||o<0)||new Set(offsets).size!==rows.length)return blocked('invalid_or_duplicate_offset');
 const valid=d=>Number.isInteger(d)&&d>=1000000&&d<=9999999&&Math.floor(d/10)%100>=1&&Math.floor(d/10)%100<=12&&[1,2,3].includes(d%10);
 const groups=new Map();
 for(const r of rows){const p=r.physical,e=r.experimental;if(!p||typeof p!=='object'||Array.isArray(p)||!e||typeof e!=='object'||Array.isArray(e))return blocked('missing_physical_or_display_evidence');
  const part=p.part_number,lo=p.start_date,hi=p.end_date;if(typeof part!=='string'||!part.length||part.length>17||/[^A-Z0-9]/.test(part)||e.display_part_number!==part||['NS','SIK'].includes(p.supply_condition))return blocked('masked_or_nonstandard_part');
  if(!valid(lo)||!valid(hi)||lo>hi)return blocked('missing_or_invalid_closed_dates');if(typeof p.quantity!=='string'||!p.quantity)return blocked('missing_quantity_token');
  const key=JSON.stringify([lo,hi,part]);if(!groups.has(key))groups.set(key,{start_date:lo,end_date:hi,part_number:part,offsets:[]});groups.get(key).offsets.push(r.offset);
 }
 const ordered=[...groups.values()].sort((a,b)=>a.start_date-b.start_date||a.end_date-b.end_date||(a.part_number<b.part_number?-1:a.part_number>b.part_number?1:0));for(const g of ordered){g.offsets.sort((a,b)=>a-b);g.within_group_order=g.offsets.length>1?'unresolved':'single';}
 return {status:'experimental_order_groups',reason:null,groups:ordered,tie_order_unresolved:ordered.some(g=>g.offsets.length>1),predicted_ui_count:null};
}
