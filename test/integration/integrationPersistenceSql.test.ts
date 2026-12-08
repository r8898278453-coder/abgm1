import {reserveResendFreeQuota} from '../../server/resendFreeQuota';
import {approvalRecordPayload} from '../../server/prospectEmailApprovalRecord';
import {prospectEmailDraftReviewHash,type ApprovalReviewScope} from '../../server/prospectEmailApprovalPolicy';
import {admitSalesEmailReply,recoverSalesEmailReplies,readSalesEmailIntakes} from '../../server/salesEmailReplyIntakes';
import express from 'express';
import {registerSalesEmailWebhook,salesEmailWebhookBodyParser} from '../../server/salesEmailWebhook';
import {parseSalesEmailReply,recordSalesEmailReply} from '../../server/salesEmailReplies';
import {readInboxThread} from '../../server/crmInbox';
import {parseSalesEmailReceipt,recordSalesEmailReceipt,readEmailWebhookSecret} from '../../server/salesEmailReceipts';
import {platformDateKey} from '../../shared/dailyWorkReport';
import {readSalesEmailReadiness,sendApprovedSalesEmail} from '../../server/tenantSalesEmail';
import {readSalesInbox,readSalesReport,saveContactPermission,saveSalesPolicy} from '../../server/salesWorkspace';
import {DEFAULT_SALES_POLICY} from '../../shared/salesWorkspace';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {readTenantEmailDomainStatus,verifyTenantEmailDomain} from '../../server/tenantEmailDomain';
if(process.env.ABGM1_LOCAL_SQL_TESTS!=='1'||process.env.DB_HOST!=='127.0.0.1'||!process.env.DB_NAME?.startsWith('abgm1_test_')||!process.env.LOCAL_SQL_CONTAINER_ID)throw new Error('Disposable SQL identity required');
const db=await import('../../server/db'),pool=await db.getDbPool();assert.ok(pool);const prefix='integration_'+crypto.randomBytes(8).toString('hex'),a=prefix+'_a',b=prefix+'_b',owner={id:prefix+'_owner'},foreign={id:prefix+'_foreign'};let stage='identity';
try{
 const [identity]:any=await pool.query('SELECT @@hostname hostname');assert.equal(identity[0].hostname,process.env.LOCAL_SQL_CONTAINER_ID);for(const [id,actor] of [[a,owner],[b,foreign]] as const){
  await pool.query("INSERT INTO users(id,email,password_hash,salt,full_name) VALUES (?,?,'fixture','fixture','Fixture')",[actor.id,actor.id+'@example.invalid']);
  await db.createCompany({id,user_id:actor.id,name:'Fixture',category:'Services',city:'Pune'});
 }
 assert.deepEqual(await db.getCompanyIntegrations(a),[]);assert.equal(await db.getCompanyIntegration(a,'transactional_email'),null);
 stage='save';const first=await db.saveCompanyIntegration(a,'transactional_email',{status:'saved',credentials:{smtpPass:'fixture-smtp-password',login:'fixture-api-login',apiKey:'fixture-api-key',fromEmail:'fixture@example.invalid'},config:{provider:'smtp'}});
 assert.equal(first.last_tested_at,null);assert.equal(first.credentials.smtpPass,'fixture-smtp-password');
 const [stored]:any=await pool.query('SELECT credentials FROM company_integrations WHERE company_id=?',[a]);const raw=typeof stored[0].credentials==='string'?stored[0].credentials:JSON.stringify(stored[0].credentials);assert.ok(!raw.includes('fixture-smtp-password'));assert.ok(!raw.includes('fixture-api-login'));assert.ok(raw.includes('enc:v1:'));
 const second=await db.saveCompanyIntegration(a,'transactional_email',{status:'saved',credentials:{smtpPass:'replacement-fixture'}});assert.equal(second.id,first.id);assert.equal((await db.getCompanyIntegrations(a)).length,1);assert.equal((await db.getCompanyIntegration(a,'transactional_email'))?.credentials.smtpPass,'replacement-fixture');assert.deepEqual(await db.getCompanyIntegrations(b),[]);
 stage='missing';await assert.rejects(db.saveCompanyIntegration(prefix+'_missing','transactional_email',{status:'saved',credentials:{apiKey:'fixture'}}));assert.equal(await db.deleteCompanyIntegration(b,'transactional_email'),false);assert.equal(await db.deleteCompanyIntegration(a,'transactional_email'),true);assert.equal(await db.deleteCompanyIntegration(a,'transactional_email'),false);
 stage='tenant-email-domain';
 const readStatus=(actor=owner)=>readTenantEmailDomainStatus(pool,actor,a);
 const domainId=crypto.randomUUID(),privateKey='re_PRIVATE_fixture_key',fromEmail='operator@example.invalid';
 const webhookSecret='whsec_'+crypto.randomBytes(32).toString('base64');
 const credentials={provider:'resend',resendDomainId:domainId,apiKey:privateKey,fromEmail,resendWebhookSecret:webhookSecret,resendReplyDomain:'reply.example.invalid'};
 const save=(patch:Record<string,string>={})=>db.saveCompanyIntegration(a,'transactional_email',{status:'saved',credentials:{...credentials,...patch}});
 const resetCooldown=()=>pool.query("DELETE FROM autonomous_audit_logs WHERE company_id=? AND event_type='AGENCY_TENANT_EMAIL_DOMAIN_CHECK_STARTED'",[a]);
 const json=(data:unknown)=>new Response(JSON.stringify(data),{headers:{'Content-Type':'application/json'}});
 let calls=0;
 const provider:typeof fetch=async(url,options)=>{
  calls++;
  assert.equal(String(url),'https://api.resend.com/domains/'+domainId);
  assert.equal(options?.method,'GET');
  assert.equal(options?.redirect,'error');
  assert.equal(new Headers(options?.headers).get('authorization'),'Bearer '+privateKey);
  return json({id:domainId,name:'EXAMPLE.invalid',status:'verified',records:[{value:'PRIVATE_PROVIDER_RECORD'}]});
 };
 await assert.rejects(verifyTenantEmailDomain(pool,owner,a,provider),{code:'TENANT_EMAIL_CONFIGURATION_REQUIRED'});
 await save({provider:'smtp'});
 await assert.rejects(verifyTenantEmailDomain(pool,owner,a,provider),{code:'TENANT_EMAIL_PROVIDER_UNSUPPORTED'});
 await save({resendDomainId:'https://private.example.invalid'});
 await assert.rejects(verifyTenantEmailDomain(pool,owner,a,provider),{code:'TENANT_EMAIL_CONFIGURATION_REQUIRED'});
 assert.deepEqual(await readStatus(),{state:'NOT_CONFIGURED'});
 await save();
 assert.deepEqual(await readStatus(),{state:'UNCHECKED'});
 await assert.rejects(readStatus(foreign),{status:403});
 await assert.rejects(verifyTenantEmailDomain(pool,foreign,a,provider),{status:403});
 assert.equal(calls,0);
 const checks=await Promise.allSettled(Array.from({length:8},()=>verifyTenantEmailDomain(pool,owner,a,provider)));
 const completed=checks.filter(r=>r.status==='fulfilled');
 assert.equal(completed.length,1);
 assert.equal(calls,1);
 assert.equal(checks.filter(r=>r.status==='rejected'&&r.reason.code==='TENANT_EMAIL_DOMAIN_CHECK_COOLDOWN').length,7);
 if(completed[0].status!=='fulfilled')throw new Error('Missing proof');
 const proof=completed[0].value;
 assert.deepEqual(Object.keys(proof).sort(),['checkedAtMs','domain','provider','state']);
 assert.equal(proof.domain,'example.invalid');
 assert.equal(proof.state,'VERIFIED_DOMAIN');
 const status=await readStatus();
 assert.deepEqual(status,{state:'VERIFIED_DOMAIN',proof,expiresAtMs:proof.checkedAtMs+900000});
 assert.equal(calls,1);
 await pool.query("UPDATE autonomous_audit_logs SET timestamp=DATE_SUB(NOW(),INTERVAL 16 MINUTE) WHERE company_id=? AND event_type='AGENCY_TENANT_EMAIL_DOMAIN_CHECK_STARTED'",[a]);
 assert.deepEqual(await readStatus(),{state:'RECHECK_REQUIRED'});

 stage='tenant-email-durable-status';
 const [members]:any=await pool.query("SELECT agency_id FROM agency_clients WHERE company_id=?",[a]);
 const agencyId=members[0].agency_id;
 await pool.query("INSERT INTO agency_memberships(agency_id,user_id,role) VALUES (?,?,'ADMIN')",[agencyId,foreign.id]);
 await verifyTenantEmailDomain(pool,foreign,a,provider);
 assert.equal((await readStatus()).state,'VERIFIED_DOMAIN');
 await pool.query('DELETE FROM agency_memberships WHERE agency_id=? AND user_id=?',[agencyId,foreign.id]);
 assert.deepEqual(await readStatus(),{state:'RECHECK_REQUIRED'});
 await save();
 assert.deepEqual(await readStatus(),{state:'RECHECK_REQUIRED'});
 await resetCooldown();
 let signal!:()=>void,finish!:()=>void;
 const started=new Promise<void>(resolve=>{signal=resolve;});
 const release=new Promise<void>(resolve=>{finish=resolve;});
 const active=verifyTenantEmailDomain(pool,owner,a,async(url,options)=>{
  signal();
  await release;
  return provider(url,options);
 });
 try{
  await started;
  assert.deepEqual(await readStatus(),{state:'CHECKING'});
  await pool.query("UPDATE autonomous_audit_logs SET timestamp=DATE_SUB(NOW(),INTERVAL 31 SECOND) WHERE company_id=? AND event_type='AGENCY_TENANT_EMAIL_DOMAIN_CHECK_STARTED'",[a]);
  assert.deepEqual(await readStatus(),{state:'UNCONFIRMED'});
 }finally{finish();await active;}
 assert.equal((await readStatus()).state,'VERIFIED_DOMAIN');

 assert.equal((await db.getCompanyIntegration(a,'transactional_email'))?.status,'saved');
 for(const [response,code] of [
  [()=>json({id:domainId,name:'example.invalid',status:'pending'}),'TENANT_EMAIL_DOMAIN_UNVERIFIED'],
  [()=>json({id:domainId,name:'wrong.invalid',status:'verified'}),'TENANT_EMAIL_DOMAIN_UNCONFIRMED'],
  [()=>json({id:crypto.randomUUID(),name:'example.invalid',status:'verified'}),'TENANT_EMAIL_DOMAIN_UNCONFIRMED'],
  [()=>Response.redirect('https://different.example.invalid'),'TENANT_EMAIL_DOMAIN_UNCONFIRMED'],
  [()=>json({records:'X'.repeat(32769)}),'TENANT_EMAIL_DOMAIN_UNCONFIRMED'],
 ] as const){
  await resetCooldown();
  await assert.rejects(verifyTenantEmailDomain(pool,owner,a,async()=>response()),{code});
  assert.deepEqual(await readStatus(),{state:code==='TENANT_EMAIL_DOMAIN_UNVERIFIED'?'UNVERIFIED':'UNCONFIRMED'});
 }
 await resetCooldown();
 await assert.rejects(verifyTenantEmailDomain(pool,owner,a,async(url,options)=>{
  const response=await provider(url,options);
  await save({apiKey:'re_ROTATED_fixture_key'});
  return response;
 }),{code:'TENANT_EMAIL_CONFIGURATION_CHANGED'});
 await resetCooldown();
 await save();
 await assert.rejects(verifyTenantEmailDomain(pool,owner,a,async(url,options)=>{
  const response=await provider(url,options);
  await pool.query("UPDATE client_operations SET status='ARCHIVED' WHERE company_id=?",[a]);
  return response;
 }),{status:409});
 assert.deepEqual(await readStatus(),{state:'RECHECK_REQUIRED'});
 const [audit]:any=await pool.query("SELECT details FROM autonomous_audit_logs WHERE company_id=? AND event_type LIKE 'AGENCY_TENANT_EMAIL_%'",[a]);
 for(const secret of [privateKey,fromEmail,domainId,'PRIVATE_PROVIDER_RECORD'])assert.equal(JSON.stringify(audit).includes(secret),false);
 console.log('Tenant email SQL: saved Resend binding, wrong workspace and provider refusal, eight-way cooldown, exact domain and ID, redirect/size rejection, stale credentials and archive fencing, private journal, fresh/expired/role-revoked and abandoned-state reads and no sends passed.');
 stage='tenant-sales-email';
 await pool.query("UPDATE client_operations SET status='ACTIVE' WHERE company_id=?",[a]);
 await resetCooldown();
 const verified=await verifyTenantEmailDomain(pool,owner,a,provider);
 const lead=prefix+'_email_lead',recipient='customer@example.invalid';
 await pool.query("INSERT INTO leads(id,company_id,name,phone,email,service,stage,source) VALUES (?,?,'Email fixture','',?,'Services','new','Referral')",[lead,a,recipient]);
 const command={requestKey:crypto.randomBytes(32).toString('hex'),recipient,senderCheckedAtMs:verified.checkedAtMs,subject:'Private fixture subject',text:'Private fixture plain text'};
 const quotaUsage=(daily=0)=>json({object:'usage',emails:{daily:{used:daily,sent:daily,received:0,limit:100},monthly:{used:daily,sent:daily,received:0,limit:3000}}});
 let usageReads=0;
 const dispatch=(c=command,send=transport)=>sendApprovedSalesEmail(pool,owner,a,lead,c,async(url,options)=>{
  if(String(url)==='https://api.resend.com/usage'){assert.equal(options?.method,'GET');assert.equal(options?.redirect,'error');usageReads++;return quotaUsage();}
  assert.equal(String(url),'https://api.resend.com/emails');return send(url,options);
 });
 let sends=0,providerKey='',providerId='';
 const transport:typeof fetch=async(url,options)=>{
  sends++;
  assert.equal(String(url),'https://api.resend.com/emails');
  assert.equal(options?.method,'POST');
  assert.equal(options?.redirect,'error');
  providerKey=new Headers(options?.headers).get('idempotency-key')||'';
  assert.match(providerKey,/^[a-f0-9]{64}$/);
  assert.deepEqual(JSON.parse(String(options?.body)),{from:fromEmail,to:[recipient],subject:command.subject,text:command.text,reply_to:providerKey+'@reply.example.invalid'});
  providerId=crypto.randomUUID();
  return json({id:providerId});
 };
 delete process.env.ENABLE_TENANT_SALES_EMAIL;
 await assert.rejects(dispatch(),{code:'SALES_EMAIL_DISABLED'});
 process.env.ENABLE_TENANT_SALES_EMAIL='true';
 process.env.ENABLE_TENANT_EMAIL_WEBHOOKS='true';
 process.env.ENABLE_TENANT_EMAIL_REPLIES='true';
 await saveSalesPolicy(pool,owner,a,{expectedVersion:'0',policy:{...DEFAULT_SALES_POLICY,quietStart:null,quietEnd:null,dailyMessageCap:1}});
 delete process.env.RESEND_FREE_QUOTA_CONFIRMED;
 await assert.rejects(dispatch(),{code:'RESEND_FREE_QUOTA_NOT_CONFIRMED'});
 assert.equal(usageReads,0);
 process.env.RESEND_FREE_QUOTA_CONFIRMED='true';
 await assert.rejects(dispatch(),{code:'CONTACT_PERMISSION_REQUIRED'});
 await saveContactPermission(pool,owner,a,{expectedVersion:'0',channel:'EMAIL',address:recipient,state:'ALLOWED',evidence:'Explicit customer fixture consent'});
 assert.equal((await readSalesEmailReadiness(pool,owner,a,lead)).blocked,null);
 await assert.rejects(dispatch({...command,recipient:'wrong@example.invalid'}),{code:'SALES_EMAIL_REVIEW_CHANGED'});
 await assert.rejects(dispatch({...command,senderCheckedAtMs:verified.checkedAtMs-1}),{code:'SALES_EMAIL_REVIEW_CHANGED'});
 assert.equal(sends,0);

 // Force an approval to commit AFTER the manual preflight but BEFORE its dispatch claim.
 // Every query still goes to the disposable native MariaDB pool; no production provider is called.
 stage='manual-approval-key-claim-race';
 const raceDraft={...command,requestKey:crypto.randomBytes(32).toString('hex')};
 const raceKey=crypto.createHash('sha256').update('tenant-sales-email:'+a+':'+raceDraft.requestKey).digest('hex');
 const reviewScope:ApprovalReviewScope={companyId:a,actorId:owner.id,leadId:lead,taskId:'swt_'+crypto.randomBytes(16).toString('hex'),enrollmentId:'swe_'+crypto.randomBytes(16).toString('hex'),snapshotHash:crypto.randomBytes(32).toString('hex'),senderFingerprint:crypto.randomBytes(32).toString('hex'),taskVersion:'1',enrollmentVersion:'1',stepIndex:0};
 const fingerprint=prospectEmailDraftReviewHash(reviewScope,raceDraft),recordedAt=Date.now(),approval=approvalRecordPayload(reviewScope,raceDraft,fingerprint,recordedAt);
 let acquired=0,releaseClaim!:()=>void,claimWaiting!:()=>void;
 const claimGate=new Promise<void>(resolve=>{releaseClaim=resolve;}),claimReached=new Promise<void>(resolve=>{claimWaiting=resolve;});
 const racePool=new Proxy(pool,{get(target,property){
  if(property==='getConnection')return async()=>{if(++acquired===2){claimWaiting();await claimGate;}return target.getConnection();};
  const value=Reflect.get(target,property);return typeof value==='function'?value.bind(target):value;
 }});
 const raced=sendApprovedSalesEmail(racePool,owner,a,lead,raceDraft,async()=>{throw Error('Unexpected provider request');});
 const rejection=assert.rejects(raced,{code:'PROSPECT_EMAIL_APPROVAL_KEY_RESERVED'});
 try{
  await Promise.race([claimReached,raced.then(()=>{throw Error('Manual claim completed before barrier');},()=>{throw Error('Manual preflight failed before barrier');})]);
  const writer=await pool.getConnection();
  try{
   await writer.beginTransaction();
   await writer.query('SELECT id FROM companies WHERE id=? FOR UPDATE',[a]);
   await writer.query('INSERT INTO sales_prospect_email_approvals(company_id,task_id,enrollment_id,actor_id,request_key,review_fingerprint,recorded_at_ms,expires_at_ms,payload_hash,payload_json) VALUES (?,?,?,?,?,?,?,?,?,?)',[a,reviewScope.taskId,reviewScope.enrollmentId,owner.id,raceDraft.requestKey,fingerprint,recordedAt,approval.expiresAtMs,approval.payloadHash,approval.payload]);
   await writer.commit();
  }catch(e){await writer.rollback();throw e;}finally{writer.release();}
 }finally{releaseClaim();}
 await rejection;
 const [raceIntents]:any=await pool.query('SELECT request_key FROM message_dispatch_intents WHERE company_id=? AND request_key=?',[a,raceKey]);
 const [raceSlots]:any=await pool.query('SELECT dispatch_key FROM sales_resend_quota_reservations WHERE company_id=? AND dispatch_key=?',[a,raceKey]);
 assert.equal(raceIntents.length,0);assert.equal(raceSlots.length,0);
 await pool.query('DELETE FROM sales_prospect_email_approvals WHERE company_id=? AND task_id=?',[a,reviewScope.taskId]);
 console.log('Manual approval key race SQL: an approval committed after preflight prevents the dispatch intent and quota reservation.');
 stage='tenant-sales-email';
 const results=await Promise.allSettled(Array.from({length:8},()=>dispatch()));
 assert.equal(sends,1,JSON.stringify({usageReads,results:results.map(r=>r.status==='fulfilled'?r.value.status:'REJECTED'),blocked:(await pool.query("SELECT JSON_UNQUOTE(JSON_EXTRACT(metadata_json,'$.blockedReason')) reason FROM sales_inbox_messages WHERE company_id=? AND lead_id=?",[a,lead]) as any)[0].map((r:any)=>r.reason)}));
 assert.ok(results.some(result=>result.status==='fulfilled'&&result.value.status==='API_ACCEPTED'));
 const acknowledged=await dispatch();
 assert.deepEqual(acknowledged,{status:'API_ACCEPTED',requestKey:command.requestKey,reused:true});
 await assert.rejects(dispatch({...command,subject:'Different subject'}),{code:'SALES_EMAIL_REQUEST_CONFLICT'});
 assert.equal(sends,1);
 const [outbound]:any=await pool.query("SELECT channel,body,dispatch_key FROM sales_inbox_messages WHERE company_id=? AND lead_id=? AND direction='OUTBOUND'",[a,lead]);
 assert.deepEqual(outbound,[{channel:'EMAIL',body:command.text,dispatch_key:providerKey}]);
 await assert.rejects(dispatch({...command,requestKey:crypto.randomBytes(32).toString('hex')}),{code:'SALES_DAILY_CAP'});

 await saveSalesPolicy(pool,owner,a,{expectedVersion:'1',policy:{...DEFAULT_SALES_POLICY,quietStart:null,quietEnd:null,dailyMessageCap:4}});
 const uncertain={...command,requestKey:crypto.randomBytes(32).toString('hex')};
 const ambiguous:typeof fetch=async()=>{sends++;throw new Error('PRIVATE transport timeout');};
 assert.equal((await dispatch(uncertain,ambiguous)).status,'UNKNOWN');
 assert.deepEqual(await dispatch(uncertain,ambiguous),{status:'UNKNOWN',requestKey:uncertain.requestKey,reused:true});
 assert.equal(sends,2);
 assert.equal(usageReads,2);
 const [reserved]:any=await pool.query('SELECT dispatch_key FROM sales_resend_quota_reservations WHERE company_id=?',[a]);
 assert.equal(reserved.length,2);
 assert.ok(reserved.some((row:any)=>row.dispatch_key===providerKey));
 await assert.rejects(dispatch({...command,requestKey:crypto.randomBytes(32).toString('hex')}),{code:'SALES_SEND_RECONCILIATION_REQUIRED'});
 await saveContactPermission(pool,owner,a,{expectedVersion:'1',channel:'EMAIL',address:recipient,state:'OPTED_OUT',evidence:'Customer withdrew fixture consent'});
 await assert.rejects(dispatch({...command,requestKey:crypto.randomBytes(32).toString('hex')}),{code:'SALES_SEND_RECONCILIATION_REQUIRED'});
 assert.equal(usageReads,2);
 assert.equal(sends,2);
 stage='resend-stop-during-usage';
 const stopSetting='execution-stop:v1:client:'+a,stopKey=crypto.randomBytes(32).toString('hex');
 try{
  const stopped=await reserveResendFreeQuota(pool,a,stopKey,privateKey,async(url,options)=>{
   assert.equal(String(url),'https://api.resend.com/usage');assert.equal(options?.method,'GET');
   await pool.query("INSERT INTO system_settings(setting_key,setting_value,setting_type,is_public) VALUES (?,?,'json',0)",[stopSetting,JSON.stringify({version:'1',paused:false,channels:['email']})]);
   return quotaUsage();
  });
  assert.deepEqual(stopped,{reserved:false,reason:'CHANNEL_EXECUTION_PAUSED'});
  const [slots]:any=await pool.query('SELECT dispatch_key FROM sales_resend_quota_reservations WHERE company_id=? AND dispatch_key=?',[a,stopKey]);assert.equal(slots.length,0);
 }finally{await pool.query('DELETE FROM system_settings WHERE setting_key=?',[stopSetting]);}
 console.log('Resend quota SQL: channel stop during provider usage read prevents durable reservation.');
 stage='tenant-sales-email-receipts';
 assert.equal(await readEmailWebhookSecret(pool,a),webhookSecret);
 assert.equal(await readEmailWebhookSecret(pool,b),null);
 const now=Date.now();
 const receipt=(type:string,patch:Record<string,unknown>={},at=now)=>parseSalesEmailReceipt({
  type,created_at:new Date(at).toISOString(),data:{email_id:providerId,from:fromEmail,to:[recipient],...patch}
 },now)!;
 const observe=(id:string,event:ReturnType<typeof receipt>)=>recordSalesEmailReceipt(pool,a,id,event,webhookSecret);
 const sent=receipt('email.sent');
 const concurrentReceipts=await Promise.all(Array.from({length:8},()=>observe('msg_sent',sent)));
 assert.equal(concurrentReceipts.filter(result=>result==='recorded').length,1);
 assert.equal(concurrentReceipts.filter(result=>result==='duplicate').length,7);
 const eventFingerprint=crypto.createHash('sha256').update('msg_sent').digest('hex');
 const [receiptAudit]:any=await pool.query("SELECT details FROM autonomous_audit_logs WHERE company_id=? AND event_type='AGENCY_EMAIL_DELIVERY_RECEIPT_RECORDED' AND JSON_UNQUOTE(JSON_EXTRACT(details,'$.eventFingerprint'))=?",[a,eventFingerprint]);
 assert.equal(receiptAudit.length,1);const savedAudit=JSON.parse(receiptAudit[0].details);assert.equal(savedAudit.dispatchKey,providerKey);assert.equal(savedAudit.providerFingerprint,crypto.createHash('sha256').update(providerId).digest('hex'));
 assert.ok(!JSON.stringify(receiptAudit).includes(recipient));assert.ok(!JSON.stringify(receiptAudit).includes(providerId));
 const auditFault=new Proxy(pool,{get(target,property){if(property==='getConnection')return async()=>{const c=await target.getConnection();return new Proxy(c,{get(t,k){if(k==='query')return async(q:string,v:any[])=>{if(q.startsWith('INSERT INTO autonomous_audit_logs')&&v[4]==='AGENCY_EMAIL_DELIVERY_RECEIPT_RECORDED')throw Error('fixture delivery audit fault');return t.query(q,v);};const value=Reflect.get(t,k);return typeof value==='function'?value.bind(t):value;}});};const value=Reflect.get(target,property);return typeof value==='function'?value.bind(target):value;}});
 await assert.rejects(recordSalesEmailReceipt(auditFault,a,'msg_atomic_receipt',sent,webhookSecret),/fixture delivery audit fault/);
 const [rolledReceipt]:any=await pool.query('SELECT event_hash FROM sales_email_receipts WHERE company_id=? AND event_hash=?',[a,crypto.createHash('sha256').update('msg_atomic_receipt').digest('hex')]);assert.equal(rolledReceipt.length,0);
 // Retry the same failed audit using the original event identity; use SENT to preserve distinct dispatch counts.
 assert.equal(await observe('msg_atomic_receipt',sent),'recorded');
 console.log('Email receipt SQL: atomic receipt/audit rollback, exact retry, one event for concurrent receipt and metadata-only correlation passed.');
 await assert.rejects(observe('msg_sent',receipt('email.delivered')),{code:'EMAIL_WEBHOOK_EVENT_CONFLICT'});
 await assert.rejects(observe('msg_wrong_mailbox',receipt('email.delivered',{to:['other@example.invalid']})),{code:'EMAIL_WEBHOOK_DISPATCH_UNCONFIRMED'});
 await assert.rejects(observe('msg_wrong_from',receipt('email.delivered',{from:'different@example.invalid'})),{code:'EMAIL_WEBHOOK_DISPATCH_UNCONFIRMED'});
 await assert.rejects(observe('msg_missing_provider',receipt('email.delivered',{email_id:crypto.randomUUID()})),{code:'EMAIL_WEBHOOK_DISPATCH_UNCONFIRMED'});
 await assert.rejects(observe('msg_too_early',receipt('email.delivered',{},now-400000)),{code:'EMAIL_WEBHOOK_DISPATCH_UNCONFIRMED'});
 await assert.rejects(recordSalesEmailReceipt(pool,a,'msg_key_rotation',sent,'old-secret'),{code:'EMAIL_WEBHOOK_SECRET_CHANGED'});
 await db.saveCompanyIntegration(b,'transactional_email',{status:'saved',credentials});
 await assert.rejects(recordSalesEmailReceipt(pool,b,'msg_foreign',sent,webhookSecret),{code:'EMAIL_WEBHOOK_DISPATCH_UNCONFIRMED'});

 assert.equal(await observe('msg_delivered',receipt('email.delivered')),'recorded');
 assert.equal(await observe('msg_delivered_second',receipt('email.delivered',{},now+500)),'recorded');
 assert.equal(await observe('msg_sent_late',receipt('email.sent',{},now+700)),'recorded');
 const findEmail=async()=>((await readSalesInbox(pool,a)).messages as any[]).find(row=>row.emailDelivery);
 assert.equal((await findEmail()).emailDelivery.state,'DELIVERED');
 assert.equal((await findEmail()).emailDelivery.suppressed,false);
 assert.equal((await findEmail()).metadata.emailSenderHash,undefined);
 const thread=await readInboxThread(pool,a,lead,undefined,undefined,owner);
 const threadEmail=thread.messages.find(row=>row.emailDelivery);
 assert.equal(threadEmail?.emailDelivery.state,'DELIVERED');
 assert.equal(threadEmail?.metadata.emailSenderHash,undefined);
 assert.equal((await readSalesInbox(pool,b)).messages.length,0);
 const report=await readSalesReport(pool,a,platformDateKey(now));
 assert.equal(report.emailDelivery.SENT,1);
 assert.equal(report.emailDelivery.DELIVERED,1);
 assert.equal((await readSalesReport(pool,b,platformDateKey(now))).emailDelivery.DELIVERED,undefined);

 await saveContactPermission(pool,owner,a,{expectedVersion:'2',channel:'EMAIL',address:recipient,state:'ALLOWED',evidence:'Explicit fixture consent restored'});
 await observe('msg_transient',receipt('email.bounced',{bounce:{type:'Transient',message:'PRIVATE_REASON'}},now+1000));
 assert.equal((await readSalesEmailReadiness(pool,owner,a,lead)).blocked,'SALES_SEND_RECONCILIATION_REQUIRED');
 assert.equal((await findEmail()).emailDelivery.state,'BOUNCED');
 assert.equal((await findEmail()).emailDelivery.suppressed,false);
 await observe('msg_delivered_after_transient',receipt('email.delivered',{},now+1500));
 assert.equal((await findEmail()).emailDelivery.state,'DELIVERED');
 await observe('msg_permanent',receipt('email.bounced',{bounce:{type:'Permanent'}}));
 await observe('msg_complaint',receipt('email.complained'));
 assert.equal((await findEmail()).emailDelivery.state,'COMPLAINED');
 assert.equal((await findEmail()).emailDelivery.suppressed,true);
 assert.equal((await readSalesEmailReadiness(pool,owner,a,lead)).blocked,'SALES_EMAIL_SUPPRESSED');
 await assert.rejects(dispatch({...command,requestKey:crypto.randomBytes(32).toString('hex')}),{code:'SALES_EMAIL_SUPPRESSED'});
 assert.equal(sends,2);
 const [privateJournal]=await pool.query('SELECT * FROM sales_email_receipts WHERE company_id=?',[a]);
 for(const forbidden of [recipient,fromEmail,webhookSecret,'PRIVATE_REASON',providerId,'msg_complaint']){
  assert.equal(JSON.stringify(privateJournal).includes(forbidden),false);
 }
 stage='tenant-sales-email-replies';
 const replyAlias=providerKey+'@reply.example.invalid';
 const envelope=(id:string,from=recipient,to=replyAlias)=>({
  type:'email.received',created_at:new Date(now).toISOString(),data:{email_id:id,from,to:[to],subject:'UNTRUSTED_WEBHOOK_SUBJECT'}
 });
 const replyId=crypto.randomUUID();
 const reply=parseSalesEmailReply(envelope(replyId),now)!;
 let reads=0;
 const receiver=(id:string,text:unknown,override:Record<string,unknown>={}):typeof fetch=>async(url,options)=>{
  reads++;
  assert.equal(String(url),'https://api.resend.com/emails/receiving/'+id);
  assert.equal(options?.method,'GET');
  assert.equal(options?.redirect,'error');
  assert.equal(new Headers(options?.headers).get('authorization'),'Bearer '+privateKey);
  return json({id,from:`Customer <${recipient}>`,to:[replyAlias],text,subject:'Re: fixture',
   html:'<b>PRIVATE_HTML</b>',attachments:[{filename:'PRIVATE_ATTACHMENT'}],...override});
 };
 const receive=(candidate:typeof reply,fetcher=receiver(candidate.providerId,'Thanks for confirming.'))=>
  recordSalesEmailReply(pool,a,candidate,webhookSecret,fetcher);

 delete process.env.ENABLE_TENANT_EMAIL_REPLIES;
 assert.equal(await receive(reply),'ignored');
 process.env.ENABLE_TENANT_EMAIL_REPLIES='true';
 assert.equal(await recordSalesEmailReply(pool,b,reply,webhookSecret,receiver(replyId,'')),'ignored');
 assert.equal(await receive(parseSalesEmailReply(envelope(replyId,'different@example.invalid'),now)!),'ignored');
 assert.equal(await receive(parseSalesEmailReply(envelope(replyId,recipient,providerKey+'@wrong.example.invalid'),now)!),'ignored');
 await pool.query("UPDATE message_dispatch_intents SET status='IN_PROGRESS' WHERE company_id=? AND request_key=?",[a,providerKey]);
 await assert.rejects(receive(reply),{code:'EMAIL_REPLY_DISPATCH_UNCONFIRMED'});
 await pool.query("UPDATE message_dispatch_intents SET status='API_ACCEPTED' WHERE company_id=? AND request_key=?",[a,providerKey]);
 await pool.query("UPDATE client_operations SET status='ARCHIVED' WHERE company_id=?",[a]);
 assert.equal(await receive(reply),'ignored');
 await pool.query("UPDATE client_operations SET status='ACTIVE' WHERE company_id=?",[a]);
 assert.equal(reads,0);
 await assert.rejects(receive(reply,receiver(replyId,'Private content',{id:crypto.randomUUID()})),{code:'EMAIL_REPLY_PROVIDER_UNCONFIRMED'});
 const resultsReply=await Promise.all(Array.from({length:8},()=>receive(reply)));
 assert.equal(resultsReply.filter(state=>state==='recorded').length,1);
 assert.equal(resultsReply.filter(state=>state==='duplicate').length,7);
 const priorReads=reads;
 assert.equal(await receive(reply),'duplicate');
 assert.equal(reads,priorReads);
 await assert.rejects(receive(parseSalesEmailReply(envelope(replyId,recipient,providerKey+'@wrong.example.invalid'),now)!),{code:'EMAIL_REPLY_CONFLICT'});

 const htmlId=crypto.randomUUID();
 const app=express();
 app.use('/api/webhooks/resend/:companyId',salesEmailWebhookBodyParser);
 registerSalesEmailWebhook(app,{pool:async()=>pool,clock:()=>now,replyTransport:receiver(htmlId,null)});
 const server=app.listen(0,'127.0.0.1');
 await new Promise<void>(resolve=>server.once('listening',resolve));
 try{
  const body=JSON.stringify(envelope(htmlId)),stamp=String(Math.floor(now/1000)),eventId='msg_reply_fixture';
  const signature=crypto.createHmac('sha256',Buffer.from(webhookSecret.slice(6),'base64')).update(eventId+'.'+stamp+'.'+body).digest('base64');
  const response=await fetch('http://127.0.0.1:'+(server.address() as {port:number}).port+'/api/webhooks/resend/'+a,{
   method:'POST',headers:{'content-type':'application/json','svix-id':eventId,'svix-timestamp':stamp,'svix-signature':'v1,'+signature},body,
  });
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{status:'recorded'});
 }finally{await new Promise<void>(resolve=>server.close(()=>resolve()));}

 const longId=crypto.randomUUID(),optId=crypto.randomUUID();
 assert.equal(await receive(parseSalesEmailReply(envelope(longId),now)!,receiver(longId,'😀'.repeat(8100))),'recorded');
 const optReply=parseSalesEmailReply(envelope(optId),now)!;
 assert.equal(await receive(optReply,receiver(optId,'UNSUBSCRIBE!')),'recorded');
 assert.equal(await receive(optReply,receiver(optId,'UNSUBSCRIBE!')),'duplicate');
 const [permissionRows]:any=await pool.query("SELECT channel,state,CAST(revision AS CHAR) version FROM sales_contact_permissions WHERE company_id=?",[a]);
 assert.deepEqual(permissionRows,[{channel:'EMAIL',state:'OPTED_OUT',version:'4'}]);

 const inbox=(await readSalesInbox(pool,a)).messages;
 const visibleReplies=inbox.filter(row=>row.metadata?.verifiedEmailReply);
 assert.equal(visibleReplies.length,4);
 assert.ok(visibleReplies.every(row=>row.lead_id===lead&&/^[a-f0-9]{64}$/.test(row.metadata.replyToMessageId)));
 assert.equal(visibleReplies.some(row=>row.body==='Plain-text reply unavailable.'&&row.metadata.textAvailable===false),true);
 const truncated=visibleReplies.find(row=>row.metadata.truncated);
 assert.equal(Array.from(truncated!.body).length,8000);
 const replyThread=await readInboxThread(pool,a,lead,undefined,undefined,owner);
 assert.equal(replyThread.messages.filter(row=>row.metadata?.verifiedEmailReply).length,4);
 for(const privateValue of ['PRIVATE_HTML','PRIVATE_ATTACHMENT','UNTRUSTED_WEBHOOK_SUBJECT','emailReplyInputHash','emailReplyAddressHash',replyAlias,replyId]){
  assert.equal(JSON.stringify([inbox,replyThread]).includes(privateValue),false);
 }
 assert.deepEqual((await readSalesReport(pool,a,platformDateKey(now))).emailReplies,{replies:4,optOuts:1});
 assert.deepEqual((await readSalesReport(pool,b,platformDateKey(now))).emailReplies,{replies:0,optOuts:0});
 assert.equal(sends,2);
 stage='tenant-sales-email-recovery';
 const queuedId=crypto.randomUUID(),queuedReply=parseSalesEmailReply(envelope(queuedId),now)!;
 const admit=(candidate=queuedReply)=>admitSalesEmailReply(pool,a,candidate,webhookSecret);
 const worker=(fetcher:typeof fetch=receiver(queuedId,'Recovered reply.'))=>recoverSalesEmailReplies(pool,()=>true,fetcher);
 await assert.rejects(admit(),{code:'EMAIL_REPLY_RECOVERY_UNAVAILABLE'});
 process.env.ENABLE_TENANT_EMAIL_REPLY_RECOVERY='true';

 await pool.query("UPDATE message_dispatch_intents SET status='IN_PROGRESS' WHERE company_id=? AND request_key=?",[a,providerKey]);
 const queueApp=express();
 queueApp.use('/api/webhooks/resend/:companyId',salesEmailWebhookBodyParser);
 registerSalesEmailWebhook(queueApp,{pool:async()=>pool,clock:()=>now,replyTransport:async()=>{throw new Error('No synchronous provider fetch');}});
 const queueServer=queueApp.listen(0,'127.0.0.1');
 await new Promise<void>(resolve=>queueServer.once('listening',resolve));
 try{
  const body=JSON.stringify(envelope(queuedId)),stamp=String(Math.floor(now/1000)),eventId='msg_queued_reply_fixture';
  const signature=crypto.createHmac('sha256',Buffer.from(webhookSecret.slice(6),'base64')).update(eventId+'.'+stamp+'.'+body).digest('base64');
  const response=await fetch('http://127.0.0.1:'+(queueServer.address() as {port:number}).port+'/api/webhooks/resend/'+a,{
   method:'POST',headers:{'content-type':'application/json','svix-id':eventId,'svix-timestamp':stamp,'svix-signature':'v1,'+signature},body,
  });
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{status:'queued'});
 }finally{await new Promise<void>(resolve=>queueServer.close(()=>resolve()));}
 assert.deepEqual(await Promise.all(Array.from({length:8},()=>admit())),Array(8).fill('duplicate'));
 await assert.rejects(admit(parseSalesEmailReply(envelope(queuedId,recipient,providerKey+'@wrong.example.invalid'),now)!),{code:'EMAIL_REPLY_CONFLICT'});
 const [startRow]:any=await pool.query("SELECT id,payload_cipher FROM sales_email_reply_intakes WHERE company_id=? AND state='PENDING'",[a]);
 assert.equal(startRow.length,1);
 assert.match(startRow[0].payload_cipher,/^enc:v1:/);
 assert.equal(startRow[0].payload_cipher.includes(recipient),false);
 assert.equal(startRow[0].payload_cipher.includes(replyAlias),false);
 const queuedIntake=startRow[0];
 const intakeStatus=()=>readSalesEmailIntakes(pool,a);
 assert.equal((await intakeStatus()).items[0].state,'PENDING');
 assert.equal((await readSalesEmailIntakes(pool,b)).items.length,0);
 for(const hidden of [recipient,replyAlias,queuedId,'payload_cipher','input_hash','secret_hash','claim_token']){
  assert.equal(JSON.stringify(await intakeStatus()).includes(hidden),false);
 }
 assert.equal((await readSalesReport(pool,a,platformDateKey(Date.now()))).emailReplyIntake.backlog.pending,1);
 assert.equal((await recoverSalesEmailReplies(pool,()=>false)).state,'IDLE');
 delete process.env.ENABLE_TENANT_EMAIL_REPLY_RECOVERY;
 assert.equal((await worker()).state,'IDLE');
 process.env.ENABLE_TENANT_EMAIL_REPLY_RECOVERY='true';
 await pool.query("UPDATE client_operations SET status='ARCHIVED' WHERE company_id=?",[a]);
 assert.equal((await worker()).state,'IDLE');
 await pool.query("UPDATE client_operations SET status='ACTIVE' WHERE company_id=?",[a]);
 const beforeFailure=reads;
 assert.equal((await worker()).state,'PENDING');
 assert.equal((await intakeStatus()).items[0].reason,'DISPATCH_UNCONFIRMED');
 assert.equal(reads,beforeFailure);
 await pool.query("UPDATE message_dispatch_intents SET status='API_ACCEPTED' WHERE company_id=? AND request_key=?",[a,providerKey]);
 await pool.query('UPDATE sales_email_reply_intakes SET due_at_ms=0 WHERE id=?',[queuedIntake.id]);
 assert.equal((await worker(async()=>{reads++;throw new Error('PRIVATE_NETWORK_ERROR');})).state,'PENDING');
 assert.equal((await intakeStatus()).items[0].reason,'PROVIDER_UNAVAILABLE');
 assert.equal((await worker()).state,'IDLE');
 assert.equal(reads,beforeFailure+1);
 const due=(id=queuedIntake.id)=>pool.query('UPDATE sales_email_reply_intakes SET due_at_ms=0 WHERE id=?',[id]);
 await due();
 const contenders=await Promise.all(Array.from({length:8},()=>worker()));
 assert.equal(contenders.filter(result=>result.state==='RECORDED').length,1);
 assert.equal(reads,beforeFailure+2);
 const [settledRows]:any=await pool.query('SELECT state,payload_cipher,claim_token FROM sales_email_reply_intakes WHERE id=?',[queuedIntake.id]);
 assert.deepEqual(settledRows,[{state:'RECORDED',payload_cipher:null,claim_token:null}]);
 await pool.query("UPDATE sales_email_reply_intakes SET state='RUNNING',payload_cipher=?,due_at_ms=0,attempts=6 WHERE id=?",[queuedIntake.payload_cipher,queuedIntake.id]);
 assert.equal((await worker()).state,'RECORDED');
 assert.equal(reads,beforeFailure+2);

 const intakeId=(id:string)=>crypto.createHash('sha256').update('email-reply-intake:'+a+':'+id).digest('hex');
 const staleId=crypto.randomUUID();
 await admit(parseSalesEmailReply(envelope(staleId),now)!);
 assert.equal((await worker(async(url,options)=>{
  await due(intakeId(staleId));
  return receiver(staleId,'Stale response must not write.')(url,options);
 })).state,'IDLE');
 assert.equal((await readSalesInbox(pool,a)).messages.some(row=>row.body==='Stale response must not write.'),false);
 assert.equal((await worker(receiver(staleId,'Reclaimed reply.'))).state,'RECORDED');

 const budgetId=crypto.randomUUID();
 await admit(parseSalesEmailReply(envelope(budgetId),now)!);
 await pool.query('UPDATE sales_email_reply_intakes SET attempts=5 WHERE id=?',[intakeId(budgetId)]);
 assert.equal((await worker(async()=>{throw new Error('PRIVATE_NETWORK_ERROR');})).state,'FAILED');
 const [failedRows]:any=await pool.query('SELECT payload_cipher,reason FROM sales_email_reply_intakes WHERE id=?',[intakeId(budgetId)]);
 assert.deepEqual(failedRows,[{payload_cipher:null,reason:'PROVIDER_UNAVAILABLE'}]);

 const expiryId=crypto.randomUUID();
 await admit(parseSalesEmailReply(envelope(expiryId),now)!);
 await pool.query('UPDATE sales_email_reply_intakes SET expires_at_ms=1 WHERE id=?',[intakeId(expiryId)]);
 assert.equal((await worker()).state,'EXPIRED');
 const [expiredRows]:any=await pool.query('SELECT payload_cipher,reason FROM sales_email_reply_intakes WHERE id=?',[intakeId(expiryId)]);
 assert.deepEqual(expiredRows,[{payload_cipher:null,reason:'EXPIRED'}]);
 const rotationId=crypto.randomUUID();
 await admit(parseSalesEmailReply(envelope(rotationId),now)!);
 await save({resendWebhookSecret:'whsec_'+crypto.randomBytes(32).toString('base64')});
 assert.equal((await worker(receiver(rotationId,'Rotated secret must not write.'))).state,'FAILED');
 const [changedRows]:any=await pool.query('SELECT reason,payload_cipher FROM sales_email_reply_intakes WHERE id=?',[intakeId(rotationId)]);
 assert.deepEqual(changedRows,[{reason:'CONFIGURATION_CHANGED',payload_cipher:null}]);
 await save();
 const tamperId=crypto.randomUUID();
 await admit(parseSalesEmailReply(envelope(tamperId),now)!);
 await pool.query('UPDATE sales_email_reply_intakes SET payload_cipher=? WHERE id=?',[queuedIntake.payload_cipher,intakeId(tamperId)]);
 assert.equal((await worker(receiver(tamperId,'Swapped payload must not write.'))).state,'FAILED');
 const [swappedRows]:any=await pool.query('SELECT reason,payload_cipher FROM sales_email_reply_intakes WHERE id=?',[intakeId(tamperId)]);
 assert.deepEqual(swappedRows,[{reason:'PAYLOAD_INVALID',payload_cipher:null}]);

 const activity=(await readSalesReport(pool,a,platformDateKey(Date.now()))).emailReplyIntake;
 assert.equal(activity.activity.admitted,6);
 assert.equal(activity.activity.recorded,2);
 assert.equal(activity.activity.failed,3);
 assert.equal(activity.activity.expired,1);
 assert.deepEqual(activity.backlog,{pending:0,running:0});
 assert.deepEqual((await readSalesReport(pool,b,platformDateKey(Date.now()))).emailReplyIntake.backlog,{pending:0,running:0});
 await assert.rejects(readSalesEmailIntakes(pool,b,queuedIntake.id),{code:'EMAIL_REPLY_CURSOR_CHANGED'});
 // Settlement audit failure must roll back both CRM and intake; a later claim can recover.
 const atomicId=crypto.randomUUID(),atomicIntake=intakeId(atomicId);
 await admit(parseSalesEmailReply(envelope(atomicId),now)!);
 const atomicFault=new Proxy(pool,{get(target,property){if(property==='getConnection')return async()=>{const c=await target.getConnection();return new Proxy(c,{get(t,k){if(k==='query')return async(q:string,v:any[])=>{if(q.startsWith('INSERT INTO autonomous_audit_logs')&&v[4]==='AGENCY_EMAIL_REPLY_INTAKE_RECORDED')throw Error('fixture atomic settlement audit fault');return t.query(q,v);};const value=Reflect.get(t,k);return typeof value==='function'?value.bind(t):value;}});};const value=Reflect.get(target,property);return typeof value==='function'?value.bind(target):value;}});
 assert.equal((await recoverSalesEmailReplies(atomicFault,()=>true,receiver(atomicId,'Atomic recovery fixture.'))).state,'PENDING');
 const [rolledBack]:any=await pool.query('SELECT id FROM sales_inbox_messages WHERE company_id=? AND provider_ref=?',[a,atomicId]);assert.equal(rolledBack.length,0);
 await due(atomicIntake);
 assert.equal((await worker(receiver(atomicId,'Atomic recovery fixture.'))).state,'RECORDED');
 const [finalIntake]:any=await pool.query('SELECT state,payload_cipher,claim_token FROM sales_email_reply_intakes WHERE id=?',[atomicIntake]);assert.deepEqual(finalIntake,[{state:'RECORDED',payload_cipher:null,claim_token:null}]);
 const [ledger]:any=await pool.query("SELECT event_type,details FROM autonomous_audit_logs WHERE company_id=? AND event_type IN ('AGENCY_EMAIL_REPLY_INTAKE_ADMITTED','AGENCY_EMAIL_REPLY_INTAKE_RECORDED') AND JSON_UNQUOTE(JSON_EXTRACT(details,'$.intakeId'))=? ORDER BY event_type",[a,atomicIntake]);
 assert.deepEqual(ledger.map((r:any)=>r.event_type),['AGENCY_EMAIL_REPLY_INTAKE_ADMITTED','AGENCY_EMAIL_REPLY_INTAKE_RECORDED']);assert.ok(!JSON.stringify(ledger).includes(atomicId));assert.ok(!JSON.stringify(ledger).includes(recipient));assert.ok(!JSON.stringify(ledger).includes('Atomic recovery fixture.'));
 console.log('Email reply atomic ledger SQL: intake admission and CRM settlement audit, rollback on audit failure, exact recovery and redacted event metadata passed.');
 const capacityValues:string[]=[],capacityArgs:any[]=[];
 for(let i=0;i<100;i++){
  capacityValues.push("(?,?,? ,?,?,'PENDING',0,?,?,?)");
  capacityArgs.push(crypto.randomBytes(32).toString('hex'),a,'a'.repeat(64),'b'.repeat(64),queuedIntake.payload_cipher,
   Date.now()+600000,Date.now()+1200000,Date.now());
 }
 await pool.query('INSERT INTO sales_email_reply_intakes(id,company_id,input_hash,secret_hash,payload_cipher,state,attempts,due_at_ms,expires_at_ms,admitted_at_ms) VALUES '+capacityValues.join(','),capacityArgs);
 await assert.rejects(admit(parseSalesEmailReply(envelope(crypto.randomUUID()),now)!),{code:'EMAIL_REPLY_CAPACITY'});
 const firstPage=await intakeStatus();
 assert.equal(firstPage.items.length,20);
 assert.ok(firstPage.nextBefore);
 const secondPage=await readSalesEmailIntakes(pool,a,firstPage.nextBefore);
 assert.equal(secondPage.items.length,20);
 assert.equal(secondPage.items.some(row=>firstPage.items.some(prev=>prev.id===row.id)),false);
 console.log('Sales Email recovery SQL: signed queue admission, encrypted scope, duplicate conflict, disabled/budget/archive gates, backoff and bounded retries, eight concurrent claims, stale write fencing, lost settlement recovery, expiry scrub, rotated secret, swapped cipher, private status and IST report passed.');
 console.log('Sales Email replies SQL: feature gate, outbound reply address, signed and independently fetched scope, early retry, canonical thread, eight-way replay, opt-out fencing, text bounds, privacy and IST counts passed.');
 console.log('Sales Email receipts SQL: duplicates and conflicts, exact accepted dispatch and tenant, sender and recipient fences, provider time, secret rotation, inbox status, IST aggregation, hard and soft bounce, independent suppression and privacy passed.');
 console.log('Sales Email SQL: default off, saved tenant sender, explicit consent and opt-out, exact approved recipient and observation, eight contenders, IST cap, inbox threading anchor, accepted receipt and no resend of uncertain outcomes passed.');
 console.log('Integration SQL: confirmed transactional save returns actual stable ID, genuine empty/missing reads, encrypted SMTP/login/API fields, null untested timestamp, tenant isolation, missing workspace refusal and affected-row deletion passed.');
}catch(error:any){console.log(JSON.stringify({fixture:'integration-persistence',stage,code:error?.code||'ASSERTION',line:error?.stack?.match(/integrationPersistenceSql.test.ts:(\d+)/)?.[1]}));process.exitCode=1;}
finally{
 delete process.env.RESEND_FREE_QUOTA_CONFIRMED;
 delete process.env.ENABLE_TENANT_SALES_EMAIL;
 delete process.env.ENABLE_TENANT_EMAIL_WEBHOOKS;
 delete process.env.ENABLE_TENANT_EMAIL_REPLIES;
 delete process.env.ENABLE_TENANT_EMAIL_REPLY_RECOVERY;
 for(const id of [a,b]){
  for(const table of ['sales_prospect_email_approvals','sales_resend_quota_reservations','sales_email_reply_intakes','sales_email_receipts','message_dispatch_intents','sales_inbox_messages','sales_contact_permissions','sales_client_policies','leads','company_integrations','autonomous_audit_logs','company_profiles_data','client_operations','agency_clients']){
   await pool.query(`DELETE FROM ${table} WHERE company_id=?`,[id]);
  }
  await pool.query('DELETE FROM companies WHERE id=?',[id]);
 }
 for(const actor of [owner,foreign]){
  await pool.query('DELETE FROM agency_memberships WHERE user_id=?',[actor.id]);
  await pool.query('DELETE FROM agencies WHERE owner_user_id=?',[actor.id]);
  await pool.query('DELETE FROM users WHERE id=?',[actor.id]);
 }
 await pool.end();
}
