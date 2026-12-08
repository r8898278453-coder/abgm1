import {scopedExecutionBlockFromPool} from './scopedExecutionStop';
import {isGlobalEmergencyStopActive} from './executionStop';
import {dispatchCallback} from './dispatchCorrelation';
import type {SalesSendPermit} from '../shared/approvedSalesMessages';
import {validateApprovedSalesPermit} from './salesSendAuthorization';
import {prepareSalesOutbound,salesSendEligibility,recordSalesBlock} from './salesWorkspace';
import {admitClientAction} from './clientPolicy';
import {canonicalJson} from '../shared/canonicalJson';
import {createHash,randomUUID} from 'node:crypto';
import type {Pool,PoolConnection,RowDataPacket} from 'mysql2/promise';
export class DispatchIntentError extends Error{constructor(public status:number,message:string){super(message);}}
export interface DispatchResult{success:boolean;status?:string;messageId?:string;error?:string}
/** Shared audit record: no message text, credentials, claim token or raw provider identity. */
export async function appendDispatchAudit(sql:Pick<PoolConnection,'query'>,company:string,key:string,actor:string,token:string,state:'CLAIMED'|'API_ACCEPTED'|'PAUSED'|'REJECTED'|'UNKNOWN'|'RECONCILED',providerId:string|null=null){
 const digest=(value:string)=>createHash('sha256').update(value).digest('hex');
 await sql.query('INSERT INTO autonomous_audit_logs(id,company_id,action_id,actor,event_type,details) VALUES (?,?,?,?,?,?)',[randomUUID(),company,key,actor,'MESSAGE_DISPATCH_'+state,JSON.stringify({requestKey:key,attemptFingerprint:digest(token),state,providerIdHash:providerId===null?null:digest(providerId)})]);
}
/** No timeout takeover: a crashed/in-flight request is uncertain until separately reconciled. */
export async function dispatchMessageIntent(pool:Pool,company:string,key:string,input:unknown,send:(correlation?:{opaqueCallbackData:string})=>Promise<DispatchResult>,actor='system',workflowPermit?:SalesSendPermit,claimGuard?:(connection:PoolConnection)=>Promise<void>):Promise<DispatchResult&{reused:boolean;requestKey:string}>{
 if(!actor||actor.length>64||!company||company.length>64||!/^[a-f0-9]{64}$/.test(key))throw new DispatchIntentError(400,'Invalid message request key');
 const sender=typeof (input as any)?.sender==='string'&&/^\d{1,64}$/.test((input as any).sender)?(input as any).sender:null;
 const hash=createHash('sha256').update(canonicalJson(input)).digest('hex'),token=randomUUID();
 const connection=await pool.getConnection();
 try{
  await connection.beginTransaction();
  // Optional guarded claims serialize against the same company lock as approval writers.
  // A failed guard rolls back before any intent, quota admission or transport is possible.
  if(claimGuard){
   const [clients]=await connection.query<RowDataPacket[]>('SELECT id FROM companies WHERE id=? FOR UPDATE',[company]);
   if(clients.length!==1||clients[0].id!==company)throw new DispatchIntentError(404,'Client not found');
   await claimGuard(connection);
  }
  await connection.query(`INSERT INTO message_dispatch_intents(company_id,request_key,input_hash,status,claim_token,actor_id,sender_id) VALUES (?,?,?,'IN_PROGRESS',?,?,?) ON DUPLICATE KEY UPDATE request_key=VALUES(request_key)`,[company,key,hash,token,actor,sender]);
  const [rows]:any=await connection.query('SELECT input_hash,status,claim_token,provider_id FROM message_dispatch_intents WHERE company_id=? AND request_key=? FOR UPDATE',[company,key]);
  const row=rows[0];if(row.input_hash!==hash)throw new DispatchIntentError(409,'Request key belongs to different message or sender');
  if(row.claim_token!==token){
   if((row.status==='PAUSED'||row.status==='REJECTED')&&row.provider_id===null&&typeof row.claim_token==='string'&&!!row.claim_token)await connection.query("UPDATE message_dispatch_intents SET status='IN_PROGRESS',claim_token=? WHERE company_id=? AND request_key=?",[token,company,key]);
   else{
    await connection.commit();
    if(row.status==='API_ACCEPTED'&&typeof row.provider_id==='string'&&row.provider_id.trim())return {success:true,status:'API_ACCEPTED',messageId:row.provider_id,reused:true,requestKey:key};
    return {success:false,status:row.status==='REJECTED'?'REJECTED':'UNKNOWN',error:'Existing dispatch is terminal or unconfirmed. Review before creating another request.',reused:true,requestKey:key};
   }
  }
  await appendDispatchAudit(connection,company,key,actor,token,'CLAIMED');
  await connection.commit();
 }catch(error){await connection.rollback();throw error;}finally{connection.release();}
 const channels=typeof (input as any)?.to==='string'?['whatsapp']:(input as any)?.kind==='tenant-sales-email'?['email']:(input as any)?.kind==='tenant-telegram-alert'?['telegram']:[];
 let result:DispatchResult|undefined;if(isGlobalEmergencyStopActive()||await scopedExecutionBlockFromPool(pool,company,channels))result={success:false,status:'PAUSED'};try{if(!result&&typeof (input as any)?.to==='string'){await prepareSalesOutbound(pool,company,key,input);const permitReason=workflowPermit?await validateApprovedSalesPermit(pool,company,key,input,workflowPermit):null;const reason=permitReason||await salesSendEligibility(pool,company,(input as any).to,Boolean((input as any).templateName),(input as any).mode==='automatic'&&!workflowPermit);if(reason){await recordSalesBlock(pool,company,key,reason,actor);result={success:false,status:'PAUSED'};}}}catch{result={success:false,status:'PAUSED'};}try{if(!result)await admitClientAction(pool,company,'MESSAGE',key,channels);}catch{result={success:false,status:'PAUSED'};}if(!result&&(isGlobalEmergencyStopActive()||await scopedExecutionBlockFromPool(pool,company,channels)))result={success:false,status:'PAUSED'};if(!result){try{const opaque=dispatchCallback(key,hash,token,(input as any)?.to);result=await send(opaque?{opaqueCallbackData:opaque}:undefined);}catch{result={success:false,status:'UNKNOWN'};}}
 const accepted=result.success===true&&typeof result.messageId==='string'&&!!result.messageId.trim()&&result.messageId.length<=255;
 const status=accepted?'API_ACCEPTED':result.status==='PAUSED'?'PAUSED':result.status==='REJECTED'?'REJECTED':'UNKNOWN';
 try{
  const settlement=await pool.getConnection();
  try{
   await settlement.beginTransaction();
   const [saved]:any=await settlement.query("UPDATE message_dispatch_intents SET status=?,provider_id=? WHERE company_id=? AND request_key=? AND claim_token=? AND status='IN_PROGRESS'",[status,accepted?result.messageId:null,company,key,token]);
   if(saved.affectedRows!==1)throw new Error('Settlement unconfirmed');
   await appendDispatchAudit(settlement,company,key,actor,token,status,accepted?result.messageId!:null);
   await settlement.commit();
  }catch(error){await settlement.rollback();throw error;}finally{settlement.release();}
 }catch{try{const[known]:any=await pool.query("SELECT input_hash,status,provider_id FROM message_dispatch_intents WHERE company_id=? AND request_key=? AND claim_token=?",[company,key,token]);if(known.length===1&&known[0].input_hash===hash&&known[0].status==='API_ACCEPTED'&&typeof known[0].provider_id==='string'&&known[0].provider_id.trim())return{success:true,status:'API_ACCEPTED',messageId:known[0].provider_id,reused:false,requestKey:key};}catch{}return {success:false,status:'UNKNOWN',error:'Dispatch settlement unconfirmed. Do not resend blindly.',reused:false,requestKey:key};}
 return {success:accepted,status,...(accepted?{messageId:result.messageId}:{}),...(!accepted?{error:status==='PAUSED'?'Execution paused by client or global policy':'Dispatch not confirmed. Review the stored request.'}:{}),reused:false,requestKey:key};
}

/** Existing internal lead and inbound-message alerts use the same durable claim and budget
 * as outbound messages. A stable event identity is independent of provider message ID.
 * The text is used only in the in-memory request fingerprint, never in audit metadata. */
export async function dispatchTenantTelegramAlert(pool:Pool,company:string,source:'manual-lead'|'whatsapp-inbound',sourceId:string,message:string,actor:string,send:()=>Promise<import('./tenantNotifications').TelegramAttempt>){
 if(!/^[A-Za-z0-9_-]{1,128}$/.test(sourceId)||!message.trim()||message.length>4096)throw new DispatchIntentError(400,'Invalid alert source or message');
 const key=createHash('sha256').update(canonicalJson(['tenant-telegram-alert:v1',company,source,sourceId])).digest('hex');
 const result=await dispatchMessageIntent(pool,company,key,{kind:'tenant-telegram-alert',source,sourceId,message},async()=>{
  const receipt=await send();
  return receipt.state==='API_ACCEPTED'?{success:true,messageId:receipt.providerId}:{success:false,status:receipt.state};
 },actor);
 return result.status==='API_ACCEPTED';
}
