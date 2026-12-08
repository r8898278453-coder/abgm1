import {attachOwnerAgency,ownerAgencyId} from '../../server/agencyPolicy';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import mysql from 'mysql2/promise';
import {resolvePublicLeadCompany,savePublicLeadIntake,readPublicLeadReceipt,notifyPublicLeadOnce,runPublicInquiryAlertBatch} from '../../server/publicLeadStore';
if(process.env.ABGM1_LOCAL_SQL_TESTS!=='1'||process.env.DB_HOST!=='127.0.0.1'||!process.env.DB_NAME?.startsWith('abgm1_test_')||!process.env.LOCAL_SQL_CONTAINER_ID)throw new Error('Disposable local SQL identity required');
const {getDbPool}=await import('../../server/db');const pool=await getDbPool();assert.ok(pool);
const prefix='intake_'+crypto.randomBytes(8).toString('hex'),a=prefix+'_a',b=prefix+'_b',tokenA='token-a-'+crypto.randomBytes(16).toString('hex'),tokenB='token-b-'+crypto.randomBytes(16).toString('hex');
const input={name:'Fixture visitor',company:'',phone:'+919999999999',email:'',service:'Fixture',budget:'',source:'Website inquiry',notes:'Private fixture notes'};let stage='identity';const owner=prefix+'_owner';
function faultPool(kind:'insert'|'commit'|'settle'){
 return {getConnection:async()=>{const conn=await pool!.getConnection();return {beginTransaction:()=>conn.beginTransaction(),destroy:()=>conn.destroy(),query:async(sql:string,params:any[])=>{if(kind==='insert'&&sql.startsWith('INSERT INTO public_lead_intakes'))throw new Error('synthetic intake insert failure');if(kind==='settle'&&sql.includes('SET notification_state=?'))throw new Error('synthetic settlement failure');return conn.query(sql,params);},commit:async()=>{await conn.commit();if(kind==='commit')throw new Error('synthetic lost commit acknowledgement');},rollback:()=>conn.rollback(),release:()=>conn.release()};},query:async(sql:string,params:any[])=>{if(kind==='settle'&&sql.includes('SET notification_state=?'))throw new Error('synthetic settlement failure');return pool!.query(sql,params);}} as any;
}
try{
 const [identity]:any=await pool.query('SELECT @@hostname hostname');assert.equal(identity[0].hostname,process.env.LOCAL_SQL_CONTAINER_ID);
 await pool.query("INSERT INTO users(id,email,password_hash,salt,full_name) VALUES (?,?,'fixture','fixture','Fixture')",[owner,owner+'@example.invalid']);
 for(const [id,token] of [[a,tokenA],[b,tokenB]]){
  const conn=await pool.getConnection();try{await conn.beginTransaction();await conn.query("INSERT INTO companies(id,user_id,name,category,city,public_form_token) VALUES (?,?,'Fixture','Fixture','Pune',?)",[id,owner,token]);await attachOwnerAgency(conn,id,owner);await conn.commit();}catch(e){await conn.rollback();throw e;}finally{conn.release();}
 }
 await pool.query("SET time_zone='-08:00'");stage='scope';assert.equal((await resolvePublicLeadCompany(pool,tokenA)).id,a);await assert.rejects(resolvePublicLeadCompany(pool,tokenA.toUpperCase()));
 const id=crypto.randomUUID();assert.equal((await readPublicLeadReceipt(pool,a,tokenA,id)).status,'NOT_FOUND');await assert.rejects(savePublicLeadIntake(pool,b,tokenA,id,input,42));
 stage='concurrency';const results=await Promise.all(Array.from({length:8},()=>savePublicLeadIntake(pool,a,tokenA,id,input,42)));assert.equal(results.filter(row=>row.created).length,1);assert.equal(new Set(results.map(row=>row.leadId)).size,1);
 const lead=results[0].leadId;const [counts]:any=await pool.query('SELECT COUNT(*) n FROM leads WHERE id=?',[lead]);assert.equal(Number(counts[0].n),1);
 await assert.rejects(savePublicLeadIntake(pool,a,tokenA,id,{...input,notes:'Changed'},42),/different details/);
 const other=await savePublicLeadIntake(pool,b,tokenB,id,input,42);assert.notEqual(other.leadId,lead);assert.equal((await readPublicLeadReceipt(pool,b,tokenA,id)).status,'NOT_FOUND');
 await pool.query("UPDATE leads SET notes='private internal staff notes' WHERE id=?",[lead]);const receipt=await readPublicLeadReceipt(pool,a,tokenA,id);assert.deepEqual(receipt,{status:'RECEIVED',leadId:lead});assert.ok(!JSON.stringify(receipt).includes('private'));
 stage='restart';const fresh=mysql.createPool({host:'127.0.0.1',port:Number(process.env.DB_PORT),user:process.env.DB_USER,password:process.env.DB_PASSWORD,database:process.env.DB_NAME});try{assert.equal((await savePublicLeadIntake(fresh,a,tokenA,id,input,42)).created,false);assert.equal((await readPublicLeadReceipt(fresh,a,tokenA,id)).status,'RECEIVED');}finally{await fresh.end();}
 stage='rollback';const failed=crypto.randomUUID();await assert.rejects(savePublicLeadIntake(faultPool('insert'),a,tokenA,failed,input,42));assert.equal((await readPublicLeadReceipt(pool,a,tokenA,failed)).status,'NOT_FOUND');const [total]:any=await pool.query('SELECT COUNT(*) n FROM leads WHERE company_id=?',[a]);assert.equal(Number(total[0].n),1);await savePublicLeadIntake(pool,a,tokenA,failed,input,42);
 stage='lost-commit';const lost=crypto.randomUUID();await assert.rejects(savePublicLeadIntake(faultPool('commit'),a,tokenA,lost,input,42));assert.equal((await readPublicLeadReceipt(pool,a,tokenA,lost)).status,'RECEIVED');assert.equal((await savePublicLeadIntake(pool,a,tokenA,lost,input,42)).created,false);
 stage='notification';let attempts=0;const accepted=()=>({state:'API_ACCEPTED' as const,providerId:'77',reason:null});await Promise.all(Array.from({length:8},()=>notifyPublicLeadOnce(pool,a,id,async()=>{attempts++;return accepted();})));assert.equal(attempts,1);await notifyPublicLeadOnce(pool,a,id,async()=>{attempts++;return accepted();});assert.equal(attempts,1);
 await assert.rejects(notifyPublicLeadOnce(faultPool('settle'),a,failed,async()=>{attempts++;return accepted();}));await notifyPublicLeadOnce(pool,a,failed,async()=>{attempts++;return accepted();});assert.equal(attempts,2);
 await notifyPublicLeadOnce(pool,a,lost,async()=>({state:'UNKNOWN',providerId:null,reason:'PROVIDER_OUTCOME_UNCONFIRMED'}));const [states]:any=await pool.query('SELECT notification_state FROM public_lead_intakes WHERE company_id=?',[a]);assert.deepEqual(new Set(states.map((row:any)=>row.notification_state)),new Set(['API_ACCEPTED','STARTED','UNCONFIRMED']));
 stage='notification-ledger';
 const [events]:any=await pool.query("SELECT event_type,details FROM autonomous_audit_logs WHERE company_id=? AND action_id=? ORDER BY event_type",[a,lead]);
 assert.deepEqual(events.map((r:any)=>r.event_type),['PUBLIC_INQUIRY_ALERT_API_ACCEPTED','PUBLIC_INQUIRY_ALERT_STARTED','PUBLIC_INQUIRY_RECORDED']);
 assert.equal(JSON.parse(events[0].details).providerIdHash,crypto.createHash('sha256').update('77').digest('hex'));assert.ok(!JSON.stringify(events).includes('Private fixture notes'));assert.ok(!JSON.stringify(events).includes(input.phone));
 const [lostEvents]:any=await pool.query("SELECT event_type FROM autonomous_audit_logs WHERE company_id=? AND action_id=(SELECT lead_id FROM public_lead_intakes WHERE company_id=? AND request_key=?) ORDER BY event_type",[a,a,crypto.createHash('sha256').update(failed.toLowerCase()).digest('hex')]);assert.deepEqual(lostEvents.map((r:any)=>r.event_type),['PUBLIC_INQUIRY_ALERT_STARTED','PUBLIC_INQUIRY_RECORDED']);
 assert.equal((await savePublicLeadIntake(pool,a,tokenA,id,input,42)).notificationPending,false);
 const recent=crypto.randomUUID();await savePublicLeadIntake(pool,a,tokenA,recent,input,42);assert.equal((await savePublicLeadIntake(pool,a,tokenA,recent,input,42)).notificationPending,true);
 await pool.query('UPDATE public_lead_intakes SET created_at=DATE_SUB(NOW(),INTERVAL 11 MINUTE) WHERE company_id=? AND request_key=?',[a,crypto.createHash('sha256').update(recent.toLowerCase()).digest('hex')]);
 assert.equal((await savePublicLeadIntake(pool,a,tokenA,recent,input,42)).notificationPending,false);await notifyPublicLeadOnce(pool,a,recent,async()=>{attempts++;return accepted();});assert.equal(attempts,2);
 console.log('Public inquiry ledger SQL: intake and alert audit atomic, provider hash only, lost-settlement no replay, recent unstarted retry allowed and expired replay refused.');
 stage='bounded-outbox-recovery';
 const recoverId=crypto.randomUUID();const recovered=await savePublicLeadIntake(pool,a,tokenA,recoverId,input,42);
 const [oldB]:any=await pool.query('SELECT request_key FROM public_lead_intakes WHERE company_id=?',[b]);assert.equal(oldB.length,1);
 let recoveryCalls=0;
 const transport=async(company:string,item:{id:string;name:string;phone:string;service:string})=>{assert.ok([a,b].includes(company));assert.equal(item.name,input.name);assert.equal(item.phone,input.phone);recoveryCalls++;return accepted();};
 assert.equal((await runPublicInquiryAlertBatch(pool,()=>false,transport)).publicAlertsChecked,0);
 await pool.query("INSERT INTO system_settings(setting_key,setting_value,setting_type,is_public) VALUES (?,?,'json',0)",['execution-stop:v1:client:'+a,JSON.stringify({version:'1',paused:false,channels:['telegram']})]);
 try{
  const paused=await runPublicInquiryAlertBatch(pool,()=>true,transport,2);assert.equal(paused.publicAlertsAccepted,1);assert.equal(paused.publicAlertsDeferred,1);assert.equal(recoveryCalls,1);
  const [pending]:any=await pool.query('SELECT notification_state FROM public_lead_intakes WHERE company_id=? AND lead_id=?',[a,recovered.leadId]);assert.equal(pending[0].notification_state,'NOT_ATTEMPTED');
 }finally{await pool.query('DELETE FROM system_settings WHERE setting_key=?',['execution-stop:v1:client:'+a]);}
 const raceRecover=await Promise.all([runPublicInquiryAlertBatch(pool,()=>true,transport,2),notifyPublicLeadOnce(pool,a,recoverId,lead=>transport(a,lead))]);assert.equal(recoveryCalls,2);
 const [finalRecovered]:any=await pool.query('SELECT notification_state FROM public_lead_intakes WHERE company_id=? AND lead_id=?',[a,recovered.leadId]);assert.equal(finalRecovered[0].notification_state,'API_ACCEPTED');
 assert.equal((await runPublicInquiryAlertBatch(pool,()=>true,transport,2)).publicAlertsAccepted,0);assert.equal(recoveryCalls,2);
 console.log('Public inquiry durable outbox recovery: production owner mapping, bounded rotation, stopped client remains pending, independent client progresses and overlapping HTTP/worker recovery sends once.');
 stage='deleted-lead';await pool.query('DELETE FROM leads WHERE id=?',[lead]);assert.equal((await savePublicLeadIntake(pool,a,tokenA,id,input,42)).created,false);const [deleted]:any=await pool.query('SELECT id FROM leads WHERE id=?',[lead]);assert.equal(deleted.length,0);
 stage='token-rotation';await pool.query('UPDATE companies SET public_form_token=? WHERE id=?',[tokenA+'-rotated',a]);await assert.rejects(savePublicLeadIntake(pool,a,tokenA,crypto.randomUUID(),input,42));assert.equal((await readPublicLeadReceipt(pool,a,tokenA,id)).status,'NOT_FOUND');assert.equal((await readPublicLeadReceipt(pool,a,tokenA+'-rotated',id)).status,'RECEIVED');
 console.log('Public intake SQL:8 concurrent submissions one immutable receipt/lead, tenant/token/case/rotation fences, changed-body conflict, fresh-pool replay, rollback and lost-commit recovery, minimal receipt privacy, deleted-lead tombstone and one notification owner with uncertain settlement no resend passed.');
}catch(error:any){console.log(JSON.stringify({fixture:'public-intake',stage,code:error?.code||'ASSERTION',kind:error?.name,line:error?.stack?.match(/publicLeadSql.test.ts:(\d+)/)?.[1]}));process.exitCode=1;
}finally{for(const id of [a,b]){await pool.query('DELETE FROM autonomous_audit_logs WHERE company_id=?',[id]);await pool.query('DELETE FROM public_lead_intakes WHERE company_id=?',[id]);await pool.query('DELETE FROM leads WHERE company_id=?',[id]);await pool.query('DELETE FROM client_operations WHERE company_id=?',[id]);await pool.query('DELETE FROM agency_clients WHERE company_id=?',[id]);await pool.query('DELETE FROM companies WHERE id=?',[id]);}await pool.query("DELETE FROM notification_dispatch_cursors WHERE notification_kind='public_inquiry_alert'");await pool.query('DELETE FROM agency_memberships WHERE agency_id=?',[ownerAgencyId(owner)]);await pool.query('DELETE FROM agencies WHERE id=?',[ownerAgencyId(owner)]);await pool.query('DELETE FROM users WHERE id=?',[owner]);await pool.end();}
