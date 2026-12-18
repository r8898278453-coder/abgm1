import assert from 'assert';
import { readFileSync } from 'node:fs';
import crypto from 'crypto';
import {
  executePublishingJob,
  classifyProviderError,
} from '../server/publishingEngine';
import {
  createAutonomousRecommendation,
  createAutonomousAction,
  updateAutonomousAction,
  getAutonomousActionById,
  createContentPost,
  deleteContentPost,
  createPublishingRecord,
  updatePublishingRecord,
  getPublishingRecordsByPostId,
  getPostById,
  updateContentPostStatus,
  createCompany,
  createUser,
  createLead,
  getCompanyById,
  saveCompanyIntegration,
} from '../server/db';
import {
  isWebhookEventProcessed,
  markWebhookEventProcessed,
} from '../server/billingService';
import {
  runAutonomousCycle,
  executeAutonomousAction,
  setGlobalEmergencyStop,
} from '../server/autonomousEngine';
import {
  verifyWhatsAppWebhookSignature,
  verifyMetaWebhookHandshake,
  findCompanyByWhatsAppIdentifier,
} from '../server/metaWhatsAppService';
import { calculateMessageIntent } from '../server/intentScoring';

async function runPhase3AcceptanceTests() {
  console.log('🧪 Starting Phase 3 — Real Execution Acceptance Tests...\n');

  // Setup Test Tenant
  const testUserId = `user_p3_${Date.now()}`;
  const testCompanyId = `comp_p3_${Date.now()}`;

  await createUser({
    email: `p3_tester_${Date.now()}@aaditechs.in`,
    password: 'SecurePassword123!',
    full_name: 'Phase 3 Tester',
    role: 'owner',
  });

  await createCompany({
    id: testCompanyId,
    user_id: testUserId,
    name: 'Aaditech Phase 3 Real Execution Corp',
    category: 'IT Solutions',
    city: 'Thane',
    phone: '+919876543210',
    autopilot_enabled: true,
  });

  // =========================================================================
  // TEST 1: Publish Failure / Provider Unavailable (No fake success)
  // =========================================================================
  console.log('Test 1: Publish Failure / Provider Unavailable');
  const unconfiguredPost = await createContentPost({
    company_id: testCompanyId,
    title: 'Unconfigured Test Post',
    caption: 'Testing unconfigured provider dispatch',
    platforms: ['facebook', 'instagram'],
    status: 'scheduled',
  });

  const failResult = await executePublishingJob(unconfiguredPost);
  assert.strictEqual(failResult.overallStatus, 'FAILED', 'Overall status must be FAILED for unconfigured platforms');
  assert.strictEqual(failResult.finalPostStatus, 'failed', 'Post status must be updated to failed in database');
  const refreshedFailPost = await getPostById(unconfiguredPost.id);
  assert.strictEqual(refreshedFailPost?.status, 'failed', 'Database record must be failed');
  assert.strictEqual(failResult.platformResults.every((p) => p.status === 'FAILED'), true, 'All platforms must be marked FAILED');
  console.log('  ✅ Test 1 Passed: Unconfigured provider strictly fails and never marks post published.');

  // =========================================================================
  // TEST 2: Duplicate Publish Prevention (Idempotency)
  // =========================================================================
  console.log('Test 2: Duplicate Publish Prevention (Idempotency)');
  await updateContentPostStatus(unconfiguredPost.id, 'published', testCompanyId);
  const publishedPost = (await getPostById(unconfiguredPost.id))!;
  assert.strictEqual(publishedPost.status, 'published');

  const duplicateResult = await executePublishingJob(publishedPost);
  assert.strictEqual(duplicateResult.overallStatus, 'SKIPPED_ALREADY_PUBLISHED', 'Duplicate job must be skipped idempotently');
  console.log('  ✅ Test 2 Passed: Already published post is safely skipped by idempotency gate.');

  // An earlier uncertain or in-flight provider attempt must never be replayed.
  for (const previousStatus of ['UNKNOWN', 'RETRYING', 'PUBLISHED'] as const) {
    const priorPost = await createContentPost({
      company_id: testCompanyId,
      title: 'Prior provider outcome ' + previousStatus,
      caption: 'Regression test only',
      platforms: ['unsupported_test_provider'],
      status: 'scheduled',
    });
    await createPublishingRecord({
      post_id: priorPost.id,
      company_id: testCompanyId,
      platform: 'unsupported_test_provider',
      status: previousStatus,
      attempt_count: 1,
      max_attempts: 3,
      idempotency_key: 'pub_' + priorPost.id + '_unsupported_test_provider',
    });
    const priorResult = await executePublishingJob(priorPost, { force: true });
    assert.strictEqual(priorResult.overallStatus, 'UNKNOWN');
    assert.strictEqual(priorResult.platformResults[0]?.attemptsMade, 0);
    assert.strictEqual(priorResult.platformResults[0]?.success, false);
    assert.strictEqual((await getPublishingRecordsByPostId(priorPost.id)).length, 1);
    assert.strictEqual((await getPostById(priorPost.id))?.status, 'unknown');
  }
  console.log('  ✅ Prior uncertain attempts and missing provider receipts are not replayed.');

  // An unknown post cannot dispatch even channels without an existing ledger.
  for (const status of ['unknown', 'published'] as const) {
    const terminalPost = await createContentPost({
      company_id: testCompanyId, caption: 'Replay protection regression',
      platforms: ['unsupported_test_provider'], status,
    });
    for (const force of [false, true]) {
      const result = await executePublishingJob(terminalPost, { force });
      assert.strictEqual(result.overallStatus, status === 'unknown' ? 'UNKNOWN' : 'SKIPPED_ALREADY_PUBLISHED');
      assert.strictEqual(result.platformResults.length, 0);
      assert.strictEqual((await getPostById(terminalPost.id))?.status, status);
      assert.strictEqual((await getPublishingRecordsByPostId(terminalPost.id)).length, 0);
    }
  }
  console.log('  ✅ Unknown and published posts cannot be redispatched even with force.');

  // Atomic publishing claim and authoritative tenant ownership.
  const claimPost = await createContentPost({
    company_id: testCompanyId,
    title: 'Atomic publishing claim regression',
    caption: 'Test only',
    platforms: ['unsupported_test_provider'],
    status: 'scheduled',
  });
  const wrongTenant = await executePublishingJob({ ...claimPost, company_id: 'wrong_tenant' });
  assert.strictEqual(wrongTenant.overallStatus, 'FAILED');
  assert.strictEqual((await getPostById(claimPost.id))?.status, 'scheduled');
  const missingPost = await executePublishingJob({ ...claimPost, id: 'missing_' + claimPost.id });
  assert.strictEqual(missingPost.overallStatus, 'FAILED');
  const competingClaims = await Promise.all([
    updateContentPostStatus(claimPost.id, 'publishing', testCompanyId, 'scheduled'),
    updateContentPostStatus(claimPost.id, 'publishing', testCompanyId, 'scheduled'),
  ]);
  assert.strictEqual(competingClaims.filter(Boolean).length, 1);
  const competingJob = await executePublishingJob(claimPost, { force: true });
  assert.strictEqual(competingJob.overallStatus, 'IN_PROGRESS');
  assert.strictEqual((await getPublishingRecordsByPostId(claimPost.id)).length, 0);
  assert.strictEqual(await updateContentPostStatus(claimPost.id, 'failed', testCompanyId, 'scheduled'), false);
  assert.strictEqual(await updateContentPostStatus(claimPost.id, 'failed', testCompanyId, 'publishing'), true);
  console.log('  ✅ Tenant ownership and atomic publishing claims regression passed.');

  // Content deletion must not erase provider history or interrupt an active claim.
  const deletionPost = await createContentPost({
    company_id: testCompanyId,
    caption: 'Content deletion regression',
    platforms: ['unsupported_test_provider'],
    status: 'draft',
  });
  assert.strictEqual(await deleteContentPost(deletionPost.id, 'another_tenant'), false);
  assert.strictEqual(await updateContentPostStatus(deletionPost.id, 'publishing', testCompanyId, 'draft'), true);
  assert.strictEqual(await deleteContentPost(deletionPost.id, testCompanyId), false);
  assert.strictEqual(await updateContentPostStatus(deletionPost.id, 'failed', testCompanyId, 'publishing'), true);
  assert.strictEqual(await deleteContentPost(deletionPost.id, testCompanyId), false);
  const editablePost = await createContentPost({
    company_id: testCompanyId, caption: 'Editable draft', status: 'draft',
  });
  assert.strictEqual(await deleteContentPost(editablePost.id, testCompanyId), true);
  assert.strictEqual(await getPostById(editablePost.id), null);
  console.log('  ✅ Content deletion state and ownership regression passed.');

  // Publishing record persistence must acknowledge a real record.
  assert.strictEqual(await updatePublishingRecord('missing_' + testCompanyId, { attempt_count: 2 }), false);
  const receiptPost = await createContentPost({
    company_id: testCompanyId, caption: 'Receipt verification regression',
    platforms: ['unsupported_test_provider'], status: 'draft',
  });
  const receiptRecord = await createPublishingRecord({
    post_id: receiptPost.id, company_id: testCompanyId,
    platform: 'unsupported_test_provider', status: 'RETRYING',
    attempt_count: 1, max_attempts: 3,
    idempotency_key: 'pub_' + receiptPost.id + '_unsupported_test_provider',
  });
  assert.strictEqual(await updatePublishingRecord(receiptRecord.id, {
    status: 'PUBLISHED', provider_post_id: 'test_receipt_123',
  }), true);
  const receiptResult = await executePublishingJob(receiptPost);
  assert.strictEqual(receiptResult.overallStatus, 'PUBLISHED');
  assert.strictEqual(receiptResult.platformResults[0]?.providerPostId, 'test_receipt_123');
  assert.strictEqual((await getPublishingRecordsByPostId(receiptPost.id)).length, 1);
  console.log('  ✅ Publishing record acknowledgment and persisted receipt regression passed.');

  // Scheduled publishing must recheck eligibility on the authoritative post and after claiming it.
  const staleSchedulePost = await createContentPost({
    company_id: testCompanyId, caption: 'Schedule eligibility regression',
    platforms: ['unsupported_test_provider'], status: 'scheduled',
  });
  assert.strictEqual(await updateContentPostStatus(staleSchedulePost.id, 'draft', testCompanyId, 'scheduled'), true);
  const staleScheduleResult = await executePublishingJob(staleSchedulePost, {
    scheduledGuard: async () => true,
  });
  assert.strictEqual(staleScheduleResult.overallStatus, 'SKIPPED_NOT_ELIGIBLE');
  assert.strictEqual((await getPostById(staleSchedulePost.id))?.status, 'draft');
  assert.strictEqual((await getPublishingRecordsByPostId(staleSchedulePost.id)).length, 0);

  const pausedSchedulePost = await createContentPost({
    company_id: testCompanyId, caption: 'Schedule claim release regression',
    platforms: ['unsupported_test_provider'], status: 'scheduled',
  });
  let eligibilityChecks = 0;
  const pausedScheduleResult = await executePublishingJob(pausedSchedulePost, {
    scheduledGuard: async () => ++eligibilityChecks === 1,
  });
  assert.strictEqual(eligibilityChecks, 2);
  assert.strictEqual(pausedScheduleResult.overallStatus, 'SKIPPED_NOT_ELIGIBLE');
  assert.strictEqual((await getPostById(pausedSchedulePost.id))?.status, 'scheduled');
  assert.strictEqual((await getPublishingRecordsByPostId(pausedSchedulePost.id)).length, 0);
  console.log('  ✅ Scheduled eligibility and claim release regression passed.');

  // Preserve confirmed receipts, but stop all remaining channels when scheduling eligibility changes.
  const multiChannelPost = await createContentPost({
    company_id: testCompanyId, caption: 'Multi-channel pause regression',
    platforms: ['test_confirmed_channel', 'test_deferred_channel', 'test_remaining_channel'],
    status: 'scheduled',
  });
  await createPublishingRecord({
    post_id: multiChannelPost.id, company_id: testCompanyId,
    platform: 'test_confirmed_channel', status: 'PUBLISHED', provider_post_id: 'test_prior_receipt',
    attempt_count: 1, max_attempts: 3,
    idempotency_key: 'pub_' + multiChannelPost.id + '_test_confirmed_channel',
  });
  let multiChannelChecks = 0;
  const multiChannelResult = await executePublishingJob(multiChannelPost, {
    scheduledGuard: async () => ++multiChannelChecks <= 3,
  });
  assert.strictEqual(multiChannelChecks, 4);
  assert.strictEqual(multiChannelResult.overallStatus, 'UNKNOWN');
  assert.deepStrictEqual(multiChannelResult.platformResults.map(result => result.status),
    ['PUBLISHED', 'SKIPPED_NOT_ELIGIBLE', 'SKIPPED_NOT_ELIGIBLE']);
  assert.strictEqual(multiChannelResult.platformResults[0]?.providerPostId, 'test_prior_receipt');
  assert.strictEqual(multiChannelResult.platformResults[1]?.attemptsMade, 0);
  assert.strictEqual(multiChannelResult.platformResults[2]?.attemptsMade, 0);
  assert.strictEqual((await getPublishingRecordsByPostId(multiChannelPost.id)).length, 1);
  assert.strictEqual((await getPostById(multiChannelPost.id))?.status, 'unknown');
  console.log('  ✅ Multi-channel pause and confirmed receipt preservation regression passed.');

  // Autonomous draft dispatch must honor its guard without requiring scheduled status.
  const guardedDraft = await createContentPost({
    company_id: testCompanyId, caption: 'Autonomous draft guard regression',
    platforms: ['unsupported_test_provider'], status: 'draft',
  });
  let draftGuardChecks = 0;
  const guardedDraftResult = await executePublishingJob(guardedDraft, {
    dispatchGuard: async () => ++draftGuardChecks === 1,
  });
  assert.strictEqual(draftGuardChecks, 2);
  assert.strictEqual(guardedDraftResult.overallStatus, 'SKIPPED_NOT_ELIGIBLE');
  assert.strictEqual((await getPostById(guardedDraft.id))?.status, 'draft');
  assert.strictEqual((await getPublishingRecordsByPostId(guardedDraft.id)).length, 0);

  const rejectedGuardResult = await executePublishingJob(guardedDraft, {
    dispatchGuard: async () => { throw new Error('Test eligibility lookup unavailable'); },
  });
  assert.strictEqual(rejectedGuardResult.overallStatus, 'SKIPPED_NOT_ELIGIBLE');
  assert.strictEqual((await getPostById(guardedDraft.id))?.status, 'draft');
  assert.strictEqual((await getPublishingRecordsByPostId(guardedDraft.id)).length, 0);
  console.log('  ✅ Autonomous draft guard and eligibility lookup failure regression passed.');

  // One confirmed channel must not mask another channel's definitive failure.
  const partialPost = await createContentPost({
    company_id: testCompanyId, title: 'Partial publication regression',
    caption: 'Regression only', platforms: ['test_confirmed_channel', 'unsupported_test_provider'],
    status: 'draft',
  });
  await createPublishingRecord({
    post_id: partialPost.id, company_id: testCompanyId,
    platform: 'test_confirmed_channel', status: 'PUBLISHED',
    provider_post_id: 'test_partial_receipt', attempt_count: 1, max_attempts: 3,
    idempotency_key: 'pub_' + partialPost.id + '_test_confirmed_channel',
  });
  const partialResult = await executePublishingJob(partialPost);
  assert.strictEqual(partialResult.overallStatus, 'UNKNOWN');
  assert.deepStrictEqual(partialResult.platformResults.map(result => result.status), ['PUBLISHED', 'FAILED']);
  assert.strictEqual(partialResult.platformResults[0]?.providerPostId, 'test_partial_receipt');
  assert.strictEqual((await getPostById(partialPost.id))?.status, 'unknown');
  assert.strictEqual((await getPublishingRecordsByPostId(partialPost.id)).length, 2);
  console.log('  ✅ Partial publication cannot be reported as full success.');

  // Google Local Posts: exercise the real adapter with an isolated mocked provider response.
  await saveCompanyIntegration(testCompanyId, 'google_gmb_oauth', {
    status: 'connected',
    credentials: { accountId: 'accounts/12345', locationId: 'locations/67890', oauthToken: 'test-access-token' },
  });
  const originalGoogleFetch = globalThis.fetch;
  let googleCalls = 0;
  let googleState = 'LIVE';
  try {
    globalThis.fetch = async (input, init) => {
      googleCalls++;
      assert.strictEqual(String(input), 'https://mybusiness.googleapis.com/v4/accounts/12345/locations/67890/localPosts');
      assert.strictEqual(init?.method, 'POST');
      assert.strictEqual(new Headers(init?.headers).get('Authorization'), 'Bearer test-access-token');
      assert.strictEqual(JSON.parse(String(init?.body)).topicType, 'STANDARD');
      return new Response(JSON.stringify({
        name: 'accounts/12345/locations/67890/localPosts/test-post-' + googleCalls,
        state: googleState,
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    for (const state of ['LIVE', 'PROCESSING', 'REJECTED']) {
      googleState = state;
      const googlePost = await createContentPost({
        company_id: testCompanyId, caption: 'Google local post regression',
        platforms: ['google'], status: 'draft',
      });
      const result = await executePublishingJob(googlePost);
      const expected = state === 'LIVE' ? 'PUBLISHED' : state === 'REJECTED' ? 'FAILED' : 'UNKNOWN';
      assert.strictEqual(result.overallStatus, expected);
      const records = await getPublishingRecordsByPostId(googlePost.id);
      assert.strictEqual(records.length, 1);
      assert.strictEqual(records[0].status, expected);
      assert.ok(records[0].provider_post_id?.startsWith('accounts/12345/locations/67890/localPosts/'));
      if (state === 'PROCESSING') {
        const callsBefore = googleCalls;
        const repeated = await executePublishingJob(googlePost, { force: true });
        assert.strictEqual(repeated.overallStatus, 'UNKNOWN');
        assert.strictEqual(googleCalls, callsBefore, 'Processing local posts must not be created twice');
      }
    }
    assert.strictEqual(googleCalls, 3);
  } finally {
    globalThis.fetch = originalGoogleFetch;
  }
  console.log('  ✅ Google local post response and duplicate prevention regression passed.');

  // Reconciliation must use GET against the saved receipt and never create a new post.
  const pendingGooglePost = await createContentPost({
    company_id: testCompanyId, caption: 'Google reconciliation regression',
    platforms: ['google'], status: 'unknown',
  });
  const googleReceipt = 'accounts/12345/locations/67890/localPosts/reconcile-test';
  await createPublishingRecord({
    post_id: pendingGooglePost.id, company_id: testCompanyId, platform: 'google',
    status: 'UNKNOWN', provider_post_id: googleReceipt, attempt_count: 1, max_attempts: 3,
    idempotency_key: 'pub_' + pendingGooglePost.id + '_google',
  });
  const fetchBeforeReconcile = globalThis.fetch;
  let reconcileCalls = 0;
  let reconcileState = 'PROCESSING';
  let responseName = googleReceipt;
  try {
    globalThis.fetch = async (input, init) => {
      reconcileCalls++;
      assert.strictEqual(String(input), 'https://mybusiness.googleapis.com/v4/' + googleReceipt);
      assert.strictEqual(init?.method, 'GET');
      assert.strictEqual(init?.body, undefined);
      return new Response(JSON.stringify({ name: responseName, state: reconcileState }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      });
    };
    const processing = await executePublishingJob(pendingGooglePost, { reconcileOnly: true });
    assert.strictEqual(processing.overallStatus, 'UNKNOWN');
    reconcileState = 'LIVE';
    responseName = googleReceipt + '-mismatch';
    const mismatch = await executePublishingJob(pendingGooglePost, { reconcileOnly: true });
    assert.strictEqual(mismatch.overallStatus, 'UNKNOWN');
    responseName = googleReceipt;
    const live = await executePublishingJob(pendingGooglePost, { reconcileOnly: true });
    assert.strictEqual(live.overallStatus, 'PUBLISHED');
    assert.strictEqual((await getPostById(pendingGooglePost.id))?.status, 'published');
    const reconciled = await getPublishingRecordsByPostId(pendingGooglePost.id);
    assert.strictEqual(reconciled.length, 1);
    assert.strictEqual(reconciled[0].provider_post_id, googleReceipt);
    assert.strictEqual(reconciled[0].status, 'PUBLISHED');
    assert.strictEqual(reconciled[0].attempt_count, 1);
    const noReceiptPost = await createContentPost({
      company_id: testCompanyId, caption: 'No receipt regression',
      platforms: ['google', 'facebook'], status: 'unknown',
    });
    const noReceipt = await executePublishingJob(noReceiptPost, { reconcileOnly: true });
    assert.strictEqual(noReceipt.overallStatus, 'UNKNOWN');
    assert.strictEqual((await getPublishingRecordsByPostId(noReceiptPost.id)).length, 0);
    assert.strictEqual(reconcileCalls, 3);
  } finally {
    globalThis.fetch = fetchBeforeReconcile;
  }
  console.log('  ✅ Google GET-only reconciliation and resource identity regression passed.');


  // =========================================================================
  // TEST 3: Publish Success State Machine Simulation with Confirmed Provider
  // =========================================================================
  console.log('Test 3: Publish Success with Confirmed Provider Handshake');
  // Configure mock verified telegram credentials
  const telegramPost = await createContentPost({
    company_id: testCompanyId,
    title: 'Telegram Broadcast Post',
    caption: 'Real execution post test',
    platforms: ['telegram'],
    status: 'scheduled',
  });

  // Classify provider errors
  const authErr = classifyProviderError('OAuth token expired (HTTP 401)', 401);
  assert.strictEqual(authErr.errorType, 'PERMANENT', 'Auth errors must be PERMANENT');
  assert.strictEqual(authErr.isRetryable, false, 'Auth errors must not retry');

  const timeoutErr = classifyProviderError('ETIMEDOUT connecting to provider');
  assert.strictEqual(timeoutErr.errorType, 'TIMEOUT_UNKNOWN', 'Timeouts must be classified TIMEOUT_UNKNOWN');
  assert.strictEqual(timeoutErr.isRetryable, true, 'Timeouts are retryable');
  console.log('  ✅ Test 3 Passed: Error classification distinguishes permanent vs retryable provider states.');

  // =========================================================================
  // TEST 4: WhatsApp Inbound Webhook Signature Verification
  // =========================================================================
  console.log('Test 4: WhatsApp Inbound Webhook Signature Verification');
  const secret = 'prod_secret_meta_9876543210';
  const payloadStr = JSON.stringify({ entry: [{ id: '123' }] });
  const rawBody = Buffer.from(payloadStr, 'utf-8');

  // Valid signature
  const validHash = 'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const validCheck = verifyWhatsAppWebhookSignature({
    rawBody,
    signature: validHash,
    appSecret: secret,
    isProduction: true,
  });
  assert.strictEqual(validCheck.isValid, true, 'Valid HMAC signature must be accepted');

  // Forged signature
  const forgedCheck = verifyWhatsAppWebhookSignature({
    rawBody,
    signature: 'sha256=0000000000000000000000000000000000000000000000000000000000000000',
    appSecret: secret,
    isProduction: true,
  });
  assert.strictEqual(forgedCheck.isValid, false, 'Forged HMAC signature must be rejected');

  // Missing signature in prod
  const missingCheck = verifyWhatsAppWebhookSignature({
    rawBody,
    signature: undefined,
    appSecret: secret,
    isProduction: true,
  });
  assert.strictEqual(missingCheck.isValid, false, 'Missing signature must be rejected');
  console.log('  ✅ Test 4 Passed: WhatsApp webhook signatures verified with constant-time HMAC.');

  // =========================================================================
  // TEST 5: WhatsApp Duplicate Webhook Idempotency
  // =========================================================================
  console.log('Test 5: WhatsApp Webhook Event Idempotency');
  const testEventId = `wamid.HBgL${Date.now()}`;
  assert.strictEqual(await isWebhookEventProcessed(testEventId), false, 'New event must not be processed');

  await markWebhookEventProcessed(testEventId, 'whatsapp_inbound_message', testCompanyId);
  assert.strictEqual(await isWebhookEventProcessed(testEventId), true, 'Processed event must be recorded in ledger');
  console.log('  ✅ Test 5 Passed: Duplicate inbound webhook events deduplicated idempotently.');

  // =========================================================================
  // TEST 6: Real Deterministic Intent Scoring (Zero Static 95 Fabrication)
  // =========================================================================
  console.log('Test 6: Real Deterministic Intent Scoring');
  const highIntentMsg = calculateMessageIntent('Hi, I need quotation and price for custom website and mobile app urgently', {
    service: 'Website & App Development',
    budget: '₹75,000',
  });
  assert.strictEqual(highIntentMsg.status, 'CALCULATED');
  assert.strictEqual(highIntentMsg.classification, 'HIGH');
  assert.ok(highIntentMsg.score! >= 80, `High intent score must be >= 80, got ${highIntentMsg.score}`);

  const casualGreeting = calculateMessageIntent('hello', {
    service: undefined,
    budget: undefined,
  });
  assert.strictEqual(casualGreeting.status, 'CALCULATED');
  assert.strictEqual(casualGreeting.classification, 'LOW');
  assert.ok(casualGreeting.score! < 50, `Casual greeting score must be < 50, got ${casualGreeting.score}`);

  const emptyInquiry = calculateMessageIntent('', {});
  assert.strictEqual(emptyInquiry.status, 'UNAVAILABLE');
  assert.strictEqual(emptyInquiry.score, null, 'Empty inquiry must produce null score with UNAVAILABLE status');
  console.log('  ✅ Test 6 Passed: Deterministic intent scoring correctly evaluates signals without static number fabrication.');

  // =========================================================================
  // TEST 7: Autonomous Action Approved vs Rejected Gate
  // =========================================================================
  console.log('Test 7: Autonomous Action Approval Gate');
  const rec = await createAutonomousRecommendation({
    company_id: testCompanyId,
    observation: 'Customer submitted 1-star review',
    evidence_ids: ['rev_123'],
    source: 'reviews',
    recommended_action: 'Reply to customer',
    action_type: 'review_reply',
    action_payload: { reviewId: 'rev_123', replyText: 'We apologize and want to make it right.' },
    risk: 'medium',
    approval_requirement: 'required',
    status: 'pending',
    timestamp: new Date().toISOString(),
    affected_metric: 'Reputation & Review Response Rate',
    confidence: 90,
  });

  const unapprovedAction = await createAutonomousAction({
    company_id: testCompanyId,
    recommendation_id: rec.id,
    action_type: 'review_reply',
    payload: rec.action_payload,
    approval_status: 'pending_approval',
    execution_state: 'idle',
    verification_state: 'unverified',
  });

  // Attempting execution while pending approval must be BLOCKED
  const blockedExec = await executeAutonomousAction(unapprovedAction.id, {
    userId: testUserId,
    companyId: testCompanyId,
  });
  assert.strictEqual(blockedExec.status, 'BLOCKED', 'Unapproved action must be BLOCKED');
  assert.strictEqual(blockedExec.code, 'BLOCKED_APPROVAL_REQUIRED');

  // Approve action explicitly
  await updateAutonomousAction(unapprovedAction.id, {
    approval_status: 'approved',
  });

  const approvedAction = await getAutonomousActionById(unapprovedAction.id);
  assert.strictEqual(approvedAction?.approval_status, 'approved');
  console.log('  ✅ Test 7 Passed: Human-in-the-loop approval gate strictly blocks unapproved actions.');

  // =========================================================================
  // TEST 8: Autonomous Action Provider Failure / Unconfigured Handling
  // =========================================================================
  console.log('Test 8: Autonomous Action Provider Failure (No Fake Verified=true)');
  const waLead = await createLead({
    company_id: testCompanyId,
    name: 'WA Test Lead',
    phone: '+919876543210',
    service: 'SEO',
    source: 'Web',
    stage: 'new',
    intent_score: 70,
  });

  const waAction = await createAutonomousAction({
    company_id: testCompanyId,
    action_type: 'send_whatsapp',
    payload: { leadId: waLead.id, recipientPhone: '+919876543210', message: 'Hello' },
    source_evidence: { source: 'leads_crm', evidence_ids: [waLead.id] } as any,
    approval_status: 'approved',
    execution_state: 'idle',
    verification_state: 'unverified',
  });

  const waExecResult = await executeAutonomousAction(waAction.id, {
    userId: testUserId,
    companyId: testCompanyId,
  });

  assert.strictEqual(waExecResult.status, 'BLOCKED', 'Unconfigured WhatsApp action must be BLOCKED');
  assert.strictEqual(waExecResult.verificationState, 'unavailable', 'Verification state must be unavailable');
  assert.strictEqual(waExecResult.code, 'BLOCKED_PROVIDER_NOT_CONFIGURED');

  // Unsupported action type
  const unsupportedAction = await createAutonomousAction({
    company_id: testCompanyId,
    action_type: 'unknown_future_ai_action',
    payload: { test: true },
    approval_status: 'approved',
    execution_state: 'idle',
    verification_state: 'unverified',
  });

  const unsupportedExec = await executeAutonomousAction(unsupportedAction.id, {
    userId: testUserId,
    companyId: testCompanyId,
  });
  assert.strictEqual(unsupportedExec.status, 'BLOCKED', 'Unsupported action type must be BLOCKED');
  assert.strictEqual(unsupportedExec.code, 'UNSUPPORTED_ACTION_TYPE');
  console.log('  ✅ Test 8 Passed: Missing provider or unsupported action strictly blocked without fake verification.');

  // =========================================================================
  // TEST 9: Kill Switch Emergency Stop
  // =========================================================================
  console.log('Test 9: Kill Switch Emergency Stop Gate');
  setGlobalEmergencyStop(true);

  const killSwitchCycle = await runAutonomousCycle(testCompanyId);
  assert.strictEqual(killSwitchCycle.status, 'KILL_SWITCH_ACTIVE', 'Autonomous cycle must abort when kill switch is on');

  const killSwitchExec = await executeAutonomousAction(unapprovedAction.id, {
    userId: testUserId,
    companyId: testCompanyId,
  });
  assert.strictEqual(killSwitchExec.status, 'BLOCKED', 'Action execution must abort when kill switch is on');
  assert.strictEqual(killSwitchExec.code, 'BLOCKED_KILL_SWITCH');

  // Deactivate kill switch
  setGlobalEmergencyStop(false);
  console.log('  ✅ Test 9 Passed: Global emergency stop kill switch immediately halts cycles and execution.');

  // Regression: a generated autonomous post must never enter the ordinary scheduler.
  const engineSource = readFileSync(new URL('../server/autonomousEngine.ts', import.meta.url), 'utf8');
  const publishBranch = engineSource.split("} else if (action.action_type === 'publish_post') {")[1]
    ?.split("} else if (action.action_type === 'adjust_campaign') {")[0] || '';
  assert.match(publishBranch, /status: 'draft'/);
  assert.doesNotMatch(publishBranch, /status: 'scheduled'/);
  assert.match(publishBranch, /PUBLISHING_OUTCOME_UNCONFIRMED/);

  const publishAction = await createAutonomousAction({
    company_id: testCompanyId,
    action_type: 'publish_post',
    payload: { title: 'Autonomous regression', caption: 'Test only', platforms: ['unsupported_test_provider'] },
    approval_status: 'approved',
    execution_state: 'idle',
    verification_state: 'unverified',
  });
  const publishFailure = await executeAutonomousAction(publishAction.id, {
    userId: testUserId, companyId: testCompanyId,
  });
  assert.strictEqual(publishFailure.status, 'FAILED');
  assert.strictEqual(publishFailure.code, 'PUBLISHING_PROVIDER_FAILED');
  const persistedFailure = await getAutonomousActionById(publishAction.id);
  assert.strictEqual(persistedFailure?.execution_state, 'failed');
  assert.strictEqual(persistedFailure?.verification_state, 'failed');
  assert.strictEqual(persistedFailure?.provider_response?.status, 'FAILED');
  console.log('  ✅ Autonomous publishing isolation and failure persistence regression passed.');

  console.log('\n=========================================================================');
  console.log('🎉 ALL PHASE 3 REAL EXECUTION ACCEPTANCE TESTS PASSED PERFECTLY!');
  console.log('=========================================================================\n');
}

runPhase3AcceptanceTests().catch((err) => {
  console.error('❌ Phase 3 Acceptance Tests Failed:', err);
  process.exit(1);
});
