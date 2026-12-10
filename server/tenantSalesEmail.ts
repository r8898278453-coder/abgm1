import {fixedProviderRequest} from './core/safeProviderRequest';
import {withSqlTransactionConnection} from './core/transactions';
import {scopedExecutionBlock} from './scopedExecutionStop';
import {tenantEmailRepliesEnabled} from './salesEmailReplies';
import {hasSalesEmailSuppression} from './salesEmailReceipts';
import type {Pool} from 'mysql2/promise';
import {salesEmailCommand,salesEmailReadiness} from '../shared/tenantSalesEmail';
import {contactAddress,salesContactEligibility} from '../shared/salesWorkspace';
import {platformDateKey,platformDayBounds} from '../shared/dailyWorkReport';
import {agencyClientAccess} from './agencyPolicy';
import {contactHash,leadCandidates,readSalesPolicy,SalesError,salesHash,withSalesLock,recordSalesBlock} from './salesWorkspace';
import {readVerifiedTenantEmailSender} from './tenantEmailDomain';
import {withReadOnlySqlDeadline,type ReadOnlySql} from './readOnlySqlDeadline';
import {isGlobalEmergencyStopActive} from './executionStop';
import {dispatchMessageIntent,DispatchIntentError,type DispatchResult} from './messageDispatchIntents';
import {canonicalJson} from '../shared/canonicalJson';
import {localProviderJson} from './localProviderJson';
import {reserveResendFreeQuota,resendFreeQuotaConfirmed} from './resendFreeQuota';
import {salesWorkflowContext} from './salesWorkflows';
import {validSequenceBinding} from './salesProspectSequencePolicy';
import {parseProspectEmailApprovalReview,prospectEmailDraftReviewHash,prospectEmailApprovalReviewEnabled,type ApprovalReviewScope} from './prospectEmailApprovalPolicy';
import {approvalRecordPayload,approvalRecordReplay,approvalReceipt,decodeApprovalRecord,parseApprovalRecordCommand,prospectEmailApprovalRecordEnabled,APPROVAL_RECORD_CAP} from './prospectEmailApprovalRecord';
import {agencyAudit} from './agencyRoutes';
import {exitSalesWorkflows} from './salesWorkflowLifecycle';
import {approvalLifecycle,approvalControlReceipt,parseApprovalRevocation,APPROVAL_REVOKED} from './prospectEmailApprovalControl';
import {prospectDispatchIdentity,approvalDispatchEvidence,approvalDispatchReason} from './prospectEmailDispatchEvidence';
import type {DbJobQueue} from './db';
import type {JobExecutionResult} from './jobQueueService';
import {appendQueueEvent} from './queueEvents';
import {failSqlJob} from './queueSql';
import {PROSPECT_EMAIL_SEND_JOB,prospectSingleSendEnabled,singleSendIdentity,singleSendJobMatches,preparationWasRecorded,singleSendReceipt,runSingleSendBoundary,singleSendBoundaryRecord,singleSendBoundaryUnused,singleSendBoundaryRetained} from './prospectEmailSingleSend';
import {PROSPECT_EMAIL_PREPARATION_JOB,prospectEmailPreparationEnabled,parsePreparationPayload,preparationIdentity,preparationJobMatches,preparationReceipt} from './prospectEmailQueuePolicy';

type Actor={id:string;is_platform_admin?:boolean};
const enabled=()=>process.env.ENABLE_TENANT_SALES_EMAIL==='true';

