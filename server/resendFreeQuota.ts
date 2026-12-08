import {scopedExecutionBlock} from './scopedExecutionStop';
import {isGlobalEmergencyStopActive} from './executionStop';
import {localProviderJson} from './localProviderJson';
import {parseResendFreeUsage,quotaBlock,RESEND_FREE_QUOTA,type QuotaUsage} from './resendFreeQuotaPolicy';

export const resendFreeQuotaConfirmed=()=>process.env.RESEND_FREE_QUOTA_CONFIRMED==='true';
export const RESEND_QUOTA_LOCK='abgm:resend:free:quota:v1';
export interface QuotaConnection{
 query(sql:string,values?:any[]):Promise<any>;
 beginTransaction():Promise<void>;commit():Promise<void>;rollback():Promise<void>;release():void;destroy():void;
}
export interface QuotaPool{getConnection():Promise<QuotaConnection>}
export type QuotaReservation={reserved:true}|{reserved:false;reason:string};
const denied=(reason:string):QuotaReservation=>({reserved:false,reason});
const hash=/^[a-f0-9]{64}$/;
const identity=/^[A-Za-z0-9_-]{1,64}$/;
function number(v:unknown){if(typeof v!=='number'&&(typeof v!=='string'||!/^\d+$/.test(v)))throw Error('RESEND_QUOTA_COUNTS_INVALID');const n=Number(v);if(!Number.isSafeInteger(n)||n<0)throw Error('RESEND_QUOTA_COUNTS_INVALID');return n;}
export async function readResendFreeUsage(key:string,transport:typeof fetch=fetch):Promise<QuotaUsage>{
 if(!/^re_[A-Za-z0-9_-]{8,253}$/.test(key))throw Error('RESEND_USAGE_UNCONFIRMED');
 const response=await transport('https://api.resend.com/usage',{method:'GET',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(5000),headers:{Authorization:'Bearer '+key,Accept:'application/json'}});
 if(!response.ok||response.redirected||!/^application\/json\b/i.test(response.headers.get('content-type')||'')){await response.body?.cancel().catch(()=>{});throw Error('RESEND_USAGE_UNCONFIRMED');}
 return parseResendFreeUsage(await localProviderJson(response,32768));
}
/** One durable reservation before a single provider POST. No refunds, no credential-based quota partition, no send here. */
export async function reserveResendFreeQuota(pool:QuotaPool,company:string,dispatchKey:string,key:string,transport:typeof fetch=fetch):Promise<QuotaReservation>{
 if(!resendFreeQuotaConfirmed())return denied('RESEND_FREE_QUOTA_NOT_CONFIRMED');
 if(!identity.test(company)||!hash.test(dispatchKey))return denied('RESEND_QUOTA_SCOPE_INVALID');
 if(isGlobalEmergencyStopActive())return denied('GLOBAL_EMERGENCY_STOP');
 let sql:QuotaConnection|undefined,locked=false,transaction=false,discard=false;
 try{
  sql=await pool.getConnection();
  const [[lock]]=await sql.query('SELECT GET_LOCK(?,0) acquired',[RESEND_QUOTA_LOCK]);
  if(Number(lock?.acquired)!==1)return denied('RESEND_QUOTA_BUSY');locked=true;
  // A lost acknowledgement may have committed a reservation. Never re-reserve or resend that key.
  const [[prior]]=await sql.query('SELECT 1 present FROM sales_resend_quota_reservations WHERE company_id=? AND dispatch_key=?',[company,dispatchKey]);
  if(prior)return denied('RESEND_QUOTA_REQUEST_ALREADY_RESERVED');
  const preflight=isGlobalEmergencyStopActive()?'GLOBAL_EMERGENCY_STOP':await scopedExecutionBlock(sql,company,['email']);if(preflight)return denied(preflight);
  let usage:QuotaUsage;try{usage=await readResendFreeUsage(key,transport);}catch{return denied('RESEND_USAGE_OR_FREE_PLAN_UNCONFIRMED');}
  if(!resendFreeQuotaConfirmed())return denied('RESEND_FREE_QUOTA_NOT_CONFIRMED');
  await sql.beginTransaction();transaction=true;
  const [[owner]]=await sql.query('SELECT id FROM companies WHERE id=? FOR UPDATE',[company]);if(owner?.id!==company)return denied('RESEND_QUOTA_SCOPE_INVALID');
  const [[operations]]=await sql.query('SELECT status FROM client_operations WHERE company_id=?',[company]);if(operations?.status!=='ACTIVE')return denied('CLIENT_ARCHIVED');
  const stop=isGlobalEmergencyStopActive()?'GLOBAL_EMERGENCY_STOP':await scopedExecutionBlock(sql,company,['email']);if(stop)return denied(stop);
  const [[clock]]=await sql.query('SELECT CAST(UNIX_TIMESTAMP(CURRENT_TIMESTAMP(3))*1000 AS UNSIGNED) nowMs,IS_USED_LOCK(?)=CONNECTION_ID() ownsLock',[RESEND_QUOTA_LOCK]);
  if(Number(clock?.ownsLock)!==1)throw Error('RESEND_QUOTA_LOCK_LOST');
  const now=number(clock?.nowMs);if(now<=RESEND_FREE_QUOTA.monthMs)throw Error('RESEND_QUOTA_CLOCK_INVALID');
  const day=now-RESEND_FREE_QUOTA.dayMs,month=now-RESEND_FREE_QUOTA.monthMs;
  // No upper time bound: clock regression must not erase future-dated local reservations from capacity.
  const [[r]]=await sql.query(`SELECT COUNT(CASE WHEN reserved_at_ms>=? THEN 1 END) globalDay,COUNT(*) globalMonth,
    COUNT(CASE WHEN company_id=? AND reserved_at_ms>=? THEN 1 END) tenantDay,COUNT(CASE WHEN company_id=? THEN 1 END) tenantMonth
    FROM sales_resend_quota_reservations WHERE reserved_at_ms>=?`,[day,company,day,company,month]);
  const reason=quotaBlock(usage,{globalDay:number(r?.globalDay),globalMonth:number(r?.globalMonth),tenantDay:number(r?.tenantDay),tenantMonth:number(r?.tenantMonth)});
  if(reason)return denied(reason);
  if(isGlobalEmergencyStopActive())return denied('GLOBAL_EMERGENCY_STOP');
  const [write]=await sql.query('INSERT INTO sales_resend_quota_reservations(company_id,dispatch_key,reserved_at_ms) VALUES (?,?,?)',[company,dispatchKey,now]);
  if(write?.affectedRows!==1)throw Error('RESEND_QUOTA_WRITE_UNCONFIRMED');
  await sql.commit();transaction=false;return {reserved:true};
 }catch{return denied('RESEND_QUOTA_STORAGE_UNCONFIRMED');}
 finally{if(sql){
  if(transaction)try{await sql.rollback();}catch{discard=true;}
  if(locked&&!discard)try{const [[released]]=await sql.query('SELECT RELEASE_LOCK(?) released',[RESEND_QUOTA_LOCK]);if(Number(released?.released)!==1)discard=true;}catch{discard=true;}
  // If GET_LOCK returned an uncertain response, an idle pooled connection could still hold the lock.
  if(discard||!locked)sql.destroy();else sql.release();
 }}
}
