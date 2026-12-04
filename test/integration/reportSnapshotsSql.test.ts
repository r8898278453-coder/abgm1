import assert from 'node:assert/strict';import crypto from 'node:crypto';import {captureReportSnapshot,readReportSnapshot,readReportSnapshots} from '../../server/reportSnapshots';import {readDailyWorkReport} from '../../server/dailyWorkReport';import {platformDateKey,platformDayBounds} from '../../shared/dailyWorkReport';import {compareReportSnapshots,reportSnapshotCsv} from '../../shared/reportSnapshots';
if(process.env.ABGM1_LOCAL_SQL_TESTS!=='1'||process.env.DB_HOST!=='127.0.0.1'||!process.env.DB_NAME?.startsWith('abgm1_test_')||!process.env.LOCAL_SQL_CONTAINER_ID)throw new Error('Disposable SQL required');const db=await import('../../server/db'),pool=await db.getDbPool();assert.ok(pool);const prefix='rps_'+crypto.randomBytes(5).toString('hex'),a=prefix+'_a',b=prefix+'_b',users:any={},key=()=>crypto.randomBytes(32).toString('hex'),date=platformDateKey(Date.now()-86400000),day=platformDayBounds(date);let stage='setup';const rows=async(sql:string,args:any[]=[])=>{const [r]:any=await pool.query(sql,args);return r;};const input=(revision=0,reason=revision?'LATE_RECORDS':'BASELINE')=>({date,expectedRevision:revision,reason,requestKey:key()});const fault=(mode:'audit'|'commit')=>new Proxy(pool!,{get(t,k){if(k==='getConnection')return async()=>{const c=await t.getConnection();return new Proxy(c,{get(c,k){if(k==='commit'&&mode==='commit')return async()=>{await c.commit();throw new Error('lost commit ACK');};if(k==='query')return async(sql:string,args:any[])=>{if(mode==='audit'&&sql.startsWith('INSERT INTO autonomous_audit_logs'))throw new Error('audit rollback');return c.query(sql,args);};const v=Reflect.get(c,k);return typeof v==='function'?v.bind(c):v;}});};const v=Reflect.get(t,k);return typeof v==='function'?v.bind(t):v;}});
try{assert.equal((await rows('SELECT @@hostname hostname'))[0].hostname,process.env.LOCAL_SQL_CONTAINER_ID);for(const role of ['owner','viewer','foreign']){const id=prefix+'_'+role;await pool.query("INSERT INTO users(id,email,password_hash,salt,full_name) VALUES (?,?,'fixture','fixture','Fixture')",[id,id+'@example.invalid']);users[role]=await db.findUserById(id);}for(const c of [a,b])await db.createCompany({id:c,user_id:users.owner.id,name:'Fixture',category:'Services',city:'Pune'});const agency=(await rows('SELECT agency_id FROM agency_clients WHERE company_id=?',[a]))[0].agency_id;await pool.query("INSERT INTO agency_memberships(agency_id,user_id,role) VALUES (?,?,'VIEWER')",[agency,users.viewer.id]);await pool.query("INSERT INTO client_assignments(company_id,agency_id,user_id,role) VALUES (?,?,?,'VIEWER')",[a,agency,users.viewer.id]);
 stage='baseline-race';const command=input(),race=await Promise.all(Array.from({length:8},()=>captureReportSnapshot(pool,users.owner,a,command)));const first=race[0].snapshot;assert.equal(first.schemaVersion,20);assert.equal(typeof first.report.activity.reportCapturesCompleted,'number');assert.equal(new Set(race.map(r=>r.snapshot.id)).size,1);assert.equal(race.filter(r=>!r.reused).length,1);assert.equal((await readReportSnapshots(pool,a,date)).snapshots.length,1);assert.equal(await readReportSnapshot(pool,b,first.id),null);await assert.rejects(captureReportSnapshot(pool,users.viewer,a,input()),{status:403});await assert.rejects(captureReportSnapshot(pool,users.owner,a,{...command,date:'2000-01-01'}),{code:'REPORT_SNAPSHOT_REQUEST_CONFLICT'});await assert.rejects(captureReportSnapshot(pool,users.owner,a,{...command,date:platformDateKey(),requestKey:key()}),{code:'REPORT_SNAPSHOT_DAY_OPEN'});
 stage='appointment-reporting';
 const lead=prefix+'_lead',otherLead=prefix+'_other_lead';
 for(const [company,id] of [[a,lead],[b,otherLead]]){
  await pool.query("INSERT INTO leads(id,company_id,name,phone,email,service,stage,source) VALUES (?,?,'PRIVATE_NAME','','','Service','new','Website')",[id,company]);
 }
 const booking=async(company:string,leadId:string,revision:number,event:string,state:string,recorded:number,ends:number)=>{
  const id=crypto.randomUUID();
  await pool.query(`INSERT INTO sales_booking_evidence
    (id,company_id,lead_id,actor_id,request_key,input_hash,revision,state,external_event_id,start_at_ms,end_at_ms,confirmed_at_ms)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,[id,company,leadId,users.owner.id,key(),key(),revision,state,event,ends-900000,ends,recorded]);
  return id;
 };
 const outcome=async(id:string,revision:number,recorded:number)=>pool.query(`INSERT INTO sales_appointment_outcomes
   (id,company_id,lead_id,booking_id,actor_id,request_key,input_hash,revision,outcome,declared_source,evidence,recorded_at_ms)
   VALUES (?,?,?,?,?,?,?,?,?,'Website','PRIVATE_NOTE',?)`,
   [crypto.randomUUID(),a,lead,id,users.owner.id,key(),key(),revision,revision===1?'HELD':'UNDETERMINED',recorded]);
 const booked=await booking(a,lead,1,'PRIVATE_EVENT_HELD','CONFIRMED',day.start,day.start+1000000);
 await outcome(booked,1,day.start+1000001);
 await outcome(booked,2,day.end-1);
 await outcome(booked,3,day.end);
 await booking(a,lead,2,'PRIVATE_EVENT_MISSING','CONFIRMED',day.start-1,day.start+1000000);
 await booking(a,lead,3,'PRIVATE_EVENT_MISSING','CONFIRMED',day.start+1000,day.start+2000000);
 await booking(a,lead,4,'PRIVATE_EVENT_CANCELLED','CONFIRMED',day.start+1000,day.start+2000000);
 await booking(a,lead,5,'PRIVATE_EVENT_CANCELLED','CANCELLED',day.start+1500,day.start+2000000);
 await booking(a,lead,6,'PRIVATE_EVENT_FUTURE','CONFIRMED',day.end,Date.now()+86400000);
 await booking(b,otherLead,1,'OTHER_PRIVATE_EVENT','CONFIRMED',day.start,day.start+1000000);
 const appointments=await readDailyWorkReport(pool,a,date);
 assert.equal(appointments.activity.appointmentBookingRevisions,3);
 assert.equal(appointments.activity.appointmentCancellations,1);
 assert.equal(appointments.activity.appointmentOutcomesRecorded,1);
 assert.equal(appointments.activity.appointmentOutcomesCorrected,1);
 assert.equal(appointments.backlog.appointmentOutcomesAwaiting,1);
 assert.equal((await readReportSnapshot(pool,a,first.id))!.report.activity.appointmentOutcomesRecorded,0);
 stage='email-reporting';
 const dispatch=key();
 const receipt=async(company:string,type:string,at:number,dispatchKey=dispatch)=>pool.query(
  'INSERT INTO sales_email_receipts(company_id,event_hash,input_hash,dispatch_key,contact_hash,event_type,occurred_at_ms,suppresses) VALUES (?,?,?,?,?,?,?,?)',
  [company,key(),key(),dispatchKey,key(),type,at,Number(type==='BOUNCED')]);
 for(const type of ['SENT','DELAYED','DELIVERED','FAILED','BOUNCED','SUPPRESSED','COMPLAINED'])await receipt(a,type,day.start);
 await receipt(a,'DELIVERED',day.start+10);
 await receipt(a,'DELIVERED',day.start-1,key());
 await receipt(a,'DELIVERED',day.end,key());
 await receipt(b,'DELIVERED',day.start,key());
 const reply=async(company:string,leadId:string,at:number,verified:boolean,optOut:boolean)=>pool.query(
  "INSERT INTO sales_inbox_messages(id,company_id,lead_id,channel,direction,contact_hash,provider_ref,body,metadata_json) VALUES (?,?,?,'EMAIL','INBOUND',?,'PRIVATE_REF','PRIVATE_REPLY',?)",
  [key(),company,leadId,key(),JSON.stringify({verifiedEmailReply:verified,emailOptOut:optOut,emailOccurredAtMs:at})]);
 await reply(a,lead,day.start,true,true);
 await reply(a,lead,day.end-1,true,false);
 await reply(a,lead,day.end,true,true);
 await reply(a,lead,day.start,false,true);
 await reply(b,otherLead,day.start,true,true);
 const intake=async(company:string,state:string,admitted:number,settled:number|null,expires=Date.now()+600000)=>pool.query(
  'INSERT INTO sales_email_reply_intakes(id,company_id,input_hash,secret_hash,payload_cipher,state,attempts,due_at_ms,expires_at_ms,admitted_at_ms,settled_at_ms) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
  [key(),company,key(),key(),settled===null?'PRIVATE_CIPHER':null,state,1,expires-1000,expires,admitted,settled]);
 await intake(a,'PENDING',day.start,null);
 await intake(a,'RUNNING',day.start-1,null);
 await intake(a,'PENDING',day.start,null,Date.now()-600000);
 for(const state of ['RECORDED','IGNORED','FAILED','EXPIRED'])await intake(a,state,day.start-1,day.end-1);
 await intake(a,'RECORDED',day.end,day.end);
 await intake(b,'PENDING',day.start,null);
 const email=await readDailyWorkReport(pool,a,date);
 const emailActivity={emailSent:1,emailDelayed:1,emailDelivered:1,emailFailed:1,emailBounced:1,emailSuppressed:1,emailComplained:1,
  emailRepliesLinked:2,emailReplyOptOuts:1,emailIntakesQueued:2,emailIntakesRecorded:1,emailIntakesIgnored:1,emailIntakesFailed:1,emailIntakesExpired:1};
 const emailBacklog={emailIntakesPending:1,emailIntakesRunning:1};
 for(const [metric,value] of Object.entries(emailActivity))assert.equal(email.activity[metric as keyof typeof email.activity],value,metric);
 for(const [metric,value] of Object.entries(emailBacklog))assert.equal(email.backlog[metric as keyof typeof email.backlog],value,metric);
 assert.ok(!JSON.stringify(email).includes('PRIVATE_'));
 await pool.query('INSERT INTO autonomous_audit_logs(id,company_id,action_id,actor,event_type,details,timestamp) VALUES (?,?,?,?,?,?,FROM_UNIXTIME(?))',
  [crypto.randomUUID(),a,'fixture','fixture','AGENCY_SALES_WORKFLOW_REVIEW_CREATED','{}',day.start/1000]);
 const draftId=prefix+'_draft';
 await pool.query("INSERT INTO sales_workflow_definitions(id,company_id,revision,state,definition_json,content_hash,created_by) VALUES (?,?,1,'DRAFT','{}',?,?)",[draftId,a,key(),users.owner.id]);
 assert.equal((await readDailyWorkReport(pool,a,date)).activity.SALES_WORKFLOW_REVIEW_CREATED,1);
 assert.equal((await readDailyWorkReport(pool,a,date)).backlog.workflowDrafts,1);

 stage='late-evidence';await pool.query('INSERT INTO autonomous_audit_logs(id,company_id,action_id,actor,event_type,details,timestamp) VALUES (?,?,?,?,?,?,FROM_UNIXTIME(?))',[crypto.randomUUID(),a,'fixture','fixture','AGENCY_SALES_PROSPECTS_IMPORTED',JSON.stringify({imported:2,excluded:1}),(day.start+1000)/1000]);await pool.query('INSERT INTO autonomous_audit_logs(id,company_id,action_id,actor,event_type,details,timestamp) VALUES (?,?,?,?,?,?,FROM_UNIXTIME(?))',[crypto.randomUUID(),a,'fixture','fixture','AGENCY_TELEGRAM_MANUAL_API_ACCEPTED','{}',(day.start+1000)/1000]);assert.equal((await readDailyWorkReport(pool,a,date)).activity.telegramManualAccepted,1);assert.equal((await readReportSnapshot(pool,a,first.id))!.report.activity.telegramManualAccepted,0);const second=(await captureReportSnapshot(pool,users.owner,a,input(1))).snapshot;assert.equal(second.report.activity.telegramManualAccepted,1);assert.equal(second.report.activity.prospectRowsImported,2);assert.equal(first.report.activity.prospectRowsImported,0);assert.equal(compareReportSnapshots(first,second).find(d=>d.metric==='prospectRowsImported')?.delta,2);assert.equal(compareReportSnapshots(first,second).find(d=>d.metric==='telegramManualAccepted')?.delta,1);assert.ok(reportSnapshotCsv(second).includes('backlog_at_capture'));
 assert.equal((await readReportSnapshot(pool,a,first.id))!.report.activity.emailDelivered,0);
 assert.deepEqual(compareReportSnapshots(first,second).filter(d=>d.metric.startsWith('email')).map(d=>d.delta),[...Object.values(emailActivity),...Object.values(emailBacklog)]);
 assert.match(reportSnapshotCsv(second),/"backlog_at_capture","emailIntakesRunning","1"/);
 assert.equal(compareReportSnapshots(first,second).find(d=>d.metric==='SALES_WORKFLOW_REVIEW_CREATED')?.delta,1);
 await pool.query('DELETE FROM sales_workflow_definitions WHERE company_id=? AND id=?',[a,draftId]);
 assert.equal((await readDailyWorkReport(pool,a,date)).backlog.workflowDrafts,0);
 assert.equal((await readReportSnapshot(pool,a,second.id))!.report.backlog.workflowDrafts,1);
 assert.equal(compareReportSnapshots(first,second).find(d=>d.metric==='appointmentOutcomesAwaiting')?.delta,1);
 assert.match(reportSnapshotCsv(second),/"activity","appointmentOutcomesRecorded","1"/);
 assert.equal(JSON.stringify(second).includes('PRIVATE_'),false);assert.equal((await readReportSnapshot(pool,a,first.id))!.contentHash,first.contentHash);
 stage='revision-race';const winners=await Promise.allSettled(Array.from({length:8},()=>captureReportSnapshot(pool,users.owner,a,input(2))));assert.equal(winners.filter(r=>r.status==='fulfilled').length,1);assert.equal((await readReportSnapshots(pool,a,date)).latestRevision,3);
 stage='audit-and-lost-ack';const failed=input(3);await assert.rejects(captureReportSnapshot(fault('audit'),users.owner,a,failed));assert.equal((await readReportSnapshots(pool,a,date)).latestRevision,3);const lost=input(3);await assert.rejects(captureReportSnapshot(fault('commit'),users.owner,a,lost,{read:(c,d)=>readDailyWorkReport(pool,c,d)}));const replay=await captureReportSnapshot(pool,users.owner,a,lost,{read:async()=>{throw new Error('Must not regenerate cached snapshot');}});assert.equal(replay.reused,true);assert.equal(replay.snapshot.revision,4);
 stage='private-projection';const privateInput=input(4,'CORRECTION'),privateReport={...await readDailyWorkReport(pool,a,date),privateBody:'DO_NOT_STORE',activity:{...first.report.activity,privateText:'PRIVATE'}};const safe=(await captureReportSnapshot(pool,users.owner,a,privateInput,{read:async()=>privateReport})).snapshot;assert.ok(!JSON.stringify(safe).includes('DO_NOT_STORE'));assert.ok(!JSON.stringify(safe).includes('PRIVATE'));assert.ok(!(await rows('SELECT payload_json FROM daily_report_snapshots WHERE id=?',[safe.id]))[0].payload_json.includes('DO_NOT_STORE'));
 stage='integrity';await pool.query('UPDATE daily_report_snapshots SET payload_json=? WHERE id=?',[JSON.stringify({...first.report,activity:{...first.report.activity,completedJobs:9}}),first.id]);await assert.rejects(readReportSnapshot(pool,a,first.id));await pool.query('UPDATE daily_report_snapshots SET payload_json=? WHERE id=?',[(await import('../../shared/canonicalJson')).canonicalJson(first.report),first.id]);assert.equal((await readReportSnapshot(pool,a,first.id))!.contentHash,first.contentHash);
 stage='closed-day-and-limit';await assert.rejects(captureReportSnapshot(pool,users.owner,a,{...input(5),date:'2026-02-30'}),{code:'REPORT_SNAPSHOT_DATE_INVALID'});for(let n=5;n<20;n++)await captureReportSnapshot(pool,users.owner,a,input(n,'REVIEW'));assert.equal((await readReportSnapshots(pool,a,date)).snapshots.length,20);await assert.rejects(captureReportSnapshot(pool,users.owner,a,{...input(19,'REVIEW'),expectedRevision:20}));
 stage='legacy-coverage';for(const version of [1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19]){const legacyDate='1999-01-'+String(version).padStart(2,'0'),legacyCommand={...input(),date:legacyDate},legacyCapture=await captureReportSnapshot(pool,users.owner,b,legacyCommand);const legacyReport=(await import('../../shared/reportSnapshotCoverage')).reportSnapshotCoverage(version).canonical(legacyCapture.snapshot.report),legacyPayload=(await import('../../shared/canonicalJson')).canonicalJson(legacyReport),legacyHash=crypto.createHash('sha256').update(legacyPayload).digest('hex');await pool.query('UPDATE daily_report_snapshots SET schema_version=?,payload_json=?,content_hash=? WHERE id=?',[version,legacyPayload,legacyHash,legacyCapture.snapshot.id]);const legacyReplay=await captureReportSnapshot(pool,users.owner,b,legacyCommand,{read:async()=>{throw new Error('Legacy replay must not regenerate');}});assert.equal(legacyReplay.snapshot.schemaVersion,version);assert.equal(legacyReplay.snapshot.contentHash,legacyHash);const baseline=await captureReportSnapshot(pool,users.owner,b,{...legacyCommand,requestKey:key()},{acceptExistingBaseline:true,read:async()=>{throw new Error('Known baseline must not regenerate');}});assert.equal(baseline.snapshot.schemaVersion,version);assert.equal(baseline.snapshot.id,legacyCapture.snapshot.id);const upgraded=(await captureReportSnapshot(pool,users.owner,b,{...input(1,'REVIEW'),date:legacyDate})).snapshot;assert.equal(upgraded.schemaVersion,20);await assert.rejects(async()=>compareReportSnapshots(legacyReplay.snapshot,upgraded),/COVERAGE_MISMATCH/);assert.equal((await readReportSnapshot(pool,b,legacyCapture.snapshot.id))!.contentHash,legacyHash);assert.equal(reportSnapshotCsv(legacyReplay.snapshot).includes('prospectRowsImported'),version>=3);assert.equal(reportSnapshotCsv(upgraded).includes('prospectRowsImported'),true);}
 stage='retained-cap';const values:string[]=[],args:any[]=[];const canonical=(await import('../../shared/canonicalJson')).canonicalJson;for(let n=0;n<1000;n++){const d=platformDateKey(day.start-Math.floor(n/20)*86400000),revision=n%20+1,payload=canonical({...first.report,date:d});values.push('(?,?,?,?,?,?,?,?,?,?,?,?)');args.push('rps_'+crypto.randomBytes(16).toString('hex'),19,b,d,revision,users.owner.id,key(),key(),revision===1?'BASELINE':'REVIEW',payload,crypto.createHash('sha256').update(payload).digest('hex'),first.sourceGeneratedAtMs);}await pool.query('INSERT INTO daily_report_snapshots(id,schema_version,company_id,report_date,revision,actor_id,request_key,input_hash,reason,payload_json,content_hash,source_generated_at_ms) VALUES '+values.join(','),args);await assert.rejects(captureReportSnapshot(pool,users.owner,b,{...input(),date:'2000-01-01'}),{code:'REPORT_SNAPSHOT_CAPACITY'});
 stage='archive';await pool.query("UPDATE client_operations SET status='ARCHIVED' WHERE company_id=?",[a]);await assert.rejects(captureReportSnapshot(pool,users.owner,a,input(1)),{status:409});assert.equal((await readReportSnapshot(pool,a,first.id))!.revision,1);console.log('Report snapshots SQL:8-way baseline dedupe/CAS, immutable old revision with late evidence, lineage, audit rollback/lost-ACK replay, private fixed payload, hash refusal, closed-day/date gates,20-revision cap and archive/read boundaries passed without external effects. Appointment ledger IST boundaries, tenant isolation, frozen V5, late-amendment deltas and legacy V1–V4 replay passed.');
}catch(e:any){console.log(JSON.stringify({fixture:'report-snapshots',stage,code:e.code||'ASSERTION',...(e.code==='ERR_ASSERTION'?{actual:e.actual,expected:e.expected}:{}),line:e.stack?.match(/reportSnapshotsSql.test.ts:(\d+)/)?.[1]}));process.exitCode=1;}finally{for(const c of [a,b]){for(const t of ['daily_report_snapshots','sales_workflow_definitions','sales_email_reply_intakes','sales_email_receipts','sales_inbox_messages','sales_appointment_outcomes','sales_booking_evidence','leads','autonomous_audit_logs','client_assignments','company_profiles_data','client_operations','agency_clients'])await pool.query(`DELETE FROM ${t} WHERE company_id=?`,[c]);await pool.query('DELETE FROM companies WHERE id=?',[c]);}for(const u of Object.values(users) as any[])await pool.query('DELETE FROM agency_memberships WHERE user_id=?',[u.id]);for(const u of Object.values(users) as any[]){await pool.query('DELETE FROM agencies WHERE owner_user_id=?',[u.id]);await pool.query('DELETE FROM users WHERE id=?',[u.id]);}await pool.end();}
