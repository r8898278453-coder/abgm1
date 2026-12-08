import {createHash} from 'node:crypto';
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(v);
const key=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export const REPORT_LIMITS={observations:1000,reviewPairs:25,reasonGroups:100} as const;
export function reportCount(v:unknown){if(typeof v!=='number'&&(typeof v!=='string'||!/^\d+$/.test(v)))throw Error('CONVERSION_COUNT_INVALID');const n=Number(v);if(!Number.isSafeInteger(n)||n<0)throw Error('CONVERSION_COUNT_INVALID');return n;}
export function conversionDay(date:string){if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||date<'1000-01-01')throw Error('CONVERSION_DATE_INVALID');const utc=Date.parse(date+'T00:00:00Z');if(!Number.isFinite(utc)||new Date(utc).toISOString().slice(0,10)!==date)throw Error('CONVERSION_DATE_INVALID');const start=utc-19800000;return{start,end:start+86400000};}
// Fixed public vocabulary only; never echo arbitrary audit strings, identifiers or contact text.
export {safeReason} from '../shared/prospectConversionReportView';
import {safeReason} from '../shared/prospectConversionReportView';
export type ObservationRow={company_id:string;source_id:string;observation_key:string;source_revision:unknown;observed_at_ms:unknown;payload_hash:string;payload_json:string|null};
export function projectObservations(rows:ObservationRow[],company:string,start:number,end:number,now:number){
 if(!id(company)||rows.length>REPORT_LIMITS.observations)throw Error('CONVERSION_OBSERVATION_LIMIT');
 const scopes=new Map<string,{sourceId:string;observationKey:string}>(),names=new Set<string>();let observations=0,declaredInterest=0;
 for(const r of rows){if(r.company_id!==company||!id(r.source_id)||!key(r.observation_key)||typeof r.payload_json!=='string'||Buffer.byteLength(r.payload_json)>8192||hash(r.payload_json)!==r.payload_hash)throw Error('CONVERSION_OBSERVATION_INVALID');
  const {observation:o,grant}=JSON.parse(r.payload_json);const t=reportCount(r.observed_at_ms);
  if(!o||o.companyId!==company||o.sourceId!==r.source_id||o.observationKey!==r.observation_key||o.observedAtMs!==t||t>now||grant?.revision!==reportCount(r.source_revision)||typeof o.companyName!=='string'||!o.companyName.trim()||o.companyName.length>256||!['COMPANY_CONTEXT','DECLARED_INTEREST'].includes(o.signal)||o.outreachEligible!==false||o.marketingConsent!==false||o.mailboxVerified!==false)throw Error('CONVERSION_OBSERVATION_INVALID');
  const scope=hash(JSON.stringify(['COMPANY_REVIEW',r.source_id,r.observation_key]));if(scopes.has(scope))throw Error('CONVERSION_OBSERVATION_DUPLICATE');scopes.set(scope,{sourceId:r.source_id,observationKey:r.observation_key});
  if(t>=start&&t<end){observations++;names.add(o.companyName.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase());if(o.signal==='DECLARED_INTEREST')declaredInterest++;}
 }
 return{scopes,activity:{observationsRecorded:observations,distinctDeclaredCompanyNames:names.size,declaredInterestObservations:declaredInterest}};
}
export type ReviewRow={company_id:string;scope_key:string;revision:string;payload_hash:string;payload_json:string|null};
export function reviewCandidates(rows:ReviewRow[],company:string,scopes:Map<string,{sourceId:string;observationKey:string}>){
 if(rows.length>REPORT_LIMITS.reviewPairs)return null;
 const seen=new Set<string>();const candidates=[];
 for(const r of rows){if(r.company_id!==company||!key(r.scope_key)||seen.has(r.scope_key)||typeof r.revision!=='string'||!/^[1-9]\d{0,14}$/.test(r.revision)||typeof r.payload_json!=='string'||Buffer.byteLength(r.payload_json)>8192||hash(JSON.stringify(['COMPANY_REVIEW',r.scope_key,r.revision,r.payload_json]))!==r.payload_hash)throw Error('CONVERSION_REVIEW_INVALID');seen.add(r.scope_key);
  const p=JSON.parse(r.payload_json),binding=scopes.get(r.scope_key);if(!p||typeof p.revoked!=='boolean'||!id(p.leadId)||!binding)throw Error('CONVERSION_REVIEW_INVALID');candidates.push({...binding,leadId:p.leadId,revoked:p.revoked});
 }return candidates;
}
export function summarizeReviews(results:{reason:string|null;contactHash:string|null}[]){const eligible=new Set<string>();const reasons=new Map<string,number>();for(const r of results){if(r.reason===null){if(!key(r.contactHash))throw Error('CONVERSION_REVIEW_INVALID');eligible.add(r.contactHash);}else{const k=safeReason(r.reason);reasons.set(k,(reasons.get(k)||0)+1);}}return{reviewPairs:results.length,distinctContactsReadyForReview:eligible.size,blockedReviewPairs:results.filter(r=>r.reason!==null).length,reasons:[...reasons].sort(([a],[b])=>a.localeCompare(b)).map(([reason,count])=>({reason,count}))};}
export function reasonCounts(rows:{reason:unknown;n:unknown}[]){if(rows.length>REPORT_LIMITS.reasonGroups)throw Error('CONVERSION_REASON_LIMIT');const map=new Map<string,number>();for(const r of rows){const k=safeReason(r.reason),n=(map.get(k)||0)+reportCount(r.n);if(!Number.isSafeInteger(n))throw Error('CONVERSION_COUNT_INVALID');map.set(k,n);}return [...map].sort(([a],[b])=>a.localeCompare(b)).map(([reason,count])=>({reason,count}));}
