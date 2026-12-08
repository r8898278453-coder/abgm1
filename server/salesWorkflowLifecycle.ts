import {cancelPendingInquiryEvents} from './salesInquiryRules';
import type {PoolConnection} from 'mysql2/promise';
import {appendQueueEvent} from './queueEvents';
import {agencyAudit} from './agencyRoutes';
/** Caller retains the company lock. Exits, review cancellations and queue fencing commit with the source event. */
export async function exitSalesWorkflows(c:PoolConnection,company:string,reason:string,actor:string,filter:{leadId?:string;workflowId?:string;contactHash?:string;enrollmentId?:string;inquiryOnly?:boolean;appointmentReminderOnly?:boolean}={}){
 if(!filter.appointmentReminderOnly)await cancelPendingInquiryEvents(c,company,reason,actor,filter);
 const keys=[['lead_id',filter.leadId],['workflow_id',filter.workflowId],['contact_hash',filter.contactHash],['id',filter.enrollmentId]].filter(([,value])=>value!==undefined);
 const [rows]:any=await c.query(`SELECT id,current_job_id,BINARY JSON_UNQUOTE(JSON_EXTRACT(snapshot_json,'$.definition.trigger'))='APPOINTMENT_REMINDER' appointmentReminder,JSON_EXTRACT(snapshot_json,'$.prospectEmail') IS NOT NULL prospectEmail FROM sales_workflow_enrollments WHERE company_id=? AND state IN ('ACTIVE','WAITING_REVIEW','WAITING_SEND') ${keys.map(([col])=>'AND '+col+'=?').join(' ')} ${filter.inquiryOnly?"AND BINARY JSON_UNQUOTE(JSON_EXTRACT(snapshot_json,'$.definition.trigger'))='INQUIRY'":''} ${filter.appointmentReminderOnly?"AND BINARY JSON_UNQUOTE(JSON_EXTRACT(snapshot_json,'$.definition.trigger'))='APPOINTMENT_REMINDER'":''} ORDER BY id FOR UPDATE`,[company,...keys.map(([,value])=>value)]);
 for(const row of rows){await c.query("UPDATE sales_message_approvals SET state=CASE WHEN state='DISPATCHING' THEN 'UNKNOWN' ELSE 'CANCELLED' END,reason_code=?,revision=revision+1 WHERE company_id=? AND enrollment_id=? AND state IN ('PREPARED','DISPATCHING')",[reason,company,row.id]);await c.query("UPDATE sales_workflow_enrollments SET state='EXITED',revision=revision+1,exit_reason=?,updated_at=NOW() WHERE id=? AND company_id=?",[reason,row.id,company]);await c.query("UPDATE sales_workflow_tasks SET state='CANCELLED',revision=revision+1,updated_at=NOW() WHERE company_id=? AND enrollment_id=? AND state IN ('PENDING','MESSAGE_APPROVED')",[company,row.id]);if(row.current_job_id){const [changed]:any=await c.query("UPDATE job_queue SET status='CANCELLED',locked_at=NULL,locked_by=NULL,updated_at=NOW() WHERE id=? AND company_id=? AND job_type IN ('sales_workflow_review','sales_workflow_send') AND status IN ('QUEUED','RUNNING','RETRY_WAIT')",[row.current_job_id,company]);if(changed.affectedRows)await appendQueueEvent(c,row.current_job_id,'JOB_CANCELLED',{userId:actor});}if(Number(row.prospectEmail)===1)await cancelUnstartedProspectJobs(c,company,row.id,reason,actor);await agencyAudit(c,company,actor,'SALES_WORKFLOW_EXITED',{enrollmentId:row.id,reason});if(Number(row.appointmentReminder)===1)await agencyAudit(c,company,actor,'SALES_APPOINTMENT_REMINDER_EXITED',{enrollmentId:row.id,reason});}
 return rows.length;
}

