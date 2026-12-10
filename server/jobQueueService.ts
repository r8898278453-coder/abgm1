import {queuedActorAllowed,requiresQueueActorCheck} from './queueActorPolicy';
import {scopedExecutionBlockFromPool} from './scopedExecutionStop';
import {normalizeRankGrid} from './observationStore';
import {recoverSalesEmailReplies} from './salesEmailReplyIntakes';
import {executeReportCapture,recoverReportCaptures,admitReportCaptures} from './reportCaptureSchedule';
import {executeWhatsAppIntakeReplay,recoverWhatsAppIntakes} from './whatsAppIntakes';
import {executeSalesInquiry,recoverSalesInquiries} from './salesInquiryRules';
import {executeApprovedSalesMessage,recoverApprovedSalesMessages} from './approvedSalesMessages';
import {executeSalesWorkflowJob,recoverSalesWorkflows} from './salesWorkflows';
import {executeReelJob} from './reelJobs';
import {clientArchived} from './agencyPolicy';
import {executeWebsiteImportJob} from './websiteImportJobs';
import {executeDiscoveryJob,admitScheduledDiscoveryRuns} from './jsonFeedDiscoveryStore';
import {discoverySchedulingEnabled} from './jsonFeedDiscoveryPolicy';
import {executeProspectEmailPreparation,executeProspectEmailSingleSend} from './tenantSalesEmail';
import {executeKnowledgeExtractionJob,recoverKnowledgeIngestion} from './knowledgeIngestion';
import {publishingExecutionBlock} from './publishingExecutionControls';
import type {PauseReason} from './queueSql';
import { scheduledPostKey } from './scheduledPublishing';
import { isScheduledTimePassed } from './scheduleTime';
import {
  getDbPool,
  claimNextJob,
  renewJobLease,
  completeJob,
  failJob,
  deferJob,
  getCompanyById,
  getPostById,
  getCompanyReviews,
  getAllLeads,
  getCompanyIntegrations,
  saveRankObservations,
  saveCompetitorObservation,
  DbJobQueue,
} from './db';
import { executePublishingJob } from './publishingEngine';
import { isGlobalEmergencyStopActive } from './autonomousEngine';
import { generate3x3GridCoordinates, resolveRankProvider, resolveCenterCoordinates } from './localSeoProvider';
import { resolveCompetitorProvider } from './competitorProvider';
import { buildStructuredEvidence, generateDeterministicSummary } from './aiExecutiveSummary';

export interface JobExecutionResult {
  jobId: string;
  jobType: string;
  status: 'SUCCEEDED' | 'FAILED' | 'SKIPPED';
  result?: any;
  error?: string;
}

export interface QueueTickSummary {
  workerId: string;
  processedCount: number;
  succeededCount: number;
  failedCount: number;
  jobs: JobExecutionResult[];
  timestamp: string;
  reportCapturesAdmitted?:number;reportCaptureAdmissionAvailable?:boolean;reportCaptureRecoveryFailed?:number;
  discoverySchedule?:Awaited<ReturnType<typeof admitScheduledDiscoveryRuns>>;discoveryScheduleAvailable?:boolean;
}

/**
 * Executes a single claimed job according to its registered job_type.
 * Guarantees zero false completion: never marks a job succeeded if provider or operation failed.
 */