async function freshProspectApprovalActor(sql:ReadOnlySql,user:Actor,company:string){
  const [[actor]]=await sql.query('SELECT id,is_platform_admin FROM users WHERE id=?',[user.id]);
  if(actor?.id!==user.id)throw new SalesError(403,'PROSPECT_EMAIL_REVIEW_ACCESS_DENIED');
  const currentActor={id:actor.id,is_platform_admin:Number(actor.is_platform_admin)===1};
  for(const op of ['read','approve','execute'] as const)if(!(await agencyClientAccess(sql,currentActor,company,op)).authorized)throw new SalesError(403,'PROSPECT_EMAIL_REVIEW_ACCESS_DENIED');
 return currentActor;
}
async function reviewProspectEmailDraftSql(sql:ReadOnlySql,user:Actor,company:string,taskId:string,command:ReturnType<typeof parseProspectEmailApprovalReview>,claimedKey=''){
 if(!prospectEmailApprovalReviewEnabled())throw new SalesError(409,'PROSPECT_EMAIL_APPROVAL_REVIEW_DISABLED');
 const currentActor=await freshProspectApprovalActor(sql,user,company);
  const [[t]]=await sql.query('SELECT *,CAST(revision AS CHAR) version FROM sales_workflow_tasks WHERE company_id=? AND id=?',[company,taskId]);
  if(!t||t.id!==taskId||t.company_id!==company)throw new SalesError(404,'WORKFLOW_TASK_NOT_FOUND');
  const [[e]]=await sql.query('SELECT *,CAST(revision AS CHAR) version FROM sales_workflow_enrollments WHERE company_id=? AND id=?',[company,t.enrollment_id]);
  if(!e||e.company_id!==company||e.id!==t.enrollment_id||t.state!=='PENDING'||e.state!=='WAITING_REVIEW'||t.version!==command.taskVersion||e.version!==command.enrollmentVersion||t.snapshot_hash!==e.snapshot_hash||Number(t.step_index)!==Number(e.step_index))throw new SalesError(409,'WORKFLOW_TASK_CHANGED');
  const snap=typeof e.snapshot_json==='string'?JSON.parse(e.snapshot_json):e.snapshot_json;
  const details=typeof t.details_json==='string'?JSON.parse(t.details_json):t.details_json;
  if(!snap||!validSequenceBinding(snap.prospectEmail)||details?.kind!=='REVIEW_MESSAGE'||details.channel!=='EMAIL'||details.reviewOnly!==true||snap.definition?.steps?.[Number(e.step_index)]?.kind!=='REVIEW_MESSAGE')throw new SalesError(409,'PROSPECT_EMAIL_REVIEW_CONTEXT_INVALID');
  const reason=await salesWorkflowContext(sql,company,e);if(reason)throw new SalesError(409,reason);
  const ready=await context(sql,currentActor,company,e.lead_id,Boolean(claimedKey),claimedKey);
  if(ready.blocked||!ready.verified)throw new SalesError(409,ready.blocked||'SALES_EMAIL_UNAVAILABLE');
  if(ready.recipient!==command.draft.recipient||ready.verified.proof.checkedAtMs!==command.draft.senderCheckedAtMs||contactHash('EMAIL',command.draft.recipient)!==e.contact_hash)throw new SalesError(409,'SALES_EMAIL_REVIEW_CHANGED');
 const scope:ApprovalReviewScope={companyId:company,actorId:user.id,leadId:e.lead_id,taskId,enrollmentId:e.id,snapshotHash:e.snapshot_hash,senderFingerprint:ready.verified.sender.fingerprint,taskVersion:t.version,enrollmentVersion:e.version,stepIndex:Number(e.step_index)};
 return {scope,reviewFingerprint:prospectEmailDraftReviewHash(scope,command.draft),sender:ready.verified.sender};
}
/** Read-only prospective email draft review. Never creates an approval, queue job, permit or dispatch. */
export async function readProspectEmailDraftReview(pool:Pool,user:Actor,company:string,taskId:string,body:unknown){
 if(!prospectEmailApprovalReviewEnabled())throw new SalesError(409,'PROSPECT_EMAIL_APPROVAL_REVIEW_DISABLED');
 if(!/^[A-Za-z0-9_-]{1,64}$/.test(company)||!/^swt_[a-f0-9]{32}$/.test(taskId))throw new SalesError(400,'PROSPECT_EMAIL_REVIEW_SCOPE_INVALID');
 let command:ReturnType<typeof parseProspectEmailApprovalReview>;try{command=parseProspectEmailApprovalReview(body);}catch{throw new SalesError(400,'PROSPECT_EMAIL_REVIEW_INPUT_INVALID');}
 if(!salesEmailCommand.safeParse(command.draft).success)throw new SalesError(400,'PROSPECT_EMAIL_REVIEW_INPUT_INVALID');
 return withReadOnlySqlDeadline(pool,async sql=>{
  const {scope,reviewFingerprint}=await reviewProspectEmailDraftSql(sql,user,company,taskId,command);
  return{taskId,enrollmentId:scope.enrollmentId,taskVersion:scope.taskVersion,enrollmentVersion:scope.enrollmentVersion,reviewFingerprint,reviewOnly:true,approvalRecorded:false,sendAuthorized:false,quotaReserved:false};
 });
}
/** Immutable human approval receipt only. The task remains in review. No worker consumes this record yet. */
export async function recordProspectEmailDraftApproval(pool:Pool,user:Actor,company:string,taskId:string,body:unknown){
 const enabled=()=>prospectEmailApprovalReviewEnabled()&&prospectEmailApprovalRecordEnabled();
 if(!enabled())throw new SalesError(409,'PROSPECT_EMAIL_APPROVAL_RECORD_DISABLED');
 if(!/^[A-Za-z0-9_-]{1,64}$/.test(company)||!/^swt_[a-f0-9]{32}$/.test(taskId))throw new SalesError(400,'PROSPECT_EMAIL_REVIEW_SCOPE_INVALID');
 let command:ReturnType<typeof parseApprovalRecordCommand>;try{command=parseApprovalRecordCommand(body);}catch{throw new SalesError(400,'PROSPECT_APPROVAL_INPUT_INVALID');}
 if(!salesEmailCommand.safeParse(command.draft).success)throw new SalesError(400,'PROSPECT_APPROVAL_INPUT_INVALID');
 const actor=await withReadOnlySqlDeadline(pool,sql=>freshProspectApprovalActor(sql,user,company));
 return withSalesLock(pool,actor,company,'approve',async(sql,canonical)=>{
  if(canonical!==company)throw new SalesError(404,'CLIENT_NOT_FOUND');
  if(!enabled())throw new SalesError(409,'PROSPECT_EMAIL_APPROVAL_RECORD_DISABLED');
  await freshProspectApprovalActor(sql,user,company);
  const [prior]:any=await sql.query(`SELECT company_id,task_id,enrollment_id,actor_id,request_key,review_fingerprint,recorded_at_ms,expires_at_ms,payload_hash,CASE WHEN OCTET_LENGTH(payload_json)<=24576 THEN payload_json ELSE NULL END payload_json
   FROM sales_prospect_email_approvals WHERE company_id=? AND (task_id=? OR request_key=?) ORDER BY task_id LIMIT 2 FOR UPDATE`,[company,taskId,command.draft.requestKey]);
  if(prior.length){
   if(prior.length!==1)throw new SalesError(409,'PROSPECT_APPROVAL_REQUEST_CONFLICT');
   try{return approvalReceipt(approvalRecordReplay(prior[0],company,user.id,taskId,command),true);}catch(error){throw new SalesError((error as Error).message==='PROSPECT_APPROVAL_REQUEST_CONFLICT'?409:503,(error as Error).message==='PROSPECT_APPROVAL_REQUEST_CONFLICT'?'PROSPECT_APPROVAL_REQUEST_CONFLICT':'PROSPECT_APPROVAL_INTEGRITY');}
  }
  const [[used]]=await sql.query<import('mysql2/promise').RowDataPacket[]>('SELECT request_key FROM message_dispatch_intents WHERE company_id=? AND request_key=?',[company,salesHash('tenant-sales-email:'+company+':'+command.draft.requestKey)]);
  if(used)throw new SalesError(409,'PROSPECT_APPROVAL_DISPATCH_KEY_USED');
  const {scope,reviewFingerprint}=await reviewProspectEmailDraftSql(sql,user,company,taskId,command);
  if(reviewFingerprint!==command.reviewFingerprint)throw new SalesError(409,'PROSPECT_APPROVAL_REVIEW_CHANGED');
  const [[count]]=await sql.query<import('mysql2/promise').RowDataPacket[]>('SELECT COUNT(*) n FROM sales_prospect_email_approvals WHERE company_id=?',[company]);
  const n=Number(count?.n);if(count?.n===null||count?.n===undefined||!Number.isSafeInteger(n)||n<0)throw new SalesError(503,'PROSPECT_APPROVAL_INTEGRITY');
  if(n>=APPROVAL_RECORD_CAP)throw new SalesError(429,'PROSPECT_APPROVAL_CAPACITY');
  const [[clock]]=await sql.query<import('mysql2/promise').RowDataPacket[]>('SELECT UNIX_TIMESTAMP(NOW(3))*1000 nowMs');const now=Number(clock?.nowMs);
  const {payload,payloadHash,expiresAtMs}=approvalRecordPayload(scope,command.draft,reviewFingerprint,now);
  if(!enabled()||isGlobalEmergencyStopActive())throw new SalesError(409,'PROSPECT_EMAIL_APPROVAL_RECORD_DISABLED');
  const row={company_id:company,task_id:taskId,enrollment_id:scope.enrollmentId,actor_id:user.id,request_key:command.draft.requestKey,review_fingerprint:reviewFingerprint,recorded_at_ms:now,expires_at_ms:expiresAtMs,payload_hash:payloadHash,payload_json:payload};
  const [write]:any=await sql.query('INSERT INTO sales_prospect_email_approvals(company_id,task_id,enrollment_id,actor_id,request_key,review_fingerprint,recorded_at_ms,expires_at_ms,payload_hash,payload_json) VALUES (?,?,?,?,?,?,?,?,?,?)',Object.values(row));
  if(write.affectedRows!==1)throw new SalesError(503,'PROSPECT_APPROVAL_WRITE_UNCONFIRMED');
  await agencyAudit(sql,company,user.id,'PROSPECT_EMAIL_APPROVAL_RECORDED',{taskId,enrollmentId:scope.enrollmentId,reviewFingerprint,expiresAtMs,sendAuthorized:false});
  return approvalReceipt(decodeApprovalRecord(row,company),false);
 });
}

