import {admitClientAction} from './clientPolicy';
import {scopedExecutionBlock,scopedExecutionBlockFromPool} from './scopedExecutionStop';
import {isGlobalEmergencyStopActive} from './executionStop';
import type {TelegramAttempt} from './tenantNotifications';
import type {PoolConnection} from 'mysql2/promise';
import {insertLeadRow} from './leadWriter';
import crypto from 'node:crypto';
import type {Pool} from 'mysql2/promise';
import {PublicLeadError,type PublicLeadDetails} from '../shared/publicLead';
const requestKey=(id:string)=>crypto.createHash('sha256').update(id.toLowerCase()).digest('hex');
export async function resolvePublicLeadCompany(pool:Pool,token:string){const [rows]:any=await pool.query('SELECT id,name FROM companies WHERE public_form_token=? AND BINARY public_form_token=BINARY ? LIMIT 2',[token,token]);if(rows.length!==1)throw new PublicLeadError(400,'INVALID_FORM','Inquiry form unavailable');return rows[0] as {id:string;name:string};}
const recent="created_at>=DATE_SUB(NOW(),INTERVAL 10 MINUTE)";
async function audit(sql:PoolConnection,company:string,lead:string,key:string,event:string,providerId:string|null=null){
 await sql.query('INSERT INTO autonomous_audit_logs(id,company_id,action_id,actor,event_type,details) VALUES (?,?,?,?,?,?)',[crypto.randomUUID(),company,lead,'public-inquiry',event,JSON.stringify({requestKey:key,providerIdHash:providerId===null?null:crypto.createHash('sha256').update(providerId).digest('hex')})]);
}
/** Company/token ownership, immutable receipt and canonical lead commit together. No network inside this transaction. */
export async function savePublicLeadIntake(pool:Pool,company:string,token:string,id:string,input:PublicLeadDetails,score:number|null){
 const key=requestKey(id);const hash=crypto.createHash('sha256').update(JSON.stringify(['public-inquiry-v1',...['name','company','phone','email','service','budget','source','notes'].map(field=>input[field])])).digest('hex');
 const conn=await pool.getConnection();try{
  await conn.beginTransaction();const [owner]:any=await conn.query('SELECT id,name FROM companies WHERE id=? AND BINARY public_form_token=BINARY ? FOR UPDATE',[company,token]);if(owner.length!==1)throw new PublicLeadError(400,'INVALID_FORM','Inquiry form unavailable');
  const [existing]:any=await conn.query(`SELECT i.input_hash,i.lead_id,(i.notification_state='NOT_ATTEMPTED' AND i.created_at>=DATE_SUB(NOW(),INTERVAL 10 MINUTE) AND l.id IS NOT NULL) notification_pending FROM public_lead_intakes i LEFT JOIN leads l ON l.id=i.lead_id AND l.company_id=i.company_id WHERE i.company_id=? AND i.request_key=?`,[company,key]);
  if(existing.length){if(existing[0].input_hash!==hash)throw new PublicLeadError(409,'INQUIRY_CONFLICT','This inquiry reference already belongs to different details. Check its receipt before starting again.');await conn.commit();return {companyId:company,requestId:id,leadId:existing[0].lead_id,created:false,notificationPending:Number(existing[0].notification_pending)===1};}
  const leadId='lead_'+crypto.createHash('sha256').update(company+'\0public-inquiry\0'+key).digest('hex').slice(0,48);
  await insertLeadRow(conn,{id:leadId,company_id:company,name:input.name,company:input.company||'Direct Client',phone:input.phone,email:input.email,service:input.service||'Inquiry',budget:input.budget||'Custom Proposal',stage:'new',intent_score:score,source:input.source||'Website inquiry',notes:input.notes,ai_suggested_reply:`Hello ${input.name}, thank you for contacting ${owner[0].name}. Your inquiry has been received.`});
  await conn.query('INSERT INTO public_lead_intakes(company_id,request_key,input_hash,lead_id) VALUES (?,?,?,?)',[company,key,hash,leadId]);
  await audit(conn,company,leadId,key,'PUBLIC_INQUIRY_RECORDED');
  await conn.commit();return {companyId:company,requestId:id,leadId,created:true,notificationPending:true};
 }catch(error){await conn.rollback();throw error;}finally{conn.release();}
}
export async function readPublicLeadReceipt(pool:Pool,company:string,token:string,id:string){
 const [rows]:any=await pool.query('SELECT i.lead_id FROM public_lead_intakes i JOIN companies c ON c.id=i.company_id WHERE c.id=? AND BINARY c.public_form_token=BINARY ? AND i.request_key=? LIMIT 1',[company,token,requestKey(id)]);
 // NOT_FOUND is an observation at read time. A concurrent first transaction may still commit; retries retain the same key.
 return rows.length?{status:'RECEIVED' as const,leadId:rows[0].lead_id}:{status:'NOT_FOUND' as const};
}
/** The intake receipt is the notification intent. Only a recent, exact submitted inquiry
 * can claim an unstarted alert. STARTED is a permanent no-replay boundary even after a crash.
 * A provider acknowledgement is not recipient delivery. */