// Persistence seam permits deterministic failure/recovery contract tests without a live DB.
export async function executeJob(
  job: DbJobQueue,
  persistence: {
    saveRankObservations: typeof saveRankObservations;
    saveCompetitorObservation: typeof saveCompetitorObservation;
  } = { saveRankObservations, saveCompetitorObservation }
): Promise<JobExecutionResult> {
  const { id: jobId, job_type: jobType, company_id: companyId, payload } = job;

  const lease = job.status === 'RUNNING' && job.locked_by ? { workerId: job.locked_by, attempt: job.attempts } : undefined;
  let leaseLost = false;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  const complete = async (id: string, result?: Record<string, any>) => {
    if (leaseLost) throw new Error('JOB_LEASE_LOST');
    const updated = await completeJob(id, result, lease);
    if (!updated) throw new Error('JOB_LEASE_LOST');
    return updated;
  };
  const fail = async (id: string, error: string, retryable = true) => {
    if (leaseLost) throw new Error('JOB_LEASE_LOST');
    const updated = await failJob(id, error, retryable, lease);
    if (!updated) throw new Error('JOB_LEASE_LOST');
    return updated;
  };

  try {
    if (lease) {
      if (!await renewJobLease(jobId, lease)) throw new Error('JOB_LEASE_LOST');
      let renewing = false;
      heartbeat = setInterval(async () => {
        if (renewing || leaseLost) return;
        renewing = true;
        try { leaseLost = !await renewJobLease(jobId, lease); }
        catch { leaseLost = true; }
        finally { renewing = false; }
      }, 60_000);
      heartbeat.unref();
    }
    const defer=async(reason:PauseReason)=>{
      if(leaseLost || !await deferJob(jobId,reason,lease))throw new Error('JOB_LEASE_LOST');
      return {jobId,jobType,status:'SKIPPED' as const,error:reason};
    };
    if(isGlobalEmergencyStopActive())return await defer('GLOBAL_EMERGENCY_STOP');
    const operationsPool=await getDbPool();if(operationsPool&&await clientArchived(operationsPool,companyId))return await defer('CLIENT_ARCHIVED');
    const actorAllowed=async()=>!operationsPool||!requiresQueueActorCheck(jobType)||await queuedActorAllowed(operationsPool,job);
    if(!await actorAllowed()){await fail(jobId,'QUEUE_ACTOR_REVOKED',false);return {jobId,jobType,status:'FAILED',error:'QUEUE_ACTOR_REVOKED'};}
    // Before the one-shot prospect boundary, a stopped job is deferred rather than consumed.
    if(operationsPool&&['sales_prospect_email_send','sales_prospect_email_prepare'].includes(jobType)&&job.result==null){
      const pause=await scopedExecutionBlockFromPool(operationsPool,companyId,['email']);if(pause)return await defer(pause);
    }
    switch (jobType) {
      case 'report_snapshot_capture':{const pool=await getDbPool();if(!pool)throw new Error('REPORT_CAPTURE_STORAGE_UNAVAILABLE');return await executeReportCapture(pool,job);}
      case 'whatsapp_intake_replay': {const pool=await getDbPool();if(!pool)throw new Error('INTAKE_STORAGE_UNAVAILABLE');return await executeWhatsAppIntakeReplay(pool,job);}
      case 'sales_inquiry_review': {const pool=await getDbPool();if(!pool)throw new Error('INQUIRY_STORAGE_UNAVAILABLE');return await executeSalesInquiry(pool,job);}
      case 'sales_workflow_send': {const pool=await getDbPool();if(!pool)throw new Error('APPROVED_SEND_STORAGE_UNAVAILABLE');return await executeApprovedSalesMessage(pool,job);}
      case 'sales_workflow_review': {const pool=await getDbPool();if(!pool)throw new Error('WORKFLOW_STORAGE_UNAVAILABLE');return await executeSalesWorkflowJob(pool,job);}
      case 'reel_render': {const pool=await getDbPool();if(!pool)throw new Error('REEL_STORAGE_UNAVAILABLE');return await executeReelJob(pool,job);}
      case 'website_import': {const pool=await getDbPool();if(!pool)throw new Error('KNOWLEDGE_STORAGE_UNAVAILABLE');return await executeWebsiteImportJob(pool,job);}
      case 'sales_prospect_email_send': {const pool=await getDbPool();if(!pool)throw new Error('PROSPECT_SEND_STORAGE_UNAVAILABLE');return await executeProspectEmailSingleSend(pool,job);}
      case 'sales_prospect_email_prepare': {const pool=await getDbPool();if(!pool)throw new Error('PROSPECT_PREPARATION_STORAGE_UNAVAILABLE');return await executeProspectEmailPreparation(pool,job);}
      case 'json_feed_discovery': {const pool=await getDbPool();if(!pool)throw new Error('DISCOVERY_STORAGE_UNAVAILABLE');return await executeDiscoveryJob(pool,job);}
      case 'knowledge_extract': {const pool=await getDbPool();if(!pool)throw new Error('KNOWLEDGE_STORAGE_UNAVAILABLE');return await executeKnowledgeExtractionJob(pool,job);}
      case 'publishing': {
        const postId = payload?.postId;
        if (!postId) {
          await fail(jobId, 'INVALID_PAYLOAD: Missing postId for publishing job', false);
          return { jobId, jobType, status: 'FAILED', error: 'Missing postId' };
        }
        const post = await getPostById(postId);
        if (!post) {
          await fail(jobId, `POST_NOT_FOUND: Post ${postId} does not exist`, false);
          return { jobId, jobType, status: 'FAILED', error: 'Post not found' };
        }

        if (post.company_id !== companyId) {
          await fail(jobId, 'TENANT_MISMATCH: Post does not belong to job company', false);
          return { jobId, jobType, status: 'FAILED', error: 'Post does not belong to job company' };
        }

        if (payload.scheduleOccurrence) {
          const guardError = payload.scheduleOccurrence !== scheduledPostKey(post) ? 'SCHEDULE_CHANGED'
            : post.status !== 'scheduled' && post.status !== 'published' ? 'POST_NOT_SCHEDULED'
            : !isScheduledTimePassed(post.scheduled_date, post.scheduled_time, post.time_slot) ? 'SCHEDULE_NOT_DUE' : null;
          if (guardError) {
            await fail(jobId, guardError, false);
            return { jobId, jobType, status: 'FAILED', error: guardError };
          }
        }

        const pause=await publishingExecutionBlock(companyId,'automatic',post.platforms?.length?post.platforms:[post.channel || 'google']);if(pause)return await defer(pause);
        const publishResult = await executePublishingJob(post,{executionMode:'automatic',beforeProvider:actorAllowed});
        if(publishResult.deferredReason)return await defer(publishResult.deferredReason);
        if (publishResult.overallStatus === 'PUBLISHED' || publishResult.overallStatus === 'SKIPPED_ALREADY_PUBLISHED') {
          await complete(jobId, publishResult);
          return { jobId, jobType, status: 'SUCCEEDED', result: publishResult };
        } else {
          const isRetryable = !publishResult.platformResults.some(r => r.status === 'UNKNOWN') && publishResult.platformResults.some(r => r.errorType === 'RETRYABLE');
          await fail(jobId, publishResult.message || 'Publishing failed', isRetryable);
          return { jobId, jobType, status: 'FAILED', error: publishResult.message };
        }
      }

      case 'seo_scan': {
        const keyword = payload?.keyword;
        const city = payload?.city;
        const hasCoordinates = payload?.centerLat != null || payload?.centerLng != null;
        const coordinates = hasCoordinates
          ? (typeof payload.centerLat === 'number' && typeof payload.centerLng === 'number'
              && Number.isFinite(payload.centerLat) && Number.isFinite(payload.centerLng)
              && Math.abs(payload.centerLat) <= 90 && Math.abs(payload.centerLng) <= 180
            ? { lat: payload.centerLat, lng: payload.centerLng } : null)
          : resolveCenterCoordinates(city);
        if (!coordinates) {
          await fail(jobId, 'LOCATION_NOT_RESOLVED: Valid coordinates or a supported city are required', false);
          return { jobId, jobType, status: 'FAILED', error: 'LOCATION_NOT_RESOLVED' };
        }
        const { lat: centerLat, lng: centerLng } = coordinates;

        if (!keyword) {
          await fail(jobId, 'INVALID_PAYLOAD: Missing keyword for SEO scan', false);
          return { jobId, jobType, status: 'FAILED', error: 'Missing keyword' };
        }

        const company = await getCompanyById(companyId);
        const integrations = await getCompanyIntegrations(companyId);
        const creds = integrations.find((i) => i.provider === 'dataforseo' || i.provider === 'serpapi')?.credentials || {};
        const provider = resolveRankProvider(creds);
        const gridCoords = generate3x3GridCoordinates(centerLat, centerLng);

        if(!await actorAllowed()){await fail(jobId,'QUEUE_ACTOR_REVOKED',false);return {jobId,jobType,status:'FAILED',error:'QUEUE_ACTOR_REVOKED'};}
        const scanResult = await provider.scanRankGrid(
          {
            companyId,
            businessName: company?.name || '',
            placeId:company?.google_place_id||integrations.find(i=>i.provider==='google_business')?.credentials?.placeId||undefined,
            keyword,
            city,
            centerLat,
            centerLng,
            coordinates: gridCoords,
          },
          creds
        );

        if (!scanResult || !['LIVE', 'VERIFIED'].includes(scanResult.status) || !scanResult.observations?.length) {
          const error = `SCAN_NOT_COMPLETE: ${scanResult?.status || 'EMPTY'}`;
          await fail(jobId, error, Boolean(scanResult && scanResult.status !== 'UNAVAILABLE'));
          return { jobId, jobType, status: 'FAILED', error, result: scanResult };
        }
        const observations = normalizeRankGrid(scanResult.observations,companyId,keyword,scanResult.provider);
        if (observations.some(row=>!['LIVE','VERIFIED'].includes(row.status))) throw new Error('RANK_GRID_INCOMPLETE');
        if(!await actorAllowed()){await fail(jobId,'QUEUE_ACTOR_REVOKED',false);return {jobId,jobType,status:'FAILED',error:'QUEUE_ACTOR_REVOKED'};}
        await persistence.saveRankObservations(companyId, keyword, observations);

        await complete(jobId, scanResult);
        return { jobId, jobType, status: 'SUCCEEDED', result: scanResult };
      }

      case 'competitor_scan': {
        const competitorId = payload?.competitorId;
        const competitorName = payload?.competitorName;
        const placeId = payload?.placeId;

        if (!competitorId || !competitorName) {
          await fail(jobId, 'INVALID_PAYLOAD: Missing competitor details', false);
          return { jobId, jobType, status: 'FAILED', error: 'Missing competitor details' };
        }

        const integrations = await getCompanyIntegrations(companyId);
        const googleCreds = (integrations.find(i=>i.provider==='google_business') || integrations.find(i=>i.provider==='google'))?.credentials;
        const serpCreds = integrations.find((i) => i.provider === 'serpapi')?.credentials;
        const provider = resolveCompetitorProvider(googleCreds, serpCreds);

        if(!await actorAllowed()){await fail(jobId,'QUEUE_ACTOR_REVOKED',false);return {jobId,jobType,status:'FAILED',error:'QUEUE_ACTOR_REVOKED'};}
        const obsResult = await provider.fetchCompetitorObservation(
          {
            companyId,
            competitorId,
            name: competitorName,
            placeId,
          },
          provider.providerName==='google_places' ? googleCreds : serpCreds
        );

        if (!obsResult || !['LIVE', 'VERIFIED'].includes(obsResult.dataClassification)) {
          const error = `OBSERVATION_UNAVAILABLE: ${obsResult?.dataClassification || 'EMPTY'}`;
          await fail(jobId, error, false);
          return { jobId, jobType, status: 'FAILED', error, result: obsResult };
        }
        if (obsResult.companyId !== companyId || obsResult.competitorId !== competitorId || obsResult.candidate !== false) {
          await fail(jobId,'OBSERVATION_IDENTITY_UNCONFIRMED',false);
          return {jobId,jobType,status:'FAILED',error:'OBSERVATION_IDENTITY_UNCONFIRMED'};
        }
        if(!await actorAllowed()){await fail(jobId,'QUEUE_ACTOR_REVOKED',false);return {jobId,jobType,status:'FAILED',error:'QUEUE_ACTOR_REVOKED'};}
        await persistence.saveCompetitorObservation({
              id: obsResult.id || `cobs_${crypto.randomUUID().replace(/-/g, '')}`,
              company_id: companyId,
              competitor_id: competitorId,
              name: competitorName,
              place_id: obsResult.placeId || placeId || null,
              address: obsResult.address || null,
              rating: obsResult.rating ?? null,
              reviews_count: obsResult.reviewsCount ?? null,
              photos_count: obsResult.photosCount ?? null,
              posts_per_week: obsResult.postsPerWeek ?? null,
              rank_position: obsResult.rankPosition ?? null,
              provider: obsResult.provider,
              timestamp: obsResult.timestamp || new Date().toISOString(),
              status: (obsResult.dataClassification as any) || 'UNAVAILABLE',
              raw_payload: obsResult.rawPayload ? JSON.stringify(obsResult.rawPayload) : null,
        });

        await complete(jobId, obsResult);
        return { jobId, jobType, status: 'SUCCEEDED', result: obsResult };
      }

      case 'ai_summary': {
        const company = await getCompanyById(companyId);
        const reviews = await getCompanyReviews(companyId);
        const leads = await getAllLeads(companyId);
        const evidence = buildStructuredEvidence({
          businessProfile: company as any,
          reviews,
          leads,
        });
        const summary = generateDeterministicSummary(
          company?.name || 'Local Business',
          company?.city || 'Local Area',
          evidence
        );
        if(!await actorAllowed()){await fail(jobId,'QUEUE_ACTOR_REVOKED',false);return {jobId,jobType,status:'FAILED',error:'QUEUE_ACTOR_REVOKED'};}
        await complete(jobId, {
          summary,
          evidenceCounts: { reviews: reviews.length, leads: leads.length },
        });
        return { jobId, jobType, status: 'SUCCEEDED', result: summary };
      }

      case 'lead_nurture': {
        const leadId = payload?.leadId;
        const leads = await getAllLeads(companyId);
        const lead = leads.find((l) => l.id === leadId);
        if (!lead) {
          await fail(jobId, `LEAD_NOT_FOUND: Lead ${leadId} not found`, false);
          return { jobId, jobType, status: 'FAILED', error: 'Lead not found' };
        }
        const outcome = {
          leadId,
          stage: lead.stage,
          intentScore: lead.intent_score,
          nurtureAction: lead.stage === 'new' ? 'SEND_WELCOME_WHATSAPP' : 'FOLLOW_UP_REMINDER',
          evaluatedAt: new Date().toISOString(),
        };
        if(!await actorAllowed()){await fail(jobId,'QUEUE_ACTOR_REVOKED',false);return {jobId,jobType,status:'FAILED',error:'QUEUE_ACTOR_REVOKED'};}
        await complete(jobId, outcome);
        return { jobId, jobType, status: 'SUCCEEDED', result: outcome };
      }

      default: {
        console.warn(`[JobQueue] Unknown job type encountered: ${jobType}`);
        await fail(jobId, `UNSUPPORTED_JOB_TYPE: ${jobType}`, false);
        return { jobId, jobType, status: 'FAILED', error: `Unsupported job type: ${jobType}` };
      }
    }
  } catch (err: any) {
    console.error(`[JobQueue] Error executing job ${jobId}:`, err?.message);
    if (err?.message !== 'JOB_LEASE_LOST') {
      await failJob(jobId, err?.message || 'Unexpected job execution error', true, lease);
    }
    return { jobId, jobType, status: 'FAILED', error: err?.message };
  } finally {
    if (heartbeat) clearInterval(heartbeat);
  }
}

