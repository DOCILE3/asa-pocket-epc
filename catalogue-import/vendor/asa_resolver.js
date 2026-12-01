// Native experimental entry point. No Python runtime or service.
import {SQLiteAdapter,parseChassis} from './sqlite_adapter.js';
import {project} from './applicability.js';
export class ASAResolver {
 constructor(database){this.database=database;}
 async resolve({chassis,pnc}){chassis=parseChassis(chassis).join('-');if(typeof pnc!=='string'||!/^[A-Z0-9]{1,7}$/.test(pnc)||/[\r\n\u2028\u2029]/.test(pnc))throw Error('exact uppercase PNC required');const adapter=new SQLiteAdapter(this.database);try{const original=adapter.lookup(chassis,pnc),result={version:'0.09.8b',baseline_version:'0.09.7z',experimental:true,chassis,pnc,confirmed_parts:[],original,shadow:null};if(original.vehicles.length!==1)return {...result,status:original.vehicles.length?'ambiguous_vehicle':'vehicle_not_found'};const v=original.vehicles[0],rows=v.rows.map(r=>r.physical.part_number&&!r.pbook?{...r,pbook:adapter.master(r.physical.part_number)}:{...r}),shadow=project({...v,rows});if(shadow.confirmed_parts.length)throw Error('experimental resolver returned confirmed parts');return {...result,status:'research_only',shadow};}finally{adapter.close();}}
}
