/** Private conversion-report projection shared by the API and dashboard. No provider or contact data. */
const publicReasons=new Set(['CONTACT_REPLIED','CONTACT_OPTED_OUT','PERMISSION_CHANGED','WORKFLOW_PERMISSION_REQUIRED','SALES_PAUSED','SALES_QUIET_HOURS','SALES_DAILY_CAP','GLOBAL_EMERGENCY_STOP','BOOKING_RECORDED','OUTCOME_CHANGED','OPPORTUNITY_CHANGED','HUMAN_HANDOFF_REQUIRED','SALES_EMAIL_SUPPRESSED','CONTACT_CHANGED','IDENTITY_CHANGED','POLICY_CHANGED','KNOWLEDGE_CHANGED','DEFINITION_CHANGED','DEFINITION_RETIRED','OPERATOR_EXIT','REVIEWER_EXIT','WORKFLOW_EXPIRED','REVIEW_JOB_UNAVAILABLE','PROSPECT_EVIDENCE_DISABLED','PROSPECT_COMPANY_MATCH_CHANGED','PROSPECT_COMPANY_REVIEW_REVOKED','PROSPECT_MARKETING_CONSENT_REQUIRED','PROSPECT_MAILBOX_PROOF_REQUIRED','PROSPECT_DOMAIN_EXCLUDED','PROSPECT_IDENTITY_REVIEW_REQUIRED','PROSPECT_EMAIL_INVALID','PROSPECT_LEAD_NOT_FOUND','PROSPECT_SEQUENCE_CONTEXT_UNCONFIRMED','PROSPECT_SEQUENCE_REVIEW_LIMIT','PROSPECT_SEQUENCE_REVIEW_CHANGED','PROSPECT_SEQUENCE_BINDING_INVALID','SALES_SEND_RECONCILIATION_REQUIRED','CLIENT_ARCHIVED_OR_UNAVAILABLE','LEAD_REMOVED','ENROLLING_ACTOR_REVOKED','APPROVER_REVOKED','INQUIRY_RULE_CHANGED','RESEND_FREE_QUOTA_NOT_CONFIRMED','RESEND_QUOTA_BUSY','RESEND_RESERVED_CONTEXT_CHANGED','RESEND_QUOTA_REQUEST_ALREADY_RESERVED','RESEND_USAGE_OR_FREE_PLAN_UNCONFIRMED','RESEND_QUOTA_STORAGE_UNCONFIRMED','RESEND_QUOTA_SCOPE_INVALID','RESEND_TENANT_QUOTA_EXHAUSTED','RESEND_SHARED_QUOTA_EXHAUSTED','DISCOVERY_UNCONFIRMED','DISCOVERY_SOURCE_CHANGED','DISCOVERY_SOURCE_NOT_AUTHORIZED','DISCOVERY_CAPACITY','JSON_FEED_RATE_LIMITED','ATTEMPTS_EXHAUSTED']);
export function safeReason(v:unknown){return typeof v==='string'&&publicReasons.has(v)?v:'UNCLASSIFIED';}
export const CONVERSION_ACTIVITY_LABELS={
 observationsRecorded:'Discovery observations recorded',distinctDeclaredCompanyNames:'Distinct declared company names',declaredInterestObservations:'Declared interest observations',
 discoveryJobsQueued:'Discovery jobs queued',discoveryJobsSucceeded:'Discovery jobs succeeded',discoveryJobsFailed:'Discovery jobs failed',discoveryJobsPaused:'Discovery jobs paused',discoveryJobsCancelled:'Discovery jobs cancelled',
 distinctContactsEnrolledForReview:'Distinct contacts enrolled for review',verifiedEmailReplyMessages:'Verified email reply messages',emailOptOutMessages:'Email opt-out messages',bookingConfirmationRevisions:'Booking confirmation revisions',bookingCancellationRevisions:'Booking cancellation revisions',primaryRecordsTransitionedWon:'Primary records transitioned to won',additionalDealRecordsSavedWon:'Additional deal records saved as won',
} as const;
export const CONVERSION_REVIEW_LABELS={retainedObservationsWithoutCompanyReview:'Retained observations without company review',reviewPairs:'Company review pairs',distinctContactsReadyForReview:'Distinct contacts ready for review',blockedReviewPairs:'Blocked review pairs'} as const;
const activityKeys=Object.keys(CONVERSION_ACTIVITY_LABELS) as (keyof typeof CONVERSION_ACTIVITY_LABELS)[];
const reviewKeys=Object.keys(CONVERSION_REVIEW_LABELS) as (keyof typeof CONVERSION_REVIEW_LABELS)[];
type Reason={reason:string;count:number};
type AvailableReview={status:'AVAILABLE';reasons:Reason[]}&Record<keyof typeof CONVERSION_REVIEW_LABELS,number>;
type UnavailableReview={status:'UNAVAILABLE';reason:'CONVERSION_REVIEW_CAPACITY';distinctContactsReadyForReview:null};
export type ProspectConversionView={date:string;timeZone:'Asia/Kolkata';checkedAtMs:number;dayComplete:boolean;activity:Record<keyof typeof CONVERSION_ACTIVITY_LABELS,number>&{recordedStopAndBlockReasons:Reason[]};currentDiscoveryFailureReasons:Reason[];currentReview:AvailableReview|UnavailableReview};
const invalid=():never=>{throw Error('CONVERSION_VIEW_INVALID');};
function object(value:unknown):Record<string,unknown>{if(!value||typeof value!=='object'||Array.isArray(value))return invalid();return value as Record<string,unknown>;}
function count(value:unknown):number{if(typeof value!=='number'||!Number.isSafeInteger(value)||value<0)return invalid();return value;}
function reasons(value:unknown):Reason[]{if(!Array.isArray(value)||value.length>100)return invalid();const seen=new Set<string>();return value.map(v=>{const row=object(v);if(typeof row.reason!=='string'||row.reason!=='UNCLASSIFIED'&&safeReason(row.reason)!==row.reason||seen.has(row.reason))return invalid();seen.add(row.reason);return{reason:row.reason,count:count(row.count)};});}
function fields<K extends string>(row:Record<string,unknown>,keys:K[]):Record<K,number>{return Object.fromEntries(keys.map(k=>[k,count(row[k])])) as Record<K,number>;}
function total(rows:Reason[]){return rows.reduce((sum,r)=>count(sum+r.count),0);}
export function validateProspectConversionView(raw:unknown,company:string,date:string):ProspectConversionView{
 const v=object(raw),a=object(v.activity),r=object(v.currentReview),checkedAtMs=count(v.checkedAtMs);
 if(!/^[A-Za-z0-9_-]{1,64}$/.test(company)||!/^\d{4}-\d{2}-\d{2}$/.test(date)||date<'1000-01-01'||!Number.isFinite(Date.parse(date+'T00:00:00Z'))||new Date(date+'T00:00:00Z').toISOString().slice(0,10)!==date)return invalid();
 const start=Date.parse(date+'T00:00:00Z')-19800000;
 if(v.success!==true||v.companyId!==company||v.modelVersion!==1||v.date!==date||v.timeZone!=='Asia/Kolkata'||checkedAtMs<start||checkedAtMs>8640000000000000||v.dayComplete!==(checkedAtMs>=start+86400000)||v.outreachEligibleContacts!==null||v.verifiedRevenue!==null||v.sourceAttributedConversions!==null)return invalid();
 const activity={...fields(a,activityKeys),recordedStopAndBlockReasons:reasons(a.recordedStopAndBlockReasons)};
 if(activity.distinctDeclaredCompanyNames>activity.observationsRecorded||activity.declaredInterestObservations>activity.observationsRecorded||activity.emailOptOutMessages>activity.verifiedEmailReplyMessages)return invalid();
 let currentReview:AvailableReview|UnavailableReview;
 if(r.status==='AVAILABLE'){
  const values=fields(r,reviewKeys),blocked=reasons(r.reasons);
  if(values.reviewPairs>25||values.retainedObservationsWithoutCompanyReview+values.reviewPairs>1000||values.blockedReviewPairs>values.reviewPairs||values.distinctContactsReadyForReview>values.reviewPairs-values.blockedReviewPairs||total(blocked)!==values.blockedReviewPairs)return invalid();
  currentReview={status:'AVAILABLE',...values,reasons:blocked};
 }else if(r.status==='UNAVAILABLE'&&r.reason==='CONVERSION_REVIEW_CAPACITY'&&r.distinctContactsReadyForReview===null)currentReview={status:'UNAVAILABLE',reason:'CONVERSION_REVIEW_CAPACITY',distinctContactsReadyForReview:null};else return invalid();
 return{date,timeZone:'Asia/Kolkata',checkedAtMs,dayComplete:v.dayComplete as boolean,activity,currentDiscoveryFailureReasons:reasons(v.currentDiscoveryFailureReasons),currentReview};
}
/** All cells come from a validated projection or fixed vocabulary; no raw reason strings or customer data. */
export function prospectConversionCsv(v:ProspectConversionView){
 const rows:(string|number)[][]=[['date_IST','scope','metric','value'],[v.date,'metadata','day_complete',String(v.dayComplete)],[v.date,'metadata','checked_at_UTC',new Date(v.checkedAtMs).toISOString()]];
 for(const k of activityKeys)rows.push([v.date,'daily_activity',k,v.activity[k]]);
 for(const r of v.activity.recordedStopAndBlockReasons)rows.push([v.date,'daily_stop_or_block',r.reason,r.count]);
 for(const r of v.currentDiscoveryFailureReasons)rows.push([v.date,'current_discovery_failure',r.reason,r.count]);
 if(v.currentReview.status==='AVAILABLE'){for(const k of reviewKeys)rows.push([v.date,'current_review',k,v.currentReview[k]]);for(const r of v.currentReview.reasons)rows.push([v.date,'current_review_block',r.reason,r.count]);}
 else rows.push([v.date,'current_review','distinctContactsReadyForReview','UNAVAILABLE']);
 for(const k of ['outreachEligibleContacts','verifiedRevenue','sourceAttributedConversions'])rows.push([v.date,'not_established',k,'UNAVAILABLE']);
 return rows.map(r=>r.map(c=>'"'+String(c).replaceAll('"','""')+'"').join(',')).join('\r\n')+'\r\n';
}
