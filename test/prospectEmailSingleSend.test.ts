import assert from 'node:assert/strict';
import {prospectEmailDraftReviewHash,type ApprovalReviewScope} from '../server/prospectEmailApprovalPolicy';
import {approvalRecordPayload,decodeApprovalRecord} from '../server/prospectEmailApprovalRecord';
import {preparationIdentity,PROSPECT_EMAIL_PREPARATION_JOB} from '../server/prospectEmailQueuePolicy';
import {singleSendIdentity,singleSendJobMatches,preparationWasRecorded,singleSendReceipt,runSingleSendBoundary,PROSPECT_EMAIL_SEND_JOB,singleSendBoundaryRecord,singleSendBoundaryUnused,singleSendBoundaryRetained,prospectJobCancellable} from '../server/prospectEmailSingleSend';
const h=(x:string)=>x.repeat(64),now=1800000000000;
const scope:ApprovalReviewScope={companyId:'client1',actorId:'actor1',leadId:'lead1',taskId:'swt_'+'a'.repeat(32),enrollmentId:'swe_'+'b'.repeat(32),snapshotHash:h('c'),senderFingerprint:h('d'),taskVersion:'1',enrollmentVersion:'2',stepIndex:0};
const draft={requestKey:h('e'),recipient:'contact@example.org',senderCheckedAtMs:now-1000,subject:'Private subject',text:'Private exact message.'};
function approval(s:ApprovalReviewScope){const f=prospectEmailDraftReviewHash(s,draft),r=approvalRecordPayload(s,draft,f,now);return decodeApprovalRecord({company_id:s.companyId,task_id:s.taskId,enrollment_id:s.enrollmentId,actor_id:s.actorId,request_key:draft.requestKey,review_fingerprint:f,recorded_at_ms:now,expires_at_ms:r.expiresAtMs,payload_hash:r.payloadHash,payload_json:r.payload},s.companyId);}
const p=approval(scope),send=singleSendIdentity(p),prepare=preparationIdentity(p);
assert.notEqual(send.id,prepare.id);assert.notEqual(send.id,singleSendIdentity(approval({...scope,companyId:'client2'})).id);assert.notEqual(send.id,singleSendIdentity(approval({...scope,actorId:'actor2'})).id);assert.ok(!JSON.stringify(send.payload).includes(draft.recipient));
const sj={id:send.id,company_id:scope.companyId,job_type:PROSPECT_EMAIL_SEND_JOB,idempotency_key:send.id,payload:send.payload,max_attempts:1};assert.ok(singleSendJobMatches(p,sj));for(const j of [{...sj,max_attempts:2},{...sj,company_id:'other'},{...sj,job_type:PROSPECT_EMAIL_PREPARATION_JOB},{...sj,payload:{...send.payload,extra:'content'}}])assert.equal(singleSendJobMatches(p,j),false);
const r={outcome:'REVIEW_PREPARATION_RECORDED',taskId:scope.taskId,enrollmentId:scope.enrollmentId,checkedAtMs:now+1,reviewOnly:true,sendAuthorized:false,quotaReserved:false,messageSent:false};const pj={id:prepare.id,company_id:scope.companyId,job_type:PROSPECT_EMAIL_PREPARATION_JOB,idempotency_key:prepare.id,payload:prepare.payload,status:'SUCCEEDED',result:r};
assert.equal(preparationWasRecorded(p,pj,now+2),true);for(const j of [{...pj,status:'FAILED'},{...pj,result:{...r,checkedAtMs:now+3}},{...pj,result:{...r,sendAuthorized:true}},{...pj,result:{...r,taskId:'other'}},{...pj,id:'other'}])assert.equal(preparationWasRecorded(p,j,now+2),false);assert.equal(preparationWasRecorded(p,pj,p.expiresAtMs),false);
assert.equal(singleSendReceipt(p,'QUEUED',false).deliveryConfirmed,false);
async function boundary(mode:string){let calls:string[]=[];const out=await runSingleSendBoundary({enabled:()=>mode!=='disabled'&&!(mode==='stopAfterReserve'&&calls.includes('reserve')),inspect:async()=>{calls.push('inspect');return mode==='stale'?null:{id:'sender'};},reserve:async()=>{calls.push('reserve');return mode==='quota'?{reserved:false,reason:'QUOTA'}:{reserved:true};},finalize:async()=>{calls.push('final');return mode!=='changed';},send:async()=>{calls.push('send');if(mode==='throw')throw Error('unconfirmed');return {success:true,messageId:'provider'};},blocked:async(reason)=>{calls.push(reason);}});return {out,calls};}
for(const m of ['disabled','stale','quota','changed','stopAfterReserve']){const {out,calls}=await boundary(m);assert.equal(out.status,'PAUSED');assert.ok(!calls.includes('send'));}const ok=await boundary('ok');assert.deepEqual(ok.calls,['inspect','reserve','final','send']);assert.equal(ok.out.success,true);const uncertain=await boundary('throw');assert.equal(uncertain.out.status,'UNKNOWN');assert.equal(uncertain.calls.filter(x=>x==='send').length,1);
console.log('Single-send identity, preparation evidence, quota ordering, final stop and no-retry mocked transport checks passed.');

// A duplicate worker invocation cannot reuse any recorded boundary, even malformed stored result.
const boundaryRecord=singleSendBoundaryRecord(p);
assert.equal(singleSendBoundaryUnused(null),true);
for(const used of [boundaryRecord,JSON.stringify(boundaryRecord),undefined,'',{},false])assert.equal(singleSendBoundaryUnused(used),false);
assert.equal(boundaryRecord.jobId,send.id);assert.equal(boundaryRecord.reviewFingerprint,p.reviewFingerprint);assert.ok(!JSON.stringify(boundaryRecord).includes(draft.recipient));
const queued={...sj,status:'QUEUED',result:null};
assert.equal(prospectJobCancellable(queued,scope.companyId,scope.enrollmentId),true);
assert.equal(prospectJobCancellable({...queued,status:'RUNNING'},scope.companyId,scope.enrollmentId),true);
assert.equal(prospectJobCancellable({...pj,status:'QUEUED',result:null},scope.companyId,scope.enrollmentId),true);
for(const row of [{...queued,result:boundaryRecord},{...queued,result:undefined},{...queued,status:'SUCCEEDED'},{...queued,company_id:'other'},{...queued,idempotency_key:'wrong'},{...queued,payload:{...send.payload,enrollmentId:'swe_'+'c'.repeat(32)}},{...queued,job_type:'sales_workflow_send'},{...queued,payload:{...send.payload,text:'private'}}])assert.equal(prospectJobCancellable(row,scope.companyId,scope.enrollmentId),false);
console.log('One-shot boundary consumption and pre-boundary cancellation policy checks passed.');

assert.ok(singleSendBoundaryRetained(p,boundaryRecord));assert.ok(singleSendBoundaryRetained(p,JSON.stringify(boundaryRecord)));
for(const row of [null,'not-json',{...boundaryRecord,jobId:'other'},{...boundaryRecord,reviewFingerprint:h('f')},{...boundaryRecord,extra:true},{...boundaryRecord,deliveryConfirmed:true}])assert.equal(singleSendBoundaryRetained(p,row),false);
