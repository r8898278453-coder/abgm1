import {exitSalesWorkflows} from '../../server/salesWorkflowLifecycle';
import {appendQueueEvent} from '../../server/queueEvents';
import {WORKFLOW_REPORT_ACTIVITY} from '../../shared/salesWorkflowReporting';
import {platformDayBounds} from '../../shared/dailyWorkReport';
import {DEFAULT_BOOKING_POLICY} from '../../shared/bookingPolicy';
import {registerCalendarOAuthRoutes} from '../../server/calendarOAuthRoutes';
import {registerCalendarPushCallback,runCalendarPushLifecycle} from '../../server/calendarPush';
import {runCalendarReconciliation} from '../../server/calendarReconciliation';
import {checkReminderCalendarBeforeSend} from '../../server/calendarObservation';
import {saveBookingEvidence} from '../../server/bookingEvidence';
import {saveFulfillment} from '../../server/retention';
import assert from 'node:assert/strict';import crypto from 'node:crypto';import express from 'express';
import {saveSalesWorkflow,decideSalesWorkflow,enrollSalesWorkflow,executeSalesWorkflowJob,readSalesWorkflows,completeSalesWorkflowTask,stopSalesWorkflow,recoverSalesWorkflows} from '../../server/salesWorkflows';
import {saveSalesPolicy,saveContactPermission,saveOpportunity} from '../../server/salesWorkspace';
import {recordWhatsAppInboundLead} from '../../server/whatsAppInbound';import {claimSqlJob} from '../../server/queueSql';import {registerSalesRoutes} from '../../server/salesRoutes';import {DEFAULT_SALES_POLICY} from '../../shared/salesWorkspace';import {createKnowledgeFact,changeKnowledgeFact} from '../../server/knowledgeFacts';
if(process.env.ABGM1_LOCAL_SQL_TESTS!=='1'||process.env.DB_HOST!=='127.0.0.1'||!process.env.DB_NAME?.startsWith('abgm1_test_')||!process.env.LOCAL_SQL_CONTAINER_ID)throw new Error('Disposable SQL identity required');
const db=await import('../../server/db'),pool=await db.getDbPool();assert.ok(pool);const prefix='sw_'+crypto.randomBytes(6).toString('hex'),company=prefix+'_client',other=prefix+'_other',leadId=prefix+'_lead',users:any={},key=()=>crypto.randomBytes(32).toString('hex');let stage='setup';
const definition={name:'Reviewed inquiry',trigger:'INQUIRY',steps:[{kind:'REVIEW_MESSAGE',delayMinutes:0,instructions:'Review this inquiry using current approved facts.'},{kind:'HUMAN_HANDOFF',delayMinutes:0,instructions:'Hand the saved context to a qualified human consultant.'}]};
let calendarCalls=0;
let rotateCalendar=false;
const calendarId='clinic@group.calendar.google.com';
const calendarCredentials={calendarId,accessToken:'calendar-token-fixture',expiresAt:new Date(Date.now()+86400000).toISOString()};
let capturedEvent:any;
let exposeEvent=false;
let eventPosts=0;
let eventPatches=0,eventDeletes=0,rejectEtag=false,hideChanges=false;
let oldEvent:any;
let providerBusy=false;
let lastFreeBusy:any,changePolicyOnRead:(()=>Promise<void>)|undefined;
let watchedChannel:any,watchCalls=0,loseWatchAck=false;
const watchResource='fixture-resource-1';
const stoppedChannels:string[]=[];let loseStopAck=false;
let oauthCodeCalls=0,oauthRefreshCalls=0,expectedChallenge='',grantReadOnly=false;
const oauthScopes='https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.events.freebusy';
const calendarTransport:typeof fetch=async(url,options)=>{
 calendarCalls++;
 const target=new URL(String(url));
 if(target.href==='https://oauth2.googleapis.com/token'){
  const data=new URLSearchParams(String(options?.body));
  assert.equal(options?.method,'POST');
  assert.equal(data.get('client_id'),'fixture-calendar-client');
  assert.equal(data.get('client_secret'),'fixture-calendar-client-secret');
  if(data.get('grant_type')==='authorization_code'){
   oauthCodeCalls++;
   assert.equal(data.get('redirect_uri'),'https://calendar-fixture.example.invalid/api/oauth/google-calendar/callback');
   assert.equal(crypto.createHash('sha256').update(data.get('code_verifier')!).digest('base64url'),expectedChallenge);
   return Response.json({access_token:'calendar-token-fixture',refresh_token:'calendar-refresh-fixture',
     expires_in:3600,token_type:'Bearer',scope:grantReadOnly?'https://www.googleapis.com/auth/calendar.events.freebusy':oauthScopes});
  }
  assert.equal(data.get('grant_type'),'refresh_token');
  assert.equal(data.get('refresh_token'),'calendar-refresh-fixture');
  oauthRefreshCalls++;
  return Response.json({access_token:'calendar-token-fixture',expires_in:3600,token_type:'Bearer'});
 }
 assert.equal(target.origin,'https://www.googleapis.com');
 assert.equal((options?.headers as Record<string,string>).Authorization,'Bearer calendar-token-fixture');
 const eventsPath='/calendar/v3/calendars/'+encodeURIComponent(calendarId)+'/events';
 if(target.pathname==='/calendar/v3/channels/stop'){
  assert.equal(options?.method,'POST');
  const command=JSON.parse(String(options?.body));
  assert.equal(command.resourceId,watchResource);
  stoppedChannels.push(command.id);
  if(loseStopAck)throw Error('fixture lost Calendar stop acknowledgement');
  return new Response(null,{status:204});
 }
 if(target.pathname===eventsPath+'/watch'){
  watchCalls++;
  assert.equal(options?.method,'POST');
  watchedChannel=JSON.parse(String(options?.body));
  assert.equal(watchedChannel.address,'https://calendar-fixture.example.invalid/api/webhooks/google-calendar');
  assert.equal(watchedChannel.type,'web_hook');
  assert.equal(watchedChannel.params.ttl,'86400');
  assert.equal((await sendCalendarSignal('1','sync')).status,204);
  if(loseWatchAck)throw Error('fixture lost Calendar watch acknowledgement');
  return Response.json({id:watchedChannel.id,resourceId:watchResource,expiration:String(Date.now()+86400000)});
 }
 if(target.pathname===eventsPath){
  assert.equal(options?.method,'POST');
  assert.equal(target.searchParams.get('sendUpdates'),'none');
  capturedEvent={...JSON.parse(String(options?.body)),status:'confirmed',etag:'"event-etag-1"'};
  assert.equal(capturedEvent.attendees,undefined);
  eventPosts++;
  throw new Error('fixture lost Google acknowledgement');
 }
 if(capturedEvent && target.pathname===eventsPath+'/'+capturedEvent.id){
  const headers=options?.headers as Record<string,string>;
  if(options?.method==='PATCH'){
   eventPatches++;
   assert.equal(headers['If-Match'],capturedEvent.etag);
   assert.equal(target.searchParams.get('sendUpdates'),'none');
   if(rejectEtag)return new Response(null,{status:412});
   oldEvent=capturedEvent;
   capturedEvent={...capturedEvent,...JSON.parse(String(options.body)),etag:'"event-etag-2"'};
   throw new Error('fixture lost PATCH acknowledgement');
  }
  if(options?.method==='DELETE'){
   eventDeletes++;
   assert.equal(headers['If-Match'],capturedEvent.etag);
   assert.equal(target.searchParams.get('sendUpdates'),'none');
   capturedEvent={id:capturedEvent.id,status:'cancelled'};
   exposeEvent=false;
   throw new Error('fixture lost DELETE acknowledgement');
  }
  assert.ok(!options?.method || options.method==='GET');
  return exposeEvent ? Response.json(hideChanges && oldEvent ? oldEvent : capturedEvent) : new Response(null,{status:404});
 }
 assert.equal(String(url),'https://www.googleapis.com/calendar/v3/freeBusy');
 const input=JSON.parse(String(options?.body));
 if(rotateCalendar)await db.saveCompanyIntegration(company,'google_calendar',{status:'saved',credentials:{...calendarCredentials,accessToken:'changed-token'}});
 lastFreeBusy=input;
 if(changePolicyOnRead)await changePolicyOnRead();
 return Response.json({timeMin:input.timeMin,timeMax:input.timeMax,calendars:{[calendarId]:{busy:providerBusy?[{start:input.timeMin,end:input.timeMax}]:[]}}});
};
const app=express();registerCalendarPushCallback(app,async()=>pool);app.use(express.json());registerSalesRoutes(app,{auth:async req=>users[String(req.headers.authorization)]||null,pool:async()=>pool,calendarTransport});registerCalendarOAuthRoutes(app,{
 auth:async req=>users[String(req.headers.authorization).replace(/^Bearer /,'').split(':')[0]]||null,
 token:value=>({jti:crypto.createHash('sha256').update(value).digest('hex').slice(0,32)}),
 pool:async()=>pool,transport:calendarTransport});
