import {createHash} from 'node:crypto';
import type {DiscoveryObservation,JsonFeedSourceContract} from './jsonFeedDiscovery';
import {websiteImportUrl} from './websiteImportPolicy';

export const DISCOVERY_JOB_TYPE='json_feed_discovery';
export const discoveryEnabled=()=>process.env.ENABLE_CLIENT_JSON_FEED_DISCOVERY==='true';
export const discoverySchedulingEnabled=()=>discoveryEnabled()&&process.env.ENABLE_CLIENT_JSON_FEED_SCHEDULE==='true';
export const DISCOVERY_LIMITS={sources:10,observations:1000,page:100,minIntervalMs:15*60_000,unknownRetryMs:24*60*60_000,scheduleBatch:3,scheduleScan:20,scheduleAttempts:5,maxScheduleIntervalMs:24*60*60_000} as const;
export class DiscoveryError extends Error{constructor(public readonly status:number,public readonly code:string){super(code);}}
const sha=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const discoveryPayloadHash=(encoded:string)=>createHash('sha256').update(encoded).digest('hex');
const fail=(code='DISCOVERY_INPUT_INVALID'):never=>{throw new DiscoveryError(400,code);};
const object=(v:unknown):Record<string,unknown>=>{
 if(!v||typeof v!=='object'||Array.isArray(v))return fail();return v as Record<string,unknown>;
};
const exact=(v:Record<string,unknown>,keys:string[])=>{if(Object.keys(v).length!==keys.length||keys.some(k=>!Object.hasOwn(v,k)))fail();};
const text=(v:unknown,max:number)=>{if(typeof v!=='string'||!v.trim()||v.length>max||/[\u0000-\u001f\u007f]/.test(v))return fail();return v;};
const integer=(v:unknown,min:number,max:number)=>{if(typeof v!=='number'||!Number.isSafeInteger(v)||v<min||v>max)return fail();return v;};
export const validDiscoverySourceId=(v:unknown):v is string=>typeof v==='string'&&/^fds_[a-f0-9]{32}$/.test(v);
const key=(v:unknown)=>{if(typeof v!=='string'||!/^[a-f0-9]{64}$/.test(v))return fail();return v;};
export type SavedDiscoverySource={contract:JsonFeedSourceContract;revision:number;actorId:string;nextAllowedAtMs:number};
export function parseDiscoverySource(body:unknown,companyId:string,sourceId:string,now:number){
 if(!validDiscoverySourceId(sourceId))return fail();text(companyId,64);integer(now,1,Number.MAX_SAFE_INTEGER-366*86400000);
 const b=object(body);exact(b,['expectedRevision','url','authorizationRef','authorizedUntilMs','revoked','freshnessMs','eventTypes',...(Object.hasOwn(b,'scheduleIntervalMs')?['scheduleIntervalMs']:[])]);
 const scheduleIntervalMs=b.scheduleIntervalMs===undefined||b.scheduleIntervalMs===null?null:integer(b.scheduleIntervalMs,DISCOVERY_LIMITS.minIntervalMs,DISCOVERY_LIMITS.maxScheduleIntervalMs);
 const expectedRevision=integer(b.expectedRevision,0,Number.MAX_SAFE_INTEGER-1);
 const url=websiteImportUrl(text(b.url,2048)).href;
 const authorizationRef=text(b.authorizationRef,256);
 const authorizedUntilMs=integer(b.authorizedUntilMs,1,now+365*86400000);
 if(typeof b.revoked!=='boolean'||(!b.revoked&&authorizedUntilMs<=now))return fail('DISCOVERY_GRANT_EXPIRED');
 const freshnessMs=integer(b.freshnessMs,1,90*86400000),raw=object(b.eventTypes),types=Object.keys(raw).sort();
 if(!types.length||types.length>32)return fail();
 const eventTypes:Record<string,'COMPANY_CONTEXT'|'DECLARED_INTEREST'>=Object.create(null);
 for(const name of types){if(!/^[A-Za-z0-9_-]{1,64}$/.test(name)||['__proto__','constructor','prototype'].includes(name))return fail();const value=raw[name];if(value!=='COMPANY_CONTEXT'&&value!=='DECLARED_INTEREST')return fail();eventTypes[name]=value;}
 return {expectedRevision,contract:{companyId,sourceId,url,authorizationRef,authorizedUntilMs,revoked:b.revoked,freshnessMs,eventTypes,...(scheduleIntervalMs===null?{}:{scheduleIntervalMs})} satisfies JsonFeedSourceContract};
}
export function sourceContractHash(contract:JsonFeedSourceContract){return sha([contract.companyId,contract.sourceId,contract.url,contract.authorizationRef,contract.authorizedUntilMs,contract.revoked,contract.freshnessMs,Object.entries(contract.eventTypes).sort(([a],[b])=>a<b?-1:a>b?1:0),...(contract.scheduleIntervalMs==null?[]:['schedule-v1',contract.scheduleIntervalMs])]);}
export function assertDiscoveryGrant(source:SavedDiscoverySource,company:string,sourceId:string,revision:number,now:number){
 if(source.contract.companyId!==company||source.contract.sourceId!==sourceId||source.revision!==revision)throw new DiscoveryError(409,'DISCOVERY_SOURCE_CHANGED');
 if(source.contract.revoked!==false||source.contract.authorizedUntilMs<=now)throw new DiscoveryError(409,'DISCOVERY_SOURCE_NOT_AUTHORIZED');
}
export function parseDiscoveryRun(body:unknown){const b=object(body);exact(b,['expectedRevision','requestKey']);return{expectedRevision:integer(b.expectedRevision,1,Number.MAX_SAFE_INTEGER),requestKey:key(b.requestKey)};}
export function discoveryJobId(company:string,source:string,requestKey:string){return 'fdj_'+sha([company,source,requestKey]).slice(0,32);}
export function parseDiscoveryJobPayload(value:unknown){const b=object(value);exact(b,['sourceId','sourceRevision','actorId','requestKey',...(Object.hasOwn(b,'scheduleDueAtMs')?['scheduleDueAtMs']:[])]);if(!validDiscoverySourceId(b.sourceId))return fail();return{sourceId:b.sourceId,sourceRevision:integer(b.sourceRevision,1,Number.MAX_SAFE_INTEGER),actorId:text(b.actorId,64),requestKey:key(b.requestKey),...(Object.hasOwn(b,'scheduleDueAtMs')?{scheduleDueAtMs:integer(b.scheduleDueAtMs,0,Number.MAX_SAFE_INTEGER)}:{})};}
// Scheduled slots use the persisted due time, never an inferred wall-clock bucket.
export function discoveryScheduleKey(company:string,sourceId:string,revision:number,dueAtMs:number){return sha(['discovery-schedule-v1',company,sourceId,revision,dueAtMs]);}
export function assertDiscoverySchedule(source:SavedDiscoverySource,actorId:string,dueAtMs:number,now:number){
 if(!discoverySchedulingEnabled())throw new DiscoveryError(409,'DISCOVERY_SCHEDULE_DISABLED');
 if(source.actorId!==actorId||source.contract.scheduleIntervalMs==null||source.nextAllowedAtMs!==dueAtMs||dueAtMs>now)throw new DiscoveryError(409,'DISCOVERY_SCHEDULE_CHANGED');
}
export function discoverySuccessDue(source:SavedDiscoverySource,now:number){return now+(source.contract.scheduleIntervalMs??DISCOVERY_LIMITS.minIntervalMs);}
export function retryNotBefore(now:number,retryAfterMs:number|null){
 const delay=retryAfterMs===null?DISCOVERY_LIMITS.unknownRetryMs:Math.max(DISCOVERY_LIMITS.minIntervalMs,retryAfterMs);
 if(!Number.isSafeInteger(now)||now<0||!Number.isSafeInteger(delay)||delay<0)return Number.MAX_SAFE_INTEGER;
 return Math.min(Number.MAX_SAFE_INTEGER,now+delay);
}
export function observationFreshness(observation:DiscoveryObservation,source:SavedDiscoverySource,sourceRevision:number,now:number){
 if(source.revision!==sourceRevision||source.contract.revoked||source.contract.authorizedUntilMs<=now)return 'REVIEW_REQUIRED';
 if(observation.eventAtMs===null)return 'UNKNOWN';
 return now>=observation.expiresAtMs?'STALE':'FRESH';
}
/** A replay never rewrites first observation or its original expiry. Caller holds company lock. */
export function planDiscoveryPage(page:readonly DiscoveryObservation[],source:SavedDiscoverySource,known:ReadonlySet<string>,retained:number,now:number){
 assertDiscoveryGrant(source,source.contract.companyId,source.contract.sourceId,source.revision,now);
 if(page.length>DISCOVERY_LIMITS.page||!Number.isSafeInteger(retained)||retained<0)throw new DiscoveryError(409,'DISCOVERY_PAGE_INVALID');
 const additions:DiscoveryObservation[]=[];const seen=new Set<string>();let reused=0;
 for(const item of page){
  if(item.companyId!==source.contract.companyId||item.sourceId!==source.contract.sourceId||item.authorizationRef!==source.contract.authorizationRef||item.mailboxVerified!==false||item.marketingConsent!==false||item.outreachEligible!==false||!Number.isSafeInteger(item.observedAtMs)||item.observedAtMs<=0||item.observedAtMs>now||item.observedAtMs>=source.contract.authorizedUntilMs||item.eventAtMs!==null&&(!Number.isSafeInteger(item.eventAtMs)||item.eventAtMs<0||item.eventAtMs>item.observedAtMs)||item.expiresAtMs!==Math.min(source.contract.authorizedUntilMs,(item.eventAtMs??item.observedAtMs)+source.contract.freshnessMs)||item.freshness!==(item.eventAtMs===null?'UNKNOWN':item.observedAtMs>=item.expiresAtMs?'STALE':'FRESH')||item.signal!==source.contract.eventTypes[item.eventType]||item.confidenceBasis!=='AUTHORIZED_SOURCE_DECLARATION'||item.revisionHash!==sha([item.companyName,item.eventType,item.signal,item.eventAtMs])||item.observationKey!==sha([item.itemKey,item.revisionHash])||item.itemKey!==sha([item.companyId,item.sourceId,item.externalId]))throw new DiscoveryError(409,'DISCOVERY_PAGE_INVALID');
  if(seen.has(item.observationKey))throw new DiscoveryError(409,'DISCOVERY_PAGE_INVALID');seen.add(item.observationKey);
  if(known.has(item.observationKey)){reused++;continue;}
  additions.push(item);
 }
 if(retained+additions.length>DISCOVERY_LIMITS.observations)throw new DiscoveryError(429,'DISCOVERY_CAPACITY');
 return {additions,reused};
}