export type PublicInquiryAlert={id:string;name:string;phone:string;service:string};
export const publicInquiryAlertMessage=(lead:PublicInquiryAlert)=>`New website inquiry\nName: ${lead.name}\nPhone: ${lead.phone}\nService: ${lead.service||'Inquiry'}`;
export async function notifyPublicLeadOnce(pool:Pool,company:string,id:string,send:(lead:PublicInquiryAlert)=>Promise<TelegramAttempt>){
 await dispatchPublicInquiryAlert(pool,company,requestKey(id),send,()=>true);
}
async function dispatchPublicInquiryAlert(pool:Pool,company:string,key:string,send:(lead:PublicInquiryAlert)=>Promise<TelegramAttempt>,canStart:()=>boolean):Promise<'ACCEPTED'|'UNCONFIRMED'|'SKIPPED'>{
 if(!canStart()||isGlobalEmergencyStopActive())return 'SKIPPED';
 const claim=await pool.getConnection();let lead:PublicInquiryAlert;
 try{
  await claim.beginTransaction();
  const [owners]:any=await claim.query('SELECT id FROM companies WHERE id=? FOR UPDATE',[company]);
  if(owners.length!==1||owners[0].id!==company||await scopedExecutionBlock(claim,company,['telegram'])){await claim.commit();return 'SKIPPED';}
  const [operations]:any=await claim.query('SELECT status FROM client_operations WHERE company_id=?',[company]);if(operations.length!==1||operations[0].status!=='ACTIVE'){await claim.commit();return 'SKIPPED';}
  const [rows]:any=await claim.query(`SELECT l.id,l.name,l.phone,l.service FROM public_lead_intakes i JOIN leads l ON l.id=i.lead_id AND l.company_id=i.company_id WHERE i.company_id=? AND i.request_key=? AND i.notification_state='NOT_ATTEMPTED' AND i.${recent} FOR UPDATE`,[company,key]);
  if(rows.length!==1||!canStart()||isGlobalEmergencyStopActive()){await claim.commit();return 'SKIPPED';}
  lead=rows[0];
  const [changed]:any=await claim.query("UPDATE public_lead_intakes SET notification_state='STARTED' WHERE company_id=? AND request_key=? AND notification_state='NOT_ATTEMPTED'",[company,key]);
  if(changed.affectedRows!==1)throw Error('PUBLIC_ALERT_CLAIM_UNCONFIRMED');
  await audit(claim,company,lead.id,key,'PUBLIC_INQUIRY_ALERT_STARTED');
  await claim.commit();
 }catch(error){await claim.rollback();throw error;}finally{claim.release();}
 let providerId:string|null=null;
 try{
  await admitClientAction(pool,company,'MESSAGE','public-inquiry-alert:'+key,['telegram']);
  if(canStart()&&!isGlobalEmergencyStopActive()&&!await scopedExecutionBlockFromPool(pool,company,['telegram'])){
   const result=await send(lead!);
   if(result?.state==='API_ACCEPTED'&&typeof result.providerId==='string'&&/^[1-9][0-9]{0,31}$/.test(result.providerId)&&result.reason===null)providerId=result.providerId;
  }
 }catch{/* Fail closed; an unconfirmed alert is not repeated. */}
 const state=providerId===null?'UNCONFIRMED':'API_ACCEPTED';
 const settle=await pool.getConnection();
 try{
  await settle.beginTransaction();
  const [changed]:any=await settle.query("UPDATE public_lead_intakes SET notification_state=? WHERE company_id=? AND request_key=? AND lead_id=? AND notification_state='STARTED'",[state,company,key,lead!.id]);
  if(changed.affectedRows!==1)throw Error('PUBLIC_ALERT_SETTLEMENT_UNCONFIRMED');
  await audit(settle,company,lead!.id,key,'PUBLIC_INQUIRY_ALERT_'+state,providerId);
  await settle.commit();return providerId===null?'UNCONFIRMED':'ACCEPTED';
 }catch(error){await settle.rollback();throw error;}finally{settle.release();}
}

