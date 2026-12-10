import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DbReview } from '../server/db';
import { checkGoogleBusinessAccess } from '../server/googleBusinessAccess';

const original = process.cwd();
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'autonomous-review-'));
process.chdir(directory);
try {
  const { autonomousReviewClaim, dispatchAutonomousReviewReply, reviewNeedsHumanReview, verifyAutonomousReviewClaim } = await import('../server/autonomousReviewReply');
  const { setGlobalEmergencyStop } = await import('../server/executionStop');
  setGlobalEmergencyStop(false);

  const review: DbReview = {
    id: 'fixture', company_id: 'A', external_review_id: 'accounts/123/locations/456/reviews/canonical-review',
    source: 'google_verified', provenance_status: 'GOOGLE_VERIFIED', rating: 5,
    author: 'Fixture', date: null, content: 'Synthetic feedback', replied: false,
  };
  const credentials = { oauthToken: 'private-token', accountId: 'accounts/123', locationId: 'locations/456' };
  const integration = { company_id: 'A', provider: 'google_gmb_oauth', status: 'connected' as const, credentials };
  const name = 'accounts/123/locations/456/reviews/canonical-review';
  const url = 'https://mybusiness.googleapis.com/v4/' + name;
  const reply = 'Fixture reply';
  const calls: Array<{url: string; method: string}> = [];

  let mode = 'verified';
  let wrote = false;
  const transport: typeof fetch = async (target, options) => {
    calls.push({url:String(target),method:options?.method||'GET'});
    assert.equal(options?.redirect,'error');
    if (options?.method === 'PUT') {
      wrote = true;
      assert.deepEqual(JSON.parse(String(options.body)), {comment:reply});
      if (mode === 'network') throw new Error('private transport error');
      if (mode === 'paused-after-put') setGlobalEmergencyStop(true);
      return new Response('{}',{status:mode==='server-error'?500:mode==='timeout'?408:mode==='rejected'?403:200});
    }
    if (wrote && mode==='read-timeout') throw new Error('private read failure');
    const comment = mode==='previously-verified' || (wrote && mode!=='mismatch') ? reply : mode==='conflict' || wrote ? 'Prior reply' : undefined;
    return Response.json({
      name: mode==='wrong-source' || (wrote && mode==='wrong-readback') ? name.replace('456','999') : name,
      ...(comment === undefined ? {} : { reviewReply: {comment} }),
    });
  };
  async function run(next: string, canWrite?: () => Promise<boolean>) {
    calls.length=0;
    wrote=false;
    mode=next;
    return dispatchAutonomousReviewReply('A',review,reply,integration,transport,canWrite);
  }
  await assert.rejects(dispatchAutonomousReviewReply('B',review,reply,integration,transport),/workspace mismatch/);
  for (const badReview of [
    {...review,rating:null},{...review,rating:2},{...review,is_operational_issue:true},
    {...review,source:'manual',provenance_status:'USER_ENTERED' as const},
    {...review,external_review_id:'locations/other'},
    {...review,external_review_id:'canonical-review'},
    {...review,external_review_id:'accounts/123/locations/999/reviews/canonical-review'},
    {...review,source:'google'},
    {...review,provenance_status:'USER_ENTERED' as const},
  ]) assert.equal((await dispatchAutonomousReviewReply('A',badReview,reply,integration,transport)).publication,'LOCAL_ONLY');
  assert.equal(reviewNeedsHumanReview({...review,rating:null}),true);
  for (const badIntegration of [
    {...integration,company_id:'B'},
    {...integration,provider:'google_business'},
    {...integration,status:'saved' as const},
    {...integration,credentials:{...credentials,expiresAt:'2000-01-01T00:00:00Z'}},
  ]) assert.equal((await dispatchAutonomousReviewReply('A',review,reply,badIntegration,transport)).publication,'LOCAL_ONLY');
  assert.equal(calls.length,0);

  setGlobalEmergencyStop(true);
  await assert.rejects(run('verified'),/execution stop/);
  assert.equal(calls.length,0);
  setGlobalEmergencyStop(false);

  assert.equal((await run('verified')).publication,'VERIFIED');
  assert.deepEqual(calls,[{url,method:'GET'},{url:url+'/reply',method:'PUT'},{url,method:'GET'}]);
  assert.equal((await run('previously-verified')).publication,'VERIFIED');
  assert.deepEqual(calls,[{url,method:'GET'}]);
  assert.equal((await run('conflict')).publication,'CONFLICT');
  assert.deepEqual(calls,[{url,method:'GET'}]);
  assert.equal((await run('wrong-source')).publication,'REJECTED');
  assert.equal(calls.length,1);
  assert.equal((await run('verified',async()=>false)).publication,'LOCAL_ONLY');
  assert.equal(calls.length,1);
  for(const field of ['accountId','locationId','oauthToken'] as const){
    const previous=credentials[field];
    try{assert.equal((await run('verified',async()=>{credentials[field]='changed';return true;})).publication,'LOCAL_ONLY');assert.equal(calls.filter(c=>c.method==='PUT').length,0);}finally{credentials[field]=previous;}
  }
  for(const [response,expected] of [[()=>new Response(null,{status:302,headers:{Location:'https://foreign.invalid'}}),'REJECTED'],[()=>Response.json({name,padding:'x'.repeat(256*1024)}),'REJECTED']] as const){
    let attempts=0;const result=await dispatchAutonomousReviewReply('A',review,reply,integration,async()=>{attempts++;return response();});assert.equal(result.publication,expected);assert.equal(attempts,1);
  }
  for (const [state, expected] of [
    ['mismatch','API_ACCEPTED'],['read-timeout','API_ACCEPTED'],['wrong-readback','API_ACCEPTED'],
    ['network','UNKNOWN'],['server-error','UNKNOWN'],['timeout','UNKNOWN'],['rejected','REJECTED'],
    ['paused-after-put','VERIFIED'],
  ]) {
    assert.equal((await run(state)).publication,expected);
    assert.equal(calls.filter(call=>call.method==='PUT').length,1);
  }

  const claim = autonomousReviewClaim('A',review,reply,integration);
  assert.ok(claim);
  assert.doesNotMatch(JSON.stringify(claim),/Fixture reply|canonical-review/);
  calls.length = 0;
  wrote = false;
  mode = 'previously-verified';
  assert.equal(await verifyAutonomousReviewClaim('A',review,reply,integration,claim,transport),true);
  assert.deepEqual(calls,[{url,method:'GET'}]);
  calls.length = 0;
  assert.equal(await verifyAutonomousReviewClaim('B',review,reply,integration,claim,transport),false);
  assert.equal(await verifyAutonomousReviewClaim('A',review,'Edited approved reply',integration,claim,transport),false);
  assert.equal(await verifyAutonomousReviewClaim('A',{...review,reply_text:'Manual edit'},reply,integration,claim,transport),false);
  assert.equal(await verifyAutonomousReviewClaim('A',review,reply,{...integration,credentials:{...credentials,locationId:'999'}},claim,transport),false);
  assert.equal(await verifyAutonomousReviewClaim('A',review,reply,integration,null,transport),false);
  assert.equal(calls.length,0);
  mode = 'conflict';
  assert.equal(await verifyAutonomousReviewClaim('A',review,reply,integration,claim,transport),false);
  assert.deepEqual(calls,[{url,method:'GET'}]);

  const {readGoogleOwnerReviews,ownerReviewBinding}=await import('../server/googleOwnerReviews');
  const binding=ownerReviewBinding('A',integration)!;let listCalls=0;
  const list=await readGoogleOwnerReviews(binding,async(target,options)=>{listCalls++;assert.equal(options?.redirect,'error');const address=new URL(String(target));assert.equal(address.pathname,'/v4/accounts/123/locations/456/reviews');if(listCalls===1)return Response.json({reviews:[{name,starRating:'FIVE',comment:'Feedback',reviewer:{displayName:'Fixture'},createTime:'2026-11-03T02:30:00Z'}],nextPageToken:'next+page'});assert.equal(address.searchParams.get('pageToken'),'next+page');return Response.json({reviews:[{name:name+'-second',starRating:'STAR_RATING_UNSPECIFIED',reviewReply:{comment:reply}}]});});
  assert.equal(list.length,2);assert.equal(list[0].rating,5);assert.equal(list[0].name,name);assert.equal(list[1].rating,null);assert.equal(list[1].replyText,reply);
  await assert.rejects(readGoogleOwnerReviews(binding,async()=>Response.json({reviews:[{name:name.replace('456','999')}]})),/GBP_REVIEW_RESOURCE_INVALID/);
  await assert.rejects(readGoogleOwnerReviews(binding,async()=>Response.json({reviews:[{name},{name}]})),/GBP_REVIEW_RESOURCE_INVALID/);
  await assert.rejects(readGoogleOwnerReviews(binding,async()=>Response.json({nextPageToken:'repeat'})),/GBP_REVIEW_CURSOR_INVALID/);
  let checks = 0;
  const accountAccess: typeof fetch = async (target, options) => {
    checks++;
    assert.equal(options?.redirect,'error');
    assert.ok(options?.signal);
    const address = new URL(String(target));
    assert.equal(address.pathname.startsWith('/v1/accounts/123'),true);
    if (checks===1) return Response.json({name:'accounts/123', accountName:'private account name'});
    if (checks===2) return Response.json({locations:[{name:'locations/999'}],nextPageToken:'next+page'});
    assert.equal(address.searchParams.get('pageToken'),'next+page');
    return Response.json({locations:[{name:'locations/456'}]});
  };
  assert.equal((await checkGoogleBusinessAccess(credentials,accountAccess)).success,true);
  assert.equal(checks,3);
  assert.equal((await checkGoogleBusinessAccess({...credentials,locationId:'bad/id'},accountAccess)).success,false);
  assert.equal(checks,3);
  assert.equal((await checkGoogleBusinessAccess(credentials,async()=>Response.json({name:'accounts/999'}))).success,false);
  assert.equal((await checkGoogleBusinessAccess(credentials,async(target)=>
    String(target).includes('accountmanagement')?Response.json({name:'accounts/123'}):
    Response.json({locations:[{name:'locations/999'}]}))).success,false);
  console.log('GBP: exact account/location reads, prior reply reconciliation, complaint and expired/revoked credential refusal, exact read-back and unknown PUT outcomes passed with intercepted transport.');
} finally {
  process.chdir(original);
  fs.rmSync(directory,{recursive:true,force:true});
}
