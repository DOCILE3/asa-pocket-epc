// Shared ASCII input contract; all prior applicability and SQLite logic is unchanged.
import {ASAResolver as PreviousResolver} from './asa_resolver.js';
export const VERSION='0.09.8c';
export class InvalidQueryError extends Error { constructor(message){super(message);this.name='InvalidQueryError';this.code='INVALID_QUERY';} }
export function normalizeQuery(chassis,pnc){
 if(typeof chassis!=='string'||/[^\x00-\x7f]/.test(chassis))throw new InvalidQueryError('chassis must contain only ASCII characters');
 chassis=chassis.replace(/^[ \t\n\r\v\f]+|[ \t\n\r\v\f]+$/g,'').toUpperCase();
 if(!/^[A-Z0-9]{1,10}-[A-Z0-9]{1,7}$/.test(chassis)||/[\r\n]/.test(chassis))throw new InvalidQueryError('Use CHASSIS-SERIAL');
 if(typeof pnc!=='string'||!/^[A-Z0-9]{1,7}$/.test(pnc)||/[\r\n\u2028\u2029]/.test(pnc))throw new InvalidQueryError('exact uppercase PNC required');
 return {chassis,pnc};
}
export class ASAResolver extends PreviousResolver {async resolve({chassis,pnc}={}){return {...await super.resolve(normalizeQuery(chassis,pnc)),version:VERSION};}}
