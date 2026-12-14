import { reviewEvidenceState, scopedReviewEvidence } from '../server/reviewEvidence';
import { readReviewMetricEvidence } from '../server/growthScoreEngine';
import assert from 'assert';
import { calculateGrowthIntelligenceScore } from '../server/growthScoreEngine';
import {
  buildStructuredEvidence,
  buildEvidenceGroundedPrompt,
  generateDeterministicSummary,
  renderSelectedExecutiveTakeaways,
  StructuredEvidenceItem,
} from '../server/aiExecutiveSummary';
import {
  BusinessProfile,
  ReviewItem,
  LeadItem,
  ContentPost,
  RankObservation,
} from '../src/types';

console.log('🧪 Starting AI Executive Summary Evidence Grounding Unit Tests...\n');

// 1. Real Evidence Test
console.log('Test 1: Real Verified Evidence - strict grounding and zero invention');
const realBusiness: BusinessProfile = {
  id: 'comp-real-1',
  name: 'Aaditech Solution',
  category: 'IT & Web Development',
  city: 'Thane',
  address: 'Naupada, Thane, MH',
  website: 'https://aaditechs.in',
  phone: '+919876543210',
  subCategory: 'Software Development',
  state: 'Maharashtra',
  country: 'India',
  email: 'contact@aaditechs.in',
  whatsapp: '+919876543210',
  description: 'Enterprise IT development and marketing solutions',
  services: ['Web Development', 'SEO'],
  products: [],
  priceRange: '₹₹',
  openingHours: 'Mon-Sat 9AM-8PM',
  serviceAreas: ['Thane', 'Mumbai'],
  brandKit: {
    logoUrl: '',
    primaryColor: '#4f46e5',
    secondaryColor: '#0f172a',
    fontFamily: 'Plus Jakarta Sans',
    tagline: '',
    brandTone: '',
    preferredLanguage: 'English',
  },
  connectedAccounts: {
    googleBusiness: true,
    metaFacebook: false,
    metaInstagram: false,
    whatsappBusiness: false,
    telegramBot: false,
    website: true,
  },
};

const realReviews: ReviewItem[] = [
  {
    id: 'rev-1',
    author: 'Rajesh Kumar',
    rating: 5,
    date: '2026-09-15',
    relativeTime: '5 days ago',
    content: 'Excellent web development team in Thane.',
    sentiment: 'positive',
    topic: 'Quality',
    replied: true,
    replyStatus: 'GOOGLE_VERIFIED',
    source: 'google',
    provenanceStatus: 'GOOGLE_VERIFIED',
  },
  {
    id: 'rev-2',
    author: 'Dr. Patwardhan',
    rating: 4,
    date: '2026-09-18',
    relativeTime: '2 days ago',
    content: 'Great support on our clinic local SEO.',
    sentiment: 'positive',
    topic: 'Support',
    replied: false,
    source: 'google',
    provenanceStatus: 'GOOGLE_VERIFIED',
  },
];

const realLeads: LeadItem[] = [
  {
    id: 'lead-1',
    name: 'Vikram Malhotra',
    phone: '+919820011223',
    source: 'Google Maps',
    stage: 'new',
    serviceRequested: 'Custom CRM Portal',
    intentScore: 85,
    date: '2026-09-19',
    notes: 'Inquiry via Google Maps',
    aiSuggestedReply: 'Hello Vikram, how can we assist you with your CRM Portal?',
  },
];

const realPosts: ContentPost[] = [
  {
    id: 'post-1',
    title: 'Top 5 Local SEO Tips 2026',
    type: 'educational',
    platforms: ['google'],
    caption: 'Boost your local rank today!',
    headline: 'Local SEO Tips',
    cta: 'Call Now',
    imageUrl: '',
    hashtags: ['#SEO', '#Thane'],
    status: 'published',
    scheduledDate: '2026-09-11',
    timeSlot: '10:00 AM',
  },
];

const realRankObs: RankObservation[] = [
  {
    id: 'rank-1',
    companyId: 'comp-real-1',
    keyword: 'web development thane',
    latitude: 19.2183,
    longitude: 72.9781,
    gridIndex: 0,
    position: 2,
    provider: 'dataforseo',
    status: 'VERIFIED',
    timestamp: '2026-09-19T00:00:00.000Z',
  },
];

