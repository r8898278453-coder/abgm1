import assert from 'node:assert/strict';
import {parseResendFreeUsage,quotaBlock,RESEND_FREE_QUOTA as L} from '../server/resendFreeQuotaPolicy';
import {readResendFreeUsage,reserveResendFreeQuota,RESEND_QUOTA_LOCK,type QuotaConnection} from '../server/resendFreeQuota';
const usage=(daily=0,monthly=daily)=>({object:'usage',emails:{daily:{used:daily,sent:daily,received:0,limit:100},monthly:{used:monthly,sent:monthly,received:0,limit:3000}}});
const key='re_mockfixture123',digest='a'.repeat(64),zero={globalDay:0,globalMonth:0,tenantDay:0,tenantMonth:0};
const now=Date.UTC(2026,11,6,0,15);
assert.deepEqual(parseResendFreeUsage(usage()),{daily:0,monthly:0});
const received=usage(70,70);received.emails.daily.sent=60;received.emails.daily.received=10;assert.equal(parseResendFreeUsage(received).daily,70);
assert.throws(()=>parseResendFreeUsage({...usage(),emails:{...usage().emails,daily:{...usage().emails.daily,limit:null}}}),/FREE_PLAN_UNCONFIRMED/);
assert.throws(()=>parseResendFreeUsage(usage(-1)),/FREE_PLAN_UNCONFIRMED/);
assert.throws(()=>parseResendFreeUsage({object:'usage',emails:{}}));
assert.equal(quotaBlock({daily:79,monthly:2399},zero),null);
assert.equal(quotaBlock({daily:80,monthly:80},zero),'RESEND_SHARED_QUOTA_EXHAUSTED');
assert.equal(quotaBlock({daily:0,monthly:2400},zero),'RESEND_SHARED_QUOTA_EXHAUSTED');
assert.equal(quotaBlock({daily:60,monthly:60},{globalDay:20,globalMonth:20,tenantDay:0,tenantMonth:0}),'RESEND_SHARED_QUOTA_EXHAUSTED');
assert.equal(quotaBlock({daily:0,monthly:0},{globalDay:20,globalMonth:20,tenantDay:20,tenantMonth:20}),'RESEND_TENANT_QUOTA_EXHAUSTED');
assert.equal(quotaBlock({daily:0,monthly:0},{globalDay:0,globalMonth:600,tenantDay:0,tenantMonth:600}),'RESEND_TENANT_QUOTA_EXHAUSTED');
assert.throws(()=>quotaBlock({daily:0,monthly:0},{...zero,tenantDay:1}));
let requests=0;
const transport:typeof fetch=async(url,init)=>{requests++;assert.equal(String(url),'https://api.resend.com/usage');assert.equal(init?.method,'GET');assert.equal(init?.redirect,'error');assert.equal(new Headers(init?.headers).get('Authorization'),'Bearer '+key);return new Response(JSON.stringify(usage()),{headers:{'content-type':'application/json'}});};
function fixture(options:{busy?:boolean;prior?:boolean;badLock?:boolean;badCommit?:boolean;counts?:typeof zero;stopAfterUsage?:boolean}={}){
 const calls:string[]=[];let released=false,destroyed=false,rollbacks=0,commits=0,writes=0,scopeReads=0;
 const sql:QuotaConnection={async query(q,params){calls.push(q);if(q.includes('GET_LOCK')){assert.deepEqual(params,[RESEND_QUOTA_LOCK]);return [[{acquired:options.busy?0:1}]];}if(q.includes('RELEASE_LOCK'))return [[{released:1}]];if(q.startsWith('SELECT 1'))return [options.prior?[{present:1}]:[]];if(q.startsWith('SELECT c.id,ac.agency_id')){scopeReads++;return [[{id:'tenant_a',mapped_agency:'fixture_agency',owner_agency:'fixture_agency',agency_stop:null,client_stop:options.stopAfterUsage&&scopeReads===2?JSON.stringify({version:'1',paused:false,channels:['email']}):null,client_type:'json',client_public:0}]];}if(q.startsWith('SELECT id FROM companies'))return [[{id:'tenant_a'}]];if(q.startsWith('SELECT status FROM client_operations'))return [[{status:'ACTIVE'}]];if(q.includes('ownsLock'))return [[{nowMs:String(now),ownsLock:options.badLock?0:1}]];if(q.includes('COUNT(')){assert.deepEqual(params,[now-L.dayMs,'tenant_a',now-L.dayMs,'tenant_a',now-L.monthMs]);return [[options.counts||zero]];}if(q.startsWith('INSERT')){writes++;assert.deepEqual(params,['tenant_a',digest,now]);return [{affectedRows:1}];}throw Error('Unexpected query');},async beginTransaction(){calls.push('BEGIN');},async commit(){commits++;if(options.badCommit)throw Error('lost ACK');},async rollback(){rollbacks++;},release(){released=true;},destroy(){destroyed=true;}};
 return {pool:{getConnection:async()=>sql},counts:()=>({released,destroyed,rollbacks,commits,writes}),calls};
}
async function main(){
 const saved=process.env.RESEND_FREE_QUOTA_CONFIRMED;
 try{
  delete process.env.RESEND_FREE_QUOTA_CONFIRMED;
  let f=fixture();assert.deepEqual(await reserveResendFreeQuota(f.pool,'tenant_a',digest,key,transport),{reserved:false,reason:'RESEND_FREE_QUOTA_NOT_CONFIRMED'});assert.equal(f.calls.length,0);assert.equal(requests,0);
  process.env.RESEND_FREE_QUOTA_CONFIRMED='true';
  f=fixture({busy:true});assert.deepEqual(await reserveResendFreeQuota(f.pool,'tenant_a',digest,key,transport),{reserved:false,reason:'RESEND_QUOTA_BUSY'});assert.equal(requests,0);
  f=fixture({prior:true});assert.deepEqual(await reserveResendFreeQuota(f.pool,'tenant_a',digest,key,transport),{reserved:false,reason:'RESEND_QUOTA_REQUEST_ALREADY_RESERVED'});assert.equal(requests,0);assert.equal(f.counts().writes,0);
  f=fixture();assert.deepEqual(await reserveResendFreeQuota(f.pool,'tenant_a',digest,key,transport),{reserved:true});assert.deepEqual(f.counts(),{released:true,destroyed:false,rollbacks:0,commits:1,writes:1});
  f=fixture({counts:{globalDay:80,globalMonth:80,tenantDay:0,tenantMonth:0}});assert.deepEqual(await reserveResendFreeQuota(f.pool,'tenant_a',digest,key,transport),{reserved:false,reason:'RESEND_SHARED_QUOTA_EXHAUSTED'});assert.equal(f.counts().rollbacks,1);assert.equal(f.counts().writes,0);
  f=fixture({stopAfterUsage:true});assert.deepEqual(await reserveResendFreeQuota(f.pool,'tenant_a',digest,key,transport),{reserved:false,reason:'CHANNEL_EXECUTION_PAUSED'});assert.equal(f.counts().writes,0);assert.equal(f.counts().rollbacks,1);
  f=fixture({badCommit:true});assert.deepEqual(await reserveResendFreeQuota(f.pool,'tenant_a',digest,key,transport),{reserved:false,reason:'RESEND_QUOTA_STORAGE_UNCONFIRMED'});assert.equal(f.counts().writes,1);assert.equal(f.counts().rollbacks,1);
  f=fixture({badLock:true});assert.equal((await reserveResendFreeQuota(f.pool,'tenant_a',digest,key,transport)).reserved,false);assert.equal(f.counts().writes,0);
  f=fixture();assert.deepEqual(await reserveResendFreeQuota(f.pool,'tenant_a',digest,key,async()=>new Response('',{status:429})),{reserved:false,reason:'RESEND_USAGE_OR_FREE_PLAN_UNCONFIRMED'});assert.equal(f.counts().writes,0);
  await assert.rejects(readResendFreeUsage(key,async()=>new Response('x'.repeat(33000),{headers:{'content-type':'application/json'}})));
  console.log('Resend free quota policy and mocked reservation regression passed; no real HTTP or SQL.');
 }finally{if(saved===undefined)delete process.env.RESEND_FREE_QUOTA_CONFIRMED;else process.env.RESEND_FREE_QUOTA_CONFIRMED=saved;}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
