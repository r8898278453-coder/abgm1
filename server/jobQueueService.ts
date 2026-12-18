import {
  claimNextJob,
  getJobById,
  completeJob,
  failJob,
  getCompanyById,
  getCompanyDataPayload,
  getPostById,
  getCompanyReviews,
  getAllLeads,
  getCompanyIntegrations,
  persistRankScanSnapshot,
  DbCompetitorObservation,
  getCompetitorObservationHistory,
  updateTrackedCompetitorSnapshot,
  DbJobQueue,
} from './db';
import { executePublishingJob } from './publishingEngine';
import { isGlobalEmergencyStopActive } from './autonomousEngine';
import { holidayAllowsDispatch } from './holidayPolicy';
import { generate3x3GridCoordinates, resolveCenterCoordinates, resolveRankProvider } from './localSeoProvider';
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
}

/**
 * Executes a single claimed job according to its registered job_type.
 * Guarantees zero false completion: never marks a job succeeded if provider or operation failed.
 */
export async function executeJob(job: DbJobQueue): Promise<JobExecutionResult> {
  const { id: jobId, job_type: jobType, company_id: companyId, payload } = job;

  const lostLease = (): JobExecutionResult => ({ jobId, jobType, status: 'SKIPPED', error: 'JOB_LEASE_LOST' });
  if (job.status !== 'RUNNING' || !job.locked_by || !Number.isSafeInteger(job.attempts) || job.attempts < 1) {
    return lostLease();
  }
  const lease = { jobId, locked_by: job.locked_by, attempts: job.attempts };
  const currentJob = await getJobById(jobId);
  if (!currentJob || currentJob.status !== 'RUNNING' ||
      currentJob.locked_by !== lease.locked_by || currentJob.attempts !== lease.attempts) return lostLease();
  const failClaimed = async (error: string, retryable: boolean) => {
    if (!await failJob(jobId, error, retryable, lease)) throw new Error('JOB_LEASE_LOST');
  };
  const completeClaimed = async (result: Record<string, any>) => {
    if (!await completeJob(jobId, result, lease)) throw new Error('JOB_LEASE_LOST');
  };

  try {
  // Emergency kill switch safety gate
  if (isGlobalEmergencyStopActive()) {
    console.warn(`[JobQueue] Job ${jobId} execution BLOCKED: Global Emergency Kill Switch is ACTIVE.`);
    await failClaimed('BLOCKED_BY_GLOBAL_EMERGENCY_STOP', true);
    return {
      jobId,
      jobType,
      status: 'SKIPPED',
      error: 'Global emergency stop active',
    };
  }

    switch (jobType) {
      case 'publishing': {
        const postId = payload?.postId;
        if (!postId) {
          await failClaimed('INVALID_PAYLOAD: Missing postId for publishing job', false);
          return { jobId, jobType, status: 'FAILED', error: 'Missing postId' };
        }
        const post = await getPostById(postId);
        if (!post || post.company_id !== companyId) {
          await failClaimed(`POST_NOT_FOUND: Post ${postId} does not exist`, false);
          return { jobId, jobType, status: 'FAILED', error: 'Post not found' };
        }
        const company = await getCompanyById(companyId);
        const holidayAllowed = await holidayAllowsDispatch(companyId, getCompanyDataPayload);
        if (!company?.autopilot_enabled || !holidayAllowed) {
          const reason = !company?.autopilot_enabled ? 'BLOCKED_BY_AUTOPILOT_DISABLED' : 'BLOCKED_BY_HOLIDAY_PAUSE';
          await failClaimed(reason, true);
          return { jobId, jobType, status: 'SKIPPED', error: reason };
        }

        const publishResult = await executePublishingJob(post);
        if (publishResult.overallStatus === 'PUBLISHED' || publishResult.overallStatus === 'SKIPPED_ALREADY_PUBLISHED') {
          await completeClaimed(publishResult);
          return { jobId, jobType, status: 'SUCCEEDED', result: publishResult };
        } else {
          const isRetryable = publishResult.platformResults.some((r) => r.errorType === 'RETRYABLE');
          await failClaimed(publishResult.message || 'Publishing failed', isRetryable);
          return { jobId, jobType, status: 'FAILED', error: publishResult.message };
        }
      }

      case 'seo_scan': {
        const keyword = typeof payload?.keyword === 'string' ? payload.keyword.trim() : '';

        if (!keyword) {
          await failClaimed('INVALID_PAYLOAD: Missing keyword for SEO scan', false);
          return { jobId, jobType, status: 'FAILED', error: 'Missing keyword' };
        }

        const company = await getCompanyById(companyId);
        const integrations = await getCompanyIntegrations(companyId);
        const rankIntegration = ['dataforseo', 'serpapi']
          .map((name) => integrations.find((i) =>
            (i.provider === name || i.provider === 'local_seo_serp') &&
            i.status !== 'disconnected' && resolveRankProvider(i.credentials).providerId === name))
          .find(Boolean);
        const creds = rankIntegration?.credentials || {};
        const provider = resolveRankProvider(creds);
        if (!provider.isConfigured(creds)) {
          const error = 'SEO_PROVIDER_NOT_CONFIGURED';
          await failClaimed(error, false);
          return { jobId, jobType, status: 'FAILED', error };
        }
        if (!company) {
          const error = 'SEO_COMPANY_NOT_FOUND';
          await failClaimed(error, false);
          return { jobId, jobType, status: 'FAILED', error };
        }

        const placeId = company.google_place_id?.trim() || null;
        if (!placeId) {
          const error = 'SEO_TARGET_PLACE_ID_REQUIRED';
          await failClaimed(error, false);
          return { jobId, jobType, status: 'FAILED', error };
        }
        const before = await getCompanyDataPayload(companyId);
        const existing = Array.isArray(before?.keywords) ? before.keywords.find((k) =>
          typeof k?.keyword === 'string' && k.keyword.trim().toLowerCase() === keyword.toLowerCase()) : null;
        const expectedSnapshot = existing ? JSON.stringify(existing) : null;
        const city = (typeof payload?.city === 'string' ? payload.city.trim() : '') || company.city || '';
        const parseCoordinate = (value: unknown): number | undefined =>
          value == null ? undefined :
          typeof value === 'number' || (typeof value === 'string' && value.trim() !== '')
            ? Number(value) : NaN;
        const center = resolveCenterCoordinates(city, parseCoordinate(payload?.centerLat), parseCoordinate(payload?.centerLng));
        if (!center) {
          const error = 'SEO_LOCATION_NOT_RESOLVED';
          await failClaimed(error, false);
          return { jobId, jobType, status: 'FAILED', error };
        }
        const { lat: centerLat, lng: centerLng } = center;
        const gridCoords = generate3x3GridCoordinates(centerLat, centerLng);
        if (gridCoords.some((coord) => !Number.isFinite(coord.lat) || !Number.isFinite(coord.lng) ||
            Math.abs(coord.lat) > 90 || Math.abs(coord.lng) > 180)) {
          const error = 'SEO_GRID_OUT_OF_BOUNDS';
          await failClaimed(error, false);
          return { jobId, jobType, status: 'FAILED', error };
        }

        const scanResult = await provider.scanRankGrid(
          {
            companyId,
            businessName: company.name,
            placeId,
            keyword,
            city,
            centerLat,
            centerLng,
            coordinates: gridCoords,
          },
          creds
        );

        const verified = scanResult.status !== 'FAILED' && scanResult.status !== 'UNAVAILABLE' &&
          Boolean(scanResult.observations?.some(obs => obs.status === 'LIVE' || obs.status === 'VERIFIED'));
        const error = 'SEO_SCAN_NO_VERIFIED_OBSERVATIONS';
        if (scanResult.observations?.length) {
          const rows = scanResult.observations.map((obs) => ({
            id: obs.id, company_id: obs.companyId, keyword: obs.keyword,
            target_place_id: obs.targetPlaceId ?? null, latitude: obs.latitude, longitude: obs.longitude,
            grid_index: obs.gridIndex, grid_label: obs.gridLabel, timestamp: obs.timestamp,
            provider: obs.provider, position: obs.position, status: obs.status,
            source_evidence: obs.sourceEvidence,
            top_competitors_json: JSON.stringify(scanResult.topCompetitors || []),
          }));
          const gridRankings = Object.fromEntries(scanResult.observations.map((obs) =>
            [`node_${obs.gridIndex}`, obs.position ?? 0]));
          const stored = await persistRankScanSnapshot(companyId, keyword, placeId, expectedSnapshot, rows, {
            searchVolume: scanResult.searchVolume,
            dataClassification: scanResult.status,
            observations: scanResult.observations,
            topCompetitors: scanResult.topCompetitors,
            gridRankings,
            evidenceNotes: scanResult.evidenceNotes,
            city,
          }, { ...lease, outcome: verified
            ? { succeeded: true, result: scanResult }
            : { succeeded: false, error, retryable: true } });
          if (!stored) {
            const error = 'SEO_SCAN_SNAPSHOT_CHANGED';
            await failClaimed(error, false);
            return { jobId, jobType, status: 'FAILED', error };
          }
          return verified
            ? { jobId, jobType, status: 'SUCCEEDED', result: scanResult }
            : { jobId, jobType, status: 'FAILED', error, result: scanResult };
        }

        await failClaimed(error, true);
        return { jobId, jobType, status: 'FAILED', error, result: scanResult };
      }

      case 'competitor_scan': {
        const competitorId = typeof payload?.competitorId === 'string' ? payload.competitorId.trim() : '';
        if (!competitorId) {
          const error = 'COMPETITOR_ID_REQUIRED';
          await failClaimed(error, false);
          return { jobId, jobType, status: 'FAILED', error };
        }

        const company = await getCompanyById(companyId);
        const companyData = company ? await getCompanyDataPayload(companyId) : null;
        const tracked = Array.isArray(companyData?.competitors)
          ? companyData.competitors.find((c) => c?.id === competitorId && !c.isSelf)
          : null;
        if (!company || !tracked || typeof tracked.name !== 'string' || !tracked.name.trim()) {
          const error = 'TRACKED_COMPETITOR_NOT_FOUND';
          await failClaimed(error, false);
          return { jobId, jobType, status: 'FAILED', error };
        }
        const expectedSnapshot = JSON.stringify(tracked);
        const competitorName = tracked.name.trim();
        const placeId = typeof tracked.placeId === 'string' ? tracked.placeId.trim() || null : null;

        const integrations = await getCompanyIntegrations(companyId);
        const selectCredentials = (names: string[], expectedProvider: string) =>
          names.map((name) => integrations.find((i) => i.provider === name && i.status !== 'disconnected'))
            .find((i) => i && (expectedProvider === 'google_places'
              ? resolveCompetitorProvider(i.credentials, undefined).providerName === expectedProvider
              : resolveCompetitorProvider(undefined, i.credentials).providerName === expectedProvider))?.credentials;
        const googleCreds = selectCredentials(['google_business', 'google'], 'google_places');
        const serpCreds = selectCredentials(['serpapi', 'local_seo_serp'], 'serpapi');
        const provider = resolveCompetitorProvider(googleCreds, serpCreds);
        if (provider.providerName === 'unconfigured') {
          const error = 'COMPETITOR_PROVIDER_NOT_CONFIGURED';
          await failClaimed(error, false);
          return { jobId, jobType, status: 'FAILED', error };
        }

        const obsResult = await provider.fetchCompetitorObservation(
          {
            companyId,
            competitorId,
            name: competitorName,
            placeId,
            city: company.city,
          },
          provider.providerName === 'google_places' ? googleCreds : serpCreds
        );

        // A queued request may finish after the tracked competitor has been edited or deleted.
        const currentData = await getCompanyDataPayload(companyId);
        const current = Array.isArray(currentData?.competitors)
          ? currentData.competitors.find((c) => c?.id === competitorId && !c.isSelf)
          : null;
        if (!current || JSON.stringify(current) !== expectedSnapshot) {
          const error = 'TRACKED_COMPETITOR_CHANGED';
          await failClaimed(error, false);
          return { jobId, jobType, status: 'FAILED', error };
        }

        const verified = Boolean(obsResult && !obsResult.candidate &&
          (obsResult.dataClassification === 'LIVE' || obsResult.dataClassification === 'VERIFIED') &&
          obsResult.companyId === companyId && obsResult.competitorId === competitorId &&
          obsResult.provider === provider.providerName &&
          obsResult.placeId && (!placeId || obsResult.placeId === placeId));
        if (obsResult && obsResult.companyId === companyId && obsResult.competitorId === competitorId) {
          const observedAt = Date.parse(obsResult.timestamp);
          const lastObservedAt = Date.parse(current.lastObservedAt || '');
          if (!Number.isFinite(observedAt) ||
              (Number.isFinite(lastObservedAt) && observedAt < lastObservedAt)) {
            const error = 'COMPETITOR_OBSERVATION_STALE_OR_INVALID';
            await failClaimed(error, false);
            return { jobId, jobType, status: 'FAILED', error };
          }

          const history = verified ? await getCompetitorObservationHistory(companyId, competitorId, 50) : [];
          const previous = history.find((row) =>
            row.id !== obsResult.id &&
            (row.status === 'LIVE' || row.status === 'VERIFIED') &&
            row.place_id === obsResult.placeId && row.provider === obsResult.provider &&
            Date.parse(row.timestamp) < observedAt
          );
          const reviewGrowth = verified && typeof obsResult.reviewsCount === 'number' &&
            typeof previous?.reviews_count === 'number'
            ? obsResult.reviewsCount - previous.reviews_count : null;

          const observation: DbCompetitorObservation = {
              id: obsResult.id || `cobs_${crypto.randomUUID().replace(/-/g, '')}`,
              company_id: companyId,
              competitor_id: competitorId,
              name: competitorName,
              place_id: verified ? obsResult.placeId : placeId,
              address: verified ? obsResult.address : null,
              rating: verified ? obsResult.rating : null,
              reviews_count: verified ? obsResult.reviewsCount : null,
              photos_count: verified ? obsResult.photosCount : null,
              posts_per_week: verified ? obsResult.postsPerWeek : null,
              rank_position: verified ? obsResult.rankPosition : null,
              provider: obsResult.provider,
              timestamp: obsResult.timestamp,
              status: verified ? obsResult.dataClassification : 'UNAVAILABLE',
              raw_payload: obsResult.rawPayload ? JSON.stringify(obsResult.rawPayload) : null,
          };

          const snapshotStatus = await updateTrackedCompetitorSnapshot(companyId, competitorId, expectedSnapshot, {
            placeId: verified ? obsResult.placeId : placeId,
            address: verified ? obsResult.address : current.address ?? null,
            rating: verified ? obsResult.rating : null,
            reviewsCount: verified ? obsResult.reviewsCount : null,
            reviewGrowthThisMonth: reviewGrowth,
            photosCount: verified ? obsResult.photosCount : null,
            postsPerWeek: verified ? obsResult.postsPerWeek : null,
            localVisibilityRank: verified ? obsResult.rankPosition : null,
            provider: obsResult.provider,
            lastObservedAt: obsResult.timestamp,
            dataClassification: verified ? obsResult.dataClassification : 'UNAVAILABLE',
          }, observation, 'refresh', { ...lease, outcome: verified
            ? { succeeded: true, result: obsResult }
            : { succeeded: false, error: 'COMPETITOR_SCAN_NO_VERIFIED_OBSERVATION', retryable: true } });
          if (snapshotStatus !== 'UPDATED') {
            const error = snapshotStatus === 'CHANGED' ? 'TRACKED_COMPETITOR_CHANGED' : 'COMPETITOR_SNAPSHOT_CONFLICT';
            await failClaimed(error, snapshotStatus === 'CONFLICT');
            return { jobId, jobType, status: 'FAILED', error };
          }
          return verified
            ? { jobId, jobType, status: 'SUCCEEDED', result: obsResult }
            : { jobId, jobType, status: 'FAILED', error: 'COMPETITOR_SCAN_NO_VERIFIED_OBSERVATION', result: obsResult };
        }

        const error = 'COMPETITOR_SCAN_NO_VERIFIED_OBSERVATION';
        await failClaimed(error, true);
        return { jobId, jobType, status: 'FAILED', error, result: obsResult };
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
        await completeClaimed({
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
          await failClaimed(`LEAD_NOT_FOUND: Lead ${leadId} not found`, false);
          return { jobId, jobType, status: 'FAILED', error: 'Lead not found' };
        }
        const outcome = {
          leadId,
          stage: lead.stage,
          intentScore: lead.intent_score,
          nurtureAction: lead.stage === 'new' ? 'SEND_WELCOME_WHATSAPP' : 'FOLLOW_UP_REMINDER',
          evaluatedAt: new Date().toISOString(),
        };
        await completeClaimed(outcome);
        return { jobId, jobType, status: 'SUCCEEDED', result: outcome };
      }

      default: {
        console.warn(`[JobQueue] Unknown job type encountered: ${jobType}`);
        await failClaimed(`UNSUPPORTED_JOB_TYPE: ${jobType}`, false);
        return { jobId, jobType, status: 'FAILED', error: `Unsupported job type: ${jobType}` };
      }
    }
  } catch (err: any) {
    if (err?.message === 'JOB_LEASE_LOST') return lostLease();
    console.error(`[JobQueue] Error executing job ${jobId}:`, err?.message);
    const failed = await failJob(jobId, err?.message || 'Unexpected job execution error', true, lease);
    if (!failed) return lostLease();
    return { jobId, jobType, status: 'FAILED', error: err?.message };
  }
}

/**
 * Ticks the job queue by claiming up to `batchSize` eligible jobs and executing them sequentially.
 * Safe for single-node Hostinger shared hosting and multi-worker invocation.
 */
export async function tickJobQueue(
  workerId = `worker_${process.pid}_${Math.random().toString(36).substring(2, 7)}`,
  batchSize = 5
): Promise<QueueTickSummary> {
  const summary: QueueTickSummary = {
    workerId,
    processedCount: 0,
    succeededCount: 0,
    failedCount: 0,
    jobs: [],
    timestamp: new Date().toISOString(),
  };

  for (let i = 0; i < batchSize; i++) {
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