async function retainedProspectApproval(sql:ReadOnlySql,company:string,taskId:string){
 const [rows]=await sql.query(`SELECT company_id,task_id,enrollment_id,actor_id,request_key,review_fingerprint,recorded_at_ms,expires_at_ms,payload_hash,CASE WHEN OCTET_LENGTH(payload_json)<=24576 THEN payload_json ELSE NULL END payload_json FROM sales_prospect_email_approvals WHERE company_id=? AND task_id=? LIMIT 2`,[company,taskId]);
 if(rows.length===0)throw new SalesError(404,'PROSPECT_APPROVAL_NOT_FOUND');
 if(rows.length!==1)throw new SalesError(503,'PROSPECT_APPROVAL_INTEGRITY');
 try{const p=decodeApprovalRecord(rows[0],company);if(p.scope.taskId!==taskId)throw Error();return p;}catch{throw new SalesError(503,'PROSPECT_APPROVAL_INTEGRITY');}
}
async function approvalLifecycleSql(sql:ReadOnlySql,company:string,p:Awaited<ReturnType<typeof retainedProspectApproval>>){
 const [[t]]=await sql.query('SELECT id,company_id,enrollment_id,snapshot_hash,step_index,state,CAST(revision AS CHAR) version FROM sales_workflow_tasks WHERE company_id=? AND id=?',[company,p.scope.taskId]);
 const [[e]]=await sql.query('SELECT id,company_id,lead_id,snapshot_hash,step_index,state,exit_reason,CAST(revision AS CHAR) version FROM sales_workflow_enrollments WHERE company_id=? AND id=?',[company,p.scope.enrollmentId]);
 const [[clock]]=await sql.query('SELECT UNIX_TIMESTAMP(NOW(3))*1000 nowMs');
 return approvalLifecycle(p,t,e,Number(clock?.nowMs));
}
/** Only exact retained evidence; never uses a provider call or claims an intent. */
async function approvalDispatchEvidenceSql(sql:ReadOnlySql,p:Awaited<ReturnType<typeof retainedProspectApproval>>){
 const {key}=prospectDispatchIdentity(p),company=p.scope.companyId;
 const [intents]=await sql.query('SELECT company_id,request_key,input_hash,actor_id,sender_id,status,provider_id FROM message_dispatch_intents WHERE company_id=? AND request_key=? LIMIT 2',[company,key]);
 const [messages]=await sql.query(`SELECT id,company_id,lead_id,channel,direction,dispatch_key,provider_ref,contact_hash,CASE WHEN OCTET_LENGTH(body)<=16384 THEN body ELSE NULL END body,CASE WHEN OCTET_LENGTH(metadata_json)<=16384 THEN metadata_json ELSE NULL END metadata_json FROM sales_inbox_messages WHERE company_id=? AND dispatch_key=? AND direction='OUTBOUND' LIMIT 2`,[company,key]);
 return approvalDispatchEvidence(p,intents,messages);
}
function checkApprovalScope(company:string,taskId:string){if(!/^[A-Za-z0-9_-]{1,64}$/.test(company)||!/^swt_[a-f0-9]{32}$/.test(taskId))throw new SalesError(400,'PROSPECT_EMAIL_REVIEW_SCOPE_INVALID');}
/** Current read-only preflight. The retained receipt itself is not an execution permit. */
export async function readProspectEmailApprovalStatus(pool:Pool,user:Actor,company:string,taskId:string){
 checkApprovalScope(company,taskId);
 return withReadOnlySqlDeadline(pool,async sql=>{
  await freshProspectApprovalActor(sql,user,company);
  const p=await retainedProspectApproval(sql,company,taskId);
  if(p.scope.actorId!==user.id)throw new SalesError(403,'PROSPECT_APPROVAL_ACTOR_REQUIRED');
  const state=await approvalLifecycleSql(sql,company,p),dispatchState=await approvalDispatchEvidenceSql(sql,p);
  const receipt=(status:Parameters<typeof approvalControlReceipt>[1],reason:string|null)=>({...approvalControlReceipt(p,status,reason),dispatchState});
  if(state!=='PENDING_REVALIDATION')return receipt(state,null);
  const dispatchReason=approvalDispatchReason(dispatchState);if(dispatchReason)return receipt('BLOCKED',dispatchReason);
  if(!prospectEmailApprovalRecordEnabled())return receipt('BLOCKED','PROSPECT_EMAIL_APPROVAL_RECORD_DISABLED');
  try{
   const current=await reviewProspectEmailDraftSql(sql,user,company,taskId,{taskVersion:p.scope.taskVersion,enrollmentVersion:p.scope.enrollmentVersion,draft:p.draft});
   if(current.reviewFingerprint!==p.reviewFingerprint)return receipt('CHANGED','PROSPECT_APPROVAL_REVIEW_CHANGED');
   return receipt('REVIEW_CURRENT',null);
  }catch(error){if(error instanceof SalesError&&error.status===409)return receipt('BLOCKED',error.code);throw error;}
 });
}
/** Manager may cancel an exact still-pending review even when the feature is disabled or approval expired. */
export async function revokeProspectEmailApproval(pool:Pool,user:Actor,company:string,taskId:string,body:unknown){
 checkApprovalScope(company,taskId);let command:ReturnType<typeof parseApprovalRevocation>;
 try{command=parseApprovalRevocation(body);}catch{throw new SalesError(400,'PROSPECT_APPROVAL_REVOCATION_INVALID');}
 const fresh=async(sql:ReadOnlySql)=>{const [[row]]=await sql.query('SELECT id,is_platform_admin FROM users WHERE id=?',[user.id]);if(row?.id!==user.id)throw new SalesError(403,'PROSPECT_APPROVAL_ACCESS_DENIED');const actor={id:row.id,is_platform_admin:Number(row.is_platform_admin)===1};if(!(await agencyClientAccess(sql,actor,company,'manage')).authorized)throw new SalesError(403,'PROSPECT_APPROVAL_ACCESS_DENIED');return actor;};
 const actor=await withReadOnlySqlDeadline(pool,fresh);
 return withSalesLock(pool,actor,company,'manage',async(sql,canonical)=>{
  if(canonical!==company)throw new SalesError(404,'CLIENT_NOT_FOUND');await fresh(sql);
  const p=await retainedProspectApproval(sql,company,taskId);
  if(p.reviewFingerprint!==command.reviewFingerprint)throw new SalesError(409,'PROSPECT_APPROVAL_REVIEW_CHANGED');
  const state=await approvalLifecycleSql(sql,company,p),dispatchState=await approvalDispatchEvidenceSql(sql,p);
  if(state==='REVOKED')return {...approvalControlReceipt(p,'REVOKED',APPROVAL_REVOKED),dispatchState,reused:true};
  if(state!=='PENDING_REVALIDATION'&&state!=='EXPIRED')throw new SalesError(409,'PROSPECT_APPROVAL_CONTEXT_CHANGED');
  const exited=await exitSalesWorkflows(sql,company,APPROVAL_REVOKED,user.id,{enrollmentId:p.scope.enrollmentId});
  if(exited!==1)throw new SalesError(409,'PROSPECT_APPROVAL_CONTEXT_CHANGED');
  await agencyAudit(sql,company,user.id,'PROSPECT_EMAIL_APPROVAL_REVOKED',{taskId,enrollmentId:p.scope.enrollmentId,reviewFingerprint:p.reviewFingerprint,dispatchState});
  return {...approvalControlReceipt(p,'REVOKED',APPROVAL_REVOKED),dispatchState,reused:false};
 });
}
/** Same immutable approval and live Sales gates, without an executable send grant. */
async function validateProspectPreparation(sql:ReadOnlySql,p:Awaited<ReturnType<typeof retainedProspectApproval>>){
 if(!prospectEmailPreparationEnabled()||!prospectEmailApprovalRecordEnabled()||!prospectEmailApprovalReviewEnabled())throw new SalesError(409,'PROSPECT_PREPARATION_DISABLED');
 if(isGlobalEmergencyStopActive())throw new SalesError(409,'GLOBAL_EMERGENCY_STOP');
 const {companyId,taskId,actorId,taskVersion,enrollmentVersion}=p.scope;
 if(await approvalLifecycleSql(sql,companyId,p)!=='PENDING_REVALIDATION')throw new SalesError(409,'PROSPECT_APPROVAL_CONTEXT_CHANGED');
 const blocked=approvalDispatchReason(await approvalDispatchEvidenceSql(sql,p));if(blocked)throw new SalesError(409,blocked);
 const current=await reviewProspectEmailDraftSql(sql,{id:actorId},companyId,taskId,{taskVersion,enrollmentVersion,draft:p.draft});
 if(current.reviewFingerprint!==p.reviewFingerprint)throw new SalesError(409,'PROSPECT_APPROVAL_REVIEW_CHANGED');
}
/** Admit one private readiness job per immutable approval. This is NOT a sending queue. */
export async function admitProspectEmailPreparation(pool:Pool,user:Actor,company:string,taskId:string,body:unknown){
 checkApprovalScope(company,taskId);let command:ReturnType<typeof parseApprovalRevocation>;
 try{command=parseApprovalRevocation(body);}catch{throw new SalesError(400,'PROSPECT_PREPARATION_INPUT_INVALID');}
 const actor=await withReadOnlySqlDeadline(pool,sql=>freshProspectApprovalActor(sql,user,company));
 return withSalesLock(pool,actor,company,'approve',async(sql,canonical)=>{
  if(canonical!==company)throw new SalesError(404,'CLIENT_NOT_FOUND');await freshProspectApprovalActor(sql,user,company);
  const p=await retainedProspectApproval(sql,company,taskId);
  if(p.scope.actorId!==user.id)throw new SalesError(403,'PROSPECT_APPROVAL_ACTOR_REQUIRED');
  if(p.reviewFingerprint!==command.reviewFingerprint)throw new SalesError(409,'PROSPECT_APPROVAL_REVIEW_CHANGED');
  const {id,payload}=preparationIdentity(p);
  const [known]=await sql.query<import('mysql2/promise').RowDataPacket[]>('SELECT id,company_id,job_type,payload,idempotency_key,status FROM job_queue WHERE id=? LIMIT 2',[id]);
  if(known.length){if(known.length!==1||!preparationJobMatches(p,known[0]))throw new SalesError(409,'PROSPECT_PREPARATION_JOB_CONFLICT');return preparationReceipt(p,known[0].status,true);}
  await validateProspectPreparation(sql,p);
  const [[active]]=await sql.query<import('mysql2/promise').RowDataPacket[]>("SELECT id FROM job_queue WHERE company_id=? AND job_type=? AND status IN ('QUEUED','RUNNING','RETRY_WAIT') LIMIT 1",[company,PROSPECT_EMAIL_PREPARATION_JOB]);
  if(active)throw new SalesError(429,'PROSPECT_PREPARATION_CLIENT_BUSY');
  if(!prospectEmailPreparationEnabled()||isGlobalEmergencyStopActive())throw new SalesError(409,'PROSPECT_PREPARATION_DISABLED');
  const [write]:any=await sql.query("INSERT INTO job_queue(id,company_id,job_type,payload,status,attempts,max_attempts,idempotency_key,scheduled_for) VALUES (?,?,?,?,'QUEUED',0,1,?,NOW())",[id,company,PROSPECT_EMAIL_PREPARATION_JOB,JSON.stringify(payload),id]);
  if(write.affectedRows!==1)throw new SalesError(503,'PROSPECT_PREPARATION_WRITE_UNCONFIRMED');
  await appendQueueEvent(sql,id,'JOB_QUEUED',{userId:user.id});
  await agencyAudit(sql,company,user.id,'PROSPECT_EMAIL_PREPARATION_QUEUED',{taskId,enrollmentId:p.scope.enrollmentId,jobId:id,sendAuthorized:false});
  return preparationReceipt(p,'QUEUED',false);
 });
}
/** Read historical preparation state without issuing another job or a send permit. */
export async function readProspectEmailPreparation(pool:Pool,user:Actor,company:string,taskId:string){
 checkApprovalScope(company,taskId);
 return withReadOnlySqlDeadline(pool,async sql=>{
  await freshProspectApprovalActor(sql,user,company);
  const p=await retainedProspectApproval(sql,company,taskId);
  if(p.scope.actorId!==user.id)throw new SalesError(403,'PROSPECT_APPROVAL_ACTOR_REQUIRED');
  const {id}=preparationIdentity(p);
  const [rows]=await sql.query('SELECT id,company_id,job_type,payload,idempotency_key,status FROM job_queue WHERE id=? LIMIT 2',[id]);
  if(!rows.length)throw new SalesError(404,'PROSPECT_PREPARATION_NOT_FOUND');
  if(rows.length!==1||!preparationJobMatches(p,rows[0]))throw new SalesError(409,'PROSPECT_PREPARATION_JOB_CONFLICT');
  return preparationReceipt(p,rows[0].status,true);
 });
}
/** Queue worker verifies the retained approval and exact current lease. It never touches a provider or quota. */
export async function executeProspectEmailPreparation(pool:Pool,job:DbJobQueue):Promise<JobExecutionResult>{
 const base={jobId:job.id,jobType:job.job_type};
 if(job.job_type!==PROSPECT_EMAIL_PREPARATION_JOB||job.status!=='RUNNING'||!job.locked_by||!Number.isSafeInteger(job.attempts)||job.attempts-(job.deferrals||0)!==1)return{...base,status:'FAILED',error:'JOB_LEASE_LOST'};
 const lease={workerId:job.locked_by,attempt:job.attempts};
 try{
  const payload=parsePreparationPayload(job.payload);checkApprovalScope(job.company_id,payload.taskId);
  return withSqlTransactionConnection(pool,async sql=>{
   const [[company]]:any=await sql.query('SELECT id FROM companies WHERE id=? FOR UPDATE',[job.company_id]);
   if(company?.id!==job.company_id)throw new SalesError(404,'CLIENT_NOT_FOUND');
   const [owned]:any=await sql.query("SELECT id,company_id,job_type,payload,idempotency_key FROM job_queue WHERE id=? AND company_id=? AND job_type=? AND status='RUNNING' AND locked_by=? AND attempts=? AND attempts-deferrals=1 AND max_attempts=1 AND locked_at>=DATE_SUB(NOW(),INTERVAL 5 MINUTE) FOR UPDATE",[job.id,job.company_id,PROSPECT_EMAIL_PREPARATION_JOB,lease.workerId,lease.attempt]);
   if(owned.length!==1)throw new SalesError(409,'JOB_LEASE_LOST');
   const p=await retainedProspectApproval(sql,job.company_id,payload.taskId);
   if(!preparationJobMatches(p,job)||!preparationJobMatches(p,owned[0]))throw new SalesError(409,'PROSPECT_PREPARATION_JOB_CONFLICT');
   await validateProspectPreparation(sql,p);
   const [[clock]]:any=await sql.query('SELECT UNIX_TIMESTAMP(NOW(3))*1000 nowMs');const checkedAtMs=Number(clock?.nowMs);
   if(!Number.isSafeInteger(checkedAtMs)||checkedAtMs<p.recordedAtMs||checkedAtMs>=p.expiresAtMs||!prospectEmailPreparationEnabled()||isGlobalEmergencyStopActive())throw new SalesError(409,'PROSPECT_PREPARATION_CONTEXT_CHANGED');
   const result={outcome:'REVIEW_PREPARATION_RECORDED',taskId:p.scope.taskId,enrollmentId:p.scope.enrollmentId,checkedAtMs,reviewOnly:true,sendAuthorized:false,quotaReserved:false,messageSent:false};
   const [write]:any=await sql.query("UPDATE job_queue SET status='SUCCEEDED',result=?,error_message=NULL,locked_at=NULL,locked_by=NULL,updated_at=NOW() WHERE id=? AND company_id=? AND job_type=? AND status='RUNNING' AND locked_by=? AND attempts=? AND locked_at>=DATE_SUB(NOW(),INTERVAL 5 MINUTE)",[JSON.stringify(result),job.id,job.company_id,PROSPECT_EMAIL_PREPARATION_JOB,lease.workerId,lease.attempt]);
   if(write.affectedRows!==1)throw new SalesError(409,'JOB_LEASE_LOST');
   await appendQueueEvent(sql,job.id,'JOB_SUCCEEDED',{workerId:lease.workerId});
   await agencyAudit(sql,job.company_id,p.scope.actorId,'PROSPECT_EMAIL_PREPARATION_RECORDED',{taskId:p.scope.taskId,enrollmentId:p.scope.enrollmentId,jobId:job.id,checkedAtMs,sendAuthorized:false});
   await sql.commit();return{...base,status:'SUCCEEDED',result};
  });
 }catch(e){const reason=e instanceof SalesError&&/^[A-Z][A-Z0-9_]{0,79}$/.test(e.code)?e.code:'PROSPECT_PREPARATION_UNCONFIRMED';
  if(reason!=='JOB_LEASE_LOST')try{await failSqlJob(pool,job.id,reason,false,lease);}catch{/* Do not claim settlement; existing queue recovery retains the lease history. */}
  return{...base,status:'FAILED',error:reason};
 }
}
/** Explicit single-send opt-in, distinct from review and preparation. Existing tenant email transport only. */
const prospectSendEnabled=()=>prospectSingleSendEnabled()&&prospectEmailPreparationEnabled()&&prospectEmailApprovalRecordEnabled()&&prospectEmailApprovalReviewEnabled()&&enabled()&&resendFreeQuotaConfirmed()&&tenantEmailRepliesEnabled()&&!isGlobalEmergencyStopActive();
async function requirePrepared(sql:ReadOnlySql,p:Awaited<ReturnType<typeof retainedProspectApproval>>){
 const {id}=preparationIdentity(p),[[clock]]=await sql.query('SELECT UNIX_TIMESTAMP(NOW(3))*1000 nowMs');
 const [rows]=await sql.query('SELECT id,company_id,job_type,payload,idempotency_key,status,result FROM job_queue WHERE id=? AND company_id=? LIMIT 2',[id,p.scope.companyId]);
 if(rows.length!==1||!preparationWasRecorded(p,rows[0],Number(clock?.nowMs)))throw new SalesError(409,'PROSPECT_SEND_PREPARATION_REQUIRED');
}
export async function admitProspectEmailSingleSend(pool:Pool,user:Actor,company:string,taskId:string,body:unknown){
 checkApprovalScope(company,taskId);let command:ReturnType<typeof parseApprovalRevocation>;try{command=parseApprovalRevocation(body);}catch{throw new SalesError(400,'PROSPECT_SEND_INPUT_INVALID');}
 const actor=await withReadOnlySqlDeadline(pool,sql=>freshProspectApprovalActor(sql,user,company));
 return withSalesLock(pool,actor,company,'approve',async(sql,canonical)=>{
  if(canonical!==company)throw new SalesError(404,'CLIENT_NOT_FOUND');await freshProspectApprovalActor(sql,user,company);
  const p=await retainedProspectApproval(sql,company,taskId);if(p.scope.actorId!==user.id)throw new SalesError(403,'PROSPECT_APPROVAL_ACTOR_REQUIRED');if(p.reviewFingerprint!==command.reviewFingerprint)throw new SalesError(409,'PROSPECT_APPROVAL_REVIEW_CHANGED');
  const {id,payload}=singleSendIdentity(p),[known]=await sql.query<import('mysql2/promise').RowDataPacket[]>('SELECT id,company_id,job_type,payload,idempotency_key,status,max_attempts FROM job_queue WHERE id=? LIMIT 2',[id]);
  if(known.length){if(known.length!==1||!singleSendJobMatches(p,known[0]))throw new SalesError(409,'PROSPECT_SEND_JOB_CONFLICT');return singleSendReceipt(p,known[0].status,true);}
  if(!prospectSendEnabled())throw new SalesError(409,'PROSPECT_SEND_DISABLED');await requirePrepared(sql,p);await validateProspectPreparation(sql,p);
  const [[active]]=await sql.query<import('mysql2/promise').RowDataPacket[]>("SELECT id FROM job_queue WHERE company_id=? AND job_type=? AND status IN ('QUEUED','RUNNING','RETRY_WAIT') LIMIT 1",[company,PROSPECT_EMAIL_SEND_JOB]);if(active)throw new SalesError(429,'PROSPECT_SEND_CLIENT_BUSY');
  if(!prospectSendEnabled())throw new SalesError(409,'PROSPECT_SEND_DISABLED');
  const [write]=await sql.query<import('mysql2/promise').ResultSetHeader>("INSERT INTO job_queue(id,company_id,job_type,payload,status,attempts,max_attempts,idempotency_key,scheduled_for) VALUES (?,?,?,?,'QUEUED',0,1,?,NOW())",[id,company,PROSPECT_EMAIL_SEND_JOB,JSON.stringify(payload),id]);if(write.affectedRows!==1)throw new SalesError(503,'PROSPECT_SEND_WRITE_UNCONFIRMED');
  await appendQueueEvent(sql,id,'JOB_QUEUED',{userId:user.id});await agencyAudit(sql,company,user.id,'PROSPECT_EMAIL_SEND_QUEUED',{taskId,jobId:id,enrollmentId:p.scope.enrollmentId});return singleSendReceipt(p,'QUEUED',false);
 });
}
export async function readProspectEmailSingleSend(pool:Pool,user:Actor,company:string,taskId:string){
 checkApprovalScope(company,taskId);return withReadOnlySqlDeadline(pool,async sql=>{await freshProspectApprovalActor(sql,user,company);const p=await retainedProspectApproval(sql,company,taskId);if(p.scope.actorId!==user.id)throw new SalesError(403,'PROSPECT_APPROVAL_ACTOR_REQUIRED');const {id}=singleSendIdentity(p),[rows]=await sql.query('SELECT id,company_id,job_type,payload,idempotency_key,status,max_attempts,result FROM job_queue WHERE id=? AND company_id=? LIMIT 2',[id,company]);if(!rows.length)throw new SalesError(404,'PROSPECT_SEND_NOT_FOUND');if(rows.length!==1||!singleSendJobMatches(p,rows[0]))throw new SalesError(409,'PROSPECT_SEND_JOB_CONFLICT');return {...singleSendReceipt(p,rows[0].status,true),boundaryPendingSettlement:singleSendBoundaryRetained(p,rows[0].result),dispatchState:await approvalDispatchEvidenceSql(sql,p)};});
}
/** One-attempt job. No retry after ambiguous claim, quota reservation, provider call or settlement. */
export async function executeProspectEmailSingleSend(pool:Pool,job:DbJobQueue,transport:typeof fetch=fetch):Promise<JobExecutionResult>{
 const base={jobId:job.id,jobType:job.job_type},company=job.company_id;
 if(job.job_type!==PROSPECT_EMAIL_SEND_JOB||job.status!=='RUNNING'||!job.locked_by||!Number.isSafeInteger(job.attempts)||job.attempts-(job.deferrals||0)!==1||job.max_attempts!==1)return{...base,status:'FAILED',error:'JOB_LEASE_LOST'};
 const lease={workerId:job.locked_by,attempt:job.attempts};
 // Company then job lock, same ordering as the existing workflow owner.
 const locked=async<T>(work:(sql:import('mysql2/promise').PoolConnection)=>Promise<T>)=>{return withSqlTransactionConnection(pool,async sql=>{const [[client]]:any=await sql.query('SELECT id FROM companies WHERE id=? FOR UPDATE',[company]);if(client?.id!==company)throw new SalesError(404,'CLIENT_NOT_FOUND');const [owned]:any=await sql.query("SELECT id,company_id,job_type,payload,idempotency_key,max_attempts FROM job_queue WHERE id=? AND company_id=? AND job_type=? AND status='RUNNING' AND locked_by=? AND attempts=? AND attempts-deferrals=1 AND max_attempts=1 AND locked_at>=DATE_SUB(NOW(),INTERVAL 5 MINUTE) FOR UPDATE",[job.id,company,PROSPECT_EMAIL_SEND_JOB,lease.workerId,lease.attempt]);if(owned.length!==1)throw new SalesError(409,'JOB_LEASE_LOST');const result=await work(sql);await sql.commit();return result;});};
 try{
  const payload=parsePreparationPayload(job.payload);checkApprovalScope(company,payload.taskId);
  const p=await locked(async sql=>{const [[owned]]:any=await sql.query('SELECT id,company_id,job_type,payload,idempotency_key,max_attempts,result FROM job_queue WHERE id=?',[job.id]);
   if(!singleSendBoundaryUnused(owned.result))return null;
   const approval=await retainedProspectApproval(sql,company,payload.taskId);if(!singleSendJobMatches(approval,job)||!singleSendJobMatches(approval,owned))throw new SalesError(409,'PROSPECT_SEND_JOB_CONFLICT');
   if(!prospectSendEnabled())throw new SalesError(409,'PROSPECT_SEND_DISABLED');await requirePrepared(sql,approval);await validateProspectPreparation(sql,approval);
   const [write]:any=await sql.query("UPDATE job_queue SET result=?,updated_at=NOW() WHERE id=? AND company_id=? AND job_type=? AND status='RUNNING' AND locked_by=? AND attempts=? AND attempts-deferrals=1 AND result IS NULL AND locked_at>=DATE_SUB(NOW(),INTERVAL 5 MINUTE)",[JSON.stringify(singleSendBoundaryRecord(approval)),job.id,company,PROSPECT_EMAIL_SEND_JOB,lease.workerId,lease.attempt]);
   if(write.affectedRows!==1)throw new SalesError(409,'JOB_LEASE_LOST');
   await agencyAudit(sql,company,approval.scope.actorId,'PROSPECT_EMAIL_SEND_BOUNDARY_RECORDED',{jobId:job.id,taskId:payload.taskId,enrollmentId:payload.enrollmentId});return approval;});
  if(!p)return {...base,status:'SKIPPED',error:'PROSPECT_SEND_BOUNDARY_ALREADY_RECORDED'};

  const {key,inboxId,contactHash:recipientHash}=prospectDispatchIdentity(p),{actorId,leadId,taskId,enrollmentId}=p.scope,command=p.draft;
  const relevant={kind:'tenant-sales-email',lead:leadId,actor:actorId,...command};
  // The exact claim is created by the existing dispatcher. Until final validation there is no own inbox row,
  // so the existing unresolved-contact guard still detects every OTHER uncertain outbound message.
  const inspect=async(sql:ReadOnlySql)=>{
   const [[boundary]]=await sql.query('SELECT result FROM job_queue WHERE id=? AND company_id=?',[job.id,company]);
   if(!singleSendBoundaryRetained(p,boundary?.result))return null;
   if(!prospectSendEnabled()||await approvalLifecycleSql(sql,company,p)!=='PENDING_REVALIDATION'||await approvalDispatchEvidenceSql(sql,p)!=='IN_PROGRESS')return null;
   const [[outbox]]=await sql.query('SELECT id FROM sales_inbox_messages WHERE company_id=? AND dispatch_key=? LIMIT 1',[company,key]);if(outbox)return null;
   const current=await reviewProspectEmailDraftSql(sql,{id:actorId},company,taskId,{taskVersion:p.scope.taskVersion,enrollmentVersion:p.scope.enrollmentVersion,draft:command},key);
   if(current.reviewFingerprint!==p.reviewFingerprint||!current.sender.replyDomain)return null;
   return {...current.sender,replyTo:key+'@'+current.sender.replyDomain};
  };
  const result=await dispatchMessageIntent(pool,company,key,relevant,()=>runSingleSendBoundary({
   enabled:prospectSendEnabled,inspect:()=>locked(inspect).catch(()=>null),reserve:sender=>reserveResendFreeQuota(pool,company,key,sender.apiKey,transport),
   finalize:sender=>locked(async sql=>{const latest=await inspect(sql);if(!latest||latest.fingerprint!==sender.fingerprint||latest.apiKey!==sender.apiKey||latest.fromEmail!==sender.fromEmail||latest.replyTo!==sender.replyTo)return false;
    const [insert]:any=await sql.query("INSERT INTO sales_inbox_messages(id,company_id,lead_id,channel,direction,contact_hash,provider_ref,dispatch_key,body,metadata_json) VALUES (?,?,?,'EMAIL','OUTBOUND',?,?,?,?,?)",[inboxId,company,leadId,recipientHash,key,key,command.text,JSON.stringify({subject:command.subject,emailSenderHash:contactHash('EMAIL',sender.fromEmail),emailReplyAddressHash:contactHash('EMAIL',sender.replyTo)})]);if(insert.affectedRows!==1)throw new SalesError(503,'PROSPECT_SEND_INBOX_UNCONFIRMED');return true;}).catch(()=>false),
   blocked:reason=>recordSalesBlock(pool,company,key,reason,actorId).catch(()=>{}),send:sender=>sendResend(sender,command,key,transport)
  }),actorId);
  // Settlement is evidence-based, not a second transport attempt. Do not advance into another send.
  return await locked(async sql=>{const state=await approvalDispatchEvidenceSql(sql,p);if(result.reused&&state==='IN_PROGRESS')return{...base,status:'SKIPPED' as const,error:'PROSPECT_SEND_IN_PROGRESS'};const accepted=result.status==='API_ACCEPTED'&&state==='API_ACCEPTED';const reason=accepted?'PROSPECT_EMAIL_ACCEPTED_REVIEW_REQUIRED':state==='PAUSED'?'PROSPECT_EMAIL_SEND_PAUSED':'PROSPECT_EMAIL_SEND_UNCONFIRMED';
   const current=await approvalLifecycleSql(sql,company,p);if(current==='PENDING_REVALIDATION'||current==='EXPIRED'){
    if(accepted||state==='UNKNOWN'||state==='IN_PROGRESS'||state==='CONFLICT')await sql.query("UPDATE sales_workflow_tasks SET state=?,revision=revision+1,reviewed_by=?,updated_at=NOW() WHERE company_id=? AND id=? AND state='PENDING' AND revision=?",[accepted?'SEND_API_ACCEPTED':'SEND_UNCONFIRMED',actorId,company,taskId,p.scope.taskVersion]);
    await exitSalesWorkflows(sql,company,reason,actorId,{enrollmentId});
   }
   const details={outcome:accepted?'API_ACCEPTED':state,taskId,enrollmentId,workflowAdvanced:false,deliveryConfirmed:false};
   const [write]:any=await sql.query("UPDATE job_queue SET status=?,result=?,error_message=?,locked_at=NULL,locked_by=NULL,updated_at=NOW() WHERE id=? AND company_id=? AND job_type=? AND status='RUNNING' AND locked_by=? AND attempts=? AND attempts-deferrals=1 AND locked_at>=DATE_SUB(NOW(),INTERVAL 5 MINUTE)",[accepted?'SUCCEEDED':'FAILED',JSON.stringify(details),accepted?null:reason,job.id,company,PROSPECT_EMAIL_SEND_JOB,lease.workerId,lease.attempt]);if(write.affectedRows!==1)throw new SalesError(409,'JOB_LEASE_LOST');await appendQueueEvent(sql,job.id,accepted?'JOB_SUCCEEDED':'JOB_FAILED',{workerId:lease.workerId});await agencyAudit(sql,company,actorId,'PROSPECT_EMAIL_SEND_SETTLED',{jobId:job.id,taskId,enrollmentId,dispatchState:state,reason,deliveryConfirmed:false});return accepted?{...base,status:'SUCCEEDED' as const,result:details}:{...base,status:'FAILED' as const,error:reason};
  });
 }catch(error){const reason=error instanceof SalesError&&/^[A-Z][A-Z0-9_]{0,79}$/.test(error.code)?error.code:'PROSPECT_EMAIL_SEND_UNCONFIRMED';if(reason!=='JOB_LEASE_LOST')try{await failSqlJob(pool,job.id,reason,false,lease);}catch{}return{...base,status:'FAILED',error:reason};}
}
async function manualProspectKeyUnused(sql:ReadOnlySql,company:string,key:string){
 const [rows]=await sql.query('SELECT task_id FROM sales_prospect_email_approvals WHERE company_id=? AND request_key=? LIMIT 1',[company,key]);
 return rows.length===0;
}