const realEvidence = buildStructuredEvidence({
  businessProfile: realBusiness,
  reviews: realReviews,
  leads: realLeads,
  posts: realPosts,
  rankObservations: realRankObs,
  customDomainVerified: true,
  growthScore: {
    overall: 84,
    status: 'CALCULATED',
    breakdown: {
      googleProfile: 90,
      localSeo: 80,
      reviews: 85,
      socialMedia: 75,
      content: 80,
      website: 95,
      customerEngagement: 80,
    },
  },
  isDemoMode: false,
  overrideTimestamp: '2026-09-20T00:00:00.000Z',
});

// Check evidence items
assert.ok(realEvidence.length >= 6, 'Should generate comprehensive structured evidence');
const revEvidence = realEvidence.find((e) => e.metric === 'Recorded customer reviews count');
assert.strictEqual(revEvidence?.value, 2, 'Should capture exact verified reviews count (2)');
assert.strictEqual(revEvidence?.status, 'VERIFIED', 'Status should be VERIFIED for linked account');

const leadEvidence = realEvidence.find((e) => e.metric === 'Total CRM leads');
assert.strictEqual(leadEvidence?.value, 1, 'Should capture exact CRM leads count (1)');
assert.strictEqual(leadEvidence?.status, 'CALCULATED');

const prompt = buildEvidenceGroundedPrompt('Aaditech Solution', 'Thane', 'IT Services', realEvidence);
assert.ok(prompt.includes('"metric": "Recorded customer reviews count"'), 'Prompt must contain structured JSON evidence');
assert.ok(prompt.includes('You must NOT invent'), 'Prompt must contain anti-hallucination guardrails');

const deterministicSummary = generateDeterministicSummary('Aaditech Solution', 'Thane', realEvidence);
assert.ok(deterministicSummary.headline.includes('1 recorded CRM leads'), 'Headline must use recorded CRM lead counts');
assert.ok(deterministicSummary.summary.includes('2 verified reviews'), 'Summary must strictly cite verified reviews');
assert.ok(deterministicSummary.summary.includes('#2'), 'Summary must cite verified rank #2');
console.log('  ✅ Test 1 Passed: Real verified evidence correctly grounded without hallucination.\n');

// 2. Missing Evidence Test (e.g. No Rank, No Domain)
console.log('Test 2: Missing Evidence - explicit UNAVAILABLE indicators');
const missingEvidence = buildStructuredEvidence({
  businessProfile: {
    ...realBusiness,
    connectedAccounts: {
      googleBusiness: false,
      metaFacebook: false,
      metaInstagram: false,
      whatsappBusiness: false,
      telegramBot: false,
      website: false,
    },
  },
  reviews: [],
  leads: [],
  posts: [],
  rankObservations: [],
  customDomainVerified: false,
  growthScore: null,
  isDemoMode: false,
});

const rankItem = missingEvidence.find((e) => e.metric === 'Local Map Pack rank');
assert.strictEqual(rankItem?.value, null, 'Rank value must be null when missing');
assert.strictEqual(rankItem?.status, 'UNAVAILABLE', 'Rank status must be UNAVAILABLE');

const revItem = missingEvidence.find((e) => e.metric === 'Recorded customer reviews count');
assert.strictEqual(revItem?.value, null, 'Reviews count must be null when missing');
assert.strictEqual(revItem?.status, 'UNAVAILABLE', 'Reviews status must be UNAVAILABLE');

const missingSummary = generateDeterministicSummary('New Bakery', 'Pune', missingEvidence);
assert.ok(
  missingSummary.summary.includes('Public review data is currently unavailable') ||
    missingSummary.summary.includes('unavailable'),
  'Summary must state that review data is unavailable'
);
assert.ok(
  missingSummary.summary.includes('Local Map Pack rank telemetry is currently unavailable') ||
    missingSummary.summary.includes('unavailable'),
  'Summary must state that rank data is unavailable'
);
console.log('  ✅ Test 2 Passed: Missing evidence correctly marked UNAVAILABLE and not guessed.\n');

