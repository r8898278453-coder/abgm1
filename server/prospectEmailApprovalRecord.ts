import {evidenceHash,validId,validKey,safeTime} from './salesProspectEvidencePolicy';
import {parseProspectEmailApprovalReview,prospectEmailDraftReviewHash,type ApprovalReviewScope,type EmailDraft} from './prospectEmailApprovalPolicy';
export const APPROVAL_RECORD_TTL_MS=86400000;
export const APPROVAL_RECORD_CAP=1000;
export const prospectEmailApprovalRecordEnabled=()=>process.env.ENABLE_PROSPECT_EMAIL_APPROVAL_RECORD==='true';
export function parseApprovalRecordCommand(input:unknown){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length!==4||!Object.hasOwn(input,'reviewFingerprint'))throw Error('PROSPECT_APPROVAL_INPUT_INVALID');
 const {reviewFingerprint,...review}=input as Record<string,unknown>;
 if(!validKey(reviewFingerprint))throw Error('PROSPECT_APPROVAL_INPUT_INVALID');
 return{...parseProspectEmailApprovalReview(review),reviewFingerprint};
}
export function approvalRecordPayload(scope:ApprovalReviewScope,draft:EmailDraft,reviewFingerprint:string,recordedAtMs:number){
 if(prospectEmailDraftReviewHash(scope,draft)!==reviewFingerprint)throw Error('PROSPECT_APPROVAL_REVIEW_CHANGED');
 const recorded=safeTime(recordedAtMs),expiresAtMs=safeTime(recorded+APPROVAL_RECORD_TTL_MS);
 const payload=JSON.stringify({model:1,scope,draft,reviewFingerprint,recordedAtMs:recorded,expiresAtMs});
 if(Buffer.byteLength(payload)>24576)throw Error('PROSPECT_APPROVAL_PAYLOAD_LIMIT');
 return{payload,payloadHash:evidenceHash(['prospect-email-approval-record-v1',payload]),expiresAtMs};
}
/** Strict retained receipt decoder. An approval record is historical evidence, not a send permit. */
export function decodeApprovalRecord(row:any,company:string){
 if(!validId(company)||row?.company_id!==company||typeof row.payload_json!=='string'||Buffer.byteLength(row.payload_json)>24576||!validKey(row.payload_hash)||evidenceHash(['prospect-email-approval-record-v1',row.payload_json])!==row.payload_hash)throw Error('PROSPECT_APPROVAL_INTEGRITY');
 const p=JSON.parse(row.payload_json);if(!p||p.model!==1||Object.keys(p).length!==6||p.scope?.companyId!==company||p.scope?.taskId!==row.task_id||p.scope?.actorId!==row.actor_id||p.draft?.requestKey!==row.request_key||p.scope?.enrollmentId!==row.enrollment_id||p.reviewFingerprint!==row.review_fingerprint||p.recordedAtMs!==Number(row.recorded_at_ms)||p.expiresAtMs!==Number(row.expires_at_ms))throw Error('PROSPECT_APPROVAL_INTEGRITY');
 const verified=approvalRecordPayload(p.scope,p.draft,p.reviewFingerprint,p.recordedAtMs);if(verified.expiresAtMs!==p.expiresAtMs||verified.payload!==row.payload_json)throw Error('PROSPECT_APPROVAL_INTEGRITY');
 return p as {model:1;scope:ApprovalReviewScope;draft:EmailDraft;reviewFingerprint:string;recordedAtMs:number;expiresAtMs:number};
}
export function approvalRecordReplay(row:any,company:string,actor:string,task:string,command:ReturnType<typeof parseApprovalRecordCommand>){
 const p=decodeApprovalRecord(row,company);
 if(p.scope.actorId!==actor||p.scope.taskId!==task||p.scope.taskVersion!==command.taskVersion||p.scope.enrollmentVersion!==command.enrollmentVersion||p.reviewFingerprint!==command.reviewFingerprint||JSON.stringify(p.draft)!==JSON.stringify(command.draft))throw Error('PROSPECT_APPROVAL_REQUEST_CONFLICT');
 return p;
}
export function approvalReceipt(p:ReturnType<typeof decodeApprovalRecord>,reused:boolean){
 return{taskId:p.scope.taskId,enrollmentId:p.scope.enrollmentId,taskVersion:p.scope.taskVersion,enrollmentVersion:p.scope.enrollmentVersion,reviewFingerprint:p.reviewFingerprint,recordedAtMs:p.recordedAtMs,expiresAtMs:p.expiresAtMs,reused,reviewOnly:true as const,approvalRecorded:true as const,sendAuthorized:false as const,quotaReserved:false as const,queueAdmitted:false as const,currentValidity:'NOT_ASSERTED' as const};
}
