import assert from 'assert';
import {
  normalizeProviderStatus,
  createReview,
  updateReviewReply,
  syncGoogleReviewsToDatabase,
  persistGoogleReviewBatch,
  getCompanyReviews,
  UniversalProviderStatus,
} from '../server/db';
import {
  resolveCenterCoordinates,
  generate3x3GridCoordinates,
  DataForSeoLocalProvider,
  SerpApiLocalProvider,
  UnconfiguredRankProvider,
} from '../server/localSeoProvider';
import {
  calculateIdentityConfidence,
  GooglePlacesCompetitorProvider,
  SerpApiCompetitorProvider,
  UnconfiguredCompetitorProvider,
} from '../server/competitorProvider';

// Regression: all provider review writes use one transaction and a tenant row lock.
async function testGoogleReviewTransactions() {
  const rows: any[] = [];
  const events: string[] = [];
  let lock = Promise.resolve();
  let companyExists = true;
  let malformedLookup = false;
  let failWriteAt = 0;
  let uncertainWrite = false;
  let failCommit = false;
  let writes = 0;
  const makeConnection = () => {
    let unlock = () => {};
    let staged: any[] = [];
    return {
      beginTransaction: async () => { events.push('begin'); },
      query: async (sql: string, params: any[]) => {
        if (sql.startsWith('SELECT id FROM companies')) {
          assert.ok(sql.endsWith('FOR UPDATE'));
          const previous = lock;
          lock = new Promise<void>(resolve => { unlock = resolve; });
          await previous;
          events.push('lock');
          return [companyExists ? [{ id: params[0] }] : []];
        }
        if (sql.startsWith('SELECT id FROM reviews')) {
          assert.ok(sql.endsWith('FOR UPDATE'));
          if (malformedLookup) return [null];
          return [[...rows, ...staged].filter(row => row[1] === params[0] && row[11] === params[1] &&
            (sql.includes('BINARY external_review_id') ? row[12] === params[2] :
              row[12] === null && row[2] === params[2] && row[6] === params[3] && row[4] === params[4] && row[3] === params[5]))];
        }
        assert.ok(sql.includes('INSERT INTO reviews'));
        writes++;
        if (writes === failWriteAt) throw new Error('fixture write failure');
        staged.push(params);
        return [{ affectedRows: uncertainWrite ? 0 : 1 }];
      },
      commit: async () => {
        if (failCommit) throw new Error('fixture commit failure');
        rows.push(...staged); staged = []; events.push('commit');
      },
      rollback: async () => { staged = []; events.push('rollback'); },
      release: () => { events.push('release'); unlock(); },
    };
  };
  const review = (id: string, company_id = 'tenant-a'): any => ({
    id, company_id, author: 'Customer', content: 'Real review', rating: 4, date: '2026-12-01',
    relative_time: null, sentiment: 'positive', topic: 'Google Review', replied: false, source: 'google',
  });
  const persist = (items: any[], tenant = 'tenant-a') => persistGoogleReviewBatch(makeConnection() as any, tenant, items);
  const counts = await Promise.all([persist([review('one')]), persist([review('two')])]);
  assert.deepStrictEqual(counts, [1, 0]);
  assert.strictEqual(rows.length, 1);
  assert.strictEqual(await persist([review('foreign', 'tenant-b')], 'tenant-b'), 1);
  assert.strictEqual(await persist([review('repeat'), review('repeat2')]), 0);
  assert.strictEqual(rows.length, 2);
  await assert.rejects(persist([review('bad', 'tenant-b')]), /TENANT_MISMATCH/);
  companyExists = false;
  await assert.rejects(persist([review('missing')]), /WORKSPACE_NOT_CONFIRMED/);
  companyExists = true; malformedLookup = true;
  await assert.rejects(persist([review('lookup')]), /LOOKUP_NOT_CONFIRMED/);
  malformedLookup = false;
  const first = { ...review('first'), content: 'first new row' };
  const second = { ...review('second'), content: 'second new row' };
  failWriteAt = writes + 2;
  await assert.rejects(persist([first, second]), /fixture write failure/);
  assert.strictEqual(rows.length, 2);
  failWriteAt = 0; uncertainWrite = true;
  await assert.rejects(persist([first]), /WRITE_NOT_CONFIRMED/);
  assert.strictEqual(rows.length, 2);
  uncertainWrite = false; failCommit = true;
  await assert.rejects(persist([first]), /fixture commit failure/);
  assert.strictEqual(rows.length, 2);
  failCommit = false;
  assert.strictEqual(await persist([first, second]), 2);
  assert.strictEqual(rows.length, 4);
  assert.strictEqual(events.filter(e => e === 'begin').length, events.filter(e => e === 'release').length);
  assert.strictEqual(events.filter(e => e === 'rollback').length, 6);
  const identified = { ...review('id-one'), external_review_id: 'provider-id-1', retrieved_at: '2026-12-15T00:00:00Z' };
  assert.strictEqual(await persist([identified]), 1);
  assert.strictEqual(await persist([{ ...identified, id: 'id-two', content: 'Edited' }]), 0);
  assert.strictEqual(await persist([{ ...identified, id: 'id-three', external_review_id: 'provider-id-2' }]), 1);
  assert.strictEqual(rows.find(row => row[0] === 'id-one')[12], 'provider-id-1');
  assert.strictEqual(rows.find(row => row[0] === 'id-one')[13], identified.retrieved_at);
  assert.strictEqual(rows.find(row => row[0] === 'id-one')[14], 'GOOGLE_VERIFIED');
}