// 3. Empty Evidence Test (all fields null/empty)
console.log('Test 3: Empty Evidence - zero telemetry handling');
const emptyEvidence = buildStructuredEvidence({
  businessProfile: null,
  reviews: null,
  leads: null,
  posts: null,
  rankObservations: null,
  customDomainVerified: false,
  growthScore: null,
  isDemoMode: false,
});

const emptySummary = generateDeterministicSummary('', '', emptyEvidence);
assert.strictEqual(emptySummary.overallStatus, 'UNAVAILABLE');
assert.ok(
  emptySummary.summary.includes('No verified marketing telemetry'),
  'Empty evidence must inform user that telemetry is uninitialized'
);
console.log('  ✅ Test 3 Passed: Empty evidence handled safely.\n');

// 4. Demo Data Test (Demo data must NEVER be classified VERIFIED)
console.log('Test 4: Demo Data - must NEVER be classified as VERIFIED');
const demoEvidence = buildStructuredEvidence({
  businessProfile: realBusiness,
  reviews: realReviews,
  leads: realLeads,
  posts: realPosts,
  rankObservations: realRankObs,
  customDomainVerified: true,
  growthScore: { overall: 90, status: 'CALCULATED', breakdown: {} as any },
  isDemoMode: true, // FLAG DEMO
});

const verifiedItemsInDemo = demoEvidence.filter((e) => e.status === 'VERIFIED');
assert.strictEqual(
  verifiedItemsInDemo.length,
  0,
  'CRITICAL: Demo data must NEVER contain VERIFIED status items!'
);

const demoItems = demoEvidence.filter((e) => e.status === 'DEMO');
assert.ok(demoItems.length >= 4, 'Demo items must be tagged with DEMO status');

const demoSummary = generateDeterministicSummary('Demo Enterprise', 'Demo City', demoEvidence);
assert.strictEqual(demoSummary.overallStatus, 'DEMO', 'Overall status for demo data must be DEMO');
console.log('  ✅ Test 4 Passed: Demo data strictly isolated and never classified as VERIFIED.\n');

// 5. Conflicting Data Test
console.log('Test 5: Conflicting Data - conservative normalization');
const conflictingReviews: ReviewItem[] = [
  {
    id: 'rev-c1',
    author: 'A',
    rating: 5,
    date: '2026-09-01',
    relativeTime: '1m',
    content: 'Great',
    sentiment: 'positive',
    topic: 'General',
    replied: true,
    source: 'google',
  },
  {
    id: 'rev-c2',
    author: 'B',
    rating: 1,
    date: '2026-09-02',
    relativeTime: '1m',
    content: 'Bad',
    sentiment: 'negative',
    topic: 'Service',
    replied: false,
    source: 'facebook',
  },
];

const conflictingEvidence = buildStructuredEvidence({
  businessProfile: {
    ...realBusiness,
    connectedAccounts: {
      googleBusiness: false, // Google disconnected but reviews exist in database
      metaFacebook: false,
      metaInstagram: false,
      whatsappBusiness: false,
      telegramBot: false,
      website: false,
    },
  },
  reviews: conflictingReviews,
  leads: [],
  posts: [],
  rankObservations: [
    { id: '1', companyId: 'c1', keyword: 'k', latitude: 0, longitude: 0, gridIndex: 0, position: 0, timestamp: '' }, // Position 0 (invalid)
  ],
  isDemoMode: false,
});

const conflictingRank = conflictingEvidence.find((e) => e.metric === 'Local Map Pack rank');
// Rank with invalid position 0 should be treated as UNAVAILABLE rather than rank #0
assert.strictEqual(conflictingRank?.status, 'UNAVAILABLE', 'Invalid rank 0 must be treated as UNAVAILABLE');

const conflictingReviewCount = conflictingEvidence.find((e) => e.metric === 'Recorded customer reviews count');
assert.strictEqual(conflictingReviewCount?.value, 2);
assert.strictEqual(conflictingReviewCount?.status, 'USER_ENTERED', 'Disconnected provider must be USER_ENTERED');

