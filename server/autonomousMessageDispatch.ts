import {canonicalJson} from '../shared/canonicalJson';
import type {DbAutonomousAction} from './db';
import {createHash} from 'node:crypto';
import type {Pool} from 'mysql2/promise';
import {dispatchMessageIntent,type DispatchResult} from './messageDispatchIntents';
export function autonomousMessageKey(actionId:string){return createHash('sha256').update(`autonomous-whatsapp:${actionId}`).digest('hex');}
function autonomousMessageInput(sender:string,recipient:unknown,message:unknown) {
 if(typeof recipient!=='string'||typeof message!=='string'||!message.trim()||message.length>4096)throw new Error('Invalid WhatsApp action payload');
 let phone=recipient.replace(/[^0-9]/g,'');
 if(phone.length===10)phone='91'+phone;
 if(phone.startsWith('0')&&phone.length===11)phone='91'+phone.slice(1);
 if(!/^\d{6,20}$/.test(phone)||!/^\d{1,64}$/.test(sender))throw new Error('Invalid WhatsApp sender or recipient');
 return {sender,to:phone,message,mode:'automatic'} as const;
}

export async function dispatchAutonomousMessage(pool:Pool,company:string,actionId:string,sender:string,recipient:unknown,message:unknown,send:(phone:string,message:string,correlation?:{opaqueCallbackData:string})=>Promise<DispatchResult>,actor:string){
 const input=autonomousMessageInput(sender,recipient,message);
 return dispatchMessageIntent(pool,company,autonomousMessageKey(actionId),input,correlation=>send(input.to,input.message,correlation),actor);
}

/** Reads existing acceptance evidence without claiming a new request or invoking a provider. */
export async function readAutonomousMessageAcceptance(pool:Pool,action:DbAutonomousAction){
 if(action.action_type!=='send_whatsapp'||action.execution_state!=='executing'||
    !['approved','auto_approved'].includes(action.approval_status))return null;
 const requestKey=autonomousMessageKey(action.id);
 const [rows]:any=await pool.query(
  "SELECT sender_id,input_hash,provider_id,UNIX_TIMESTAMP(updated_at)*1000 AS accepted_at_ms FROM message_dispatch_intents WHERE company_id=? AND request_key=? AND BINARY status='API_ACCEPTED'",
  [action.company_id,requestKey],
 );
 if(rows.length!==1)return null;
 const row=rows[0];
 if(typeof row.sender_id!=='string'||typeof row.provider_id!=='string'||!row.provider_id.trim()||row.provider_id.length>255)return null;
 let input;
 try{input=autonomousMessageInput(row.sender_id,action.payload?.recipientPhone,action.payload?.message);}catch{return null;}
 if(createHash('sha256').update(canonicalJson(input)).digest('hex')!==row.input_hash)return null;
 const acceptedAtMs=Number(row.accepted_at_ms);
 if(!Number.isSafeInteger(acceptedAtMs)||acceptedAtMs<=0||acceptedAtMs>8640000000000000)return null;
 return {
  acceptedAt:new Date(acceptedAtMs).toISOString(),
  provider:'meta_whatsapp_cloud_api',
  messageId:row.provider_id,
  requestKey,
  dispatchStatus:'API_ACCEPTED',
  verified:false,
  delivery:'UNOBSERVED',
 } as const;
}
