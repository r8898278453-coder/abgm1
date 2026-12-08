import type {Pool,PoolConnection} from 'mysql2/promise';
import type {DbJobQueue} from './db';
import type {JobExecutionResult} from './jobQueueService';
import type {AgencyOperation} from '../shared/agency';
import {agencyClientAccess} from './agencyPolicy';
import {agencyAudit} from './agencyRoutes';
import {appendQueueEvent} from './queueEvents';
import {completeSqlJob,failSqlJob} from './queueSql';
import {isGlobalEmergencyStopActive} from './executionStop';
import {withReadOnlySqlDeadline,type ReadOnlySql} from './readOnlySqlDeadline';
import {resolveCandidateGroups} from './crmIdentity';
import {companyNameCandidates,companyMatchState,COMPANY_REVIEW_LIMIT} from './jsonFeedCompanyReview';
import {discoveryDueRow,runDiscoverySchedule,type DiscoveryScheduleCursor} from './jsonFeedDiscoverySchedule';
import {readAuthorizedJsonFeed,type DiscoveryObservation} from './jsonFeedDiscovery';
import {JsonFeedRateLimitError} from './websiteImportFetch';
import {DISCOVERY_JOB_TYPE,DISCOVERY_LIMITS,discoveryEnabled,discoverySchedulingEnabled,discoveryScheduleKey,assertDiscoverySchedule,discoverySuccessDue,DiscoveryError,validDiscoverySourceId,parseDiscoverySource,parseDiscoveryRun,parseDiscoveryJobPayload,discoveryJobId,sourceContractHash,discoveryPayloadHash,assertDiscoveryGrant,retryNotBefore,observationFreshness,planDiscoveryPage,type SavedDiscoverySource} from './jsonFeedDiscoveryPolicy';