console.log('  ✅ Test 5 Passed: Conflicting and irregular data resolved safely.\n');

// Shared intelligence evidence regression: missing ratings, reply provenance and rank truth.
const cutoff = '2026-12-15T00:00:00Z';
const rank = { companyId: 'c1', provider: 'dataforseo', status: 'VERIFIED', position: 3, timestamp: '2026-12-14T00:00:00Z' };
const reviews = [
  { rating: 5, source: 'google', provenanceStatus: 'GOOGLE_VERIFIED', replied: true, replyStatus: 'LOCAL_ONLY' },
  { rating: null, source: 'google', replied: true, replyStatus: 'GOOGLE_PUBLISHED' },
  { rating: 3, source: 'manual', replied: true },
  { rating: 0, source: 'google', replied: false, replyText: 'draft' },
  { rating: 6, source: 'manual', replied: false },
  { rating: '5', source: 'manual', replied: false },
];
const mixed = { businessProfile: { id: 'c1' }, reviews, rankObservations: [rank,
  { ...rank, position: 1, status: 'FAILED' },
  { ...rank, position: 1, provider: 'mock' },
  { ...rank, position: 1, companyId: 'foreign' },
  { ...rank, position: 1, timestamp: '2027-01-01' },
], overrideTimestamp: cutoff };
const evidence = buildStructuredEvidence(mixed);
const metric = (id: string) => evidence.find(e => e.evidenceId === id);
assert.equal(metric('ev_reviews_count')?.value, 6);
assert.equal(metric('ev_reviews_count')?.status, 'USER_ENTERED');
assert.equal(metric('ev_reviews_avg_rating')?.value, 4);
assert.equal(metric('ev_reviews_positive_sentiment')?.value, '50%');
assert.equal(metric('ev_reviews_unanswered')?.value, 4);
assert.equal(metric('ev_seo_local_rank')?.value, '#3');
assert.equal(metric('ev_seo_grid_nodes')?.value, 1);
assert.ok(generateDeterministicSummary('Tenant', '', evidence).summary.includes('6 recorded reviews'));
const score = calculateGrowthIntelligenceScore(mixed);
const telemetry = (key: string) => score.telemetry.find(t => t.pillarKey === key);
assert.equal(telemetry('reviews')?.inputValues.averageRating, 4);
assert.equal(telemetry('reviews')?.inputValues.ratedReviewCount, 2);
assert.equal(telemetry('customerEngagement')?.inputValues.repliedReviewsCount, 2);
assert.equal(telemetry('localSeo')?.inputValues.calculatedAverageRank, 3);
assert.equal(telemetry('localSeo')?.status, 'VERIFIED');
const missing = { reviews: [{ rating: null, source: 'manual', replied: false }], rankObservations: [],
  keywordRanks: [{ rank: 1 }], rankPosition: 1, overrideTimestamp: cutoff };
const missingScore = calculateGrowthIntelligenceScore(missing);
assert.equal(missingScore.breakdown.reviews, null);
assert.equal(missingScore.breakdown.localSeo, null);
const missingRatings = buildStructuredEvidence(missing);
assert.equal(missingRatings.find(e => e.evidenceId === 'ev_reviews_avg_rating')?.value, null);
assert.equal(missingRatings.find(e => e.evidenceId === 'ev_reviews_positive_sentiment')?.value, null);
assert.equal(calculateGrowthIntelligenceScore({ businessProfile: { address: 'Recorded address' } }).telemetry[0].inputValues.hasPlaceId, false);
console.log('Shared intelligence evidence regression passed.');

console.log('🎉 ALL AI EXECUTIVE SUMMARY EVIDENCE TESTS PASSED PERFECTLY!\n');