async function runProviderTruthTests() {
  await testGoogleReviewTransactions();
  console.log('🧪 Starting Phase 3 Provider Integrations & Verified Telemetry Tests...');

  // =========================================================================
  // TEST 1: Universal Provider State Model Normalization
  // =========================================================================
  console.log('Test 1: Universal Provider State Model Normalization');

  assert.strictEqual(normalizeProviderStatus('CONNECTED', true), 'CONNECTED');
  assert.strictEqual(normalizeProviderStatus('active', true), 'CONNECTED');
  assert.strictEqual(normalizeProviderStatus('VERIFIED', true), 'VERIFIED');
  assert.strictEqual(normalizeProviderStatus('testing', true), 'CONNECTING');
  assert.strictEqual(normalizeProviderStatus('saved', true), 'CONFIGURED');
  assert.strictEqual(normalizeProviderStatus('error', true, null, 'Invalid key'), 'FAILED');
  assert.strictEqual(normalizeProviderStatus(null, false), 'NOT_CONFIGURED');
  assert.strictEqual(normalizeProviderStatus('UNAVAILABLE', true), 'UNAVAILABLE');
  assert.strictEqual(normalizeProviderStatus('NOT_FOUND', true), 'NOT_FOUND');

  console.log('  ✅ Test 1 Passed: Universal provider status correctly normalized across all 9 canonical states.');

  // =========================================================================
  // TEST 2: Unknown City Returns NULL Coordinates & Prevents Null Dereference
  // =========================================================================
  console.log('Test 2: Unknown City Returns NULL Coordinates & Prevents Null Dereference');

  const unknownCityResult = resolveCenterCoordinates('Atlantis Unknown City 999');
  assert.strictEqual(unknownCityResult, null, 'Unknown city must resolve to null coordinates without guessing');

  assert.deepStrictEqual(resolveCenterCoordinates('Navi Mumbai, Maharashtra'), { lat: 19.033, lng: 73.0297 });
  assert.deepStrictEqual(resolveCenterCoordinates('Mumbai'), { lat: 18.922, lng: 72.8347 });
  assert.deepStrictEqual(resolveCenterCoordinates('Unknown', 0, 0), { lat: 0, lng: 0 });
  assert.strictEqual(resolveCenterCoordinates('Mumbai', 91, 72), null);
  assert.strictEqual(resolveCenterCoordinates('Mumbai', 19, 181), null);
  assert.strictEqual(resolveCenterCoordinates('Mumbai', Infinity, 72), null);
  assert.strictEqual(resolveCenterCoordinates('Mumbai', 19), null);
  assert.strictEqual(resolveCenterCoordinates('Notmumbai'), null);

  const knownCityResult = resolveCenterCoordinates('Thane');
  assert(knownCityResult !== null, 'Known city should resolve coordinates');
  assert.strictEqual(typeof knownCityResult?.lat, 'number');
  assert.strictEqual(typeof knownCityResult?.lng, 'number');

  // Verify 3x3 grid generation works when center coordinates exist
  const gridNodes = generate3x3GridCoordinates(knownCityResult.lat, knownCityResult.lng);
  assert.strictEqual(gridNodes.length, 9, '3x3 grid must have exactly 9 coordinates');

  console.log('  ✅ Test 2 Passed: Unknown city strictly returns null coordinates without null pointer exception.');

  // =========================================================================
  // TEST 3: Unconfigured Rank Provider Returns UNAVAILABLE (Zero Fake Ranks)
  // =========================================================================
  console.log('Test 3: Unconfigured Rank Provider Returns UNAVAILABLE');

  const unconfiguredProvider = new UnconfiguredRankProvider();
  const unconfiguredResult = await unconfiguredProvider.scanRankGrid({
    companyId: 'test_comp_001',
    businessName: 'Unconfigured Test Corp',
    keyword: 'best bakery',
    city: 'Thane',
    centerLat: 19.2183,
    centerLng: 72.9781,
    coordinates: gridNodes,
  });

  assert.strictEqual(unconfiguredResult.status, 'UNAVAILABLE');
  assert.strictEqual(unconfiguredResult.overallRank, null);
  assert.strictEqual(unconfiguredResult.observations.length, 9);
  assert(unconfiguredResult.observations.every((o) => o.position === null && o.status === 'UNAVAILABLE'));

  console.log('  ✅ Test 3 Passed: Unconfigured provider returns honest UNAVAILABLE state with null positions.');

  // =========================================================================
  // TEST 4: Google Review Null Handling (Nullable Rating & Nullable Date)
  // =========================================================================
  console.log('Test 4: Google Review Sync preserves NULL rating & NULL date without defaults');

  const testCompId = `comp_test_${Date.now()}`;
  const insertedGoogleReviews = await syncGoogleReviewsToDatabase(testCompId, [
    {
      author_name: 'Anonymous Reviewer 1',
      rating: null,
      text: 'Good service but no numeric rating provided',
      time: null,
    },
    {
      author_name: 'Specific Reviewer 2',
      rating: 4,
      text: 'Very satisfied with prompt support',
      time: 1700000000,
    },
  ]);

  assert.strictEqual(insertedGoogleReviews, 2, 'Each new review must be counted once');
  assert.strictEqual(await syncGoogleReviewsToDatabase(testCompId, [{
    author_name: 'Specific Reviewer 2', rating: 4, text: 'Very satisfied with prompt support', time: 1700000000,
  }]), 0, 'Repeated Google observations must not be counted twice');
  const reviews = await getCompanyReviews(testCompId);
  const nullRatingReview = reviews.find((r) => r.author === 'Anonymous Reviewer 1');
  assert(nullRatingReview, 'Null rating review must be persisted');
  assert.strictEqual(nullRatingReview?.rating, null, 'Missing rating must remain null (never default to 5)');
  assert.strictEqual(nullRatingReview?.date, null, 'Missing review time must remain null (never default to today)');
  assert.strictEqual(nullRatingReview?.provenance_status, 'GOOGLE_VERIFIED');

  console.log('  ✅ Test 4 Passed: Missing review ratings and dates are preserved as NULL without synthetic defaults.');

  // =========================================================================
  // TEST 5: Manual Reviews Are Strictly USER_ENTERED (Never GOOGLE_VERIFIED)
  // =========================================================================
  console.log('Test 5: Manual Reviews Are Strictly USER_ENTERED');

  const manualRev = await createReview({
    company_id: testCompId,
    author: 'Direct Client Feedback',
    rating: 5,
    date: '2026-10-01',
    content: 'Client gave verbal feedback at showroom',
    source: 'manual',
    replied: false,
  });

  assert.strictEqual(manualRev.provenance_status, 'USER_ENTERED', 'Manual review must strictly have USER_ENTERED provenance');
  assert.notStrictEqual(manualRev.provenance_status, 'GOOGLE_VERIFIED', 'Manual review must NEVER be classified as GOOGLE_VERIFIED');

  console.log('  ✅ Test 5 Passed: Manually entered reviews are strictly tagged USER_ENTERED.');

  // =========================================================================
  // TEST 6: Review Reply Semantics (LOCAL_ONLY vs GOOGLE_PUBLISHED)
  // =========================================================================
  console.log('Test 6: Review Reply Semantics (LOCAL_ONLY vs GOOGLE_PUBLISHED)');

  const localUpdated = await updateReviewReply(
    manualRev.id,
    'Thank you for visiting our showroom!',
    testCompId,
    'LOCAL_ONLY'
  );
  assert.strictEqual(localUpdated, true);

  const updatedReviews = await getCompanyReviews(testCompId);
  const foundManual = updatedReviews.find((r) => r.id === manualRev.id);
  assert.strictEqual(foundManual?.replied, true);
  assert.strictEqual(foundManual?.reply_status, 'LOCAL_ONLY', 'Local reply must have reply_status LOCAL_ONLY');

  console.log('  ✅ Test 6 Passed: Local replies are recorded with LOCAL_ONLY status.');

  // =========================================================================
  // TEST 7: Competitor Identity Confidence & Candidate Boundary
  // =========================================================================
  console.log('Test 7: Competitor Identity Confidence Scoring');

  const exactPlaceMatch = calculateIdentityConfidence('Apex Solutions', 'Apex Solutions Ltd', 'ChIJ123', 'ChIJ123');
  assert.strictEqual(exactPlaceMatch.confidence, 1.0);
  assert.strictEqual(exactPlaceMatch.verified, true);
  assert.strictEqual(exactPlaceMatch.isCandidateOnly, false);

  const nameExactMatch = calculateIdentityConfidence('Apex Solutions', 'Apex Solutions');
  assert.strictEqual(nameExactMatch.confidence, 0.95);
  assert.strictEqual(nameExactMatch.verified, true);

  const nameSubstringMatch = calculateIdentityConfidence('Apex Solutions', 'Apex Solutions Pvt Ltd');
  assert.strictEqual(nameSubstringMatch.confidence, 0.75);
  assert.strictEqual(nameSubstringMatch.verified, false);
  assert.strictEqual(nameSubstringMatch.isCandidateOnly, true);
  assert.strictEqual(calculateIdentityConfidence('Apex Solutions', 'Apex Solutions', 'expected-id', 'different-id').verified, false);
  assert.strictEqual(calculateIdentityConfidence('Apex Solutions', 'Apex Solutions', 'expected-id', null).verified, false);

  const lowConfidenceMatch = calculateIdentityConfidence('Apex Solutions', 'Completely Different Bakery');
  assert.strictEqual(lowConfidenceMatch.confidence, 0.35);
  assert.strictEqual(lowConfidenceMatch.verified, false);
  assert.strictEqual(lowConfidenceMatch.isCandidateOnly, true);

  console.log('  ✅ Test 7 Passed: Competitor identity confidence prevents unverified candidate search results from polluting authoritative data.');

  // Provider-response regression: the returned identity, not the request, is authoritative.
  const originalFetch = globalThis.fetch;
  try {
    const ctx = { companyId: 'identity_test', competitorId: 'tracked', name: 'Apex Solutions', placeId: 'expected-id', keyword: 'seo' };
    const mockResponse = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
    globalThis.fetch = async () => mockResponse({ status: 'OK', result: { place_id: 'different-id', name: 'Apex Solutions', rating: 4.9, user_ratings_total: 99 } });
    const places = new GooglePlacesCompetitorProvider('test-key');
    const mismatch = await places.fetchCompetitorObservation(ctx);
    assert.strictEqual(mismatch.dataClassification, 'UNAVAILABLE');
    assert.strictEqual(mismatch.candidate, true);
    assert.strictEqual(mismatch.placeId, 'expected-id');
    assert.strictEqual(mismatch.rating, null);
    assert.strictEqual(mismatch.reviewsCount, null);

    globalThis.fetch = async () => mockResponse({ status: 'OK', result: { name: 'Apex Solutions', rating: 4.9 } });
    assert.strictEqual((await places.fetchCompetitorObservation(ctx)).dataClassification, 'UNAVAILABLE');

    globalThis.fetch = async () => mockResponse({ status: 'OK', result: { place_id: 'expected-id', name: 'Apex Solutions', rating: 4.8, user_ratings_total: 20 } });
    const verified = await places.fetchCompetitorObservation(ctx);
    assert.strictEqual(verified.dataClassification, 'LIVE');
    assert.strictEqual(verified.rating, 4.8);
    assert.strictEqual(verified.reviewsCount, 20);

    const serp = new SerpApiCompetitorProvider('test-key');
    globalThis.fetch = async () => mockResponse({ local_results: [{ title: 'Apex Solutions', place_id: 'different-id', rating: 4.9, reviews: 99 }] });
    const candidate = await serp.fetchCompetitorObservation(ctx);
    assert.strictEqual(candidate.candidate, true);
    assert.strictEqual(candidate.rating, null);
    assert.strictEqual(candidate.rankPosition, null);
    assert.strictEqual(candidate.placeId, 'expected-id');

    globalThis.fetch = async () => mockResponse({ local_results: [{ title: 'Apex Solutions', place_id: 'different-id' }, { title: 'Apex Solutions', place_id: 'expected-id', rating: 4.8 }] });
    const ranked = await serp.fetchCompetitorObservation(ctx);
    assert.strictEqual(ranked.dataClassification, 'LIVE');
    assert.strictEqual(ranked.rankPosition, 2);
    assert.strictEqual(ranked.placeId, 'expected-id');

    globalThis.fetch = async () => mockResponse({ local_results: [{ title: 'Apex Solutions', place_id: 'expected-id', rating: 4.8 }] }, 503);
    assert.strictEqual((await serp.fetchCompetitorObservation(ctx)).dataClassification, 'UNAVAILABLE');
  } finally {
    globalThis.fetch = originalFetch;
  }

  // =========================================================================
  // TEST 8: Competitor Provider Unconfigured Behavior
  // =========================================================================
  console.log('Test 8: Competitor Provider Unconfigured Behavior');

  const unconfiguredCompProvider = new UnconfiguredCompetitorProvider();
  const compObs = await unconfiguredCompProvider.fetchCompetitorObservation({
    companyId: testCompId,
    competitorId: 'comp_cand_1',
    name: 'Competitor X',
  });

  assert.strictEqual(compObs.dataClassification, 'UNAVAILABLE');
  assert.strictEqual(compObs.rating, null);
  assert.strictEqual(compObs.reviewsCount, null);
  assert.strictEqual(compObs.candidate, true);

  console.log('  ✅ Test 8 Passed: Unconfigured competitor provider reports honest UNAVAILABLE metrics.');

  // =========================================================================
  // TEST 9: Local SEO Provider Network / Quota Failure Handling
  // =========================================================================
  console.log('Test 9: DataForSEO / SerpAPI isConfigured credential safety');

  const dataForSeo = new DataForSeoLocalProvider();
  assert.strictEqual(dataForSeo.isConfigured({}), false);
  assert.strictEqual(dataForSeo.isConfigured({ login: 'user', password: 'pwd' }), true);

  const serpApi = new SerpApiLocalProvider();
  assert.strictEqual(serpApi.isConfigured({}), false);
  assert.strictEqual(serpApi.isConfigured({ apiKey: '123456789' }), true);

  console.log('  ✅ Test 9 Passed: Local SEO providers correctly validate credentials.');

  // Rank provider regression: exact Place ID and provider-supplied positions.
  const rankContext = {
    companyId: testCompId, businessName: 'Apex Solutions', placeId: 'tracked-place',
    keyword: 'seo', city: 'Thane', centerLat: 19.2183, centerLng: 72.9781,
    coordinates: [gridNodes[4]],
  };
  const oldRankFetch = globalThis.fetch;
  try {
    const jsonResponse = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    globalThis.fetch = async () => jsonResponse({
      status_code: 20000, tasks: [{ status_code: 20000, result: [{ items: [
        { type: 'maps_search', rank_group: 1, title: 'Apex Solutions', place_id: 'wrong-place' },
        { type: 'maps_search', rank_group: 7, title: 'Apex Solutions', place_id: 'tracked-place' },
      ] }] }],
    });
    const dataRank = await dataForSeo.scanRankGrid(rankContext, { login: 'user', password: 'pwd' });
    assert.strictEqual(dataRank.overallRank, 7);
    assert.strictEqual(dataRank.observations[0].position, 7);
    globalThis.fetch = async () => jsonResponse({
      search_metadata: { status: 'Success' }, local_results: [
        { position: 1, title: 'Apex Solutions', place_id: 'wrong-place' },
        { position: 6, title: 'Different display name', place_id: 'tracked-place' },
      ],
    });
    assert.strictEqual((await serpApi.scanRankGrid(rankContext, { apiKey: 'test-key' })).overallRank, 6);
    assert.strictEqual((await serpApi.scanRankGrid({ ...rankContext, coordinates: [gridNodes[0]] }, { apiKey: 'test-key' })).overallRank, null);
    globalThis.fetch = async () => jsonResponse({ search_metadata: { status: 'Success' },
      local_results: [{ position: 1, title: 'Apex Solutions', place_id: 'wrong-place' }] });
    assert.strictEqual((await serpApi.scanRankGrid(rankContext, { apiKey: 'test-key' })).overallRank, null);
    globalThis.fetch = async () => { throw new Error('Must not fetch without a tracked identity'); };
    const missingIdentity = await serpApi.scanRankGrid({ ...rankContext, placeId: undefined }, { apiKey: 'test-key' });
    assert.strictEqual(missingIdentity.status, 'UNAVAILABLE');
    assert.strictEqual(missingIdentity.overallRank, null);
    globalThis.fetch = async () => jsonResponse({ status_code: 20000, tasks: [{ status_code: 40100, result: [{ items: [
      { type: 'maps_search', rank_group: 1, place_id: 'tracked-place' },
    ] }] }] });
    assert.strictEqual((await dataForSeo.scanRankGrid(rankContext, { login: 'user', password: 'pwd' })).status, 'FAILED');
    globalThis.fetch = async () => jsonResponse({ error: 'Quota exceeded', search_metadata: { status: 'Error' },
      local_results: [{ position: 1, place_id: 'tracked-place' }] });
    assert.strictEqual((await serpApi.scanRankGrid(rankContext, { apiKey: 'test-key' })).status, 'FAILED');
  } finally {
    globalThis.fetch = oldRankFetch;
  }


  console.log('=========================================================================');
  console.log('🎉 ALL PHASE 3 PROVIDER INTEGRATION & VERIFIED TELEMETRY TESTS PASSED!');
  console.log('=========================================================================');
}

runProviderTruthTests().catch((err) => {
  console.error('❌ Test execution error:', err);
  process.exit(1);
});
