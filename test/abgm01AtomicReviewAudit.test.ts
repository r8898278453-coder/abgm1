import assert from 'node:assert/strict';
import { finalizeAutonomousExecution } from '../server/db';
import { encodeReviewDispatchIdentity, matchesReviewDispatchReservation, confirmedBoundReview } from '../server/reviewDispatchReservation';

async function testAtomicReviewAudit() {
  const identity = { resource:'accounts/123/locations/456/reviews/g1',kind:'autonomous' as const,actionId:'act1' };
  const receipt = { reviewId:'r1',externalId:'g1',text:'Thanks',identity,providerUpdatedAt:'2026-12-16T00:00:00Z' };
  const initial = {
    review: { id:'r1', company_id:'a', external_review_id:'g1', source:'google', provenance_status:'GOOGLE_VERIFIED', replied:false, reply_status:'DISPATCH_RESERVED', reply_text:'Thanks', dispatch_identity:encodeReviewDispatchIdentity(identity) },
    action: { id:'act1', company_id:'a', action_type:'review_reply', approval_status:'approved', execution_state:'failed', verification_state:'unavailable', recommendation_id:'rec1', payload:{reviewId:'r1',replyText:'Thanks',externalReviewId:'g1'} },
    rec: { id:'rec1',company_id:'a',action_type:'review_reply',status:'approved' },
    logs: [] as any[],
  };
  const outcome = {state:'executed' as const,verification:'verified' as const,reconcile:true,reviewReceipt:receipt,providerResponse:{provider:'google_business_profile_oauth',reviewId:'r1',actionId:'act1',resource:identity.resource,providerUpdatedAt:receipt.providerUpdatedAt,replyStatus:'GOOGLE_PUBLISHED',liveGoogleSync:true,providerPublicationConfirmed:true,verified:true}};
  const clone = (v: any) => JSON.parse(JSON.stringify(v));
  let stored = clone(initial), auditFail = false, commits=0, rollbacks=0, releaseCount=0;
  let lock = Promise.resolve();
  const pool = {getConnection: async () => {
    let staged: any; let unlock = () => {};
    return {
      beginTransaction: async () => {
        const previous = lock; lock = new Promise<void>(resolve=>{unlock=resolve;}); await previous;
        staged=clone(stored);
      },
      query: async (sql: string, p: any[]) => {
        if (sql.startsWith('SELECT * FROM autonomous_actions')) return [[clone(staged.action)]];
        if (sql.startsWith('UPDATE reviews SET replied')) {
          const [date,id,tenant,ext,status,text,enc]=p;
          if (!matchesReviewDispatchReservation(staged.review,tenant,id,ext,text,JSON.parse(enc))) return [{affectedRows:0}];
          Object.assign(staged.review,{replied:true,reply_date:date,reply_status:'GOOGLE_PUBLISHED'});return [{affectedRows:1}];
        }
        if (sql.startsWith('SELECT id, company_id, action_type, status FROM autonomous_recommendations')) return [[clone(staged.rec)]];
        if (sql.startsWith('UPDATE autonomous_recommendations')) {staged.rec.status='executed';return [{affectedRows:1}];}
        if (sql.startsWith('UPDATE autonomous_actions')) {Object.assign(staged.action,{execution_state:p[0],verification_state:p[1],provider_response:JSON.parse(p[2]),executed_at:p[3],error:p[4]});return [{affectedRows:1}];}
        if (sql.startsWith('INSERT INTO autonomous_audit_logs')) {if(auditFail)return [{affectedRows:0}];staged.logs.push({actionId:p[2],event:p[4],details:JSON.parse(p[5])});return [{affectedRows:1}];}
        throw Error('unexpected SQL '+sql);
      },
      commit: async()=>{stored=staged;commits++;unlock();},
      rollback: async()=>{rollbacks++;unlock();},
      release:()=>{releaseCount++;},
    };
  }};
  const finalize = (a: any = initial.action, o: any = outcome) => finalizeAutonomousExecution(a,o,'owner',pool as any);
  auditFail=true;
  await assert.rejects(()=>finalize(),/AUTONOMOUS_FINALIZATION_AUDIT_UNCONFIRMED/);
  assert.deepEqual(stored,initial); assert.equal(commits,0);assert.equal(rollbacks,1);
  auditFail=false;
  const wrongIdentity={...identity,resource:'accounts/999/locations/456/reviews/g1'};
  const wrongOutcome={...outcome,reviewReceipt:{...receipt,identity:wrongIdentity},providerResponse:{...outcome.providerResponse,resource:wrongIdentity.resource}};
  assert.equal(await finalize(initial.action,wrongOutcome),null);
  assert.deepEqual(stored,initial);
  await assert.rejects(()=>finalize({...initial.action,id:'act2'}),/INVALID_REVIEW_RECEIPT/);
  assert.equal(await finalize({...initial.action,company_id:'b'},outcome),null);
  const results=await Promise.all([finalize(),finalize()]);
  assert.equal(results.filter(Boolean).length,1);
  assert.equal(stored.review.reply_status,'GOOGLE_PUBLISHED');
  assert.equal(stored.action.execution_state,'executed');assert.equal(stored.rec.status,'executed');
  assert.equal(stored.logs.length,1);assert.equal(stored.logs[0].actionId,'act1');assert.equal(stored.logs[0].event,'ACTION_RECONCILED_VERIFIED');
  assert.equal(confirmedBoundReview(stored.review,'a','r1',stored.action),true);
  assert.equal(confirmedBoundReview(stored.review,'a','r1',{...stored.action,id:'act2'}),false);
  assert.equal(confirmedBoundReview(stored.review,'b','r1',stored.action),false);
  assert.equal(await finalize(),null);assert.equal(stored.logs.length,1);assert.equal(commits,1);
  assert.equal(releaseCount,6);
}

await testAtomicReviewAudit();