// AI output is a selection, never a source of new facts.
const selectionEvidence: StructuredEvidenceItem[] = [
  { evidenceId: 'a', metric: 'Recorded reviews', value: 4, source: 'Repository', status: 'USER_ENTERED', timestamp: cutoff },
  { evidenceId: 'b', metric: 'Observed rank', value: '#3', source: 'Stored provider result', status: 'VERIFIED', timestamp: cutoff },
  { evidenceId: 'c', metric: 'Unavailable rating', value: null, source: 'Repository', status: 'UNAVAILABLE', timestamp: cutoff },
  { evidenceId: 'd', metric: 'Demo value', value: 2, source: 'Demo', status: 'DEMO', timestamp: cutoff },
];
assert.deepEqual(renderSelectedExecutiveTakeaways('{"evidenceIds":["b","a"]}', selectionEvidence), [
  'Observed rank: #3 [Source: Stored provider result, Status: VERIFIED]',
  'Recorded reviews: 4 [Source: Repository, Status: USER_ENTERED]',
]);
for (const raw of [
  '', 'not JSON', 'null', '[]', '{}', '{"headline":"Revenue doubled","summary":"Invented"}',
  '{"evidenceIds":["a","b"],"summary":"Invented"}',
  '{"evidenceIds":["a","b"],"keyTakeaways":["#1"]}',
  '{"evidenceIds":["a"]}', '{"evidenceIds":["a","a"]}',
  '{"evidenceIds":["a","unknown"]}', '{"evidenceIds":["a","c"]}',
  '{"evidenceIds":["a",3]}', '{"evidenceIds":"a,b"}',
  '{"evidenceIds":["a","b","c","d","e"]}', ' '.repeat(4097),
]) assert.equal(renderSelectedExecutiveTakeaways(raw, selectionEvidence), null);
assert.equal(renderSelectedExecutiveTakeaways('{"evidenceIds":["a","b"]}', [...selectionEvidence, selectionEvidence[0]]), null);
assert.equal(renderSelectedExecutiveTakeaways('{"evidenceIds":["a","b"]}', [{ ...selectionEvidence[0], value: Infinity }, selectionEvidence[1]]), null);
assert.ok(renderSelectedExecutiveTakeaways('{"evidenceIds":["a","d"]}', selectionEvidence)?.[1].includes('Status: DEMO'));
assert.ok(demoSummary.summary.includes('not verified live production numbers'));
assert.ok(!demoSummary.keyTakeaways.some(t => t.includes('Custom domain DNS') && t.includes('Status: VERIFIED')));
assert.ok(prompt.includes('"evidenceIds"'));
console.log('AI evidence selection boundary regression passed.');

// Publishing state must agree with tenant receipts and valid upcoming schedules.
const contentProfile = { id: 'content-c1' };
const contentPosts = [
  { id: 'complete', company_id: 'content-c1', status: 'published', platforms: ['google', 'instagram'] },
  { id: 'partial', company_id: 'content-c1', status: 'published', platforms: ['google', 'instagram'] },
  { id: 'legacy', company_id: 'content-c1', status: 'published', platforms: ['google'] },
  { id: 'future', company_id: 'content-c1', status: 'scheduled', platforms: ['google'] },
  { id: 'expired', company_id: 'content-c1', status: 'scheduled', platforms: ['google'] },
  { id: 'draft', company_id: 'content-c1', status: 'draft', platforms: ['google'] },
  { id: 'foreign', company_id: 'foreign', status: 'published', platforms: ['google'] },
];
const receipt = { company_id: 'content-c1', post_id: 'complete', platform: 'google', status: 'PUBLISHED', provider_post_id: 'g1', published_at: '2026-12-14T00:00:00Z' };
const contentRecords = [receipt, { ...receipt, platform: 'instagram', provider_post_id: 'i1' },
  { ...receipt, post_id: 'partial' }, { ...receipt, post_id: 'legacy', provider_post_id: '' },
  { ...receipt, post_id: 'foreign', company_id: 'foreign' }];
const contentInput = { businessProfile: contentProfile, publishingRecords: contentRecords,
  upcomingScheduledPostIds: ['future', 'draft', 'foreign'], overrideTimestamp: cutoff };
