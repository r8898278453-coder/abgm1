import {evidenceHash,validId,validKey} from './salesProspectEvidencePolicy';
import type {decodeApprovalRecord} from './prospectEmailApprovalRecord';
type Approval=ReturnType<typeof decodeApprovalRecord>;
export const PROSPECT_EMAIL_PREPARATION_JOB='sales_prospect_email_prepare';
export const prospectEmailPreparationEnabled=()=>process.env.ENABLE_PROSPECT_EMAIL_QUEUE_PREPARATION==='true';
export type PreparationPayload={taskId:string;enrollmentId:string;reviewFingerprint:string};
export function parsePreparationPayload(input:unknown):PreparationPayload{
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).sort().join(',')!=='enrollmentId,reviewFingerprint,taskId')throw Error('PROSPECT_PREPARATION_PAYLOAD_INVALID');
 const p=input as PreparationPayload;
 if(typeof p.taskId!=='string'||!/^swt_[a-f0-9]{32}$/.test(p.taskId)||typeof p.enrollmentId!=='string'||!/^swe_[a-f0-9]{32}$/.test(p.enrollmentId)||!validKey(p.reviewFingerprint))throw Error('PROSPECT_PREPARATION_PAYLOAD_INVALID');
 return {taskId:p.taskId,enrollmentId:p.enrollmentId,reviewFingerprint:p.reviewFingerprint};
}
export function preparationIdentity(p:Approval){
 const payload=parsePreparationPayload({taskId:p.scope.taskId,enrollmentId:p.scope.enrollmentId,reviewFingerprint:p.reviewFingerprint});
 if(!validId(p.scope.companyId)||!validId(p.scope.actorId))throw Error('PROSPECT_PREPARATION_SCOPE_INVALID');
 const id='pep_'+evidenceHash(['prospect-email-prepare-v1',p.scope.companyId,p.scope.actorId,payload]).slice(0,32);
 return {id,payload};
}
export function preparationJobMatches(p:Approval,job:any){
 try{const {id,payload}=preparationIdentity(p),actual=parsePreparationPayload(typeof job.payload==='string'?JSON.parse(job.payload):job.payload);
 return job.id===id&&job.company_id===p.scope.companyId&&job.job_type===PROSPECT_EMAIL_PREPARATION_JOB&&JSON.stringify(actual)===JSON.stringify(payload)&&job.idempotency_key===id;
 }catch{return false;}
}
export function preparationReceipt(p:Approval,status:unknown,reused:boolean){
 if(typeof status!=='string'||!['QUEUED','RUNNING','RETRY_WAIT','SUCCEEDED','FAILED','CANCELLED'].includes(status))throw Error('PROSPECT_PREPARATION_STATUS_INVALID');
 return{jobId:preparationIdentity(p).id,taskId:p.scope.taskId,enrollmentId:p.scope.enrollmentId,status,reused,jobKind:PROSPECT_EMAIL_PREPARATION_JOB,queueAdmitted:true as const,reviewOnly:true as const,sendAuthorized:false as const,quotaReserved:false as const};
}