async function context(sql:ReadOnlySql,user:Actor,company:string,lead:string,claimed=false,dispatchKey=''){
 const [[actor]]=await sql.query('SELECT id,is_platform_admin FROM users WHERE id=?',[user.id]);
 if(actor?.id!==user.id)throw new SalesError(403,'SALES_EMAIL_ACCESS_DENIED');
 const current={id:actor.id,is_platform_admin:Number(actor.is_platform_admin)===1};
 const access=await agencyClientAccess(sql,current,company,'read');
 if(!access.authorized)throw new SalesError(access.status,'SALES_EMAIL_ACCESS_DENIED');
 const [[target]]=await sql.query('SELECT id,company_id,email FROM leads WHERE company_id=? AND id=?',[company,lead]);
 if(target?.id!==lead||target.company_id!==company)throw new SalesError(404,'LEAD_NOT_FOUND');

 let recipient:string|null=null;
 try{const address=contactAddress('EMAIL',target.email);if(salesEmailReadiness.shape.recipient.safeParse(address).success)recipient=address;}catch{ /* No usable saved address. */ }
 const result={recipient,verified:null as Awaited<ReturnType<typeof readVerifiedTenantEmailSender>>,blocked:null as string|null};
 if(!enabled())return {...result,blocked:'SALES_EMAIL_DISABLED'};
 if(!(await agencyClientAccess(sql,current,company,'execute')).authorized||
    !(await agencyClientAccess(sql,current,company,'approve')).authorized)return {...result,blocked:'SALES_EMAIL_ACCESS_DENIED'};
 if(isGlobalEmergencyStopActive())return {...result,blocked:'GLOBAL_EMERGENCY_STOP'};
 const executionBlock=await scopedExecutionBlock(sql,company,['email']);if(executionBlock)return {...result,blocked:executionBlock};
 if(!resendFreeQuotaConfirmed())return {...result,blocked:'RESEND_FREE_QUOTA_NOT_CONFIRMED'};
 if(!recipient)return {...result,recipient:null,blocked:'SALES_EMAIL_RECIPIENT_REQUIRED'};

 const candidates=await leadCandidates(sql,company,'',recipient);
 if(candidates.length!==1||candidates[0].id!==lead)return {...result,blocked:'SALES_EMAIL_IDENTITY_REVIEW_REQUIRED'};
 const hash=contactHash('EMAIL',recipient);
 if(await hasSalesEmailSuppression(sql,company,hash))return {...result,blocked:'SALES_EMAIL_SUPPRESSED'};
 // Unresolved prior email delivery for this address requires reconciliation, not a new request key.
 const [[uncertain]]=await sql.query(`SELECT 1 present FROM message_dispatch_intents i JOIN sales_inbox_messages m ON m.company_id=i.company_id AND m.dispatch_key=i.request_key
  WHERE i.company_id=? AND m.channel='EMAIL' AND m.direction='OUTBOUND' AND m.contact_hash=? AND i.request_key<>? AND i.status IN ('IN_PROGRESS','UNKNOWN') LIMIT 1`,[company,hash,dispatchKey]);
 if(uncertain)return {...result,blocked:'SALES_SEND_RECONCILIATION_REQUIRED'};
 const [[permission]]=await sql.query("SELECT state FROM sales_contact_permissions WHERE company_id=? AND channel='EMAIL' AND contact_hash=?",[company,hash]);
 const {policy}=await readSalesPolicy(sql,company);
 const [[clock]]=await sql.query('SELECT UNIX_TIMESTAMP(CURRENT_TIMESTAMP(3))*1000 nowMs');
 const nowMs=Number(clock.nowMs);
 if(!Number.isSafeInteger(nowMs)||nowMs<=0)throw new Error('SALES_EMAIL_CLOCK_INVALID');
 const {start,end}=platformDayBounds(platformDateKey(nowMs));
 const [[usage]]=await sql.query(`SELECT COUNT(*) total FROM message_dispatch_intents WHERE company_id=?
   AND status IN ('IN_PROGRESS','UNKNOWN','API_ACCEPTED') AND created_at>=FROM_UNIXTIME(?) AND created_at<FROM_UNIXTIME(?)`,[company,start/1000,end/1000]);
 const used=Number(usage.total);
 if(!Number.isSafeInteger(used)||used<0)throw new Error('SALES_EMAIL_CAP_INVALID');
 const blocked=salesContactEligibility({state:permission?.state,paused:policy.paused,quietStart:policy.quietStart,
  quietEnd:policy.quietEnd,nowMs,dailyUsed:used+(claimed?0:1),dailyCap:policy.dailyMessageCap});
 if(blocked)return {...result,blocked};
 const verified=await readVerifiedTenantEmailSender(sql,company);
 return {...result,verified,blocked:verified?null:'SALES_EMAIL_VERIFICATION_REQUIRED'};
}