const contentScore = calculateGrowthIntelligenceScore({ ...contentInput, contentPosts });
const contentEvidence = buildStructuredEvidence({ ...contentInput, posts: contentPosts });
assert.equal(contentScore.breakdown.content, 14);
const contentTelemetry = contentScore.telemetry.find(t => t.pillarKey === 'content')?.inputValues;
assert.equal(contentTelemetry?.publishedCount, 1);
assert.equal(contentTelemetry?.scheduledCount, 1);
assert.equal(contentTelemetry?.unconfirmedPublishedCount, 2);
assert.equal(contentTelemetry?.totalPosts, 6);
assert.equal(contentEvidence.find(e => e.evidenceId === 'ev_content_published_posts')?.value, 1);
assert.equal(contentEvidence.find(e => e.evidenceId === 'ev_content_scheduled_posts')?.value, 1);
for (const invalid of [
  { ...receipt, company_id: 'foreign' }, { ...receipt, status: 'UNKNOWN' },
  { ...receipt, published_at: '2027-01-01' }, { ...receipt, provider_post_id: '' },
  { ...receipt, published_at: null },
]) {
  const result = calculateGrowthIntelligenceScore({ ...contentInput, contentPosts: [contentPosts[0]],
    publishingRecords: [invalid, contentRecords[1]], upcomingScheduledPostIds: [] });
  assert.equal(result.breakdown.content, null);
}
assert.equal(calculateGrowthIntelligenceScore({ ...contentInput, contentPosts: [contentPosts[0], contentPosts[0]] }).breakdown.content, null);
assert.equal(calculateGrowthIntelligenceScore({ ...contentInput, contentPosts: [contentPosts[5]] }).breakdown.content, null);
assert.equal(calculateGrowthIntelligenceScore({ ...contentInput, contentPosts, publishingRecords: undefined }).breakdown.content, null);
assert.equal(buildStructuredEvidence({ ...contentInput, posts: contentPosts, publishingRecords: undefined })
  .find(e => e.evidenceId === 'ev_content_published_posts')?.status, 'UNAVAILABLE');
console.log('Shared publishing evidence regression passed.');


// Stage metrics use distinct eligible CRM records, not payment verification.
const stageProfile = { id: 'crm-c1' };
const stageRecords = [
  { id: 'new', company_id: 'crm-c1', stage: 'new' },
  { id: 'contacted', company_id: 'crm-c1', stage: 'contacted' },
  { id: 'qualified', company_id: 'crm-c1', stage: 'qualified' },
  { id: 'opportunity', company_id: 'crm-c1', stage: 'opportunity' },
  { id: 'quote', company_id: 'crm-c1', stage: 'quotation' },
  { id: 'proposal', companyId: 'crm-c1', stage: 'proposal' },
  { id: 'won', company_id: 'crm-c1', stage: 'won' },
  { id: 'lost', company_id: 'crm-c1', stage: 'lost' },
  { id: 'foreign', company_id: 'foreign', stage: 'won' },
  { id: 'conflict', company_id: 'crm-c1', companyId: 'foreign', stage: 'won' },
  { id: 'duplicate', company_id: 'crm-c1', stage: 'won' },
  { id: 'duplicate', company_id: 'crm-c1', stage: 'new' },
  { id: 'invalid', company_id: 'crm-c1', stage: 'paid' },
  { id: '', company_id: 'crm-c1', stage: 'won' },
  null,
];
const stageInput = { businessProfile: stageProfile, leads: stageRecords, overrideTimestamp: cutoff };
const stageScore = calculateGrowthIntelligenceScore(stageInput);
const stageTelemetry = stageScore.telemetry.find(t => t.pillarKey === 'leadConversion');
assert.equal(stageTelemetry?.inputValues.totalLeads, 8);
assert.equal(stageTelemetry?.inputValues.qualifiedLeads, 5);
assert.equal(stageTelemetry?.inputValues.wonLeads, 1);
assert.equal(stageTelemetry?.inputValues.excludedCount, 7);
assert.equal(stageTelemetry?.inputValues.qualificationRatePercent, 63);
assert.equal(stageTelemetry?.inputValues.winRatePercent, 20);
assert.equal(stageScore.breakdown.leadConversion, 49);
assert.ok(stageTelemetry?.notes?.includes('does not establish payment'));
const stageEvidence = buildStructuredEvidence(stageInput);
assert.equal(stageEvidence.find(e => e.evidenceId === 'ev_leads_total')?.value, 8);
assert.equal(stageEvidence.find(e => e.evidenceId === 'ev_leads_total')?.status, 'CALCULATED');
assert.equal(stageEvidence.find(e => e.evidenceId === 'ev_leads_new_inquiries')?.value, 1);
assert.equal(stageEvidence.find(e => e.evidenceId === 'ev_leads_won_clients')?.value, 1);
assert.equal(stageEvidence.find(e => e.evidenceId === 'ev_leads_won_clients')?.metric, 'CRM leads marked won');
const excludedInput = { ...stageInput, leads: stageRecords.slice(8) };
assert.equal(calculateGrowthIntelligenceScore(excludedInput).breakdown.leadConversion, null);
assert.equal(buildStructuredEvidence(excludedInput).find(e => e.evidenceId === 'ev_leads_total')?.status, 'UNAVAILABLE');
assert.equal(buildStructuredEvidence({ ...stageInput, isDemoMode: true }).find(e => e.evidenceId === 'ev_leads_total')?.status, 'DEMO');
console.log('Shared CRM stage evidence regression passed.');


