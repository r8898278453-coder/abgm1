import assert from 'node:assert/strict';
import { encodeReviewDispatchIdentity } from '../server/reviewDispatchReservation';
import { resolveGoogleReviewResource, approvedReplyMatches, readReservedGoogleReply } from '../server/googleReviewReadback';

async function runReadbackTests() {
  const integration = {company_id:'a',provider:'google_gmb_oauth',credentials:{accountId:'accounts/123',locationId:'locations/456',oauthToken:'test-token'}};
  const review = {company_id:'a',id:'r1',external_review_id:'g1',reply_status:'DISPATCH_RESERVED',replied:false,source:'google',provenance_status:'GOOGLE_VERIFIED',reply_text:'Thanks',dispatch_identity:encodeReviewDispatchIdentity({resource:'accounts/123/locations/456/reviews/g1',kind:'autonomous',actionId:'act1'})};
  const resource = resolveGoogleReviewResource(integration,'a','g1');
  assert.equal(resource!.url,'https://mybusiness.googleapis.com/v4/accounts/123/locations/456/reviews/g1');
  assert.equal(resolveGoogleReviewResource(integration,'b','g1'),null);
  assert.equal(resolveGoogleReviewResource(integration,'a','accounts/999/locations/456/reviews/g1'),null);
  assert.equal(resolveGoogleReviewResource(integration,'a','../g1'),null);
  assert.equal(resolveGoogleReviewResource(integration,'a',resource!.name)!.name,resource!.name);
  const reply={comment:'Thanks',updateTime:'2026-12-16T00:00:00Z',reviewReplyState:'APPROVED'};
  const response={name:resource!.name,reviewId:'g1',reviewReply:reply};
  let calls=0;
  const request=async (url: any, options: any) => {calls++;assert.equal(url,resource!.url);assert.equal(options.method,'GET');assert.equal(options.redirect,'error');assert.equal(options.headers.Authorization,'Bearer test-token');return {ok:true,json:async()=>response};};
  assert.equal((await readReservedGoogleReply(integration,'b',review,request as any)).code,'NOT_RESERVED');
  assert.equal(calls,0);
  assert.equal((await readReservedGoogleReply(integration,'a',review,request as any)).code,'CONFIRMED');
  assert.equal(calls,1);
  for(const state of ['PENDING','REJECTED','STATE_UNSPECIFIED',undefined]){
    assert.equal((await readReservedGoogleReply(integration,'a',review,(async()=>({ok:true,json:async()=>({...response,reviewReply:{...reply,reviewReplyState:state}})})) as any)).code,'REPLY_NOT_CONFIRMED');
  }
  assert.equal(approvedReplyMatches({...reply,comment:'Other'},'Thanks'),false);
  assert.equal(approvedReplyMatches({...reply,updateTime:'bad'},'Thanks'),false);
  assert.equal(approvedReplyMatches({...reply,policyViolation:'REJECTED'},'Thanks'),false);
  assert.equal((await readReservedGoogleReply(integration,'a',review,(async()=>({ok:true,json:async()=>({...response,reviewId:'g2'})})) as any)).code,'IDENTITY_MISMATCH');
  assert.equal((await readReservedGoogleReply(integration,'a',review,(async()=>({ok:false})) as any)).code,'UNCONFIRMED');
  assert.equal((await readReservedGoogleReply(integration,'a',review,(async()=>{throw Error('timeout')}) as any)).code,'UNCONFIRMED');
  assert.equal((await readReservedGoogleReply(integration,'a',{...review,reply_status:'LOCAL_ONLY'},request as any)).code,'NOT_RESERVED');
  assert.equal(calls,1);
}

await runReadbackTests();
