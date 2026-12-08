import {evidenceHash,safeTime} from './salesProspectEvidencePolicy';
import {parsePreparationPayload,preparationJobMatches,preparationIdentity} from './prospectEmailQueuePolicy';
import type {decodeApprovalRecord} from './prospectEmailApprovalRecord';
type Approval=ReturnType<typeof decodeApprovalRecord>;
export const PROSPECT_EMAIL_SEND_JOB='sales_prospect_email_send';
export const prospectSingleSendEnabled=()=>process.env.ENABLE_PROSPECT_EMAIL_SINGLE_SEND==='true';
export function singleSendIdentity(p:Approval){const {payload}=preparationIdentity(p);return{id:'pes_'+evidenceHash(['prospect-single-send-v1',p.scope.companyId,p.scope.actorId,payload]).slice(0,32),payload};}
export function singleSendJobMatches(p:Approval,job:any){try{const {id,payload}=singleSendIdentity(p),actual=parsePreparationPayload(typeof job.payload==='string'?JSON.parse(job.payload):job.payload);return job.id===id&&job.company_id===p.scope.companyId&&job.job_type===PROSPECT_EMAIL_SEND_JOB&&job.idempotency_key===id&&JSON.stringify(actual)===JSON.stringify(payload)&&Number(job.max_attempts)===1;}catch{return false;}}
export function preparationWasRecorded(p:Approval,job:any,now:number){try{safeTime(now);if(!preparationJobMatches(p,job)||job.status!=='SUCCEEDED')return false;const r=typeof job.result==='string'?JSON.parse(job.result):job.result;return r?.outcome==='REVIEW_PREPARATION_RECORDED'&&r.taskId===p.scope.taskId&&r.enrollmentId===p.scope.enrollmentId&&Number.isSafeInteger(r.checkedAtMs)&&r.checkedAtMs>=p.recordedAtMs&&r.checkedAtMs<=now&&now<p.expiresAtMs&&r.reviewOnly===true&&r.sendAuthorized===false&&r.quotaReserved===false&&r.messageSent===false;}catch{return false;}}
export function singleSendReceipt(p:Approval,status:unknown,reused:boolean){if(typeof status!=='string'||!['QUEUED','RUNNING','RETRY_WAIT','SUCCEEDED','FAILED','CANCELLED'].includes(status))throw Error('PROSPECT_SEND_STATUS_INVALID');return {jobId:singleSendIdentity(p).id,taskId:p.scope.taskId,enrollmentId:p.scope.enrollmentId,status,reused,queueAdmitted:true as const,deliveryConfirmed:false as const};}
type Attempt={success:boolean;status?:string;messageId?:string;error?:string};
/** Call only inside the existing dispatch intent's single-owner callback. A consumed quota is never refunded. */
export async function runSingleSendBoundary<T>(deps:{inspect:()=>Promise<T|null>;reserve:(sender:T)=>Promise<{reserved:true}|{reserved:false;reason:string}>;finalize:(sender:T)=>Promise<boolean>;enabled:()=>boolean;send:(sender:T)=>Promise<Attempt>;blocked:(reason:string)=>Promise<void>}):Promise<Attempt>{
 const pause=async(reason:string)=>{await deps.blocked(reason);return {success:false,status:'PAUSED'};};
 if(!deps.enabled())return pause('PROSPECT_SEND_DISABLED');
 const sender=await deps.inspect();if(!sender)return pause('PROSPECT_SEND_CONTEXT_CHANGED');
 const quota=await deps.reserve(sender);if(quota.reserved===false)return pause(quota.reason);
 if(!deps.enabled()||!await deps.finalize(sender)||!deps.enabled())return pause('PROSPECT_SEND_CONTEXT_CHANGED');
 // Do not retry, including after a thrown/ambiguous transport result.
 try{return await deps.send(sender);}catch{return {success:false,status:'UNKNOWN'};}
}

/** A persisted one-shot boundary is written under the company and lease locks before dispatch.
 * It is deliberately never cleared for a retry. A crash before provider I/O consumes this job. */
export function singleSendBoundaryRecord(p:Approval){
 const {id,payload}=singleSendIdentity(p);
 return {outcome:'SEND_BOUNDARY_RECORDED',jobId:id,...payload,deliveryConfirmed:false as const};
}
export function singleSendBoundaryUnused(result:unknown):boolean{return result===null;}
export function singleSendBoundaryRetained(p:Approval,result:unknown):boolean{
 try{const r=typeof result==='string'?JSON.parse(result):result,expected=singleSendBoundaryRecord(p);
  return !!r&&typeof r==='object'&&!Array.isArray(r)&&Object.keys(r).length===Object.keys(expected).length&&Object.entries(expected).every(([k,v])=>Object.hasOwn(r,k)&&r[k]===v);
 }catch{return false;}
}
/** Cancel jobs only before a send boundary was recorded. An in-flight send must settle separately. */
export function prospectJobCancellable(row:any,company:string,enrollmentId:string):boolean{
 try{
  const payload=parsePreparationPayload(typeof row.payload==='string'?JSON.parse(row.payload):row.payload);
  const prefix=row.job_type===PROSPECT_EMAIL_SEND_JOB?'pes_':row.job_type==='sales_prospect_email_prepare'?'pep_':null;
  return !!prefix&&row.company_id===company&&payload.enrollmentId===enrollmentId&&typeof row.id==='string'&&new RegExp('^'+prefix+'[a-f0-9]{32}$').test(row.id)&&row.idempotency_key===row.id&&['QUEUED','RUNNING','RETRY_WAIT'].includes(row.status)&&row.result===null;
 }catch{return false;}
}