type Sql=ReadOnlySql|PoolConnection;
const invalid=(code:string,status=409):never=>{throw new DiscoveryError(status,code);};
const decode=(v:any)=>typeof v==='string'?JSON.parse(v):v;
function scope(company:string,source?:string){if(typeof company!=='string'||!company||company.length>64||(source!==undefined&&!validDiscoverySourceId(source)))invalid('DISCOVERY_SCOPE_INVALID',400);}
async function clock(sql:Sql){const [[row]]:any=await sql.query('SELECT UNIX_TIMESTAMP(NOW(3))*1000 now_ms');const n=Number(row?.now_ms);if(!Number.isSafeInteger(n)||n<=0)return invalid('DISCOVERY_CLOCK_INVALID',503);return n;}
async function actor(sql:Sql,company:string,id:string,operation:AgencyOperation){
 const [[u]]:any=await sql.query('SELECT id,is_platform_admin FROM users WHERE id=?',[id]);
 if(u?.id!==id)invalid('DISCOVERY_ACTOR_REVOKED',403);
 const access=await agencyClientAccess(sql,{id:u.id,is_platform_admin:Number(u.is_platform_admin)===1},company,operation);
 if(!access.authorized)invalid('DISCOVERY_ACCESS_DENIED',access.status);
}
async function lockCompany(sql:PoolConnection,company:string){
 const [[row]]:any=await sql.query('SELECT id FROM companies WHERE id=? FOR UPDATE',[company]);
 if(row?.id!==company)invalid('DISCOVERY_SCOPE_INVALID',404);
}
async function transaction<T>(pool:Pool,work:(sql:PoolConnection)=>Promise<T>){const sql=await pool.getConnection();try{await sql.beginTransaction();const value=await work(sql);await sql.commit();return value;}catch(e){await sql.rollback();throw e;}finally{sql.release();}}
function sourceDto(row:any,company:string,sourceId:string,now:number):SavedDiscoverySource{
 if(row.company_id!==company||row.source_id!==sourceId||typeof row.contract_json!=='string'||Buffer.byteLength(row.contract_json)>16384)return invalid('DISCOVERY_SOURCE_INVALID',503);
 const raw=JSON.parse(row.contract_json),revision=Number(row.revision),nextAllowedAtMs=Number(row.next_allowed_at_ms);
 if(raw?.companyId!==company||raw?.sourceId!==sourceId||typeof raw.revoked!=='boolean'||!Number.isSafeInteger(revision)||revision<1||!Number.isSafeInteger(nextAllowedAtMs)||nextAllowedAtMs<0||typeof row.actor_id!=='string'||!row.actor_id)return invalid('DISCOVERY_SOURCE_INVALID',503);
 const {contract}=parseDiscoverySource({expectedRevision:revision-1,url:raw.url,authorizationRef:raw.authorizationRef,authorizedUntilMs:raw.authorizedUntilMs,revoked:true,freshnessMs:raw.freshnessMs,eventTypes:raw.eventTypes,...(Object.hasOwn(raw,'scheduleIntervalMs')?{scheduleIntervalMs:raw.scheduleIntervalMs}:{})},company,sourceId,now);
 contract.revoked=raw.revoked;
 if(sourceContractHash(contract)!==row.contract_hash)return invalid('DISCOVERY_SOURCE_INTEGRITY',503);
 return{contract,revision,actorId:row.actor_id,nextAllowedAtMs};
}
const sourceColumns='company_id,source_id,revision,actor_id,contract_hash,next_allowed_at_ms,CASE WHEN OCTET_LENGTH(contract_json)<=16384 THEN contract_json ELSE NULL END contract_json';
async function readSource(sql:Sql,company:string,sourceId:string,now:number,lock=false){
 const [[row]]:any=await sql.query(`SELECT ${sourceColumns} FROM lead_discovery_sources WHERE company_id=? AND source_id=?${lock?' FOR UPDATE':''}`,[company,sourceId]);
 return row?sourceDto(row,company,sourceId,now):null;
}
function metadata(source:SavedDiscoverySource){const {companyId,sourceId,url,authorizedUntilMs,revoked,freshnessMs,eventTypes,scheduleIntervalMs}=source.contract;return{companyId,sourceId,url,authorizedUntilMs,revoked,freshnessMs,eventTypes,scheduleIntervalMs:scheduleIntervalMs??null,revision:source.revision,nextAllowedAtMs:source.nextAllowedAtMs};}
export async function saveDiscoverySource(pool:Pool,company:string,sourceId:string,userId:string,body:unknown){
 scope(company,sourceId);return transaction(pool,async sql=>{
  await lockCompany(sql,company);await actor(sql,company,userId,'manage');const now=await clock(sql);
  const {expectedRevision,contract}=parseDiscoverySource(body,company,sourceId,now),current=await readSource(sql,company,sourceId,now,true);
  if((current?.revision??0)!==expectedRevision)invalid('DISCOVERY_SOURCE_CHANGED');
  if(!current){const [[count]]:any=await sql.query('SELECT COUNT(*) n FROM lead_discovery_sources WHERE company_id=?',[company]);if(Number(count.n)>=DISCOVERY_LIMITS.sources)invalid('DISCOVERY_SOURCE_CAPACITY',429);}
  const revision=expectedRevision+1,hash=sourceContractHash(contract),encoded=JSON.stringify(contract);
  if(current){const [changed]:any=await sql.query('UPDATE lead_discovery_sources SET revision=?,actor_id=?,contract_json=?,contract_hash=? WHERE company_id=? AND source_id=? AND revision=?',[revision,userId,encoded,hash,company,sourceId,expectedRevision]);if(changed.affectedRows!==1)invalid('DISCOVERY_SOURCE_CHANGED');}
  else await sql.query('INSERT INTO lead_discovery_sources(company_id,source_id,revision,actor_id,contract_json,contract_hash,next_allowed_at_ms) VALUES (?,?,?,?,?,?,0)',[company,sourceId,revision,userId,encoded,hash]);
  await agencyAudit(sql,company,userId,contract.revoked?'DISCOVERY_SOURCE_REVOKED':'DISCOVERY_SOURCE_SAVED',{sourceId,revision});
  return metadata({contract,revision,actorId:userId,nextAllowedAtMs:current?.nextAllowedAtMs??0});
 });
}
export async function readDiscoverySources(pool:Pool,company:string,userId:string){
 scope(company);return withReadOnlySqlDeadline(pool,async sql=>{await actor(sql,company,userId,'read');const now=await clock(sql);const [rows]:any=await sql.query(`SELECT ${sourceColumns} FROM lead_discovery_sources WHERE company_id=? ORDER BY source_id LIMIT 11`,[company]);if(rows.length>DISCOVERY_LIMITS.sources)invalid('DISCOVERY_SOURCE_CAPACITY',503);return rows.map((row:any)=>metadata(sourceDto(row,company,row.source_id,now)));});
}
export async function admitDiscoveryRun(pool:Pool,company:string,sourceId:string,userId:string,body:unknown,scheduleDueAtMs?:number){
 scope(company,sourceId);const request=parseDiscoveryRun(body),id=discoveryJobId(company,sourceId,request.requestKey);
 return transaction(pool,async sql=>{
  await lockCompany(sql,company);await actor(sql,company,userId,'execute');const now=await clock(sql);
  const payload={sourceId,sourceRevision:request.expectedRevision,actorId:userId,requestKey:request.requestKey,...(scheduleDueAtMs!==undefined?{scheduleDueAtMs}:{})};
  const [[known]]:any=await sql.query('SELECT company_id,job_type,payload,status FROM job_queue WHERE id=?',[id]);
  if(known){const old=parseDiscoveryJobPayload(decode(known.payload));if(known.company_id!==company||known.job_type!==DISCOVERY_JOB_TYPE||JSON.stringify(old)!==JSON.stringify(payload))invalid('DISCOVERY_REQUEST_CONFLICT');return{id,status:known.status,reused:true};}
  if(!discoveryEnabled())invalid('DISCOVERY_DISABLED');
  if(isGlobalEmergencyStopActive())invalid('DISCOVERY_GLOBAL_STOP');
  const current=await readSource(sql,company,sourceId,now,true);if(!current)return invalid('DISCOVERY_SOURCE_NOT_FOUND',404);
  assertDiscoveryGrant(current,company,sourceId,request.expectedRevision,now);await actor(sql,company,current.actorId,'manage');
  if(scheduleDueAtMs!==undefined){assertDiscoverySchedule(current,userId,scheduleDueAtMs,now);if(request.requestKey!==discoveryScheduleKey(company,sourceId,current.revision,scheduleDueAtMs))invalid('DISCOVERY_SCHEDULE_KEY_INVALID');}
  if(current.nextAllowedAtMs>now)invalid('DISCOVERY_COOLDOWN',429);
  const [[active]]:any=await sql.query("SELECT id FROM job_queue WHERE company_id=? AND job_type=? AND status IN ('QUEUED','RUNNING','RETRY_WAIT') LIMIT 1",[company,DISCOVERY_JOB_TYPE]);if(active)invalid('DISCOVERY_ALREADY_ACTIVE');
  const [[count]]:any=await sql.query('SELECT COUNT(*) n FROM lead_discovery_observations WHERE company_id=?',[company]);if(Number(count.n)>=DISCOVERY_LIMITS.observations)invalid('DISCOVERY_CAPACITY',429);
  await sql.query('UPDATE lead_discovery_sources SET next_allowed_at_ms=? WHERE company_id=? AND source_id=?',[now+DISCOVERY_LIMITS.unknownRetryMs,company,sourceId]);
  // One attempt per poll. A future opt-in scheduled poll is a distinct read after cooldown, not a retry of this intent.
  await sql.query("INSERT INTO job_queue(id,company_id,job_type,payload,status,attempts,max_attempts,idempotency_key,scheduled_for) VALUES (?,?,?,?,'QUEUED',0,1,?,NOW())",[id,company,DISCOVERY_JOB_TYPE,JSON.stringify(payload),id]);
  await appendQueueEvent(sql,id,'JOB_QUEUED',{userId});
  return{id,status:'QUEUED',reused:false};
 });
}
async function authorizedSource(sql:Sql,company:string,payload:ReturnType<typeof parseDiscoveryJobPayload>,now:number,lock=false){
 if(!discoveryEnabled())return invalid('DISCOVERY_DISABLED');
 if(isGlobalEmergencyStopActive())return invalid('DISCOVERY_GLOBAL_STOP');
 const current=await readSource(sql,company,payload.sourceId,now,lock);if(!current)return invalid('DISCOVERY_SOURCE_NOT_FOUND',404);
 assertDiscoveryGrant(current,company,payload.sourceId,payload.sourceRevision,now);
 if(payload.scheduleDueAtMs!==undefined&&(!discoverySchedulingEnabled()||current.contract.scheduleIntervalMs==null||current.actorId!==payload.actorId||payload.requestKey!==discoveryScheduleKey(company,payload.sourceId,payload.sourceRevision,payload.scheduleDueAtMs)))return invalid('DISCOVERY_SCHEDULE_DISABLED_OR_CHANGED');
 await actor(sql,company,current.actorId,'manage');await actor(sql,company,payload.actorId,'execute');return current;
}
export async function executeDiscoveryJob(pool:Pool,job:DbJobQueue,read:typeof readAuthorizedJsonFeed=readAuthorizedJsonFeed):Promise<JobExecutionResult>{
 const base={jobId:job.id,jobType:job.job_type};
 if(job.job_type!==DISCOVERY_JOB_TYPE||job.status!=='RUNNING'||!job.locked_by||!Number.isSafeInteger(job.attempts)||job.attempts<1)return{...base,status:'FAILED',error:'JOB_LEASE_LOST'};
 const lease={workerId:job.locked_by,attempt:job.attempts};let payload:ReturnType<typeof parseDiscoveryJobPayload>|undefined;
 try{
  payload=parseDiscoveryJobPayload(job.payload);const p=payload;
  scope(job.company_id,p.sourceId);if(job.id!==discoveryJobId(job.company_id,p.sourceId,p.requestKey))invalid('DISCOVERY_JOB_INVALID');
  const initial=await withReadOnlySqlDeadline(pool,async sql=>{
   const [[owned]]:any=await sql.query("SELECT id FROM job_queue WHERE id=? AND company_id=? AND job_type=? AND status='RUNNING' AND locked_by=? AND attempts=? AND locked_at>=DATE_SUB(NOW(),INTERVAL 5 MINUTE)",[job.id,job.company_id,DISCOVERY_JOB_TYPE,lease.workerId,lease.attempt]);if(owned?.id!==job.id)return invalid('JOB_LEASE_LOST');
   return authorizedSource(sql,job.company_id,p,await clock(sql));
  });
  const observations=await read(initial.contract,job.company_id);
  const outcome={received:observations.length,stored:0,reused:0,outreachEligible:0};
  const settled=await completeSqlJob(pool,job.id,undefined,lease,async sql=>{
   await lockCompany(sql,job.company_id);const now=await clock(sql),current=await authorizedSource(sql,job.company_id,p,now,true);
   if(sourceContractHash(initial.contract)!==sourceContractHash(current.contract))invalid('DISCOVERY_SOURCE_CHANGED');
   const keys=observations.map(o=>o.observationKey);let known=new Set<string>();
   if(keys.length){const [rows]:any=await sql.query(`SELECT observation_key FROM lead_discovery_observations WHERE company_id=? AND source_id=? AND observation_key IN (${keys.map(()=>'?').join(',')})`,[job.company_id,p.sourceId,...keys]);known=new Set(rows.map((r:any)=>r.observation_key));}
   const [[count]]:any=await sql.query('SELECT COUNT(*) n FROM lead_discovery_observations WHERE company_id=?',[job.company_id]);
   const planned=planDiscoveryPage(observations,current,known,Number(count.n),now);
   for(const item of planned.additions){const encoded=JSON.stringify({observation:item,grant:{revision:p.sourceRevision,actorId:current.actorId,authorizedUntilMs:current.contract.authorizedUntilMs,freshnessMs:current.contract.freshnessMs,contractHash:sourceContractHash(current.contract)}});if(Buffer.byteLength(encoded)>8192)invalid('DISCOVERY_PAGE_INVALID');await sql.query('INSERT INTO lead_discovery_observations(company_id,source_id,observation_key,item_key,revision_hash,source_revision,observed_at_ms,payload_hash,payload_json) VALUES (?,?,?,?,?,?,?,?,?)',[job.company_id,p.sourceId,item.observationKey,item.itemKey,item.revisionHash,p.sourceRevision,item.observedAtMs,discoveryPayloadHash(encoded),encoded]);}
   outcome.stored=planned.additions.length;outcome.reused=planned.reused;
   await sql.query('UPDATE lead_discovery_sources SET next_allowed_at_ms=? WHERE company_id=? AND source_id=?',[discoverySuccessDue(current,now),job.company_id,p.sourceId]);
   await sql.query('UPDATE job_queue SET result=? WHERE id=?',[JSON.stringify(outcome),job.id]);
   await agencyAudit(sql,job.company_id,p.actorId,'DISCOVERY_PAGE_STORED',{sourceId:p.sourceId,sourceRevision:p.sourceRevision,jobId:job.id,...outcome});
  });
  if(!settled)return{...base,status:'FAILED',error:'JOB_LEASE_LOST'};
  return{...base,status:'SUCCEEDED',result:outcome};
 }catch(error){
  const safe=error instanceof DiscoveryError?error.code:error instanceof JsonFeedRateLimitError?'JSON_FEED_RATE_LIMITED':error instanceof Error&&/^(JSON_FEED|WEBSITE)_[A-Z0-9_]{1,72}$/.test(error.message)?error.message:'DISCOVERY_UNCONFIRMED';
  if(safe!=='JOB_LEASE_LOST')try{await failSqlJob(pool,job.id,safe,false,lease,error instanceof JsonFeedRateLimitError&&payload?async sql=>{
   await lockCompany(sql,job.company_id);const now=await clock(sql);
   await sql.query('UPDATE lead_discovery_sources SET next_allowed_at_ms=GREATEST(next_allowed_at_ms,?) WHERE company_id=? AND source_id=?',[retryNotBefore(now,error.retryAfterMs),job.company_id,payload!.sourceId]);
  }:undefined);}catch{/* Never assume a failed or successful commit; retained queue state is authoritative. */}
  return{...base,status:'FAILED',error:safe};
 }
}
/** Private bounded history. A revised/revoked grant never makes old observations eligible. */
export async function readDiscoveryHistory(pool:Pool,company:string,sourceId:string,userId:string,before?:string){
 scope(company,sourceId);if(before!==undefined&&!/^[a-f0-9]{64}$/.test(before))invalid('DISCOVERY_CURSOR_INVALID',400);
 return withReadOnlySqlDeadline(pool,async sql=>{
  await actor(sql,company,userId,'read');const now=await clock(sql),source=await readSource(sql,company,sourceId,now);if(!source)return invalid('DISCOVERY_SOURCE_NOT_FOUND',404);
  let anchor:any;if(before){const [[row]]:any=await sql.query('SELECT observed_at_ms,observation_key FROM lead_discovery_observations WHERE company_id=? AND source_id=? AND observation_key=?',[company,sourceId,before]);if(!row)invalid('DISCOVERY_CURSOR_INVALID');anchor=row;}
  const [rows]:any=await sql.query(`SELECT observation_key,source_revision,observed_at_ms,payload_hash,CASE WHEN OCTET_LENGTH(payload_json)<=8192 THEN payload_json ELSE NULL END payload_json FROM lead_discovery_observations WHERE company_id=? AND source_id=? ${anchor?'AND (observed_at_ms<? OR (observed_at_ms=? AND observation_key<?))':''} ORDER BY observed_at_ms DESC,observation_key DESC LIMIT 26`,[company,sourceId,...(anchor?[anchor.observed_at_ms,anchor.observed_at_ms,anchor.observation_key]:[])]);
  const records=rows.slice(0,25).map((row:any)=>{if(typeof row.payload_json!=='string'||discoveryPayloadHash(row.payload_json)!==row.payload_hash)return invalid('DISCOVERY_OBSERVATION_INTEGRITY',503);const envelope=decode(row.payload_json),item=envelope?.observation as DiscoveryObservation;if(envelope?.grant?.revision!==Number(row.source_revision))return invalid('DISCOVERY_OBSERVATION_INVALID',503);if(!item||item.companyId!==company||item.sourceId!==sourceId||item.observationKey!==row.observation_key||item.observedAtMs!==Number(row.observed_at_ms)||item.outreachEligible!==false||item.marketingConsent!==false||item.mailboxVerified!==false)return invalid('DISCOVERY_OBSERVATION_INVALID',503);return{observationKey:item.observationKey,itemKey:item.itemKey,revisionHash:item.revisionHash,companyName:item.companyName,eventType:item.eventType,signal:item.signal,confidenceBasis:item.confidenceBasis,eventAtMs:item.eventAtMs,observedAtMs:item.observedAtMs,expiresAtMs:item.expiresAtMs,freshness:observationFreshness(item,source,Number(row.source_revision),now),mailboxVerified:false,marketingConsent:false,outreachEligible:false};});
  return{records,nextBefore:rows.length>25?records.at(-1)!.observationKey:null};
 });
}