import {prospectJobCancellable,PROSPECT_EMAIL_SEND_JOB} from './prospectEmailSingleSend';
import {PROSPECT_EMAIL_PREPARATION_JOB} from './prospectEmailQueuePolicy';
/** Company lock is already held. Never overwrite a terminal job or an in-flight send boundary. */
export async function cancelUnstartedProspectJobs(c:PoolConnection,company:string,enrollmentId:string,reason:string,actor:string){
 if(!/^swe_[a-f0-9]{32}$/.test(enrollmentId))throw Error('PROSPECT_EMAIL_ENROLLMENT_INVALID');
 const [rows]:any=await c.query(`SELECT id,company_id,job_type,payload,idempotency_key,status,result FROM job_queue WHERE company_id=? AND job_type IN (?,?) AND status IN ('QUEUED','RUNNING','RETRY_WAIT') AND result IS NULL AND BINARY JSON_UNQUOTE(JSON_EXTRACT(payload,'$.enrollmentId'))=? ORDER BY id LIMIT 100 FOR UPDATE`,[company,PROSPECT_EMAIL_PREPARATION_JOB,PROSPECT_EMAIL_SEND_JOB,enrollmentId]);
 let cancelled=0;
 for(const row of rows){if(!prospectJobCancellable(row,company,enrollmentId))continue;
  const [changed]:any=await c.query("UPDATE job_queue SET status='CANCELLED',error_message=?,locked_at=NULL,locked_by=NULL,updated_at=NOW() WHERE id=? AND company_id=? AND job_type=? AND status IN ('QUEUED','RUNNING','RETRY_WAIT') AND result IS NULL",[reason,row.id,company,row.job_type]);
  if(changed.affectedRows===1){await appendQueueEvent(c,row.id,'JOB_CANCELLED',{userId:actor});cancelled++;}
 }
 return cancelled;
}
/** The caller retains the company lock. Never cancel unrelated WhatsApp enrollments. */
async function exitSelectedProspectReviews(c:PoolConnection,company:string,field:'lead_id'|'contact_hash',value:string,reason:string,actor:string){
 const [rows]:any=await c.query(`SELECT id FROM sales_workflow_enrollments WHERE company_id=? AND ${field}=? AND state IN ('ACTIVE','WAITING_REVIEW','WAITING_SEND') AND JSON_EXTRACT(snapshot_json,'$.prospectEmail') IS NOT NULL ORDER BY id FOR UPDATE`,[company,value]);
 let exited=0;
 for(const row of rows){exited+=await exitSalesWorkflows(c,company,reason,actor,{enrollmentId:row.id});}
 return exited;
}
/** Explicit permission change; cancel only prospect email reviews, even when ALLOWED remains allowed. */
export async function exitProspectEmailPermissionReviews(c:PoolConnection,company:string,contactHash:string,actor:string){
 if(!/^[a-f0-9]{64}$/.test(contactHash))throw Error('PROSPECT_EMAIL_CONTACT_INVALID');
 return exitSelectedProspectReviews(c,company,'contact_hash',contactHash,'PERMISSION_CHANGED',actor);
}
/** A routed human handoff can belong to a canonical lead or one of its active aliases. */
export async function exitProspectEmailHandoffReviews(c:PoolConnection,company:string,leadId:string,actor:string){
 if(!/^[A-Za-z0-9_-]{1,64}$/.test(leadId))throw Error('PROSPECT_EMAIL_LEAD_INVALID');
 const [links]:any=await c.query("SELECT target_lead_id FROM crm_identity_links WHERE company_id=? AND alias_lead_id=? AND state='ACTIVE' LIMIT 2",[company,leadId]);
 if(links.length>1||links.length===1&&!/^[A-Za-z0-9_-]{1,64}$/.test(links[0].target_lead_id))throw Error('PROSPECT_EMAIL_IDENTITY_UNCONFIRMED');
 const keys=[...new Set([leadId,...links.map((l:any)=>l.target_lead_id as string)])];let exited=0;
 for(const id of keys)exited+=await exitSelectedProspectReviews(c,company,'lead_id',id,'HUMAN_HANDOFF_REQUIRED',actor);
 return exited;
}
/** Called only after verified email evidence, while the caller retains the company lock. */
export async function exitProspectEmailReviews(c:PoolConnection,company:string,contactHash:string,reason:'CONTACT_REPLIED'|'CONTACT_OPTED_OUT'|'SALES_EMAIL_SUPPRESSED'){
 return exitSelectedProspectReviews(c,company,'contact_hash',contactHash,reason,'webhook');
}
/** A new evidence revision invalidates the earlier review fingerprint, even if still allowed. */
export async function exitProspectEmailEvidenceReviews(c:PoolConnection,company:string,kind:'COMPANY_REVIEW'|'MARKETING_CONSENT'|'MAILBOX_PROOF',previous:{leadId?:unknown;contactHash?:unknown},revoked:boolean,actor:string){
 if(kind==='COMPANY_REVIEW'){
  if(typeof previous.leadId!=='string'||! /^[A-Za-z0-9_-]{1,64}$/.test(previous.leadId))throw Error('PROSPECT_EVIDENCE_INTEGRITY');
  return exitSelectedProspectReviews(c,company,'lead_id',previous.leadId,revoked?'PROSPECT_COMPANY_REVIEW_REVOKED':'PROSPECT_SEQUENCE_REVIEW_CHANGED',actor);
 }
 if(typeof previous.contactHash!=='string'||! /^[a-f0-9]{64}$/.test(previous.contactHash))throw Error('PROSPECT_EVIDENCE_INTEGRITY');
 return exitSelectedProspectReviews(c,company,'contact_hash',previous.contactHash,revoked?(kind==='MARKETING_CONSENT'?'PROSPECT_MARKETING_CONSENT_REQUIRED':'PROSPECT_MAILBOX_PROOF_REQUIRED'):'PROSPECT_SEQUENCE_REVIEW_CHANGED',actor);
}
