import assert from 'node:assert/strict';
import { REVIEW_DISPATCH_RESERVED, validReviewDispatch, canReserveReviewDispatch, matchesReviewDispatchReservation, writeReviewDispatchReservation, finishReviewDispatchReservation } from '../server/reviewDispatchReservation';

async function testReviewReservations() {
  const row = { id:'r1',company_id:'a',external_review_id:'g1',source:'google',provenance_status:'GOOGLE_VERIFIED',replied:false,reply_status:null,reply_text:null };
  assert.equal(validReviewDispatch('a','r1','g1','Thanks'),true);
  assert.equal(validReviewDispatch('a','r1','g1',''),false);
  assert.equal(canReserveReviewDispatch(row,'b','r1','g1'),false);
  assert.equal(canReserveReviewDispatch(row,'a','r1','g2'),false);
  assert.equal(canReserveReviewDispatch({...row,provenance_status:'USER_ENTERED'},'a','r1','g1'),false);
  assert.equal(canReserveReviewDispatch({...row,replied:true},'a','r1','g1'),false);
  const identity = {resource:'accounts/1/locations/2/reviews/g1',kind:'autonomous' as const,actionId:'a1'};
  const state = {...row};
  const query = async (sql: string, params: any[]) => {
    if (sql.includes('SET reply_status = ?')) {
      const [status,text,encoded,id,tenant,external] = params;
      assert.ok(sql.includes('COALESCE(reply_status'));
      if (!canReserveReviewDispatch(state,tenant,id,external)) return [{affectedRows:0}];
      Object.assign(state,{reply_status:status,reply_text:text,dispatch_identity:encoded});
      return [{affectedRows:1}];
    }
    const [date,id,tenant,external,status,text,encoded] = params;
    assert.ok(sql.includes('BINARY reply_text'));
    assert.equal(status,REVIEW_DISPATCH_RESERVED);
    if (!matchesReviewDispatchReservation(state,tenant,id,external,text,JSON.parse(encoded))) return [{affectedRows:0}];
    Object.assign(state,{replied:true,reply_status:'GOOGLE_PUBLISHED',reply_date:date});
    return [{affectedRows:1}];
  };
  const claim = (text: string) => writeReviewDispatchReservation(query,'a','r1','g1',text,identity);
  assert.deepEqual(await Promise.all([claim('Thanks'),claim('Different')]),[true,false]);
  assert.equal(state.reply_status,REVIEW_DISPATCH_RESERVED);
  assert.equal(state.replied,false);
  assert.equal(await claim('Thanks'),false);
  assert.equal(await finishReviewDispatchReservation(query,'b',{reviewId:'r1',externalId:'g1',text:'Thanks',identity,providerUpdatedAt:'2026-12-16T00:00:00Z'}),false);
  assert.equal(await finishReviewDispatchReservation(query,'a',{reviewId:'r1',externalId:'g1',text:'Different',identity,providerUpdatedAt:'2026-12-16T00:00:00Z'}),false);
  assert.equal(state.reply_status,REVIEW_DISPATCH_RESERVED);
  assert.equal(await finishReviewDispatchReservation(query,'a',{reviewId:'r1',externalId:'g1',text:'Thanks',identity,providerUpdatedAt:'2026-12-16T00:00:00Z'}),true);
  assert.equal(state.reply_status,'GOOGLE_PUBLISHED');
  assert.equal(state.replied,true);
  assert.equal(await claim('Thanks'),false);
  assert.equal(await finishReviewDispatchReservation(query,'a',{reviewId:'r1',externalId:'g1',text:'Thanks',identity,providerUpdatedAt:'2026-12-16T00:00:00Z'}),false);
  assert.equal(await writeReviewDispatchReservation(async()=>[{affectedRows:2}],'a','r1','g1','Thanks',identity),false);
  assert.equal(await writeReviewDispatchReservation(async()=>[{}],'a','r1','g1','Thanks',identity),false);
}

await testReviewReservations();