const server=app.listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));const origin=`http://127.0.0.1:${(server.address() as any).port}`;
const http=async(user:string,url:string,status:number,body?:any)=>{const r=await fetch(origin+url,{method:body?'POST':'GET',headers:{Authorization:user,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});assert.equal(r.status,status);assert.equal(r.headers.get('cache-control'),'no-store');return r.json();};
const sendCalendarSignal=(number:string,state='exists',extra:Record<string,string>={})=>
 fetch(origin+'/api/webhooks/google-calendar',{method:'POST',headers:{
  'X-Goog-Channel-Id':watchedChannel.id,'X-Goog-Channel-Token':watchedChannel.token,
  'X-Goog-Resource-Id':watchResource,'X-Goog-Resource-State':state,'X-Goog-Message-Number':number,...extra}});
const snapshot=()=>readSalesWorkflows(pool!,company);
const claim=async()=>{const job=await claimSqlJob(pool!,'workflow-worker',['sales_workflow_review']);assert.ok(job);return job;};
const faultPool=(mode:'outbox'|'commit'|'audit')=>{let once=true;return new Proxy(pool!,{get(t,k){if(k==='getConnection')return async()=>{const c=await t.getConnection();return new Proxy(c,{get(c,k){if(k==='commit')return async()=>{await c.commit();if(mode==='commit'&&once){once=false;throw new Error('fixture lost acknowledgement');}};if(k==='query')return async(sql:string,args:any[])=>{if(once&&(mode==='outbox'&&sql.startsWith('INSERT INTO job_action_outbox')||mode==='audit'&&sql.startsWith('INSERT INTO autonomous_audit_logs'))){once=false;throw new Error('fixture transaction failure');}return c.query(sql,args);};const value=Reflect.get(c,k);return typeof value==='function'?value.bind(c):value;}});};const value=Reflect.get(t,k);return typeof value==='function'?value.bind(t):value;}});};
try{
 const [identity]:any=await pool.query('SELECT @@hostname hostname');assert.equal(identity[0].hostname,process.env.LOCAL_SQL_CONTAINER_ID);for(const role of ['owner','staff','approver','viewer','foreign']){const id=prefix+'_'+role;await pool.query("INSERT INTO users(id,email,password_hash,salt,full_name) VALUES (?,?,'fixture','fixture','Fixture')",[id,id+'@example.invalid']);users[role]=await db.findUserById(id);}
 await db.createCompany({id:company,user_id:users.owner.id,name:'Client',category:'Services',city:'Pune'});await db.createCompany({id:other,user_id:users.foreign.id,name:'Other',category:'Services',city:'Pune'});const [mapping]:any=await pool.query('SELECT agency_id FROM agency_clients WHERE company_id=?',[company]);for(const [u,role]of [['staff','STAFF'],['approver','APPROVER'],['viewer','VIEWER']]){await pool.query('INSERT INTO agency_memberships(agency_id,user_id,role) VALUES (?,?,?)',[mapping[0].agency_id,users[u].id,role]);await pool.query('INSERT INTO client_assignments(company_id,agency_id,user_id,role) VALUES (?,?,?,?)',[company,mapping[0].agency_id,users[u].id,role]);}
 await pool.query("INSERT INTO leads(id,company_id,name,phone,service,stage,source) VALUES (?,?,'Customer','+919999999999','Consulting','new','Manual')",[leadId,company]);await saveSalesPolicy(pool,users.owner,company,{expectedVersion:'0',policy:{...DEFAULT_SALES_POLICY,quietStart:null,quietEnd:null}});let permissionVersion='1';await saveContactPermission(pool,users.owner,company,{expectedVersion:'0',channel:'WHATSAPP',address:'+919999999999',state:'ALLOWED',evidence:'Owner reviewed recorded customer permission'});
 stage='draft-replay';const createKey=key();const drafts=await Promise.all(Array.from({length:8},()=>saveSalesWorkflow(pool!,users.staff,company,null,{expectedVersion:'0',definition},createKey)));const workflowId=drafts[0].id!;assert.ok(drafts.every(d=>d.id===workflowId));assert.equal(drafts.filter(d=>!('reused' in d)).length,1);await assert.rejects(saveSalesWorkflow(pool,users.staff,company,null,{expectedVersion:'0',definition:{...definition,name:'Changed'}},createKey),{code:'WORKFLOW_REQUEST_CONFLICT'});await assert.rejects(decideSalesWorkflow(pool,users.staff,company,workflowId,{expectedVersion:'1',decision:'APPROVE',note:'Must not approve'}),{code:'WORKFLOW_ACCESS_DENIED'});
 stage='approval-race';const approvals=await Promise.allSettled(Array.from({length:8},()=>decideSalesWorkflow(pool!,users.approver,company,workflowId,{expectedVersion:'1',decision:'APPROVE',note:'Reviewed this exact definition and allowed internal tasks'})));assert.equal(approvals.filter(r=>r.status==='fulfilled').length,1);
 const enrollmentBody=(requestKey=key())=>({workflowId,workflowVersion:'2',leadId,requestKey,evidence:'Operator confirmed the inquiry and recorded customer permission'});
 stage='enrollment';const body=enrollmentBody();const enrolls=await Promise.all(Array.from({length:8},()=>enrollSalesWorkflow(pool!,users.staff,company,body)));const enrollment=enrolls[0];assert.ok(enrolls.every(e=>e.id===enrollment.id));const [jobs]:any=await pool.query("SELECT COUNT(*) total FROM job_queue WHERE company_id=? AND job_type='sales_workflow_review'",[company]);assert.equal(Number(jobs[0].total),1);await assert.rejects(enrollSalesWorkflow(pool,users.staff,company,enrollmentBody()),{code:'WORKFLOW_ALREADY_ACTIVE'});await assert.rejects(enrollSalesWorkflow(pool,users.staff,other,body),{code:'WORKFLOW_ACCESS_DENIED'});
 stage='task-execute';let job=await claim();assert.equal((await executeSalesWorkflowJob(pool,job)).status,'SUCCEEDED');let data=await snapshot();let task=data.tasks.find((t:any)=>t.state==='PENDING')!;assert.equal(task.details.messageSent,false);assert.equal(data.enrollments.find((e:any)=>e.id===enrollment.id)?.state,'WAITING_REVIEW');const [dispatches]:any=await pool.query('SELECT COUNT(*) total FROM message_dispatch_intents WHERE company_id=?',[company]);assert.equal(Number(dispatches[0].total),0);await assert.rejects(completeSalesWorkflowTask(pool,users.staff,company,task.id,{expectedVersion:task.version,enrollmentVersion:task.enrollmentVersion,decision:'COMPLETE_REVIEW',note:'Must not approve'}),{code:'WORKFLOW_ACCESS_DENIED'});
 stage='task-race';const completed=await Promise.allSettled(Array.from({length:8},()=>completeSalesWorkflowTask(pool!,users.approver,company,task.id,{expectedVersion:task.version,enrollmentVersion:task.enrollmentVersion,decision:'COMPLETE_REVIEW',note:'Internal review completed; no message was sent'})));assert.equal(completed.filter(r=>r.status==='fulfilled').length,1);job=await claim();assert.equal((await executeSalesWorkflowJob(pool,job)).status,'SUCCEEDED');data=await snapshot();task=data.tasks.find((t:any)=>t.state==='PENDING')!;await completeSalesWorkflowTask(pool,users.approver,company,task.id,{expectedVersion:task.version,enrollmentVersion:task.enrollmentVersion,decision:'COMPLETE_REVIEW',note:'Consultant handoff reviewed'});assert.equal((await snapshot()).enrollments.find((e:any)=>e.id===enrollment.id)?.state,'COMPLETED');
 const lead={name:'Customer',company:'Inquiry',phone:'+919999999999',service:'Consulting',budget:'Unknown',stage:'new',intent_score:null,source:'WhatsApp',notes:'Message',ai_suggested_reply:''};
 stage='reply-exit';const reply=await enrollSalesWorkflow(pool,users.staff,company,enrollmentBody());job=await claim();await executeSalesWorkflowJob(pool,job);await recordWhatsAppInboundLead(pool,company,'workflow-reply',lead,{body:'Please call me instead',kind:'text'});data=await snapshot();assert.equal(data.enrollments.find((e:any)=>e.id===reply.id)?.exit_reason,'CONTACT_REPLIED');assert.ok(data.tasks.filter((t:any)=>t.enrollment_id===reply.id).every((t:any)=>t.state==='CANCELLED'));
 stage='reply-review-race';const raced=await enrollSalesWorkflow(pool,users.staff,company,enrollmentBody());job=await claim();await executeSalesWorkflowJob(pool,job);task=(await snapshot()).tasks.find((t:any)=>t.enrollment_id===raced.id)!;await Promise.allSettled([completeSalesWorkflowTask(pool,users.approver,company,task.id,{expectedVersion:task.version,enrollmentVersion:task.enrollmentVersion,decision:'COMPLETE_REVIEW',note:'Review racing a new reply'}),recordWhatsAppInboundLead(pool,company,'workflow-race-reply',lead,{body:'I have another question',kind:'text'})]);assert.equal((await snapshot()).enrollments.find((e:any)=>e.id===raced.id)?.state,'EXITED');
 stage='optout';const stop=await enrollSalesWorkflow(pool,users.staff,company,enrollmentBody());await recordWhatsAppInboundLead(pool,company,'workflow-optout',lead,{body:'STOP',kind:'text'});assert.equal((await snapshot()).enrollments.find((e:any)=>e.id===stop.id)?.exit_reason,'CONTACT_OPTED_OUT');await assert.rejects(enrollSalesWorkflow(pool,users.staff,company,enrollmentBody()),{code:'WORKFLOW_PERMISSION_REQUIRED'});await saveContactPermission(pool,users.owner,company,{expectedVersion:'2',channel:'WHATSAPP',address:'+919999999999',state:'ALLOWED',evidence:'Customer explicitly opted in again'});permissionVersion='3';
 stage='tenant calendar observation';
 const calendarPath=`/api/companies/${company}/sales/leads/${leadId}/calendar-check`;
 const window={kind:'AVAILABILITY',startAt:new Date(Date.now()+3600000).toISOString(),endAt:new Date(Date.now()+7200000).toISOString()};
 await http('staff',calendarPath,409,window);
 await db.saveCompanyIntegration(company,'google_calendar',{status:'saved',credentials:calendarCredentials});
 await http('viewer',calendarPath,403,window);
 await http('foreign',calendarPath,403,window);
 await http('staff',calendarPath,400,{...window,calendarId:'foreign-calendar'});
 assert.equal(calendarCalls,0);
 const observed=await http('staff',calendarPath,200,window);
 assert.equal(observed.calendar.status,'FREE');
 assert.ok(!JSON.stringify(observed).includes('calendar-token-fixture'));
 rotateCalendar=true;
 assert.equal((await http('staff',calendarPath,409,window)).error,'CALENDAR_CONNECTION_CHANGED');
 assert.equal(calendarCalls,2);
 console.log('Calendar SQL/HTTP: scoped configured calendar, viewer and foreign denial, no credential disclosure and rotation during provider call passed.');

 stage='booking confirmation and workflow exit';
 const bookingPath=`/api/companies/${company}/sales/leads/${leadId}/booking-evidence`;
 assert.equal((await http('viewer',bookingPath,200)).booking,null);
 await http('foreign',bookingPath,403);
 const activeOnBooking=await enrollSalesWorkflow(pool,users.staff,company,enrollmentBody());
 const staleJob=await claim();
 const future=new Date(Date.now()+3600000);
 const end=new Date(future.getTime()+1800000);
 const confirm={operation:'CONFIRM',requestKey:key(),expectedVersion:'0',externalEventId:'calendar-event-fixture',startAt:future.toISOString(),endAt:end.toISOString()};
 await http('viewer',bookingPath,403,confirm);
 await http('staff',bookingPath,400,{...confirm,startAt:end.toISOString(),endAt:future.toISOString()});
 await assert.rejects(saveBookingEvidence(faultPool('audit'),users.staff,company,leadId,confirm));
 assert.equal((await http('owner',bookingPath,200)).booking,null);
 assert.equal((await snapshot()).enrollments.find((item:any)=>item.id===activeOnBooking.id)?.state,'ACTIVE');
 const confirmations=await Promise.all(Array.from({length:8},()=>http('staff',bookingPath,200,confirm)));
 assert.equal(confirmations.filter(result=>result.reused===false).length,1);
 assert.ok(confirmations.every(result=>result.booking.version==='1'));
 assert.equal((await snapshot()).enrollments.find((item:any)=>item.id===activeOnBooking.id)?.exit_reason,'BOOKING_RECORDED');
 assert.notEqual((await executeSalesWorkflowJob(pool,staleJob)).status,'SUCCEEDED');
 await assert.rejects(enrollSalesWorkflow(pool,users.staff,company,enrollmentBody()),{code:'BOOKING_RECORDED'});
 await http('staff',bookingPath,409,{...confirm,externalEventId:'changed'});
 await http('staff',bookingPath,409,{...confirm,operation:'RESCHEDULE',expectedVersion:'1',requestKey:key(),externalEventId:'different-event'});
 const reschedule={...confirm,operation:'RESCHEDULE',expectedVersion:'1',requestKey:key(),startAt:new Date(future.getTime()+900000).toISOString()};
 assert.equal((await http('staff',bookingPath,200,reschedule)).booking.version,'2');
 const cancel={operation:'CANCEL',expectedVersion:'2',requestKey:key()};
 assert.equal((await http('staff',bookingPath,200,cancel)).booking.state,'CANCELLED');
 assert.equal((await http('staff',bookingPath,200,confirm)).booking.version,'1');
 assert.equal((await http('viewer',bookingPath,200)).booking.version,'3');
 assert.equal((await snapshot()).enrollments.find((item:any)=>item.id===activeOnBooking.id)?.state,'EXITED');
 console.log('Booking evidence SQL/HTTP: eight identical confirmations, rollback, stale worker fencing, reschedule/cancel CAS and no workflow revival passed.');

 stage='calendar create and recovery';
 rotateCalendar=false;
 await db.saveCompanyIntegration(company,'google_calendar',{status:'saved',credentials:calendarCredentials});
 const calendarLeadBase=calendarPath.replace(/calendar-check$/,'');
 const createPath=calendarLeadBase+'calendar-create';
 const command={requestKey:key(),expectedVersion:'3',startAt:window.startAt,endAt:window.endAt,reminderMinutes:15};
 assert.equal((await http('owner',bookingPath,200)).calendarCreateEnabled,false);
 assert.equal((await http('owner',createPath,409,command)).error,'CALENDAR_CREATE_DISABLED');
 const calendarEnrollment=await enrollSalesWorkflow(pool,users.staff,company,enrollmentBody());
 process.env.ENABLE_CALENDAR_CREATE='true';
 await http('viewer',createPath,403,command);
 await http('foreign',createPath,403,command);
 providerBusy=true;
 assert.equal((await http('staff',createPath,409,{...command,requestKey:key()})).error,'CALENDAR_SLOT_BUSY');
 assert.equal(eventPosts,0);
 providerBusy=false;
 const pendingWrites=await Promise.all(Array.from({length:8},()=>http('staff',createPath,200,command)));
 const pendingId=pendingWrites[0].calendarIntent.requestId;
 assert.ok(pendingWrites.every(result=>result.calendarIntent.requestId===pendingId && result.calendarIntent.state==='PENDING_REVIEW'));
 assert.equal(eventPosts,1);
 assert.equal((await http('owner',bookingPath,200)).pendingCalendarRequestId,pendingId);
 const salesReportPath=`/api/companies/${company}/sales/report`;
 assert.equal((await http('viewer',salesReportPath,200)).report.backlog.pendingCalendarCreations,1);
 assert.equal((await http('staff',createPath,409,{...command,requestKey:key()})).error,'CALENDAR_LOCAL_CONFLICT');
 assert.equal((await http('staff',bookingPath,409,{...confirm,expectedVersion:'3',requestKey:key()})).error,'CALENDAR_RECONCILIATION_REQUIRED');
 const verifyPath=calendarLeadBase+'calendar-intents/'+pendingId+'/reconcile';
 await http('viewer',verifyPath,403,{});
 await http('foreign',verifyPath,403,{});
 assert.equal((await http('owner',verifyPath,200,{})).calendarIntent.state,'PENDING_REVIEW');
 delete process.env.ENABLE_CALENDAR_CREATE;
 exposeEvent=true;
 assert.equal((await http('owner',verifyPath,200,{})).calendarIntent.state,'CONFIRMED');
 assert.equal((await http('staff',createPath,200,command)).calendarIntent.state,'CONFIRMED');
 assert.equal(eventPosts,1);
 const calendarBooking=await http('viewer',bookingPath,200);
 assert.equal(calendarBooking.pendingCalendarRequestId,null);
 assert.equal(calendarBooking.booking.version,'4');
 assert.equal(calendarBooking.booking.source,'GOOGLE_CALENDAR_VERIFIED');
 const calendarReport=(await http('viewer',salesReportPath,200)).report;
 assert.equal(calendarReport.backlog.pendingCalendarCreations,0);
 assert.equal(calendarReport.activity.AGENCY_SALES_CALENDAR_BOOKING_VERIFIED,1);
 assert.equal(calendarBooking.booking.externalEventId,capturedEvent.id);
 assert.deepEqual(capturedEvent.reminders,{useDefault:false,overrides:[{method:'popup',minutes:15}]});
 assert.equal((await snapshot()).enrollments.find((item:any)=>item.id===calendarEnrollment.id)?.exit_reason,'BOOKING_RECORDED');
 stage='calendar reschedule and cancellation';
 const changePath=calendarLeadBase+'calendar-change';
 const move={operation:'RESCHEDULE',requestKey:key(),expectedVersion:'4',
  startAt:new Date(Date.parse(window.endAt)+3600000).toISOString(),
  endAt:new Date(Date.parse(window.endAt)+7200000).toISOString(),reminderMinutes:0};
 await http('owner',changePath,409,move);
 process.env.ENABLE_CALENDAR_CREATE='true';
 await http('viewer',changePath,403,move);
 await http('foreign',changePath,403,move);
 assert.equal((await http('staff',changePath,409,{...move,startAt:window.startAt})).error,'CALENDAR_RESCHEDULE_OVERLAPS_CURRENT');
 rejectEtag=true;
 assert.equal((await http('staff',changePath,409,{...move,requestKey:key()})).error,'CALENDAR_EVENT_CHANGED');
 rejectEtag=false;
 hideChanges=true;
 const moves=await Promise.all(Array.from({length:8},()=>http('staff',changePath,200,move)));
 assert.ok(moves.every(result=>result.calendarIntent.state==='PENDING_REVIEW'));
 assert.equal(eventPatches,2);
 const pendingCalendarReport=(await http('viewer',salesReportPath,200)).report;
 assert.equal(pendingCalendarReport.backlog.pendingCalendarCreations,0);
 assert.equal(pendingCalendarReport.backlog.pendingCalendarChanges,1);
 assert.deepEqual(capturedEvent.reminders,{useDefault:false,overrides:[]});
 const restoreMovePath=calendarLeadBase+'calendar-intents/'+moves[0].calendarIntent.requestId+'/reconcile';
 assert.equal((await http('owner',restoreMovePath,200,{})).calendarIntent.state,'PENDING_REVIEW');
 hideChanges=false;
 assert.equal((await http('owner',restoreMovePath,200,{})).calendarIntent.state,'CONFIRMED');
 assert.equal((await http('staff',changePath,200,move)).calendarIntent.state,'CONFIRMED');
 assert.equal(eventPatches,2);
 const moved=(await http('viewer',bookingPath,200)).booking;
 assert.equal(moved.version,'5');
 assert.equal(moved.source,'GOOGLE_CALENDAR_VERIFIED');
 assert.equal(moved.startAtMs,Date.parse(move.startAt));
 const cancelGoogle={operation:'CANCEL',requestKey:key(),expectedVersion:'5'};
 const pendingCancellation=(await http('owner',changePath,200,cancelGoogle)).calendarIntent;
 assert.equal(pendingCancellation.state,'PENDING_REVIEW');
 assert.equal(eventDeletes,1);
 const restoreCancelPath=calendarLeadBase+'calendar-intents/'+pendingCancellation.requestId+'/reconcile';
 assert.equal((await http('owner',restoreCancelPath,200,{})).calendarIntent.state,'PENDING_REVIEW');
 assert.equal((await http('viewer',bookingPath,200)).booking.state,'CONFIRMED');
 delete process.env.ENABLE_CALENDAR_CREATE;
 exposeEvent=true;
 assert.equal((await http('staff',restoreCancelPath,200,{})).calendarIntent.state,'CONFIRMED');
 assert.equal((await http('owner',changePath,200,cancelGoogle)).calendarIntent.state,'CONFIRMED');
 assert.equal(eventDeletes,1);
 const cancelled=(await http('viewer',bookingPath,200)).booking;
 assert.equal(cancelled.version,'6');
 assert.equal(cancelled.state,'CANCELLED');
 const calendarChangesReport=(await http('viewer',salesReportPath,200)).report;
 assert.equal(calendarChangesReport.activity.AGENCY_SALES_CALENDAR_RESCHEDULE_VERIFIED,1);
 assert.equal(calendarChangesReport.activity.AGENCY_SALES_CALENDAR_CANCEL_VERIFIED,1);
 assert.equal(calendarChangesReport.backlog.pendingCalendarChanges,0);
 console.log('Calendar reschedule and cancellation SQL/HTTP: current ETag, one accepted conditional mutation, lost responses, absent versus cancelled evidence, popup reminders and IST audit passed.');
 console.log('Calendar create SQL/HTTP: default off, role denial, busy rejection, eight concurrent requests with one provider POST, exact recovery, booking race fence and follow-up exit passed.');

 stage='external calendar observation';
 const refreshPath=calendarLeadBase+'calendar-refresh';
 process.env.ENABLE_CALENDAR_CREATE='true';
 const newBooking={...command,expectedVersion:'6',requestKey:key()};
 assert.equal((await http('staff',createPath,200,newBooking)).calendarIntent.state,'CONFIRMED');
 delete process.env.ENABLE_CALENDAR_CREATE;
 const readOnlyMutationCount=eventPosts+eventPatches+eventDeletes;
 const refreshCommand={expectedVersion:'7'};
 await http('foreign',refreshPath,403,refreshCommand);
 await http('viewer',refreshPath,403,refreshCommand);
 await http('staff',refreshPath,400,{...refreshCommand,eventId:'arbitrary-event'});
 const reminderDraft=await saveSalesWorkflow(pool,users.staff,company,null,{expectedVersion:'0',definition:{
  name:'Appointment change fixture',trigger:'APPOINTMENT_REMINDER',steps:[
   {kind:'REVIEW_MESSAGE',delayMinutes:0,instructions:'Review the saved appointment and permission.'},
  ]}},key());
 await decideSalesWorkflow(pool,users.approver,company,reminderDraft.id!,{expectedVersion:'1',decision:'APPROVE',note:'Approved exact reminder review workflow'});
 const reminder=await enrollSalesWorkflow(pool,users.staff,company,{...enrollmentBody(),
  workflowId:reminderDraft.id!,appointmentReminder:{bookingVersion:'7',minutesBefore:5}});
 exposeEvent=false;
 assert.equal((await http('staff',refreshPath,503,refreshCommand)).error,'CALENDAR_EVENT_OBSERVATION_UNAVAILABLE');
 assert.equal((await http('viewer',bookingPath,200)).booking.version,'7');
 assert.equal((await snapshot()).enrollments.find(item=>item.id===reminder.id)?.state,'ACTIVE');
 exposeEvent=true;
 assert.equal((await http('staff',refreshPath,200,refreshCommand)).calendarRefresh.state,'UNCHANGED');
 const originalMarker=capturedEvent.extendedProperties;
 capturedEvent.extendedProperties={private:{abgmBookingIntent:key()}};
 await http('staff',refreshPath,503,refreshCommand);
 capturedEvent.extendedProperties=originalMarker;
 capturedEvent.start={dateTime:new Date(Date.parse(newBooking.startAt)+600000).toISOString()};
 capturedEvent.end={dateTime:new Date(Date.parse(newBooking.endAt)+600000).toISOString()};
 assert.equal(await checkReminderCalendarBeforeSend(pool,users.owner.id,company,leadId,'7',calendarTransport),
  'APPOINTMENT_PROVIDER_CHANGED');
 assert.deepEqual((await http('staff',refreshPath,200,refreshCommand)).calendarRefresh,{state:'RESCHEDULED',version:'8'});
 assert.equal((await snapshot()).enrollments.find(item=>item.id===reminder.id)?.exit_reason,'APPOINTMENT_CHANGED');
 await http('staff',refreshPath,409,refreshCommand);
 assert.equal((await http('viewer',bookingPath,200)).booking.source,'GOOGLE_CALENDAR_VERIFIED');
 capturedEvent={id:capturedEvent.id,status:'cancelled'};
 assert.deepEqual((await http('staff',refreshPath,200,{expectedVersion:'8'})).calendarRefresh,{state:'CANCELLED',version:'9'});
 assert.equal((await http('viewer',bookingPath,200)).booking.state,'CANCELLED');
 assert.equal(eventPosts+eventPatches+eventDeletes,readOnlyMutationCount);
 const importedCalendarReport=(await http('viewer',salesReportPath,200)).report;
 assert.equal(importedCalendarReport.activity.AGENCY_SALES_CALENDAR_EXTERNAL_RESCHEDULE,1);
 assert.equal(importedCalendarReport.activity.AGENCY_SALES_CALENDAR_EXTERNAL_CANCEL,1);
 process.env.ENABLE_CALENDAR_CREATE='true';
 assert.equal((await http('staff',createPath,200,{...newBooking,expectedVersion:'9',requestKey:key()})).calendarIntent.state,'CONFIRMED');
 delete process.env.ENABLE_CALENDAR_CREATE;
 capturedEvent.start={dateTime:new Date(Date.now()-3600000).toISOString()};
 capturedEvent.end={dateTime:new Date(Date.now()-1800000).toISOString()};
 assert.deepEqual((await http('staff',refreshPath,200,{expectedVersion:'10'})).calendarRefresh,{state:'RESCHEDULED',version:'11'});
 assert.ok((await http('viewer',bookingPath,200)).booking.endAtMs<Date.now());
 console.log('External Calendar SQL/HTTP: scoped roles, missing and mismatched event evidence, unchanged and moved event, exact cancellation, stale revision, reminder exit, past move and GET-only provider traffic passed.');

 stage='automatic calendar reconciliation';
 process.env.ENABLE_CALENDAR_CREATE='true';
 const scheduledBooking={...newBooking,expectedVersion:'11',requestKey:key()};
 const scheduled=(await http('staff',createPath,200,scheduledBooking)).calendarIntent;
 assert.equal(scheduled.state,'CONFIRMED');
 delete process.env.ENABLE_CALENDAR_CREATE;
 const bookingRev='12',originId=scheduled.requestId;
 const poll=()=>runCalendarReconciliation(pool!,()=>true,calendarTransport);
 const inspectSync=async()=>{
  const [rows]:any=await pool!.query('SELECT sync_status,sync_claim,sync_failures,sync_due_ms FROM sales_calendar_intents WHERE company_id=? AND id=?',[company,originId]);
  return rows[0];
 };
 const makeDue=()=>pool!.query('UPDATE sales_calendar_intents SET sync_due_ms=0 WHERE company_id=? AND id=?',[company,originId]);
 assert.equal((await poll()).calendarSyncEnabled,false);
 process.env.ENABLE_CALENDAR_RECONCILIATION='true';
 assert.equal((await runCalendarReconciliation(pool,()=>false,calendarTransport)).calendarSyncChecked,0);
 const beforePoll=calendarCalls;
 const polls=await Promise.all(Array.from({length:8},poll));
 assert.equal(polls.reduce((total,result)=>total+result.calendarSyncChecked,0),1);
 assert.equal(calendarCalls-beforePoll,1);
 assert.equal((await inspectSync()).sync_status,'UNCHANGED');
 assert.equal((await http('staff',bookingPath,200)).booking.version,bookingRev);
 assert.equal((await poll()).calendarSyncChecked,0);

 await makeDue();
 exposeEvent=false;
 assert.equal((await poll()).calendarSyncUnavailable,1);
 const unavailableSync=await inspectSync();
 assert.equal(unavailableSync.sync_status,'UNAVAILABLE');
 assert.equal(Number(unavailableSync.sync_failures),1);
 assert.equal((await http('viewer',salesReportPath,200)).report.backlog.calendarReconciliationUnavailable,1);
 assert.equal((await http('staff',bookingPath,200)).booking.version,bookingRev);
 exposeEvent=true;
 capturedEvent.start={dateTime:new Date(Date.parse(scheduledBooking.startAt)+900000).toISOString()};
 capturedEvent.end={dateTime:new Date(Date.parse(scheduledBooking.endAt)+900000).toISOString()};
 await makeDue();
 const staleWorker:typeof fetch=async(url,request)=>{
  const response=await calendarTransport(url,request);
  await pool!.query('UPDATE sales_calendar_intents SET sync_claim=? WHERE company_id=? AND id=?',[key(),company,originId]);
  return response;
 };
 await runCalendarReconciliation(pool,()=>true,staleWorker);
 assert.equal((await http('staff',bookingPath,200)).booking.version,bookingRev);
 await makeDue();
 assert.equal((await poll()).calendarSyncChanged,1);
 assert.equal((await http('staff',bookingPath,200)).booking.version,'13');
 assert.equal((await inspectSync()).sync_claim,null);
 assert.equal((await http('viewer',salesReportPath,200)).report.backlog.calendarReconciliationUnavailable,0);
 capturedEvent={id:capturedEvent.id,status:'cancelled'};
 await makeDue();
 assert.equal((await poll()).calendarSyncChanged,1);
 assert.equal((await http('staff',bookingPath,200)).booking.state,'CANCELLED');
 const syncActivity=(await http('viewer',salesReportPath,200)).report.activity;
 assert.equal(syncActivity.AGENCY_SALES_CALENDAR_SYNC_RESCHEDULE,1);
 assert.equal(syncActivity.AGENCY_SALES_CALENDAR_SYNC_CANCEL,1);
 delete process.env.ENABLE_CALENDAR_RECONCILIATION;
 console.log('Automatic Calendar SQL: default-off and budget gates, eight contenders with one GET, unavailable backoff, stale claim fencing, restart recovery, automatic move/cancel and IST counts passed.');

 stage='calendar push admission';
 const watchPath=`/api/companies/${company}/sales/calendar-push`;
 assert.equal((await http('owner',watchPath,200)).channel.enabled,false);
 await http('staff',watchPath,403,{action:'REGISTER'});
 await http('foreign',watchPath,403,{action:'REGISTER'});
 await http('owner',watchPath,409,{action:'REGISTER'});
 process.env.ENABLE_CALENDAR_RECONCILIATION='true';
 process.env.ENABLE_CALENDAR_PUSH='true';
 process.env.PUBLIC_APP_URL='https://calendar-fixture.example.invalid';
 await http('owner',watchPath,400,{action:'REGISTER',callback:'https://unexpected.invalid'});
 const watchResponses=await Promise.all(Array.from({length:8},()=>fetch(origin+watchPath,{
  method:'POST',headers:{Authorization:'owner','Content-Type':'application/json'},body:JSON.stringify({action:'REGISTER'})})));
 assert.equal(watchResponses.filter(response=>response.status===200).length,1);
 assert.equal(watchResponses.filter(response=>response.status===409).length,7);
 assert.equal(watchCalls,1);
 const watchStatus=await http('owner',watchPath,200);
 assert.equal(watchStatus.channel.state,'ACTIVE');
 assert.ok(!JSON.stringify(watchStatus).includes(watchedChannel.token));
 assert.ok(!JSON.stringify(watchStatus).includes(watchResource));
 const [credentials]:any=await pool.query('SELECT token_hash,CAST(last_message AS CHAR) lastMessage FROM calendar_push_channels WHERE company_id=?',[company]);
 assert.notEqual(credentials[0].token_hash,watchedChannel.token);
 assert.equal(credentials[0].lastMessage,'0');

 process.env.ENABLE_CALENDAR_CREATE='true';
 const pushBooking={...newBooking,expectedVersion:'14',requestKey:key()};
 const pushIntent=(await http('staff',createPath,200,pushBooking)).calendarIntent;
 delete process.env.ENABLE_CALENDAR_CREATE;
 assert.equal(pushIntent.state,'CONFIRMED');
 const pushOrigin=pushIntent.requestId;
 const reschedulePoll=()=>pool!.query('UPDATE sales_calendar_intents SET sync_due_ms=(UNIX_TIMESTAMP()+500)*1000 WHERE id=?',[pushOrigin]);
 const isDue=async()=>{
  const [rows]:any=await pool!.query('SELECT sync_due_ms<=UNIX_TIMESTAMP(CURRENT_TIMESTAMP(3))*1000 ready FROM sales_calendar_intents WHERE id=?',[pushOrigin]);
  return Number(rows[0].ready)===1;
 };
 await reschedulePoll();
 assert.equal(await isDue(),false);
 assert.equal((await sendCalendarSignal('2','exists',{'X-Goog-Channel-Token':'0'.repeat(64)})).status,404);
 assert.equal((await sendCalendarSignal('2','exists',{'X-Goog-Resource-Id':'different-resource'})).status,404);
 assert.equal((await sendCalendarSignal('18446744073709551616')).status,404);
 assert.equal(await isDue(),false);
 const providerReadsBeforePush=calendarCalls;
 const notifications=await Promise.all(Array.from({length:8},()=>sendCalendarSignal('3')));
 assert.ok(notifications.every(response=>response.status===204));
 assert.equal(calendarCalls,providerReadsBeforePush);
 assert.equal(await isDue(),true);
 assert.equal((await http('viewer',bookingPath,200)).booking.version,'15');
 await reschedulePoll();
 await pool.query('UPDATE calendar_push_channels SET last_wake_ms=0 WHERE company_id=?',[company]);
 assert.equal((await sendCalendarSignal('3')).status,204);
 assert.equal((await sendCalendarSignal('2')).status,204);
 assert.equal(await isDue(),false);
 assert.equal((await sendCalendarSignal('4','not_exists')).status,204);
 assert.equal(await isDue(),true);
 const polledAfterHint=await runCalendarReconciliation(pool,()=>true,calendarTransport);
 assert.equal(polledAfterHint.calendarSyncChecked,1);
 assert.equal(polledAfterHint.calendarSyncChanged,0);
 assert.equal((await http('viewer',bookingPath,200)).booking.version,'15');
 await saveBookingEvidence(pool,users.owner,company,leadId,{operation:'CANCEL',expectedVersion:'15',requestKey:key()});
 const ageChannel=async()=>{
  await pool!.query('UPDATE calendar_push_channels SET expires_at_ms=(UNIX_TIMESTAMP()+1800)*1000,requested_at_ms=0,renew_after_ms=0 WHERE company_id=?',[company]);
  await pool!.query("UPDATE calendar_push_jobs SET requested_at_ms=0 WHERE company_id=? AND kind='WATCH'",[company]);
 };
 await ageChannel();
 const originalChannel=watchedChannel;
 const lifecycle=()=>runCalendarPushLifecycle(pool!,()=>true,calendarTransport);
 assert.equal((await lifecycle()).calendarPushRenewed,0);
 process.env.ENABLE_CALENDAR_PUSH_RENEWAL='true';
 assert.equal((await lifecycle()).calendarPushRenewed,1);
 assert.equal(watchCalls,2);
 assert.equal(stoppedChannels.length,0);
 assert.equal((await sendCalendarSignal('10','exists',{'X-Goog-Channel-Id':originalChannel.id,'X-Goog-Channel-Token':originalChannel.token})).status,404);
 const abandonedStop=crypto.randomBytes(16).toString('hex');
 await pool!.query(`INSERT INTO calendar_push_jobs
   (channel_id,kind,company_id,manager_id,calendar_hash,resource_id,state,requested_at_ms,expires_at_ms)
   SELECT ?,'STOP',company_id,manager_id,calendar_hash,resource_id,'IN_PROGRESS',(UNIX_TIMESTAMP()-300)*1000,expires_at_ms
   FROM calendar_push_jobs WHERE channel_id=? AND kind='STOP'`,[abandonedStop,originalChannel.id]);
 const stopResults=await Promise.all(Array.from({length:8},lifecycle));
 assert.equal(stopResults.reduce((n,r)=>n+r.calendarPushUnconfirmed,0),1);
 const [abandonedRows]:any=await pool!.query("SELECT state FROM calendar_push_jobs WHERE channel_id=? AND kind='STOP'",[abandonedStop]);
 assert.equal(abandonedRows[0]?.state,'UNKNOWN');
 assert.equal(stopResults.reduce((n,r)=>n+r.calendarPushStopped,0),1);
 assert.deepEqual(stoppedChannels,[originalChannel.id]);
 assert.equal((await http('owner',watchPath,200)).channel.stopState,'STOPPED');

 const usableChannel=watchedChannel;
 await ageChannel();
 loseWatchAck=true;
 assert.equal((await lifecycle()).calendarPushUnconfirmed,1);
 assert.equal(watchCalls,3);
 const pendingRenewal=(await http('owner',watchPath,200)).channel;
 assert.equal(pendingRenewal.state,'ACTIVE');
 assert.equal(pendingRenewal.renewalPending,true);
 assert.equal((await sendCalendarSignal('2')).status,404);
 const oldHeaders={'X-Goog-Channel-Id':usableChannel.id,'X-Goog-Channel-Token':usableChannel.token};
 assert.equal((await sendCalendarSignal('2','exists',oldHeaders)).status,204);
 await http('owner',watchPath,409,{action:'REGISTER'});
 assert.equal(watchCalls,3);
 await http('owner',watchPath,200,{action:'DISABLE'});
 assert.equal((await http('owner',watchPath,200)).channel.state,'DISABLED');
 assert.equal((await sendCalendarSignal('3','exists',oldHeaders)).status,404);
 assert.equal((await sendCalendarSignal('1','sync')).status,404);
 loseStopAck=true;
 assert.equal((await lifecycle()).calendarPushUnconfirmed,1);
 assert.equal((await http('owner',watchPath,200)).channel.stopState,'UNKNOWN');
 assert.equal((await lifecycle()).calendarPushUnconfirmed,0);
 assert.deepEqual(stoppedChannels,[originalChannel.id,usableChannel.id]);
 delete process.env.ENABLE_CALENDAR_PUSH_RENEWAL;
 delete process.env.ENABLE_CALENDAR_PUSH;
 delete process.env.ENABLE_CALENDAR_RECONCILIATION;
 delete process.env.PUBLIC_APP_URL;
 console.log('Calendar push SQL/HTTP: manager scope, one provider registration, early sync, hidden secrets, atomic duplicate/order fencing, pull-only wake, automatic renewal, exact stop CAS and concurrent stale recovery, old-channel continuity and ambiguous-ack fencing passed.');

 stage='calendar OAuth authorization and refresh';
 process.env.PUBLIC_APP_URL='https://calendar-fixture.example.invalid';
 process.env.GOOGLE_CALENDAR_OAUTH_CLIENT_ID='fixture-calendar-client';
 process.env.GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET='fixture-calendar-client-secret';
 const oauthPath=`/api/companies/${company}/calendar-oauth`;
 const oauthHttp=(actor:string,path:string,status:number,body?:unknown)=>http('Bearer '+actor,path,status,body);
 assert.equal((await oauthHttp('owner:main',oauthPath,200)).oauth.mode,'MANUAL');
 await oauthHttp('staff:main',oauthPath+'/begin',403,{calendarId});
 await oauthHttp('foreign:main',oauthPath+'/begin',403,{calendarId});
 const invalidCalendar=await oauthHttp('owner:main',oauthPath+'/begin',400,{calendarId:'primary'});
 assert.equal(invalidCalendar.error,'CALENDAR_OAUTH_INPUT_INVALID');
 const beginOAuth=async()=>{
  const result=(await oauthHttp('owner:main',oauthPath+'/begin',200,{calendarId})).oauth;
  const consent=new URL(result.url);
  assert.equal(consent.origin,'https://accounts.google.com');
  assert.equal(consent.searchParams.get('scope'),oauthScopes);
  assert.equal(consent.searchParams.get('state'),result.state);
  assert.equal(consent.searchParams.get('code_challenge_method'),'S256');
  assert.ok(!result.url.includes('fixture-calendar-client-secret'));
  expectedChallenge=consent.searchParams.get('code_challenge')!;
  return {code:'fixture-google-code',state:result.state};
 };
 const scopeAttempt=await beginOAuth();
 await oauthHttp('owner:other-session',oauthPath+'/finish',409,scopeAttempt);
 assert.equal(oauthCodeCalls,0);
 grantReadOnly=true;
 assert.equal((await oauthHttp('owner:main',oauthPath+'/finish',409,scopeAttempt)).error,'CALENDAR_OAUTH_SCOPE_REQUIRED');
 grantReadOnly=false;
 await oauthHttp('owner:main',oauthPath+'/finish',409,scopeAttempt);
 const workingGrant=await beginOAuth();
 await oauthHttp('owner:main',oauthPath+'/finish',200,workingGrant);
 assert.equal(oauthCodeCalls,2);
 const oauthStatus=await oauthHttp('owner:main',oauthPath,200);
 assert.equal(oauthStatus.oauth.mode,'OAUTH');
 assert.equal(oauthStatus.oauth.calendarId,calendarId);
 const [sealedRows]:any=await pool.query("SELECT credentials FROM company_integrations WHERE company_id=? AND provider='google_calendar'",[company]);
 const sealed=typeof sealedRows[0].credentials==='string'?JSON.parse(sealedRows[0].credentials):sealedRows[0].credentials;
 assert.match(sealed.accessToken,/^enc:v1:/);assert.match(sealed.refreshToken,/^enc:v1:/);
 assert.ok(!JSON.stringify(oauthStatus).includes('refresh_token'));
 await pool.query("UPDATE company_integrations SET credentials=JSON_SET(credentials,'$.expiresAt','2020-01-01T00:00:00Z') WHERE company_id=? AND provider='google_calendar'",[company]);
 await http('staff',calendarPath,200,window);
 await http('staff',calendarPath,200,window);
 assert.equal(oauthRefreshCalls,1);
 const callback=await fetch(origin+'/api/oauth/google-calendar/callback?code=fixture-private-code');
 assert.equal(callback.status,200);
 assert.equal(callback.headers.get('referrer-policy'),'no-referrer');
 assert.ok(!(await callback.text()).includes('fixture-private-code'));
 delete process.env.GOOGLE_CALENDAR_OAUTH_CLIENT_ID;
 delete process.env.GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET;
 delete process.env.PUBLIC_APP_URL;
 console.log('Calendar OAuth SQL/HTTP: manager scope, session-bound one-use PKCE, required scopes, exact calendar probe, sealed credentials, automatic refresh and sanitized callback passed.');

 stage='knowledge';const grounded=await enrollSalesWorkflow(pool,users.staff,company,enrollmentBody());const fact=await createKnowledgeFact(pool,company,{key:'service',value:'Consulting'},users.owner.id);await changeKnowledgeFact(pool,company,fact.id,'approve',{expectedVersion:'0'},users.owner.id);job=await claim();assert.equal((await executeSalesWorkflowJob(pool,job)).error,'KNOWLEDGE_CHANGED');assert.equal((await snapshot()).enrollments.find((e:any)=>e.id===grounded.id)?.state,'EXITED');
 stage='knowledge-review-read';
 const reviewEnrollment=await enrollSalesWorkflow(pool,users.staff,company,enrollmentBody());
 job=await claim();assert.equal((await executeSalesWorkflowJob(pool,job)).status,'SUCCEEDED');
 const currentReview=await snapshot();
 const reviewTask=currentReview.tasks.find((t:any)=>t.enrollment_id===reviewEnrollment.id)!;
 assert.equal(reviewTask.knowledgeState,'CURRENT');
 assert.ok(currentReview.reviewKnowledge.facts?.some((f:any)=>f.id===fact.id&&f.value==='Consulting'&&f.version==='1'));
 assert.ok(!(await readSalesWorkflows(pool,other)).reviewKnowledge.facts?.some((f:any)=>f.id===fact.id));
 const extraFact=await createKnowledgeFact(pool,company,{key:'service.review-fixture',value:'Approved updated service'},users.owner.id);
 await changeKnowledgeFact(pool,company,extraFact.id,'approve',{expectedVersion:'0'},users.owner.id);
 const staleReview=await snapshot();
 assert.equal(staleReview.tasks.find((t:any)=>t.id===reviewTask.id)?.knowledgeState,'CHANGED');
 assert.deepEqual(staleReview.reviewKnowledge.facts,[]);
 const stoppedReview=await completeSalesWorkflowTask(pool,users.approver,company,reviewTask.id,{expectedVersion:reviewTask.version,enrollmentVersion:reviewTask.enrollmentVersion,decision:'COMPLETE_REVIEW',note:'Review stale approved facts without sending'});
 assert.equal(stoppedReview.state,'CANCELLED');
 assert.equal((await snapshot()).tasks.find((t:any)=>t.id===reviewTask.id)?.knowledgeState,'HISTORICAL');
 await changeKnowledgeFact(pool,company,extraFact.id,'withdraw',{expectedVersion:'1'},users.owner.id);
 stage='knowledge-conflict';
 const conflictedEnrollment=await enrollSalesWorkflow(pool,users.staff,company,enrollmentBody());
 const priceDraft=await createKnowledgeFact(pool,company,{key:'pricing.annual',value:'INR 25000'},users.owner.id);
 const disputedPrice=await createKnowledgeFact(pool,company,{key:'pricing.annual',value:'INR 35000'},users.owner.id);
 job=await claim();assert.equal((await executeSalesWorkflowJob(pool,job)).error,'KNOWLEDGE_CHANGED');
 assert.equal((await snapshot()).enrollments.find((e:any)=>e.id===conflictedEnrollment.id)?.state,'EXITED');
 await assert.rejects(enrollSalesWorkflow(pool,users.staff,company,enrollmentBody()),{code:'KNOWLEDGE_REVIEW_REQUIRED'});
 await changeKnowledgeFact(pool,company,priceDraft.id,'reject',{expectedVersion:'0'},users.owner.id);
 await changeKnowledgeFact(pool,company,disputedPrice.id,'reject',{expectedVersion:'0'},users.owner.id);
 stage='paused-deferral';const paused=await enrollSalesWorkflow(pool,users.staff,company,enrollmentBody());await pool.query("UPDATE sales_client_policies SET policy_json=JSON_SET(policy_json,'$.paused',true) WHERE company_id=?",[company]);job=await claim();assert.equal((await executeSalesWorkflowJob(pool,job)).status,'SKIPPED');const [deferred]:any=await pool.query('SELECT attempts,deferrals,status FROM job_queue WHERE id=?',[job.id]);assert.equal(deferred[0].attempts,deferred[0].deferrals);await pool.query("UPDATE sales_client_policies SET policy_json=JSON_SET(policy_json,'$.paused',false) WHERE company_id=?",[company]);await stopSalesWorkflow(pool,users.staff,company,paused.id,{expectedVersion:'0',reason:'Operator stopped paused workflow'});
 stage='orphan-recovery';const orphan=await enrollSalesWorkflow(pool,users.staff,company,enrollmentBody());await pool.query("UPDATE job_queue SET status='FAILED' WHERE id=?",[orphan.jobId]);await recoverSalesWorkflows(pool);assert.equal((await snapshot()).enrollments.find((e:any)=>e.id===orphan.id)?.exit_reason,'REVIEW_JOB_UNAVAILABLE');
 stage='recovery-binding';for(const mode of ['SUCCEEDED','CANCELLED','missing','foreign-type','foreign-company','unknown']){const broken=await enrollSalesWorkflow(pool,users.staff,company,enrollmentBody());if(mode==='missing'){await pool.query("UPDATE job_queue SET status='CANCELLED' WHERE id=?",[broken.jobId]);await pool.query('UPDATE sales_workflow_enrollments SET current_job_id=? WHERE id=?',['missing_'+key().slice(0,32),broken.id]);}else if(mode==='foreign-type')await pool.query("UPDATE job_queue SET job_type='unrelated_fixture' WHERE id=?",[broken.jobId]);else if(mode==='foreign-company')await pool.query('UPDATE job_queue SET company_id=? WHERE id=?',[other,broken.jobId]);else await pool.query('UPDATE job_queue SET status=? WHERE id=?',[mode==='unknown'?'invalid':mode,broken.jobId]);const result=await recoverSalesWorkflows(pool);assert.equal(result.exited,1,mode);assert.equal((await snapshot()).enrollments.find((e:any)=>e.id===broken.id)?.exit_reason,'REVIEW_JOB_UNAVAILABLE');if(mode==='foreign-type'||mode==='foreign-company'){const [unchanged]:any=await pool.query('SELECT status FROM job_queue WHERE id=?',[broken.jobId]);assert.equal(unchanged[0].status,'QUEUED');await pool.query("UPDATE job_queue SET status='CANCELLED' WHERE id=?",[broken.jobId]);}}
 const scanRace=(change:()=>Promise<any>)=>new Proxy(pool,{get(t,k){if(k==='query')return async(sql:string,args:any[])=>{const result=await t.query(sql,args);if(sql.startsWith('SELECT e.id,e.company_id FROM sales_workflow_enrollments'))await change();return result;};const value=Reflect.get(t,k);return typeof value==='function'?value.bind(t):value;}});
 stage='recovery-waiting-race';const waiting=await enrollSalesWorkflow(pool,users.staff,company,enrollmentBody());await pool.query("UPDATE job_queue SET status='FAILED' WHERE id=?",[waiting.jobId]);assert.equal((await recoverSalesWorkflows(scanRace(async()=>pool.query("UPDATE sales_workflow_enrollments SET state='WAITING_REVIEW',revision=revision+1 WHERE id=?",[waiting.id])))).exited,0);assert.equal((await snapshot()).enrollments.find((e:any)=>e.id===waiting.id)?.state,'WAITING_REVIEW');await stopSalesWorkflow(pool,users.staff,company,waiting.id,{expectedVersion:'1',reason:'End waiting recovery race fixture'});
 stage='recovery-repaired-race';const healed=await enrollSalesWorkflow(pool,users.staff,company,enrollmentBody());await pool.query("UPDATE job_queue SET status='FAILED' WHERE id=?",[healed.jobId]);assert.equal((await recoverSalesWorkflows(scanRace(async()=>pool.query("UPDATE job_queue SET status='QUEUED' WHERE id=?",[healed.jobId])))).exited,0);assert.equal((await snapshot()).enrollments.find((e:any)=>e.id===healed.id)?.state,'ACTIVE');await stopSalesWorkflow(pool,users.staff,company,healed.id,{expectedVersion:'0',reason:'End repaired job recovery fixture'});
 stage='recovery-audit-rollback';const rollbackRecovery=await enrollSalesWorkflow(pool,users.staff,company,enrollmentBody());await pool.query("UPDATE job_queue SET status='FAILED' WHERE id=?",[rollbackRecovery.jobId]);assert.equal((await recoverSalesWorkflows(faultPool('audit'))).exited,0);assert.equal((await snapshot()).enrollments.find((e:any)=>e.id===rollbackRecovery.id)?.state,'ACTIVE');assert.equal((await recoverSalesWorkflows(pool)).exited,1);
 stage='recovery-lost-commit';const lostRecovery=await enrollSalesWorkflow(pool,users.staff,company,enrollmentBody());await pool.query("UPDATE job_queue SET status='FAILED' WHERE id=?",[lostRecovery.jobId]);assert.equal((await recoverSalesWorkflows(faultPool('commit'))).exited,0);assert.equal((await snapshot()).enrollments.find((e:any)=>e.id===lostRecovery.id)?.state,'EXITED');assert.equal((await recoverSalesWorkflows(pool)).exited,0);const [exitAudits]:any=await pool.query("SELECT COUNT(*) n FROM autonomous_audit_logs WHERE company_id=? AND event_type='AGENCY_SALES_WORKFLOW_EXITED' AND JSON_UNQUOTE(JSON_EXTRACT(details,'$.enrollmentId'))=?",[company,lostRecovery.id]);assert.equal(exitAudits[0].n,1);
 stage='recovery-budget-recheck';const budget=await enrollSalesWorkflow(pool,users.staff,company,enrollmentBody());await pool.query("UPDATE job_queue SET status='FAILED' WHERE id=?",[budget.jobId]);let budgetChecks=0;assert.equal((await recoverSalesWorkflows(pool,()=>++budgetChecks<3)).exited,0);assert.equal((await snapshot()).enrollments.find((e:any)=>e.id===budget.id)?.state,'ACTIVE');await recoverSalesWorkflows(pool);
 stage='recovery-concurrency';const concurrentRecovery=await enrollSalesWorkflow(pool,users.staff,company,enrollmentBody());await pool.query("UPDATE job_queue SET status='SUCCEEDED' WHERE id=?",[concurrentRecovery.jobId]);const recoveryRace=await Promise.all(Array.from({length:8},()=>recoverSalesWorkflows(pool)));assert.equal(recoveryRace.reduce((n,r)=>n+r.exited,0),1);assert.equal((await snapshot()).enrollments.find((e:any)=>e.id===concurrentRecovery.id)?.state,'EXITED');
 stage='waiting-send-expiry';const waitingSend=await enrollSalesWorkflow(pool,users.staff,company,enrollmentBody());await pool.query("UPDATE job_queue SET status='SUCCEEDED' WHERE id=?",[waitingSend.jobId]);await pool.query("UPDATE sales_workflow_enrollments SET state='WAITING_SEND' WHERE id=?",[waitingSend.id]);assert.equal((await recoverSalesWorkflows(pool)).exited,0);await pool.query('UPDATE sales_workflow_enrollments SET expires_at=DATE_SUB(NOW(),INTERVAL 1 DAY) WHERE id=?',[waitingSend.id]);assert.equal((await recoverSalesWorkflows(pool)).exited,1);assert.equal((await snapshot()).enrollments.find((e:any)=>e.id===waitingSend.id)?.exit_reason,'WORKFLOW_EXPIRED');
 stage='expiry';const expired=await enrollSalesWorkflow(pool,users.staff,company,enrollmentBody());await pool.query('UPDATE sales_workflow_enrollments SET expires_at=DATE_SUB(NOW(),INTERVAL 1 DAY) WHERE id=?',[expired.id]);await recoverSalesWorkflows(pool);assert.equal((await snapshot()).enrollments.find((e:any)=>e.id===expired.id)?.exit_reason,'WORKFLOW_EXPIRED');
 stage='rollback';const rolled=await enrollSalesWorkflow(pool,users.staff,company,enrollmentBody());job=await claim();assert.equal((await executeSalesWorkflowJob(faultPool('outbox'),job)).status,'FAILED');assert.equal((await snapshot()).tasks.filter((t:any)=>t.enrollment_id===rolled.id).length,0);const [retry]:any=await pool.query('SELECT status FROM job_queue WHERE id=?',[job.id]);assert.equal(retry[0].status,'RETRY_WAIT');await pool.query('UPDATE job_queue SET scheduled_for=NOW() WHERE id=?',[job.id]);job=await claim();assert.equal((await executeSalesWorkflowJob(pool,job)).status,'SUCCEEDED');await stopSalesWorkflow(pool,users.staff,company,rolled.id,{expectedVersion:'1',reason:'Stop review after safe transactional retry'});
 stage='commit-ack';const ack=await enrollSalesWorkflow(pool,users.staff,company,enrollmentBody());job=await claim();assert.equal((await executeSalesWorkflowJob(faultPool('commit'),job)).status,'SUCCEEDED');assert.equal((await executeSalesWorkflowJob(pool,job)).status,'SUCCEEDED');data=await snapshot();assert.equal(data.tasks.filter((t:any)=>t.enrollment_id===ack.id).length,1);await stopSalesWorkflow(pool,users.staff,company,ack.id,{expectedVersion:'1',reason:'Stop acknowledged review enrollment'});
 stage='creation-ack';const draftKey=key(),draftDefinition={...definition,name:'Recovered draft acknowledgement'};await assert.rejects(saveSalesWorkflow(faultPool('commit'),users.owner,company,null,{expectedVersion:'0',definition:draftDefinition},draftKey));assert.equal((await saveSalesWorkflow(pool,users.owner,company,null,{expectedVersion:'0',definition:draftDefinition},draftKey) as any).reused,true);const auditKey=key();await assert.rejects(saveSalesWorkflow(faultPool('audit'),users.owner,company,null,{expectedVersion:'0',definition:{...definition,name:'Audit rollback draft'}},auditKey));assert.equal((await saveSalesWorkflow(pool,users.owner,company,null,{expectedVersion:'0',definition:{...definition,name:'Audit rollback draft'}},auditKey)).version,'1');
 stage='policy-exit';const policyExit=await enrollSalesWorkflow(pool,users.staff,company,enrollmentBody());await saveSalesPolicy(pool,users.owner,company,{expectedVersion:'1',policy:{...DEFAULT_SALES_POLICY,quietStart:null,quietEnd:null,paused:true}});assert.equal((await snapshot()).enrollments.find((e:any)=>e.id===policyExit.id)?.exit_reason,'POLICY_CHANGED');await saveSalesPolicy(pool,users.owner,company,{expectedVersion:'2',policy:{...DEFAULT_SALES_POLICY,quietStart:null,quietEnd:null}});
 stage='permission-exit';const permissionExit=await enrollSalesWorkflow(pool,users.staff,company,enrollmentBody());await saveContactPermission(pool,users.owner,company,{expectedVersion:'3',channel:'WHATSAPP',address:'+919999999999',state:'OPTED_OUT',evidence:'Customer withdrew permission'});assert.equal((await snapshot()).enrollments.find((e:any)=>e.id===permissionExit.id)?.exit_reason,'PERMISSION_CHANGED');await saveContactPermission(pool,users.owner,company,{expectedVersion:'4',channel:'WHATSAPP',address:'+919999999999',state:'ALLOWED',evidence:'Customer supplied fresh opt-in evidence'});
 stage='retire-exit';const retiring=await saveSalesWorkflow(pool,users.owner,company,null,{expectedVersion:'0',definition:{...definition,name:'Retirement review'}},key());await decideSalesWorkflow(pool,users.owner,company,retiring.id!,{expectedVersion:'1',decision:'APPROVE',note:'Approved internal review'});const retiredEnrollment=await enrollSalesWorkflow(pool,users.owner,company,{...enrollmentBody(),workflowId:retiring.id!});await decideSalesWorkflow(pool,users.owner,company,retiring.id!,{expectedVersion:'2',decision:'RETIRE',note:'Retired by authorized reviewer'});assert.equal((await snapshot()).enrollments.find((e:any)=>e.id===retiredEnrollment.id)?.exit_reason,'DEFINITION_RETIRED');
 stage='outcome';const outcome=await enrollSalesWorkflow(pool,users.staff,company,enrollmentBody());await saveOpportunity(pool,users.owner,company,leadId,{expectedVersion:'0',expectedStage:'new',stage:'won',reason:'Operator confirmed outcome',manualValueMinor:10000,currency:'INR',nextAction:'',dueAt:null});assert.equal((await snapshot()).enrollments.find((e:any)=>e.id===outcome.id)?.exit_reason,'OPPORTUNITY_CHANGED');await assert.rejects(enrollSalesWorkflow(pool,users.staff,company,enrollmentBody()),{code:'WORKFLOW_TRIGGER_INELIGIBLE'});stage='aftercare-delay';const aftercare=await saveSalesWorkflow(pool,users.owner,company,null,{expectedVersion:'0',definition:{name:'Feedback review after declared fulfillment',trigger:'REVIEW_REQUEST',steps:[{kind:'REVIEW_MESSAGE',delayMinutes:10080,instructions:'Verify recorded fulfillment and permission before drafting feedback request.'}]}},key());await decideSalesWorkflow(pool,users.approver,company,aftercare.id!,{expectedVersion:'1',decision:'APPROVE',note:'Approved delayed feedback review'});await assert.rejects(enrollSalesWorkflow(pool,users.owner,company,{...enrollmentBody(),workflowId:aftercare.id!}),{code:'FULFILLMENT_REQUIRED'});await saveFulfillment(pool,users.owner,company,leadId,{expectedVersion:'1',expectedFulfillmentVersion:'0',requestKey:key(),state:'FULFILLED',occurredAt:new Date(Date.now()-8*86400000).toISOString(),evidence:'Operator confirmed completed service against retained service record'});const after=await enrollSalesWorkflow(pool,users.owner,company,{...enrollmentBody(),workflowId:aftercare.id!,evidence:'Operator declared fulfillment and fresh permission evidence'});const [schedule]:any=await pool.query('SELECT TIMESTAMPDIFF(MINUTE,created_at,scheduled_for) delay_minutes FROM job_queue WHERE id=?',[after.jobId]);assert.equal(Number(schedule[0].delay_minutes),10080);assert.equal(await claimSqlJob(pool,'not-due-worker',['sales_workflow_review']),null);await stopSalesWorkflow(pool,users.owner,company,after.id,{expectedVersion:'0',reason:'Stop future review after timing test'});await pool.query("UPDATE leads SET stage='new' WHERE id=?",[leadId]);
 stage='edit-invalidation';const edit=await enrollSalesWorkflow(pool,users.staff,company,enrollmentBody());await saveSalesWorkflow(pool,users.staff,company,workflowId,{expectedVersion:'2',definition:{...definition,name:'Edited inquiry'}});assert.equal((await snapshot()).enrollments.find((e:any)=>e.id===edit.id)?.exit_reason,'DEFINITION_CHANGED');await assert.rejects(enrollSalesWorkflow(pool,users.staff,company,enrollmentBody()),{code:'WORKFLOW_APPROVAL_REQUIRED'});
 stage='http-roles';const base=`/api/companies/${company}/sales`;await http('unknown',base+'/workflows',401);await http('foreign',base+'/workflows',403);const viewed=await http('viewer',base+'/workflows',200);assert.equal(viewed.canWrite,false);assert.equal(viewed.canApprove,false);await http('staff',base+`/workflows/${workflowId}/decision`,403,{expectedVersion:'3',decision:'APPROVE',note:'Cannot self approve'});await http('owner',base+'/workflow-enrollments',400,{mode:'automatic'});
 stage='revoked-actor';await decideSalesWorkflow(pool,users.approver,company,workflowId,{expectedVersion:'3',decision:'APPROVE',note:'Reviewed edited version'});const revoked=await enrollSalesWorkflow(pool,users.staff,company,{...enrollmentBody(),workflowVersion:'4'});await pool.query('DELETE FROM client_assignments WHERE company_id=? AND user_id=?',[company,users.staff.id]);job=await claim();assert.equal((await executeSalesWorkflowJob(pool,job)).error,'ENROLLING_ACTOR_REVOKED');assert.equal((await snapshot()).enrollments.find((e:any)=>e.id===revoked.id)?.state,'EXITED');
 stage='approver-revoked';const approverExit=await enrollSalesWorkflow(pool,users.owner,company,{...enrollmentBody(),workflowVersion:'4'});await pool.query('DELETE FROM client_assignments WHERE company_id=? AND user_id=?',[company,users.approver.id]);job=await claim();assert.equal((await executeSalesWorkflowJob(pool,job)).error,'APPROVER_REVOKED');assert.equal((await snapshot()).enrollments.find((e:any)=>e.id===approverExit.id)?.state,'EXITED');
 stage='booking policy and buffered slot admission';
 const slotLead=prefix+'_slot',blockedLead=prefix+'_blocked';
 for(const item of [slotLead,blockedLead])await pool.query("INSERT INTO leads(id,company_id,name,phone,service,stage,source) VALUES (?,?,'Test','+919999999999','Consulting','new','Manual')",[item,other]);
 await db.saveCompanyIntegration(other,'google_calendar',{status:'saved',credentials:calendarCredentials});
 const bookingPolicy={...DEFAULT_BOOKING_POLICY,minimumMinutes:20,maximumMinutes:45,bufferBeforeMinutes:10,
  bufferAfterMinutes:15,minimumNoticeMinutes:30,horizonDays:7};
 await saveSalesPolicy(pool,users.foreign,other,{expectedVersion:'0',policy:{...DEFAULT_SALES_POLICY,booking:bookingPolicy}});
 const {booking:_requirePreservation,...oldClientPolicy}=DEFAULT_SALES_POLICY;
 assert.deepEqual((await saveSalesPolicy(pool,users.foreign,other,{expectedVersion:'1',policy:oldClientPolicy})).policy.booking,bookingPolicy);
 const forSlot=(lead:string,action:string)=>`/api/companies/${other}/sales/leads/${lead}/${action}`;
 const startMs=Date.now()+4*3600000;
 const select=(offset:number,duration:number)=>({startAt:new Date(startMs+offset*60000).toISOString(),
  endAt:new Date(startMs+(offset+duration)*60000).toISOString()});
 const available=(offset:number,duration:number)=>({kind:'AVAILABILITY',...select(offset,duration)});
 const create=(offset:number,duration:number)=>({requestKey:key(),expectedVersion:'0',...select(offset,duration)});
 const beforePolicyCalls=calendarCalls;
 assert.equal((await http('foreign',forSlot(slotLead,'calendar-check'),400,available(0,10))).error,'CALENDAR_DURATION_OUTSIDE_POLICY');
 assert.equal((await http('foreign',forSlot(slotLead,'calendar-check'),400,available(0,60))).error,'CALENDAR_DURATION_OUTSIDE_POLICY');
 assert.equal((await http('foreign',forSlot(slotLead,'calendar-check'),400,available(-220,30))).error,'CALENDAR_NOTICE_OR_HORIZON');
 assert.equal((await http('foreign',forSlot(slotLead,'calendar-check'),400,available(8*24*60,30))).error,'CALENDAR_NOTICE_OR_HORIZON');
 assert.equal(calendarCalls,beforePolicyCalls);
 const readSlot=await http('foreign',forSlot(slotLead,'calendar-check'),200,available(0,30));
 assert.equal(readSlot.calendar.status,'FREE');
 assert.equal(lastFreeBusy.timeMin,new Date(startMs-10*60000).toISOString());
 assert.equal(lastFreeBusy.timeMax,new Date(startMs+45*60000).toISOString());
 process.env.ENABLE_CALENDAR_CREATE='true';
 assert.equal((await http('foreign',forSlot(slotLead,'calendar-create'),400,create(0,10))).error,'CALENDAR_DURATION_OUTSIDE_POLICY');
 assert.equal((await http('foreign',forSlot(slotLead,'calendar-create'),200,create(0,30))).calendarIntent.state,'CONFIRMED');
 assert.equal(capturedEvent.start.dateTime,select(0,30).startAt);
 assert.equal(capturedEvent.end.dateTime,select(0,30).endAt);
 const beforeConflict=calendarCalls;
 assert.equal((await http('foreign',forSlot(blockedLead,'calendar-check'),200,available(54,30))).calendar.source,'WORKSPACE_BOOKINGS');
 assert.equal((await http('foreign',forSlot(blockedLead,'calendar-create'),409,create(54,30))).error,'CALENDAR_LOCAL_CONFLICT');
 assert.equal(calendarCalls,beforeConflict);
 assert.equal((await http('foreign',forSlot(blockedLead,'calendar-check'),200,available(55,30))).calendar.status,'FREE');
 const beforeChangedPolicyPosts=eventPosts;
 changePolicyOnRead=async()=>{
  changePolicyOnRead=undefined;
  await saveSalesPolicy(pool,users.foreign,other,{expectedVersion:'2',policy:{...DEFAULT_SALES_POLICY,
   booking:{...bookingPolicy,bufferAfterMinutes:20}}});
 };
 assert.equal((await http('foreign',forSlot(blockedLead,'calendar-create'),409,create(55,30))).error,'CALENDAR_POLICY_CHANGED');
 assert.equal(eventPosts,beforeChangedPolicyPosts);
 delete process.env.ENABLE_CALENDAR_CREATE;
 console.log('Booking policy SQL/HTTP: legacy saves preserve settings, duration/notice/horizon refuse, exact Google padding, unchanged event times, local buffer adjacency and policy-change write fencing passed.');

 stage='appointment outcome history and effective IST report';
 const outcomeLead=prefix+'_attendance';
 await pool.query("INSERT INTO leads(id,company_id,name,phone,service,stage,source) VALUES (?,?,'Test','+919999999999','Consulting','new','Website contact form')",[outcomeLead,other]);
 const yesterday=new Date(Date.now()+19800000-86400000).toISOString().slice(0,10);
 const outcomeDay=platformDayBounds(yesterday);
 const insertAppointment=(version:number,event:string,state:string,end:number)=>
  pool!.query(`INSERT INTO sales_booking_evidence
   (id,company_id,lead_id,actor_id,request_key,input_hash,revision,state,external_event_id,start_at_ms,end_at_ms,confirmed_at_ms)
   VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
   [crypto.randomUUID(),other,outcomeLead,users.foreign.id,key(),key(),version,state,event,end-3600000,end,end-7200000]);
 await insertAppointment(1,'attended-event','CONFIRMED',outcomeDay.start+7200000);
 await insertAppointment(2,'cancelled-event','CONFIRMED',outcomeDay.start+10800000);
 await insertAppointment(3,'cancelled-event','CANCELLED',outcomeDay.start+10800000);
 await insertAppointment(4,'boundary-event','CONFIRMED',outcomeDay.end);
 await insertAppointment(5,'future-event','CONFIRMED',Date.now()+7200000);
 await insertAppointment(6,'unrecorded-event','CONFIRMED',outcomeDay.start+14400000);
 const outcomePath=`/api/companies/${other}/sales/leads/${outcomeLead}/appointment-outcomes`;
 const reportPath=`/api/companies/${other}/sales/report?date=${yesterday}`;
 const initialWorkflowReport=(await http('foreign',reportPath,200)).report.workflows;
 const audit=async(companyId:string,type:string,at:number)=>pool!.query(
  'INSERT INTO autonomous_audit_logs(id,company_id,action_id,actor,event_type,details,timestamp) VALUES (?,?,?,?,?,?,FROM_UNIXTIME(?))',
  [crypto.randomUUID(),companyId,'fixture','fixture',type,JSON.stringify({note:'PRIVATE_WORKFLOW_NOTE'}),at/1000]);
 for(const type of Object.keys(WORKFLOW_REPORT_ACTIVITY))await audit(other,'AGENCY_'+type,outcomeDay.start);
 await audit(other,'AGENCY_SALES_WORKFLOW_SAVED',outcomeDay.end);
 await audit(other,'agency_sales_workflow_saved',outcomeDay.start);
 await audit(company,'AGENCY_SALES_WORKFLOW_SAVED',outcomeDay.start);
 const workflowReport=(await http('foreign',reportPath,200)).report.workflows;
 for(const type of Object.keys(WORKFLOW_REPORT_ACTIVITY))assert.equal(workflowReport.activity[type],initialWorkflowReport.activity[type]+1,type);
 assert.deepEqual(workflowReport.backlog,initialWorkflowReport.backlog);
 const inventoryId=prefix+'_inventory';
 for(const state of ['DRAFT','APPROVED','RETIRED'])await pool.query(
  'INSERT INTO sales_workflow_definitions(id,company_id,revision,state,definition_json,content_hash,created_by) VALUES (?,?,1,?,?,?,?)',
  [inventoryId+'_'+state,other,state,'{}',key(),users.foreign.id]);
 for(const [state,expiry] of [['ACTIVE',3600],['WAITING_REVIEW',3600],['WAITING_SEND',3600],['ACTIVE',-3600],['EXITED',3600]])await pool.query(
  `INSERT INTO sales_workflow_enrollments(id,company_id,workflow_id,lead_id,state,step_index,snapshot_json,snapshot_hash,request_key,intent_hash,actor_id,contact_hash,expires_at)
   VALUES (?,?,?,?,?,0,'{}',?,?,?,?,?,TIMESTAMPADD(SECOND,?,NOW()))`,
  [crypto.randomUUID(),other,inventoryId+'_APPROVED',outcomeLead,state,key(),key(),key(),users.foreign.id,key(),expiry]);
 const inventory=(await http('foreign',reportPath,200)).report.workflows.backlog;
 for(const metric of ['drafts','approved','retired','active','waitingReview','waitingSend','expiredOpen'])assert.equal(inventory[metric],initialWorkflowReport.backlog[metric]+1,metric);
 await pool.query('DELETE FROM sales_workflow_enrollments WHERE company_id=? AND workflow_id=?',[other,inventoryId+'_APPROVED']);
 await pool.query('DELETE FROM sales_workflow_definitions WHERE company_id=? AND id IN (?,?,?)',[other,...['DRAFT','APPROVED','RETIRED'].map(state=>inventoryId+'_'+state)]);

 assert.ok(!JSON.stringify(workflowReport).includes('PRIVATE_WORKFLOW_NOTE'));
 await http('owner',reportPath,403);
 const observedOutcome={bookingVersion:'1',expectedVersion:'0',requestKey:key(),outcome:'HELD',evidence:'Operator observed the consultation.'};
 await http('owner',outcomePath,403);
 await http('owner',outcomePath,403,observedOutcome);
 const listed=(await http('foreign',outcomePath,200)).appointments;
 assert.deepEqual(listed.map((item:any)=>item.bookingVersion),['4','6','1']);
 await http('foreign',outcomePath,409,{...observedOutcome,bookingVersion:'2'});
 await http('foreign',outcomePath,409,{...observedOutcome,bookingVersion:'5'});
 const first=await Promise.all(Array.from({length:8},()=>http('foreign',outcomePath,200,observedOutcome)));
 assert.equal(first.filter(row=>row.reused===false).length,1);
 assert.ok(first.every(row=>row.version==='1'));
 await http('foreign',outcomePath,409,{...observedOutcome,evidence:'Same request key with changed evidence.'});
 const originalReport=(await http('foreign',reportPath,200)).report.appointmentOutcomes;
 assert.deepEqual(originalReport.totals,{held:1,noShow:0,undetermined:0,unrecorded:1,superseded:0});
 assert.equal(originalReport.byDeclaredSource.Website.held,1);
 assert.ok(!JSON.stringify(originalReport).includes(observedOutcome.evidence));
 await pool.query("UPDATE leads SET source='Google' WHERE company_id=? AND id=?",[other,outcomeLead]);
 const correction={...observedOutcome,expectedVersion:'1',outcome:'NO_SHOW',evidence:'Operator corrected the initial attendance declaration.'};
 const races=await Promise.all(Array.from({length:8},()=>fetch(origin+outcomePath,{method:'POST',
  headers:{Authorization:'foreign','Content-Type':'application/json'},body:JSON.stringify({...correction,requestKey:key()})})));
 assert.equal(races.filter(response=>response.status===200).length,1);
 assert.equal(races.filter(response=>response.status===409).length,7);
 const correctedReport=(await http('foreign',reportPath,200)).report.appointmentOutcomes;
 assert.deepEqual(correctedReport.totals,{held:0,noShow:1,undetermined:0,unrecorded:1,superseded:0});
 assert.equal(correctedReport.byDeclaredSource.Website.noShow,1);
 assert.equal(correctedReport.byDeclaredSource.Google,undefined);
 await insertAppointment(7,'attended-event','CANCELLED',outcomeDay.start+7200000);
 const historical=(await http('foreign',outcomePath,200)).appointments.find((item:any)=>item.bookingVersion==='1');
 assert.equal(historical.superseded,true);
 await http('foreign',outcomePath,409,{...observedOutcome,expectedVersion:'2',requestKey:key()});
 await http('foreign',outcomePath,200,{...observedOutcome,expectedVersion:'2',requestKey:key(),outcome:'UNDETERMINED'});
 const withdrawn=(await http('foreign',reportPath,200)).report.appointmentOutcomes;
 assert.equal(withdrawn.totals.undetermined,0);
 assert.equal(withdrawn.totals.superseded,1);
 assert.equal(withdrawn.totals.noShow,0);
 console.log('Appointment outcomes SQL/HTTP: tenant fences, eligible historical versions, future/cancelled refusal, replay, 8-way CAS, IST boundaries, frozen source attribution, effective corrections and private notes passed.');


 stage='prospect exit queue lifecycle';
 const prospectEnrollment='swe_'+crypto.randomBytes(16).toString('hex'),unrelatedEnrollment='swe_'+crypto.randomBytes(16).toString('hex');
 const prospectTask='swt_'+crypto.randomBytes(16).toString('hex'),prospectWorkflow=prefix+'_prospect_fixture';
 const reviewFingerprint=key();
 await pool.query("INSERT INTO sales_workflow_definitions(id,company_id,revision,state,definition_json,content_hash,created_by) VALUES (?,?,1,'APPROVED','{}',?,?)",[prospectWorkflow,company,key(),users.owner.id]);
 for(const enrollment of [prospectEnrollment,unrelatedEnrollment])await pool.query(
  "INSERT INTO sales_workflow_enrollments(id,company_id,workflow_id,lead_id,state,step_index,snapshot_json,snapshot_hash,request_key,intent_hash,actor_id,contact_hash,expires_at) VALUES (?,?,?,?,'WAITING_REVIEW',0,?,?,?,?,?,?,DATE_ADD(NOW(),INTERVAL 1 DAY))",
  [enrollment,company,prospectWorkflow,leadId,JSON.stringify({prospectEmail:{fixture:true}}),key(),key(),key(),users.owner.id,key()]);
 const prep='pep_'+crypto.randomBytes(16).toString('hex'),send='pes_'+crypto.randomBytes(16).toString('hex'),marked='pes_'+crypto.randomBytes(16).toString('hex'),unrelated='pep_'+crypto.randomBytes(16).toString('hex');
 const marker={outcome:'SEND_BOUNDARY_RECORDED',jobId:marked,taskId:prospectTask,enrollmentId:prospectEnrollment,reviewFingerprint,deliveryConfirmed:false};
 const conn=await pool.getConnection();
 try{
  await conn.beginTransaction();
  for(const [id,kind,enrollment,status,result] of [[prep,'sales_prospect_email_prepare',prospectEnrollment,'QUEUED',null],[send,'sales_prospect_email_send',prospectEnrollment,'RUNNING',null],[marked,'sales_prospect_email_send',prospectEnrollment,'RUNNING',marker],[unrelated,'sales_prospect_email_prepare',unrelatedEnrollment,'QUEUED',null]] as const){
   await conn.query("INSERT INTO job_queue(id,company_id,job_type,payload,status,attempts,max_attempts,idempotency_key,scheduled_for,result,locked_by,locked_at) VALUES (?,?,?,?,?,?,1,?,NOW(),?,?,IF(?='RUNNING',NOW(),NULL))",[id,company,kind,JSON.stringify({taskId:prospectTask,enrollmentId:enrollment,reviewFingerprint}),status,status==='RUNNING'?1:0,id,result?JSON.stringify(result):null,status==='RUNNING'?'prospect-fixture-worker':null,status]);
   await appendQueueEvent(conn,id,'JOB_QUEUED',{userId:users.owner.id});
  }
  await conn.commit();
  const exit=async()=>{await conn.beginTransaction();await conn.query('SELECT id FROM companies WHERE id=? FOR UPDATE',[company]);assert.equal(await exitSalesWorkflows(conn,company,'CLIENT_ARCHIVED',users.owner.id,{enrollmentId:prospectEnrollment}),1);};
  const states=async()=>{const [rows]:any=await pool.query('SELECT id,status,result FROM job_queue WHERE company_id=? AND id IN (?,?,?,?)',[company,prep,send,marked,unrelated]);return Object.fromEntries(rows.map((r:any)=>[r.id,r]));};
  await exit();await conn.rollback();
  let actual=await states();assert.equal(actual[prep].status,'QUEUED');assert.equal(actual[send].status,'RUNNING');
  await exit();await conn.commit();
  actual=await states();assert.equal(actual[prep].status,'CANCELLED');assert.equal(actual[send].status,'CANCELLED');assert.equal(actual[marked].status,'RUNNING');assert.deepEqual(typeof actual[marked].result==='string'?JSON.parse(actual[marked].result):actual[marked].result,marker);assert.equal(actual[unrelated].status,'QUEUED');
  const [events]:any=await pool.query("SELECT job_id FROM job_action_events WHERE company_id=? AND job_id IN (?,?,?,?) AND event_type='JOB_CANCELLED' ORDER BY job_id",[company,prep,send,marked,unrelated]);
  assert.deepEqual(events.map((e:any)=>e.job_id),[prep,send].sort());
  console.log('Prospect lifecycle SQL: generic exit atomically cancels unstarted jobs and outbox events, rollback retains jobs, marked send and unrelated enrollment preserved.');
 }catch(e){await conn.rollback();throw e;}finally{conn.release();}
 console.log('Sales workflows SQL:8-way draft replay/approval/enrollment/task CAS, immutable review snapshots, one successor, no provider intents, reply/STOP/outcome/edit exits, source/role invalidation, pause deferral, expiry/orphan recovery, outbox rollback, lost commit acknowledgement and scoped HTTP roles passed.');
}catch(e:any){console.log(JSON.stringify({fixture:'sales-workflows',stage,code:e.code||'ASSERTION',message:String(e.message||'').slice(0,200),line:e.stack?.match(/salesWorkflowsSql.test.ts:(\d+)/)?.[1]}));process.exitCode=1;}
finally{await new Promise<void>(r=>server.close(()=>r()));for(const client of [company,other]){for(const table of ['sales_appointment_outcomes','oauth_states','oauth_refresh_locks','calendar_push_jobs','calendar_push_channels','company_integrations','sales_calendar_intents','sales_booking_evidence','sales_workflow_tasks','sales_workflow_enrollments','sales_workflow_definitions','job_action_outbox','job_action_events','job_action_runs','job_queue','sales_inbox_messages','sales_contact_permissions','sales_opportunities','sales_qualifications','sales_client_policies','sales_prospect_imports','processed_webhook_events','message_dispatch_intents','knowledge_facts','autonomous_audit_logs','leads','client_assignments','company_profiles_data','client_operations','agency_clients'])await pool.query(`DELETE FROM ${table} WHERE company_id=?`,[client]);await pool.query('DELETE FROM companies WHERE id=?',[client]);}for(const user of Object.values(users) as any[])await pool.query('DELETE FROM agency_memberships WHERE user_id=?',[user.id]);for(const user of Object.values(users) as any[]){await pool.query('DELETE FROM agencies WHERE owner_user_id=?',[user.id]);await pool.query('DELETE FROM users WHERE id=?',[user.id]);}await pool.end();}