export async function readSalesEmailReadiness(pool:Pool,user:Actor,company:string,lead:string){
 return withReadOnlySqlDeadline(pool,async sql=>{
  const result=await context(sql,user,company,lead);
  return salesEmailReadiness.parse({enabled:enabled(),recipient:result.recipient,sender:result.verified?.proof??null,blocked:result.blocked});
 });
}

export async function sendApprovedSalesEmail(pool:Pool,user:Actor,company:string,lead:string,body:unknown,transport:typeof fetch=fetch){
 const input=salesEmailCommand.safeParse(body);
 if(!input.success)throw new SalesError(400,'SALES_EMAIL_INPUT_INVALID');
 const command=input.data;
 const relevant={kind:'tenant-sales-email',lead,actor:user.id,...command};
 const digest=salesHash('tenant-sales-email:'+company+':'+command.requestKey);
 const preflight=await withReadOnlySqlDeadline(pool,async sql=>{
  const current=await context(sql,user,company,lead,false,digest);
  if(current.blocked==='SALES_EMAIL_ACCESS_DENIED')throw new SalesError(403,current.blocked);
  if(!await manualProspectKeyUnused(sql,company,command.requestKey))throw new SalesError(409,'PROSPECT_EMAIL_APPROVAL_KEY_RESERVED');
  const [[receipt]]=await sql.query('SELECT actor_id,input_hash,status FROM message_dispatch_intents WHERE company_id=? AND request_key=?',[company,digest]);
  if(receipt){
   if(receipt.actor_id!==user.id||receipt.input_hash!==salesHash(canonicalJson(relevant)))throw new SalesError(409,'SALES_EMAIL_REQUEST_CONFLICT');
   if(receipt.status!=='PAUSED')return {replay:receipt.status==='API_ACCEPTED'?'API_ACCEPTED' as const:'UNKNOWN' as const};
  }
  if(current.blocked||!current.recipient||!current.verified)throw new SalesError(409,current.blocked||'SALES_EMAIL_UNAVAILABLE');
  if(current.recipient!==command.recipient||current.verified.proof.checkedAtMs!==command.senderCheckedAtMs)throw new SalesError(409,'SALES_EMAIL_REVIEW_CHANGED');
  return {fingerprint:current.verified.sender.fingerprint};
 });
 if(preflight.replay)return {status:preflight.replay,requestKey:command.requestKey,reused:true};

 try{
  const result=await dispatchMessageIntent(pool,company,digest,relevant,async()=>{
   const ready=await withSalesLock(pool,user,company,'execute',async(sql,canonical)=>{
    if(canonical!==company)throw new SalesError(404,'CLIENT_NOT_FOUND');
    if(!await manualProspectKeyUnused(sql,company,command.requestKey))return null;
    const latest=await context(sql,user,company,lead,true,digest);
    if(latest.blocked||latest.recipient!==command.recipient||latest.verified?.proof.checkedAtMs!==command.senderCheckedAtMs||
       latest.verified.sender.fingerprint!==preflight.fingerprint)return null;
    const id=salesHash('tenant-sales-email:'+company+':'+digest);
    const replyTo=tenantEmailRepliesEnabled()&&latest.verified.sender.replyDomain?digest+'@'+latest.verified.sender.replyDomain:null;
    // Use the shared inbox and intent ledger to bind future provider events to this exact approved message.
    await sql.query(`INSERT INTO sales_inbox_messages
      (id,company_id,lead_id,channel,direction,contact_hash,provider_ref,dispatch_key,body,metadata_json)
      VALUES (?,?,?,'EMAIL','OUTBOUND',?,?,?,?,?) ON DUPLICATE KEY UPDATE metadata_json=VALUES(metadata_json)`,
      [id,company,lead,contactHash('EMAIL',command.recipient),digest,digest,command.text,JSON.stringify({subject:command.subject,emailSenderHash:contactHash('EMAIL',latest.verified.sender.fromEmail),...(replyTo?{emailReplyAddressHash:contactHash('EMAIL',replyTo)}:{})})]);
    return {...latest.verified.sender,replyTo};
   }).catch(()=>null);
   if(!ready||!enabled()||isGlobalEmergencyStopActive())return {success:false,status:'PAUSED'};
   const quota=await reserveResendFreeQuota(pool,company,digest,ready.apiKey,transport);
   if(quota.reserved===false){await recordSalesBlock(pool,company,digest,quota.reason,user.id);return {success:false,status:'PAUSED'};}
   // The quota GET and SQL reservation take time. Recheck the original actor, recipient, permission,
   // sender proof, suppression, policy and exact reply routing after reserving. Never refund this slot.
   const final=await withSalesLock(pool,user,company,'execute',async(sql,canonical)=>{
    if(canonical!==company||!await manualProspectKeyUnused(sql,company,command.requestKey))return false;
    const latest=await context(sql,user,company,lead,true,digest);
    if(latest.blocked||latest.recipient!==command.recipient||latest.verified?.proof.checkedAtMs!==command.senderCheckedAtMs)return false;
    const sender=latest.verified.sender;
    const replyTo=tenantEmailRepliesEnabled()&&sender.replyDomain?digest+'@'+sender.replyDomain:null;
    return sender.fingerprint===ready.fingerprint&&sender.apiKey===ready.apiKey&&sender.fromEmail===ready.fromEmail&&replyTo===ready.replyTo;
   }).catch(()=>false);
   if(!final||!enabled()||!resendFreeQuotaConfirmed()||isGlobalEmergencyStopActive()){
    await recordSalesBlock(pool,company,digest,'RESEND_RESERVED_CONTEXT_CHANGED',user.id);
    return {success:false,status:'PAUSED'};
   }
   return sendResend(ready,command,digest,transport);
  },user.id,undefined,async sql=>{
   if(!await manualProspectKeyUnused(sql,company,command.requestKey))throw new SalesError(409,'PROSPECT_EMAIL_APPROVAL_KEY_RESERVED');
  });
  const status=result.status==='API_ACCEPTED'||result.status==='PAUSED'?result.status:'UNKNOWN';
  return {status,requestKey:command.requestKey,reused:result.reused};
 }catch(error){
  if(error instanceof DispatchIntentError)throw new SalesError(error.status,'SALES_EMAIL_REQUEST_CONFLICT');
  throw error;
 }
}

async function sendResend(sender:{apiKey:string;fromEmail:string;replyTo:string|null},command:Pick<ReturnType<typeof salesEmailCommand.parse>,'recipient'|'subject'|'text'>,key:string,transport:typeof fetch):Promise<DispatchResult>{
 try{
  const response=await fixedProviderRequest('resendSend','https://api.resend.com/emails',{
   method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(5000),
   headers:{Authorization:'Bearer '+sender.apiKey,'Content-Type':'application/json','Idempotency-Key':key},
   body:JSON.stringify({from:sender.fromEmail,to:[command.recipient],subject:command.subject,text:command.text,...(sender.replyTo?{reply_to:sender.replyTo}:{})}),
  },transport);
  if(!response.ok||response.redirected){await response.body?.cancel().catch(()=>{});return {success:false,status:'UNKNOWN'};}
  const result=await localProviderJson(response,16384);
  if(typeof result?.id!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(result.id))return {success:false,status:'UNKNOWN'};
  return {success:true,messageId:result.id};
 }catch{return {success:false,status:'UNKNOWN'};}
}