/** Bounded recovery of only fresh unstarted inquiry alerts. The original receipt is the
 * durable outbox; no copy of contact data or new queue/transport is persisted. Rotation
 * advances the head only so a deferred tail gets a turn. */
export async function runPublicInquiryAlertBatch(pool:Pool,canStart:()=>boolean,send:(company:string,lead:PublicInquiryAlert)=>Promise<TelegramAttempt>,limit=3){
 if(!Number.isInteger(limit)||limit<1||limit>5)throw Error('PUBLIC_ALERT_BATCH_LIMIT');
 const summary={publicAlertsChecked:0,publicAlertsAccepted:0,publicAlertsDeferred:0,publicAlertsFailed:0};
 if(!canStart()||isGlobalEmergencyStopActive())return summary;
 const cursor=await pool.getConnection();let clients:{company_id:string}[]=[];
 try{
  await cursor.beginTransaction();
  await cursor.query("INSERT INTO notification_dispatch_cursors(notification_kind) VALUES ('public_inquiry_alert') ON DUPLICATE KEY UPDATE notification_kind=VALUES(notification_kind)");
  const [r]:any=await cursor.query("SELECT last_company_id FROM notification_dispatch_cursors WHERE notification_kind='public_inquiry_alert' FOR UPDATE");
  const last=r[0]?.last_company_id;
  const eligible="i.notification_state='NOT_ATTEMPTED' AND i.created_at>=DATE_SUB(NOW(),INTERVAL 10 MINUTE)";
  const base="SELECT DISTINCT i.company_id FROM public_lead_intakes i JOIN leads l ON l.id=i.lead_id AND l.company_id=i.company_id JOIN client_operations o ON o.company_id=i.company_id AND o.status='ACTIVE' WHERE "+eligible;
  const [ahead]:any=await cursor.query(base+(last?' AND i.company_id>?':'')+' ORDER BY i.company_id LIMIT ?',last?[last,limit]:[limit]);clients=ahead;
  if(last&&clients.length<limit){const [wrapped]:any=await cursor.query(base+' AND i.company_id<=? ORDER BY i.company_id LIMIT ?',[last,limit-clients.length]);clients.push(...wrapped);}
  if(clients.length)await cursor.query("UPDATE notification_dispatch_cursors SET last_company_id=? WHERE notification_kind='public_inquiry_alert'",[clients[0].company_id]);
  await cursor.commit();
 }catch(error){await cursor.rollback();throw error;}finally{cursor.release();}
 for(const client of clients){
  if(!canStart()||isGlobalEmergencyStopActive()){summary.publicAlertsDeferred+=clients.length-summary.publicAlertsChecked;break;}
  summary.publicAlertsChecked++;
  try{
   const [rows]:any=await pool.query("SELECT i.request_key FROM public_lead_intakes i JOIN leads l ON l.id=i.lead_id AND l.company_id=i.company_id WHERE i.company_id=? AND i.notification_state='NOT_ATTEMPTED' AND i.created_at>=DATE_SUB(NOW(),INTERVAL 10 MINUTE) ORDER BY i.created_at,i.request_key LIMIT 1",[client.company_id]);
   if(!rows.length){summary.publicAlertsDeferred++;continue;}
   const result=await dispatchPublicInquiryAlert(pool,client.company_id,rows[0].request_key,lead=>send(client.company_id,lead),canStart);
   if(result==='ACCEPTED')summary.publicAlertsAccepted++;else if(result==='SKIPPED')summary.publicAlertsDeferred++;else summary.publicAlertsFailed++;
  }catch{summary.publicAlertsFailed++;}
 }
 return summary;
}