// Shared review evidence contract: publication, local recording, and automation are separate.
{
  const local = { id: 'g1', company_id: 'c1', source: 'google', provenance_status: 'GOOGLE_VERIFIED', replied: true, reply_status: 'LOCAL_ONLY', external_review_id: 'p1', rating: 5 };
  const published = { ...local, id: 'g2', reply_status: 'GOOGLE_PUBLISHED' };
  const manual = { id: 'm1', company_id: 'c1', source: 'manual', provenance_status: 'USER_ENTERED', replied: true, reply_status: 'LOCAL_ONLY', rating: 4 };
  assert.equal(reviewEvidenceState(local).confirmed, false);
  assert.equal(reviewEvidenceState(local).localRecorded, true);
  assert.equal(reviewEvidenceState(local).mayCreateReply, false);
  assert.equal(reviewEvidenceState(published).googlePublished, true);
  assert.equal(reviewEvidenceState(published).confirmed, true);
  assert.equal(reviewEvidenceState(manual).confirmed, true);
  assert.equal(reviewEvidenceState(manual).googlePublished, false);
  assert.equal(reviewEvidenceState({ ...published, provenance_status: 'USER_ENTERED' }).confirmed, false);
  assert.equal(reviewEvidenceState({ ...local, replyStatus: 'GOOGLE_PUBLISHED' }).confirmed, false);
  assert.equal(reviewEvidenceState({ ...local, provenanceStatus: 'USER_ENTERED' }).providerVerified, false);
  assert.equal(reviewEvidenceState({ ...local, source: 'manual' }).providerDispatchEligible, false);
  assert.equal(reviewEvidenceState({ ...local, externalReviewId: 'p2' }).providerDispatchEligible, false);
  assert.equal(reviewEvidenceState({ ...local, replied: false, reply_status: null }).mayCreateReply, true);
  assert.equal(reviewEvidenceState({ ...local, replied: false, reply_status: 'FAILED' }).mayCreateReply, false);
  assert.equal(reviewEvidenceState({ ...local, replied: false, reply_status: null, replyText: 'draft' }).mayCreateReply, false);
  assert.equal(reviewEvidenceState({ ...manual, reply_status: 'GOOGLE_PUBLISHED' }).confirmed, false);
  assert.equal(reviewEvidenceState({ source: 'google', replied: true, reply_status: 'GOOGLE_PUBLISHED' }).confirmed, true);
  assert.equal(scopedReviewEvidence([local, published, manual, { ...manual }, { ...local, id: 'foreign', companyId: 'c2' }], 'c1', true).length, 2);
  assert.equal(scopedReviewEvidence([{ rating: 4 }], 'c1', true).length, 0);
  const metrics = readReviewMetricEvidence([local, published, manual], 'c1');
  assert.equal(metrics.replied.length, 2);
  assert.equal(metrics.localOnly.length, 2);
  assert.equal(metrics.googlePublished.length, 1);
  assert.equal(metrics.verified, false);
  assert.equal(readReviewMetricEvidence([local, published], 'c1').verified, true);
}
