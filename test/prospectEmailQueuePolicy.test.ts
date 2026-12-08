import assert from 'node:assert/strict';
import {prospectEmailDraftReviewHash,type ApprovalReviewScope} from '../server/prospectEmailApprovalPolicy';
import {approvalRecordPayload,decodeApprovalRecord} from '../server/prospectEmailApprovalRecord';
import {parsePreparationPayload,preparationIdentity,preparationJobMatches,preparationReceipt,PROSPECT_EMAIL_PREPARATION_JOB} from '../server/prospectEmailQueuePolicy';
const h=(x:string)=>x.repeat(64),now=1800000000000;
const scope:ApprovalReviewScope={companyId:'client1',actorId:'actor1',leadId:'lead1',taskId:'swt_'+'a'.repeat(32),enrollmentId:'swe_'+'b'.repeat(32),snapshotHash:h('c'),senderFingerprint:h('d'),taskVersion:'1',enrollmentVersion:'2',stepIndex:0};
const draft={requestKey:h('e'),recipient:'contact@example.org',senderCheckedAtMs:now-1000,subject:'Private subject',text:'Private exact message.'};
function approval(s:ApprovalReviewScope){const f=prospectEmailDraftReviewHash(s,draft),r=approvalRecordPayload(s,draft,f,now);return decodeApprovalRecord({company_id:s.companyId,task_id:s.taskId,enrollment_id:s.enrollmentId,actor_id:s.actorId,request_key:draft.requestKey,review_fingerprint:f,recorded_at_ms:now,expires_at_ms:r.expiresAtMs,payload_hash:r.payloadHash,payload_json:r.payload},s.companyId);}
const p=approval(scope),{id,payload}=preparationIdentity(p);
assert.match(id,/^pep_[a-f0-9]{32}$/);assert.deepEqual(preparationIdentity(p),{id,payload});
assert.notEqual(id,preparationIdentity(approval({...scope,companyId:'client2'})).id);assert.notEqual(id,preparationIdentity(approval({...scope,actorId:'actor2'})).id);
assert.deepEqual(Object.keys(payload).sort(),['enrollmentId','reviewFingerprint','taskId']);assert.ok(!JSON.stringify(payload).includes(draft.recipient));assert.ok(!JSON.stringify(payload).includes(draft.text));
const job={id,company_id:scope.companyId,job_type:PROSPECT_EMAIL_PREPARATION_JOB,idempotency_key:id,payload:JSON.stringify(payload)};assert.equal(preparationJobMatches(p,job),true);assert.equal(preparationJobMatches(p,{...job,payload}),true);
for(const changed of [{...job,id:'different'},{...job,company_id:'client2'},{...job,job_type:'sales_workflow_send'},{...job,idempotency_key:'other'},{...job,payload:{...payload,reviewFingerprint:h('a')}},{...job,payload:{...payload,recipient:draft.recipient}},{...job,payload:'invalid'}])assert.equal(preparationJobMatches(p,changed),false);
for(const invalid of [null,[],{}, {...payload,extra:1},{...payload,taskId:'fake'},{...payload,enrollmentId:'fake'},{...payload,reviewFingerprint:'bad'}])assert.throws(()=>parsePreparationPayload(invalid));
for(const status of ['QUEUED','RUNNING','RETRY_WAIT','SUCCEEDED','FAILED','CANCELLED']){const r=preparationReceipt(p,status,true);assert.equal(r.status,status);assert.equal(r.queueAdmitted,true);assert.equal(r.sendAuthorized,false);assert.equal(r.quotaReserved,false);assert.equal(r.reviewOnly,true);}
assert.throws(()=>preparationReceipt(p,'SENT',false));console.log('Prospect readiness queue identity, replay, client/actor scope, strict private payload and non-authorizing receipts verified.');