// This cursor is a fairness hint only. All due times and deduplication are durable in SQL.
let scheduleCursor:DiscoveryScheduleCursor|undefined;
let scheduleBusy=false;
export async function admitScheduledDiscoveryRuns(pool:Pool,canStart:()=>boolean){
 if(!discoverySchedulingEnabled()||!canStart()||isGlobalEmergencyStopActive()||scheduleBusy)return{admitted:0,reused:0,blocked:0,failed:0,examined:0,enabled:discoverySchedulingEnabled()};
 scheduleBusy=true;
 try{
  const result=await runDiscoverySchedule({canStart:()=>canStart()&&!isGlobalEmergencyStopActive(),list:cursor=>withReadOnlySqlDeadline(pool,async sql=>{
   const [rows]:any=await sql.query(`SELECT s.company_id,s.source_id,s.actor_id,s.revision,s.next_allowed_at_ms
    FROM lead_discovery_sources s JOIN client_operations o ON o.company_id=s.company_id AND o.status='ACTIVE'
    WHERE s.next_allowed_at_ms<=UNIX_TIMESTAMP(NOW(3))*1000
      AND CASE WHEN JSON_VALID(s.contract_json) THEN JSON_UNQUOTE(JSON_EXTRACT(s.contract_json,'$.revoked')) END='false'
      AND CAST(CASE WHEN JSON_VALID(s.contract_json) THEN JSON_UNQUOTE(JSON_EXTRACT(s.contract_json,'$.authorizedUntilMs')) END AS UNSIGNED)>UNIX_TIMESTAMP(NOW(3))*1000
      AND CAST(CASE WHEN JSON_VALID(s.contract_json) THEN JSON_UNQUOTE(JSON_EXTRACT(s.contract_json,'$.scheduleIntervalMs')) END AS UNSIGNED) BETWEEN ? AND ?
      AND NOT EXISTS(SELECT 1 FROM job_queue j WHERE j.company_id=s.company_id AND j.job_type=? AND j.status IN ('QUEUED','RUNNING','RETRY_WAIT'))
      ${cursor?'AND (s.next_allowed_at_ms>? OR (s.next_allowed_at_ms=? AND (s.company_id>? OR (s.company_id=? AND s.source_id>?))))':''}
    ORDER BY s.next_allowed_at_ms,s.company_id,s.source_id LIMIT ${DISCOVERY_LIMITS.scheduleScan}`,[DISCOVERY_LIMITS.minIntervalMs,DISCOVERY_LIMITS.maxScheduleIntervalMs,DISCOVERY_JOB_TYPE,...(cursor?[cursor.dueAtMs,cursor.dueAtMs,cursor.companyId,cursor.companyId,cursor.sourceId]:[])]);
   return rows.map(discoveryDueRow);
  }),admit:(row,request)=>admitDiscoveryRun(pool,row.companyId,row.sourceId,row.actorId,request,row.dueAtMs)},scheduleCursor);
  scheduleCursor=result.nextCursor;return result.summary;
 }finally{scheduleBusy=false;}
}

