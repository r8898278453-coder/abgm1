import {safeTime,validKey} from './salesProspectEvidencePolicy';
import type {decodeApprovalRecord} from './prospectEmailApprovalRecord';
type Approval=ReturnType<typeof decodeApprovalRecord>;
export const APPROVAL_REVOKED='PROSPECT_APPROVAL_REVOKED';
export function parseApprovalRevocation(body:unknown){
 if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==1||!Object.hasOwn(body,'reviewFingerprint')||!validKey((body as any).reviewFingerprint))throw Error('PROSPECT_APPROVAL_REVOCATION_INVALID');
 return {reviewFingerprint:(body as {reviewFingerprint:string}).reviewFingerprint};
}
/** Pure projection of immutable approval and current lifecycle rows. Never authorizes provider I/O. */
export function approvalLifecycle(p:Approval,t:any,e:any,now:number){
 safeTime(now);const s=p.scope;
 if(now<p.recordedAtMs)throw Error('PROSPECT_APPROVAL_CLOCK_INVALID');
 const sameStep=(v:unknown)=>v===s.stepIndex||v===String(s.stepIndex);
 if(!t||!e||t.company_id!==s.companyId||e.company_id!==s.companyId||t.id!==s.taskId||e.id!==s.enrollmentId||t.enrollment_id!==e.id||e.lead_id!==s.leadId||t.snapshot_hash!==s.snapshotHash||e.snapshot_hash!==s.snapshotHash||!sameStep(t.step_index))return 'CHANGED' as const;
 if(e.state==='EXITED'&&e.exit_reason===APPROVAL_REVOKED&&t.state==='CANCELLED'&&sameStep(e.step_index)&&t.version===String(BigInt(s.taskVersion)+1n)&&e.version===String(BigInt(s.enrollmentVersion)+1n))return 'REVOKED' as const;
 if(e.state!=='WAITING_REVIEW'||t.state!=='PENDING'||t.version!==s.taskVersion||e.version!==s.enrollmentVersion||!sameStep(e.step_index))return 'CHANGED' as const;
 return now>=p.expiresAtMs?'EXPIRED' as const:'PENDING_REVALIDATION' as const;
}
export function approvalControlReceipt(p:Approval,state:'CHANGED'|'REVOKED'|'EXPIRED'|'PENDING_REVALIDATION'|'REVIEW_CURRENT'|'BLOCKED',reason:string|null){
 // Never disclose arbitrary SQL/provider errors or private stored draft fields.
 const safe=reason&&/^[A-Z][A-Z0-9_]{0,79}$/.test(reason)?reason:reason?'PROSPECT_APPROVAL_CONTEXT_UNCONFIRMED':null;
 return{taskId:p.scope.taskId,enrollmentId:p.scope.enrollmentId,reviewFingerprint:p.reviewFingerprint,recordedAtMs:p.recordedAtMs,expiresAtMs:p.expiresAtMs,state,reason:safe,reviewOnly:true as const,sendAuthorized:false as const,queueAdmitted:false as const,quotaReserved:false as const};
}
