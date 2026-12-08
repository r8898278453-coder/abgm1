import {createHash} from 'node:crypto';
import {fetchJsonFeedPage} from './websiteImportFetch';
import {websiteImportUrl} from './websiteImportPolicy';

// This adapter is deliberately not an HTTP route, a CRM importer, or a sender.
// The owning worker must load this contract from authorized server-side state.
export type JsonFeedSourceContract={
 companyId:string;sourceId:string;url:string;authorizationRef:string;
 authorizedUntilMs:number;revoked:boolean;freshnessMs:number;
 // Omitted on older grants; null/absent means manual-only.
 scheduleIntervalMs?:number|null;
 // Explicit operator-reviewed mapping, never inferred from a headline or directory listing.
 eventTypes:Readonly<Record<string,'COMPANY_CONTEXT'|'DECLARED_INTEREST'>>;
};
export type DiscoveryObservation={
 companyId:string;sourceId:string;authorizationRef:string;externalId:string;
 itemKey:string;revisionHash:string;observationKey:string;companyName:string;
 eventType:string;signal:'COMPANY_CONTEXT'|'DECLARED_INTEREST';confidenceBasis:'AUTHORIZED_SOURCE_DECLARATION';
 eventAtMs:number|null;observedAtMs:number;expiresAtMs:number;
 freshness:'FRESH'|'STALE'|'UNKNOWN';
 mailboxVerified:false;marketingConsent:false;outreachEligible:false;
};
const MAX_ITEMS=100,MAX_BYTES=256*1024,DAY=86_400_000;
const sha=(parts:unknown[])=>createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const fail=(code:string):never=>{throw new Error(code);};
const record=(v:unknown):Record<string,unknown>=>{
 if(!v||typeof v!=='object'||Array.isArray(v))return fail('JSON_FEED_INVALID_OBJECT');
 return v as Record<string,unknown>;
};
function bounded(v:unknown,max:number):string{
 if(typeof v!=='string'||!v.trim()||v.length>max||/[\u0000-\u001f\u007f]/.test(v))return fail('JSON_FEED_INVALID_FIELD');
 return v;
}
function checkSource(source:JsonFeedSourceContract,companyId:string,now:number){
 bounded(source.companyId,128);bounded(source.sourceId,128);bounded(source.authorizationRef,256);
 if(!Number.isSafeInteger(now)||now<=0||source.companyId!==companyId||source.revoked!==false||!Number.isSafeInteger(source.authorizedUntilMs)||source.authorizedUntilMs<=now)return fail('JSON_FEED_SOURCE_NOT_AUTHORIZED');
 if(!Number.isSafeInteger(source.freshnessMs)||source.freshnessMs<1||source.freshnessMs>90*DAY)return fail('JSON_FEED_FRESHNESS_POLICY_INVALID');
 return websiteImportUrl(source.url);
}
// Source event time is optional. JSON Feed publication/update dates are not event occurrence.
function eventTime(value:unknown,now:number):number|null{
 if(value===undefined||value===null)return null;
 const s=bounded(value,40);
 const match=/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/.exec(s);
 if(!match)return fail('JSON_FEED_EVENT_TIME_INVALID');
 const [,y,m,d,h,min,sec]=match;
 const dayCheck=new Date(`${y}-${m}-${d}T00:00:00Z`);
 if(!Number.isFinite(dayCheck.getTime())||dayCheck.toISOString().slice(0,10)!==`${y}-${m}-${d}`||Number(h)>23||Number(min)>59||Number(sec)>59)return fail('JSON_FEED_EVENT_TIME_INVALID');
 const ms=Date.parse(s);
 if(!Number.isSafeInteger(ms)||ms<0||ms>now)return fail('JSON_FEED_EVENT_TIME_INVALID');
 return ms;
}
export function normalizeJsonFeedPage(bytes:Buffer,source:JsonFeedSourceContract,companyId:string,now:number){
 checkSource(source,companyId,now);
 if(bytes.length>MAX_BYTES)return fail('JSON_FEED_BYTE_LIMIT');
 let decoded:unknown;
 try{decoded=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{return fail('JSON_FEED_INVALID_JSON');}
 const feed=record(decoded);
 if(feed.version!=='https://jsonfeed.org/version/1.1'||!Array.isArray(feed.items)||feed.items.length>MAX_ITEMS)return fail('JSON_FEED_VERSION_OR_ITEM_LIMIT');
 // Do not silently drop a second page or fetch it without persisted cursor authorization.
 if(feed.next_url!==undefined&&feed.next_url!==null)return fail('JSON_FEED_PAGINATION_REQUIRES_CURSOR_OWNER');
 const observations:DiscoveryObservation[]=[];
 const seen=new Map<string,string>();
 for(const raw of feed.items){
  const item=record(raw),externalId=bounded(item.id,256);
  const extension=record(item._abgm1);
  const companyName=bounded(extension.company_name,256).trim();
  const type=bounded(extension.event_type,64);
  const signal=Object.hasOwn(source.eventTypes,type)?source.eventTypes[type]:undefined;
  if(signal!=='COMPANY_CONTEXT'&&signal!=='DECLARED_INTEREST')return fail('JSON_FEED_EVENT_TYPE_NOT_AUTHORIZED');
  const eventAtMs=eventTime(extension.event_at,now);
  // Hash only the admitted evidence, not unrelated feed content or contact details.
  const itemKey=sha([source.companyId,source.sourceId,externalId]);
  const revisionHash=sha([companyName,type,signal,eventAtMs]);
  const previous=seen.get(itemKey);
  if(previous!==undefined){if(previous!==revisionHash)return fail('JSON_FEED_CONFLICTING_ITEM_REVISION');continue;}
  seen.set(itemKey,revisionHash);
  const expiresAtMs=Math.min(source.authorizedUntilMs,(eventAtMs??now)+source.freshnessMs);
  observations.push({companyId,sourceId:source.sourceId,authorizationRef:source.authorizationRef,externalId,itemKey,revisionHash,observationKey:sha([itemKey,revisionHash]),companyName,eventType:type,signal,confidenceBasis:'AUTHORIZED_SOURCE_DECLARATION',eventAtMs,observedAtMs:now,expiresAtMs,freshness:eventAtMs===null?'UNKNOWN':now>=expiresAtMs?'STALE':'FRESH',mailboxVerified:false,marketingConsent:false,outreachEligible:false});
 }
 return observations;
}
/** One bounded fetch; the queue must still re-read authorization and persist atomically. */
export async function readAuthorizedJsonFeed(source:JsonFeedSourceContract,companyId:string,dependencies:Parameters<typeof fetchJsonFeedPage>[1]={},clock:()=>number=Date.now){
 const initial=checkSource(source,companyId,clock());
 const page=await fetchJsonFeedPage(initial.href,dependencies);
 websiteImportUrl(page.url,initial.origin);
 return normalizeJsonFeedPage(page.bytes,source,companyId,clock());
}