/** Company-only review, no contact import, identity mutation, permission grant or outbound action. */
export async function readDiscoveryCompanyReview(pool:Pool,company:string,sourceId:string,observationKey:string,userId:string){
 scope(company,sourceId);if(!/^[a-f0-9]{64}$/.test(observationKey))invalid('DISCOVERY_OBSERVATION_KEY_INVALID',400);
 return withReadOnlySqlDeadline(pool,async sql=>{
  await actor(sql,company,userId,'write');const {sourceGrantHash,sourceRevision,...review}=await readDiscoveryCompanyReviewSql(sql,company,sourceId,observationKey);return review;
 });
}
/** Same scoped projection for a caller holding the workspace mutation lock. */
export async function readDiscoveryCompanyReviewSql(sql:Sql,company:string,sourceId:string,observationKey:string,independentReference?:string){
 scope(company,sourceId);if(!/^[a-f0-9]{64}$/.test(observationKey))invalid('DISCOVERY_OBSERVATION_KEY_INVALID',400);
  const now=await clock(sql),source=await readSource(sql,company,sourceId,now);if(!source)return invalid('DISCOVERY_SOURCE_NOT_FOUND',404);
  if(independentReference&&[source.contract.url,source.contract.authorizationRef].some(v=>v.trim().toLowerCase()===independentReference.trim().toLowerCase()))invalid('DISCOVERY_INDEPENDENT_REFERENCE_REQUIRED',400);
  const [[row]]:any=await sql.query('SELECT observation_key,source_revision,observed_at_ms,payload_hash,CASE WHEN OCTET_LENGTH(payload_json)<=8192 THEN payload_json ELSE NULL END payload_json FROM lead_discovery_observations WHERE company_id=? AND source_id=? AND observation_key=?',[company,sourceId,observationKey]);
  if(!row)return invalid('DISCOVERY_OBSERVATION_NOT_FOUND',404);
  if(typeof row.payload_json!=='string'||discoveryPayloadHash(row.payload_json)!==row.payload_hash)return invalid('DISCOVERY_OBSERVATION_INTEGRITY',503);
  const envelope=decode(row.payload_json),item=envelope?.observation as DiscoveryObservation;
  if(!item||item.companyId!==company||item.sourceId!==sourceId||item.observationKey!==observationKey||item.observedAtMs!==Number(row.observed_at_ms)||envelope?.grant?.revision!==Number(row.source_revision)||typeof item.companyName!=='string'||!item.companyName.trim()||item.companyName.length>256||item.mailboxVerified!==false||item.marketingConsent!==false||item.outreachEligible!==false)return invalid('DISCOVERY_OBSERVATION_INVALID',503);
  const freshness=observationFreshness(item,source,Number(row.source_revision),now);
  if(freshness==='FRESH')await actor(sql,company,source.actorId,'manage');
  const base={observationKey,companyName:item.companyName,freshness,sourceRevision:source.revision,sourceGrantHash:sourceContractHash(source.contract),companyVerified:false,mailboxVerified:false,marketingConsent:false,outreachEligible:false};
  if(freshness!=='FRESH')return{...base,state:'EVIDENCE_REVIEW_REQUIRED',groups:[]};
  // Conflicting/updated observations remain visible; do not decide which revision reflects current company identity.
  const [revisions]:any=await sql.query('SELECT observation_key FROM lead_discovery_observations WHERE company_id=? AND source_id=? AND item_key=? LIMIT 2',[company,sourceId,item.itemKey]);
  if(revisions.length!==1||revisions[0].observation_key!==observationKey)return{...base,state:'EVIDENCE_REVIEW_REQUIRED',groups:[]};
  const [rows]:any=await sql.query(`SELECT l.id,l.company_id,l.company FROM leads l WHERE l.company_id=? AND LOWER(TRIM(l.company))=LOWER(?) ORDER BY l.id LIMIT ${COMPANY_REVIEW_LIMIT+1}`,[company,item.companyName.trim()]);
  const match=companyNameCandidates(company,item.companyName,rows);
  // Reuse the canonical CRM grouping; only IDs, never contact details, leave this read model.
  const groups=match.limited?[]:await resolveCandidateGroups(sql,company,match.candidates);
  return{...base,...companyMatchState(match.candidates,groups,match.limited)};
}
