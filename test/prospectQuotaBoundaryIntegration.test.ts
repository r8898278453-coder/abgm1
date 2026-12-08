import assert from 'node:assert/strict';
import {runSingleSendBoundary} from '../server/prospectEmailSingleSend';
import {reserveResendFreeQuota,RESEND_QUOTA_LOCK,type QuotaConnection} from '../server/resendFreeQuota';
import {RESEND_FREE_QUOTA as limits} from '../server/resendFreeQuotaPolicy';

// Stateful in-memory SQL protocol fixture. This checks composition of the real
// quota and send-boundary helpers; it does not assert MariaDB semantics.
const now=Date.UTC(2026,11,6),company='fixture_tenant',apiKey='re_fixtureonly123';
const key=(n:number)=>n.toString(16).padStart(64,'0');
const saved=process.env.RESEND_FREE_QUOTA_CONFIRMED;
const rows=new Map<string,{company:string;time:number}>();
let lock=false,lostAck=false,usageRequests=0,sends=0,providerUnknown=false;
let enabled=true,current=true,stopOnCommit=false;
const reasons:string[]=[];
const transport:typeof fetch=async(url,init)=>{
 assert.equal(String(url),'https://api.resend.com/usage');assert.equal(init?.method,'GET');usageRequests++;
 return Response.json({object:'usage',emails:{daily:{used:0,sent:0,received:0,limit:100},monthly:{used:0,sent:0,received:0,limit:3000}}});
};
const pool={getConnection:async():Promise<QuotaConnection>=>{
 let owns=false,transaction=false,pending:{key:string;company:string;time:number}|undefined;
 const conn:QuotaConnection={
  async query(q,params=[]){
   if(q.includes('GET_LOCK')){assert.equal(params[0],RESEND_QUOTA_LOCK);if(lock)return [[{acquired:0}]];lock=owns=true;return [[{acquired:1}]];}
   if(q.includes('RELEASE_LOCK')){assert.ok(owns);lock=owns=false;return [[{released:1}]];}
   assert.ok(owns);
   if(q.startsWith('SELECT 1'))return [rows.has(`${params[0]}:${params[1]}`)?[{present:1}]:[]];
   if(q.startsWith('SELECT c.id,ac.agency_id')){assert.deepEqual(params,[company]);return [[{id:company,mapped_agency:'fixture_agency',owner_agency:'fixture_agency',client_stop:null,agency_stop:null}]];}
   if(q.startsWith('SELECT id FROM companies')){assert.ok(transaction);assert.deepEqual(params,[company]);return [[{id:company}]];}
   if(q.startsWith('SELECT status FROM client_operations')){assert.ok(transaction);assert.deepEqual(params,[company]);return [[{status:'ACTIVE'}]];}
   if(q.includes('ownsLock'))return [[{nowMs:String(now),ownsLock:1}]];
   if(q.includes('COUNT(')){assert.ok(transaction);assert.deepEqual(params,[now-limits.dayMs,company,now-limits.dayMs,company,now-limits.monthMs]);const a=[...rows.values()];const m=a.filter(r=>r.time>=now-limits.monthMs),d=m.filter(r=>r.time>=now-limits.dayMs);return [[{globalDay:d.length,globalMonth:m.length,tenantDay:d.filter(r=>r.company===company).length,tenantMonth:m.filter(r=>r.company===company).length}]];}
   if(q.startsWith('INSERT')){assert.ok(transaction);assert.equal(params[0],company);assert.equal(params[2],now);const k=`${params[0]}:${params[1]}`;assert.ok(!rows.has(k));pending={key:k,company:params[0],time:params[2]};return [{affectedRows:1}];}
   throw Error('Unexpected SQL');
  },
  async beginTransaction(){assert.ok(owns);transaction=true;},
  async commit(){assert.ok(transaction&&pending);rows.set(pending.key,{company:pending.company,time:pending.time});pending=undefined;transaction=false;if(stopOnCommit)enabled=false;if(lostAck){lostAck=false;throw Error('fixture commit acknowledgement lost');}},
  async rollback(){pending=undefined;transaction=false;},
  release(){assert.ok(!owns&&!transaction);},destroy(){if(owns)lock=false;owns=false;transaction=false;}
 };return conn;
}};
async function attempt(n:number){return runSingleSendBoundary({enabled:()=>enabled,inspect:async()=>current?{apiKey}:null,reserve:s=>reserveResendFreeQuota(pool,company,key(n),s.apiKey,transport),finalize:async()=>current,send:async()=>{sends++;if(providerUnknown)throw Error('fixture ambiguous I/O');return {success:true,messageId:'fixture-acceptance'};},blocked:async reason=>{reasons.push(reason);}});}
try{
 delete process.env.RESEND_FREE_QUOTA_CONFIRMED;
 assert.equal((await attempt(1)).status,'PAUSED');assert.equal(sends,0);assert.equal(usageRequests,0);assert.equal(rows.size,0);
 process.env.RESEND_FREE_QUOTA_CONFIRMED='true';
 assert.equal((await attempt(1)).success,true);assert.equal(sends,1);assert.equal(rows.size,1);
 assert.equal((await attempt(1)).status,'PAUSED');assert.equal(reasons.at(-1),'RESEND_QUOTA_REQUEST_ALREADY_RESERVED');assert.equal(sends,1);assert.equal(usageRequests,1);
 lostAck=true;assert.equal((await attempt(2)).status,'PAUSED');assert.equal(reasons.at(-1),'RESEND_QUOTA_STORAGE_UNCONFIRMED');assert.equal(rows.size,2);assert.equal(sends,1);
 assert.equal((await attempt(2)).status,'PAUSED');assert.equal(reasons.at(-1),'RESEND_QUOTA_REQUEST_ALREADY_RESERVED');assert.equal(sends,1);
 stopOnCommit=true;assert.equal((await attempt(3)).status,'PAUSED');assert.equal(reasons.at(-1),'PROSPECT_SEND_CONTEXT_CHANGED');assert.equal(rows.size,3);assert.equal(sends,1);
 stopOnCommit=false;enabled=true;assert.equal((await attempt(3)).status,'PAUSED');assert.equal(sends,1);
 providerUnknown=true;assert.equal((await attempt(4)).status,'UNKNOWN');assert.equal(sends,2);assert.equal(rows.size,4);
 providerUnknown=false;assert.equal((await attempt(4)).status,'PAUSED');assert.equal(sends,2);
 current=false;assert.equal((await attempt(5)).status,'PAUSED');assert.equal(rows.size,4);current=true;
 for(let n=5;n<=limits.tenantDay;n++)assert.equal((await attempt(n)).success,true);
 assert.equal(rows.size,limits.tenantDay);assert.equal(sends,limits.tenantDay-2);
 assert.equal((await attempt(limits.tenantDay+1)).status,'PAUSED');assert.equal(reasons.at(-1),'RESEND_TENANT_QUOTA_EXHAUSTED');assert.equal(rows.size,limits.tenantDay);assert.equal(sends,limits.tenantDay-2);
 assert.equal(lock,false);
 console.log('Quota + single-send composition: default-off, replay, lost ACK, stop after commit, ambiguous provider result, stale context, tenant cap passed (stateful SQL/HTTP fixtures only).');
}finally{if(saved===undefined)delete process.env.RESEND_FREE_QUOTA_CONFIRMED;else process.env.RESEND_FREE_QUOTA_CONFIRMED=saved;}
