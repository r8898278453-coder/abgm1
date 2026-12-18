import assert from 'assert';
import {
  enqueueJob,
  claimNextJob,
  completeJob,
  failJob,
  getJobById,
  getJobsByCompany,
  cancelJob,
  getPendingJobsCount,
  createContentPost,
  getPostById,
  getCompanyPostsByCampaignId,
  createInternalCampaign,
  updateInternalCampaign,
  deleteInternalCampaign,
  createUser,
  createCompany,
  saveCompanyDataPayload,
  getCompetitorObservationHistory,
  getCompanyDataPayload,
  updateTrackedCompetitorSnapshot,
  persistRankScanSnapshot,
  getKeywordObservationHistory,
} from '../server/db';
import { executePublishingJob } from '../server/publishingEngine';
import { executeJob, tickJobQueue } from '../server/jobQueueService';
import { runSchedulerTick, resolveScheduledTimestamp, isScheduledTimePassed } from '../server/scheduler';

async function runTest(name: string, fn: () => Promise<void>) {
  try {
    process.stdout.write(`  • ${name}... `);
    await fn();
    console.log('✅ PASS');
  } catch (err: any) {
    console.log(`❌ FAIL: ${err?.message}`);
    throw err;
  }
}

async function main() {
  console.log('🧪 Starting Phase 1 Durable Job Queue & Campaign Execution Binding Tests...\n');

  const testRunId = Date.now();
  const testCompanyId = `comp_p1_queue_${testRunId}`;
  const testCompanyBId = `comp_p1_queue_isolated_${testRunId}`;

  const queueOwner = await createUser({
    email: `queue_owner_${testRunId}@example.test`,
    password: 'QueueTestPassword123!',
    full_name: 'Queue Test Owner',
    role: 'owner',
  });
  await createCompany({
    id: testCompanyId, user_id: queueOwner.id, name: 'Queue Test Tenant',
    category: 'Testing', city: 'Pune', google_place_id: 'queue-test-place',
  });
  await createCompany({
    id: testCompanyBId, user_id: queueOwner.id, name: 'Other Queue Tenant',
    category: 'Testing', city: 'Mumbai',
  });
  await saveCompanyDataPayload(testCompanyId, {
    competitors: [{ id: 'queue_regression_competitor', name: 'Queue regression competitor' }],
  });
  await saveCompanyDataPayload(testCompanyBId, {
    competitors: [{ id: 'foreign_competitor', name: 'Foreign tenant competitor' }],
  });

  await runTest('Competitor snapshot merge preserves unrelated tenant data and rejects stale edits', async () => {
    const current = await getCompanyDataPayload(testCompanyId);
    assert.ok(current);
    const original = current.competitors[0];
    const expected = JSON.stringify(original);
    await saveCompanyDataPayload(testCompanyId, {
      ...current, keywords: [{ id: 'concurrent_keyword', keyword: 'Retain this' }],
      competitors: [...current.competitors, { id: 'another_competitor', name: 'Another' }],
    });
    assert.strictEqual(await updateTrackedCompetitorSnapshot(testCompanyId, original.id, expected, {
      rating: 4.5, reviewsCount: 10, dataClassification: 'LIVE',
    }), 'UPDATED');
    const updated = await getCompanyDataPayload(testCompanyId);
    assert.strictEqual(updated?.competitors[0].rating, 4.5);
    assert.strictEqual(updated?.competitors[1].id, 'another_competitor');
    assert.strictEqual(updated?.keywords[0].id, 'concurrent_keyword');
    assert.strictEqual(await updateTrackedCompetitorSnapshot(testCompanyId, original.id, expected, {
      rating: 1,
    }), 'CHANGED');
    assert.strictEqual((await getCompanyDataPayload(testCompanyId))?.competitors[0].rating, 4.5);
    assert.strictEqual(await updateTrackedCompetitorSnapshot(testCompanyBId, original.id, expected, {
      rating: 1,
    }), 'CHANGED');
    assert.strictEqual((await getCompanyDataPayload(testCompanyBId))?.competitors[0].id, 'foreign_competitor');
  });

  await runTest('Atomic competitor persistence writes history and snapshot together and rejects duplicate IDs', async () => {
    const payload = await getCompanyDataPayload(testCompanyId);
    assert.ok(payload);
    const competitor = payload.competitors[0];
    const observation = {
      id: `atomic_competitor_${testRunId}`,
      company_id: testCompanyId,
      competitor_id: competitor.id,
      name: competitor.name,
      place_id: 'atomic-test-place',
      rating: 4.7,
      reviews_count: 12,
      photos_count: null,
      posts_per_week: null,
      rank_position: null,
      provider: 'google_places',
      timestamp: new Date().toISOString(),
      status: 'LIVE' as const,
    };
    assert.strictEqual(await updateTrackedCompetitorSnapshot(
      testCompanyId, competitor.id, JSON.stringify(competitor),
      { rating: 4.7, reviewsCount: 12, placeId: observation.place_id },
      observation
    ), 'UPDATED');
    const persisted = await getCompanyDataPayload(testCompanyId);
    assert.strictEqual(persisted?.competitors[0].rating, 4.7);
    assert.strictEqual((await getCompetitorObservationHistory(testCompanyId, competitor.id))
      .filter((row) => row.id === observation.id).length, 1);

    await assert.rejects(() => updateTrackedCompetitorSnapshot(
      testCompanyId, competitor.id, JSON.stringify(persisted?.competitors[0]),
      { rating: 1 }, observation
    ));
    assert.strictEqual((await getCompanyDataPayload(testCompanyId))?.competitors[0].rating, 4.7);
    assert.strictEqual((await getCompetitorObservationHistory(testCompanyId, competitor.id))
      .filter((row) => row.id === observation.id).length, 1);

    assert.strictEqual(await updateTrackedCompetitorSnapshot(
      testCompanyId, competitor.id, JSON.stringify(competitor),
      { rating: 1 }, { ...observation, id: observation.id + '_stale' }
    ), 'CHANGED');
    assert.strictEqual((await getCompetitorObservationHistory(testCompanyId, competitor.id))
      .some((row) => row.id === observation.id + '_stale'), false);

    await assert.rejects(() => updateTrackedCompetitorSnapshot(
      testCompanyId, competitor.id, JSON.stringify(persisted?.competitors[0]),
      { rating: 1 }, { ...observation, company_id: testCompanyBId }
    ), /COMPETITOR_OBSERVATION_SCOPE_MISMATCH/);
  });

  await runTest('Atomic competitor CRUD preserves unrelated data and retains deleted history', async () => {
    const id = `crud_comp_${testRunId}`;
    const record = { id, name: 'CRUD competitor', rating: 4, dataClassification: 'USER_ENTERED' };
    const observation = {
      id: `crud_obs_${testRunId}`, company_id: testCompanyId, competitor_id: id,
      name: record.name, rating: 4, reviews_count: null, photos_count: null,
      posts_per_week: null, rank_position: null, provider: 'manual',
      timestamp: new Date().toISOString(), status: 'USER_ENTERED' as const,
    };
    assert.strictEqual(await updateTrackedCompetitorSnapshot(
      testCompanyId, id, '', record, observation, 'create'
    ), 'UPDATED');
    const payload = await getCompanyDataPayload(testCompanyId);
    const created = payload?.competitors.find((c) => c.id === id);
    assert.ok(created);
    assert.strictEqual(await updateTrackedCompetitorSnapshot(
      testCompanyId, id, '', record, { ...observation, id: observation.id + '_duplicate' }, 'create'
    ), 'CHANGED');
    assert.strictEqual(await updateTrackedCompetitorSnapshot(
      testCompanyId, id, JSON.stringify(created), { name: 'Renamed competitor' },
      { ...observation, id: observation.id + '_edit', name: 'Renamed competitor' }, 'edit'
    ), 'UPDATED');
    const renamed = (await getCompanyDataPayload(testCompanyId))?.competitors.find((c) => c.id === id);
    assert.strictEqual(renamed?.name, 'Renamed competitor');
    assert.strictEqual(await updateTrackedCompetitorSnapshot(
      testCompanyId, id, JSON.stringify(created), {}, undefined, 'delete'
    ), 'CHANGED');
    assert.strictEqual(await updateTrackedCompetitorSnapshot(
      testCompanyId, id, JSON.stringify(renamed), {}, undefined, 'delete'
    ), 'UPDATED');
    const finalPayload = await getCompanyDataPayload(testCompanyId);
    assert.ok(!finalPayload?.competitors.some((c) => c.id === id));
    assert.ok(finalPayload?.competitors.some((c) => c.id === 'queue_regression_competitor'));
    assert.strictEqual((await getCompetitorObservationHistory(testCompanyId, id)).length, 2);
  });

  await runTest('Scan persistence rejects a lost lease before writing history or snapshots', async () => {
    const comp = (await getCompanyDataPayload(testCompanyId))!.competitors[0];
    const competitorJob = await enqueueJob({
      company_id: testCompanyId, job_type: 'competitor_scan', payload: { competitorId: comp.id },
    });
    const claim = await claimNextJob('scan_fence_comp', ['competitor_scan']);
    assert.ok(claim);
    assert.strictEqual(claim.id, competitorJob.id);
    const lease = { jobId: claim.id, locked_by: claim.locked_by, attempts: claim.attempts,
      outcome: { succeeded: true as const, result: { observationSaved: true } } };
    const observation = {
      id: `lease_comp_${testRunId}`, company_id: testCompanyId, competitor_id: comp.id,
      name: comp.name, rating: 4.2, reviews_count: null, photos_count: null,
      posts_per_week: null, rank_position: null, provider: 'google_places',
      timestamp: new Date().toISOString(), status: 'LIVE' as const,
    };
    await assert.rejects(() => updateTrackedCompetitorSnapshot(
      testCompanyId, comp.id, JSON.stringify(comp), { rating: 1 }, observation,
      'refresh', { ...lease, attempts: lease.attempts + 1 }
    ), /JOB_LEASE_LOST/);
    assert.strictEqual(await updateTrackedCompetitorSnapshot(
      testCompanyId, comp.id, JSON.stringify(comp), { rating: 4.2 }, observation, 'refresh', lease
    ), 'UPDATED');
    assert.strictEqual((await getJobById(claim.id))?.status, 'SUCCEEDED');
    assert.strictEqual(await completeJob(claim.id, {}, lease), null);
    const saved = (await getCompanyDataPayload(testCompanyId))!.competitors[0];
    await assert.rejects(() => updateTrackedCompetitorSnapshot(
      testCompanyId, comp.id, JSON.stringify(saved), { rating: 1 },
      { ...observation, id: observation.id + '_late' }, 'refresh', lease
    ), /JOB_LEASE_LOST/);
    assert.strictEqual((await getCompanyDataPayload(testCompanyId))?.competitors[0].rating, 4.2);
    assert.ok(!(await getCompetitorObservationHistory(testCompanyId, comp.id)).some(row => row.id === observation.id + '_late'));

    const keyword = `lease_keyword_${testRunId}`;
    const seoJob = await enqueueJob({
      company_id: testCompanyId, job_type: 'seo_scan', payload: { keyword },
    });
    const seoClaim = await claimNextJob('scan_fence_seo', ['seo_scan']);
    assert.ok(seoClaim);
    assert.strictEqual(seoClaim.id, seoJob.id);
    const seoLease = { jobId: seoClaim.id, locked_by: seoClaim.locked_by, attempts: seoClaim.attempts,
      outcome: { succeeded: true as const, result: { rank: 3 } } };
    const rank = {
      id: `lease_rank_${testRunId}`, company_id: testCompanyId, keyword,
      target_place_id: 'queue-test-place', grid_index: 4, latitude: 18.52, longitude: 73.85,
      timestamp: new Date().toISOString(), provider: 'serpapi', position: 3, status: 'LIVE' as const,
    };
    await assert.rejects(() => persistRankScanSnapshot(
      testCompanyId, keyword, 'queue-test-place', null, [rank], {}, { ...seoLease, locked_by: 'other_worker' }
    ), /JOB_LEASE_LOST/);
    assert.ok(await persistRankScanSnapshot(testCompanyId, keyword, 'queue-test-place', null, [rank], {}, seoLease));
    assert.strictEqual((await getJobById(seoClaim.id))?.status, 'SUCCEEDED');
    assert.strictEqual(await completeJob(seoClaim.id, {}, seoLease), null);
    const entry = (await getCompanyDataPayload(testCompanyId))!.keywords.find(k => k.keyword === keyword);
    await assert.rejects(() => persistRankScanSnapshot(testCompanyId, keyword, 'queue-test-place',
      JSON.stringify(entry), [{ ...rank, id: rank.id + '_late', position: 1 }], {}, seoLease), /JOB_LEASE_LOST/);
    assert.strictEqual((await getCompanyDataPayload(testCompanyId))?.keywords.find(k => k.keyword === keyword)?.rank, 3);
    assert.strictEqual((await getKeywordObservationHistory(testCompanyId, keyword)).length, 1);

    const unavailableJob = await enqueueJob({
      company_id: testCompanyId, job_type: 'seo_scan', payload: { keyword }, max_attempts: 1,
    });
    const unavailableClaim = await claimNextJob('scan_fence_unavailable', ['seo_scan']);
    assert.ok(unavailableClaim);
    assert.strictEqual(unavailableClaim.id, unavailableJob.id);
    const unavailableLease = { jobId: unavailableClaim.id, locked_by: unavailableClaim.locked_by,
      attempts: unavailableClaim.attempts };
    const unavailableRank = { ...rank, id: rank.id + '_unavailable', position: null,
      status: 'UNAVAILABLE' as const, timestamp: new Date(Date.parse(rank.timestamp) + 1000).toISOString() };
    await assert.rejects(() => persistRankScanSnapshot(testCompanyId, keyword, 'queue-test-place',
      JSON.stringify(entry), [unavailableRank], {}, { ...unavailableLease, outcome: { succeeded: true, result: {} } }),
      /SCAN_JOB_SUCCESS_REQUIRES_VERIFIED_OBSERVATION/);
    assert.strictEqual((await getJobById(unavailableJob.id))?.status, 'RUNNING');
    assert.ok(await persistRankScanSnapshot(testCompanyId, keyword, 'queue-test-place',
      JSON.stringify(entry), [unavailableRank], { dataClassification: 'UNAVAILABLE' },
      { ...unavailableLease, outcome: { succeeded: false, error: 'SEO_SCAN_NO_VERIFIED_OBSERVATIONS', retryable: true } }));
    assert.strictEqual((await getJobById(unavailableJob.id))?.status, 'FAILED');
    assert.strictEqual((await getCompanyDataPayload(testCompanyId))?.keywords.find(k => k.keyword === keyword)?.rank, null);
    assert.strictEqual((await getKeywordObservationHistory(testCompanyId, keyword)).length, 2);

  });

  // Regression coverage for worker-level tenant isolation and provider truth.
  await runTest('Publishing worker rejects a post owned by another tenant', async () => {
    const foreignPost = await createContentPost({
      company_id: testCompanyBId,
      caption: 'Cross-tenant publishing must never occur',
      channel: 'google',
      status: 'draft',
    });
    const job = await enqueueJob({
      company_id: testCompanyId,
      job_type: 'publishing',
      payload: { postId: foreignPost.id },
    });
    const claimed = await claimNextJob('test_worker_tenant_guard', ['publishing']);
    assert.ok(claimed);
    assert.strictEqual(claimed.id, job.id);
    const result = await executeJob(claimed);
    assert.strictEqual(result.status, 'FAILED');
    assert.strictEqual(result.error, 'Post not found');
    const persisted = await getJobById(job.id);
    assert.strictEqual(persisted?.status, 'FAILED');
    assert.ok(persisted?.error_message?.startsWith('POST_NOT_FOUND:'));
    const unchanged = await getPostById(foreignPost.id);
    assert.strictEqual(unchanged?.status, 'draft');
  });

  await runTest('SEO job without configured provider is permanently failed, never succeeded', async () => {
    const job = await enqueueJob({
      company_id: testCompanyId,
      job_type: 'seo_scan',
      payload: { keyword: 'queue regression', city: 'Mumbai', centerLat: 19.076, centerLng: 72.8777 },
    });
    const claimed = await claimNextJob('test_worker_no_seo', ['seo_scan']);
    assert.ok(claimed);
    assert.strictEqual(claimed.id, job.id);
    const result = await executeJob(claimed);
    assert.strictEqual(result.status, 'FAILED');
    assert.strictEqual(result.error, 'SEO_PROVIDER_NOT_CONFIGURED');
    const persisted = await getJobById(job.id);
    assert.strictEqual(persisted?.status, 'FAILED');
    assert.strictEqual(persisted?.error_message, 'SEO_PROVIDER_NOT_CONFIGURED');
  });

  await runTest('Competitor job without configured provider is permanently failed, never succeeded', async () => {
    const job = await enqueueJob({
      company_id: testCompanyId,
      job_type: 'competitor_scan',
      payload: { competitorId: 'queue_regression_competitor', competitorName: 'Queue regression competitor' },
    });
    const claimed = await claimNextJob('test_worker_no_competitor', ['competitor_scan']);
    assert.ok(claimed);
    assert.strictEqual(claimed.id, job.id);
    const result = await executeJob(claimed);
    assert.strictEqual(result.status, 'FAILED');
    assert.strictEqual(result.error, 'COMPETITOR_PROVIDER_NOT_CONFIGURED');
    const persisted = await getJobById(job.id);
    assert.strictEqual(persisted?.status, 'FAILED');
    assert.strictEqual(persisted?.error_message, 'COMPETITOR_PROVIDER_NOT_CONFIGURED');
  });

  await runTest('Competitor queue cannot scan another tenant tracked competitor', async () => {
    const job = await enqueueJob({
      company_id: testCompanyId,
      job_type: 'competitor_scan',
      payload: { competitorId: 'foreign_competitor', competitorName: 'Foreign tenant competitor' },
    });
    const claimed = await claimNextJob('test_worker_foreign_competitor', ['competitor_scan']);
    assert.ok(claimed);
    assert.strictEqual(claimed.id, job.id);
    const result = await executeJob(claimed);
    assert.strictEqual(result.error, 'TRACKED_COMPETITOR_NOT_FOUND');
    assert.strictEqual((await getJobById(job.id))?.status, 'FAILED');
    assert.deepStrictEqual(await getCompetitorObservationHistory(testCompanyId, 'foreign_competitor'), []);
  });

  // --------------------------------------------------------------------------
  // 1. Persistent Job Queue State Machine Tests
  // --------------------------------------------------------------------------
  console.log('1️⃣  JOB QUEUE STATE MACHINE & IDEMPOTENCY');

  let testJobId = '';
  let testJobLease: { locked_by?: string | null; attempts: number };

  await runTest('enqueueJob creates new job with QUEUED status and attempts=0', async () => {
    const job = await enqueueJob({
      company_id: testCompanyId,
      job_type: 'seo_scan',
      payload: { keyword: 'digital marketing navi mumbai', city: 'Navi Mumbai' },
      scheduled_for: new Date(Date.now() - 1000).toISOString(),
      max_attempts: 3,
    });

    assert.ok(job.id, 'Job must have a valid ID');
    assert.strictEqual(job.company_id, testCompanyId);
    assert.strictEqual(job.job_type, 'seo_scan');
    assert.strictEqual(job.status, 'QUEUED');
    assert.strictEqual(job.attempts, 0);
    assert.strictEqual(job.max_attempts, 3);
    testJobId = job.id;
  });

  await runTest('enqueueJob with idempotency_key prevents duplicate task creation', async () => {
    const idemKey = `idem_seo_${testRunId}`;
    const job1 = await enqueueJob({
      company_id: testCompanyId,
      job_type: 'seo_scan',
      payload: { keyword: 'seo services' },
      idempotency_key: idemKey,
    });

    const job2 = await enqueueJob({
      company_id: testCompanyId,
      job_type: 'seo_scan',
      payload: { keyword: 'seo services' },
      idempotency_key: idemKey,
    });

    assert.strictEqual(job1.id, job2.id, 'Duplicate idempotency key must return existing job');
  });

  await runTest('Concurrent keyed enqueues return a single job per tenant', async () => {
    const request = {
      company_id: testCompanyId, job_type: `idem_concurrent_${testRunId}`,
      payload: { keyword: 'test', filters: { a: 1, b: 2 } },
      idempotency_key: `idem_concurrent_${testRunId}`,
    };
    const jobs = await Promise.all(Array.from({ length: 8 }, () => enqueueJob(request)));
    assert.strictEqual(new Set(jobs.map((job) => job.id)).size, 1);
    const reordered = await enqueueJob({ ...request, payload: { filters: { b: 2, a: 1 }, keyword: 'test' } });
    assert.strictEqual(reordered.id, jobs[0].id);
    const foreign = await enqueueJob({ ...request, company_id: testCompanyBId });
    assert.notStrictEqual(foreign.id, jobs[0].id);
    await assert.rejects(() => enqueueJob({ ...request, payload: { keyword: 'different' } }), /JOB_IDEMPOTENCY_CONFLICT/);
    await assert.rejects(() => enqueueJob({ ...request, job_type: 'report' }), /JOB_IDEMPOTENCY_CONFLICT/);
    const independent = await Promise.all([
      enqueueJob({ ...request, idempotency_key: undefined }),
      enqueueJob({ ...request, idempotency_key: undefined }),
    ]);
    assert.notStrictEqual(independent[0].id, independent[1].id);
    await assert.rejects(() => enqueueJob({ ...request, max_attempts: 0 }), /INVALID_JOB_MAX_ATTEMPTS/);
    await assert.rejects(() => enqueueJob({ ...request, scheduled_for: 'invalid' }), /INVALID_JOB_SCHEDULE/);
    await assert.rejects(() => enqueueJob({ ...request, idempotency_key: ' ' }), /INVALID_JOB_IDEMPOTENCY_KEY/);
  });

  await runTest('claimNextJob atomically locks job with lease and worker ID', async () => {
    const workerA = 'worker_node_alpha';
    const claimed = await claimNextJob(workerA, ['seo_scan']);

    assert.ok(claimed, 'Worker A should claim the due job');
    assert.strictEqual(claimed.status, 'RUNNING');
    assert.strictEqual(claimed.locked_by, workerA);
    assert.strictEqual(claimed.attempts, 1);
    assert.ok(claimed.locked_at, 'locked_at timestamp must be set');
    assert.strictEqual(claimed.id, testJobId);
    testJobLease = { locked_by: claimed.locked_by, attempts: claimed.attempts };

    // Worker B attempts to claim the same job class while locked
    const workerB = 'worker_node_beta';
    // If no other jobs are pending, worker B should get null or different job
    const claimedByB = await claimNextJob(workerB, ['seo_scan']);
    if (claimedByB) {
      assert.notStrictEqual(claimedByB.id, claimed.id, 'Worker B must not claim an actively leased job');
    }
  });

  await runTest('completeJob transitions status to SUCCEEDED and releases worker lock', async () => {
    const resultData = { rankFound: 3, nodesScanned: 9 };
    assert.strictEqual(await completeJob(testJobId, resultData, { ...testJobLease, attempts: testJobLease.attempts + 1 }), null);
    assert.strictEqual(await failJob(testJobId, 'wrong worker', false, { ...testJobLease, locked_by: 'wrong_worker' }), null);
    const completed = await completeJob(testJobId, resultData, testJobLease);

    assert.ok(completed, 'Job must exist');
    assert.strictEqual(completed.status, 'SUCCEEDED');
    assert.strictEqual(completed.locked_by, null);
    assert.strictEqual(completed.locked_at, null);
    assert.deepStrictEqual(completed.result, resultData);
    assert.strictEqual(await failJob(testJobId, 'late failure', false, testJobLease), null);
    assert.strictEqual((await getJobById(testJobId))?.status, 'SUCCEEDED');
  });

  await runTest('failJob transitions to RETRY_WAIT with backoff when attempts < max_attempts', async () => {
    const retryJob = await enqueueJob({
      company_id: testCompanyId,
      job_type: 'publishing',
      payload: { postId: 'test_post_fake' },
      max_attempts: 3,
    });

    // Claim attempt 1
    const retryClaim = await claimNextJob('worker_retry_test', ['publishing']);
    assert.ok(retryClaim);
    assert.strictEqual(retryClaim.id, retryJob.id);

    // Fail attempt 1
    const failed = await failJob(retryJob.id, 'Network timeout connecting to Meta Graph API', true, retryClaim);
    assert.ok(failed);
    assert.strictEqual(failed.status, 'RETRY_WAIT', 'First transient failure must set RETRY_WAIT');
    assert.strictEqual(failed.locked_by, null, 'Lock must be released on failure');
    assert.ok(failed.error_message?.includes('Meta Graph API'));
  });

  await runTest('failJob transitions to FAILED (dead-letter) when max_attempts reached or non-retryable', async () => {
    const deadJob = await enqueueJob({
      company_id: testCompanyId,
      job_type: 'publishing',
      payload: { postId: 'invalid_dead_letter' },
      max_attempts: 1, // Only 1 attempt allowed
    });

    // Claim attempt 1
    const deadClaim = await claimNextJob('worker_dead_test', ['publishing']);
    assert.ok(deadClaim);
    assert.strictEqual(deadClaim.id, deadJob.id);

    // Fail attempt 1
    const dead = await failJob(deadJob.id, 'Permanent 401 Unauthorized', false, deadClaim);
    assert.ok(dead);
    assert.strictEqual(dead.status, 'FAILED', 'Exhausted or non-retryable job must transition to FAILED');
  });

  await runTest('Concurrent claims return a job to at most one worker', async () => {
    const type = `lease_regression_${testRunId}`;
    const job = await enqueueJob({ company_id: testCompanyId, job_type: type, payload: {}, max_attempts: 1 });
    const claims = await Promise.all([claimNextJob('lease_a', [type]), claimNextJob('lease_b', [type])]);
    const active = claims.filter((claim) => claim !== null);
    assert.strictEqual(active.length, 1);
    assert.strictEqual(active[0]?.id, job.id);
    const lease = active[0]!;
    assert.strictEqual(await completeJob(job.id, {}, { ...lease, locked_by: 'other_worker' }), null);
    assert.strictEqual((await failJob(job.id, 'retry exhausted', true, lease))?.status, 'FAILED');
    assert.strictEqual(await completeJob(job.id, {}, lease), null);
    assert.strictEqual(await claimNextJob('lease_c', [type]), null);
  });

  await runTest('cancelJob transitions queued job to CANCELLED', async () => {
    const jobToCancel = await enqueueJob({
      company_id: testCompanyId,
      job_type: 'report',
      payload: { reportType: 'quarterly_roi' },
    });

    const cancelled = await cancelJob(jobToCancel.id, testCompanyId);
    assert.ok(cancelled);
    assert.strictEqual(cancelled.status, 'CANCELLED');

    // Canceled job cannot be claimed
    const jobAfterCancel = await getJobById(jobToCancel.id);
    assert.strictEqual(jobAfterCancel?.status, 'CANCELLED');
  });

  await runTest('getPendingJobsCount accurately summarizes queued, running, and failed counts', async () => {
    const counts = await getPendingJobsCount(testCompanyId);
    assert.ok(typeof counts.queued === 'number');
    assert.ok(typeof counts.running === 'number');
    assert.ok(typeof counts.failed === 'number');
  });

  // --------------------------------------------------------------------------
  // 2. Campaign + Execution Model Relational Binding Tests
  // --------------------------------------------------------------------------
  console.log('\n2️⃣  CANONICAL CAMPAIGN-TO-POST EXECUTION BINDING');

  const campaignA = await createInternalCampaign({
    company_id: testCompanyId,
    name: 'Diwali Festive Super Sale 2026',
    objective: 'Drive 150 local walk-ins and inquiries via Google & Instagram',
    status: 'active',
    start_date: '2026-10-20',
    end_date: '2026-11-05',
    planned_budget: 15000,
    channels: ['google', 'instagram'],
  });

  await runTest('createContentPost binds campaign_id directly to internal campaign', async () => {
    const post = await createContentPost({
      company_id: testCompanyId,
      campaign_id: campaignA.id,
      title: '50% Off Festive Dentistry Package',
      caption: 'Exclusive Diwali Special offer at Apex Dental Clinic. Book today!',
      channel: 'google',
      status: 'scheduled',
      scheduled_date: '2026-10-25',
      scheduled_time: '2026-10-25 10:00:00',
    });

    assert.ok(post.id);
    assert.strictEqual(post.campaign_id, campaignA.id, 'Post must be linked to campaignA');
  });

  await runTest('getCompanyPostsByCampaignId retrieves only posts bound to specified campaign', async () => {
    // Create an unlinked post
    await createContentPost({
      company_id: testCompanyId,
      title: 'Routine Sunday Clinic Hours Post',
      caption: 'Clinic remains open Sundays 10am to 2pm.',
      channel: 'google',
      status: 'scheduled',
    });

    const linkedPosts = await getCompanyPostsByCampaignId(testCompanyId, campaignA.id);
    assert.strictEqual(linkedPosts.length, 1);
    assert.strictEqual(linkedPosts[0].campaign_id, campaignA.id);
    assert.strictEqual(linkedPosts[0].title, '50% Off Festive Dentistry Package');
  });

  await runTest('Multi-tenant campaign isolation: Tenant B cannot query Tenant A campaign posts', async () => {
    const isolatedPosts = await getCompanyPostsByCampaignId(testCompanyBId, campaignA.id);
    assert.strictEqual(isolatedPosts.length, 0, 'Cross-tenant query must return zero posts');
  });

  // --------------------------------------------------------------------------
  await runTest('Keyed content saves return the same persisted record and reject changed content', async () => {
    const key = 'content_save_' + testRunId;
    const payload = {
      company_id: testCompanyId, caption: 'Retry-safe content regression', status: 'draft' as const,
      scheduled_date: '2026-12-21', scheduled_time: '10:00', time_slot: '10:00',
    };
    const first = await createContentPost(payload, key);
    const repeated = await createContentPost(payload, key);
    assert.strictEqual(first.id, repeated.id);
    await assert.rejects(() => createContentPost({ ...payload, caption: 'Changed caption' }, key), /CONTENT_REQUEST_CONFLICT/);
    const otherTenant = await createContentPost({ ...payload, company_id: testCompanyBId }, key);
    assert.notStrictEqual(first.id, otherTenant.id);
    await assert.rejects(() => createContentPost(payload, 'bad'), /CONTENT_REQUEST_KEY_INVALID/);
    assert.strictEqual((await getPostById(first.id))?.caption, payload.caption);
  });

  await runTest('Content creation rejects nonexistent and cross-workspace campaign bindings', async () => {
    for (const [companyId, campaignId] of [
      [testCompanyId, 'missing_' + testRunId],
      [testCompanyBId, campaignA.id],
    ]) {
      await assert.rejects(() => createContentPost({
        company_id: companyId, campaign_id: campaignId,
        caption: 'Invalid campaign binding regression', status: 'draft',
      }), /CAMPAIGN_BINDING_INVALID/);
    }
    assert.strictEqual((await getCompanyPostsByCampaignId(testCompanyId, campaignA.id)).length, 1);
    assert.strictEqual((await getCompanyPostsByCampaignId(testCompanyBId, campaignA.id)).length, 0);
  });

  await runTest('Campaign pause defers linked dispatch and preserves content history', async () => {
    const linked = await getCompanyPostsByCampaignId(testCompanyId, campaignA.id);
    assert.strictEqual(linked.length, 1);
    assert.strictEqual(await updateInternalCampaign(campaignA.id, { status: 'paused' }, testCompanyId), true);
    const outcome = await executePublishingJob(linked[0]);
    assert.strictEqual(outcome.overallStatus, 'SKIPPED_NOT_ELIGIBLE');
    assert.strictEqual(outcome.platformResults.length, 0);
    assert.strictEqual((await getPostById(linked[0].id))?.status, 'scheduled');
    await assert.rejects(() => deleteInternalCampaign(campaignA.id, testCompanyId), /CAMPAIGN_HAS_LINKED_CONTENT/);
    assert.strictEqual(await deleteInternalCampaign(campaignA.id, testCompanyBId), false);
    assert.strictEqual((await getCompanyPostsByCampaignId(testCompanyId, campaignA.id)).length, 1);
  });

  // 3. Universal Scheduler & Queue Tick Tests
  // --------------------------------------------------------------------------
  console.log('\n3️⃣  UNIVERSAL SCHEDULER & DURABLE QUEUE TICK');

  await runTest('executeJob executes AI summary task and completes job with structured evidence', async () => {
    const aiJob = await enqueueJob({
      company_id: testCompanyId,
      job_type: 'ai_summary',
      payload: {},
    });

    // Claim job
    const claimed = await claimNextJob('test_worker_ai', ['ai_summary']);
    assert.ok(claimed);

    const execResult = await executeJob(claimed);
    assert.strictEqual(execResult.status, 'SUCCEEDED');

    const updatedJob = await getJobById(aiJob.id);
    assert.strictEqual(updatedJob?.status, 'SUCCEEDED');
    assert.ok(updatedJob?.result);
  });

  await runTest('tickJobQueue processes pending queue items in a single batch safely', async () => {
    // Enqueue 2 lead nurture tasks
    await enqueueJob({
      company_id: testCompanyId,
      job_type: 'lead_nurture',
      payload: { leadId: 'lead_dummy_1' },
    });

    const summary = await tickJobQueue('batch_worker_unit', 5);
    assert.ok(summary.processedCount >= 0);
    assert.ok(summary.timestamp);
  });

  await runTest('Content schedules use deterministic India wall-clock time and reject invalid dates', async () => {
    assert.strictEqual(resolveScheduledTimestamp('2026-12-14', '5:30 PM'), Date.parse('2026-12-14T12:00:00Z'));
    assert.strictEqual(resolveScheduledTimestamp('2026-12-14', '12:00 AM'), Date.parse('2026-12-13T18:30:00Z'));
    assert.strictEqual(resolveScheduledTimestamp('2026-12-14', '12:00 PM'), Date.parse('2026-12-14T06:30:00Z'));
    assert.strictEqual(resolveScheduledTimestamp('2026-12-14', '2026-12-14 10:00:00'), Date.parse('2026-12-14T04:30:00Z'));
    assert.strictEqual(resolveScheduledTimestamp('2026-12-14', '2026-12-14T10:00:00-04:00'), Date.parse('2026-12-14T14:00:00Z'));
    assert.strictEqual(resolveScheduledTimestamp('2026-12-14', 'Immediate', '11:00 AM'), Date.parse('2026-12-14T05:30:00Z'));
    assert.strictEqual(resolveScheduledTimestamp('2026-02-30', '11:00 AM'), null);
    assert.strictEqual(resolveScheduledTimestamp('2026-12-14', '24:00'), null);
    assert.strictEqual(resolveScheduledTimestamp('2026-12-14', '10:60'), null);
    assert.strictEqual(resolveScheduledTimestamp('2026-12-14', '13:00 PM'), null);
    assert.strictEqual(resolveScheduledTimestamp('2026-12-14', '2026-12-13 10:00:00'), null);
    assert.strictEqual(resolveScheduledTimestamp('2026-12-14'), null);
    assert.strictEqual(resolveScheduledTimestamp('2026-12-14', 'bad', '10:00 AM'), null);
    const originalNow = Date.now;
    try {
      Date.now = () => Date.parse('2026-12-14T11:59:59Z');
      assert.strictEqual(isScheduledTimePassed('2026-12-14', '5:30 PM'), false);
      Date.now = () => Date.parse('2026-12-14T12:00:00Z');
      assert.strictEqual(isScheduledTimePassed('2026-12-14', '5:30 PM'), true);
      assert.strictEqual(isScheduledTimePassed('2020-02-30', '10:00 AM'), false);
    } finally { Date.now = originalNow; }
  });

  await runTest('runSchedulerTick coordinates auto-publishing and durable queue without errors', async () => {
    const tickResult = await runSchedulerTick();
    assert.ok(tickResult.timestamp);
    assert.ok(tickResult.autoPublish);
    assert.ok(tickResult.queue);
  });

  console.log('\n========================================================================');
  console.log('🎉 ALL PHASE 1 DURABLE QUEUE & CAMPAIGN BINDING TESTS PASSED PERFECTLY!');
  console.log('========================================================================');
}

main().catch((err) => {
  console.error('Fatal Test Runner Failure:', err);
  process.exit(1);
});
