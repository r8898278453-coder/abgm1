import type {Pool} from 'mysql2/promise';
import {withReadOnlySqlDeadline} from './readOnlySqlDeadline';
import {agencyClientAccess} from './agencyPolicy';
import {ProspectEvidenceError,validId} from './salesProspectEvidencePolicy';
import {captureProspectSequenceReviewSql} from './salesProspectEvidenceStore';
import {DiscoveryError} from './jsonFeedDiscoveryPolicy';
import {readSalesEmailReplyDay} from './salesEmailReplies';
import {readAppointmentReporting} from './appointmentOutcomes';
import {conversionDay,projectObservations,reviewCandidates,summarizeReviews,reasonCounts,reportCount,REPORT_LIMITS} from './prospectConversionReportPolicy';

/** Companion projection: never changes frozen report contracts or initiates provider traffic. */
export async function readProspectConversionReport(pool:Pool,company:string,userId:string,date:string){
 if(!validId(company)||!validId(userId))throw new ProspectEvidenceError(400,'PROSPECT_SCOPE_INVALID');
 let day:ReturnType<typeof conversionDay>;try{day=conversionDay(date);}catch{throw new ProspectEvidenceError(400,'CONVERSION_DATE_INVALID');}
 return withReadOnlySqlDeadline(pool,async sql=>{
  const [[actor]]=await sql.query('SELECT id,is_platform_admin FROM users WHERE id=?',[userId]);
  if(actor?.id!==userId)throw new ProspectEvidenceError(403,'PROSPECT_ACTOR_REVOKED');
  const access=await agencyClientAccess(sql,{id:actor.id,is_platform_admin:Number(actor.is_platform_admin)===1},company,'read');
  if(!access.authorized)throw new ProspectEvidenceError(access.status,'PROSPECT_ACCESS_DENIED');
  const [[clock]]=await sql.query('SELECT UNIX_TIMESTAMP(NOW(3))*1000 nowMs');const now=reportCount(clock?.nowMs);
  if(now<=0||day.start>now)throw new ProspectEvidenceError(400,'CONVERSION_DATE_INVALID');
  const [observations]=await sql.query(`SELECT company_id,source_id,observation_key,source_revision,observed_at_ms,payload_hash,CASE WHEN OCTET_LENGTH(payload_json)<=8192 THEN payload_json ELSE NULL END payload_json FROM lead_discovery_observations WHERE company_id=? ORDER BY source_id,observation_key LIMIT ${REPORT_LIMITS.observations+1}`,[company]);
  const projected=projectObservations(observations,company,day.start,day.end,now);
  const [reviews]=await sql.query(`SELECT e.company_id,e.scope_key,CAST(e.revision AS CHAR) revision,e.payload_hash,CASE WHEN OCTET_LENGTH(e.payload_json)<=8192 THEN e.payload_json ELSE NULL END payload_json FROM sales_prospect_evidence e WHERE e.company_id=? AND BINARY e.kind='COMPANY_REVIEW' AND NOT EXISTS(SELECT 1 FROM sales_prospect_evidence newer WHERE newer.company_id=e.company_id AND newer.scope_key=e.scope_key AND newer.kind=e.kind AND newer.revision>e.revision) ORDER BY e.scope_key LIMIT ${REPORT_LIMITS.reviewPairs+1}`,[company]);
  const candidates=reviewCandidates(reviews,company,projected.scopes);
  const results:{reason:string|null;contactHash:string|null}[]=[];
  if(candidates)for(const c of candidates){
   if(c.revoked){results.push({reason:'PROSPECT_COMPANY_REVIEW_REVOKED',contactHash:null});continue;}
   try{const gate=await captureProspectSequenceReviewSql(sql,company,c.leadId,c.sourceId,c.observationKey);results.push({reason:gate.reason??(gate.facts?null:'PROSPECT_SEQUENCE_CONTEXT_UNCONFIRMED'),contactHash:gate.facts?.contactHash??null});}
   catch(error){if((error instanceof ProspectEvidenceError||error instanceof DiscoveryError)&&error.status>=400&&error.status<500){results.push({reason:error.code,contactHash:null});}else throw error;}
  }
  const {start,end}=day;
  const [[runs]]=await sql.query(`SELECT
    COUNT(DISTINCT CASE WHEN e.event_type='JOB_QUEUED' THEN e.job_id END) queued,
    COUNT(DISTINCT CASE WHEN e.event_type='JOB_SUCCEEDED' THEN e.job_id END) succeeded,
    COUNT(DISTINCT CASE WHEN e.event_type IN ('JOB_FAILED','JOB_ATTEMPTS_EXHAUSTED') THEN e.job_id END) failed,
    COUNT(DISTINCT CASE WHEN e.event_type='JOB_DEFERRED' THEN e.job_id END) paused,
    COUNT(DISTINCT CASE WHEN e.event_type='JOB_CANCELLED' THEN e.job_id END) cancelled
    FROM job_action_events e JOIN job_action_runs r ON r.company_id=e.company_id AND r.job_id=e.job_id
    WHERE e.company_id=? AND r.job_type='json_feed_discovery' AND e.recorded_at>=FROM_UNIXTIME(?) AND e.recorded_at<FROM_UNIXTIME(?)`,[company,start/1000,end/1000]);
  const [failedRuns]=await sql.query(`SELECT error_message reason,COUNT(*) n FROM job_queue WHERE company_id=? AND job_type='json_feed_discovery' AND status IN ('FAILED','RETRY_WAIT') GROUP BY error_message LIMIT ${REPORT_LIMITS.reasonGroups+1}`,[company]);
  const replies=await readSalesEmailReplyDay(sql,company,start,end);
  const appointments=await readAppointmentReporting(sql,company,start,end);
  const [[outcomes]]=await sql.query(`SELECT
   COUNT(DISTINCT CASE WHEN JSON_EXTRACT(details,'$.dealId') IS NULL AND BINARY JSON_UNQUOTE(JSON_EXTRACT(details,'$.before')) IN ('new','contacted','qualified','opportunity','quotation','proposal','lost') THEN JSON_UNQUOTE(JSON_EXTRACT(details,'$.leadId')) END) primaryWonTransitions,
   COUNT(DISTINCT CASE WHEN BINARY JSON_UNQUOTE(JSON_EXTRACT(details,'$.scope'))='ADDITIONAL_DEAL' THEN JSON_UNQUOTE(JSON_EXTRACT(details,'$.dealId')) END) additionalDealsSavedWon
   FROM autonomous_audit_logs WHERE company_id=? AND BINARY event_type='AGENCY_SALES_OPPORTUNITY_SAVED' AND BINARY JSON_UNQUOTE(JSON_EXTRACT(details,'$.stage'))='won' AND timestamp>=FROM_UNIXTIME(?) AND timestamp<FROM_UNIXTIME(?)`,[company,start/1000,end/1000]);
  const [[enrollment]]=await sql.query(`SELECT COUNT(DISTINCT contact_hash) n FROM sales_workflow_enrollments WHERE company_id=? AND JSON_EXTRACT(snapshot_json,'$.prospectEmail') IS NOT NULL AND created_at>=FROM_UNIXTIME(?) AND created_at<FROM_UNIXTIME(?)`,[company,start/1000,end/1000]);
  const [blocks]=await sql.query(`SELECT JSON_UNQUOTE(JSON_EXTRACT(details,'$.reason')) reason,COUNT(*) n FROM autonomous_audit_logs WHERE company_id=? AND BINARY event_type IN ('AGENCY_SALES_SEND_BLOCKED','AGENCY_SALES_WORKFLOW_EXITED') AND timestamp>=FROM_UNIXTIME(?) AND timestamp<FROM_UNIXTIME(?) GROUP BY reason LIMIT ${REPORT_LIMITS.reasonGroups+1}`,[company,start/1000,end/1000]);
  return {modelVersion:1,date,timeZone:'Asia/Kolkata',checkedAtMs:now,dayComplete:now>=end,
   activity:{...projected.activity,discoveryJobsQueued:reportCount(runs?.queued),discoveryJobsSucceeded:reportCount(runs?.succeeded),discoveryJobsFailed:reportCount(runs?.failed),discoveryJobsPaused:reportCount(runs?.paused),discoveryJobsCancelled:reportCount(runs?.cancelled),distinctContactsEnrolledForReview:reportCount(enrollment?.n),verifiedEmailReplyMessages:reportCount(replies.replies),emailOptOutMessages:reportCount(replies.optOuts),bookingConfirmationRevisions:reportCount(appointments.activity.appointmentBookingRevisions),bookingCancellationRevisions:reportCount(appointments.activity.appointmentCancellations),primaryRecordsTransitionedWon:reportCount(outcomes?.primaryWonTransitions),additionalDealRecordsSavedWon:reportCount(outcomes?.additionalDealsSavedWon),recordedStopAndBlockReasons:reasonCounts(blocks)},
   currentDiscoveryFailureReasons:reasonCounts(failedRuns),
   currentReview:candidates?{status:'AVAILABLE',retainedObservationsWithoutCompanyReview:projected.scopes.size-candidates.length,...summarizeReviews(results)}:{status:'UNAVAILABLE',reason:'CONVERSION_REVIEW_CAPACITY',distinctContactsReadyForReview:null},
   outreachEligibleContacts:null,verifiedRevenue:null,sourceAttributedConversions:null,
   definition:'Company names are source declarations, not verified legal entities. Review counts are current and bounded, not historical eligibility or send authority. Replies, bookings, won records and stop events are client-wide, not attributed to discovery; booking revisions can include reschedules and additional won saves need not be new wins.'};
 });
}
