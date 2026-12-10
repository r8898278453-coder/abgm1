import {queuedActorAllowed} from '../../server/queueActorPolicy';
import {executeJob} from '../../server/jobQueueService';
import {claimMetaCampaignWrite,verifyMetaCampaignClaim} from '../../server/metaAdsControl';
import {dispatchManualTelegram} from '../../server/telegramManualIntents';
import {scopedExecutionBlockFromPool} from '../../server/scopedExecutionStop';
import {dispatchMessageIntent} from '../../server/messageDispatchIntents';
import {registerDailyWorkReport} from '../../server/dailyWorkReportRoutes';
import {readDailyWorkReport} from '../../server/dailyWorkReport';
import {createGrowthRecord} from '../../server/growthOperations';
import {platformDayBounds} from '../../shared/dailyWorkReport';
import {clientActiveForExecution} from '../../server/clientActivity';import {sendTenantTelegramAttempt} from '../../server/tenantNotifications';import {changeMetaCampaignStatus} from '../../server/metaAdsControl';
import assert from 'node:assert/strict';import crypto from 'node:crypto';import express from 'express';import {registerAgencyRoutes} from '../../server/agencyRoutes';import {agencyClientAccess,clientArchived,attachOwnerAgency} from '../../server/agencyPolicy';import {generateAuthToken,getAuthUserFromRequest,verifyAuthToken} from '../../server/auth';import {registerSessionRoutes} from '../../server/sessionRoutes';import {reserveSecurityLimit,isSessionRevoked} from '../../server/securityStore';
if(process.env.ABGM1_LOCAL_SQL_TESTS!=='1'||process.env.DB_HOST!=='127.0.0.1'||!process.env.DB_NAME?.startsWith('abgm1_test_')||!process.env.LOCAL_SQL_CONTAINER_ID)throw new Error('Disposable SQL identity required');
const db=await import('../../server/db'),pool=await db.getDbPool();assert.ok(pool);const prefix='agency_'+crypto.randomBytes(7).toString('hex'),users:any={},tokens:Record<string,string>={},companies:string[]=[],agencies:string[]=[];let stage='identity',writeFault=false;
const faultPool=new Proxy(pool,{get(target,key){if(key==='getConnection')return async()=>{const c=await target.getConnection();return new Proxy(c,{get(t,k){if(k==='query')return async(sql:string,args:any[])=>{if(sql.startsWith('INSERT INTO autonomous_audit_logs'))throw new Error('private audit fault');return t.query(sql,args);};const v=Reflect.get(t,k);return typeof v==='function'?v.bind(t):v;}});};const v=Reflect.get(target,key);return typeof v==='function'?v.bind(target):v;}});
const app=express();app.use(express.json());registerAgencyRoutes(app,{auth:getAuthUserFromRequest,pool:async()=>writeFault?faultPool:pool});registerSessionRoutes(app,{auth:getAuthUserFromRequest,token:verifyAuthToken,pool:async()=>pool});registerDailyWorkReport(app,{getAuthUserFromRequest,verifyCompanyWorkspaceAccess:(user,company)=>agencyClientAccess(pool,user,company,'read'),read:(company,date)=>readDailyWorkReport(pool,company,date)});const server=app.listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));const origin=`http://127.0.0.1:${(server.address() as any).port}`;
const call=async(actor:string|null,path:string,status:number,body?:any,method=body?'POST':'GET')=>{const response=await fetch(origin+path,{method,headers:{'Content-Type':'application/json',...(actor?{Authorization:'Bearer '+tokens[actor]}:{})},...(body?{body:JSON.stringify(body)}:{})});assert.equal(response.status,status,`${method} ${path}`);return response.json();};
try{
 const [identity]:any=await pool.query('SELECT @@hostname hostname');assert.equal(identity[0].hostname,process.env.LOCAL_SQL_CONTAINER_ID);
 for(const name of['owner','foreign','staff','approver','viewer']){const id=prefix+'_'+name;await pool.query("INSERT INTO users(id,email,password_hash,salt,full_name) VALUES (?,?,?,'fixture-salt','Fixture')",[id,id+'@example.invalid','fixture-hash']);users[name]=await db.findUserById(id);tokens[name]=generateAuthToken(users[name]);}
 for(const [name,owner]of [['a','owner'],['b','owner'],['c','foreign']]){const company=await db.createCompany({id:prefix+'_'+name,user_id:users[owner].id,name:'Client '+name,category:name==='a'?'Dental clinic':name==='b'?'Manufacturing':'Fixture',city:'Pune'});companies.push(company.id);}
 const [a,b,c]=companies,base=`/api/companies/${a}`;await call(null,'/api/agencies',401);const owned=await call('owner','/api/agencies',200);assert.equal(owned.agencies.length,1);const agency=owned.agencies[0].id;agencies.push(agency);const foreign=(await call('foreign','/api/agencies',200)).agencies[0].id;agencies.push(foreign);

 stage='agency-name';assert.equal(owned.agencies[0].canManage,true);await call('foreign',`/api/agencies/${agency}`,403,{expectedName:'Agency',name:'Foreign'},'PUT');await call('owner',`/api/agencies/${agency}`,400,{expectedName:'Agency',name:'  '},'PUT');writeFault=true;await call('owner',`/api/agencies/${agency}`,503,{expectedName:'Agency',name:'Rollback'},'PUT');writeFault=false;assert.equal((await call('owner','/api/agencies',200)).agencies[0].name,'Agency');await call('owner',`/api/agencies/${agency}`,200,{expectedName:'Agency',name:'Expert Agency'},'PUT');await call('owner',`/api/agencies/${agency}`,409,{expectedName:'Agency',name:'Stale'},'PUT');
 const names=await Promise.all(Array.from({length:8},async(_,i)=>{const response=await fetch(origin+`/api/agencies/${agency}`,{method:'PUT',headers:{Authorization:'Bearer '+tokens.owner,'Content-Type':'application/json'},body:JSON.stringify({expectedName:'Expert Agency',name:'Expert '+i})});await response.json();return response.status;}));assert.equal(names.filter(s=>s===200).length,1);assert.equal(names.filter(s=>s===409).length,7);
 stage='scoped-execution-stops';
 const stopPath='/api/agencies/'+agency+'/execution-stop',clientStopPath=base+'/execution-stop';
 const defaultStop={version:'0',paused:false,channels:[]};
 assert.deepEqual((await call('owner',stopPath,200)).stop,defaultStop);
 await call('foreign',stopPath,403);await call('foreign',clientStopPath,403);
 await call('owner',stopPath,200,{expectedVersion:'0',paused:true,channels:[]},'PUT');
 assert.equal(await scopedExecutionBlockFromPool(pool,a,['email']),'AGENCY_EXECUTION_PAUSED');assert.equal(await scopedExecutionBlockFromPool(pool,b,['telegram']),'AGENCY_EXECUTION_PAUSED');assert.equal(await scopedExecutionBlockFromPool(pool,c,['email']),null);
 let blockedAds=0;const blockedAdsResult=await changeMetaCampaignStatus(a,{externalCampaignId:'456',status:'ACTIVE',adjustmentType:'status_change'},{company_id:a,provider:'meta_ads',status:'connected',credentials:{accessToken:'synthetic',adAccountId:'act_123'}},async()=>{blockedAds++;return new Response('{}');},async()=>true);assert.equal(blockedAdsResult.status,'PAUSED');assert.equal(blockedAds,0);
 let stoppedSends=0;
 const stopped=await dispatchMessageIntent(pool,a,crypto.randomBytes(32).toString('hex'),{kind:'tenant-sales-email'},async()=>{stoppedSends++;return{success:true,messageId:'forbidden'};},users.owner.id);assert.equal(stopped.status,'PAUSED');assert.equal(stoppedSends,0);
 let stoppedBudget=0,stoppedTelegram=0;
 const telegram=await dispatchManualTelegram(pool,users.owner,a,crypto.randomBytes(32).toString('hex'),'Fixture message',{integrations:async()=>[{id:'fixture-bot',company_id:a,provider:'telegram_bot',status:'connected',credentials:{botToken:'123:fixture-token',chatId:'456'}}],budget:async()=>{stoppedBudget++;},send:async()=>{stoppedTelegram++;return{state:'API_ACCEPTED',providerId:'1',reason:null};}});
 assert.equal(telegram.intent.state,'PAUSED');assert.equal(stoppedBudget,0);assert.equal(stoppedTelegram,0);
 await call('owner',stopPath,409,{expectedVersion:'0',paused:false,channels:[]},'PUT');
 await call('owner',stopPath,200,{expectedVersion:'1',paused:false,channels:['google']},'PUT');
 await call('owner',clientStopPath,200,{expectedVersion:'0',paused:false,channels:['email']},'PUT');
 assert.equal(await scopedExecutionBlockFromPool(pool,a,['email']),'CHANNEL_EXECUTION_PAUSED');assert.equal(await scopedExecutionBlockFromPool(pool,b,['email']),null);assert.equal(await scopedExecutionBlockFromPool(pool,b,['google']),'CHANNEL_EXECUTION_PAUSED');
 writeFault=true;await call('owner',clientStopPath,503,{expectedVersion:'1',paused:true,channels:[]},'PUT');writeFault=false;assert.equal((await call('owner',clientStopPath,200)).stop.version,'1');
 await call('owner',clientStopPath,200,{expectedVersion:'1',paused:true,channels:[]},'PUT');assert.equal(await scopedExecutionBlockFromPool(pool,a,['telegram']),'CLIENT_EXECUTION_PAUSED');
 await call('owner',clientStopPath,200,{expectedVersion:'2',paused:false,channels:[]},'PUT');await call('owner',stopPath,200,{expectedVersion:'2',paused:false,channels:[]},'PUT');assert.equal(await scopedExecutionBlockFromPool(pool,a,['email']),null);
 const [privateStops]:any=await pool.query("SELECT is_public,setting_type FROM system_settings WHERE setting_key IN (?,?)",['execution-stop:v1:agency:'+agency,'execution-stop:v1:client:'+a]);assert.equal(privateStops.length,2);assert.ok(privateStops.every((r:any)=>Number(r.is_public)===0&&r.setting_type==='json'));
 console.log('Scoped stops SQL/HTTP: agency and client/channel isolation, role checks, version conflict, dispatch suppression, atomic rollback and private storage passed.');
 stage='campaign-write-ledger';
 const campaignCommand={externalCampaignId:'456',status:'PAUSED',adjustmentType:'status_change'};
 const campaignIntegration={company_id:a,provider:'meta_ads',status:'connected',credentials:{accessToken:'private-fixture-token',adAccountId:'act_123'}};
 const action=await db.createAutonomousAction({company_id:a,action_type:'adjust_campaign',payload:campaignCommand} as any);
 const [[oldAutopilot]]:any=await pool.query('SELECT autopilot_enabled FROM companies WHERE id=?',[a]);
 await pool.query('UPDATE companies SET autopilot_enabled=1 WHERE id=?',[a]);
 try{
  await db.updateAutonomousAction(action.id,{approval_status:'approved',execution_state:'executing'});
  const contenders=await Promise.all(Array.from({length:8},()=>claimMetaCampaignWrite(pool,a,action.id,campaignCommand,campaignIntegration,users.owner.id)));
  assert.equal(contenders.filter(Boolean).length,1);
  const saved=await db.getAutonomousActionById(action.id);assert.equal(saved?.provider_response.kind,'AUTONOMOUS_META_CAMPAIGN_STATUS');
  const [audit]:any=await pool.query("SELECT details FROM autonomous_audit_logs WHERE company_id=? AND action_id=? AND event_type='CAMPAIGN_STATUS_WRITE_CLAIMED'",[a,action.id]);assert.equal(audit.length,1);assert.deepEqual(JSON.parse(audit[0].details),saved?.provider_response);assert.ok(!JSON.stringify(audit).includes('private-fixture-token'));
  let reads=0;const observed=await verifyMetaCampaignClaim(a,action.id,campaignCommand,campaignIntegration,saved?.provider_response,async(_url,init)=>{reads++;assert.notEqual(init?.method,'POST');return Response.json({id:'456',account_id:'123',configured_status:'PAUSED'});});assert.equal(observed?.verified,true);assert.equal(reads,1);
  assert.equal(await claimMetaCampaignWrite(pool,a,action.id,campaignCommand,campaignIntegration,users.owner.id),false);
 }finally{await pool.query('DELETE FROM autonomous_audit_logs WHERE company_id=? AND action_id=?',[a,action.id]);await pool.query('DELETE FROM autonomous_actions WHERE id=?',[action.id]);await pool.query('UPDATE companies SET autopilot_enabled=? WHERE id=?',[oldAutopilot.autopilot_enabled,a]);}
 console.log('Campaign ledger SQL: eight contenders one write marker, exact redacted audit, read-only recovery and no second admission.');
 stage='owner-backfill';const replay=await pool.getConnection();try{await replay.beginTransaction();await attachOwnerAgency(replay,a,users.owner.id);await attachOwnerAgency(replay,a,users.owner.id);await replay.commit();}finally{replay.release();}assert.equal((await call('owner','/api/agencies',200)).agencies.length,1);assert.equal((await db.getUserCompanies(users.owner.id)).length,2);
 stage='parallel-owner-map';const extra=await Promise.all(Array.from({length:8},(_,i)=>db.createCompany({id:prefix+'_parallel_'+i,user_id:users.owner.id,name:'Parallel client',category:'Fixture',city:'Pune'})));companies.push(...extra.map(row=>row.id));assert.equal((await call('owner','/api/agencies',200)).agencies.length,1);
 stage='membership';for(const [name,role]of [['staff','STAFF'],['approver','APPROVER'],['viewer','VIEWER']])await call('owner',`/api/agencies/${agency}/members`,200,{userId:users[name].id,role},'PUT');await call('foreign',`/api/agencies/${agency}/members`,403,{userId:users.foreign.id,role:'ADMIN'},'PUT');await call('owner',`/api/agencies/${agency}/members`,400,{userId:users.staff.id,role:'OWNER'},'PUT');await call('owner',`/api/agencies/${agency}/members`,409,{userId:users.owner.id.toUpperCase(),role:'VIEWER'},'PUT');await call('owner',`/api/agencies/${agency}/members/${users.owner.id.toUpperCase()}`,409,undefined,'DELETE');
 for(const [name,role]of [['staff','STAFF'],['approver','APPROVER'],['viewer','VIEWER']])await call('owner',base+'/assignments',200,{userId:users[name].id,role},'PUT');await call('owner',base+'/assignments',403,{userId:users.viewer.id,role:'ADMIN'},'PUT');

 stage='role and empty-client isolation';
 const emptyClient = companies[3];
 for (const actor of ['staff','approver','viewer']) {
   await call(actor, '/api/companies/'+b+'/locations', 403);
   await call(actor, '/api/companies/'+emptyClient+'/locations', 403);
 }
 for (const company of [a,b,emptyClient]) {
   const response = await call('owner', '/api/companies/'+company+'/locations', 200);
   assert.deepEqual(response.locations, []);
   await call('foreign', '/api/companies/'+company+'/locations', 403);
 }
 await call('owner', '/api/companies/'+c+'/locations', 403);

 stage='daily report accountability';
 const reportDate = '2026-11-15';
 const {start} = platformDayBounds(reportDate);
 for (const company of [a,b,b]) {
   await createGrowthRecord(pool,users.owner,company,{
     requestKey:crypto.randomBytes(32).toString('hex'),
     kind:'COST',
     input:{experimentId:null,amountMinor:500,currency:'INR',category:'TOOLS',sourceReference:'Fixture cost evidence',note:'Private test declaration'},
   });
 }
 await pool.query(
   "UPDATE autonomous_audit_logs SET timestamp=FROM_UNIXTIME(?) WHERE company_id IN (?,?) AND event_type = 'AGENCY_SALES_GROWTH_CREATED'",
   [start/1000,a,b],
 );
 const workReport = (company:string) => '/api/companies/'+company+'/daily-work-report?date='+reportDate;
 for (const [company,expected] of [[a,1],[b,2],[emptyClient,0]] as const) {
   const {report}=await call('owner',workReport(company),200);
   assert.equal(report.activity.growthCostsRecorded,expected);
   assert.equal(report.timeZone,'Asia/Kolkata');
   assert.equal(report.date,reportDate);
   assert.ok(!JSON.stringify(report).includes('Private test declaration'));
   if (company===emptyClient) {
     assert.ok(Object.values(report.activity).every(count=>count===0));
     const expectedSelection=new Set(['notificationWorkspaceActive','notificationTelegramMissing','digestPolicyMissing','reviewPolicyMissing','criticalPolicyMissing']);
     for(const [key,count] of Object.entries(report.backlog))assert.equal(count,expectedSelection.has(key)?1:0,key);
   }
 }
 assert.equal((await call('viewer',workReport(a),200)).report.activity.growthCostsRecorded,1);
 await call('viewer',workReport(b),403);
 await call('viewer',workReport(emptyClient),403);
 await call('foreign',workReport(a),403);

 stage='google review sync';
 const observations=[
   {review_id:'fixture-place-review-one',author_name:'Same author',text:'Same first fifty characters with a deliberately similar prefix. The first body.',rating:5,time:1700000000},
   {review_id:'fixture-place-review-two',author_name:'Same author',text:'Same first fifty characters with a deliberately similar prefix. The second body.',time:1700000000},
 ];
 const reviewCounts=await Promise.all(Array.from({length:8},()=>db.syncGoogleReviewsToDatabase(a,observations)));
 assert.equal(reviewCounts.reduce((total,count)=>total+count,0),2);
 assert.equal(await db.syncGoogleReviewsToDatabase(a,[{...observations[0],text:'Changed provider text'}]),0);
 assert.equal(await db.syncGoogleReviewsToDatabase(b,[observations[0]]),1);
 const syncedReviews=await db.getCompanyReviews(a);
 assert.equal(syncedReviews.length,2);
 assert.equal(syncedReviews.find(review=>review.content.endsWith('second body.'))?.rating,null);
 assert.ok(syncedReviews.every(review=>review.external_review_id?.startsWith('places:')&&review.retrieved_at));
 assert.equal((await db.getCompanyReviews(b)).length,1);

 stage='assignment-management';assert.equal((await call('owner',base+'/assignments',200)).assignments.length,3);await call('staff',base+'/assignments',403);await call('foreign',base+'/assignments',403);await call('foreign',base+'/assignments/'+users.viewer.id,403,undefined,'DELETE');writeFault=true;await call('owner',base+'/assignments/'+users.viewer.id,503,undefined,'DELETE');writeFault=false;assert.equal((await agencyClientAccess(pool,users.viewer,a,'read')).authorized,true);await call('owner',base+'/assignments/'+users.viewer.id,200,undefined,'DELETE');assert.equal((await agencyClientAccess(pool,users.viewer,a,'read')).authorized,false);assert.equal((await call('owner',`/api/agencies/${agency}/members`,200)).members.some((r:any)=>r.user_id===users.viewer.id),true);await call('owner',base+'/assignments/'+users.viewer.id,404,undefined,'DELETE');await call('owner',base+'/assignments',200,{userId:users.viewer.id,role:'VIEWER'},'PUT');
 stage='bounded-role-change';await call('owner',base+'/assignments',200,{userId:users.staff.id,role:'VIEWER'},'PUT');await call('owner',`/api/agencies/${agency}/members`,200,{userId:users.staff.id,role:'STAFF'},'PUT');assert.equal((await agencyClientAccess(pool,users.staff,a,'write')).authorized,false);await call('owner',base+'/assignments',200,{userId:users.staff.id,role:'STAFF'},'PUT');await call('owner',`/api/agencies/${agency}/members`,200,{userId:users.staff.id,role:'APPROVER'},'PUT');assert.equal((await agencyClientAccess(pool,users.staff,a,'approve')).authorized,false);assert.equal((await agencyClientAccess(pool,users.staff,a,'read')).authorized,true);await call('owner',`/api/agencies/${agency}/members`,200,{userId:users.staff.id,role:'STAFF'},'PUT');await call('owner',base+'/assignments',200,{userId:users.staff.id,role:'STAFF'},'PUT');
 stage='client-permissions';assert.equal((await agencyClientAccess(pool,users.staff,a,'write')).authorized,true);assert.equal((await agencyClientAccess(pool,users.staff,a,'approve')).authorized,false);assert.equal((await agencyClientAccess(pool,users.approver,a,'approve')).authorized,true);assert.equal((await agencyClientAccess(pool,users.approver,a,'execute')).authorized,false);assert.equal((await agencyClientAccess(pool,users.viewer,a,'read')).authorized,true);assert.equal((await agencyClientAccess(pool,users.viewer,a,'write')).authorized,false);assert.equal((await agencyClientAccess(pool,users.staff,b,'read')).authorized,false);assert.equal((await agencyClientAccess(pool,users.owner,c,'read')).authorized,false);assert.equal((await db.getUserCompanies(users.staff.id)).length,1);
 stage='queued-actor-revocation';
 {
  const job=await db.enqueueJob({company_id:a,job_type:'ai_summary',payload:{},requested_by:users.staff.id});
  try{
   await pool.query("UPDATE agency_memberships SET role='ADMIN' WHERE agency_id=? AND user_id=?",[agency,users.staff.id]);
   assert.equal(await queuedActorAllowed(pool,job),true);
   await pool.query("UPDATE agency_memberships SET role='STAFF' WHERE agency_id=? AND user_id=?",[agency,users.staff.id]);
   assert.equal(await queuedActorAllowed(pool,job),false);
   assert.equal(await queuedActorAllowed(pool,{...job,company_id:c}),false);
   const result=await executeJob(job);assert.equal(result.status,'FAILED');assert.equal(result.error,'QUEUE_ACTOR_REVOKED');
   const settled=await db.getJobById(job.id);assert.equal(settled?.status,'FAILED');assert.equal(settled?.result,null);
  }finally{
   await pool.query("UPDATE agency_memberships SET role='STAFF' WHERE agency_id=? AND user_id=?",[agency,users.staff.id]);
   await pool.query('DELETE o FROM job_action_outbox o JOIN job_action_events e ON e.id=o.event_id WHERE e.job_id=?',[job.id]);
   await pool.query('DELETE FROM job_action_events WHERE job_id=?',[job.id]);
   await pool.query('DELETE FROM job_action_runs WHERE job_id=?',[job.id]);
   await pool.query('DELETE FROM job_queue WHERE id=?',[job.id]);
  }
 }
 stage='foreign-owner-map';await pool.query('UPDATE agency_clients SET agency_id=? WHERE company_id=?',[foreign,a]);assert.equal((await agencyClientAccess(pool,users.foreign,a,'read')).authorized,false);await call('foreign',base+'/assignments',503,{userId:users.foreign.id,role:'VIEWER'},'PUT');assert.ok(!(await db.getUserCompanies(users.foreign.id)).some(row=>row.id===a));await pool.query('UPDATE agency_clients SET agency_id=? WHERE company_id=?',[agency,a]);
 stage='locations';const location=await call('owner',base+'/locations',201,{name:'Branch one',address:null,city:null,latitude:null,longitude:null});const places=await call('viewer',base+'/locations',200);assert.equal(places.locations.length,1);assert.equal(places.locations[0].city,null);assert.equal(places.locations[0].latitude,null);await call('viewer',base+'/locations',403,{name:'Denied',address:null,city:null,latitude:null,longitude:null});await call('owner',base+'/locations',400,{name:'Bad',address:null,city:null,latitude:18,longitude:null});await call('foreign',base+'/locations',403);await call('owner',base+'/locations/'+location.id,409,{expectedVersion:'1'},'DELETE');
 const editPath=base+'/locations/'+location.id,edit={expectedVersion:'0',name:'Updated branch',address:'Real address',city:null,latitude:18.52,longitude:73.85};await call('viewer',editPath,403,edit,'PUT');await call('foreign',editPath,403,edit,'PUT');await call('owner',editPath,400,{...edit,longitude:null},'PUT');writeFault=true;await call('owner',editPath,503,edit,'PUT');writeFault=false;assert.equal((await call('owner',base+'/locations',200)).locations[0].version,'0');const edited=await call('owner',editPath,200,edit,'PUT');assert.equal(edited.version,'1');await call('owner',editPath,409,edit,'PUT');const editedRows=(await call('viewer',base+'/locations',200)).locations;assert.equal(editedRows[0].name,'Updated branch');assert.equal(editedRows[0].city,null);assert.equal(Number(editedRows[0].latitude),18.52);
 const edits=await Promise.all(Array.from({length:8},async(_,i)=>{const response=await fetch(origin+editPath,{method:'PUT',headers:{Authorization:'Bearer '+tokens.owner,'Content-Type':'application/json'},body:JSON.stringify({...edit,expectedVersion:'1',name:'Concurrent '+i})});await response.json();return response.status;}));assert.equal(edits.filter(s=>s===200).length,1);assert.equal(edits.filter(s=>s===409).length,7);await call('owner',editPath,409,{expectedVersion:'1'},'DELETE');await call('owner',editPath,200,{expectedVersion:'2'},'DELETE');

 stage='operations-cas';const settings=await call('owner',base+'/operations',200);assert.equal(settings.operations.timeZone,'Asia/Kolkata');assert.equal(settings.canManage,true);assert.equal((await call('viewer',base+'/operations',200)).canManage,false);await call('viewer',base+'/operations',403,{expectedVersion:'0',status:'ARCHIVED',pack:'b2b',locale:'en-IN',dailyActionLimit:5},'PUT');await pool.query('UPDATE companies SET autopilot_enabled=1 WHERE id=?',[a]);writeFault=true;await call('owner',base+'/operations',503,{expectedVersion:'0',status:'ARCHIVED',pack:'b2b',locale:'en-IN',dailyActionLimit:5},'PUT');writeFault=false;assert.equal((await db.getCompanyById(a))!.autopilot_enabled,1);assert.equal((await call('owner',base+'/operations',200)).operations.version,'0');await call('owner',base+'/operations',200,{expectedVersion:'0',status:'ARCHIVED',pack:'b2b',locale:'en-IN',dailyActionLimit:5},'PUT');assert.equal(await clientArchived(pool,a),true);assert.equal(await clientActiveForExecution(a,pool),false);let providerWrites=0;const blockedTransport:typeof fetch=async()=>{providerWrites++;return new Response('{}');};assert.equal((await sendTenantTelegramAttempt(a,'Synthetic archived alert',{getCompanyIntegration:async()=>({company_id:a,provider:'telegram_bot',status:'connected',credentials:{botToken:'123:synthetic',chatId:'456'}}),fetch:blockedTransport})).state,'PAUSED');assert.equal((await changeMetaCampaignStatus(a,{externalCampaignId:'456',status:'PAUSED',adjustmentType:'status_change'},{company_id:a,provider:'meta_ads',status:'connected',credentials:{accessToken:'synthetic',adAccountId:'act_123'}},blockedTransport)).status,'PAUSED');assert.equal(providerWrites,0);assert.equal((await agencyClientAccess(pool,users.owner,a,'write')).status,409);assert.equal((await db.getCompanyById(a))!.autopilot_enabled,0);await call('owner',base+'/operations',409,{expectedVersion:'0',status:'ACTIVE',pack:'product',locale:'hi-IN',dailyActionLimit:0},'PUT');await call('owner',base+'/operations',200,{expectedVersion:'1',status:'ACTIVE',pack:'product',locale:'hi-IN',dailyActionLimit:0},'PUT');assert.equal(await clientArchived(pool,a),false);assert.equal(await clientActiveForExecution(a,pool),true);assert.equal((await db.getCompanyById(a))!.autopilot_enabled,0);
 stage='operations-concurrency';const contenders=await Promise.all(Array.from({length:8},async()=>{const response=await fetch(origin+base+'/operations',{method:'PUT',headers:{Authorization:'Bearer '+tokens.owner,'Content-Type':'application/json'},body:JSON.stringify({expectedVersion:'2',status:'ACTIVE',pack:'product',locale:'hi-IN',dailyActionLimit:5})});await response.json();return response.status;}));assert.equal(contenders.filter(s=>s===200).length,1);assert.equal(contenders.filter(s=>s===409).length,7);
 stage='membership-downgrade';await call('owner',`/api/agencies/${agency}/members`,200,{userId:users.staff.id,role:'VIEWER'},'PUT');assert.equal((await agencyClientAccess(pool,users.staff,a,'write')).authorized,false);await call('owner',`/api/agencies/${agency}/members/${users.staff.id}`,200,undefined,'DELETE');assert.equal((await agencyClientAccess(pool,users.staff,a,'read')).authorized,false);
 stage='owner-review-sync';
 const gbpCredentials={accountId:'accounts/123',locationId:'locations/456',oauthToken:'fixture-token'};
 const storedCredentials=JSON.stringify(db.encryptCredentialsObject(gbpCredentials));
 await pool.query("INSERT INTO company_integrations(id,company_id,provider,status,credentials,config) VALUES (?,?,'google_gmb_oauth','connected',?,'{}')",[prefix+'_gbp',a,storedCredentials]);
 const reviewName='accounts/123/locations/456/reviews/fixture';
 const ownerTransport:typeof fetch=async()=>Response.json({reviews:[{name:reviewName,starRating:'FIVE',comment:'Provider fixture',createTime:'2026-11-03T00:00:00Z'},{name:reviewName+'-null',comment:'No rating'}]});
 const results=await Promise.all(Array.from({length:4},()=>db.syncGoogleOwnerReviews(a,users.owner,ownerTransport)));assert.equal(results.reduce((sum,row)=>sum+row.inserted,0),2);
 const [ownerReviews]:any=await pool.query("SELECT id,external_review_id,rating,provenance_status FROM reviews WHERE company_id=? AND source='google_verified' ORDER BY external_review_id",[a]);assert.equal(ownerReviews.length,2);assert.equal(ownerReviews[0].external_review_id,reviewName);assert.equal(ownerReviews[0].provenance_status,'GOOGLE_VERIFIED');assert.equal(ownerReviews[1].rating,null);
 await db.updateReviewReply(ownerReviews[0].id,'Local draft',a);assert.equal((await db.syncGoogleOwnerReviews(a,users.owner,ownerTransport)).inserted,0);assert.equal((await db.getReviewById(ownerReviews[0].id))?.reply_text,'Local draft');
 let foreignDispatches=0;await assert.rejects(db.syncGoogleOwnerReviews(a,users.foreign,async()=>{foreignDispatches++;return ownerTransport('');}),/GBP_REVIEW_ACCESS_CHANGED/);assert.equal(foreignDispatches,0);
 try{await assert.rejects(db.syncGoogleOwnerReviews(a,users.owner,async()=>{await pool.query("UPDATE company_integrations SET status='disconnected' WHERE company_id=? AND provider='google_gmb_oauth'",[a]);return Response.json({reviews:[{name:reviewName+'-late',starRating:'FIVE'}]});}),/GBP_REVIEW_BINDING_CHANGED/);}finally{await pool.query("UPDATE company_integrations SET status='connected' WHERE company_id=? AND provider='google_gmb_oauth'",[a]);}
 const [lateReview]:any=await pool.query('SELECT id FROM reviews WHERE company_id=? AND external_review_id=?',[a,reviewName+'-late']);assert.equal(lateReview.length,0);
 stage='integration-alias';await pool.query("INSERT INTO company_integrations(id,company_id,provider,status,credentials,config) VALUES (?,?,'serpapi','disconnected','{}','{}')",[prefix+'_serp',a]);assert.equal((await db.getCompanyIntegration(a,'local_seo_serp'))!.provider,'serpapi');await pool.query("INSERT INTO company_integrations(id,company_id,provider,status,credentials,config) VALUES (?,?,'local_seo_serp','disconnected','{}','{}')",[prefix+'_canonical',a]);await assert.rejects(db.getCompanyIntegration(a,'serpapi'),{code:'INTEGRATION_ALIAS_CONFLICT'});
 stage='rate-concurrency';const scope=prefix+':login',limits=await Promise.all(Array.from({length:12},()=>reserveSecurityLimit(pool,scope,3,900)));assert.equal(limits.filter(r=>r.allowed).length,3);assert.equal((await reserveSecurityLimit(pool,scope,3,900)).allowed,false);const hash=crypto.createHash('sha256').update(scope).digest('hex');await pool.query('UPDATE security_limits SET window_start=DATE_SUB(NOW(),INTERVAL 16 MINUTE) WHERE scope_hash=?',[hash]);assert.equal((await reserveSecurityLimit(pool,scope,3,900)).allowed,true);await pool.query('DELETE FROM security_limits WHERE scope_hash=?',[hash]);
 stage='server-logout';const me=await call('owner','/api/auth/me',200);assert.ok(!JSON.stringify(me).includes('fixture-hash'));assert.ok(await getAuthUserFromRequest({headers:{authorization:'Bearer '+tokens.owner}} as any));assert.equal(await getAuthUserFromRequest({headers:{cookie:'session='+tokens.owner}} as any),null);await call('owner','/api/auth/logout',200,{});const payload=verifyAuthToken(tokens.owner)!;assert.equal(await isSessionRevoked(pool,payload.jti,users.owner.id),true);assert.equal(await getAuthUserFromRequest({headers:{authorization:'Bearer '+tokens.owner}} as any),null);await call('owner','/api/agencies',401);const fresh=generateAuthToken(users.owner);assert.ok(await getAuthUserFromRequest({headers:{authorization:'Bearer '+fresh}} as any));const [revoked]:any=await pool.query('SELECT token_hash FROM auth_revocations WHERE user_id=?',[users.owner.id]);assert.equal(revoked[0].token_hash.length,64);assert.ok(!JSON.stringify(revoked).includes(tokens.owner));
 console.log('Agency/security SQL: deterministic owner backfill/replay, case-safe owner protection, cross-agency/assigned role ceilings, membership downgrade/removal, persisted null geography, operation CAS/archive/no auto-resume, DB-clock12-way rate limit and hashed current-session revocation passed.');
}catch(error:any){console.log(JSON.stringify({fixture:'agency-security',stage,code:error?.code||'ASSERTION',line:error?.stack?.match(/agencyFoundationSql.test.ts:(\d+)/)?.[1]}));process.exitCode=1;}
finally{await new Promise<void>(r=>server.close(()=>r()));for(const company of companies){await pool.query('DELETE FROM system_settings WHERE setting_key=?',['execution-stop:v1:client:'+company]);await pool.query('DELETE FROM message_dispatch_intents WHERE company_id=?',[company]);await pool.query('DELETE FROM telegram_manual_intents WHERE company_id=?',[company]);for(const table of['reviews','growth_operation_records','company_integrations','autonomous_audit_logs','client_locations','client_assignments','client_operations','agency_clients'])await pool.query(`DELETE FROM ${table} WHERE company_id=?`,[company]);await pool.query('DELETE FROM companies WHERE id=?',[company]);}for(const agency of agencies){await pool.query('DELETE FROM system_settings WHERE setting_key=?',['execution-stop:v1:agency:'+agency]);await pool.query('DELETE FROM autonomous_audit_logs WHERE company_id=?',[agency]);await pool.query('DELETE FROM agency_memberships WHERE agency_id=?',[agency]);await pool.query('DELETE FROM agencies WHERE id=?',[agency]);}for(const user of Object.values(users) as any[]){await pool.query('DELETE FROM auth_revocations WHERE user_id=?',[user.id]);await pool.query('DELETE FROM users WHERE id=?',[user.id]);}await pool.end();}
