import {fixedProviderRequest} from './core/safeProviderRequest';
import {withSqlConnection} from './core/transactions';
import {createHash,randomUUID} from 'node:crypto';
import type {Pool} from 'mysql2/promise';
import {reserveClientActionLocked} from './clientPolicy';
import {canonicalJson} from '../shared/canonicalJson';
import {runtimeExecutionAllowed} from './scopedExecutionStop';
import {clientActiveForExecution} from './clientActivity';
import {z} from 'zod';
import {isGlobalEmergencyStopActive} from './executionStop';
export function tenantMetaAdsCredentials(company:string,integration:any){
 if(!integration||integration.provider!=='meta_ads'||integration.company_id!==company||!['connected','verified'].includes(integration.status))return null;
 const value=integration.credentials||{},config=integration.config||{};
 const token=value.accessToken||value.access_token,account=value.adAccountId||value.ad_account_id||config.adAccountId||config.ad_account_id;
 const match=typeof account==='string'?/^(?:act_)?(\d{1,32})$/.exec(account):null;
 return typeof token==='string'&&token.trim()&&match?{token,account:match[1]}:null;
}
const command=z.object({externalCampaignId:z.string().regex(/^\d{1,32}$/),status:z.enum(['ACTIVE','PAUSED']),adjustmentType:z.literal('status_change'),adCampaignId:z.string().max(64).optional()}).strict();
/** Exact action, command and tenant/account binding. No token or provider response is retained. */
export function metaCampaignClaim(company:string,actionId:string,input:unknown,integration:any){
 const parsed=command.safeParse(input),credentials=tenantMetaAdsCredentials(company,integration);
 if(!parsed.success||!credentials)return null;
 return {kind:'AUTONOMOUS_META_CAMPAIGN_STATUS',fingerprint:createHash('sha256').update(canonicalJson([company,actionId,parsed.data,credentials.account])).digest('hex')};
}
/** One write admission: company lock, current action, budget, marker and audit commit together. */
export async function claimMetaCampaignWrite(pool:Pool,company:string,actionId:string,input:unknown,integration:any,actor:string){
 const claim=metaCampaignClaim(company,actionId,input,integration);if(!claim||!actor||actor.length>64)return false;
 return withSqlConnection(pool,async sql=>{
 try{
  await sql.beginTransaction();
  const [[owner]]:any=await sql.query('SELECT id,autopilot_enabled FROM companies WHERE id=? FOR UPDATE',[company]);
  if(owner?.id!==company||Number(owner.autopilot_enabled)!==1||isGlobalEmergencyStopActive())throw Error('CAMPAIGN_EXECUTION_PAUSED');
  const [[row]]:any=await sql.query('SELECT action_type,payload,approval_status,execution_state,provider_response FROM autonomous_actions WHERE id=? AND company_id=? FOR UPDATE',[actionId,company]);
  if(row?.action_type!=='adjust_campaign'||row.execution_state!=='executing'||!['approved','auto_approved'].includes(row.approval_status)||row.provider_response!=null)throw Error('CAMPAIGN_ACTION_CHANGED');
  const payload=typeof row.payload==='string'?JSON.parse(row.payload):row.payload;
  if(metaCampaignClaim(company,actionId,payload,integration)?.fingerprint!==claim.fingerprint)throw Error('CAMPAIGN_ACTION_CHANGED');
  await reserveClientActionLocked(sql,company,'PUBLISH','campaign-status:'+actionId,['facebook']);
  const [changed]:any=await sql.query("UPDATE autonomous_actions SET provider_response=? WHERE id=? AND company_id=? AND execution_state='executing' AND provider_response IS NULL",[JSON.stringify(claim),actionId,company]);
  if(changed.affectedRows!==1)throw Error('CAMPAIGN_ACTION_CHANGED');
  await sql.query('INSERT INTO autonomous_audit_logs(id,company_id,action_id,actor,event_type,details) VALUES (?,?,?,?,?,?)',[randomUUID(),company,actionId,actor,'CAMPAIGN_STATUS_WRITE_CLAIMED',JSON.stringify(claim)]);
  await sql.commit();return true;
 }catch{await sql.rollback().catch(()=>{});return false;}});
}
/** Recovery is read-only, never a second status write. Current exact account and status must match. */
export async function verifyMetaCampaignClaim(company:string,actionId:string,input:unknown,integration:any,claim:unknown,transport:typeof fetch=fetch){
 const expected=metaCampaignClaim(company,actionId,input,integration),parsed=command.safeParse(input),credentials=tenantMetaAdsCredentials(company,integration);
 if(!expected||!parsed.success||!credentials||!claim||typeof claim!=='object'||!('kind' in claim)||claim.kind!==expected.kind||!('fingerprint' in claim)||claim.fingerprint!==expected.fingerprint)return null;
 try{
  const target=parsed.data.externalCampaignId;
  const response=await fixedProviderRequest('metaGraph','https://graph.facebook.com/v21.0/'+target+'?fields=id,account_id,configured_status',{headers:{Authorization:'Bearer '+credentials.token},redirect:'error',signal:AbortSignal.timeout(5000)},transport);
  if(!response.ok||response.redirected)return null;const value=await response.json();
  if(value.id!==target||String(value.account_id)!==credentials.account||value.configured_status!==parsed.data.status)return null;
  return {provider:'meta_marketing_api',status:'VERIFIED',code:'CAMPAIGN_STATUS_VERIFIED',verified:true,targetId:target,configuredStatus:parsed.data.status,claimFingerprint:expected.fingerprint};
 }catch{return null;}
}
export async function changeMetaCampaignStatus(company:string,input:unknown,integration:any,transport:typeof fetch=fetch,canExecute?:()=>Promise<boolean>,beforeWrite?:()=>Promise<boolean>){
 const parsed=command.safeParse(input);
 if(!parsed.success)return {status:'BLOCKED',code:'UNSUPPORTED_CAMPAIGN_COMMAND',verified:false};
 const credentials=tenantMetaAdsCredentials(company,integration);
 if(!credentials)return {status:'BLOCKED',code:'PROVIDER_NOT_CONFIGURED',verified:false};
 const target=parsed.data.externalCampaignId,url=`https://graph.facebook.com/v21.0/${target}`;
 const read=async()=>{const response=await fixedProviderRequest('metaGraph',`${url}?fields=id,account_id,configured_status`,{headers:{Authorization:`Bearer ${credentials.token}`},signal:AbortSignal.timeout(5000)},transport);if(!response.ok)throw new Error('Campaign inspection unavailable');const value=await response.json();if(value.id!==target||String(value.account_id)!==credentials.account)throw new Error('Campaign account mismatch');return value;};
 const allowed=async()=>{try{return await(canExecute?canExecute():clientActiveForExecution(company))&&await runtimeExecutionAllowed(company,['facebook']);}catch{return false;}};if(!await allowed())return{status:'PAUSED',code:'CLIENT_EXECUTION_PAUSED',verified:false};
 try{await read();}catch{return {status:'BLOCKED',code:'CAMPAIGN_SCOPE_UNCONFIRMED',verified:false};}
 if(!await allowed())return{status:'PAUSED',code:'CLIENT_EXECUTION_PAUSED',verified:false};
 if(isGlobalEmergencyStopActive())return {status:'PAUSED',code:'GLOBAL_STOP',verified:false};
 if(beforeWrite){try{if(!await beforeWrite())return {status:'PAUSED',code:'CAMPAIGN_WRITE_ADMISSION_UNCONFIRMED',verified:false};}catch{return {status:'PAUSED',code:'CAMPAIGN_WRITE_ADMISSION_UNCONFIRMED',verified:false};}}
 if(!await allowed()||isGlobalEmergencyStopActive())return {status:'PAUSED',code:'CLIENT_EXECUTION_PAUSED',verified:false};
 let response:Response;
 try{response=await fixedProviderRequest('metaGraph',url,{method:'POST',headers:{Authorization:`Bearer ${credentials.token}`,'Content-Type':'application/json'},body:JSON.stringify({status:parsed.data.status}),signal:AbortSignal.timeout(5000)},transport);}catch{return {status:'UNKNOWN',code:'CAMPAIGN_WRITE_UNCONFIRMED',verified:false};}
 if(!response.ok)return {status:response.status>=500?'UNKNOWN':'REJECTED',code:'CAMPAIGN_WRITE_NOT_ACCEPTED',verified:false};
 try{if((await response.json()).success!==true)return {status:'UNKNOWN',code:'CAMPAIGN_ACK_UNCONFIRMED',verified:false};}catch{return {status:'UNKNOWN',code:'CAMPAIGN_ACK_UNCONFIRMED',verified:false};}
 try{const value=await read();if(value.configured_status===parsed.data.status)return {status:'VERIFIED',code:'CAMPAIGN_STATUS_VERIFIED',verified:true,targetId:target,configuredStatus:parsed.data.status};}catch{/* Accepted write is separate from read-back verification. */}
 return {status:'API_ACCEPTED',code:'CAMPAIGN_STATUS_ACCEPTED',verified:false,targetId:target};
}
