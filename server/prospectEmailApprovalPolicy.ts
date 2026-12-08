import {evidenceHash,validId,validKey,safeTime} from './salesProspectEvidencePolicy';

export const prospectEmailApprovalReviewEnabled=()=>process.env.ENABLE_PROSPECT_EMAIL_APPROVAL_REVIEW==='true';
const revision=(x:unknown):x is string=>typeof x==='string'&&/^(0|[1-9][0-9]{0,14})$/.test(x);
const taskId=(x:unknown):x is string=>typeof x==='string'&&/^swt_[a-f0-9]{32}$/.test(x);
const enrollmentId=(x:unknown):x is string=>typeof x==='string'&&/^swe_[a-f0-9]{32}$/.test(x);
const strict=(x:unknown,keys:string[]):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
export type EmailDraft={requestKey:string;recipient:string;senderCheckedAtMs:number;subject:string;text:string};
export function parseProspectEmailApprovalReview(input:unknown){
 if(!strict(input,['taskVersion','enrollmentVersion','draft'])||!revision(input.taskVersion)||!revision(input.enrollmentVersion)||!strict(input.draft,['requestKey','recipient','senderCheckedAtMs','subject','text']))throw Error('PROSPECT_EMAIL_REVIEW_INPUT_INVALID');
 const d=input.draft;
 if(!validKey(d.requestKey)||typeof d.recipient!=='string'||d.recipient.length>191||d.recipient!==d.recipient.trim().toLowerCase()||! /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(d.recipient)||typeof d.subject!=='string'||!d.subject.length||d.subject.length>160||d.subject.trim()!==d.subject||/[\u0000-\u001f\u007f]/.test(d.subject)||typeof d.text!=='string'||!d.text.length||d.text.length>4000||d.text.trim()!==d.text||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(d.text))throw Error('PROSPECT_EMAIL_REVIEW_INPUT_INVALID');
 return{taskVersion:input.taskVersion,enrollmentVersion:input.enrollmentVersion,draft:{requestKey:d.requestKey,recipient:d.recipient,senderCheckedAtMs:safeTime(d.senderCheckedAtMs),subject:d.subject,text:d.text} satisfies EmailDraft};
}
export type ApprovalReviewScope={companyId:string;actorId:string;leadId:string;taskId:string;enrollmentId:string;snapshotHash:string;senderFingerprint:string;taskVersion:string;enrollmentVersion:string;stepIndex:number};
/** Preview digest only: never a bearer capability, stored approval, lease, or dispatch permit. */
export function prospectEmailDraftReviewHash(scope:ApprovalReviewScope,draft:EmailDraft){
 if(![scope.companyId,scope.actorId,scope.leadId].every(validId)||!taskId(scope.taskId)||!enrollmentId(scope.enrollmentId)||![scope.snapshotHash,scope.senderFingerprint].every(validKey)||!revision(scope.taskVersion)||!revision(scope.enrollmentVersion)||!Number.isInteger(scope.stepIndex)||scope.stepIndex<0||scope.stepIndex>4)throw Error('PROSPECT_EMAIL_REVIEW_SCOPE_INVALID');
 const d=parseProspectEmailApprovalReview({taskVersion:scope.taskVersion,enrollmentVersion:scope.enrollmentVersion,draft}).draft;
 return evidenceHash(['prospect-email-draft-review-v1',scope.companyId,scope.actorId,scope.leadId,scope.taskId,scope.enrollmentId,scope.snapshotHash,scope.senderFingerprint,scope.taskVersion,scope.enrollmentVersion,scope.stepIndex,d.requestKey,d.recipient,d.senderCheckedAtMs,d.subject,d.text]);
}
