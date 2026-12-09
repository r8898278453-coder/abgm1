import assert from 'node:assert/strict';
import express from 'express';
import {nextMonthPlanDates,createContentDraftPlan} from '../shared/contentPlan';
import {registerContentMutationRoutes,registerContentCollectionRoutes,registerContentHistoryRoutes} from '../server/contentMutationRoutes';
import {createPostSchema} from '../server/validation';
assert.deepEqual(nextMonthPlanDates(Date.parse('2026-12-31T20:00:00Z')),['2027-02-01','2027-02-08','2027-02-15']);
assert.deepEqual(nextMonthPlanDates(Date.parse('2026-12-31T18:00:00Z')),['2027-01-01','2027-01-08','2027-01-15']);
const input={companyId:'B',caption:'Saved fixture',status:'draft',cta:'Ask us',time_slot:'11:00 AM',reel_script:[{scene:'One',visual:'A',audio:'B'}]};const parsed=createPostSchema.parse(input);assert.equal(parsed.cta,'Ask us');assert.equal(parsed.time_slot,'11:00 AM');assert.equal(parsed.reel_script?.length,1);assert.equal(parsed.scheduled_time,undefined);
let writes=0;
const dates=nextMonthPlanDates(Date.parse('2026-11-05T00:00:00Z'));
const partial=await createContentDraftPlan({dates,signal:new AbortController().signal,generate:async(_,i)=>{if(i===1)throw new Error('Unavailable');return 'draft';},save:async()=>{writes++;return true;}});assert.deepEqual(partial.map(row=>row.status),['saved','generation_failed','saved']);assert.equal(writes,2);
const lost=await createContentDraftPlan({dates,signal:new AbortController().signal,generate:async()=> 'draft',save:async()=>false});assert.deepEqual(lost.map(row=>row.status),['save_unconfirmed','not_started','not_started']);
const abort=new AbortController();abort.abort();assert.ok((await createContentDraftPlan({dates,signal:abort.signal,generate:async()=>{throw new Error('must not run');},save:async()=>{throw new Error('must not run');}})).every(row=>row.status==='not_started'));
const app=express();app.use(express.json());let calls=0,fail=false,allow=true,removed=true;
registerContentMutationRoutes(app,{auth:async req=>req.headers.authorization?{id:'actor'} as any:null,company:async id=>id==='missing'?null:'A',access:async()=>({authorized:allow,status:403}),remove:async()=>{calls++;if(fail)throw new Error('private-db-detail');return removed;}});
let collectionWrites=0,historyReads=0;
const auth=async(req:any)=>req.headers.authorization?{id:'actor'} as any:null;
registerContentCollectionRoutes(app,{getAuthUserFromRequest:auth,resolveUserCompanyId:async(_,company)=>company==='B'?{status:403,error:'Denied'}:{status:200,companyId:'A'},getCompanyPosts:async company=>[{id:'post',company_id:company,caption:'Fixture',status:'draft'}] as any,createContentPost:async data=>{collectionWrites++;assert.equal(data.company_id,'A');return {id:'created',...data} as any;}});
registerContentHistoryRoutes(app,{getAuthUserFromRequest:auth,verifyCompanyWorkspaceAccess:async(_,company,op)=>{assert.equal(op,'read');return {authorized:company==='A',status:403,error:'Denied'};},getContentPostCompanyId:async id=>id==='missing'?null:id==='foreign'?'B':'A',getPublishingRecordsByPostId:async(id,company)=>{assert.equal(company,'A');historyReads++;return [{id}] as any;}});
const server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));
try{
 const port=(server.address() as any).port;
 async function del(path:string,status:number,auth=true){const res=await fetch(`http://127.0.0.1:${port}/api/${path}`,{method:'DELETE',headers:auth?{Authorization:'fixture'}:{}});assert.equal(res.status,status);return res.json();}
 const base='http://127.0.0.1:'+port+'/api/';
 const call=async(path:string,status:number,body?:any,authenticated=true)=>{const response=await fetch(base+path,{method:body?'POST':'GET',headers:{...(authenticated?{Authorization:'fixture'}:{}),'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});assert.equal(response.status,status);return response.json();};
 for(const route of ['posts','content-posts']){
   await call(route,401,undefined,false);await call(route+'?companyId=B',403);const data=await call(route+'?company_id=A',200);assert.equal(data.companyId,'A');assert.match(data.posts[0].sourceVersion,/^[a-f0-9]{64}$/);
   await call(route,403,input);const saved=await call(route,201,{...input,companyId:'A'});assert.equal(saved.post.id,'created');assert.match(saved.post.sourceVersion,/^[a-f0-9]{64}$/);
   await call(route+'/missing/publishing-history',404);await call(route+'/foreign/publishing-history',403);assert.deepEqual((await call(route+'/post/publishing-history',200)).records,[{id:'post'}]);
 }
 assert.equal(collectionWrites,2);assert.equal(historyReads,2);
 await del('posts/x',401,false);await del('posts/missing',404);await del('posts/x?companyId=B',403);await del('posts/x?companyId=A&companyId=B',400);allow=false;await del('posts/x?companyId=A',403);allow=true;assert.equal(calls,0);
 assert.equal((await del('content-posts/x?companyId=A',200)).providerDeletion,'NOT_PERFORMED');removed=false;await del('posts/x?companyId=A',409);fail=true;assert.ok(!JSON.stringify(await del('posts/x?companyId=A',503)).includes('private-db-detail'));
 console.log('Content mutations: IST next-month dates, partial draft planning, unconfirmed-save stop, cancellation, field preservation and scoped deletion HTTP contracts passed.');
}finally{await new Promise<void>(resolve=>server.close(()=>resolve()));}
