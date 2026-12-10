import type {Pool} from 'mysql2/promise';
import type {ReadOnlySql} from './readOnlySqlDeadline';
import {agencyClientAccess} from './agencyPolicy';
import type {DbJobQueue} from './db';
import type {AgencyOperation} from '../shared/agency';
const legacyTypes=new Set(['publishing','seo_scan','competitor_scan','ai_summary','lead_nurture']);
export function requiresQueueActorCheck(type:string){return legacyTypes.has(type);}
/** Manual admission records the actor in the same transaction as the job.
 * Scheduled system jobs use a null actor; missing or ambiguous audit evidence fails closed.
 * Specialized job types retain their own snapshot/authorization policy.
 */
export async function queuedActorAllowed(sql:Pick<Pool,'query'>|ReadOnlySql,job:Pick<DbJobQueue,'id'|'company_id'|'job_type'>):Promise<boolean>{
 const knowledge=job.job_type==='knowledge_extract'||job.job_type==='website_import';
 if(!requiresQueueActorCheck(job.job_type)&&!knowledge)throw new Error('QUEUE_ACTOR_POLICY_UNSUPPORTED');
 const operation:AgencyOperation=knowledge?'write':'execute';
 const [events]:any=await sql.query("SELECT actor_id FROM job_action_events WHERE job_id=? AND company_id=? AND event_type='JOB_QUEUED' LIMIT 2",[job.id,job.company_id]);
 if(events.length!==1)return false;
 const actor=events[0].actor_id;
 if(actor===null&&!knowledge)return true;
 // Only extraction has a trusted internal recovery/website-child admission path.
 if(actor==='system'&&job.job_type==='knowledge_extract'){
  const [clients]:any=await sql.query("SELECT o.status FROM client_operations o JOIN agency_clients ac ON ac.company_id=o.company_id JOIN companies c ON c.id=ac.company_id JOIN agencies a ON a.id=ac.agency_id AND a.owner_user_id=c.user_id WHERE o.company_id=?",[job.company_id]);
  return clients.length===1&&clients[0].status==='ACTIVE';
 }
 if(typeof actor!=='string'||!actor)return false;
 const [users]:any=await sql.query('SELECT id,is_platform_admin FROM users WHERE id=?',[actor]);
 if(users.length!==1||users[0].id!==actor)return false;
 return (await agencyClientAccess(sql,{id:actor,is_platform_admin:Number(users[0].is_platform_admin)===1},job.company_id,operation)).authorized;
}
