import assert from 'node:assert/strict';
import express from 'express';
import { registerQueueAdmission, registerJobHistoryRoutes } from '../server/queueRoutes';

const app = express();
app.use(express.json());
const writes: Array<Record<string, unknown>> = [];
let failWrite = false;
let accessChecks = 0;
let resourceChecks = 0;
registerQueueAdmission(app, {
  getAuthUserFromRequest: async req => req.headers.authorization === 'Bearer fixture' ? { id: 'owner' } as any : null,
  verifyCompanyWorkspaceAccess: async (_user, company,operation) => {
    assert.equal(operation,'execute');
    accessChecks++;
    return company === 'owned' ? { authorized: true, status: 200 } : { authorized: false, status: 403, error: 'Forbidden' };
  },
  getPostById: async id => { resourceChecks++; return id === 'own-post' ? { company_id: 'owned' } : id === 'foreign-post' ? { company_id: 'foreign' } : null; },
  getAllLeads: async company => { resourceChecks++; return company === 'owned' ? [{ id: 'own-lead' }] : []; },
  enqueueJob: async options => {
    if (failWrite) throw new Error('private database connection error');
    writes.push(options);
    return { id: 'fixture-job', ...options } as any;
  },
});
let historyReads=0,historyLimit=0;
registerJobHistoryRoutes(app,{
  getAuthUserFromRequest:async req=>req.headers.authorization==='Bearer fixture'?{id:'owner'} as any:null,
  verifyCompanyWorkspaceAccess:async(_,company,operation)=>{assert.equal(operation,'read');return {authorized:company==='owned',status:403,error:'Forbidden'};},
  getJobsByCompany:async(company,limit)=>{assert.equal(company,'owned');historyReads++;historyLimit=limit;return [{id:'existing-job'}] as any;},
  getPendingJobsCount:async company=>{assert.equal(company,'owned');return {pending:1} as any;}
});
const server = app.listen(0, '127.0.0.1');
await new Promise<void>((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
try {
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`;
  async function send(company: string, body: unknown, expected: number, authenticated = true) {
    const response = await fetch(`${base}/api/companies/${company}/jobs`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...(authenticated ? { Authorization: 'Bearer fixture' } : {}) }, body: JSON.stringify(body),
    });
    assert.equal(response.status, expected);
    return response.json();
  }
  await send('owned', { job_type: 'ai_summary' }, 401, false);
  assert.equal(accessChecks, 0);
  await send('foreign', { job_type: 'publishing', payload: { postId: 'own-post' } }, 403);
  assert.equal(resourceChecks, 0);
  for (const body of [
    { job_type: 'unsupported' },
    { job_type: 'publishing', payload: {} },
    { job_type: 'ai_summary', company_id: 'foreign' },
    { job_type: 'ai_summary', requested_by: 'forged-user' },
    { job_type: 'ai_summary', jobType: 'publishing' },
    { job_type: 'ai_summary', scheduled_for: 'tomorrow' },
  ]) await send('owned', body, 400);
  for (const postId of ['foreign-post', 'missing-post']) await send('owned', { job_type: 'publishing', payload: { postId } }, 404);
  await send('owned', { job_type: 'lead_nurture', payload: { leadId: 'foreign-lead' } }, 404);
  assert.equal(writes.length, 0);
  await send('owned', { jobType: 'publishing', payload: { postId: 'own-post' }, idempotencyKey: 'once' }, 201);
  await send('owned', { job_type: 'lead_nurture', payload: { leadId: 'own-lead' } }, 201);
  await send('owned', { job_type: 'ai_summary' }, 201);
  assert.equal(writes.length, 3);
  assert.ok(writes.every(w => w.company_id === 'owned'));
  assert.equal(writes[0].idempotency_key, 'once');
  assert.equal(writes[0].requested_by, 'owner');
  async function history(company:string,status:number,query='',authenticated=true){
    const response=await fetch(base+'/api/companies/'+company+'/jobs'+query,{headers:authenticated?{Authorization:'Bearer fixture'}:{}});
    assert.equal(response.status,status);return response.json();
  }
  await history('owned',401,'',false);await history('foreign',403);assert.equal(historyReads,0);
  const listed=await history('owned',200);assert.equal(historyLimit,50);assert.deepEqual(listed,{success:true,companyId:'owned',pendingCounts:{pending:1},count:1,jobs:[{id:'existing-job'}]});
  await history('owned',200,'?limit=7');assert.equal(historyLimit,7);assert.equal(historyReads,2);
  failWrite = true;
  const failure = await send('owned', { job_type: 'ai_summary' }, 500);
  assert.ok(!JSON.stringify(failure).includes('private'));
  console.log('Queue HTTP admission: authentication, authorization, payload/resource rejection, valid writes and storage error redaction passed.');
} finally {
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}

import {queuedActorAllowed} from '../server/queueActorPolicy';
const actorJob={id:'job',company_id:'owned',job_type:'publishing'};
let queuedRows:any[]=[{actor_id:'actor'}],userRows:any[]=[{id:'actor',is_platform_admin:0}],member='ADMIN',companyRole='ADMIN';
const policySql={query:async(sql:string,params:any[])=>{
 if(sql.includes('job_action_events')){assert.deepEqual(params,['job','owned']);return [queuedRows];}
 if(sql.includes('FROM users'))return [userRows];
 assert.equal(params.at(-1),'owned');return [[{agency_id:'agency',owner_match:0,member_role:member,client_role:companyRole,status:'ACTIVE'}]];
}} as any;
assert.equal(await queuedActorAllowed(policySql,actorJob),true);
member='VIEWER';companyRole='VIEWER';assert.equal(await queuedActorAllowed(policySql,actorJob),false);
member='ADMIN';userRows=[];assert.equal(await queuedActorAllowed(policySql,actorJob),false);
queuedRows=[];assert.equal(await queuedActorAllowed(policySql,actorJob),false);
queuedRows=[{actor_id:null},{actor_id:null}];assert.equal(await queuedActorAllowed(policySql,actorJob),false);
queuedRows=[{actor_id:null}];assert.equal(await queuedActorAllowed(policySql,actorJob),true);
console.log('Queue actor policy: persisted tenant-scoped admission, downgraded/deleted actors, missing/duplicate evidence and explicit system admission checked.');

const extractionJob={...actorJob,job_type:'knowledge_extract'},websiteJob={...actorJob,job_type:'website_import'};
queuedRows=[{actor_id:'actor'}];userRows=[{id:'actor',is_platform_admin:0}];member='STAFF';companyRole='STAFF';
assert.equal(await queuedActorAllowed(policySql,extractionJob),true);
assert.equal(await queuedActorAllowed(policySql,websiteJob),true);
assert.equal(await queuedActorAllowed(policySql,actorJob),false);
member='APPROVER';companyRole='APPROVER';
assert.equal(await queuedActorAllowed(policySql,extractionJob),false);
queuedRows=[{actor_id:null}];assert.equal(await queuedActorAllowed(policySql,extractionJob),false);assert.equal(await queuedActorAllowed(policySql,websiteJob),false);
queuedRows=[{actor_id:'system'}];let systemClients:any[]=[{status:'ACTIVE'}],systemReads=0;
const systemSql={query:async(sql:string,params?:unknown[])=>{
 if(sql.includes('job_action_events'))return [queuedRows];
 if(sql.includes('FROM client_operations')){systemReads++;assert.deepEqual(params,['owned']);assert.match(sql,/a.owner_user_id=c.user_id/);return [systemClients];}
 if(sql.includes('FROM users'))return [[]];
 throw new Error('UNEXPECTED_SYSTEM_QUERY');
}};
assert.equal(await queuedActorAllowed(systemSql,extractionJob),true);
systemClients=[{status:'ARCHIVED'}];assert.equal(await queuedActorAllowed(systemSql,extractionJob),false);
systemClients=[];assert.equal(await queuedActorAllowed(systemSql,extractionJob),false);
systemClients=[{status:'ACTIVE'},{status:'ACTIVE'}];assert.equal(await queuedActorAllowed(systemSql,extractionJob),false);
assert.equal(await queuedActorAllowed(systemSql,websiteJob),false);assert.equal(systemReads,4);
console.log('Knowledge worker role ceilings: write versus execute, anonymous admission rejection, system extraction active ownership mapping and no system website bypass passed.');
