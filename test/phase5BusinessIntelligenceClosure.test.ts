import assert from 'assert';
import crypto from 'crypto';
import {
  calculateGrowthIntelligenceScore,
  toGrowthScorePayload,
  GrowthScoreInputs,
} from '../server/growthScoreEngine';
import {
  buildStructuredEvidence,
  generateDeterministicSummary,
  ExecutiveSummaryInputs,
} from '../server/aiExecutiveSummary';
import {
  calculateRevenueAttribution,
  normalizeSource,
  isProviderVerifiedPayment,
} from '../server/revenueAttribution';
import { generateEvidenceBasedAudit, mergeAuditLifecycle, collectAuditResolutionEvidence } from '../server/auditEngine';
import {
  createCompany,
  createUser,
  createLead,
  createInvoice,
  saveRankObservations,
  saveGoogleProfileCache,
  syncGoogleReviewsToDatabase,
} from '../server/db';
import { BusinessProfile, ReviewItem, ContentPost, LeadItem, RankObservation } from '../src/types';

async function runPhase5AcceptanceTests() {
  console.log('🧪 Starting Phase 5 — Business Intelligence Closure Acceptance Tests...\n');

  const nowIso = new Date().toISOString();

  // =========================================================================
  // SCENARIO 1: NEW COMPANY WITH NO DATA (ZERO INVENTIONS)
  // =========================================================================
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('TEST SCENARIO 1: New Company Workspace With Zero Initial Telemetry');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

  const emptyInputs: GrowthScoreInputs = {
    businessProfile: null,
    reviews: [],
    rankObservations: [],
    keywordRanks: [],
    contentPosts: [],
    leads: [],
    campaigns: [],
    auditItems: [],
    customDomainVerified: false,
    rankPosition: null,
  };

  // 1.1 Growth Score Verification
  const emptyGrowthResult = calculateGrowthIntelligenceScore(emptyInputs);
  assert.strictEqual(emptyGrowthResult.overall, null, 'Score must be strictly null when no signals exist');
  assert.strictEqual(emptyGrowthResult.status, 'UNAVAILABLE', 'Status must be UNAVAILABLE');
  assert.strictEqual(emptyGrowthResult.statusLabel, 'UNAVAILABLE', 'Status label must be UNAVAILABLE');
  assert.strictEqual(emptyGrowthResult.availablePillarsCount, 0, 'Available pillars count must be 0');
  assert.strictEqual(emptyGrowthResult.breakdown.googleProfile, null, 'Pillar score must be null (no fake 0)');
  assert.strictEqual(emptyGrowthResult.breakdown.localSeo, null, 'Local SEO score must be null');
  assert.strictEqual(emptyGrowthResult.breakdown.reviews, null, 'Reviews score must be null');
  assert.strictEqual(emptyGrowthResult.breakdown.website, null, 'Website score must be null');
  assert.strictEqual(emptyGrowthResult.breakdown.content, null, 'Content score must be null');
  assert.strictEqual(emptyGrowthResult.breakdown.customerEngagement, null, 'Engagement score must be null');
  assert.ok(emptyGrowthResult.telemetry.every((t) => t.status === 'UNAVAILABLE'), 'All telemetry must be UNAVAILABLE');
  assert.ok(emptyGrowthResult.telemetry.every((t) => typeof t.source === 'string' && t.source.length > 0), 'Every telemetry item must cite its source');
  console.log('  ✅ 1.1 Growth Score: Honest UNAVAILABLE status with zero fake metric scoring.');

  // 1.2 AI Executive Summary Evidence & Deterministic Text
  const emptySummaryInputs: ExecutiveSummaryInputs = {
    businessProfile: null,
    reviews: [],
    posts: [],
    leads: [],
    rankObservations: [],
    competitors: [],
    customDomainVerified: false,
    growthScore: toGrowthScorePayload(emptyGrowthResult),
    isDemoMode: false,
  };

  const emptyEvidence = buildStructuredEvidence(emptySummaryInputs);
  assert.ok(emptyEvidence.length >= 7, 'Evidence table must contain canonical evaluation metrics');
  assert.ok(emptyEvidence.every((e) => typeof e.evidenceId === 'string' && e.evidenceId.length > 0), 'Every evidence item must have a valid evidenceId');
  assert.ok(
    emptyEvidence.every((e) => e.status === 'UNAVAILABLE' || e.value === null || e.value === 'Disconnected'),
    'All evidence values must reflect unavailable state'
  );

  const emptySummary = generateDeterministicSummary('Apex Blank Enterprise', 'Thane', emptyEvidence);
  assert.strictEqual(emptySummary.overallStatus, 'UNAVAILABLE');
  assert.ok(emptySummary.headline.includes('uninitialized') || emptySummary.headline.includes('unavailable'));
  assert.ok(!emptySummary.summary.includes('#1'), 'Must not hallucinate #1 rank');
  assert.ok(!emptySummary.summary.includes('verified reviews'), 'Must not claim verified reviews exist');
  assert.ok(!emptySummary.summary.includes('rating of'), 'Must not claim customer ratings exist');
  console.log('  ✅ 1.2 AI Summary: Grounded evidence table strictly reports uninitialized state without hallucinations.');

  // 1.3 Audit Engine Derivation
  const emptyAuditItems = generateEvidenceBasedAudit({
    companyId: 'comp_empty_01',
    businessProfile: null,
    reviews: [],
    rankObservations: [],
    contentPosts: [],
    leads: [],
  });

  assert.ok(emptyAuditItems.length > 0, 'Audit must generate baseline setup recommendations');
  assert.ok(
    emptyAuditItems.every((item) => typeof item.evidence === 'string' && typeof item.source === 'string' && typeof item.recommendation === 'string'),
    'Every audit issue must have evidence, source, and recommendation'
  );
  // Must NOT generate claims of bad reviews or dropped ranks
  assert.ok(
    !emptyAuditItems.some((item) => item.category === 'reviews'),
    'Must not generate review audit issues when 0 reviews exist'
  );
  console.log('  ✅ 1.3 Audit Engine: Baseline setup items derived without unbacked factual claims.');

  // Current evidence is authoritative; UI flags and local drafts are not provider verification.
  const auditEvidence = generateEvidenceBasedAudit({
    companyId: 'audit_regression',
    businessProfile: { connectedAccounts: { googleBusiness: true } },
    reviews: [
      { id: 'review_fixture', source: 'google', rating: null, replied: true, reply_status: 'LOCAL_ONLY' },
    ],
  });
  assert.ok(auditEvidence.some(item => item.id === 'aud_gmb_unlinked_audit_regression' && !item.resolved));
  assert.ok(auditEvidence.some(item => item.id === 'aud_reviews_unreplied_audit_regression' && !item.resolved));
  assert.ok(!auditEvidence.some(item => item.id === 'aud_reviews_low_rating_audit_regression'));
  const verifiedAudit = generateEvidenceBasedAudit({
    companyId: 'audit_regression',
    googlePlacesVerified: true,
    reviews: [{ id: 'review_fixture', source: 'google', rating: 4, replied: true, reply_status: 'GOOGLE_VERIFIED' }],
  });
  assert.ok(verifiedAudit.some(item => item.id === 'aud_gmb_verified_audit_regression' && item.resolved));
  assert.ok(!verifiedAudit.some(item => item.id === 'aud_reviews_unreplied_audit_regression'));
  console.log('  ✅ Audit evidence provenance regression checks passed.');

  // A request persists across scans; only positive evidence closes a prior issue.
  const auditTenant = 'lifecycle_regression';
  const firstAuditTime = '2026-12-14T00:00:00Z';
  const nextAuditTime = '2026-12-14T00:01:00Z';
  const finalAuditTime = '2026-12-14T00:02:00Z';
  const setupIssueId = 'aud_gmb_unlinked_' + auditTenant;
  const reviewIssueId = 'aud_reviews_unreplied_' + auditTenant;
  const currentAudit = generateEvidenceBasedAudit({
    companyId: auditTenant,
    reviews: [{ id: 'review_fixture', source: 'google', rating: 4, replied: false }],
    overrideTimestamp: firstAuditTime,
  });
  const requestedAudit = mergeAuditLifecycle(auditTenant, currentAudit, [], firstAuditTime,
    { auditId: setupIssueId, actorId: 'audit_test_user' });
  assert.equal(requestedAudit.find(i => i.id === setupIssueId)?.requestedBy, 'audit_test_user');
  const repeatedAudit = mergeAuditLifecycle(auditTenant, currentAudit, requestedAudit, nextAuditTime);
  assert.equal(repeatedAudit.find(i => i.id === setupIssueId)?.requestedAt, firstAuditTime);
  const positiveAudit = generateEvidenceBasedAudit({
    companyId: auditTenant, googlePlacesVerified: true, overrideTimestamp: finalAuditTime,
  });
  const verifiedLifecycle = mergeAuditLifecycle(auditTenant, positiveAudit, repeatedAudit, finalAuditTime);
  assert.equal(verifiedLifecycle.find(i => i.id === setupIssueId)?.resolved, true);
  assert.equal(verifiedLifecycle.find(i => i.id === setupIssueId)?.resolvedAt, finalAuditTime);
  assert.equal(verifiedLifecycle.find(i => i.id === reviewIssueId)?.status, 'REVERIFYING');
  assert.equal(verifiedLifecycle.find(i => i.id === reviewIssueId)?.resolved, false);
  const reopenedAudit = mergeAuditLifecycle(auditTenant, currentAudit, verifiedLifecycle, finalAuditTime);
  assert.equal(reopenedAudit.find(i => i.id === setupIssueId)?.resolved, false);
  assert.equal(reopenedAudit.find(i => i.id === setupIssueId)?.resolvedAt, null);
  assert.equal(reopenedAudit.find(i => i.id === setupIssueId)?.lifecycleHistory?.length, 3);
  console.log('  ✅ Audit lifecycle regression checks passed.');

  // Missing records do not prove remediation; match the original tracked subjects.
  const resolutionInput = {
    companyId: auditTenant,
    reviews: [{ id: 'review_1', source: 'google', replied: false, rating: 4 }],
    leads: [{ id: 'lead_1', stage: 'new' }],
    upcomingScheduledPostIds: [],
    overrideTimestamp: firstAuditTime,
  };
  const trackedAudit = mergeAuditLifecycle(auditTenant, generateEvidenceBasedAudit(resolutionInput), [], firstAuditTime);
  const closureInput = {
    ...resolutionInput,
    reviews: [{ id: 'review_1', source: 'google', replied: true, rating: 4, reply_status: 'GOOGLE_VERIFIED' }],
    leads: [{ id: 'lead_1', stage: 'qualified' }],
    upcomingScheduledPostIds: ['post_1'],
    customDomainVerified: true,
    overrideTimestamp: nextAuditTime,
  };
  const confirmedAudit = mergeAuditLifecycle(auditTenant, generateEvidenceBasedAudit(closureInput), trackedAudit,
    nextAuditTime, undefined, collectAuditResolutionEvidence(closureInput));
  for (const prefix of ['reviews_unreplied', 'leads_uncontacted', 'content_no_scheduled', 'website_missing']) {
    assert.equal(confirmedAudit.find(i => i.id === 'aud_' + prefix + '_' + auditTenant)?.resolved, true);
  }
  const deletedInput = { ...resolutionInput, reviews: [], leads: [] };
  const deletedAudit = mergeAuditLifecycle(auditTenant, generateEvidenceBasedAudit(deletedInput), trackedAudit,
    nextAuditTime, undefined, collectAuditResolutionEvidence(deletedInput));
  assert.equal(deletedAudit.find(i => i.id === reviewIssueId)?.status, 'REVERIFYING');
  assert.equal(deletedAudit.find(i => i.id === 'aud_leads_uncontacted_' + auditTenant)?.status, 'REVERIFYING');
  const localInput = { ...closureInput, reviews: [{ ...closureInput.reviews[0], reply_status: 'LOCAL_ONLY' }] };
  const localAudit = mergeAuditLifecycle(auditTenant, generateEvidenceBasedAudit(localInput), trackedAudit,
    nextAuditTime, undefined, collectAuditResolutionEvidence(localInput));
  assert.equal(localAudit.find(i => i.id === reviewIssueId)?.resolved, false);
  const wrongSubjectInput = { ...closureInput, reviews: [{ ...closureInput.reviews[0], id: 'review_2' }] };
  const wrongSubjectAudit = mergeAuditLifecycle(auditTenant, generateEvidenceBasedAudit(wrongSubjectInput), trackedAudit,
    nextAuditTime, undefined, collectAuditResolutionEvidence(wrongSubjectInput));
  assert.equal(wrongSubjectAudit.find(i => i.id === reviewIssueId)?.resolved, false);
  console.log('  ✅ Audit positive resolution and tracked subject regression checks passed.');

  // Ranking and rating remediation needs newer, comparable verified observations.
  const rankBaseline = { company_id: auditTenant, target_place_id: 'place_1', keyword: 'local service',
    grid_index: 0, latitude: 19.2, longitude: 72.9, provider: 'DataForSEO Local SERP API',
    status: 'LIVE', position: 6, timestamp: firstAuditTime };
  const ratingBaseline = { id: 'rating_1', company_id: auditTenant, source: 'google',
    provenance_status: 'GOOGLE_VERIFIED', retrieved_at: firstAuditTime, rating: 2, replied: false };
  const baselineInput = { companyId: auditTenant, rankObservations: [rankBaseline], reviews: [ratingBaseline] };
  const baselineAudit = mergeAuditLifecycle(auditTenant, generateEvidenceBasedAudit(baselineInput), [], firstAuditTime);
  const improvedRank = { ...rankBaseline, position: 2, timestamp: nextAuditTime };
  const improvedRating = { ...ratingBaseline, rating: 4, retrieved_at: nextAuditTime };
  const reverify = (rankObservations: any[], reviews: any[]) => {
    const input = { companyId: auditTenant, rankObservations, reviews };
    return mergeAuditLifecycle(auditTenant, generateEvidenceBasedAudit(input), baselineAudit,
      nextAuditTime, undefined, collectAuditResolutionEvidence(input));
  };
  const isResolved = (items: ReturnType<typeof reverify>, prefix: string) =>
    items.find(item => item.id === 'aud_' + prefix + '_' + auditTenant)?.resolved;
  const verifiedImprovement = reverify([improvedRank], [improvedRating]);
  assert.equal(isResolved(verifiedImprovement, 'seo_outside_3pack'), true);
  assert.equal(isResolved(verifiedImprovement, 'seo_perimeter_drop'), true);
  assert.equal(isResolved(verifiedImprovement, 'reviews_low_rating'), true);
  for (const invalidRank of [
    { ...improvedRank, timestamp: firstAuditTime }, { ...improvedRank, latitude: 19.3 },
    { ...improvedRank, target_place_id: 'another_place' }, { ...improvedRank, provider: 'serpapi' },
    { ...improvedRank, status: 'FAILED' }, { ...improvedRank, company_id: 'other_company' },
  ]) {
    assert.equal(isResolved(reverify([invalidRank], []), 'seo_outside_3pack'), false);
  }
  assert.equal(isResolved(reverify([], []), 'seo_perimeter_drop'), false);
  assert.equal(isResolved(reverify([improvedRank, improvedRank], []), 'seo_outside_3pack'), false);
  for (const invalidRating of [
    { ...improvedRating, retrieved_at: firstAuditTime }, { ...improvedRating, id: 'other_review' },
    { ...improvedRating, provenance_status: 'USER_ENTERED' }, { ...improvedRating, company_id: 'other_company' },
    { ...ratingBaseline, replied: true, reply_status: 'GOOGLE_VERIFIED' },
  ]) {
    assert.equal(isResolved(reverify([], [invalidRating]), 'reviews_low_rating'), false);
  }
  assert.equal(isResolved(reverify([], []), 'reviews_low_rating'), false);
  assert.ok(!generateEvidenceBasedAudit({ companyId: auditTenant, rankObservations: [{ ...rankBaseline, grid_index: 4 }] })
    .some(item => item.id === 'aud_seo_perimeter_drop_' + auditTenant));
  console.log('  ✅ Comparable rank and rating remediation regression checks passed.');
  // Future observations cannot verify an issue as of the scan time.
  const futureRank = { ...improvedRank, timestamp: finalAuditTime };
  const futureRating = { ...improvedRating, retrieved_at: finalAuditTime };
  assert.equal(isResolved(reverify([futureRank], []), 'seo_outside_3pack'), false);
  assert.equal(isResolved(reverify([futureRank], []), 'seo_perimeter_drop'), false);
  assert.equal(isResolved(reverify([], [futureRating]), 'reviews_low_rating'), false);
  // Conflicting tenant aliases must never be treated as local evidence.
  assert.equal(isResolved(reverify([{ ...improvedRank, companyId: 'foreign' }], []), 'seo_outside_3pack'), false);
  assert.equal(isResolved(reverify([], [{ ...improvedRating, companyId: 'foreign' }]), 'reviews_low_rating'), false);
  const foreignInput = {
    companyId: auditTenant,
    reviews: [{ ...ratingBaseline, companyId: 'foreign' }],
    leads: [{ id: 'foreign_lead', company_id: auditTenant, companyId: 'foreign', stage: 'new' }],
    contentPosts: [{ id: 'foreign_post', company_id: 'foreign', status: 'scheduled' }],
    upcomingScheduledPostIds: [],
  };
  const foreignItems = generateEvidenceBasedAudit(foreignInput);
  assert.ok(!foreignItems.some(i => i.category === 'reviews'));
  assert.ok(!foreignItems.some(i => i.id === 'aud_leads_uncontacted_' + auditTenant));
  assert.ok(foreignItems.some(i => i.id === 'aud_content_no_scheduled_' + auditTenant));
  const mixedInput = { ...foreignInput, reviews: [ratingBaseline, ...foreignInput.reviews], leads: [
    { id: 'local_lead', company_id: auditTenant, stage: 'new' }, ...foreignInput.leads,
  ] };
  const mixedItems = generateEvidenceBasedAudit(mixedInput);
  assert.deepEqual(mixedItems.find(i => i.id === 'aud_reviews_low_rating_' + auditTenant)?.subjectIds, ['rating_1']);
  assert.deepEqual(mixedItems.find(i => i.id === 'aud_leads_uncontacted_' + auditTenant)?.subjectIds, ['local_lead']);
  const foreignSchedule = generateEvidenceBasedAudit({
    companyId: auditTenant, contentPosts: [
      { id: 'local_post', company_id: auditTenant, status: 'draft' },
      { id: 'foreign_scheduled', company_id: 'foreign', status: 'scheduled' },
    ],
  });
  assert.ok(foreignSchedule.some(i => i.id === 'aud_content_no_scheduled_' + auditTenant));
  console.log('  ✅ Audit tenant and observation time boundary checks passed.');

  // Ambiguous records cannot establish completion; source-aware reply rules match growth metrics.
  const duplicateInput = { ...closureInput,
    reviews: [closureInput.reviews[0], { ...closureInput.reviews[0], replied: false }],
    leads: [closureInput.leads[0], { ...closureInput.leads[0], stage: 'new' }],
  };
  const duplicateResolution = collectAuditResolutionEvidence(duplicateInput);
  assert.deepEqual(duplicateResolution.confirmedReviewIds, []);
  assert.deepEqual(duplicateResolution.progressedLeadIds, []);
  const duplicateAudit = mergeAuditLifecycle(auditTenant, generateEvidenceBasedAudit(duplicateInput), trackedAudit,
    nextAuditTime, undefined, duplicateResolution);
  assert.equal(duplicateAudit.find(i => i.id === reviewIssueId)?.status, 'REVERIFYING');
  assert.equal(duplicateAudit.find(i => i.id === 'aud_leads_uncontacted_' + auditTenant)?.status, 'REVERIFYING');
  const sourceInput = { companyId: auditTenant, overrideTimestamp: nextAuditTime,
    reviews: [
      { id: 'manual', source: 'manual', replied: true, reply_status: 'LOCAL_ONLY' },
      { id: 'unknown', source: 'unknown', replied: true },
      { id: 'googleAlias', source: 'manual', provenanceStatus: 'GOOGLE_VERIFIED', replied: true, replyStatus: 'LOCAL_ONLY' },
      { id: 'facebook', source: 'facebook', replied: true },
      { id: 'googleConfirmed', source: 'google', replied: true, reply_status: 'GOOGLE_PUBLISHED' },
      null,
    ],
    leads: [{ id: 'proposal', stage: 'proposal' }],
  };
  assert.deepEqual(collectAuditResolutionEvidence(sourceInput).confirmedReviewIds, ['manual','googleConfirmed']);
  assert.deepEqual(collectAuditResolutionEvidence(sourceInput).progressedLeadIds, ['proposal']);
  assert.deepEqual(generateEvidenceBasedAudit(sourceInput).find(i => i.id === reviewIssueId)?.subjectIds,
    ['unknown','googleAlias','facebook']);
  const cutoffInput = { companyId: auditTenant, overrideTimestamp: nextAuditTime,
    rankObservations: [{ ...rankBaseline, timestamp: finalAuditTime }, null],
    reviews: [{ ...improvedRating, retrieved_at: finalAuditTime }],
  };
  assert.ok(!generateEvidenceBasedAudit(cutoffInput).some(i => i.category === 'seo'));
  assert.deepEqual(collectAuditResolutionEvidence(cutoffInput).improvedRatingObservations, []);
  assert.deepEqual(collectAuditResolutionEvidence(cutoffInput).topThreeObservations, []);
  for (const website of ['', 'javascript:alert(1)', 'not a URL', null, 42]) {
    assert.ok(generateEvidenceBasedAudit({ companyId: auditTenant, businessProfile: { website } })
      .some(i => i.id === 'aud_website_missing_' + auditTenant));
  }
  assert.ok(!generateEvidenceBasedAudit({ companyId: auditTenant, businessProfile: { website: 'https://example.com' } })
    .some(i => i.id === 'aud_website_missing_' + auditTenant));
  assert.ok(!generateEvidenceBasedAudit({ companyId: auditTenant, customDomainVerified: true })
    .some(i => i.id === 'aud_website_missing_' + auditTenant));
  assert.equal(generateEvidenceBasedAudit({ companyId: auditTenant, googlePlacesVerified: true })
    .find(i => i.id === 'aud_gmb_verified_' + auditTenant)?.title, 'Google Places Verification Recorded');







  // Website configuration and verified domain ownership are distinct resolution evidence.
  const websiteIssueId = 'aud_website_missing_' + auditTenant;
  const websiteBaseline = { companyId: auditTenant, overrideTimestamp: firstAuditTime };
  const websiteTracked = mergeAuditLifecycle(auditTenant, generateEvidenceBasedAudit(websiteBaseline), [], firstAuditTime);
  const websiteConfigured = { ...websiteBaseline, overrideTimestamp: nextAuditTime,
    businessProfile: { website: 'https://example.com' } };
  const websiteEvidence = collectAuditResolutionEvidence(websiteConfigured);
  assert.equal(websiteEvidence.configuredWebsite, true);
  assert.equal(websiteEvidence.verifiedDomain, false);
  const websiteClosed = mergeAuditLifecycle(auditTenant, generateEvidenceBasedAudit(websiteConfigured),
    websiteTracked, nextAuditTime, undefined, websiteEvidence);
  const websiteResolved = websiteClosed.find(i => i.id === websiteIssueId);
  assert.equal(websiteResolved?.status, 'RESOLVED');
  assert.equal(websiteResolved?.resolved, true);
  assert.equal(websiteResolved?.resolvedAt, nextAuditTime);
  assert.ok(websiteResolved?.evidence.includes('not verified'));
  for (const website of ['javascript:alert(1)', 'https://user:password@example.com', '', 123, null]) {
    const invalid = { ...websiteConfigured, businessProfile: { website } };
    const evidence = collectAuditResolutionEvidence(invalid);
    assert.equal(evidence.configuredWebsite, false);
    const result = mergeAuditLifecycle(auditTenant, generateEvidenceBasedAudit(invalid), websiteTracked,
      nextAuditTime, undefined, evidence);
    assert.equal(result.find(i => i.id === websiteIssueId)?.resolved, false);
  }
  const reopenedWebsite = mergeAuditLifecycle(auditTenant, generateEvidenceBasedAudit(websiteBaseline),
    websiteClosed, finalAuditTime, undefined, collectAuditResolutionEvidence(websiteBaseline));
  assert.equal(reopenedWebsite.find(i => i.id === websiteIssueId)?.resolved, false);
  assert.equal(reopenedWebsite.find(i => i.id === websiteIssueId)?.resolvedAt, null);
  const domainInput = { ...websiteBaseline, customDomainVerified: true };
  const verifiedDomainAudit = mergeAuditLifecycle(auditTenant, generateEvidenceBasedAudit(domainInput),
    websiteTracked, nextAuditTime, undefined, collectAuditResolutionEvidence(domainInput));
  assert.ok(verifiedDomainAudit.find(i => i.id === websiteIssueId)?.evidence.includes('active SSL'));
  const localFinding = generateEvidenceBasedAudit(websiteBaseline).find(i => i.id === websiteIssueId)!;
  const foreignFinding = { ...localFinding, id: 'aud_website_missing_other_company' };
  assert.ok(!mergeAuditLifecycle(auditTenant, [foreignFinding], [], nextAuditTime).length);
  assert.throws(() => mergeAuditLifecycle(auditTenant, [localFinding, localFinding], [], nextAuditTime), /AUDIT_DUPLICATE_CURRENT_FINDING/);

  // 1.4 Revenue Attribution & ROI
  const emptyAttribution = calculateRevenueAttribution({
    companyId: 'comp_empty_01',
    leads: [],
    invoices: [],
  });
  assert.strictEqual(emptyAttribution.totalLeads, 0);
  assert.strictEqual(emptyAttribution.totalRevenue, 0);
  assert.strictEqual(emptyAttribution.totalSpend, null);
  assert.strictEqual(emptyAttribution.overallRoi, 'UNAVAILABLE', 'ROI must be UNAVAILABLE when cost/revenue missing');
  assert.strictEqual(emptyAttribution.attributionStatus, 'UNAVAILABLE');
  console.log('  ✅ 1.4 Revenue Attribution: Verified 0 revenue and UNAVAILABLE ROI on empty ledger.\n');

  // =========================================================================
  // SCENARIO 2: COMPANY WITH PARTIAL DATA (< 3 PILLARS -> INCOMPLETE DATA)
  // =========================================================================
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('TEST SCENARIO 2: Company Workspace With Partial Evidence (< 3 Pillars)');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

  const partialReviews: ReviewItem[] = [
    {
      id: 'rev_part_01',
      author: 'Sameer K.',
      rating: 5,
      date: '2026-09-20',
      relativeTime: '2 days ago',
      content: 'Excellent cloud architecture consultation.',
      sentiment: 'positive',
      topic: 'Consulting',
      replied: true,
      replyText: 'Thank you Sameer!',
      source: 'google',
      provenanceStatus: 'GOOGLE_VERIFIED',
      replyStatus: 'GOOGLE_VERIFIED',
    },
  ];

  const partialLeads: LeadItem[] = [
    {
      id: 'lead_part_01',
      name: 'Rohan Sharma',
      phone: '+919876500001',
      source: 'WhatsApp',
      stage: 'new',
      serviceRequested: 'Web Portal',
      intentScore: 85,
      date: nowIso,
      notes: 'Requested quotation via WhatsApp',
      aiSuggestedReply: '',
    },
  ];

  const partialInputs: GrowthScoreInputs = {
    businessProfile: null,
    reviews: partialReviews,
    rankObservations: [],
    keywordRanks: [],
    contentPosts: [],
    leads: partialLeads,
    campaigns: [],
    auditItems: [],
  };

  // 2.1 Growth Score Classification
  const partialGrowthResult = calculateGrowthIntelligenceScore(partialInputs);
  assert.strictEqual(partialGrowthResult.status, 'INCOMPLETE_DATA', 'Must classify as INCOMPLETE_DATA');
  assert.strictEqual(partialGrowthResult.statusLabel, 'INCOMPLETE DATA');
  assert.strictEqual(partialGrowthResult.availablePillarsCount, 2, 'Available pillars = 2 (reviews + customerEngagement)');
  assert.ok(typeof partialGrowthResult.overall === 'number' && partialGrowthResult.overall > 0, 'Score is calculated from available pillars');
  assert.strictEqual(partialGrowthResult.breakdown.localSeo, null, 'Missing localSeo must be null');
  assert.strictEqual(partialGrowthResult.breakdown.website, null, 'Missing website must be null');
  console.log('  ✅ 2.1 Growth Score: Correctly classified as INCOMPLETE DATA with transparent reason.');

  // 2.2 AI Executive Summary with Partial Signals
  const partialEvidence = buildStructuredEvidence({
    businessProfile: null,
    reviews: partialReviews,
    posts: [],
    leads: partialLeads,
    rankObservations: [],
    growthScore: toGrowthScorePayload(partialGrowthResult),
  });

  const reviewsEv = partialEvidence.find((e) => e.evidenceId === 'ev_reviews_count');
  const leadsEv = partialEvidence.find((e) => e.evidenceId === 'ev_leads_total');
  const seoEv = partialEvidence.find((e) => e.evidenceId === 'ev_seo_local_rank');

  assert.strictEqual(reviewsEv?.value, 1, 'Verified 1 review');
  assert.strictEqual(leadsEv?.value, 1, 'Verified 1 lead');
  assert.strictEqual(seoEv?.value, null, 'SEO rank remains null / UNAVAILABLE');

  const partialSummary = generateDeterministicSummary('Aaditech Partial Lab', 'Thane', partialEvidence);
  assert.ok(partialSummary.summary.includes('1 verified review'), 'Cites verified review');
  assert.ok(partialSummary.summary.includes('Local Map Pack rank telemetry is currently unavailable'), 'Notes unavailable SEO');
  console.log('  ✅ 2.2 AI Summary: Real verified numbers cited while explicitly stating unavailable signals.');

  // 2.3 Audit Engine with New Inbound Lead
  const partialAuditItems = generateEvidenceBasedAudit({
    companyId: 'comp_partial_02',
    businessProfile: null,
    reviews: partialReviews,
    leads: partialLeads,
  });

  const uncontactedLeadIssue = partialAuditItems.find((a) => a.id.includes('aud_leads_uncontacted'));
  assert.ok(uncontactedLeadIssue, 'Must flag uncontacted lead in stage new');
  assert.strictEqual(uncontactedLeadIssue?.severity, 'critical');
  assert.ok(uncontactedLeadIssue?.evidence.includes("1 leads in stage 'new'"));
  console.log('  ✅ 2.3 Audit Engine: Derived uncontacted lead issue with exact database evidence.\n');

  // =========================================================================
  // SCENARIO 3: COMPANY WITH REAL VERIFIED TELEMETRY (END-TO-END FLOW)
  // =========================================================================
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('TEST SCENARIO 3: Comprehensive Real Production Telemetry');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

  const fullBusinessProfile: BusinessProfile = {
    id: 'comp_full_03',
    name: 'Aaditech Digital Enterprise',
    category: 'IT Solutions',
    subCategory: 'Cloud & AI Services',
    address: 'Naupada, Thane West',
    city: 'Thane',
    state: 'Maharashtra',
    country: 'India',
    phone: '+919876543210',
    email: 'ops@aaditechs.in',
    website: 'https://bga.aaditechs.in',
    whatsapp: '+919876543210',
    description: 'Premier digital growth and software development firm.',
    services: ['Web Apps', 'Local SEO', 'AI Automations'],
    products: [],
    priceRange: '₹₹₹',
    openingHours: 'Mon-Sat 9AM-8PM',
    serviceAreas: ['Thane', 'Mumbai', 'Navi Mumbai'],
    brandKit: {
      logoUrl: '',
      primaryColor: '#4f46e5',
      secondaryColor: '#06b6d4',
      fontFamily: 'Plus Jakarta Sans',
      tagline: 'Scale Beyond Limits',
      brandTone: 'Executive',
      preferredLanguage: 'English',
    },
    connectedAccounts: {
      googleBusiness: true,
      metaFacebook: true,
      metaInstagram: true,
      whatsappBusiness: true,
      telegramBot: true,
      website: true,
    },
  };

  const fullReviews: ReviewItem[] = [
    { id: 'rev_1', author: 'Vikram', rating: 5, date: '2026-09-10', relativeTime: '10d', content: 'Top tier!', sentiment: 'positive', topic: 'IT', replied: true, replyStatus: 'GOOGLE_VERIFIED', replyText: 'Thanks Vikram!', source: 'google', provenanceStatus: 'GOOGLE_VERIFIED' },
    { id: 'rev_2', author: 'Anita', rating: 5, date: '2026-09-12', relativeTime: '8d', content: 'Great app', sentiment: 'positive', topic: 'App', replied: true, replyStatus: 'GOOGLE_VERIFIED', replyText: 'Appreciated!', source: 'google', provenanceStatus: 'GOOGLE_VERIFIED' },
    { id: 'rev_3', author: 'Rajesh', rating: 4, date: '2026-09-14', relativeTime: '6d', content: 'Solid execution', sentiment: 'positive', topic: 'Web', replied: true, replyStatus: 'GOOGLE_VERIFIED', replyText: 'Thank you!', source: 'google', provenanceStatus: 'GOOGLE_VERIFIED' },
    { id: 'rev_4', author: 'Pooja', rating: 5, date: '2026-09-16', relativeTime: '4d', content: 'Very reliable', sentiment: 'positive', topic: 'Support', replied: true, replyStatus: 'GOOGLE_VERIFIED', replyText: 'Glad to help!', source: 'google', provenanceStatus: 'GOOGLE_VERIFIED' },
    { id: 'rev_5', author: 'Amit', rating: 4, date: '2026-09-18', relativeTime: '2d', content: 'Good service', sentiment: 'positive', topic: 'SEO', replied: false, source: 'google', provenanceStatus: 'GOOGLE_VERIFIED' },
  ];

  const fullRankObs: RankObservation[] = [
    { id: 'obs_0', companyId: 'comp_full_03', keyword: 'it company thane', latitude: 19.22, longitude: 72.97, gridIndex: 0, timestamp: nowIso, provider: 'dataforseo', position: 1, status: 'LIVE' },
    { id: 'obs_1', companyId: 'comp_full_03', keyword: 'it company thane', latitude: 19.22, longitude: 72.98, gridIndex: 1, timestamp: nowIso, provider: 'dataforseo', position: 2, status: 'LIVE' },
    { id: 'obs_2', companyId: 'comp_full_03', keyword: 'it company thane', latitude: 19.22, longitude: 72.99, gridIndex: 2, timestamp: nowIso, provider: 'dataforseo', position: 1, status: 'LIVE' },
    { id: 'obs_3', companyId: 'comp_full_03', keyword: 'it company thane', latitude: 19.21, longitude: 72.97, gridIndex: 3, timestamp: nowIso, provider: 'dataforseo', position: 2, status: 'LIVE' },
    { id: 'obs_4', companyId: 'comp_full_03', keyword: 'it company thane', latitude: 19.21, longitude: 72.98, gridIndex: 4, timestamp: nowIso, provider: 'dataforseo', position: 1, status: 'LIVE' },
    { id: 'obs_5', companyId: 'comp_full_03', keyword: 'it company thane', latitude: 19.21, longitude: 72.99, gridIndex: 5, timestamp: nowIso, provider: 'dataforseo', position: 2, status: 'LIVE' },
    { id: 'obs_6', companyId: 'comp_full_03', keyword: 'it company thane', latitude: 19.20, longitude: 72.97, gridIndex: 6, timestamp: nowIso, provider: 'dataforseo', position: 3, status: 'LIVE' },
    { id: 'obs_7', companyId: 'comp_full_03', keyword: 'it company thane', latitude: 19.20, longitude: 72.98, gridIndex: 7, timestamp: nowIso, provider: 'dataforseo', position: 2, status: 'LIVE' },
    { id: 'obs_8', companyId: 'comp_full_03', keyword: 'it company thane', latitude: 19.20, longitude: 72.99, gridIndex: 8, timestamp: nowIso, provider: 'dataforseo', position: 2, status: 'LIVE' },
  ];

  const fullPosts: ContentPost[] = [
    { companyId: 'comp_full_03', id: 'p1', title: 'Case Study', type: 'service', platforms: ['google', 'instagram'], caption: 'AI Architecture', headline: 'AI Case Study', cta: 'Read', hashtags: [], imageUrl: '', status: 'published', scheduledDate: '2026-09-10', timeSlot: '10:00' },
    { companyId: 'comp_full_03', id: 'p2', title: 'Security Brief', type: 'educational', platforms: ['google'], caption: 'Zero Trust', headline: 'Security', cta: 'Learn', hashtags: [], imageUrl: '', status: 'published', scheduledDate: '2026-09-15', timeSlot: '11:00' },
    { companyId: 'comp_full_03', id: 'p3', title: 'Weekly Tip', type: 'educational', platforms: ['google'], caption: 'Tips', headline: 'Weekly', cta: 'Visit', hashtags: [], imageUrl: '', status: 'scheduled', scheduledDate: '2026-10-02', timeSlot: '10:00' },
  ];

  const fullPublishingRecords = [
    { company_id: 'comp_full_03', post_id: 'p1', platform: 'google', status: 'PUBLISHED', provider_post_id: 'g1', published_at: '2026-09-10T00:00:00Z' },
    { company_id: 'comp_full_03', post_id: 'p1', platform: 'instagram', status: 'PUBLISHED', provider_post_id: 'i1', published_at: '2026-09-10T00:00:00Z' },
    { company_id: 'comp_full_03', post_id: 'p2', platform: 'google', status: 'PUBLISHED', provider_post_id: 'g2', published_at: '2026-09-15T00:00:00Z' },
  ];

  const fullLeads: any[] = [
    {
      id: 'lead_won_01',
      company_id: 'comp_full_03',
      name: 'Dr. Suresh Mehta',
      phone: '+919876540001',
      email: 'suresh@mehtahospital.com',
      source: 'Google',
      stage: 'won',
      service: 'Healthcare SaaS Portal',
      budget: '₹1,50,000',
    },
    {
      id: 'lead_won_02',
      company_id: 'comp_full_03',
      name: 'Kavita Iyer',
      phone: '+919876540002',
      email: 'kavita@iyerconsulting.com',
      source: 'WhatsApp',
      stage: 'won',
      service: 'CRM Automation',
      budget: '₹80,000',
    },
  ];

  // Invoices with EXPLICIT lead_id attribution (lead -> opportunity -> deal -> payment)
  const makeRzpInvoiceId = (pid: string) => 'RZP-' + crypto.createHash('sha256').update(pid).digest('hex').slice(0, 60);
  const fullInvoices: any[] = [
    {
      id: makeRzpInvoiceId('pay_rzplive001'),
      company_id: 'comp_full_03',
      lead_id: 'lead_won_01',
      date: '2026-09-22',
      plan: 'Healthcare Portal Project',
      amount: 150000,
      gst_amount: 0,
      total_amount: 150000,
      payment_method: 'Razorpay (verified capture)',
      payment_id: 'pay_rzplive001',
      status: 'Paid',
    },
    {
      id: makeRzpInvoiceId('pay_rzplive002'),
      company_id: 'comp_full_03',
      lead_id: 'lead_won_02',
      date: '2026-09-25',
      plan: 'CRM Automation Retainer',
      amount: 80000,
      gst_amount: 0,
      total_amount: 80000,
      payment_method: 'Razorpay (verified capture)',
      payment_id: 'pay_rzplive002',
      status: 'Paid',
    },
  ];

  // 3.1 Growth Score with Comprehensive Evidence
  const fullGrowthResult = calculateGrowthIntelligenceScore({
    businessProfile: fullBusinessProfile,
    reviews: fullReviews,
    rankObservations: fullRankObs,
    contentPosts: fullPosts,
    publishingRecords: fullPublishingRecords, upcomingScheduledPostIds: [],
    leads: fullLeads,
    customDomainVerified: true,
  });

  assert.strictEqual(fullGrowthResult.status, 'CALCULATED', 'Status must be CALCULATED');
  assert.ok(fullGrowthResult.availablePillarsCount >= 5, 'Must have at least 5 available verified pillars');
  assert.ok(typeof fullGrowthResult.overall === 'number' && fullGrowthResult.overall >= 70, 'Score reflects strong telemetry');
  assert.strictEqual(fullGrowthResult.breakdown.googleProfile, 100, 'Google profile 100/100');
  assert.strictEqual(fullGrowthResult.breakdown.website, 80, 'Verified domain without an explicit audit resolution scores 80');
  console.log(`  ✅ 3.1 Growth Score: Composite score ${fullGrowthResult.overall}/100 calculated across ${fullGrowthResult.availablePillarsCount} verified pillars.`);

  // 3.2 AI Executive Summary with Full Evidence
  const fullEvidence = buildStructuredEvidence({
    businessProfile: fullBusinessProfile,
    reviews: fullReviews,
    posts: fullPosts,
    publishingRecords: fullPublishingRecords, upcomingScheduledPostIds: [],
    leads: fullLeads,
    rankObservations: fullRankObs,
    customDomainVerified: true,
    growthScore: toGrowthScorePayload(fullGrowthResult),
  });

  assert.ok(fullEvidence.some((e) => e.evidenceId === 'ev_seo_local_rank' && e.value === '#1'));
  assert.ok(fullEvidence.some((e) => e.evidenceId === 'ev_reviews_count' && e.value === 5));
  assert.ok(fullEvidence.some((e) => e.evidenceId === 'ev_leads_total' && e.value === 2));
  assert.ok(fullEvidence.some((e) => e.evidenceId === 'ev_website_custom_domain' && e.value === 'Verified'));

  const fullSummary = generateDeterministicSummary('Aaditech Digital Enterprise', 'Thane', fullEvidence);
  assert.strictEqual(fullSummary.overallStatus, 'VERIFIED');
  assert.ok(fullSummary.summary.includes('5 verified reviews'));
  assert.ok(fullSummary.summary.includes('1 customer review is awaiting response'));
  assert.ok(fullSummary.summary.includes('positioning at #1'));
  console.log('  ✅ 3.2 AI Summary: Verified status with complete multi-channel telemetry breakdown.');

  // 3.3 Audit Engine with 1 Unanswered Review
  const fullAuditItems = generateEvidenceBasedAudit({
    companyId: 'comp_full_03',
    businessProfile: fullBusinessProfile,
    reviews: fullReviews,
    rankObservations: fullRankObs,
    contentPosts: fullPosts,
    leads: fullLeads,
    customDomainVerified: true,
  });

  const unrepliedIssue = fullAuditItems.find((a) => a.id.includes('aud_reviews_unreplied'));
  assert.ok(unrepliedIssue, 'Must flag 1 unreplied review');
  assert.ok(unrepliedIssue?.evidence.includes('1 of 5 reviews without a confirmed reply for their source'));
  console.log('  ✅ 3.3 Audit Engine: Pinpoints exact unreplied review without generating false claims.');

  // 3.4 Revenue Attribution & Real ROI Calculation
  const actualSpend = 30000; // Actual verified marketing spend
  const fullAttribution = calculateRevenueAttribution({
    companyId: 'comp_full_03',
    leads: fullLeads,
    invoices: fullInvoices,
    totalCost: actualSpend,
    costBySource: { Google: 20000, WhatsApp: 10000 },
  });

  assert.strictEqual(fullAttribution.totalRevenue, 230000, '150k + 80k = 230k verified revenue');
  assert.strictEqual(fullAttribution.totalSpend, 30000, 'Spend = 30,000');
  assert.strictEqual(fullAttribution.revenueBySource.Google.revenue, 150000, 'Google attributed via explicit lead_id');
  assert.strictEqual(fullAttribution.revenueBySource.WhatsApp.revenue, 80000, 'WhatsApp attributed via explicit lead_id');

  // ROI = ((230,000 - 30,000) / 30,000) * 100 = (200,000 / 30,000) * 100 = 666.67%
  const expectedRoi = 666.67;
  assert.strictEqual(fullAttribution.overallRoi, expectedRoi, 'Overall ROI calculated mathematically');
  assert.strictEqual(fullAttribution.attributionStatus, 'VERIFIED');
  console.log(`  ✅ 3.4 Revenue Attribution: Verified ₹2,30,000 revenue with exact explicit lead_id attribution and ${fullAttribution.overallRoi}% ROI.`);

  console.log('\n=========================================================================');
  console.log('🎉 ALL PHASE 5 BUSINESS INTELLIGENCE CLOSURE TESTS PASSED PERFECTLY!');
  console.log('=========================================================================\n');
}

runPhase5AcceptanceTests().catch((err) => {
  console.error('❌ Phase 5 Acceptance Tests Failed:', err);
  process.exit(1);
});
