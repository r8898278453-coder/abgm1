import {executionStopState,executionStopCommand,EXECUTION_CHANNELS,type ExecutionStopState} from '../shared/scopedExecutionStop';
import type {ReadOnlySql} from './readOnlySqlDeadline';
import type {Pool,PoolConnection} from 'mysql2/promise';
import {AgencyError} from './agencyPolicy';
import {withReadOnlySqlDeadline} from './readOnlySqlDeadline';
import {isGlobalEmergencyStopActive} from './executionStop';
export type ExecutionScope='agency'|'client';
export type ScopedStopReason='AGENCY_EXECUTION_PAUSED'|'CLIENT_EXECUTION_PAUSED'|'CHANNEL_EXECUTION_PAUSED'|'EXECUTION_CONTROLS_UNAVAILABLE';
const key=(scope:ExecutionScope,id:string)=>{if(!/^[A-Za-z0-9_-]{1,64}$/.test(id))throw new AgencyError(400,'EXECUTION_SCOPE_INVALID');return 'execution-stop:v1:'+scope+':'+id;};
const decode=(value:unknown):ExecutionStopState=>{
 if(value===null||value===undefined)return {version:'0',paused:false,channels:[]};
 try{return executionStopState.parse(typeof value==='string'?JSON.parse(value):value);}catch{throw new AgencyError(503,'EXECUTION_CONTROLS_UNAVAILABLE');}
};
export async function readExecutionStop(sql:ReadOnlySql,scope:ExecutionScope,id:string,lock=false){
 const [rows]=await sql.query('SELECT setting_value,is_public,setting_type FROM system_settings WHERE setting_key=?'+(lock?' FOR UPDATE':''),[key(scope,id)]);
 if(rows.length>1||rows.length===1&&(Number(rows[0].is_public)!==0||rows[0].setting_type!=='json'))throw new AgencyError(503,'EXECUTION_CONTROLS_UNAVAILABLE');
 return decode(rows[0]?.setting_value);
}
/** Caller owns the agency or company row lock and has checked current management rights. */
export async function saveExecutionStop(sql:PoolConnection,scope:ExecutionScope,id:string,input:unknown){
 const p=executionStopCommand.safeParse(input);if(!p.success)throw new AgencyError(400,'EXECUTION_STOP_INPUT_INVALID');
 const before=await readExecutionStop(sql,scope,id,true);
 if(before.version!==p.data.expectedVersion||BigInt(before.version)===18446744073709551615n)throw new AgencyError(409,'EXECUTION_STOP_CHANGED');
 const after:ExecutionStopState={version:String(BigInt(before.version)+1n),paused:p.data.paused,channels:[...p.data.channels].sort()};
 await sql.query("INSERT INTO system_settings(setting_key,setting_value,setting_type,is_public,description) VALUES (?,?,'json',0,'Private scoped execution stop') ON DUPLICATE KEY UPDATE setting_value=VALUES(setting_value)",[key(scope,id),JSON.stringify(after)]);
 return {before,after};
}
/** Read canonical owner mapping, then both controls from one SQL snapshot. Legacy unassigned
 * fixture workspaces have no agency control; configured production requires canonical mapping. */
export async function scopedExecutionBlock(sql:ReadOnlySql,company:string,channels:readonly string[]=[]):Promise<ScopedStopReason|null>{
 try{
  const [rows]=await sql.query("SELECT c.id,ac.agency_id mapped_agency,a.id owner_agency,client.setting_value client_stop,client.setting_type client_type,client.is_public client_public,agency.setting_value agency_stop,agency.setting_type agency_type,agency.is_public agency_public FROM companies c LEFT JOIN agency_clients ac ON ac.company_id=c.id LEFT JOIN agencies a ON a.owner_user_id=c.user_id LEFT JOIN system_settings client ON client.setting_key=CONCAT('execution-stop:v1:client:',c.id) LEFT JOIN system_settings agency ON agency.setting_key=CONCAT('execution-stop:v1:agency:',a.id) WHERE c.id=?",[company]);
  if(rows.length!==1||rows[0].id!==company)return 'EXECUTION_CONTROLS_UNAVAILABLE';
  const r=rows[0];if(r.mapped_agency!==null&&r.mapped_agency!==r.owner_agency||process.env.NODE_ENV==='production'&&(!r.mapped_agency||!r.owner_agency))return 'EXECUTION_CONTROLS_UNAVAILABLE';
  for(const prefix of ['client','agency'])if(r[prefix+'_stop']!=null&&(r[prefix+'_type']!=='json'||Number(r[prefix+'_public'])!==0))return 'EXECUTION_CONTROLS_UNAVAILABLE';
  const agency=decode(r.agency_stop),client=decode(r.client_stop);
  if(agency.paused)return 'AGENCY_EXECUTION_PAUSED';
  if(client.paused)return 'CLIENT_EXECUTION_PAUSED';
  const normalized=channels.map(c=>c.trim().toLowerCase());
  if(normalized.some(c=>!EXECUTION_CHANNELS.includes(c as any)))return 'EXECUTION_CONTROLS_UNAVAILABLE';
  if(normalized.some(c=>agency.channels.includes(c as any)||client.channels.includes(c as any)))return 'CHANNEL_EXECUTION_PAUSED';
  return null;
 }catch{return 'EXECUTION_CONTROLS_UNAVAILABLE';}
}
export async function scopedExecutionBlockFromPool(pool:Pool,company:string,channels:readonly string[]=[]){
 try{return await withReadOnlySqlDeadline(pool,sql=>scopedExecutionBlock(sql,company,channels));}catch{return 'EXECUTION_CONTROLS_UNAVAILABLE' as const;}
}
/** Runtime adapter boundary; no database fallback when database is configured or production. */
export async function runtimeExecutionAllowed(company:string,channels:readonly string[]){
 if(isGlobalEmergencyStopActive())return false;
 try{const db=await import('./db');const pool=await db.getDbPool();if(!pool)return process.env.NODE_ENV!=='production'&&!db.getDbStatus().configured;
  return !await scopedExecutionBlockFromPool(pool,company,channels)&&!isGlobalEmergencyStopActive();
 }catch{return false;}
}
