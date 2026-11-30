import { SQLiteAdapter, parseChassis } from './resolver-v098c-sqlite-adapter.js';
import { project } from './resolver-v098c-applicability.js';

export const VERSION = '0.09.8c';
export class InvalidQueryError extends Error {
  constructor(message) { super(message); this.name = 'InvalidQueryError'; this.code = 'INVALID_QUERY'; }
}
export function normalizeQuery(chassis, pnc) {
  if (typeof chassis !== 'string' || /[^\x00-\x7f]/.test(chassis)) throw new InvalidQueryError('chassis must contain only ASCII characters');
  chassis = chassis.replace(/^[ \t\n\r\v\f]+|[ \t\n\r\v\f]+$/g, '').toUpperCase();
  if (!/^[A-Z0-9]{1,10}-[A-Z0-9]{1,7}$/.test(chassis) || /[\r\n]/.test(chassis)) throw new InvalidQueryError('Use CHASSIS-SERIAL');
  if (typeof pnc !== 'string' || !/^[A-Z0-9]{1,7}$/.test(pnc) || /[\r\n\u2028\u2029]/.test(pnc)) throw new InvalidQueryError('exact uppercase PNC required');
  return { chassis, pnc };
}

// Browser host for the supplied v0.09.8c orchestration. Only its Node filesystem
// and SQLite adapter boundary is replaced; applicability.js is retained byte-for-byte.
export class ASAResolver {
  constructor(db) { this.adapter = new SQLiteAdapter(db); }
  async resolve({ chassis, pnc } = {}) {
    ({ chassis, pnc } = normalizeQuery(chassis, pnc));
    chassis = parseChassis(chassis).join('-');
    const adapter = this.adapter;
    const original = adapter.lookup(chassis, pnc);
    const result = { version: '0.09.8b', baseline_version: '0.09.7z', experimental: true, chassis, pnc, confirmed_parts: [], original, shadow: null };
    if (original.vehicles.length !== 1) return { ...result, version: VERSION, status: original.vehicles.length ? 'ambiguous_vehicle' : 'vehicle_not_found' };
    const vehicle = original.vehicles[0];
    const rows = vehicle.rows.map(row => row.physical.part_number && !row.pbook ? { ...row, pbook: adapter.master(row.physical.part_number) } : { ...row });
    const shadow = project({ ...vehicle, rows });
    if (shadow.confirmed_parts.length) throw new Error('experimental resolver returned confirmed parts');
    return { ...result, version: VERSION, status: 'research_only', shadow };
  }
}
