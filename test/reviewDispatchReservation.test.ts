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
  const state = {...row};
  const query = async (sql: string, params: any[]) => {
    if (sql.includes('SET reply_status = ?')) {
      const [status,text,id,tenant,external] = params;
      assert.ok(sql.includes('COALESCE(reply_status'));
      if (!canReserveReviewDispatch(state,tenant,id,external)) return [{affectedRows:0}];
      Object.assign(state,{reply_status:status,reply_text:text});
      return [{affectedRows:1}];
    }
    const [date,id,tenant,external,status,text] = params;
    assert.ok(sql.includes('BINARY reply_text'));
    assert.equal(status,REVIEW_DISPATCH_RESERVED);
    if (!matchesReviewDispatchReservation(state,tenant,id,external,text)) return [{affectedRows:0}];
    Object.assign(state,{replied:true,reply_status:'GOOGLE_PUBLISHED',reply_date:date});
    return [{affectedRows:1}];
  };
  const claim = (text: string) => writeReviewDispatchReservation(query,'a','r1','g1',text);
  assert.deepEqual(await Promise.all([claim('Thanks'),claim('Different')]),[true,false]);
  assert.equal(state.reply_status,REVIEW_DISPATCH_RESERVED);
  assert.equal(state.replied,false);
  assert.equal(await claim('Thanks'),false);
  assert.equal(await finishReviewDispatchReservation(query,'b','r1','g1','Thanks','2026-12-16'),false);
  assert.equal(await finishReviewDispatchReservation(query,'a','r1','g1','Different','2026-12-16'),false);
  assert.equal(state.reply_status,REVIEW_DISPATCH_RESERVED);
  assert.equal(await finishReviewDispatchReservation(query,'a','r1','g1','Thanks','2026-12-16'),true);
  assert.equal(state.reply_status,'GOOGLE_PUBLISHED');
  assert.equal(state.replied,true);
  assert.equal(await claim('Thanks'),false);
  assert.equal(await finishReviewDispatchReservation(query,'a','r1','g1','Thanks','2026-12-16'),false);
  assert.equal(await writeReviewDispatchReservation(async()=>[{affectedRows:2}],'a','r1','g1','Thanks'),false);
  assert.equal(await writeReviewDispatchReservation(async()=>[{}],'a','r1','g1','Thanks'),false);
}

await testReviewReservations();
