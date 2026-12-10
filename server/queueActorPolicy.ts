import type {Pool} from 'mysql2/promise';
import {agencyClientAccess} from './agencyPolicy';
import type {DbJobQueue} from './db';
const legacyTypes=new Set(['publishing','seo_scan','competitor_scan','ai_summary','lead_nurture']);
export function requiresQueueActorCheck(type:string){return legacyTypes.has(type);}
/** Manual admission records the actor in the same transaction as the job.
 * Scheduled system jobs use a null actor; missing or ambiguous audit evidence fails closed.
 * Specialized job types retain their own snapshot/authorization policy.
 */
export async function queuedActorAllowed(sql:Pick<Pool,'query'>,job:Pick<DbJobQueue,'id'|'company_id'|'job_type'>):Promise<boolean>{
 if(!requiresQueueActorCheck(job.job_type))throw new Error('QUEUE_ACTOR_POLICY_UNSUPPORTED');
 const [events]:any=await sql.query("SELECT actor_id FROM job_action_events WHERE job_id=? AND company_id=? AND event_type='JOB_QUEUED' LIMIT 2",[job.id,job.company_id]);
 if(events.length!==1)return false;
 const actor=events[0].actor_id;
 if(actor===null)return true;
 if(typeof actor!=='string'||!actor)return false;
 const [users]:any=await sql.query('SELECT id,is_platform_admin FROM users WHERE id=?',[actor]);
 if(users.length!==1||users[0].id!==actor)return false;
 return (await agencyClientAccess(sql,{id:actor,is_platform_admin:Number(users[0].is_platform_admin)===1},job.company_id,'execute')).authorized;
}