/**
 * Ticks the job queue by claiming up to `batchSize` eligible jobs and executing them sequentially.
 * Safe for single-node Hostinger shared hosting and multi-worker invocation.
 */
export async function tickJobQueue(
  workerId = `worker_${process.pid}_${Math.random().toString(36).substring(2, 7)}`,
  batchSize = 5,
  canStart: () => boolean = () => true
): Promise<QueueTickSummary> {
  const summary: QueueTickSummary = {
    workerId,
    processedCount: 0,
    succeededCount: 0,
    failedCount: 0,
    jobs: [],
    timestamp: new Date().toISOString(),
  };

  if(!(batchSize>0))return summary;
  if(canStart())try{const pool=await getDbPool();if(pool)await recoverSalesEmailReplies(pool,canStart);}catch{console.warn('[JobQueue] Email reply recovery unavailable');}
  if(canStart())try{const pool=await getDbPool();if(pool)await recoverWhatsAppIntakes(pool,canStart);}catch{console.warn('[JobQueue] Intake recovery unavailable');}
  if(canStart()&&!isGlobalEmergencyStopActive())try{const pool=await getDbPool();if(pool){await recoverKnowledgeIngestion(pool,canStart);if(canStart())await recoverSalesInquiries(pool,canStart);if(canStart())await recoverApprovedSalesMessages(pool,canStart);if(canStart())await recoverSalesWorkflows(pool,canStart);}}catch{console.warn('[JobQueue] Admission/reconciliation unavailable');}
  if(canStart()&&!isGlobalEmergencyStopActive())try{const pool=await getDbPool();if(!pool)throw new Error('REPORT_CAPTURE_STORAGE_UNAVAILABLE');const recovered=await recoverReportCaptures(pool,canStart);summary.reportCaptureRecoveryFailed=recovered.failed;const admission=await admitReportCaptures(pool,canStart);summary.reportCapturesAdmitted=admission.admitted;summary.reportCaptureAdmissionAvailable=recovered.failed===0;}catch{summary.reportCaptureAdmissionAvailable=false;console.warn('[JobQueue] Report capture admission unavailable');}
  if(canStart()&&!isGlobalEmergencyStopActive()&&discoverySchedulingEnabled())try{const pool=await getDbPool();if(!pool)throw new Error('DISCOVERY_STORAGE_UNAVAILABLE');summary.discoverySchedule=await admitScheduledDiscoveryRuns(pool,canStart);summary.discoveryScheduleAvailable=summary.discoverySchedule.failed===0;}catch{summary.discoveryScheduleAvailable=false;console.warn('[JobQueue] Discovery schedule admission unavailable');}
  for (let i = 0; i < batchSize; i++) {
    if (!canStart()) break;
    const job = await claimNextJob(workerId);
    if (!job) break; // No more due jobs in queue

    summary.processedCount++;
    const res = await executeJob(job);
    summary.jobs.push(res);
    if (res.status === 'SUCCEEDED') summary.succeededCount++;
    if (res.status === 'FAILED') summary.failedCount++;
  }

  return summary;
}
