import assert from 'node:assert/strict';
import { encodeReviewDispatchIdentity, decodeReviewDispatchIdentity, matchesDispatchAction, matchesReviewDispatchReservation, canReserveReviewDispatch, writeReviewDispatchReservation, finishReviewDispatchReservation } from '../server/reviewDispatchReservation';
import { readReservedGoogleReply } from '../server/googleReviewReadback';

async function abgm01() {
 const identity={resource:'accounts/123/locations/456/reviews/g1',kind:'autonomous' as const,actionId:'act1'};
 const encoded=encodeReviewDispatchIdentity(identity);
 const row={id:'r1',company_id:'a',source:'google',provenance_status:'GOOGLE_VERIFIED',external_review_id:'g1',reply_status:'DISPATCH_RESERVED',reply_text:'Thanks',replied:false,dispatch_identity:encoded};
 const receipt={reviewId:'r1',externalId:'g1',text:'Thanks',identity,providerUpdatedAt:'2026-12-16T00:00:00Z'};
 const action={id:'act1',company_id:'a',action_type:'review_reply',approval_status:'approved',execution_state:'failed',payload:{reviewId:'r1',replyText:'Thanks',externalReviewId:'g1'}};
 assert.deepEqual(decodeReviewDispatchIdentity(encoded),identity);
 assert.equal(decodeReviewDispatchIdentity(null),null);
 assert.equal(encodeReviewDispatchIdentity({...identity,kind:'manual'}),null);
 assert.equal(encodeReviewDispatchIdentity({...identity,kind:'manual',actionId:null})!==null,true);
 assert.equal(matchesDispatchAction(action,'a',receipt,['failed']),true);
 assert.equal(matchesDispatchAction({...action,id:'act2'},'a',receipt,['failed']),false);
 assert.equal(matchesDispatchAction(action,'b',receipt,['failed']),false);
 assert.equal(matchesDispatchAction({...action,payload:{...action.payload,replyText:'Other'}},'a',receipt,['failed']),false);
 assert.equal(matchesDispatchAction({...action,approval_status:'rejected'},'a',receipt,['failed']),false);
 assert.equal(matchesReviewDispatchReservation(row,'a','r1','g1','Thanks',identity),true);
 assert.equal(matchesReviewDispatchReservation({...row,dispatch_identity:null},'a','r1','g1','Thanks',identity),false);
 assert.equal(matchesReviewDispatchReservation(row,'a','r1','g1','Thanks',{...identity,actionId:'act2'}),false);
 const integration={company_id:'a',provider:'google_gmb_oauth',credentials:{accountId:'123',locationId:'456',oauthToken:'mock'}};
 let calls=0; const request=async(url: any,options: any)=>{calls++;assert.equal(options.method,'GET');return {ok:true,json:async()=>({name:identity.resource,reviewId:'g1',reviewReply:{comment:'Thanks',updateTime:receipt.providerUpdatedAt,reviewReplyState:'APPROVED'}})}};
 assert.equal((await readReservedGoogleReply(integration,'a',{...row,dispatch_identity:null},request as any)).code,'LEGACY_HOLD');
 assert.equal((await readReservedGoogleReply({...integration,credentials:{...integration.credentials,accountId:'999'}},'a',row,request as any)).code,'IDENTITY_MISMATCH');
 assert.equal((await readReservedGoogleReply({...integration,credentials:{...integration.credentials,locationId:'999'}},'a',row,request as any)).code,'IDENTITY_MISMATCH');
 assert.equal(calls,0);
 assert.equal((await readReservedGoogleReply(integration,'a',row,request as any)).code,'CONFIRMED');
 assert.equal(calls,1);
 const state={...row,reply_status:null,reply_text:null,dispatch_identity:null};
 const query=async(sql: string,params: any[])=>{
   if(sql.startsWith('UPDATE reviews SET reply_status')){
     const [status,txt,enc,id,tenant,ext]=params;
     if(!canReserveReviewDispatch(state,tenant,id,ext))return [{affectedRows:0}];
     Object.assign(state,{reply_status:status,reply_text:txt,dispatch_identity:enc});return [{affectedRows:1}];
   }
   const [date,id,tenant,ext,status,txt,enc]=params;
   if(!matchesReviewDispatchReservation(state,tenant,id,ext,txt,JSON.parse(enc)))return [{affectedRows:0}];
   Object.assign(state,{replied:true,reply_status:'GOOGLE_PUBLISHED',reply_date:date});return [{affectedRows:1}];
 };
 const claim=()=>writeReviewDispatchReservation(query,'a','r1','g1','Thanks',identity);
 assert.deepEqual(await Promise.all([claim(),claim()]),[true,false]);
 assert.equal(await finishReviewDispatchReservation(query,'a',{...receipt,identity:{...identity,actionId:'act2'}}),false);
 assert.equal(await finishReviewDispatchReservation(query,'a',receipt),true);
 assert.equal(await finishReviewDispatchReservation(query,'a',receipt),false);
 assert.equal(state.dispatch_identity,encoded);
}

await abgm01();
