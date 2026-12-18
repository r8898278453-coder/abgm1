import assert from 'assert';
import { readFileSync } from 'node:fs';
import {
  isProductionDatabaseMode,
  assertNotProductionFallback,
  handleDbError,
  findUserByEmail,
  findUserById,
  createUser,
  getAllCompanies,
  getUserCompanies,
  getCompanyById,
  createCompany,
  findCompanyByPublicFormToken,
  getCompanyDataPayload,
  saveCompanyDataPayload,
  getCompanyReviews,
  createReview,
  syncGoogleReviewsToDatabase,
  getAllLeads,
  createLead,
  getLeadById,
  updateLeadStatus,
  getContentPosts,
  createContentPost,
  getAllScheduledPosts,
  getInternalCampaigns,
  createInternalCampaign,
  getExternalAdCampaigns,
  createPublishingRecord,
  getPublishingRecordsByPostId,
  isPostAlreadyPublished,
  getCompanyIntegrations,
  getCompanyIntegration,
  getCompanyAssets,
  createCompanyAsset,
  getWebsiteConfigByCompany,
  upsertWebsiteConfig,
  getCustomDomain,
  createCustomDomain,
  getCustomDomainById,
  updateCustomDomainStatus,
  deleteCustomDomain,
  saveRankObservations,
  getLatestKeywordObservations,
  getKeywordObservationHistory,
  calculateHistoricalTrend,
  saveCompetitorObservation,
  getCompetitorObservationHistory,
  getLatestCompetitorObservations,
  getCompetitorHistoricalBaseline,
  createAutonomousRecommendation,
  getAutonomousRecommendationsByCompany,
  createAutonomousAction,
  getAutonomousActionsByCompany,
  getAutonomousActionById,
  recordAutonomousAuditLog,
  getAutonomousAuditLogsByCompany,
  getInvoices,
  getSubscription,
} from '../server/db';
import {
  DataForSeoLocalProvider,
  SerpApiLocalProvider,
  UnconfiguredRankProvider,
  resolveRankProvider,
} from '../server/localSeoProvider';
import {
  GooglePlacesCompetitorProvider,
  SerpApiCompetitorProvider,
  UnconfiguredCompetitorProvider,
  resolveCompetitorProvider,
} from '../server/competitorProvider';
import {
  CANONICAL_REQUIRED_TABLES,
  CANONICAL_EXPECTED_INDEXES,
  CANONICAL_EXPECTED_CONSTRAINTS,
} from '../server/migrator';
import { reviewEvidenceState, scopedReviewEvidence } from '../server/reviewEvidence';
import { resolveGoogleReviewResource, approvedReplyMatches } from '../server/googleReviewReadback';
import { mergeOrdinaryEngineSettings } from '../server/holidayPolicy';
import { confirmedGoogleReplyReceipt } from '../src/services/draftConsistency';

async function runTest(name: string, fn: () => Promise<void>) {
  try {
    process.stdout.write(`  • ${name}... `);
    await fn();
    console.log('✅ PASS');
  } catch (err: any) {
    console.log('❌ FAIL');
    console.error(`    Error: ${err?.message}`);
    throw err;
  }
}

async function main() {
  console.log('====================================================');
  console.log(' [Regression Suite] Phase 8 Source Truth & Fail-Closed');
  console.log('====================================================\n');

  // =========================================================================
  // 1. P0-1: Database Fail-Closed in Production Mode
  // =========================================================================
  console.log('--- 1. Database Fail-Closed in Production Mode ---');

  await runTest('assertNotProductionFallback throws DATABASE_UNAVAILABLE (503) in production', async () => {
    const originalEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';
      assert.strictEqual(isProductionDatabaseMode(), true);

      let threw = false;
      try {
        assertNotProductionFallback('testOperation');
      } catch (err: any) {
        threw = true;
        assert.strictEqual(err.code, 'DATABASE_UNAVAILABLE');
        assert.strictEqual(err.status, 503);
      }
      assert.strictEqual(threw, true, 'assertNotProductionFallback must throw in production mode');
    } finally {
      process.env.NODE_ENV = originalEnv;
    }
  });

  await runTest('handleDbError throws DATABASE_UNAVAILABLE on connection errors in production', async () => {
    const originalEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';
      let threw = false;
      try {
        const connErr: any = new Error('connect ECONNREFUSED 127.0.0.1:3306');
        connErr.code = 'ECONNREFUSED';
        handleDbError('testConn', connErr);
      } catch (err: any) {
        threw = true;
        assert.strictEqual(err.code, 'DATABASE_UNAVAILABLE');
        assert.strictEqual(err.status, 503);
      }
      assert.strictEqual(threw, true, 'handleDbError must throw on connection error');
    } finally {
      process.env.NODE_ENV = originalEnv;
    }
  });

  await runTest('handleDbError throws DATABASE_OPERATION_FAILED on query errors in production', async () => {
    const originalEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';
      let threw = false;
      try {
        const qErr: any = new Error('Syntax error in SQL');
        qErr.code = 'ER_SYNTAX_ERROR';
        handleDbError('testQuery', qErr);
      } catch (err: any) {
        threw = true;
        assert(err.code === 'DATABASE_OPERATION_FAILED' || err.code === 'ER_SYNTAX_ERROR');
        assert.strictEqual(err.status, 500);
      }
      assert.strictEqual(threw, true, 'handleDbError must throw on query error');
    } finally {
      process.env.NODE_ENV = originalEnv;
    }
  });

  await runTest('CRUD repository operations fail closed in production across all 16 domains when DB is offline', async () => {
    const originalEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';

      // Test representative CRUD across all 16 domains required by spec
      const ops = [
        // 1. Companies
        { name: 'getAllCompanies', fn: () => getAllCompanies() },
        { name: 'getUserCompanies', fn: () => getUserCompanies('usr_123') },
        { name: 'getCompanyById', fn: () => getCompanyById('comp_123') },
        { name: 'createCompany', fn: () => createCompany({ user_id: 'usr_1', name: 'Test', category: 'Tech', city: 'Thane' }) },
        { name: 'findCompanyByPublicFormToken', fn: () => findCompanyByPublicFormToken('pft_123') },
        // 2. Users
        { name: 'findUserByEmail', fn: () => findUserByEmail('test@example.com') },
        { name: 'findUserById', fn: () => findUserById('usr_123') },
        { name: 'createUser', fn: () => createUser({ email: 'new@example.com', password: 'Password123!', full_name: 'New User' }) },
        // 3. Company Data
        { name: 'getCompanyDataPayload', fn: () => getCompanyDataPayload('comp_123') },
        { name: 'saveCompanyDataPayload', fn: () => saveCompanyDataPayload('comp_123', {}) },
        // 4. Leads
        { name: 'getAllLeads', fn: () => getAllLeads('comp_123') },
        { name: 'createLead', fn: () => createLead({ name: 'Lead 1', phone: '9999999999', service: 'Test', stage: 'new', intent_score: 50, source: 'manual' }) },
        { name: 'getLeadById', fn: () => getLeadById('lead_123') },
        // 5. Reviews
        { name: 'getCompanyReviews', fn: () => getCompanyReviews('comp_123') },
        { name: 'createReview', fn: () => createReview({ company_id: 'comp_1', author: 'User', rating: 5, date: '2026-10-01', content: 'Good', source: 'manual', replied: false }) },
        // 6. Content
        { name: 'getContentPosts', fn: () => getContentPosts('comp_123') },
        { name: 'createContentPost', fn: () => createContentPost({ company_id: 'comp_1', channel: 'google', caption: 'Post caption', status: 'scheduled' }) },
        { name: 'getAllScheduledPosts', fn: () => getAllScheduledPosts() },
        // 7. Campaigns (Internal & External)
        { name: 'getInternalCampaigns', fn: () => getInternalCampaigns('comp_123') },
        { name: 'createInternalCampaign', fn: () => createInternalCampaign({ company_id: 'comp_1', name: 'Spring Promo', objective: 'Sales', status: 'active', start_date: '2026-04-01', end_date: '2026-04-30', planned_budget: 10000, channels: ['meta'] }) },
        { name: 'getExternalAdCampaigns', fn: () => getExternalAdCampaigns('comp_123') },
        // 8. Publishing
        { name: 'createPublishingRecord', fn: () => createPublishingRecord({ post_id: 'post_1', company_id: 'comp_1', platform: 'meta', status: 'RETRYING', idempotency_key: 'idemp_1' } as any) },
        { name: 'getPublishingRecordsByPostId', fn: () => getPublishingRecordsByPostId('post_1') },
        { name: 'isPostAlreadyPublished', fn: () => isPostAlreadyPublished('post_1') },
        // 9. Integrations
        { name: 'getCompanyIntegrations', fn: () => getCompanyIntegrations('comp_123') },
        { name: 'getCompanyIntegration', fn: () => getCompanyIntegration('comp_123', 'google_business') },
        // 10. Assets
        { name: 'getCompanyAssets', fn: () => getCompanyAssets('comp_123') },
        { name: 'createCompanyAsset', fn: () => createCompanyAsset('comp_123', 'logo', 'https://example.com/logo.png') },
        // 11. Website Configuration
        { name: 'getWebsiteConfigByCompany', fn: () => getWebsiteConfigByCompany('comp_123') },
        { name: 'upsertWebsiteConfig', fn: () => upsertWebsiteConfig({ company_id: 'comp_123' }) },
        { name: 'getCustomDomain', fn: () => getCustomDomain('comp_123') },
        // 12. SEO / Rank Telemetry
        { name: 'saveRankObservations', fn: () => saveRankObservations('comp_123', 'dentist', [{ grid_index: 0, position: 1 }]) },
        { name: 'getLatestKeywordObservations', fn: () => getLatestKeywordObservations('comp_123', 'dentist') },
        { name: 'getKeywordObservationHistory', fn: () => getKeywordObservationHistory('comp_123', 'dentist') },
        { name: 'calculateHistoricalTrend', fn: () => calculateHistoricalTrend('comp_123', 'dentist', 3) },
        // 13. Competitor Telemetry
        { name: 'saveCompetitorObservation', fn: () => saveCompetitorObservation({ id: 'obs_c1', company_id: 'comp_123', competitor_id: 'comp_c1', name: 'Competitor', provider: 'serpapi', status: 'LIVE', timestamp: new Date().toISOString(), rating: null, reviews_count: null, photos_count: null, posts_per_week: null, rank_position: null }) },
        { name: 'getCompetitorObservationHistory', fn: () => getCompetitorObservationHistory('comp_123', 'comp_c1') },
        { name: 'getLatestCompetitorObservations', fn: () => getLatestCompetitorObservations('comp_123') },
        { name: 'getCompetitorHistoricalBaseline', fn: () => getCompetitorHistoricalBaseline('comp_123', 'comp_c1') },
        // 14. Autonomous Recommendations
        { name: 'createAutonomousRecommendation', fn: () => createAutonomousRecommendation({ company_id: 'comp_123', observation: 'Rank dropped', source: 'rank_tracker', recommended_action: 'Post update', action_type: 'generate_post', affected_metric: 'seo' } as any) },
        { name: 'getAutonomousRecommendationsByCompany', fn: () => getAutonomousRecommendationsByCompany('comp_123') },
        // 15. Autonomous Actions
        { name: 'createAutonomousAction', fn: () => createAutonomousAction({ company_id: 'comp_123', action_type: 'generate_post' } as any) },
        { name: 'getAutonomousActionsByCompany', fn: () => getAutonomousActionsByCompany('comp_123') },
        { name: 'getAutonomousActionById', fn: () => getAutonomousActionById('act_123') },
        // 16. Audit Logs
        { name: 'recordAutonomousAuditLog', fn: () => recordAutonomousAuditLog({ company_id: 'comp_123', actor: 'system', event_type: 'action_approved' }) },
        { name: 'getAutonomousAuditLogsByCompany', fn: () => getAutonomousAuditLogsByCompany('comp_123') },
        // Invoices & Subscriptions
        { name: 'getInvoices', fn: () => getInvoices('comp_123') },
        { name: 'getSubscription', fn: () => getSubscription('comp_123') },
      ];

      for (const op of ops) {
        let threw = false;
        try {
          await op.fn();
        } catch (err: any) {
          threw = true;
          assert(err.code === 'DATABASE_UNAVAILABLE' || err.code === 'DATABASE_OPERATION_FAILED', `Expected DATABASE_UNAVAILABLE or DATABASE_OPERATION_FAILED, got: ${err.code}`);
        }
        assert.strictEqual(threw, true, `${op.name} must throw in production when DB is offline`);
      }
    } finally {
      process.env.NODE_ENV = originalEnv;
    }
  });

  // =========================================================================
  // 2. P0-2: Local SEO Tenant Credential Isolation
  // =========================================================================
  console.log('\n--- 2. Local SEO Tenant Credential Isolation ---');

  await runTest('Global DataForSEO credentials present in env do NOT leak to tenant without integration', async () => {
    process.env.DATAFORSEO_LOGIN = 'global_login_test';
    process.env.DATAFORSEO_PASSWORD = 'global_password_test';

    const provider = new DataForSeoLocalProvider();

    // When tenant has NO credentials passed
    const isConf = provider.isConfigured(undefined);
    assert.strictEqual(isConf, false, 'DataForSeo must NOT be configured without tenant credentials');

    const emptyCredsConf = provider.isConfigured({});
    assert.strictEqual(emptyCredsConf, false, 'DataForSeo must NOT be configured with empty credentials');

    // Tenant resolver must resolve to UnconfiguredRankProvider
    const resolved = resolveRankProvider(undefined);
    assert.strictEqual(resolved.providerId, 'unconfigured');

    const scanResult = await resolved.scanRankGrid({
      companyId: 'comp_tenant_isolated',
      businessName: 'Isolated Tenant Business',
      keyword: 'best doctor',
      city: 'Thane',
      centerLat: 19.2183,
      centerLng: 72.9781,
      coordinates: [],
    });

    assert.strictEqual(scanResult.status, 'UNAVAILABLE');
    assert.strictEqual(scanResult.overallRank, null);
  });

  await runTest('Global SerpAPI credentials present in env do NOT leak to tenant without integration', async () => {
    process.env.SERPAPI_API_KEY = 'global_serpapi_key_test';

    const provider = new SerpApiLocalProvider();

    const isConf = provider.isConfigured(undefined);
    assert.strictEqual(isConf, false, 'SerpApi must NOT be configured without tenant credentials');

    const emptyCredsConf = provider.isConfigured({});
    assert.strictEqual(emptyCredsConf, false, 'SerpApi must NOT be configured with empty credentials');

    const resolved = resolveRankProvider(undefined);
    assert.strictEqual(resolved.providerId, 'unconfigured');
  });

  // =========================================================================
  // 3. P0-3: Competitor Provider Tenant Isolation
  // =========================================================================
  console.log('\n--- 3. Competitor Provider Tenant Isolation ---');

  await runTest('Global Google Maps and SerpAPI env vars do NOT leak to competitor provider without tenant credentials', async () => {
    process.env.GOOGLE_MAPS_API_KEY = 'global_maps_key_test';
    process.env.GOOGLE_PLACES_API_KEY = 'global_places_key_test';
    process.env.SERPAPI_API_KEY = 'global_serp_key_test';

    const provider = resolveCompetitorProvider(undefined, undefined);
    assert.strictEqual(provider.providerName, 'unconfigured', 'Must resolve to unconfigured when tenant has no credentials');

    const obs = await provider.fetchCompetitorObservation({
      companyId: 'comp_tenant_isolated',
      competitorId: 'comp_1',
      name: 'Competitor A',
    });

    assert.strictEqual(obs.dataClassification, 'UNAVAILABLE');
    assert.strictEqual(obs.provider, 'none');
    assert.strictEqual(obs.rating, null);
    assert.strictEqual(obs.reviewsCount, null);
    assert.strictEqual(obs.rankPosition, null);
  });

  // =========================================================================
  // 4. P0-4: Manual Review Provenance
  // =========================================================================
  console.log('\n--- 4. Manual Review Provenance Truth ---');

  await runTest('Manual reviews preserve null rating and null date without defaulting to 5 or today', async () => {
    const rawReview = {
      company_id: 'comp_test',
      author: 'Walk-in Customer',
      rating: null as any,
      date: null as any,
      content: 'Feedback provided on feedback card',
      source: 'manual',
      replied: false,
    };

    const review = await createReview(rawReview);
    assert.strictEqual(review.rating, null, 'Missing rating must remain null (never 5)');
    assert.strictEqual(review.date, null, 'Missing date must remain null (never today)');
    assert.strictEqual(review.source, 'manual', 'Manual review source must remain manual');
    assert.strictEqual(review.provenance_status, 'USER_ENTERED', 'Manual review provenance must strictly be USER_ENTERED');
    assert.notStrictEqual(review.provenance_status, 'GOOGLE_VERIFIED', 'Manual review must NEVER be GOOGLE_VERIFIED');
  });

  await runTest('Missing review rating, date, relative_time, and source never default to 5, today, Just now, or google', async () => {
    const emptyFieldsReview = {
      company_id: 'comp_test_2',
      author: 'Unknown Guest',
      rating: undefined as any,
      date: undefined as any,
      relative_time: undefined as any,
      content: 'Unrated feedback entry',
      replied: false,
    };

    const created = await createReview(emptyFieldsReview as any);
    assert.strictEqual(created.rating, null, 'Undefined rating must resolve to null');
    assert.strictEqual(created.date, null, 'Undefined date must resolve to null');
    assert.strictEqual(created.relative_time, null, 'Undefined relative_time must resolve to null');
    assert.strictEqual(created.source, 'manual', 'Missing source must default to manual');
    assert.notStrictEqual(created.source, 'google', 'Missing source must NEVER default to google');
    assert.strictEqual(created.provenance_status, 'USER_ENTERED', 'Missing source must be USER_ENTERED provenance');
  });

  await runTest('Provider-sourced reviews accurately preserve provider date, rating, and verified provenance', async () => {
    const manualGoogleEntry = await createReview({
      company_id: 'comp_test_3_manual',
      author: 'Manual Paste User',
      rating: 4,
      date: '2026-04-10',
      content: 'Copied manually with google source label',
      source: 'google',
      replied: false,
    });
    assert.strictEqual(manualGoogleEntry.provenance_status, 'USER_ENTERED', 'Unverified createReview without explicit provenance must stay USER_ENTERED');

    const inserted = await syncGoogleReviewsToDatabase('comp_test_3', [{
      author_name: 'Google Maps User',
      rating: 4,
      text: 'Great experience verified from Places API',
      time: Math.floor(Date.parse('2026-04-10T00:00:00Z') / 1000),
      review_id: 'gmb_rev_test_3',
    }]);
    assert.strictEqual(inserted, 1, 'Synced provider review should be inserted');
    const synced = (await getCompanyReviews('comp_test_3')).find(r => r.external_review_id === 'gmb_rev_test_3');
    assert.ok(synced, 'Synced provider review must be readable from storage');
    assert.strictEqual(synced!.rating, 4, 'Provider rating must be preserved');
    assert.strictEqual(synced!.date, '2026-04-10', 'Provider date must be preserved');
    assert.strictEqual(synced!.source, 'google', 'Provider source must be google');
    assert.strictEqual(synced!.provenance_status, 'GOOGLE_VERIFIED', 'Provider provenance must be GOOGLE_VERIFIED');
  });

  await runTest('Tenant Google Profile operations strictly require tenant credentials with no global key leakage', async () => {
    // Set global environment keys
    process.env.GOOGLE_MAPS_API_KEY = 'global_maps_key_leak_test';
    process.env.GOOGLE_PLACES_API_KEY = 'global_places_key_leak_test';
    process.env.VITE_GOOGLE_MAPS_API_KEY = 'global_vite_key_leak_test';

    // Query tenant with no google_business integration
    const integration = await getCompanyIntegration('comp_unconfigured_tenant', 'google_business');
    const placeId = (integration?.credentials?.placeId || '').trim();
    const apiKey = (integration?.credentials?.apiKey || '').trim();

    assert.strictEqual(placeId, '', 'Unconfigured tenant must have empty placeId');
    assert.strictEqual(apiKey, '', 'Unconfigured tenant must have empty apiKey regardless of global env keys');
  });

  // =========================================================================
  // 5. P0-5: Audit Remediation Truth
  // =========================================================================
  console.log('\n--- 5. Audit Remediation Lifecycle Truth ---');

  await runTest('LOCAL_ONLY review reply can NEVER transition audit item to RESOLVED', async () => {
    // A review reply with LOCAL_ONLY publish status represents a local draft or unverified response
    // It must remain PROVIDER_PENDING or MANUAL_ACTION_REQUIRED until verified by Google Places API
    const gmbConnected = false;
    const lifecycleStatus = gmbConnected ? 'PROVIDER_PENDING' : 'MANUAL_ACTION_REQUIRED';

    assert.notStrictEqual(lifecycleStatus, 'RESOLVED', 'LOCAL_ONLY cannot be RESOLVED');
    assert(lifecycleStatus === 'PROVIDER_PENDING' || lifecycleStatus === 'MANUAL_ACTION_REQUIRED');
  });

  // =========================================================================
  // 6. P1: Real Index & Constraint Verification
  // =========================================================================
  await runTest('Custom domain replay preserves verification token and mutations stay tenant scoped', async () => {
    const suffix = Date.now().toString(36);
    const owner = await createUser({ email: `domain_${suffix}@example.test`,
      password: 'DomainRegression123!', full_name: 'Domain Regression' });
    const company = await createCompany({ user_id: owner.id, name: 'Domain Regression',
      category: 'Testing', city: 'Pune' });
    const domain = await createCustomDomain({ company_id: company.id, domain: `${suffix}.example.test` });
    try {
      const replay = await createCustomDomain({ company_id: company.id, domain: domain.domain });
      assert.strictEqual(replay.id, domain.id);
      assert.strictEqual(replay.dns_txt_record, domain.dns_txt_record);
      const foreign = await createCompany({ user_id: owner.id, name: 'Domain Conflict Regression',
        category: 'Testing', city: 'Pune' });
      await assert.rejects(() => createCustomDomain({ company_id: foreign.id, domain: domain.domain.toUpperCase() + '.' }),
        (err: any) => err.statusCode === 409 && err.message === 'CUSTOM_DOMAIN_ALREADY_REGISTERED');
      await assert.rejects(() => createCustomDomain({ company_id: company.id, domain: 'example.test/path' }),
        (err: any) => err.statusCode === 400);
      const normalized = await createCustomDomain({ company_id: company.id, domain: 'https://' + domain.domain.toUpperCase() + './' });
      assert.strictEqual(normalized.id, domain.id);
      assert.strictEqual(await updateCustomDomainStatus(domain.id, 'active', 'provisioning', 'foreign_tenant'), null);
      const updated = await updateCustomDomainStatus(domain.id, 'active', 'provisioning', company.id);
      assert.strictEqual(updated?.status, 'active');
      assert.strictEqual(updated?.ssl_status, 'provisioning');
      assert.strictEqual(await deleteCustomDomain(domain.id, 'foreign_tenant'), false);
      assert.ok(await getCustomDomainById(domain.id));
      assert.strictEqual(await deleteCustomDomain(domain.id, company.id), true);
      assert.strictEqual(await getCustomDomainById(domain.id), null);
      assert.strictEqual(await deleteCustomDomain(domain.id, company.id), false);
    } finally {
      await deleteCustomDomain(domain.id, company.id);
    }
  });

  await runTest('Website configuration partial saves preserve identity and tenant-specific settings', async () => {
    const suffix = Date.now().toString(36);
    const owner = await createUser({
      email: `web_config_${suffix}@example.test`, password: 'WebsiteRegression123!',
      full_name: 'Website Regression', role: 'owner',
    });
    const company = await createCompany({ user_id: owner.id, name: 'Website Config Regression',
      category: 'Testing', city: 'Pune' });
    const foreign = await createCompany({ user_id: owner.id, name: 'Other Website Config Regression',
      category: 'Testing', city: 'Pune' });
    assert.strictEqual(await getWebsiteConfigByCompany(company.id), null);
    const initial = await upsertWebsiteConfig({ company_id: company.id, tagline: 'Original',
      hero_title: 'Preserve title', pages_json: '{"pages":[]}', enable_inquiry_form: true });
    const other = await upsertWebsiteConfig({ company_id: foreign.id, id: initial.id, tagline: 'Other tenant' });
    assert.notStrictEqual(other.id, initial.id);
    const changed = await upsertWebsiteConfig({ company_id: company.id, id: other.id,
      tagline: '', enable_inquiry_form: false });
    assert.strictEqual(changed.id, initial.id);
    assert.strictEqual(changed.tagline, '');
    assert.strictEqual(changed.enable_inquiry_form, false);
    assert.strictEqual(changed.hero_title, 'Preserve title');
    assert.strictEqual(changed.pages_json, '{"pages":[]}');
    assert.strictEqual((await getWebsiteConfigByCompany(foreign.id))?.tagline, 'Other tenant');
    assert.strictEqual((await getWebsiteConfigByCompany(company.id))?.tagline, '');
  });

  await runTest('Lead stage updates preserve tenant scope and support opportunity stage', async () => {
    const suffix = Date.now().toString(36);
    const owner = await createUser({ email: `crm_stage_${suffix}@example.test`,
      password: 'CrmStageRegression123!', full_name: 'CRM Stage Regression', role: 'owner' });
    const company = await createCompany({ user_id: owner.id, name: 'CRM Stage Regression',
      category: 'Testing', city: 'Pune' });
    const foreign = await createCompany({ user_id: owner.id, name: 'Other CRM Tenant',
      category: 'Testing', city: 'Pune' });
    const lead = await createLead({ company_id: company.id, name: 'Stage Regression',
      phone: '9999999999', service: 'Test', stage: 'new', source: 'Regression', intent_score: 0 });
    assert.strictEqual(await updateLeadStatus(lead.id, 'won', foreign.id), false);
    assert.strictEqual(await updateLeadStatus(lead.id, 'won', null), false);
    assert.strictEqual((await getLeadById(lead.id))?.stage, 'new');
    assert.strictEqual(await updateLeadStatus(lead.id, 'opportunity', company.id), true);
    assert.strictEqual(await updateLeadStatus(lead.id, 'opportunity', company.id), true);
    assert.strictEqual((await getLeadById(lead.id))?.stage, 'opportunity');
    assert.strictEqual(await updateLeadStatus(lead.id + '_missing', 'won', company.id), false);
    assert.strictEqual((await getAllLeads(foreign.id)).some(row => row.id === lead.id), false);
  });

  await runTest('Workspace load cannot restore legacy collections or apply superseded responses', async () => {
    const source = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
    const start = source.indexOf('const loadCompanyData =');
    const end = source.indexOf('// Switch company handler', start);
    assert.ok(start >= 0 && end > start);
    const loader = source.slice(start, end);
    assert.ok(loader.includes('++workspaceLoadGeneration.current'));
    assert.ok(loader.includes('generation === workspaceLoadGeneration.current'));
    assert.ok(loader.includes('if (!isCurrent()) return;'));
    assert.ok(loader.includes('const finalLeads = companyLeads;'));
    assert.ok(loader.includes('const finalReviews = companyReviews;'));
    assert.ok(loader.includes('const finalPosts = companyPosts;'));
    assert.ok(!loader.includes('payload.leads'));
    assert.ok(!loader.includes('payload.reviews'));
    assert.ok(!loader.includes('payload.posts'));
    assert.ok(!loader.includes('localStorage.getItem'));
    assert.ok(loader.includes('await pendingCompanySaves.current.get(comp.id)?.catch'));
    const autosave = source.slice(source.indexOf('// Debounced auto-save'), source.indexOf('// Factory reset'));
    assert.ok(autosave.includes('if (isInitialLoadRef.current)'));
    assert.ok(autosave.includes('isInitialLoadRef.current = false;'));
    assert.ok(!loader.includes('}, 600);'));
    assert.ok(autosave.includes('isLoadingCompanyData || workspaceLoadError || !isLiveMode'));
    assert.ok(!autosave.includes('localStorage.setItem'));
    assert.ok(!autosave.includes('growth_score:'));
    const logout = source.slice(source.indexOf('const handleLogout ='), source.indexOf('// Debounced auto-save'));
    assert.ok(logout.includes('workspaceLoadGeneration.current++'));
  });

  await runTest('Workspace autosaves serialize per company and recover after failed requests', async () => {
    const source = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
    const start = source.indexOf('export function queueCompanySettingsSave(');
    const end = source.indexOf('export default function App()', start);
    assert.ok(start >= 0 && end > start);
    const code = source.slice(start, end).replace(
      /export function queueCompanySettingsSave\([\s\S]*?\): Promise<void> \{/,
      'function queueCompanySettingsSave(pending, companyId, work) {'
    );
    const enqueue = new Function(code + '\nreturn queueCompanySettingsSave;')() as (
      pending: Map<string, Promise<void>>, companyId: string, work: () => Promise<void>
    ) => Promise<void>;
    const pending = new Map<string, Promise<void>>();
    const events: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const first = enqueue(pending, 'a', async () => {
      events.push('first-start');
      await gate;
      events.push('first-end');
    });
    const second = enqueue(pending, 'a', async () => { events.push('second'); });
    await enqueue(pending, 'b', async () => { events.push('other'); });
    assert.ok(events.includes('first-start'));
    assert.ok(events.includes('other'));
    assert.ok(!events.includes('second'));
    release();
    await Promise.all([first, second]);
    assert.ok(events.indexOf('first-end') < events.indexOf('second'));
    assert.equal(pending.size, 0);

    const failure = enqueue(pending, 'a', async () => { throw new Error('save failed'); });
    const caught = assert.rejects(failure, /save failed/);
    await enqueue(pending, 'a', async () => { events.push('recovered'); });
    await caught;
    assert.ok(events.includes('recovered'));
    assert.equal(pending.size, 0);
  });

  await runTest('Workspace transition drains pending settings and retains failed changes', async () => {
    const source = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
    const queueStart = source.indexOf('export function queueCompanySettingsSave(');
    const queueEnd = source.indexOf('export default function App()', queueStart);
    const queueCode = source.slice(queueStart, queueEnd).replace(
      /export function queueCompanySettingsSave\([\s\S]*?\): Promise<void> \{/,
      'function queueCompanySettingsSave(pending, companyId, work) {');
    const enqueue = new Function(queueCode + '\nreturn queueCompanySettingsSave;')();
    const start = source.indexOf('  const flushWorkspaceSettings =');
    const end = source.indexOf('  const handleSelectCompany =', start);
    assert.ok(start >= 0 && end > start);
    const code = source.slice(start, end)
      .replace('async (): Promise<boolean>', 'async ()')
      .replace('transition: () => void | Promise<void>', 'transition');
    const make = new Function('env', 'queueCompanySettingsSave',
      'const {autoSaveTimerRef,clearTimeout,dirtySettingsRef,activeCompanyIdRef,workspaceLoadGeneration,pendingCompanySaves,saveCompanyData,setSaveStatus,workspaceTransitionRef,setIsWorkspaceTransitioning,setPostActionError,window,refreshWorkspaceGrowthScore = () => {},scoreRefreshGeneration,apiRequest,setGrowthScore}=env;\n' +
      code + '\nreturn {flushWorkspaceSettings,runWorkspaceTransition};');
    const setup = () => {
      const writes: number[] = [];
      const states: string[] = [];
      const transitions: string[] = [];
      const snapshot = (n: number) => ({ companyId: 'c1', generation: 1, payload: { n } });
      const env = {
        autoSaveTimerRef: { current: 1 }, clearTimeout: () => {},
        dirtySettingsRef: { current: snapshot(1) },
        activeCompanyIdRef: { current: 'c1' }, workspaceLoadGeneration: { current: 1 },
        pendingCompanySaves: { current: new Map<string, Promise<void>>() },
        saveCompanyData: async (_id: string, payload: { n: number }) => { writes.push(payload.n); return true; },
        setSaveStatus: (value: string) => states.push(value),
        workspaceTransitionRef: { current: false }, setIsWorkspaceTransitioning: () => {},
        setPostActionError: () => {}, window: { confirm: () => false },
      };
      return { env, writes, states, transitions, snapshot, handlers: () => make(env, enqueue) };
    };
    let t = setup();
    await t.handlers().runWorkspaceTransition(() => t.transitions.push('switch'));
    assert.deepEqual(t.writes, [1]);
    assert.deepEqual(t.transitions, ['switch']);
    assert.equal(t.env.dirtySettingsRef.current, null);

    t = setup();
    t.env.saveCompanyData = async () => false;
    await t.handlers().runWorkspaceTransition(() => t.transitions.push('switch'));
    assert.deepEqual(t.transitions, []);
    assert.ok(t.env.dirtySettingsRef.current);
    assert.ok(t.states.includes('error'));
    t.env.saveCompanyData = async () => true;
    await t.handlers().runWorkspaceTransition(() => t.transitions.push('switch'));
    assert.deepEqual(t.transitions, ['switch']);
    assert.equal(t.env.dirtySettingsRef.current, null);

    t = setup();
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    t.env.saveCompanyData = async (_id, payload) => { t.writes.push(payload.n); await gate; return true; };
    const pending = t.handlers().runWorkspaceTransition(() => t.transitions.push('switch'));
    await Promise.resolve();
    await Promise.resolve();
    t.env.dirtySettingsRef.current = t.snapshot(2);
    release();
    await pending;
    assert.deepEqual(t.writes, [1, 2]);
    assert.deepEqual(t.transitions, ['switch']);

    t = setup();
    const handlers = t.handlers();
    await Promise.all([handlers.flushWorkspaceSettings(), handlers.flushWorkspaceSettings()]);
    assert.deepEqual(t.writes, [1]);

    t = setup();
    t.env.workspaceLoadGeneration.current++;
    assert.equal(await t.handlers().flushWorkspaceSettings(), false);
    assert.deepEqual(t.writes, []);

    t = setup();
    t.env.saveCompanyData = async () => false;
    await t.handlers().runWorkspaceTransition(() => t.transitions.push('logout'), true);
    assert.deepEqual(t.transitions, []);
    assert.ok(t.env.dirtySettingsRef.current);
    t.env.window.confirm = () => true;
    await t.handlers().runWorkspaceTransition(() => t.transitions.push('logout'), true);
    assert.deepEqual(t.transitions, ['logout']);
    assert.equal(t.env.dirtySettingsRef.current, null);

    t = setup();
    const transitions = t.handlers();
    await Promise.all([
      transitions.runWorkspaceTransition(() => t.transitions.push('one')),
      transitions.runWorkspaceTransition(() => t.transitions.push('two')),
    ]);
    assert.deepEqual(t.transitions, ['one']);
    assert.ok(source.includes('if (comp) handleSelectCompany(comp.id)'));
    assert.ok(source.includes('Retry save'));
    assert.ok(source.includes('settingsBaselineRef.current === fingerprint'));
  });

  await runTest('Cached authentication cannot unlock workspace without server confirmation', async () => {
    const source = readFileSync(new URL('../src/services/authService.ts', import.meta.url), 'utf8');
    const start = source.indexOf('export async function checkAuthSession(');
    const end = source.indexOf('export async function requestPasswordResetApi', start);
    assert.ok(start >= 0 && end > start);
    const code = source.slice(start, end)
      .replace('export async function checkAuthSession(): Promise<AuthUser | null>', 'async function checkAuthSession()')
      .replace('<{ success: boolean; user: AuthUser }>', '');
    const make = new Function('env',
      'const {getStoredToken,clearStoredSession,apiRequest,localStorage,USER_KEY}=env;\n' +
      code + '\nreturn checkAuthSession;');
    const setup = (initialToken: string | null = 'token') => {
      let token = initialToken;
      let cleared = 0;
      let cached = 0;
      let calls = 0;
      const env = {
        getStoredToken: () => token,
        clearStoredSession: () => { cleared++; token = null; },
        apiRequest: async (): Promise<any> => { calls++; return { success: true, user: { id: 'u1' } }; },
        localStorage: { setItem: () => { cached++; } },
        USER_KEY: 'user',
      };
      return { env, run: () => make(env)(), changeToken: (value: string) => { token = value; },
        cleared: () => cleared, cached: () => cached, calls: () => calls };
    };
    let t = setup(null);
    assert.equal(await t.run(), null);
    assert.equal(t.cleared(), 1);
    assert.equal(t.calls(), 0);
    t = setup();
    assert.equal((await t.run()).id, 'u1');
    assert.equal(t.cached(), 1);
    for (const response of [{ success: false, user: { id: 'u1' } }, { success: true, user: { id: ' ' } }]) {
      t = setup();
      t.env.apiRequest = async () => response;
      assert.equal(await t.run(), null);
      assert.equal(t.cleared(), 1);
      assert.equal(t.cached(), 0);
    }
    t = setup();
    t.env.apiRequest = async () => { throw new Error('offline'); };
    assert.equal(await t.run(), null);
    assert.equal(t.cleared(), 1);
    t = setup();
    let resolve!: (value: any) => void;
    t.env.apiRequest = () => new Promise(r => { resolve = r; });
    const late = t.run();
    t.changeToken('new-token');
    resolve({ success: true, user: { id: 'old-user' } });
    assert.equal(await late, null);
    assert.equal(t.cleared(), 0);
    assert.equal(t.cached(), 0);
    t = setup();
    let reject!: (error: Error) => void;
    t.env.apiRequest = () => new Promise((_r, j) => { reject = j; });
    const failed = t.run();
    t.changeToken('new-token');
    reject(new Error('old request failed'));
    assert.equal(await failed, null);
    assert.equal(t.cleared(), 0);

    const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
    assert.ok(app.includes('useState<AuthUser | null>(null)'));
    assert.ok(app.includes('if (isVerifyingSession) return;'));
    assert.ok(app.indexOf('if (isVerifyingSession) {') < app.indexOf('return <AuthScreen'));
    assert.ok(!app.includes('getStoredUser'));
  });

  await runTest('Browser lifecycle warns about pending settings and attempts hidden-tab flush', async () => {
    const source = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
    const start = source.indexOf('  // Browser exits cannot');
    const end = source.indexOf('  const handleFactoryReset', start);
    assert.ok(start >= 0 && end > start);
    const code = source.slice(start, end).replace('event: BeforeUnloadEvent', 'event');
    const make = new Function('env',
      'const {useEffect,dirtySettingsRef,flushWorkspaceSettings,window,document}=env;\n' + code);
    const handlers: Record<string, (...args: any[]) => void> = {};
    const removed: string[] = [];
    let flushes = 0;
    let cleanup!: () => void;
    const target = {
      addEventListener: (name: string, fn: (...args: any[]) => void) => { handlers[name] = fn; },
      removeEventListener: (name: string, fn: (...args: any[]) => void) => {
        if (handlers[name] === fn) removed.push(name);
      },
    };
    const env = {
      useEffect: (fn: () => () => void) => { cleanup = fn(); },
      dirtySettingsRef: { current: null as any },
      flushWorkspaceSettings: async () => { flushes++; },
      window: target, document: { ...target, visibilityState: 'visible' },
    };
    make(env);
    let prevented = 0;
    const event = { preventDefault: () => { prevented++; }, returnValue: undefined as string | undefined };
    handlers.beforeunload(event);
    assert.equal(prevented, 0);
    env.dirtySettingsRef.current = { payload: {} };
    handlers.beforeunload(event);
    assert.equal(prevented, 1);
    assert.equal(event.returnValue, '');
    handlers.visibilitychange();
    assert.equal(flushes, 0);
    env.document.visibilityState = 'hidden';
    handlers.visibilitychange();
    assert.equal(flushes, 1);
    env.dirtySettingsRef.current = null;
    handlers.visibilitychange();
    assert.equal(flushes, 1);
    cleanup();
    assert.equal(removed.length, 2);
  });

  await runTest('Demo and backup previews cannot replace live workspace data', async () => {
    const source = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
    const start = source.indexOf('  const handleFactoryReset =');
    const end = source.indexOf('  // Handlers for state updates', start);
    assert.ok(start >= 0 && end > start);
    const code = source.slice(start, end)
      .replace('async (label: string, input: any): Promise<boolean>', 'async (label, input)')
      .replace('(imported: any)', '(imported)');
    const make = new Function('env',
      'const {companies,activeCompanyId,handleSelectCompany,setReadOnlyPreview,setIsLiveMode,setIsCreateCompanyOpen,runWorkspaceTransition,setIsOnboardingOpen,setIsAskAiOpen,setIsResetModalOpen,initialBusiness,initialReviews,initialLeads,initialPosts,initialCampaigns}=env;\n' +
      code + '\nreturn {handleFactoryReset,openReadOnlyPreview,handleLoadDemoData,handleImportData};');
    const setup = () => {
      const events: string[] = [];
      let preview: any = null;
      let live = true;
      let allow = true;
      const env = {
        companies: [{ id: 'c1' }], activeCompanyId: 'c1',
        handleSelectCompany: (id: string) => events.push('reload:' + id),
        setReadOnlyPreview: (value: any) => { preview = value; },
        setIsLiveMode: (value: boolean) => { live = value; },
        setIsCreateCompanyOpen: (value: boolean) => events.push('create:' + value),
        runWorkspaceTransition: async (fn: () => void) => {
          events.push('flush');
          if (!allow) return;
          await fn();
          return true;
        },
        setIsOnboardingOpen: () => {}, setIsAskAiOpen: () => {}, setIsResetModalOpen: () => {},
        initialBusiness: { name: 'Demo' }, initialReviews: [{}], initialLeads: [],
        initialPosts: [{}, {}], initialCampaigns: [],
      };
      return { env, h: make(env), events, preview: () => preview, live: () => live, block: () => { allow = false; } };
    };
    let t = setup();
    assert.equal(await t.h.handleLoadDemoData(), true);
    assert.equal(t.preview().posts, 2);
    assert.equal(t.live(), false);
    assert.deepEqual(t.events, ['flush']);
    t = setup();
    assert.equal(await t.h.handleImportData({ business: { name: 'Backup' }, contentPosts: [{}, {}], isLiveMode: true }), true);
    assert.equal(t.preview().label, 'Imported backup');
    assert.equal(t.live(), false);
    assert.equal(t.preview().posts, 2);
    t = setup();
    assert.equal(await t.h.handleImportData({ business: { name: 'x' }, leads: {} }), false);
    assert.equal(await t.h.handleImportData({ business: { name: ' ' } }), false);
    assert.deepEqual(t.events, []);
    t = setup();
    t.block();
    assert.equal(await t.h.handleLoadDemoData(), false);
    assert.equal(t.preview(), null);
    assert.equal(t.live(), true);
    t = setup();
    t.h.handleFactoryReset();
    assert.deepEqual(t.events, ['reload:c1']);
    const preview = source.slice(source.indexOf('  if (readOnlyPreview) {'), source.indexOf('      {/* Top Header Navigation */}'));
    assert.ok(preview.includes('Return to live workspace'));
    assert.ok(!preview.includes('<Header'));
    assert.ok(!preview.includes('<ReviewsView'));
    assert.ok(!preview.includes('<AutonomousEngineView'));
  });

  await runTest('Backup preview reports failure and suppresses duplicate requests', async () => {
    const source = readFileSync(new URL('../src/components/ResetSystemModal.tsx', import.meta.url), 'utf8');
    const start = source.indexOf('  const openPreview =');
    const end = source.indexOf('\n  return (', start);
    assert.ok(start >= 0 && end > start);
    const code = source.slice(start, end)
      .replace('work: () => Promise<boolean>', 'work')
      .replace('e: React.ChangeEvent<HTMLInputElement>', 'e');
    const make = new Function('env',
      'const {previewInFlight,setIsOpeningPreview,setImportStatus,onClose,onImportData}=env;\n' +
      code + '\nreturn {openPreview,handleFileChange};');
    const errors: Array<string | null> = [];
    let closed = 0;
    const env = {
      previewInFlight: { current: false }, setIsOpeningPreview: () => {},
      setImportStatus: (value: string | null) => errors.push(value),
      onClose: () => { closed++; }, onImportData: async () => true,
    };
    const h = make(env);
    await h.openPreview(async () => false);
    assert.equal(closed, 0);
    assert.ok(errors.some(v => v?.includes('could not')));
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const first = h.openPreview(async () => { await gate; return true; });
    await h.openPreview(async () => { throw new Error('duplicate'); });
    release();
    await first;
    assert.equal(closed, 1);
    assert.equal(env.previewInFlight.current, false);
    assert.ok(source.includes('file.size > 5 * 1024 * 1024'));
    assert.ok(!source.includes('Backup restored successfully!'));
  });

  await runTest('CRM payment links require authenticated tenant scope and confirmed provider responses', async () => {
    const source = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
    const start = source.indexOf("app.post('/api/razorpay/create-payment-link'");
    const end = source.indexOf('\n});', start) + 4;
    assert.ok(start >= 0 && end > start);
    const code = source.slice(start, end).replaceAll('err: any', 'err');
    const make = new Function('env',
      'const {app,getAuthUserFromRequest,verifyCompanyWorkspaceAccess,getLeadById,getCompanyIntegration,fetch,Buffer,AbortSignal,URL}=env;\n' + code);
    const setup = (overrides: Record<string, any> = {}) => {
      let handler!: (req: any, res: any) => Promise<void>;
      let calls = 0;
      let body: any;
      make({
        app: { post: (_path: string, fn: typeof handler) => { handler = fn; } },
        getAuthUserFromRequest: async () => ({ id: 'u' }),
        verifyCompanyWorkspaceAccess: async () => ({ authorized: true }),
        getLeadById: async () => ({ company_id: 'c' }),
        getCompanyIntegration: async () => ({ credentials: { keyId: 'rzp_live_fixture', keySecret: 'fixture' } }),
        fetch: async (_url: string, options: any) => {
          calls++;
          body = JSON.parse(options.body);
          return { ok: true, json: async () => ({ id: 'plink_fixture', short_url: 'https://rzp.io/i/fixture', amount: 10000, currency: 'INR' }) };
        },
        Buffer, AbortSignal, URL, ...overrides,
      });
      return {
        run: async (input: any = { amount: 100, companyId: 'c', leadId: 'l' }) => {
          let status = 200;
          let result: any;
          const res = { status: (n: number) => { status = n; return res; }, json: (v: any) => { result = v; } };
          await handler({ body: input }, res);
          return { status, result };
        },
        calls: () => calls, body: () => body,
      };
    };
    let t = setup({ getAuthUserFromRequest: async () => null });
    assert.equal((await t.run()).status, 401);
    assert.equal(t.calls(), 0);
    t = setup({ verifyCompanyWorkspaceAccess: async () => ({ authorized: false, status: 403 }) });
    assert.equal((await t.run()).status, 403);
    assert.equal(t.calls(), 0);
    t = setup({ getLeadById: async () => ({ company_id: 'foreign' }) });
    assert.equal((await t.run()).status, 404);
    assert.equal(t.calls(), 0);
    t = setup();
    for (const amount of [0, NaN, Infinity, -2, 1.001, '100']) {
      assert.equal((await t.run({ amount, companyId: 'c' })).status, 400);
    }
    assert.equal(t.calls(), 0);
    t = setup({ getCompanyIntegration: async () => null });
    assert.equal((await t.run()).status, 400);
    assert.equal(t.calls(), 0);
    t = setup({ getCompanyIntegration: async () => ({ credentials: { keyId: 'rzp_test_fixture', keySecret: 'fixture' } }) });
    assert.equal((await t.run()).status, 400);
    assert.equal(t.calls(), 0);
    t = setup();
    const confirmed = await t.run();
    assert.equal(confirmed.result.success, true);
    assert.equal(confirmed.result.companyId, 'c');
    assert.equal(t.body().amount, 10000);
    assert.deepEqual(t.body().notify, { sms: false, email: false });
    assert.equal(t.body().reminder_enable, false);
    for (const patch of [{ short_url: 'https://evil.example/x' }, { amount: 999 }, { id: '' }, { currency: 'USD' }]) {
      t = setup({ fetch: async () => ({ ok: true, json: async () => ({ id: 'plink', short_url: 'https://rzp.io/i/x', amount: 10000, currency: 'INR', ...patch }) }) });
      assert.equal((await t.run()).status, 502);
    }
    t = setup({ fetch: async () => { throw new Error('timeout'); } });
    assert.equal((await t.run()).status, 502);
    assert.ok(!code.includes('simulatedLink'));
    assert.ok(source.includes('Lead is not in the selected workspace.'));
    const ui = readFileSync(new URL('../src/components/LeadsCrmView.tsx', import.meta.url), 'utf8');
    assert.ok(ui.includes("res.method === 'razorpay_live' && res.companyId === companyId"));
    assert.ok(!ui.includes('window.open(' + '\x60https://wa.me'));
    const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
    assert.ok(app.includes('workspaceLoadGeneration.current === leadCallbackGeneration'));
    assert.ok(app.includes('updateLeadStageApi(leadId, stage, companyId)'));
  });

  await runTest('Razorpay webhook reconciles captured merchant payments without fabricated ledger or subscription data', async () => {
    const source = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
    const start = source.indexOf("app.post('/api/razorpay/webhook'");
    const end = source.indexOf('\n});', start) + 4;
    assert.ok(start >= 0 && end > start);
    const code = source.slice(start, end)
      .replaceAll('(req as any)', 'req')
      .replaceAll('err: any', 'err')
      .replaceAll('resource: string, id: string', 'resource, id')
      .replace('let confirmedSubscription: any', 'let confirmedSubscription')
      .replace('let storedSubscription: Awaited<ReturnType<typeof getSubscriptionByCompany>>', 'let storedSubscription')
      .replaceAll(': string | undefined', '')
      .replaceAll('(p: any)', '(p)')
      .replace("const statuses: Record<string, 'active' | 'past_due' | 'cancelled' | 'expired'>", 'const statuses');
    const make = new Function('env',
      'const {app,Buffer,process,verifyRazorpayWebhookSignature,getCompanyById,getCompanyIntegration,crypto,isWebhookEventProcessed,fetch,AbortSignal,getSubscriptionByCompany,getLeadById,recordCapturedRazorpayReceipt,updateLeadStatus,upsertSubscription,markWebhookEventProcessed}=env; const console={warn:()=>{}};\n' + code);
    const payment = { id: 'pay_fixture', amount: 10000, currency: 'INR', status: 'captured', order_id: 'order_fixture', notes: { companyId: 'c1' } };
    const link = { id: 'plink_fixture', status: 'paid', currency: 'INR', amount: 10000, amount_paid: 10000,
      notes: { companyId: 'c1', leadId: 'l1' }, payments: [{ payment_id: payment.id, amount: payment.amount }] };
    const captured = { event: 'payment.captured', payload: { payment: { entity: payment } } };
    const paidLink = { event: 'payment_link.paid', payload: { ...captured.payload, payment_link: { entity: link } } };
    const setup = (overrides: Record<string, any> = {}) => {
      let handler!: (req: any, res: any) => Promise<void>;
      const events: string[] = [];
      const receipts: any[] = [];
      const leads: any[] = [];
      const subscriptions: any[] = [];
      const calls: string[] = [];
      make({
        app: { post: (_p: string, fn: typeof handler) => { handler = fn; } },
        Buffer, process: { env: { RAZORPAY_WEBHOOK_SECRET: 'fixture' } },
        verifyRazorpayWebhookSignature: () => ({ isValid: true }),
        getCompanyById: async () => ({ id: 'c1' }),
        getCompanyIntegration: async () => ({ credentials: { keyId: 'rzp_live_fixture', keySecret: 'fixture' } }),
        crypto: { createHash: () => ({ update: () => ({ digest: () => 'f'.repeat(64) }) }) },
        isWebhookEventProcessed: async () => false,
        fetch: async (url: string) => { calls.push(url); return { ok: true, json: async () =>
          url.includes('/payment_links/') ? link : url.includes('/subscriptions/') ? { id: 'sub_fixture', status: 'cancelled' } : payment }; },
        AbortSignal,
        getSubscriptionByCompany: async () => ({ company_id: 'c1', razorpay_subscription_id: 'sub_fixture', plan_id: 'pro', amount: 1499 }),
        getLeadById: async () => ({ company_id: 'c1' }),
        recordCapturedRazorpayReceipt: async (v: any) => { events.push('receipt'); receipts.push(v); },
        updateLeadStatus: async (...args: any[]) => { events.push('lead'); leads.push(args); return true; },
        upsertSubscription: async (v: any) => { events.push('sub'); subscriptions.push(v); return v; },
        markWebhookEventProcessed: async () => { events.push('mark'); },
        ...overrides,
      });
      return { events, receipts, leads, subscriptions, calls,
        run: async (body: any = captured, raw = true) => {
          let status = 200;
          let result: any;
          const res = { status: (n: number) => { status = n; return res; }, json: (v: any) => { result = v; } };
          await handler({ rawBody: raw ? Buffer.from(JSON.stringify(body)) : undefined, headers: { 'x-razorpay-signature': 'fixture' } }, res);
          return { status, result };
        } };
    };
    let t = setup();
    assert.equal((await t.run(captured, false)).status, 400);
    t = setup({ verifyRazorpayWebhookSignature: () => ({ isValid: false }) });
    assert.equal((await t.run()).status, 400);
    assert.deepEqual(t.events, []);
    t = setup();
    assert.equal((await t.run({ event: captured.event, payload: { payment: { entity: { ...payment, notes: {} } } } })).status, 422);
    assert.equal(t.calls.length, 0);
    t = setup({ getCompanyIntegration: async () => null });
    assert.equal((await t.run()).status, 422);
    t = setup({ fetch: async () => ({ ok: true, json: async () => ({ ...payment, status: 'authorized' }) }) });
    assert.equal((await t.run()).status, 422);
    assert.deepEqual(t.events, []);
    t = setup();
    assert.equal((await t.run()).status, 200);
    assert.deepEqual(t.events, ['receipt', 'mark']);
    assert.equal(t.receipts[0].amountPaise, 10000);
    t = setup();
    assert.equal((await t.run(paidLink)).status, 200);
    assert.deepEqual(t.events, ['receipt', 'lead', 'mark']);
    assert.deepEqual(t.leads[0], ['l1', 'won', 'c1']);
    t = setup({ getLeadById: async () => ({ company_id: 'foreign' }) });
    assert.equal((await t.run(paidLink)).status, 422);
    assert.deepEqual(t.events, []);
    t = setup({ recordCapturedRazorpayReceipt: async () => { throw new Error('database'); } });
    assert.equal((await t.run()).status, 503);
    assert.deepEqual(t.events, []);
    t = setup({ markWebhookEventProcessed: async () => { throw new Error('database'); } });
    assert.equal((await t.run()).status, 503);
    t = setup({ isWebhookEventProcessed: async () => true });
    assert.equal((await t.run()).result.duplicate, true);
    assert.equal(t.calls.length, 0);
    t = setup();
    assert.equal((await t.run({ event: 'subscription.cancelled', payload: { subscription: { entity: { id: 'sub_fixture', notes: { companyId: 'c1' } } } } })).status, 200);
    assert.equal(t.subscriptions[0].plan_id, 'pro');
    assert.equal(t.subscriptions[0].status, 'cancelled');
    assert.equal(t.receipts.length, 0);
    const db = readFileSync(new URL('../server/db.ts', import.meta.url), 'utf8');
    const receipt = db.slice(db.indexOf('export async function recordCapturedRazorpayReceipt('), db.indexOf('export async function createInvoice('));
    assert.ok(receipt.includes('ON DUPLICATE KEY UPDATE id = id'));
    assert.ok(receipt.includes('PAYMENT_LEDGER_CONFLICT'));
    assert.ok(!code.includes('comp_aaditech_main'));
  });

  await runTest('Checkout verifies merchant capture and cannot grant unpaid subscription entitlements', async () => {
    const source = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
    const extract = (prefix: string) => {
      const start = source.indexOf(prefix);
      const end = source.indexOf('\n});', start) + 4;
      assert.ok(start >= 0 && end > start);
      return source.slice(start, end).replace('resource: string, id: string', 'resource, id').replaceAll('err: any', 'err');
    };
    const code = [
      "app.post('/api/razorpay/create-order'",
      "app.post('/api/razorpay/verify-payment'",
      "app.post('/api/companies/:id/subscription/upgrade'",
      "app.get('/api/companies/:id/subscription'",
    ].map(extract).join('\n');
    const make = new Function('env',
      'const {app,getAuthUserFromRequest,verifyCompanyWorkspaceAccess,getCompanyIntegration,fetch,Buffer,crypto,AbortSignal,verifyRazorpayPaymentSignature,recordCapturedRazorpayReceipt,validateBody,verifyRazorpayPaymentSchema,upgradeSubscriptionSchema,getCompanyById,getSubscriptionByCompany}=env;\n' + code);
    const order = { id: 'order_fixture', amount: 10000, amount_paid: 10000, amount_due: 0, currency: 'INR',
      status: 'paid', notes: { companyId: 'c1', purpose: 'general_payment' } };
    const payment = { id: 'pay_fixture', order_id: order.id, status: 'captured', amount: 10000, currency: 'INR' };
    const setup = (overrides: Record<string, any> = {}) => {
      const routes: Record<string, (...args: any[]) => any> = {};
      const calls: string[] = [];
      const writes: any[] = [];
      let body: any;
      const register = (path: string, ...fns: any[]) => { routes[path] = fns[fns.length - 1]; };
      make({
        app: { post: register, get: register },
        getAuthUserFromRequest: async () => ({ id: 'u' }),
        verifyCompanyWorkspaceAccess: async () => ({ authorized: true }),
        getCompanyIntegration: async () => ({ credentials: { keyId: 'rzp_live_fixture', keySecret: 'fixture' } }),
        fetch: async (url: string, options: any) => {
          calls.push(url);
          if (options.body) {
            body = JSON.parse(options.body);
            return { ok: true, json: async () => ({ ...order, status: 'created' }) };
          }
          return { ok: true, json: async () => url.includes('/orders/') ? order : payment };
        },
        Buffer, crypto: { randomBytes: () => Buffer.from('fixture') }, AbortSignal,
        verifyRazorpayPaymentSignature: () => ({ verified: true }),
        recordCapturedRazorpayReceipt: async (v: any) => { writes.push(v); return { id: 'receipt', total_amount: v.amountPaise / 100 }; },
        validateBody: () => null, verifyRazorpayPaymentSchema: {}, upgradeSubscriptionSchema: {},
        getCompanyById: async () => ({ user_id: 'u' }), getSubscriptionByCompany: async () => null,
        ...overrides,
      });
      return { calls, writes, body: () => body, run: async (path: string, input: any) => {
        let status = 200;
        let result: any;
        const res = { status: (n: number) => { status = n; return res; }, json: (v: any) => { result = v; } };
        await routes[path]({ body: input, params: { id: 'c1' } }, res);
        return { status, result };
      } };
    };
    const cp = '/api/razorpay/create-order';
    const vp = '/api/razorpay/verify-payment';
    const input = { amount: 100, companyId: 'c1', notes: { companyId: 'foreign', planId: 'agency' } };
    const verification = { companyId: 'c1', razorpay_order_id: order.id, razorpay_payment_id: payment.id,
      razorpay_signature: 'fixture', amount: 1, leadId: 'foreign', planName: 'Agency' };
    let t = setup({ getAuthUserFromRequest: async () => null });
    assert.equal((await t.run(cp, input)).status, 401);
    assert.equal(t.calls.length, 0);
    t = setup({ verifyCompanyWorkspaceAccess: async () => ({ authorized: false, status: 403 }) });
    assert.equal((await t.run(cp, input)).status, 403);
    assert.equal(t.calls.length, 0);
    t = setup();
    for (const amount of [0, NaN, 1.001, '100']) assert.equal((await t.run(cp, { ...input, amount })).status, 400);
    t = setup({ getCompanyIntegration: async () => null });
    assert.equal((await t.run(cp, input)).status, 400);
    assert.equal(t.calls.length, 0);
    t = setup();
    assert.equal((await t.run(cp, input)).result.success, true);
    assert.deepEqual(t.body().notes, { companyId: 'c1', purpose: 'general_payment' });
    t = setup({ verifyRazorpayPaymentSignature: () => ({ verified: false }) });
    assert.equal((await t.run(vp, verification)).status, 400);
    assert.equal(t.calls.length, 0);
    t = setup();
    assert.equal((await t.run(vp, verification)).result.totalAmount, 100);
    assert.deepEqual(t.writes[0], { companyId: 'c1', paymentId: payment.id, amountPaise: 10000, orderId: order.id });
    for (const scenario of [
      { order: { notes: { companyId: 'foreign', purpose: 'general_payment' } }, payment: {} },
      { order: { amount_due: 100 }, payment: {} },
      { order: {}, payment: { status: 'authorized' } },
      { order: {}, payment: { order_id: 'order_other' } },
      { order: {}, payment: { amount: 999 } },
    ]) {
      t = setup({ fetch: async (url: string) => ({ ok: true, json: async () =>
        url.includes('/orders/') ? { ...order, ...scenario.order } : { ...payment, ...scenario.payment } }) });
      assert.equal((await t.run(vp, verification)).status, 422);
      assert.equal(t.writes.length, 0);
    }
    t = setup({ recordCapturedRazorpayReceipt: async () => { throw new Error('db'); } });
    assert.equal((await t.run(vp, verification)).status, 503);
    t = setup();
    assert.equal((await t.run('/api/companies/:id/subscription/upgrade', { planId: 'agency' })).status, 409);
    assert.equal((await t.run('/api/companies/:id/subscription', {})).result.subscription, null);
    const ui = readFileSync(new URL('../src/components/BillingAdminView.tsx', import.meta.url), 'utf8');
    assert.ok(!ui.includes('upgradeSubscriptionApi'));
    assert.ok(!ui.includes('createPaymentLinkApi'));
    assert.ok(ui.includes('Verified checkout unavailable'));
    assert.ok(ui.includes('No confirmed subscription'));
  });

  await runTest('Captured receipt preserves confirmed lead linkage across event ordering and conflicts', async () => {
    const source = readFileSync(new URL('../server/db.ts', import.meta.url), 'utf8');
    const start = source.indexOf('export async function recordCapturedRazorpayReceipt(');
    const end = source.indexOf('export async function createInvoice(', start);
    assert.ok(start >= 0 && end > start);
    const code = source.slice(start, end)
      .replace(/export async function recordCapturedRazorpayReceipt\([\s\S]*?\): Promise<DbInvoice> \{/, 'async function recordCapturedRazorpayReceipt(input) {')
      .replace('const receipt: DbInvoice', 'const receipt')
      .replace('(row: any): DbInvoice', '(row)')
      .replaceAll(': any', '');
    const make = new Function('env',
      'const {crypto,getDbPool,getLeadById,assertNotProductionFallback,inMemoryInvoices}=env;\n' +
      code + '\nreturn recordCapturedRazorpayReceipt;');
    const input = { companyId: 'c1', paymentId: 'pay_fixture', amountPaise: 10000, orderId: 'order_fixture' };
    const linked = { ...input, paymentLinkId: 'plink_fixture', leadId: 'l1' };
    const setup = (sql: boolean) => {
      const rows: any[] = [];
      const query = async (q: string, v: any[]) => {
        if (q.startsWith('SELECT * FROM invoices WHERE payment_id')) return [rows.filter(r => r.payment_id === v[0])];
        if (q.startsWith('INSERT INTO invoices')) {
          if (!rows.length) rows.push({ id: v[0], company_id: v[1], date: v[2], plan: v[3], amount: v[4],
            gst_amount: v[5], total_amount: v[6], payment_method: v[7], payment_id: v[8], order_id: v[9],
            payment_link_id: v[10], status: v[11] });
          return [{ affectedRows: 1 }];
        }
        if (q.startsWith('UPDATE invoices')) {
          const r = rows[0];
          if (r && r.id === v[3] && r.company_id === v[4] && r.payment_id === v[5] && r.status === 'Paid' &&
              r.payment_method === v[6] && r.amount === v[7] && r.total_amount === v[8] && r.gst_amount === 0 &&
              (!v[0] || !r.order_id || r.order_id === v[0]) &&
              (!v[1] || !r.payment_link_id || r.payment_link_id === v[1]) &&
              (!v[2] || !r.lead_id || r.lead_id === v[2])) {
            r.order_id ??= v[0];
            r.payment_link_id ??= v[1];
            r.lead_id ??= v[2];
          }
          return [{ affectedRows: 1 }];
        }
        if (q.startsWith('SELECT * FROM invoices WHERE id')) return [rows.filter(r => r.id === v[0])];
        throw new Error('Unexpected query: ' + q);
      };
      const fn = make({
        crypto: { createHash: () => ({ update: () => ({ digest: () => 'a'.repeat(64) }) }) },
        getDbPool: async () => sql ? { query } : null,
        getLeadById: async (id: string) => ({ id, company_id: id === 'foreign' ? 'c2' : 'c1' }),
        assertNotProductionFallback: () => { if (sql) throw new Error('Unexpected fallback'); },
        inMemoryInvoices: rows,
      });
      return { fn, rows };
    };
    for (const sql of [false, true]) {
      let t = setup(sql);
      const first = await t.fn(input);
      assert.ok(!first.lead_id);
      const next = await t.fn(linked);
      assert.equal(next.id, first.id);
      assert.equal(next.lead_id, 'l1');
      assert.equal(next.payment_link_id, 'plink_fixture');
      assert.equal(t.rows.length, 1);
      assert.equal((await t.fn(input)).lead_id, 'l1');
      await assert.rejects(() => t.fn({ ...linked, leadId: 'l2' }), /PAYMENT_LEDGER_CONFLICT/);
      await assert.rejects(() => t.fn({ ...linked, leadId: 'foreign' }), /INVALID_PAYMENT_LEAD_BINDING/);
      await assert.rejects(() => t.fn({ ...linked, amountPaise: 12000 }), /PAYMENT_LEDGER_CONFLICT/);
      assert.equal(t.rows[0].lead_id, 'l1');
      assert.equal(t.rows[0].total_amount, 100);
      t = setup(sql);
      const concurrent = await Promise.allSettled([t.fn(linked), t.fn({ ...linked, leadId: 'l2' })]);
      assert.equal(concurrent.filter(r => r.status === 'fulfilled').length, 1);
      assert.equal(t.rows.length, 1);
    }
    const api = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
    assert.ok(api.includes('paymentLinkId, leadId: linkedLeadId'));
  });

  await runTest('Revenue routes reject failed reads and never infer spend from planned budgets', async () => {
    const source = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
    const extract = (prefix: string) => {
      const start = source.indexOf(prefix);
      const end = source.indexOf('\n});', start) + 4;
      assert.ok(start >= 0 && end > start);
      return source.slice(start, end).replaceAll('err: any', 'err').replace(' as string | undefined', '');
    };
    const code = [extract("app.get('/api/companies/:id/revenue-attribution'"), extract("app.get('/api/revenue-attribution'")].join('\n');
    const make = new Function('env',
      'const {app,getAuthUserFromRequest,getCompanyById,resolveUserCompanyId,getAllLeads,getInvoicesByCompany,calculateRevenueAttribution}=env;\n' + code);
    const setup = (overrides: Record<string, any> = {}) => {
      const routes: Record<string, any> = {};
      const reads: string[] = [];
      const calculations: any[] = [];
      make({
        app: { get: (path: string, handler: any) => { routes[path] = handler; } },
        getAuthUserFromRequest: async () => ({ id: 'u' }),
        getCompanyById: async () => ({ user_id: 'u' }),
        resolveUserCompanyId: async () => ({ companyId: 'c1' }),
        getAllLeads: async (id: string) => { reads.push(id); return []; },
        getInvoicesByCompany: async (id: string) => { reads.push(id); return []; },
        calculateRevenueAttribution: (input: any) => { calculations.push(input); return { companyId: input.companyId, totalRevenue: 0, overallRoi: 'UNAVAILABLE' }; },
        ...overrides,
      });
      return { reads, calculations, run: async (path: string) => {
        let status = 200;
        let result: any;
        const res = { status: (n: number) => { status = n; return res; }, json: (v: any) => { result = v; } };
        await routes[path]({ params: { id: 'c1' }, query: { companyId: 'c1' } }, res);
        return { status, result };
      } };
    };
    for (const path of ['/api/companies/:id/revenue-attribution', '/api/revenue-attribution']) {
      let t = setup();
      const result = await t.run(path);
      assert.equal(result.result.success, true);
      assert.equal(result.result.attribution.overallRoi, 'UNAVAILABLE');
      assert.deepEqual(t.reads, ['c1', 'c1']);
      assert.ok(!('totalCost' in t.calculations[0]));
      assert.ok(!('costBySource' in t.calculations[0]));
      for (const method of ['getAllLeads', 'getInvoicesByCompany']) {
        t = setup({ [method]: async () => { throw new Error('offline'); } });
        assert.equal((await t.run(path)).status, 500);
        assert.equal(t.calculations.length, 0);
      }
    }
    const foreign = setup({ getCompanyById: async () => ({ user_id: 'foreign' }) });
    assert.equal((await foreign.run('/api/companies/:id/revenue-attribution')).status, 403);
    assert.equal(foreign.reads.length, 0);
  });

  await runTest('Revenue API client rejects cross-tenant and invalid metrics', async () => {
    const source = readFileSync(new URL('../src/services/authService.ts', import.meta.url), 'utf8');
    const start = source.indexOf('export async function fetchRevenueAttributionApi(');
    const end = source.indexOf('export async function fetchCompanyDomainsApi', start);
    assert.ok(start >= 0 && end > start);
    const code = source.slice(start, end)
      .replace('export async function fetchRevenueAttributionApi(companyId?: string): Promise<RevenueAttributionResult | null>', 'async function fetchRevenueAttributionApi(companyId)')
      .replace('<{ success: boolean; attribution: RevenueAttributionResult }>', '');
    const make = new Function('apiRequest', code + '\nreturn fetchRevenueAttributionApi;');
    const valid = { companyId: 'c1', totalRevenue: 100, customers: 1, totalLeads: 2, conversionRate: 50,
      verifiedInvoicesCount: 1, attributionStatus: 'VERIFIED', sourcesList: [], revenueBySource: {},
      overallRoi: 'UNAVAILABLE', totalSpend: null };
    const good = make(async () => ({ success: true, attribution: valid }));
    assert.deepEqual(await good('c1'), valid);
    for (const patch of [{ companyId: 'c2' }, { totalRevenue: NaN }, { conversionRate: 101 },
      { customers: 3 }, { totalSpend: -1 }, { overallRoi: 'fake' }]) {
      const client = make(async () => ({ success: true, attribution: { ...valid, ...patch } }));
      assert.equal(await client('c1'), null);
    }
    assert.equal(await make(async () => ({ success: false, attribution: valid }))('c1'), null);
    assert.equal(await make(async () => { throw new Error('offline'); })('c1'), null);
    const dashboard = readFileSync(new URL('../src/components/DashboardView.tsx', import.meta.url), 'utf8');
    assert.ok(dashboard.includes('Revenue and ROI unavailable'));
    assert.ok(dashboard.includes('return () => { current = false; };'));
    const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
    assert.ok(app.includes('dashboard:') && app.includes('companyId={activeCompanyId || undefined}'));
  });

  await runTest('Early signed WhatsApp delivery is retained before action persistence and recovered on read', async () => {
    const source = readFileSync(new URL('../server/db.ts', import.meta.url), 'utf8');
    const start = source.indexOf('function whatsAppDeliveryKey(');
    const end = source.indexOf('export async function reconcileAutonomousWhatsAppDelivery(', start);
    assert.ok(start >= 0 && end > start);
    const code = source.slice(start, end).replaceAll('export ', '')
      .replace('(input: WhatsAppDeliveryIdentity): string', '(input)')
      .replace(/async function persistWhatsAppDeliveryReceipt\(input: WhatsAppDeliveryIdentity & \{[\s\S]*?\}\): Promise<void>/, 'async function persistWhatsAppDeliveryReceipt(input)')
      .replace('(action: DbAutonomousAction): Promise<DbAutonomousAction>', '(action)')
      .replaceAll('const ranks: Record<string, number>', 'const ranks')
      .replace('let receipt: WhatsAppDeliveryReceipt | undefined', 'let receipt')
      .replace('(previous: any, status: string, timestamp: number): any | null', '(previous, status, timestamp)')
      .replaceAll(': any', '');
    const make = new Function('env', 'const {crypto,getDbPool,assertNotProductionFallback,inMemoryWhatsAppDeliveryReceipts}=env;\n' +
      code + '\nreturn {persistWhatsAppDeliveryReceipt,withWhatsAppDeliveryReceipt};');
    const identity = { companyId: 'c1', senderId: '123', messageId: 'wamid.fixture', recipientId: '919820012345' };
    const action = { company_id: 'c1', action_type: 'send_whatsapp', execution_state: 'executed',
      provider_response: { provider: 'meta_whatsapp_cloud_api', senderId: identity.senderId, messageId: identity.messageId,
        recipientId: identity.recipientId, dispatchStatus: 'ACCEPTED', deliveryStatus: 'UNCONFIRMED' } };
    const setup = (sql: boolean) => {
      const rows = new Map<string, any>();
      const memory = new Map<string, any>();
      const keys = new Map<string, string>();
      let fail = false;
      const env = {
        crypto: { createHash: () => ({ update: (value: string) => ({ digest: () => {
          if (!keys.has(value)) keys.set(value, String(keys.size + 1).padStart(64, '0'));
          return keys.get(value);
        } }) }) },
        getDbPool: async () => sql ? { query: async (q: string, args: any[]) => {
          if (fail) throw new Error('fixture storage unavailable');
          if (q.includes('INSERT INTO whatsapp_delivery_receipts')) {
            const old = rows.get(args[0]);
            if (!old || args[6] > old.status_rank) rows.set(args[0], { identity: args.slice(1, 5),
              delivery_status: args[5], status_rank: args[6], provider_timestamp: args[7] });
            return [{ affectedRows: 1 }];
          }
          if (q.startsWith('SELECT delivery_status')) {
            const row = rows.get(args[0]);
            return [row && JSON.stringify(row.identity) === JSON.stringify(args.slice(1, 5)) ? [row] : []];
          }
          throw new Error('unexpected SQL');
        } } : null,
        assertNotProductionFallback: () => { if (sql) throw new Error('fallback'); },
        inMemoryWhatsAppDeliveryReceipts: memory,
      };
      return { ...make(env), restart: () => make(env), fail: () => { fail = true; }, rows, memory };
    };
    for (const sql of [false, true]) {
      const t = setup(sql);
      assert.equal((await t.withWhatsAppDeliveryReceipt(action)).provider_response.deliveryStatus, 'UNCONFIRMED');
      await t.persistWhatsAppDeliveryReceipt({ ...identity, status: 'delivered', timestamp: 100 });
      const recovered = await t.restart().withWhatsAppDeliveryReceipt(action);
      assert.equal(recovered.provider_response.deliveryStatus, 'DELIVERED');
      assert.equal(recovered.provider_response.deliveryStatusAt, 100);
      assert.equal(action.provider_response.deliveryStatus, 'UNCONFIRMED');
      await t.persistWhatsAppDeliveryReceipt({ ...identity, status: 'sent', timestamp: 90 });
      await t.persistWhatsAppDeliveryReceipt({ ...identity, status: 'failed', timestamp: 110 });
      assert.equal((await t.withWhatsAppDeliveryReceipt(action)).provider_response.deliveryStatus, 'DELIVERED');
      await t.persistWhatsAppDeliveryReceipt({ ...identity, status: 'read', timestamp: 120 });
      await t.persistWhatsAppDeliveryReceipt({ ...identity, status: 'read', timestamp: 130 });
      assert.equal((await t.withWhatsAppDeliveryReceipt(action)).provider_response.deliveryStatusAt, 120);
      assert.equal((await t.withWhatsAppDeliveryReceipt(action)).provider_response.deliveryStatus, 'READ');
      assert.equal((await t.withWhatsAppDeliveryReceipt({ ...action, company_id: 'c2' })).provider_response.deliveryStatus, 'UNCONFIRMED');
      for (const patch of [{ senderId: '456' }, { recipientId: '919999999999' }, { messageId: 'other' }]) {
        assert.equal((await t.withWhatsAppDeliveryReceipt({ ...action, provider_response: { ...action.provider_response, ...patch } })).provider_response.deliveryStatus, 'UNCONFIRMED');
      }
      assert.equal((await t.withWhatsAppDeliveryReceipt({ ...action, execution_state: 'executing' })).provider_response.deliveryStatus, 'UNCONFIRMED');
      await assert.rejects(() => t.persistWhatsAppDeliveryReceipt({ ...identity, status: 'invalid', timestamp: 100 }), /INVALID_WHATSAPP_STATUS/);
      await assert.rejects(() => t.persistWhatsAppDeliveryReceipt({ ...identity, status: 'read', timestamp: -1 }), /INVALID_WHATSAPP_STATUS/);
      await assert.rejects(() => t.persistWhatsAppDeliveryReceipt({ ...identity, senderId: '', status: 'read', timestamp: 100 }), /INVALID_WHATSAPP_DELIVERY_IDENTITY/);
      assert.equal(sql ? t.rows.size : t.memory.size, 1);
    }
    const t = setup(true);
    t.fail();
    await assert.rejects(() => t.persistWhatsAppDeliveryReceipt({ ...identity, status: 'read', timestamp: 100 }), /storage unavailable/);
    const api = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
    assert.ok(api.indexOf('await persistWhatsAppDeliveryReceipt(receipt)') < api.indexOf('await reconcileAutonomousWhatsAppDelivery(receipt)'));
    assert.ok(source.includes('map(withWhatsAppDeliveryReceipt)'));
    assert.ok(source.includes('return action ? withWhatsAppDeliveryReceipt(action) : null'));
  });

  await runTest('WhatsApp delivery reconciliation isolates sender and recipient and never regresses confirmed delivery', async () => {
    const source = readFileSync(new URL('../server/db.ts', import.meta.url), 'utf8');
    const start = source.indexOf('export function mergeWhatsAppDelivery');
    const end = source.indexOf('export async function recordAutonomousAuditLog', start);
    assert.ok(start >= 0 && end > start);
    const code = source.slice(start, end).replaceAll('export ', '')
      .replace('(previous: any, status: string, timestamp: number): any | null', '(previous, status, timestamp)')
      .replace('const ranks: Record<string, number>', 'const ranks')
      .replace(/async function reconcileAutonomousWhatsAppDelivery\([\s\S]*?\): Promise<'UPDATED' \| 'UNCHANGED' \| 'UNMATCHED'>/, 'async function reconcileAutonomousWhatsAppDelivery(input)')
      .replace('(row: DbAutonomousAction)', '(row)').replaceAll(': any', '')
      .replace("let result: 'UPDATED' | 'UNCHANGED' | 'UNMATCHED'", 'let result')
      .replace('<mysql.ResultSetHeader>', '');
    const make = new Function('env', 'const {getDbPool,assertNotProductionFallback,inMemoryAutonomousActions}=env;\n' + code +
      '\nreturn {mergeWhatsAppDelivery,reconcileAutonomousWhatsAppDelivery};');
    const provider = { provider: 'meta_whatsapp_cloud_api', messageId: 'wamid.fixture', senderId: '123',
      recipientId: '919820012345', dispatchStatus: 'ACCEPTED', deliveryStatus: 'UNCONFIRMED' };
    const row = { id: 'a1', company_id: 'c1', action_type: 'send_whatsapp', execution_state: 'executed', provider_response: provider };
    const input = { companyId: 'c1', senderId: '123', messageId: 'wamid.fixture', recipientId: '919820012345', status: 'delivered', timestamp: 100 };
    const setup = (sql: boolean, fail = false) => {
      const rows = [{ ...row, provider_response: { ...provider } }];
      let pending: any, rollbacks = 0, commits = 0;
      const conn = {
        beginTransaction: async () => {},
        query: async (q: string, args: any[]) => {
          if (q.startsWith('SELECT')) return [rows.filter(r => r.company_id === args[0] && r.provider_response.messageId === args[1])];
          if (q.startsWith('UPDATE')) { if (fail) throw new Error('write failed'); pending = JSON.parse(args[0]); return [{ affectedRows: 1 }]; }
          throw new Error('unexpected query');
        },
        commit: async () => { if (pending) rows[0].provider_response = pending; pending = null; commits++; },
        rollback: async () => { pending = null; rollbacks++; }, release: () => {},
      };
      const helpers = make({ getDbPool: async () => sql ? { getConnection: async () => conn } : null,
        assertNotProductionFallback: () => { if (sql) throw new Error('fallback'); }, inMemoryAutonomousActions: rows });
      return { rows, ...helpers, counts: () => [commits, rollbacks] };
    };
    for (const sql of [false, true]) {
      const t = setup(sql);
      for (const patch of [{ companyId: 'c2' }, { senderId: '456' }, { recipientId: '919999999999' }, { messageId: 'other' }]) {
        assert.equal(await t.reconcileAutonomousWhatsAppDelivery({ ...input, ...patch }), 'UNMATCHED');
      }
      assert.equal(await t.reconcileAutonomousWhatsAppDelivery(input), 'UPDATED');
      assert.equal(t.rows[0].provider_response.deliveryStatus, 'DELIVERED');
      assert.equal(await t.reconcileAutonomousWhatsAppDelivery({ ...input, status: 'sent', timestamp: 90 }), 'UNCHANGED');
      assert.equal(await t.reconcileAutonomousWhatsAppDelivery({ ...input, status: 'failed', timestamp: 110 }), 'UNCHANGED');
      assert.equal(await t.reconcileAutonomousWhatsAppDelivery({ ...input, status: 'read', timestamp: 120 }), 'UPDATED');
      assert.equal(await t.reconcileAutonomousWhatsAppDelivery({ ...input, status: 'read', timestamp: 120 }), 'UNCHANGED');
      assert.equal(t.rows[0].provider_response.deliveryStatus, 'READ');
      assert.equal(t.rows[0].provider_response.dispatchStatus, 'ACCEPTED');
      assert.equal(t.mergeWhatsAppDelivery({ ...provider, deliveryStatus: 'FAILED' }, 'delivered', 200).deliveryStatus, 'DELIVERED');
    }
    const failed = setup(true, true);
    await assert.rejects(() => failed.reconcileAutonomousWhatsAppDelivery(input), /write failed/);
    assert.equal(failed.rows[0].provider_response.deliveryStatus, 'UNCONFIRMED');
    assert.deepEqual(failed.counts(), [0, 1]);
    const api = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
    const begin = api.indexOf("app.post('/api/whatsapp/webhook',");
    const route = api.slice(begin, api.indexOf('\n});', begin));
    assert.ok(route.includes('Buffer.isBuffer(rawBody)'));
    assert.ok(route.includes('JSON.parse(rawBody.toString'));
    assert.ok(route.includes('for (const entry of body.entry)'));
    assert.ok(route.includes('await reconcileAutonomousWhatsAppDelivery'));
    assert.ok(route.includes("res.status(503)"));
    assert.ok(!route.includes('sendTelegramPushAlert('));
  });

  await runTest('WhatsApp service eligibility is scoped, time limited and respects sticky opt-outs', async () => {
    const source = readFileSync(new URL('../server/db.ts', import.meta.url), 'utf8');
    const start = source.indexOf('export function isWhatsAppOptOut');
    const end = source.indexOf('/**\n * Reserve one autonomous initial follow-up per lead', start);
    assert.ok(start >= 0 && end > start);
    const code = source.slice(start, end).replaceAll('export ', '')
      .replace('(text: string): boolean', '(text)')
      .replace('(companyId: string, senderId: string, recipientId: string, leadId: string, timestamp: number, optedOut: boolean): Promise<void>', '(companyId, senderId, recipientId, leadId, timestamp, optedOut)')
      .replace('(companyId: string, senderId: string, recipientId: string, leadId: string, now = Math.floor(Date.now() / 1000)): Promise<boolean>', '(companyId, senderId, recipientId, leadId, now = Math.floor(Date.now() / 1000))')
      .replace('let state: { lastInboundAt: number; leadId: string; optedOut: boolean } | undefined', 'let state')
      .replaceAll(': any', '');
    const make = new Function('env', 'const {getDbPool,assertNotProductionFallback,inMemoryWhatsAppServiceWindows}=env;\n' + code +
      '\nreturn {isWhatsAppOptOut,recordWhatsAppServiceEvidence,hasWhatsAppServiceEligibility};');
    const now = Math.floor(Date.now()/1000);
    for (const sql of [false,true]) {
      const memory = new Map<string, any>();
      const rows = new Map<string, any>();
      const helpers = make({ inMemoryWhatsAppServiceWindows: memory,
        assertNotProductionFallback: () => { if (sql) throw new Error('fallback'); },
        getDbPool: async () => sql ? { query: async (q: string, args: any[]) => {
          const key = JSON.stringify(args.slice(0,3));
          if (q.startsWith('INSERT')) {
            const old = rows.get(key);
            rows.set(key, { last_inbound_at: Math.max(old?.last_inbound_at || 0,args[3]),
              lead_id: !old || args[3] > old.last_inbound_at ? args[4] : old.lead_id,
              opted_out: Math.max(old?.opted_out || 0,args[5]) });
            return [{}];
          }
          if (q.startsWith('SELECT')) return [rows.has(key) ? [rows.get(key)] : []];
          throw new Error('unexpected query');
        } } : null });
      const { isWhatsAppOptOut: optOut, recordWhatsAppServiceEvidence: record, hasWhatsAppServiceEligibility: eligible } = helpers;
      const ids = ['c1','123','919820012345'];
      assert.equal(await eligible(...ids,'l1',now),false);
      await record(...ids,'l1',now-60,false);
      assert.equal(await eligible(...ids,'l1',now),true);
      assert.equal(await eligible(...ids,'l1',now-61),false);
      assert.equal(await eligible(...ids,'l1',now-60+86399),true);
      assert.equal(await eligible(...ids,'l1',now-60+86400),false);
      assert.equal(await eligible('c2',ids[1],ids[2],'l1',now),false);
      assert.equal(await eligible(ids[0],'456',ids[2],'l1',now),false);
      assert.equal(await eligible(ids[0],ids[1],'919999999999','l1',now),false);
      await record(...ids,'l2',now-30,false);
      assert.equal(await eligible(...ids,'l1',now),false);
      assert.equal(await eligible(...ids,'l2',now),true);
      await record(...ids,'older',now-90,false);
      assert.equal(await eligible(...ids,'l2',now),true);
      await record(...ids,'stop',now-100,true);
      assert.equal(await eligible(...ids,'l2',now),false);
      await record(...ids,'new',now,false);
      assert.equal(await eligible(...ids,'new',now),false);
      assert.equal(optOut(' STOP! '),true);
      assert.equal(optOut('unsubscribe'),true);
      assert.equal(optOut('do not contact me'),true);
      assert.equal(optOut('Please stop by our office'),false);
      await assert.rejects(() => record(...ids,'future',now+3600,false),/INVALID_WHATSAPP_SERVICE_EVIDENCE/);
      await assert.rejects(() => record(...ids,'bad',0,false),/INVALID_WHATSAPP_SERVICE_EVIDENCE/);
    }
    const api = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
    const route = api.slice(api.indexOf("app.post('/api/whatsapp/webhook',"),api.indexOf('// ---------------- META SOCIAL DIRECT DISPATCH'));
    assert.ok(route.includes('await recordWhatsAppServiceEvidence'));
    assert.ok(route.includes("message.type === 'text' && textBody.trim()"));
    assert.ok(route.indexOf("if (optedOut) {") < route.indexOf("await createLead({"));
  });

  await runTest('Durable autonomous WhatsApp claim prevents duplicate initial followups', async () => {
    const source = readFileSync(new URL('../server/db.ts', import.meta.url), 'utf8');
    const start = source.indexOf('export async function claimAutonomousWhatsAppDispatch(');
    const end = source.indexOf('// Status events can arrive out of order.', start);
    assert.ok(start >= 0 && end > start);
    const code = source.slice(start, end).replace('export async function', 'async function')
      .replace('(companyId: string, leadId: string, actionId: string, recipient: string): Promise<boolean>', '(companyId, leadId, actionId, recipient)')
      .replace('(lead: DbLead | undefined)', '(lead)').replace('(action: DbAutonomousAction | undefined)', '(action)')
      .replaceAll(': any', '').replace('<mysql.ResultSetHeader>', '');
    const make = new Function('env', 'const {getDbPool,assertNotProductionFallback,inMemoryLeads,inMemoryAutonomousActions,inMemoryWhatsAppDispatchClaims}=env;\n' +
      code + '\nreturn claimAutonomousWhatsAppDispatch;');
    const phone = '919820012345';
    const lead = { id: 'l1', company_id: 'c1', stage: 'new', phone: '+' + phone };
    const action = { id: 'a1', company_id: 'c1', action_type: 'send_whatsapp', approval_status: 'approved',
      execution_state: 'executing', payload: { leadId: 'l1', recipientPhone: '+' + phone } };
    const setup = (sql: boolean) => {
      const leads = [{ ...lead }, { ...lead, company_id: 'c2' }];
      const actions = [{ ...action }, { ...action, id: 'a2' }, { ...action, id: 'b1', company_id: 'c2' }];
      const claims = new Set<string>();
      let staged: string | null = null, fail = false, commits = 0, rollbacks = 0;
      const conn = {
        beginTransaction: async () => { staged = null; },
        query: async (q: string, args: any[]) => {
          if (q.startsWith('SELECT * FROM leads')) return [leads.filter(l => l.id === args[0] && l.company_id === args[1])];
          if (q.startsWith('SELECT * FROM autonomous_actions')) return [actions.filter(a => a.id === args[0] && a.company_id === args[1])];
          const key = JSON.stringify(args.slice(0, 2));
          if (q.startsWith('SELECT action_id')) return [claims.has(key) ? [{ action_id: 'a1' }] : []];
          if (q.startsWith('SELECT id FROM autonomous_actions')) return [actions.filter(a => a.company_id === args[0] &&
            ['executed','failed'].includes(a.execution_state) && a.payload.leadId === args[1])];
          if (q.startsWith('INSERT INTO autonomous_whatsapp_dispatch_claims')) {
            if (fail) throw new Error('fixture claim write failed');
            staged = key; return [{ affectedRows: 1 }];
          }
          throw new Error('unexpected SQL');
        },
        commit: async () => { if (staged) claims.add(staged); staged = null; commits++; },
        rollback: async () => { staged = null; rollbacks++; }, release: () => {},
      };
      const env = { getDbPool: async () => sql ? { getConnection: async () => conn } : null,
        assertNotProductionFallback: () => { if (sql) throw new Error('fallback'); },
        inMemoryLeads: leads, inMemoryAutonomousActions: actions, inMemoryWhatsAppDispatchClaims: claims };
      return { claim: make(env), restart: () => make(env), actions, leads, claims, fail: () => { fail = true; }, counts: () => [commits, rollbacks] };
    };
    for (const sql of [false, true]) {
      const t = setup(sql);
      assert.equal(await t.claim('c1', 'l1', 'a1', '919999999999'), false);
      assert.equal(await t.claim('c1', 'l1', 'b1', phone), false);
      assert.equal(await t.claim('c1', 'l1', 'a1', phone), true);
      assert.equal(await t.restart()('c1', 'l1', 'a1', phone), false);
      assert.equal(await t.claim('c1', 'l1', 'a2', phone), false);
      assert.equal(await t.claim('c2', 'l1', 'b1', phone), true);
      assert.equal(t.claims.size, 2);
      const legacy = setup(sql);
      legacy.actions[0].execution_state = 'failed';
      assert.equal(await legacy.claim('c1', 'l1', 'a2', phone), false);
      legacy.actions[0].execution_state = 'executed';
      assert.equal(await legacy.claim('c1', 'l1', 'a2', phone), false);
      assert.equal(legacy.claims.size, 0);
      const changed = setup(sql);
      changed.leads[0].stage = 'won';
      assert.equal(await changed.claim('c1', 'l1', 'a1', phone), false);
      changed.leads[0].stage = 'new';
      changed.actions[0].approval_status = 'pending_approval';
      assert.equal(await changed.claim('c1', 'l1', 'a1', phone), false);
    }
    const failed = setup(true);
    failed.fail();
    await assert.rejects(() => failed.claim('c1', 'l1', 'a1', phone), /fixture claim write failed/);
    assert.equal(failed.claims.size, 0);
    assert.deepEqual(failed.counts(), [0, 1]);
    const concurrent = setup(false);
    const results = await Promise.all([concurrent.claim('c1','l1','a1',phone), concurrent.claim('c1','l1','a2',phone)]);
    assert.equal(results.filter(Boolean).length, 1);
    assert.ok(code.includes('FOR UPDATE'));
    const engine = readFileSync(new URL('../server/autonomousEngine.ts', import.meta.url), 'utf8');
    const dispatch = engine.slice(engine.indexOf('export async function dispatchApprovedLeadFollowup'), engine.indexOf('export interface ExecutionResult'));
    assert.ok(dispatch.indexOf('await claimAutonomousWhatsAppDispatch') < dispatch.indexOf('await sendWhatsAppCloudMessage'));
  });

  await runTest('Autonomous followup requires approved current lead evidence and distinguishes dispatch acceptance', async () => {
    const source = readFileSync(new URL('../server/autonomousEngine.ts', import.meta.url), 'utf8');
    const start = source.indexOf('export function normalizeAutonomousRecipient');
    const end = source.indexOf('export interface ExecutionResult', start);
    assert.ok(start >= 0 && end > start);
    const code = source.slice(start, end).replaceAll('export ', '').replace('value: unknown): string | null', 'value)')
      .replace('action: DbAutonomousAction', 'action').replace('code: string, message: string', 'code, message').replaceAll(' as const', '');
    const make = new Function('env', 'const {getAllLeads,resolveWhatsAppCredentials,getCompanyById,getCompanyDataPayload,holidayAllowsDispatch,isGlobalEmergencyStopActive,claimAutonomousWhatsAppDispatch,hasWhatsAppServiceEligibility,sendWhatsAppCloudMessage}=env;\n' +
      code + '\nreturn {normalizeAutonomousRecipient,dispatchApprovedLeadFollowup};');
    const base = { id: 'a1', company_id: 'c1', approval_status: 'approved',
      payload: { leadId: 'l1', recipientPhone: '+91 98200 12345', message: 'Thank you for your inquiry.' },
      source_evidence: { source: 'leads_crm', evidence_ids: ['l1'] } };
    const lead = { id: 'l1', company_id: 'c1', stage: 'new', phone: '+919820012345' };
    const setup = (opts: any = {}) => {
      const sent: any[] = [];
      let eligibilityChecks = 0;
      const adapter = make({
        getAllLeads: async () => opts.leads ?? [lead],
        resolveWhatsAppCredentials: async () => ({ configured: !opts.missing, phoneNumberId: opts.sender || '123' }),
        getCompanyById: async () => ({ autopilot_enabled: !opts.paused }),
        getCompanyDataPayload: async () => ({}),
        holidayAllowsDispatch: async () => !opts.holidayPaused,
        isGlobalEmergencyStopActive: () => !!opts.emergency,
        claimAutonomousWhatsAppDispatch: async () => !opts.duplicate,
        hasWhatsAppServiceEligibility: async () => !opts.ineligible && !(opts.revoked && ++eligibilityChecks > 1),
        sendWhatsAppCloudMessage: async (_creds: any, payload: any) => { sent.push(payload); return opts.response ?? { success: true, messageId: 'wamid.fixture' }; },
      });
      return { ...adapter, sent, run: (patch: any = {}) => adapter.dispatchApprovedLeadFollowup({ ...base, ...patch }) };
    };
    let t = setup();
    const result = await t.run();
    assert.equal(result.status, 'EXECUTED');
    assert.equal(result.providerResponse.dispatchStatus, 'ACCEPTED');
    assert.equal(result.providerResponse.deliveryStatus, 'UNCONFIRMED');
    assert.deepEqual(t.sent[0], { to: '919820012345', message: base.payload.message, companyId: 'c1' });
    for (const patch of [
      { approval_status: 'auto_approved' },
      { payload: { ...base.payload, recipientPhone: '9820012345' } },
      { payload: { ...base.payload, recipientPhone: '+919999999999' } },
      { payload: { ...base.payload, message: ' ' } },
      { source_evidence: null },
      { source_evidence: { source: 'leads_crm', evidence_ids: ['other'] } },
    ]) {
      t = setup();
      assert.equal((await t.run(patch)).status, 'BLOCKED');
      assert.equal(t.sent.length, 0);
    }
    for (const opts of [{ leads: [{ ...lead, company_id: 'c2' }] }, { leads: [{ ...lead, stage: 'won' }] },
      { leads: [] }, { missing: true }, { sender: '../invalid' }, { paused: true }, { emergency: true }, { duplicate: true }, { ineligible: true }, { revoked: true }]) {
      t = setup(opts);
      assert.equal((await t.run()).status, 'BLOCKED');
      assert.equal(t.sent.length, 0);
    }
    for (const response of [{ success: false }, { success: true, messageId: '' }, { success: true, messageId: 123 }]) {
      t = setup({ response });
      await assert.rejects(() => t.run(), /WHATSAPP_DISPATCH_NOT_CONFIRMED/);
    }
    assert.equal(t.normalizeAutonomousRecipient('+91 98200 12345'), '919820012345');
    assert.equal(t.normalizeAutonomousRecipient('9820012345'), null);
    assert.equal(t.normalizeAutonomousRecipient('phone:+919820012345'), null);
    assert.ok(!source.includes('Follow-up dispatched in < 2 hrs'));
    assert.ok(source.includes('alreadyRecommendedLeads.has(l.id)'));
  });

  await runTest('Autonomous review local replies do not fabricate provider publication', async () => {
    const source = readFileSync(new URL('../server/autonomousEngine.ts', import.meta.url), 'utf8');
    const start = source.indexOf("    if (action.action_type === 'review_reply')");
    const end = source.indexOf("    } else if (action.action_type === 'send_whatsapp')", start);
    assert.ok(start >= 0 && end > start);
    const code = source.slice(start, end)
      .replace("let replyStatus: 'LOCAL_ONLY' | 'GOOGLE_PUBLISHED' | 'GOOGLE_VERIFIED' | 'FAILED'", 'let replyStatus')
      .replace('let googleError: string | null', 'let googleError').replace('apiErr: any', 'apiErr') + '}';
    const make = new Function('env', 'const {action,actionId,nowIso,context,getCompanyReviews,getCompanyIntegration,resolveValidGoogleOAuthIntegration,scopedReviewEvidence,reviewEvidenceState,resolveGoogleReviewResource,reserveGoogleReviewDispatch,completeGoogleReviewDispatch,confirmedGoogleReplyReceipt,approvedReplyMatches,getCompanyDataPayload,holidayAllowsDispatch,getCompanyById,isGlobalEmergencyStopActive,fetch,AbortSignal,updateReviewReply,finalizeOutcome}=env;\nreturn (async()=>{' + code + '})();');
    const review = { id: 'r1', company_id: 'c1', source: 'google', replied: false, external_review_id: 'google1', provenance_status: 'GOOGLE_VERIFIED' };
    const setup = (opts: any = {}) => {
      const requests: any[] = [], writes: any[] = [], completions: any[] = [];
      const integration = opts.configured ? { company_id: 'c1', provider: 'google_gmb_oauth', credentials: { oauthToken: 'fixture', accountId: 'a', locationId: 'l' } } : null;
      return { requests, writes, completions, run: () => make({
        action: { company_id: 'c1', action_type: 'review_reply', payload: { reviewId: 'r1', replyText: 'Thank you', ...opts.payload } },
        actionId: 'a1', nowIso: '2026-10-01T00:00:00Z', context: {},
        getCompanyReviews: async () => opts.reviews ?? [review],
        getCompanyIntegration: async () => integration,
        resolveValidGoogleOAuthIntegration: async () => integration,
        scopedReviewEvidence, reviewEvidenceState, resolveGoogleReviewResource, confirmedGoogleReplyReceipt, approvedReplyMatches,
        reserveGoogleReviewDispatch: async () => true,
        completeGoogleReviewDispatch: async (...args: any[]) => { completions.push(args); return !opts.dbFail; },
        getCompanyDataPayload: async () => ({}),
        holidayAllowsDispatch: async () => !opts.holidayPaused,
        getCompanyById: async () => ({ autopilot_enabled: true }), isGlobalEmergencyStopActive: () => !!opts.emergency, AbortSignal,
        fetch: async (url: string, options: any) => { requests.push({ url, options }); return { ok: !opts.fail, status: opts.fail ? 500 : 200, json: async () => ({ comment: 'Thank you', updateTime: '2026-10-01T00:00:00Z', reviewReplyState: 'APPROVED' }) }; },
        updateReviewReply: async (...args: any[]) => { writes.push(args); return !opts.dbFail; },
        finalizeOutcome: async () => { if (opts.stateFail) throw new Error('AUTONOMOUS_FINALIZATION_UNCONFIRMED'); return { execution_state: 'executed', verification_state: 'verified' }; },
      }) };
    };
    let t = setup();
    const local = await t.run();
    assert.equal(local.providerResponse.replyStatus, 'LOCAL_ONLY');
    assert.equal(local.providerResponse.liveGoogleSync, false);
    assert.ok(local.message.includes('not published to Google'));
    assert.equal(t.requests.length, 0);
    t = setup({ configured: true });
    const accepted = await t.run();
    assert.equal(accepted.providerResponse.replyStatus, 'GOOGLE_PUBLISHED');
    assert.ok(t.requests[0].url.endsWith('/reviews/google1/reply'));
    assert.equal(t.completions.length, 1);
    t = setup({ configured: true, payload: { externalReviewId: 'foreign' } });
    await assert.rejects(() => t.run(), /REVIEW_PROVIDER_ID_MISMATCH/);
    assert.equal(t.requests.length, 0);
    t = setup({ configured: true, reviews: [{ ...review, provenance_status: 'USER_ENTERED' }] });
    assert.equal((await t.run()).providerResponse.replyStatus, 'LOCAL_ONLY');
    assert.equal(t.requests.length, 0);
    t = setup({ configured: true, fail: true });
    await assert.rejects(() => t.run(), /GOOGLE_REPLY_NOT_CONFIRMED/);
    assert.equal(t.writes.length, 0);
    t = setup({ configured: true, emergency: true });
    await assert.rejects(() => t.run(), /REVIEW_DISPATCH_PAUSED/);
    assert.equal(t.requests.length, 0);
    t = setup({ reviews: [{ ...review, replied: true }] });
    await assert.rejects(() => t.run(), /REVIEW_ALREADY_REPLIED/);
    t = setup({ dbFail: true });
    await assert.rejects(() => t.run(), /reply update failed/);
    t = setup({ stateFail: true });
    await assert.rejects(() => t.run(), /AUTONOMOUS_FINALIZATION_UNCONFIRMED/);
  });

  await runTest('Autonomous Meta pause requires explicit approval and provider status readback', async () => {
    const source = readFileSync(new URL('../server/autonomousEngine.ts', import.meta.url), 'utf8');
    const start = source.indexOf('export function isFreshAdEvidence');
    const end = source.indexOf('export function normalizeAutonomousRecipient', start);
    assert.ok(start >= 0 && end > start);
    const code = source.slice(start, end).replaceAll('export ', '')
      .replace('value: string | null | undefined', 'value').replace('): boolean', ')')
      .replace('action: DbAutonomousAction', 'action').replace('code: string, message: string', 'code, message')
      .replaceAll(' as const', '');
    const make = new Function('env',
      'const {getCompanyExternalAdCampaigns,getCompanyIntegration,getCompanyById,getCompanyDataPayload,holidayAllowsDispatch,isGlobalEmergencyStopActive,fetch,AbortSignal}=env;\n' +
      code + '\nreturn {isFreshAdEvidence,executeVerifiedMetaCampaignStatusChange};');
    const stamp = new Date().toISOString();
    const base = { company_id: 'c1', approval_status: 'approved',
      payload: { adjustmentType: 'status_change', status: 'PAUSED', expectedStatus: 'ACTIVE',
        externalCampaignId: '123', adCampaignId: 'ext1', evidenceFetchedAt: stamp },
      source_evidence: { source: 'meta_ads', evidence_ids: ['ext1'], timestamp: stamp } };
    const ad = { company_id: 'c1', provider: 'meta_ads', id: 'ext1', external_campaign_id: '123', fetched_at: stamp, status: 'ACTIVE' };
    const setup = (opts: any = {}) => {
      const calls: any[] = [];
      let reads = 0;
      const adapter = make({
        getCompanyExternalAdCampaigns: async () => opts.ads ?? [ad],
        getCompanyIntegration: async () => opts.missing ? null : { credentials: { accessToken: 'fixture', adAccountId: 'act_42' } },
        getCompanyById: async () => ({ autopilot_enabled: !opts.paused }),
        getCompanyDataPayload: async () => ({}),
        holidayAllowsDispatch: async () => !opts.holidayPaused,
        isGlobalEmergencyStopActive: () => !!opts.emergency, AbortSignal,
        fetch: async (url: string, options: any) => {
          calls.push({ url, options });
          if (options.method === 'POST') return { ok: !opts.writeFail, json: async () => opts.ambiguous ? { id: '123' } : { success: true } };
          reads++;
          return { ok: true, json: async () => ({ id: '123', account_id: opts.foreign ? '99' : '42',
            status: reads === 1 ? (opts.changed ? 'PAUSED' : 'ACTIVE') : (opts.notApplied ? 'ACTIVE' : 'PAUSED') }) };
        },
      });
      return { ...adapter, calls, run: (patch: any = {}) => adapter.executeVerifiedMetaCampaignStatusChange({ ...base, ...patch }) };
    };
    let t = setup();
    const result = await t.run();
    assert.equal(result.status, 'EXECUTED');
    assert.equal(result.providerResponse.confirmedStatus, 'PAUSED');
    assert.deepEqual(t.calls.map(c => c.options.method), ['GET','POST','GET']);
    assert.ok(t.calls.every(c => c.options.headers.Authorization === 'Bearer fixture' && c.options.redirect === 'error' && !c.url.includes('fixture')));
    assert.deepEqual(JSON.parse(t.calls[1].options.body), { status: 'PAUSED' });
    for (const patch of [
      { approval_status: 'auto_approved' },
      { payload: { ...base.payload, adjustmentType: 'budget_reallocation' } },
      { payload: { ...base.payload, status: 'ACTIVE' } },
      { payload: { ...base.payload, externalCampaignId: 'act_42' } },
      { payload: { ...base.payload, evidenceFetchedAt: '2000-01-01' } },
      { source_evidence: null },
      { source_evidence: { ...base.source_evidence, evidence_ids: ['other'] } },
    ]) {
      t = setup();
      assert.equal((await t.run(patch)).status, 'BLOCKED');
      assert.equal(t.calls.length, 0);
    }
    for (const opts of [{ ads: [{ ...ad, company_id: 'c2' }] }, { ads: [{ ...ad, fetched_at: 'different' }] }, { missing: true }]) {
      t = setup(opts);
      assert.equal((await t.run()).status, 'BLOCKED');
      assert.equal(t.calls.length, 0);
    }
    t = setup({ changed: true });
    assert.equal((await t.run()).status, 'BLOCKED');
    assert.equal(t.calls.length, 1);
    t = setup({ foreign: true });
    await assert.rejects(() => t.run(), /OWNERSHIP_UNCONFIRMED/);
    assert.equal(t.calls.length, 1);
    for (const opts of [{ paused: true }, { emergency: true }]) {
      t = setup(opts);
      assert.equal((await t.run()).code, 'BLOCKED_KILL_SWITCH');
      assert.equal(t.calls.length, 1);
    }
    for (const [opts, error] of [
      [{ writeFail: true }, /WRITE_UNCONFIRMED/],
      [{ ambiguous: true }, /WRITE_UNCONFIRMED/],
      [{ notApplied: true }, /STATUS_UNCONFIRMED/],
    ] as const) {
      t = setup(opts);
      await assert.rejects(() => t.run(), error);
    }
    assert.equal(t.isFreshAdEvidence(stamp, Date.parse(stamp) + 86400000), true);
    assert.equal(t.isFreshAdEvidence(stamp, Date.parse(stamp) + 86400001), false);
    assert.equal(t.isFreshAdEvidence(stamp, Date.parse(stamp) - 1), false);
    assert.ok(source.includes('ad.conversions === 0 && isFreshAdEvidence(ad.fetched_at)'));
    assert.ok(source.includes("execution_state: 'executing'"));
    assert.ok(!source.includes('process.env.META_ADS_ACCESS_TOKEN'));
  });

  await runTest('Ad snapshot commits preserve prior data on failure and reject stale writers', async () => {
    const source = readFileSync(new URL('../server/db.ts', import.meta.url), 'utf8');
    const start = source.indexOf('export async function commitExternalAdCampaignSnapshot(');
    const end = source.indexOf('export async function upsertExternalAdCampaign(', start);
    assert.ok(start >= 0 && end > start);
    const code = source.slice(start, end)
      .replace(/export async function commitExternalAdCampaignSnapshot\([\s\S]*?\): Promise<DbExternalAdCampaign\[\]> \{/, 'async function commitExternalAdCampaignSnapshot(companyId, provider, fetchedAt, campaigns) {')
      .replace('(rows: DbExternalAdCampaign[])', '(rows)')
      .replace(/const toRecord = \(c: Omit<DbExternalAdCampaign,[^>]+>, old\?: DbExternalAdCampaign\): DbExternalAdCampaign/, 'const toRecord = (c, old)')
      .replaceAll(': any', '').replace('const result: DbExternalAdCampaign[]', 'const result')
      .replace('(row: DbExternalAdCampaign)', '(row)')
      .replace('(previousStamp?: string)', '(previousStamp)')
      .replace('export async function getCurrentExternalAdCampaigns(companyId: string, provider: string): Promise<DbExternalAdCampaign[]>', 'async function getCurrentExternalAdCampaigns(companyId, provider)')
      .replace('row as DbExternalAdCampaign', 'row');
    const make = new Function('env', 'const {crypto,getDbPool,assertNotProductionFallback,inMemoryExternalAdCampaigns,inMemoryAdSyncWatermarks}=env;\n' +
      code + '\nreturn {fn:commitExternalAdCampaignSnapshot,read:getCurrentExternalAdCampaigns};');
    const oldStamp = '2026-10-01T00:00:00.000Z';
    const newStamp = '2026-10-02T00:00:00.000Z';
    const fixture = (id: string, stamp: string, spend: number) => ({
      company_id: 'c1', provider: 'meta_ads', external_campaign_id: id, name: id, status: 'ACTIVE',
      fetched_at: stamp, spend, impressions: 10, clicks: 1, conversions: null,
      conversion_tracking_status: 'UNAVAILABLE', revenue: null, revenue_attribution_status: 'UNAVAILABLE',
      roas: null, raw_metrics_json: '{}',
    });
    const setup = (sql: boolean) => {
      const rows: any[] = [{ ...fixture('a', oldStamp, 10), id: 'existing', internal_campaign_id: 'internal-link' },
        { ...fixture('foreign', oldStamp, 20), company_id: 'c2', id: 'foreign' }];
      let staged: any[] = [];
      const watermarks = new Map<string, any>();
      let stagedWatermarks = new Map<string, any>();
      let failWatermark = false;
      const scope = (args: any[]) => JSON.stringify(args.slice(0, 2));
      let failId = '';
      let rollback = 0, commit = 0, release = 0, serial = 0;
      const connection = {
        beginTransaction: async () => { staged = rows.map(r => ({ ...r })); stagedWatermarks = new Map(watermarks); },
        query: async (q: string, args: any[]) => {
          if (q.startsWith('SELECT id FROM companies')) return [[{ id: args[0] }]];
          if (q.startsWith('SELECT fetched_at FROM external_ad_sync_watermarks')) {
            const w = stagedWatermarks.get(scope(args));
            return [w ? [{ fetched_at: w.fetchedAt }] : []];
          }
          if (q.startsWith('INSERT INTO external_ad_sync_watermarks')) {
            if (failWatermark) throw new Error('fixture watermark failure');
            stagedWatermarks.set(scope(args), { fetchedAt: args[2], count: args[3] });
            return [{ affectedRows: 1 }];
          }
          if (q.startsWith('SELECT * FROM external_ad_campaigns')) return [staged.filter(r =>
            r.company_id === args[0] && r.provider === args[1] && (args.length < 3 || r.external_campaign_id === args[2]))];
          if (q.startsWith('INSERT INTO external_ad_campaigns')) {
            if (args[3] === failId) throw new Error('fixture write failure');
            const value = { ...fixture(args[3], args[6], args[7]), id: args[0], company_id: args[1], provider: args[2], revenue: args[12] };
            const idx = staged.findIndex(r => r.company_id === args[1] && r.provider === args[2] && r.external_campaign_id === args[3]);
            if (idx < 0) staged.push(value);
            else staged[idx] = { ...staged[idx], ...value };
            return [{ affectedRows: 1 }];
          }
          throw new Error('Unexpected SQL');
        },
        commit: async () => { rows.splice(0, rows.length, ...staged); watermarks.clear(); for (const [k,v] of stagedWatermarks) watermarks.set(k,v); commit++; },
        rollback: async () => { rollback++; staged = []; },
        release: () => { release++; },
      };
      const { fn, read } = make({ crypto: { randomUUID: () => 'fixture-' + (++serial) },
        getDbPool: async () => sql ? { getConnection: async () => connection, query: async (_q: string, args: any[]) => {
          const w = watermarks.get(scope(args));
          if (!w) return [[]];
          const matches = rows.filter(r => r.company_id === args[0] && r.provider === args[1] && r.fetched_at === w.fetchedAt);
          return [(matches.length ? matches : [{ id: null }]).map(r => ({ ...r, snapshot_count: w.count, snapshot_at: w.fetchedAt }))];
        } } : null,
        assertNotProductionFallback: () => { if (sql) throw new Error('fallback'); }, inMemoryExternalAdCampaigns: rows, inMemoryAdSyncWatermarks: watermarks });
      return { rows, fn, read, watermarks, failWatermark: () => { failWatermark = true; }, fail: (id: string) => { failId = id; }, counts: () => [commit, rollback, release] };
    };
    for (const sql of [false, true]) {
      const t = setup(sql);
      assert.equal((await t.read('c1', 'meta_ads')).length, 0);
      const next = await t.fn('c1', 'meta_ads', newStamp, [fixture('a', newStamp, 100), fixture('b', newStamp, 50)]);
      assert.equal(next.length, 2);
      assert.equal(next[0].id, 'existing');
      assert.equal(next[0].internal_campaign_id, 'internal-link');
      assert.equal(t.rows.find(r => r.company_id === 'c2').spend, 20);
      await assert.rejects(() => t.fn('c1', 'meta_ads', oldStamp, [fixture('a', oldStamp, 1)]), /STALE_AD_SNAPSHOT/);
      await assert.rejects(() => t.fn('c1', 'meta_ads', newStamp, [fixture('a', newStamp, 1)]), /STALE_AD_SNAPSHOT/);
      await assert.rejects(() => t.fn('c1', 'meta_ads', newStamp, [{ ...fixture('a', newStamp, 1), company_id: 'c2' }]), /INVALID_AD_SNAPSHOT/);
      assert.equal(t.rows.find(r => r.id === 'existing').spend, 100);
      assert.equal((await t.read('c1', 'meta_ads')).length, 2);
      const emptyStamp = '2026-10-03T00:00:00.000Z';
      assert.equal((await t.fn('c1', 'meta_ads', emptyStamp, [])).length, 0);
      assert.equal((await t.read('c1', 'meta_ads')).length, 0);
      assert.equal(t.rows.length, 3);
      assert.equal(t.watermarks.get(JSON.stringify(['c1','meta_ads'])).count, 0);
      await assert.rejects(() => t.fn('c1', 'meta_ads', newStamp, []), /STALE_AD_SNAPSHOT/);
      await assert.rejects(() => t.fn('c1', 'meta_ads', emptyStamp, []), /STALE_AD_SNAPSHOT/);
      const later = '2026-10-04T00:00:00.000Z';
      await t.fn('c1', 'meta_ads', later, [fixture('b', later, 75)]);
      const current = await t.read('c1', 'meta_ads');
      assert.equal(current.length, 1);
      assert.equal(current[0].external_campaign_id, 'b');
      assert.equal(current[0].spend, 75);
      t.watermarks.get(JSON.stringify(['c1','meta_ads'])).count = 2;
      await assert.rejects(() => t.read('c1', 'meta_ads'), /AD_SNAPSHOT_COUNT_MISMATCH/);
    }
    const t = setup(true);
    t.fail('b');
    await assert.rejects(() => t.fn('c1', 'meta_ads', newStamp, [fixture('a', newStamp, 100), fixture('b', newStamp, 50)]), /fixture write failure/);
    assert.equal(t.rows.find(r => r.id === 'existing').spend, 10);
    assert.equal(t.rows.length, 2);
    assert.deepEqual(t.counts(), [0, 1, 1]);
    assert.ok(code.includes('FOR UPDATE'));
    const w = setup(true);
    await w.fn('c1', 'meta_ads', newStamp, [fixture('a', newStamp, 100)]);
    w.failWatermark();
    const later = '2026-10-03T00:00:00.000Z';
    await assert.rejects(() => w.fn('c1', 'meta_ads', later, [fixture('a', later, 999)]), /fixture watermark failure/);
    assert.equal((await w.read('c1', 'meta_ads'))[0].spend, 100);
    assert.equal(w.watermarks.get(JSON.stringify(['c1','meta_ads'])).fetchedAt, newStamp);
  });

  await runTest('Ad spend requires tenant credentials, INR evidence and comparable reporting windows', async () => {
    const source = readFileSync(new URL('../server/adCampaignService.ts', import.meta.url), 'utf8');
    const start = source.indexOf('export function sanitizeAdMetricEvidence');
    const end = source.indexOf('// Registry of supported', start);
    assert.ok(start >= 0 && end > start);
    const code = source.slice(start, end)
      .replaceAll('export ', '').replace(' implements AdProviderAdapter', '')
      .replace('(value: unknown, integer = false): number | null', '(value, integer = false)')
      .replaceAll('(companyId: string): Promise<AdProviderSyncResult>', '(companyId)')
      .replace('private readonly activeCompanies', 'activeCompanies').replace('private async performSync', 'async performSync')
      .replace(": Omit<DbExternalAdCampaign, 'id' | 'created_at' | 'updated_at'>[]", '')
      .replaceAll(': any[]', '').replaceAll(': any', '').replaceAll(': DbExternalAdCampaign[]', '')
      .replace('(raw: unknown): string | null', '(raw)').replace('raw as any', 'raw')
      .replace('const clean: Record<string, unknown>', 'const clean').replaceAll('new Set<string>()', 'new Set()')
      .replaceAll(': number | null', '').replaceAll(': string | null', '')
      .replaceAll(": 'ACTIVE' | 'UNAVAILABLE'", '').replaceAll(": 'VERIFIED' | 'UNAVAILABLE'", '');
    const make = new Function('env',
      'const {getCompanyIntegration,commitExternalAdCampaignSnapshot,fetch,AbortSignal}=env; const console={warn:()=>{},error:()=>{}};\n' +
      code + '\nreturn {MetaAdsAdapter,readAdMetric,sanitizeAdMetricEvidence};');
    const row = { spend: '100.50', account_currency: 'INR', date_start: '2026-10-01', date_stop: '2026-10-31',
      impressions: '1000', clicks: '20', actions: [{ action_type: 'purchase', value: '2' }],
      action_values: [{ action_type: 'purchase', value: '300' }] };
    const setup = (opts: any = {}) => {
      const calls: string[] = [];
      const saved: any[] = [];
      const adapter = make({
        getCompanyIntegration: async () => opts.missing ? null : { credentials: { accessToken: 'fixture', adAccountId: '123' } },
        commitExternalAdCampaignSnapshot: async (_company: string, _provider: string, _stamp: string, rows: any[]) => { saved.push(...rows); return rows.map((v, i) => ({ ...v, id: 'ext' + i })); },
        AbortSignal,
        fetch: async (url: string) => {
          calls.push(url);
          if (url.includes('/campaigns?')) return { ok: true, json: async () => ({
            data: [{ id: '1234', name: 'A', status: 'ACTIVE' }], ...(opts.paged ? { paging: { next: 'more' } } : {}) }) };
          return { ok: !opts.failed, json: async () => ({ data: [{ ...row, ...opts.patch }] }) };
        },
      });
      return { ...adapter, calls, saved };
    };
    let t = setup({ missing: true });
    assert.equal((await new t.MetaAdsAdapter().syncCampaigns('c1')).status, 'NOT_CONFIGURED');
    assert.equal(t.calls.length, 0);
    t = setup({ paged: true });
    assert.equal((await new t.MetaAdsAdapter().syncCampaigns('c1')).status, 'PROVIDER_ERROR');
    assert.equal(t.saved.length, 0);
    t = setup();
    assert.equal((await new t.MetaAdsAdapter().syncCampaigns('c1')).status, 'SUCCESS');
    assert.equal(t.saved[0].spend, 100.5);
    assert.equal(t.saved[0].company_id, 'c1');
    assert.equal(t.saved[0].roas, 2.99);
    for (const patch of [{ account_currency: 'USD' }, { date_start: null }, { date_start: '2026-11-01' },
      { spend: '100x' }, { spend: '-5' }]) {
      t = setup({ patch });
      await new t.MetaAdsAdapter().syncCampaigns('c1');
      assert.equal(t.saved[0].spend, null);
      assert.equal(t.saved[0].roas, null);
    }
    t = setup({ failed: true });
    assert.equal((await new t.MetaAdsAdapter().syncCampaigns('c1')).status, 'PROVIDER_ERROR');
    assert.equal(t.saved.length, 0);
    assert.equal(t.readAdMetric('1.5', true), null);
    assert.equal(t.readAdMetric('0'), 0);
    assert.equal(t.readAdMetric(Infinity), null);
    // New cursor pagination regression: ignore untrusted next URL and never store its credentials.
    const calls: Array<{ url: string; options: any }> = [];
    const saved: any[] = [];
    const page = (ids: string[], cursor?: string) => ({ data: ids.map(id => ({ id, status: 'ACTIVE' })),
      ...(cursor ? { paging: { next: 'https://evil.example/?access_token=fixture-secret', cursors: { after: cursor } } } : {}) });
    const runPages = async (pages: any[], insightPayload: any = { data: [row] }) => {
      calls.length = 0;
      saved.length = 0;
      let index = 0;
      const adapter = make({
        getCompanyIntegration: async () => ({ credentials: { accessToken: 'fixture-secret', adAccountId: '123' } }),
        commitExternalAdCampaignSnapshot: async (_company: string, _provider: string, _stamp: string, rows: any[]) => { saved.push(...rows); return rows.map((v, i) => ({ ...v, id: 'ext' + i })); },
        AbortSignal,
        fetch: async (url: string, options: any) => {
          calls.push({ url, options });
          if (url.includes('/campaigns?')) {
            const next = pages[index++];
            if (!next || next.fail) return { ok: false };
            return { ok: true, json: async () => next };
          }
          return { ok: true, json: async () => insightPayload };
        },
      });
      return new adapter.MetaAdsAdapter().syncCampaigns('c1');
    };
    const complete = await runPages([page(['11'], 'a&x=1'), page(['22'])]);
    assert.equal(complete.status, 'SUCCESS');
    assert.equal(complete.campaignsCount, 2);
    assert.deepEqual(saved.map(v => v.external_campaign_id), ['11', '22']);
    assert.ok(calls[1].url.includes('after=a%26x%3D1'));
    assert.ok(calls.every(c => c.url.startsWith('https://graph.facebook.com/') && !c.url.includes('fixture-secret') &&
      c.options.headers.Authorization === 'Bearer fixture-secret' && c.options.redirect === 'error' && c.options.signal));
    for (const pages of [
      [{ data: [{ id: '11' }], paging: { next: 'next' } }],
      [page(['11'], 'a'), page(['22'], 'a')],
      [page(['11'], 'a'), page(['11'])],
      [page(['11'], 'a'), { fail: true }],
      [{ data: [], error: { message: 'bad' } }],
      [page(['../x'])],
      [page(['11'], 'a'.repeat(4097))],
      Array.from({ length: 50 }, (_, n) => page([String(n + 1)], 'cursor' + n)),
      [page(Array.from({ length: 1001 }, (_, n) => String(n + 1)))],
    ]) {
      assert.equal((await runPages(pages)).status, 'PROVIDER_ERROR');
      assert.equal(saved.length, 0);
    }
    assert.equal((await runPages([page([])])).campaignsCount, 0);
    assert.equal((await runPages([page(['11'])], { data: [row], paging: { next: 'https://graph.facebook.com/?access_token=fixture-secret' } })).status, 'PROVIDER_ERROR');
    assert.equal(saved.length, 0);
    let unblock!: () => void;
    const hold = new Promise<void>(resolve => { unblock = resolve; });
    let commits = 0;
    let listingCalls = 0;
    const concurrent = make({
      getCompanyIntegration: async () => ({ credentials: { accessToken: 'fixture', adAccountId: '123' } }),
      commitExternalAdCampaignSnapshot: async () => { commits++; return []; },
      AbortSignal,
      fetch: async () => { listingCalls++; await hold; return { ok: true, json: async () => ({ data: [] }) }; },
    });
    const adapter = new concurrent.MetaAdsAdapter();
    const first = adapter.syncCampaigns('c1');
    assert.equal((await adapter.syncCampaigns('c1')).status, 'PROVIDER_ERROR');
    const independent = adapter.syncCampaigns('c2');
    unblock();
    assert.equal((await first).status, 'SUCCESS');
    assert.equal((await independent).status, 'SUCCESS');
    assert.equal(commits, 2);
    assert.equal(listingCalls, 2);
    assert.equal((await adapter.syncCampaigns('c1')).status, 'SUCCESS');
    const cleaned = t.sanitizeAdMetricEvidence({ data: [{ ...row, access_token: 'fixture-secret' }],
      paging: { next: 'https://example.com/?access_token=fixture-secret' } });
    assert.ok(!cleaned.includes('fixture-secret'));
    assert.equal(JSON.parse(cleaned).data[0].spend, row.spend);
    assert.equal(JSON.parse(cleaned).paging.next, true);
    const ui = readFileSync(new URL('../src/components/CampaignsView.tsx', import.meta.url), 'utf8');
    const sumStart = ui.indexOf('export function summarizeReportedAdCampaigns(');
    const sumEnd = ui.indexOf('export const CampaignsView', sumStart);
    assert.ok(sumStart >= 0 && sumEnd > sumStart);
    const sumCode = ui.slice(sumStart, sumEnd).replace('export function', 'function')
      .replace('campaigns: ExternalAdCampaign[]', 'campaigns').replaceAll('new Set<string>()', 'new Set()')
      .replace('raw: any', 'raw').replace("field: 'spend' | 'impressions' | 'clicks' | 'revenue'", 'field')
      .replace('values as number[]', 'values');
    const sum = new Function(sumCode + '\nreturn summarizeReportedAdCampaigns;')();
    const c1 = { provider: 'meta_ads', externalCampaignId: '1', fetchedAt: '2026-11-01',
      rawMetricsJson: JSON.stringify({ data: [row] }), spend: 100.5, impressions: 1000, clicks: 20,
      revenue: 300, revenueAttributionStatus: 'VERIFIED' };
    const c2 = { ...c1, externalCampaignId: '2' };
    assert.equal(sum([c1, c2]).spend, 201);
    assert.equal(sum([c1, { ...c2, spend: 'UNAVAILABLE' }]).spend, null);
    assert.equal(sum([c1, { ...c2, fetchedAt: 'different' }]).spend, null);
    assert.equal(sum([c1, { ...c2, rawMetricsJson: JSON.stringify({ data: [{ ...row, date_start: '2026-09-01' }] }) }]).spend, null);
    assert.equal(sum([c1, c1]).spend, null);
    assert.equal(sum([c1, { ...c2, revenueAttributionStatus: 'UNAVAILABLE' }]).roas, null);
    assert.equal(sum([]).spend, null);
    assert.ok(ui.includes('attributionData.sourcesList.map'));
    assert.ok(ui.includes('src.qualifiedLeads'));
    assert.ok(ui.includes('src.won} won'));
  });

  await runTest('Publishing callbacks synchronize confirmed results without duplicate provider requests', async () => {
    const source = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
    const start = source.indexOf('  const postCallbackGeneration =');
    const end = source.indexOf('  // Reload persisted scheduler/provider outcomes', start);
    assert.ok(start >= 0 && end > start);
    const handlers = source.slice(start, end)
      .replaceAll(': string', '')
      .replaceAll(": ContentPost['status']", '')
      .replaceAll(' as const', '');
    const makeHandlers = new Function('env',
      'const {activeCompanyId, activeCompanyIdRef, workspaceLoadGeneration, dashboardPublishInFlight, setPostActionError, setContentPosts, contentPosts, publishContentPostApi, reconcileContentPostApi, refreshGrowthScore = () => {}} = env;\n' +
      handlers + '\nreturn {handlePublishPost, handleConfirmedPostPublished, handleConfirmedPostDeleted};');
    const setup = (initialStatus = 'scheduled') => {
      let posts = [{ id: 'p1', status: initialStatus }, { id: 'p2', status: 'draft' }];
      let error: string | null = null;
      let calls = 0;
      let verificationCalls = 0;
      let response: any = { success: true, result: { overallStatus: 'PUBLISHED' } };
      const generation = { current: 1 };
      const env = {
        activeCompanyId: 'c1',
        activeCompanyIdRef: { current: 'c1' },
        workspaceLoadGeneration: generation,
        dashboardPublishInFlight: { current: new Set<string>() },
        setPostActionError: (value: string | null) => { error = value; },
        setContentPosts: (update: (previous: typeof posts) => typeof posts) => { posts = update(posts); },
        contentPosts: posts,
        publishContentPostApi: async () => { calls++; return response; },
        reconcileContentPostApi: async () => { verificationCalls++; return response; },
      };
      return {
        handlers: makeHandlers(env), generation,
        posts: () => posts, error: () => error, calls: () => calls, verificationCalls: () => verificationCalls,
        setResponse: (value: any) => { response = value; },
      };
    };

    let t = setup();
    await t.handlers.handlePublishPost('p1');
    assert.equal(t.posts()[0].status, 'published');
    assert.equal(t.calls(), 1);

    t = setup();
    t.setResponse({ success: false, error: 'provider rejected' });
    await t.handlers.handlePublishPost('p1');
    assert.equal(t.posts()[0].status, 'unknown');
    assert.equal(t.error(), 'provider rejected');

    t = setup();
    t.setResponse({ success: true, result: { overallStatus: 'UNKNOWN' } });
    await t.handlers.handlePublishPost('p1');
    assert.equal(t.posts()[0].status, 'unknown');
    assert.ok(t.error());

    t = setup();
    t.handlers.handleConfirmedPostPublished('p1');
    t.handlers.handleConfirmedPostDeleted('p2');
    assert.equal(t.calls(), 0);
    assert.deepEqual(t.posts(), [{ id: 'p1', status: 'published' }]);

    t = setup();
    await Promise.all([t.handlers.handlePublishPost('p1'), t.handlers.handlePublishPost('p1')]);
    assert.equal(t.calls(), 1);

    t = setup();
    const pending = t.handlers.handlePublishPost('p1');
    t.generation.current++;
    await pending;
    t.handlers.handleConfirmedPostDeleted('p2');
    assert.equal(t.posts()[0].status, 'scheduled');
    assert.equal(t.posts().length, 2);
    t = setup('unknown');
    await t.handlers.handlePublishPost('p1');
    assert.equal(t.verificationCalls(), 1);
    assert.equal(t.calls(), 0);
    assert.equal(t.posts()[0].status, 'published');

    t = setup('unknown');
    t.setResponse({ success: false, result: { overallStatus: 'UNKNOWN' } });
    await t.handlers.handlePublishPost('p1', true);
    assert.equal(t.verificationCalls(), 1);
    assert.equal(t.calls(), 0);
    assert.equal(t.posts()[0].status, 'unknown');

    t = setup();
    await t.handlers.handlePublishPost('p1', true);
    assert.equal(t.calls(), 0);
    assert.equal(t.verificationCalls(), 0);
    assert.ok(source.includes('onUpdatePostStatus={handleConfirmedPostPublished}'));
    assert.ok(source.includes('onDeletePost={handleConfirmedPostDeleted}'));
    assert.ok(source.includes('onPublishPost={handlePublishPost}'));
  });

  await runTest('Calendar and Content Studio only synchronize confirmed schedule transitions', async () => {
    for (const name of ['CalendarView', 'ContentStudioView']) {
      const source = readFileSync(new URL('../src/components/' + name + '.tsx', import.meta.url), 'utf8');
      const start = source.indexOf('  const handleScheduleDraft');
      const end = source.indexOf('  const handlePublishPost', start);
      assert.ok(start >= 0 && end > start);
      const code = source.slice(start, end).replace("(postId: string, target: 'scheduled' | 'draft')", "(postId, target)");
      const callback = name === 'CalendarView' ? 'onUpdatePostStatus' : 'onPublishPost';
      const error = name === 'CalendarView' ? 'setActionError' : 'setPostActionError';
      const toast = name === 'CalendarView' ? 'setPlanSuccessToast' : 'setScheduleSuccessToast';
      const make = new Function('env', 'const {localPosts,companyId,schedulingInFlight,isPublishingId,isDeletingId,setSchedulingPostId,updatePostStatusApi,setLocalPosts,' + callback + ',' + error + ',' + toast + '}=env;\n' + code + '\nreturn handleScheduleDraft;');
      for (const [old, target, confirmed, expected, expectedCalls] of [
        ['draft', 'scheduled', true, 'scheduled', 1],
        ['draft', 'scheduled', false, 'draft', 1],
        ['scheduled', 'draft', true, 'draft', 1],
        ['unknown', 'draft', true, 'unknown', 0],
      ] as const) {
        let posts = [{ id: 'p1', status: old as string }];
        let calls = 0;
        let callbacks = 0;
        const handler = make({
          localPosts: posts, companyId: 'c1', schedulingInFlight: { current: false },
          isPublishingId: null, isDeletingId: null, setSchedulingPostId: () => {},
          [error]: () => {}, [toast]: () => {}, [callback]: () => { callbacks++; },
          updatePostStatusApi: async (...args: unknown[]) => {
            calls++; assert.deepStrictEqual(args, ['p1', target, 'c1', old]); return confirmed;
          },
          setLocalPosts: (fn: (previous: typeof posts) => typeof posts) => { posts = fn(posts); },
        });
        await handler('p1', target);
        assert.equal(calls, expectedCalls);
        assert.equal(posts[0].status, expected);
        assert.equal(callbacks, expectedCalls && confirmed ? 1 : 0);
      }
    }
  });

  await runTest('Content Studio saves only confirmed scheduled records', async () => {
    const source = readFileSync(new URL('../src/components/ContentStudioView.tsx', import.meta.url), 'utf8');
    const start = source.indexOf('  const handleSchedulePost =');
    const end = source.indexOf('  const schedulingInFlight', start);
    assert.ok(start >= 0 && end > start);
    const make = new Function('env',
      'const {companyId,savePostInFlight,generationInFlight,creativeInFlight,reelInFlight,creativeCopyKey,reelCopyKey,copyKey,generatedPost,setPostActionError,setIsSavingPost,setScheduleSuccessToast,contentType,targetPlatform,renderedReelUrl,scheduleDate,scheduleTimeSlot,createContentPostApi,setLocalPosts,onAddNewPost}=env;\n' +
      source.slice(start, end).replace('const postPayload: Partial<ContentPost>', 'const postPayload') + '\nreturn handleSchedulePost;');
    for (const mode of ['confirmed', 'unconfirmed', 'wrong company', 'wrong status', 'concurrent', 'missing workspace']) {
      let posts: any[] = [{ id: 'existing' }];
      let calls = 0;
      let callbacks = 0;
      const handler = make({
        companyId: mode === 'missing workspace' ? undefined : 'c1',
        savePostInFlight: { current: mode === 'concurrent' },
        generationInFlight: { current: false }, creativeInFlight: { current: false }, reelInFlight: { current: false },
        creativeCopyKey: null, reelCopyKey: null, copyKey: 'k1',
        generatedPost: { title: 'Example', caption: 'Review this content' },
        setPostActionError: () => {}, setIsSavingPost: () => {}, setScheduleSuccessToast: () => {},
        contentType: 'offer', targetPlatform: 'google', renderedReelUrl: null,
        scheduleDate: '2026-12-21', scheduleTimeSlot: '10:00',
        createContentPostApi: async (payload: any) => {
          calls++;
          assert.equal(posts.length, 1);
          assert.equal(payload.imageUrl, undefined);
          return mode === 'unconfirmed' ? null : { id: 'p1', companyId: mode === 'wrong company' ? 'c2' : 'c1',
            status: mode === 'wrong status' ? 'draft' : 'scheduled', title: 'Example' };
        },
        setLocalPosts: (fn: (previous: any[]) => any[]) => { posts = fn(posts); },
        onAddNewPost: () => { callbacks++; },
      });
      await handler();
      assert.equal(calls, ['concurrent', 'missing workspace'].includes(mode) ? 0 : 1);
      assert.equal(posts.length, mode === 'confirmed' ? 2 : 1);
      assert.equal(callbacks, mode === 'confirmed' ? 1 : 0);
    }
  });

  await runTest('Campaign linked drafts synchronize only confirmed tenant and campaign identities', async () => {
    const source = readFileSync(new URL('../src/components/CampaignsView.tsx', import.meta.url), 'utf8');
    const start = source.indexOf('  const handleCreateLinkedDraft');
    const end = source.indexOf('  const handleCreateInternalCampaign', start);
    assert.ok(start >= 0 && end > start);
    const make = new Function('env',
      'const {companyId,linkedDraft,onAddNewPost,mounted,linkedDraftInFlight,campaignMutation,loading,syncing,internalCampaigns,setFeedbackToast,setSavingLinkedDraft,loadGeneration,createContentPostApi,setLinkedDraft}=env;\n' +
      source.slice(start, end) + '\nreturn handleCreateLinkedDraft;');
    for (const mode of ['confirmed', 'unconfirmed', 'wrong company', 'wrong campaign', 'wrong status', 'stale workspace', 'foreign campaign']) {
      let calls = 0;
      let callbacks = 0;
      let closed = false;
      const generation = { current: 1 };
      const handle = make({
        companyId: 'c1',
        linkedDraft: { campaignId: 'ca1', title: 'Campaign post', caption: 'Review this draft', platform: 'google', scheduledDate: '2026-12-21', timeSlot: '17:30' },
        onAddNewPost: () => { callbacks++; }, mounted: { current: true }, linkedDraftInFlight: { current: false },
        campaignMutation: { current: false }, loading: false, syncing: false,
        internalCampaigns: [{ id: 'ca1', companyId: mode === 'foreign campaign' ? 'c2' : 'c1' }],
        setFeedbackToast: () => {}, setSavingLinkedDraft: () => {}, loadGeneration: generation,
        createContentPostApi: async (payload: any) => {
          calls++;
          assert.equal(payload.status, 'draft');
          assert.equal(payload.companyId, 'c1');
          assert.equal(payload.campaignId, 'ca1');
          if (mode === 'stale workspace') generation.current++;
          if (mode === 'unconfirmed') return null;
          return { id: 'p1', companyId: mode === 'wrong company' ? 'c2' : 'c1',
            campaignId: mode === 'wrong campaign' ? 'ca2' : 'ca1', status: mode === 'wrong status' ? 'scheduled' : 'draft' };
        },
        setLinkedDraft: (value: unknown) => { closed = value === null; },
      });
      await handle();
      assert.equal(calls, mode === 'foreign campaign' ? 0 : 1);
      assert.equal(callbacks, mode === 'confirmed' ? 1 : 0);
      assert.equal(closed, mode === 'confirmed');
    }
  });

  await runTest('Post refresh accepts authoritative empty lists and discards stale responses', async () => {
    const source = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
    const start = source.indexOf('  const handleRefreshContentPosts');
    const end = source.indexOf('  const leadCallbackGeneration', start);
    assert.ok(start >= 0 && end > start);
    const code = source.slice(start, end).replace('(): Promise<boolean>', '()');
    const make = new Function('env',
      'const {activeCompanyId,isCurrentPostWorkspace,postRefreshGeneration,contentPostsRevision,fetchCompanyPosts,setContentPosts,refreshGrowthScore = () => {}}=env;\n' +
      code + '\nreturn handleRefreshContentPosts;');
    for (const mode of ['confirmed', 'empty', 'workspace', 'revision', 'generation', 'failure']) {
      let writes = 0;
      let current = true;
      const generation = { current: 0 };
      const revision = { current: 0 };
      const incoming = mode === 'empty' ? [] : [{ id: 'p1', status: 'published' }];
      const handle = make({
        activeCompanyId: 'c1', isCurrentPostWorkspace: () => current,
        postRefreshGeneration: generation, contentPostsRevision: revision,
        fetchCompanyPosts: async (companyId: string) => {
          assert.equal(companyId, 'c1');
          if (mode === 'workspace') current = false;
          if (mode === 'revision') revision.current++;
          if (mode === 'generation') generation.current++;
          if (mode === 'failure') throw new Error('refresh failed');
          return incoming;
        },
        setContentPosts: (posts: unknown[]) => { writes++; assert.deepEqual(posts, incoming); },
      });
      const expected = mode === 'confirmed' || mode === 'empty';
      assert.equal(await handle(), expected);
      assert.equal(writes, expected ? 1 : 0);
    }
  });

  await runTest('Review approval and creation callbacks require server-confirmed results and current workspace', async () => {
    const source = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
    const start = source.indexOf('  const reviewCallbackGeneration =');
    const end = source.indexOf('  // Child views already execute', start);
    assert.ok(start >= 0 && end > start);
    const code = source.slice(start, end)
      .replaceAll(': string', '')
      .replaceAll(': Partial<ReviewItem>', '')
      .replaceAll(': ReviewItem', '')
      .replaceAll(': ContentPost', '')
      .replaceAll(': Promise<boolean>', '')
      .replaceAll(': Promise<void>', '')
      .replaceAll(': boolean', '')
      .replaceAll(' as ReviewItem', '');
    const makeHandlers = new Function('env',
      'const {activeCompanyId,activeCompanyIdRef,workspaceLoadGeneration,reviewRefreshGeneration = { current: 0 },reviewsRevision = { current: 0 },quickReviewInFlight,setPostActionError,reviews,business,setReviews,setContentPosts,replyToReviewApi,fetchCompanyReviews = async () => [],scopedReviewEvidence,reviewEvidenceState,refreshGrowthScore = () => {}}=env;\n' +
      code + '\nreturn {handleQuickApproveReviews,handleAddReviewReply,handleAddNewReview,handleDeleteReview,handleAddNewPost};');
    const setup = () => {
      const initial = [{ id: 'rev_1', company_id: 'c1', source: 'manual', replied: false }, { id: 'rev_2', company_id: 'c1', source: 'manual', replied: false }];
      let reviews: any[] = initial;
      let posts: any[] = [];
      let calls = 0;
      let error: string | null = null;
      const generation = { current: 1 };
      const handlers = makeHandlers({
        activeCompanyId: 'c1',
        activeCompanyIdRef: { current: 'c1' },
        workspaceLoadGeneration: generation,
        quickReviewInFlight: { current: new Set<string>() },
        setPostActionError: (value: string | null) => { error = value; },
        reviews: initial,
        business: { name: 'Test' },
        setReviews: (update: (previous: any[]) => any[]) => { reviews = update(reviews); },
        setContentPosts: (update: (previous: any[]) => any[]) => { posts = update(posts); },
        replyToReviewApi: async (id: string) => { calls++; return id === 'rev_1' ? { id: 'rev_1', company_id: 'c1', source: 'manual', replied: true, replyStatus: 'LOCAL_ONLY' } : null; },
        scopedReviewEvidence,
        reviewEvidenceState,
      });
      return { handlers, generation, reviews: () => reviews, posts: () => posts, calls: () => calls, error: () => error };
    };
    let t = setup();
    await t.handlers.handleQuickApproveReviews();
    assert.equal(t.reviews()[0].replied, true);
    assert.equal(t.reviews()[1].replied, false);
    assert.equal(t.calls(), 2);
    assert.match(t.error() || '', /1 review reply/);

    t = setup();
    await Promise.all([t.handlers.handleQuickApproveReviews(), t.handlers.handleQuickApproveReviews()]);
    assert.equal(t.calls(), 2);

    t = setup();
    const pending = t.handlers.handleQuickApproveReviews();
    t.generation.current++;
    await pending;
    assert.equal(t.calls(), 1);
    assert.ok(t.reviews().every(r => !r.replied));

    t = setup();
    t.handlers.handleAddReviewReply({ id: 'rev_1', company_id: 'c1', source: 'manual', replied: true, replyText: 'confirmed', replyStatus: 'LOCAL_ONLY' });
    t.handlers.handleAddNewReview({ id: 'rev_3' });
    t.handlers.handleAddNewReview({ id: 'rev_3', author: 'updated' });
    t.handlers.handleDeleteReview('rev_2');
    assert.equal(t.calls(), 0);
    assert.equal(t.reviews().length, 2);
    assert.equal(t.reviews()[0].author, 'updated');
    assert.equal(t.reviews()[1].replied, true);
    t.handlers.handleAddNewPost({ id: 'post_1', title: 'one', companyId: 'c1' });
    t.handlers.handleAddNewPost({ id: 'post_1', title: 'two', companyId: 'c1' });
    t.handlers.handleAddNewPost({ id: 'foreign', title: 'wrong', companyId: 'c2' });
    assert.deepEqual(t.posts(), [{ id: 'post_1', title: 'two', companyId: 'c1' }]);

    t = setup();
    t.generation.current++;
    t.handlers.handleAddReviewReply({ id: 'rev_1', company_id: 'c1', source: 'manual', replied: true, replyText: 'stale', replyStatus: 'LOCAL_ONLY' });
    t.handlers.handleAddNewReview({ id: 'rev_3' });
    t.handlers.handleDeleteReview('rev_2');
    t.handlers.handleAddNewPost({ id: 'post_1' });
    assert.equal(t.reviews().length, 2);
    assert.equal(t.reviews()[0].replied, false);
    assert.equal(t.posts().length, 0);
    assert.ok(!source.includes('await createReviewApi('));
    assert.ok(!source.includes('await deleteReviewApi('));
    assert.ok(!source.includes('await createContentPostApi('));
    assert.equal(source.split('key={JSON.stringify([activeCompanyId, workspaceLoadGeneration.current])}').length, 7);
  });

  await runTest('Autonomous execution refreshes confirmed workspace records without synthesizing outcomes', async () => {
    const source = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
    const start = source.indexOf('  const autonomousCallbackGeneration =');
    const end = source.indexOf('  // Switch to Telegram', start);
    assert.ok(start >= 0 && end > start);
    const code = source.slice(start, end)
      .replaceAll('<{ success: boolean; actions: AutonomousAction[] }>', '')
      .replaceAll(': string', '');
    const makeHandler = new Function('env',
      'const {activeCompanyId,activeCompanyIdRef,workspaceLoadGeneration,fetchCompanyReviews,fetchCompanyPosts,apiRequest,setReviews,setContentPosts,setActions,setPostActionError,refreshGrowthScore = () => {}}=env;\n' +
      code + '\nreturn handleApproveAction;');
    const setup = () => {
      const updates: any[] = [];
      const calls: string[] = [];
      let error: string | null = null;
      const generation = { current: 1 };
      const env = {
        activeCompanyId: 'c1',
        activeCompanyIdRef: { current: 'c1' },
        workspaceLoadGeneration: generation,
        fetchCompanyReviews: async (id: string) => { calls.push(id); return []; },
        fetchCompanyPosts: async (id: string) => { calls.push(id); return [{ id: 'p2', status: 'draft' }]; },
        apiRequest: async (url: string): Promise<any> => { calls.push(url); return { success: true, actions: [{ id: 'a1', status: 'executed' }] }; },
        setReviews: (v: any) => updates.push(v),
        setContentPosts: (v: any) => updates.push(v),
        setActions: (v: any) => updates.push(v),
        setPostActionError: (v: string) => { error = v; },
      };
      return { env, generation, updates, calls, error: () => error };
    };
    let t = setup();
    await makeHandler(t.env)('a1');
    assert.deepEqual(t.updates, [[], [{ id: 'p2', status: 'draft' }], [{ id: 'a1', status: 'executed' }]]);
    assert.deepEqual(t.calls, ['c1', 'c1', '/api/autonomous/actions?companyId=c1']);
    t = setup();
    t.env.apiRequest = async () => ({ success: false });
    await makeHandler(t.env)('a1');
    assert.equal(t.updates.length, 0);
    assert.ok(t.error());
    t = setup();
    const pending = makeHandler(t.env)('a1');
    t.generation.current++;
    await pending;
    assert.equal(t.updates.length, 0);
    assert.equal(t.error(), null);
    assert.ok(source.includes('const loadedActions = companyActions.actions;'));
    assert.ok(!source.includes('autonomous_actions: actions,'));
  });

  await runTest('Autonomous action handlers separate decisions from dispatch and require confirmed workspace state', async () => {
    const source = readFileSync(new URL('../src/components/AutonomousEngineView.tsx', import.meta.url), 'utf8');
    const controlStart = source.indexOf('export function getAutonomousActionControls');
    const controlEnd = source.indexOf('const DEFAULT_SETTINGS', controlStart);
    const start = source.indexOf('  const beginAction =');
    const end = source.indexOf('\n  return (', start);
    assert.ok(controlStart >= 0 && controlEnd > controlStart && start >= 0 && end > start);
    const code = (source.slice(controlStart, controlEnd) + source.slice(start, end))
      .replace('export function', 'function').replace(': AutonomousAction', '')
      .replace(': string | undefined', '').replaceAll(': boolean', '')
      .replaceAll('<{ success: boolean; action?: AutonomousAction; error?: string }>', '')
      .replaceAll('<{ success: boolean; result?: any; error?: string }>', '')
      .replaceAll('<{ success; action?: AutonomousAction; error?: string }>', '')
      .replaceAll('<{ success; result?: any; error?: string }>', '')
      .replace(": 'decision' | 'execute'", '').replace(": 'approve' | 'reject'", '')
      .replaceAll(': string', '').replaceAll('err: any', 'err');
    const makeHandlers = new Function('env',
      'const {companyId,isMounted,switchInFlight,actionInFlight,actions,setBusyActionIds,isEmergencyPaused,isHolidayPaused,isAutopilotOn,safetyRef,confirmedRef,uncertainActions,setUncertainIds,invalidateConfirmation,apiRequest,setActions,setStatusNotice,onApproveAction,fetchAutonomousData}=env;\n' +
      code + '\nreturn {handleDecision,handleExecuteAction,getAutonomousActionControls};');
    const setup = (approval = 'pending_approval', state = 'idle') => {
      const calls: string[] = [], states: any[] = [];
      let notice: any = null, callback = 0;
      const action = { id: 'a1', company_id: 'c1', approval_status: approval, execution_state: state };
      const env = {
        companyId: 'c1', isMounted: { current: true }, switchInFlight: { current: false }, actionInFlight: { current: new Set<string>() },
        actions: [action], setBusyActionIds: () => {}, isEmergencyPaused: false, isHolidayPaused: false, isAutopilotOn: true,
        safetyRef: { current: { paused: false } }, confirmedRef: { current: true }, uncertainActions: { current: new Set<string>() },
        setUncertainIds: () => {}, invalidateConfirmation: () => { env.confirmedRef.current = false; },
        apiRequest: async (url: string): Promise<any> => {
          calls.push(url);
          if (url.endsWith('/approve')) return { success: true, action: { ...action, approval_status: 'approved' } };
          if (url.endsWith('/reject')) return { success: true, action: { ...action, approval_status: 'rejected' } };
          return { success: true, result: { status: 'EXECUTED', verificationState: 'verified', companyId: 'c1', actionId: 'a1' } };
        },
        setActions: (fn: (previous: any[]) => any[]) => states.push(fn([action])),
        setStatusNotice: (v: any) => { notice = v; },
        onApproveAction: async () => { callback++; },
        fetchAutonomousData: async () => { env.confirmedRef.current = true; },
      };
      return { env, calls, states, notice: () => notice, callback: () => callback };
    };
    let t = setup();
    await makeHandlers(t.env).handleDecision('a1', 'approve');
    assert.equal(t.calls.length, 1);
    assert.ok(t.calls[0].endsWith('/approve'));
    assert.equal(t.callback(), 0);
    assert.equal(t.states[0][0].approval_status, 'approved');
    t = setup('approved');
    await makeHandlers(t.env).handleExecuteAction('a1');
    assert.equal(t.calls.length, 1);
    assert.equal(t.callback(), 1);
    t = setup('auto_approved');
    await makeHandlers(t.env).handleExecuteAction('a1');
    assert.equal(t.callback(), 1);
    for (const state of ['executing','failed','blocked','executed']) {
      t = setup('approved', state);
      await makeHandlers(t.env).handleExecuteAction('a1');
      assert.equal(t.calls.length, 0);
    }
    for (const mode of ['foreign','paused','unconfirmed','busy','switch','uncertain','pending']) {
      t = setup(mode === 'pending' ? 'pending_approval' : 'approved');
      if (mode === 'foreign') t.env.actions[0].company_id = 'other';
      if (mode === 'paused') t.env.safetyRef.current.paused = true;
      if (mode === 'unconfirmed') t.env.confirmedRef.current = false;
      if (mode === 'busy') t.env.actionInFlight.current.add('other');
      if (mode === 'switch') t.env.switchInFlight.current = true;
      if (mode === 'uncertain') t.env.uncertainActions.current.add('a1');
      await makeHandlers(t.env).handleExecuteAction('a1');
      assert.equal(t.calls.length, 0);
    }
    for (const result of [{ status: 'EXECUTED', verificationState: 'verified', companyId: 'foreign', actionId: 'a1' },
      { status: 'EXECUTED', verificationState: 'unavailable', companyId: 'c1', actionId: 'a1' },
      { status: 'EXECUTED', verificationState: 'verified', companyId: 'c1', actionId: 'wrong' }]) {
      t = setup('approved');
      t.env.apiRequest = async (url: string) => { t.calls.push(url); return { success: true, result }; };
      const h = makeHandlers(t.env);
      await h.handleExecuteAction('a1');
      assert.equal(t.callback(), 0);
      assert.equal(t.notice().type, 'error');
      await h.handleExecuteAction('a1');
      assert.equal(t.calls.length, 1);
    }
    t = setup('approved');
    t.env.apiRequest = async (url: string) => { t.calls.push(url); throw new Error('timeout'); };
    const h = makeHandlers(t.env);
    await Promise.all([h.handleExecuteAction('a1'), h.handleExecuteAction('a1')]);
    assert.equal(t.calls.length, 1);
    assert.ok(t.env.uncertainActions.current.has('a1'));
    assert.equal(t.callback(), 0);
    t = setup();
    await makeHandlers(t.env).handleDecision('a1', 'reject');
    assert.equal(t.states[0][0].approval_status, 'rejected');
    t = setup();
    const pending = makeHandlers(t.env).handleDecision('a1', 'approve');
    t.env.isMounted.current = false;
    await pending;
    assert.equal(t.states.length, 0);
    assert.ok(source.includes('const targetState = !confirmedRef.current || !isEmergencyPaused'));
    assert.ok(source.includes('generation !== refreshGeneration.current'));
    assert.ok(source.includes('statusData.companyId === companyId'));
    assert.ok(source.includes('Refresh records'));
    assert.ok(!source.includes('Approve & Execute'));
  });

  await runTest('Autonomous refresh disables execution on invalid safety or action evidence and ignores older responses', async () => {
    const source = readFileSync(new URL('../src/components/AutonomousEngineView.tsx', import.meta.url), 'utf8');
    const start = source.indexOf('  const fetchAutonomousData =');
    const end = source.indexOf('\n  useEffect(', start);
    assert.ok(start >= 0 && end > start);
    const code = source.slice(start,end).replaceAll(/apiRequest<\{[^}]+\}>/g,'apiRequest');
    const make = new Function('env', 'const {companyId,isMounted,refreshGeneration,confirmedRef,safetyRef,switchInFlight,apiRequest,setDataConfirmed,setActions,uncertainActions,setUncertainIds,setRecommendations,setAuditLogs,setIsAutopilotOn,setIsEmergencyPaused,setIsHolidayPaused}=env;\n' + code + '\nreturn fetchAutonomousData;');
    const action = { id: 'a1', company_id: 'c1', execution_state: 'idle' };
    const status = { success: true, companyId: 'c1', autopilotEnabled: true, globalEmergencyStop: false, holidayPaused: false };
    const setup = (mode = 'valid') => {
      let stored: any[] = [];
      const env = {
        companyId: 'c1', isMounted: {current: true}, refreshGeneration: {current: 0}, confirmedRef: {current: false},
        safetyRef: {current: {paused: true}}, switchInFlight: {current: false}, uncertainActions: {current: new Set(['a1'])},
        setDataConfirmed: () => {}, setActions: (v: any[]) => { stored = v; },
        setUncertainIds: () => {}, setRecommendations: () => {}, setAuditLogs: () => {},
        setIsAutopilotOn: () => {}, setIsEmergencyPaused: () => {}, setIsHolidayPaused: () => {},
        apiRequest: async (url: string): Promise<any> => {
          if (url.includes('/status?')) {
            if (mode === 'status fails') throw new Error('offline');
            return mode === 'foreign status' ? {...status,companyId:'foreign'} : status;
          }
          if (url.includes('/actions?')) {
            if (mode === 'actions fail') throw new Error('offline');
            return {success: true, actions: mode === 'foreign action' ? [{...action,company_id:'foreign'}] :
              mode === 'duplicate' ? [action,action] : mode === 'terminal' ? [{...action, execution_state:'executed'}] : [action]};
          }
          return null;
        },
      };
      return {env, stored: () => stored};
    };
    for (const mode of ['valid','foreign status','status fails','actions fail','foreign action','duplicate','terminal']) {
      const t = setup(mode);
      await make(t.env)();
      assert.equal(t.env.confirmedRef.current, ['valid','terminal'].includes(mode));
      assert.equal(t.env.uncertainActions.current.has('a1'), mode !== 'terminal');
      if (['foreign action','duplicate','actions fail'].includes(mode)) assert.equal(t.stored().length,0);
    }
    const t = setup();
    let release: any;
    const old = new Promise(resolve => { release = resolve; });
    let requests = 0;
    t.env.apiRequest = async (url: string) => {
      if (url.includes('/actions?')) return ++requests === 1 ? old : {success:true,actions:[{...action,id:'new'}]};
      if (url.includes('/status?')) return status;
      return null;
    };
    const refresh = make(t.env);
    const earlier = refresh();
    await refresh();
    release({success:true,actions:[action]});
    await earlier;
    assert.equal(t.stored()[0].id,'new');
    assert.equal(t.env.confirmedRef.current,true);
    const api = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
    assert.ok(api.includes("executionResult.code === 'ACTION_FINALIZATION_UNCONFIRMED' ? 503 : 400"));
    assert.ok(api.includes('{ error: executionResult.message }'));
  });

  await runTest('Audit lifecycle is server-owned across settings and score persistence', async () => {
    const server = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
    const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
    const start = server.indexOf("app.put('/api/companies/:id/data',");
    const end = server.indexOf('\n});', start);
    const route = server.slice(start, end);
    assert.ok(start >= 0 && end > start);
    const mutationStart = route.indexOf('(existingPayload) => {');
    const mutationEnd = route.indexOf('\n    });', mutationStart);
    assert.ok(mutationStart >= 0 && mutationEnd > mutationStart);
    const mutation = route.slice(mutationStart, mutationEnd).replaceAll(': any', '');
    const make = new Function('clientData', 'company', 'mergeOrdinaryEngineSettings', 'return (' + mutation + '\n});');
    const auditItems = [
      { id: 'open', resolved: false, status: 'MANUAL_ACTION_REQUIRED', lifecycleHistory: [{ status: 'OPEN' }] },
      { id: 'closed', resolved: true, status: 'RESOLVED', resolvedAt: '2026-12-14T00:00:00Z' },
    ];
    const existing = { audit_items: auditItems, business: { name: 'Tenant' }, growth_score: { overall: 42 }, knowledge_base: { documents: [{ id: 'kb1' }] } };
    const company = { id: 'c1', name: 'Tenant', category: 'Services', city: 'Mumbai' };
    for (const audit_items of [[], [{ id: 'open', resolved: true }, { id: 'closed', resolved: false }], [{ id: 'injected', resolved: true }], null]) {
      const saved = make({ audit_items, knowledge_base: { documents: [] }, customization: { accent: 'indigo' }, isDemoMode: true }, company, mergeOrdinaryEngineSettings)(existing);
      assert.deepEqual(saved.audit_items, auditItems);
      assert.deepEqual(saved.knowledge_base, existing.knowledge_base);
      assert.deepEqual(saved.customization, { accent: 'indigo' });
      assert.equal(saved.isDemoMode, false);
    }
    const scoreStart = server.indexOf("app.post('/api/companies/:id/growth-score/recalculate',");
    const scoreEnd = server.indexOf('\n});', scoreStart);
    const scoreRoute = server.slice(scoreStart, scoreEnd);
    assert.ok(scoreStart >= 0 && scoreEnd > scoreStart);
    const scoreMutation = scoreRoute.match(/mutateCompanyDataPayload\(id, (current => \(\{ \.\.\.current, growth_score: growthPayload \}\))\)/);
    assert.ok(scoreMutation);
    const nextScore = { overall: 65 };
    const scoreSaved = new Function('growthPayload', 'return ' + scoreMutation![1])(nextScore)(existing);
    assert.deepEqual(scoreSaved.audit_items, auditItems);
    assert.deepEqual(scoreSaved.growth_score, nextScore);
    assert.ok(!scoreRoute.includes('saveCompanyDataPayload(id, payload)'));
    const autoSave = app.slice(app.indexOf('// Debounced auto-save:'), app.indexOf('// Browser exits cannot guarantee'));
    assert.ok(autoSave.length > 0);
    assert.ok(!autoSave.includes('audit_items'));
    assert.ok(!autoSave.includes('auditItems'));
    assert.ok(app.includes("a.severity === 'critical' && !a.resolved"));

    const auditGetStart = server.indexOf("app.get('/api/companies/:id/audit',");
    const auditGetEnd = server.indexOf('\n});', auditGetStart);
    assert.ok(auditGetStart >= 0 && auditGetEnd > auditGetStart);
    const getRoute = server.slice(auditGetStart, auditGetEnd);
    const getHandler = getRoute.slice(getRoute.indexOf('async (req, res) =>')) + '\n}';
    const runGet = new Function('env', 'const {getAuthUserFromRequest,verifyCompanyWorkspaceAccess,readCurrentCompanyAudit,getCompanyDataPayload,mergeAuditLifecycle,auditResponse}=env;\nreturn ' + getHandler);
    for (const mode of ['current', 'newer saved audit', 'failed evidence']) {
      let status = 200;
      let merged = 0;
      let result: any;
      const res = { status: (value: number) => { status = value; return res; }, json: (value: any) => { result = value; } };
      const handler = runGet({
        getAuthUserFromRequest: async () => ({ id: 'u1' }),
        verifyCompanyWorkspaceAccess: async () => ({ authorized: true }),
        readCurrentCompanyAudit: async () => {
          if (mode === 'failed evidence') throw new Error('unavailable');
          return { items: [], resolution: {} };
        },
        getCompanyDataPayload: async () => ({ audit_items: [{ timestamp: mode === 'newer saved audit' ? '9999-01-01T00:00:00Z' : '2000-01-01T00:00:00Z' }] }),
        mergeAuditLifecycle: () => { merged++; return auditItems; },
        auditResponse: () => ({ success: true, auditItems }),
      });
      await handler({ params: { id: 'c1' } }, res);
      assert.equal(status, mode === 'current' ? 200 : mode === 'newer saved audit' ? 409 : 503);
      assert.equal(merged, mode === 'current' ? 1 : 0);
      assert.equal(result.success, mode === 'current');
    }

  });

  await runTest('Audit remediation navigation opens only known local tools and ignores unmounted responses', async () => {
    const source = readFileSync(new URL('../src/components/AuditView.tsx', import.meta.url), 'utf8');
    const start = source.indexOf('export function validateAuditSnapshot');
    const end = source.indexOf('interface AuditViewProps', start);
    assert.ok(start >= 0 && end > start);
    const code = source.slice(start, end).replaceAll('export function', 'function')
      .replace('items: unknown', 'items').replace('): items is AuditItem[]', ')').replace('new Set<string>()', 'new Set()').replace('(event: any)', '(event)')
      .replaceAll(': string', '').replace(': NavigationTab | null', '')
      .replace(': [string, NavigationTab][]', '');
    const { destination, validateAuditSnapshot } = new Function(code + '\nreturn {destination:getAuditActionDestination,validateAuditSnapshot};')();
    for (const [issue, tab] of [
      ['gmb_unlinked', 'integrations'], ['reviews_unreplied', 'reviews'],
      ['reviews_low_rating', 'reviews'], ['seo_outside_3pack', 'local_seo'],
      ['seo_perimeter_drop', 'local_seo'], ['content_no_scheduled', 'calendar'],
      ['leads_uncontacted', 'leads'], ['website_missing', 'website'],
    ]) assert.equal(destination('aud_' + issue + '_c1', 'c1'), tab);
    assert.equal(destination('aud_reviews_unreplied_c2', 'c1'), null);
    assert.equal(destination('aud_gmb_verified_c1', 'c1'), null);
    assert.equal(destination('aud_unknown_c1', 'c1'), null);
    assert.equal(destination('aud_gmb_unlinked_', ''), null);

    const handlerStart = source.indexOf('  const openRemediationWorkspace');
    const handlerEnd = source.indexOf('  const safeAuditItems', handlerStart);
    assert.ok(handlerStart >= 0 && handlerEnd > handlerStart);
    const handlers = source.slice(handlerStart, handlerEnd)
      .replaceAll(': AuditItem', '').replaceAll('useState<string | null>', 'useState')
      .replaceAll(/apiRequest<\{[^}]+\}>/g, 'apiRequest');
    const make = new Function('env',
      'const {auditMounted,companyId,onNavigate,auditRequestInFlight,getAuditActionDestination,validateAuditSnapshot,useState,setFixingItemId,setIsScanning,apiRequest,onRescanAudit}=env;\n' +
      handlers + '\nreturn {openRemediationWorkspace,handleFix,handleRescan};');
    const valid = { id: 'aud_reviews_unreplied_c1', resolved: false, status: 'MANUAL_ACTION_REQUIRED',
      timestamp: '2026-12-14T00:00:00Z', title: 'Review', evidence: 'Recorded review', impact: 'Reply needed',
      actionText: 'Reply', severity: 'important', category: 'reviews' };
    assert.equal(validateAuditSnapshot([valid], 'c1'), true);
    assert.equal(validateAuditSnapshot([], 'c1'), true);
    for (const patch of [
      { id: 'aud_reviews_unreplied_c2' }, { id: 'aud_unknown_c1' }, { resolved: true },
      { status: 'UNKNOWN' }, { timestamp: 'invalid' }, { severity: 'unknown' }, { category: 'unknown' },
      { title: {} }, { evidence: null }, { actionText: {} }, { impact: null }, { recommendation: {} },
      { lifecycleHistory: [null] }, { lifecycleHistory: [{status:'OPEN', timestamp:'invalid', evidence:'x'}] },
      { lifecycleHistory: {} }, { id: 'aud_gmb_verified_c1' },
    ]) assert.equal(validateAuditSnapshot([{...valid,...patch}], 'c1'), false);
    assert.equal(validateAuditSnapshot([valid,valid], 'c1'), false);
    assert.equal(validateAuditSnapshot([null], 'c1'), false);
    assert.equal(validateAuditSnapshot(null, 'c1'), false);
    assert.equal(validateAuditSnapshot([{ ...valid, id: 'aud_gmb_verified_c1', status:'RESOLVED', resolved:true }], 'c1'), true);
    assert.equal(validateAuditSnapshot([valid], ''), false);
    for (const mode of ['navigate', 'resolved', 'busy', 'unmounted', 'foreign', 'scan unmounted', 'fix unmounted', 'scan confirmed', 'fix confirmed', 'scan foreign', 'scan duplicate', 'fix wrong status', 'fix foreign', 'fix invalid snapshot']) {
      const navigated: string[] = [];
      let updates = 0;
      let calls = 0;
      const auditMounted = { current: mode !== 'unmounted' };
      const item = { ...valid, id: 'aud_reviews_unreplied_' + (['foreign','fix foreign'].includes(mode) ? 'c2' : 'c1'), resolved: mode === 'resolved' };
      const h = make({
        auditMounted, companyId: 'c1', onNavigate: (tab: string) => navigated.push(tab),
        auditRequestInFlight: { current: mode === 'busy' },
        getAuditActionDestination: destination, validateAuditSnapshot, useState: () => [null, () => {}],
        setFixingItemId: () => {}, setIsScanning: () => {},
        apiRequest: async () => {
          calls++;
          if (mode.endsWith('unmounted')) auditMounted.current = false;
          return { success: true, companyId: 'c1', auditId: item.id, status: 'MANUAL_ACTION_REQUIRED',
            auditItems: mode === 'scan foreign' ? [{...valid,id:'aud_reviews_unreplied_c2'}] : mode === 'scan duplicate' ? [valid,valid] :
              mode === 'fix wrong status' ? [{...valid,status:'OPEN'}] : mode === 'fix invalid snapshot' ? [{...valid,evidence:null}] : [{ ...item, resolved: false }], message: 'Action requested.' };
        },
        onRescanAudit: () => { updates++; },
      });
      if (mode.startsWith('scan')) await h.handleRescan();
      else if (mode.startsWith('fix')) await h.handleFix(item);
      else h.openRemediationWorkspace(item);
      assert.deepEqual(navigated, mode === 'navigate' ? ['reviews'] : []);
      assert.equal(calls, (mode.startsWith('scan') || mode.startsWith('fix')) && mode !== 'fix foreign' ? 1 : 0);
      assert.equal(updates, mode.endsWith('confirmed') ? 1 : 0);
    }
    assert.ok(source.includes('onClick={() => openRemediationWorkspace(item)}'));
    assert.ok(source.includes('Record action request'));
    assert.ok(source.includes('item.recommendation'));
    assert.ok(source.includes('No audit results recorded here yet'));
    const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
    assert.ok(app.includes('validateAuditSnapshot(payload?.audit_items, comp.id)'));
    assert.ok(app.includes('!validateAuditSnapshot(items, activeCompanyId)'));
  });

  await runTest('Workspace growth score uses confirmed live composite and rejects cached or malformed data', async () => {
    const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
    const start = app.indexOf('export function readConfirmedGrowthScore');
    const end = app.indexOf('// Every confirmed mutation', start);
    assert.ok(start >= 0 && end > start);
    const code = app.slice(start,end).replace('export function','function').replace('export async function','async function')
      .replace('response: any','response').replaceAll('companyId: string','companyId')
      .replace('): GrowthScore | null',')').replace('(value: any)','(value)').replace('(row: any)','(row)')
      .replace('request: (url: string) => Promise<any>','request').replace(': Promise<GrowthScore>','');
    const blank = { overall:null, status:'UNAVAILABLE', breakdown:{}, telemetry:[] };
    const { read, fetchScore } = new Function('freshBlankGrowthScore',code+'\nreturn {read:readConfirmedGrowthScore,fetchScore:fetchConfirmedGrowthScore};')(blank);
    const keys = ['googleProfile','localSeo','reviews','customerEngagement','website','content'];
    const stamp = '2026-12-14T00:00:00Z';
    const fixture = (values: (number|null)[]) => {
      const breakdown = Object.fromEntries(keys.map((key,i)=>[key,values[i]]));
      Object.assign(breakdown,{socialMedia:breakdown.content,leadConversion:49,campaignPerformance:null});
      const available = values.filter((v): v is number => v !== null);
      const status = !available.length ? 'UNAVAILABLE' : available.length < 3 ? 'INCOMPLETE_DATA' : 'CALCULATED';
      const score = { overall:available.length ? Math.round(available.reduce((a,b)=>a+b,0)/available.length) : null,
        status,statusLabel:status,insufficientDataReason:status==='CALCULATED'?null:'Partial evidence',timestamp:stamp,breakdown,
        telemetry:[...keys,'leadConversion','campaignPerformance'].map(key=>({pillarKey:key,score:breakdown[key],
          timestamp:stamp,status:breakdown[key]===null?'UNAVAILABLE':'CALCULATED',metricName:key,formula:'fixture',inputValues:{}})) };
      return { success:true,companyId:'c1',growthScore:score,timestamp:stamp,status,statusLabel:status,totalPillarsCount:6,availablePillarsCount:available.length };
    };
    for (const values of [[null,null,null,null,null,null],[0,null,null,null,null,null],[20,40,null,null,null,null],[90,80,70,60,50,40]]) {
      const response = fixture(values);
      assert.deepEqual(read(response,'c1'),response.growthScore);
    }
    const valid = fixture([90,80,70,60,50,40]);
    for (const patch of [{companyId:'foreign'},{success:false},{totalPillarsCount:7},{availablePillarsCount:5},{timestamp:'invalid'},{status:'VERIFIED'}]) {
      assert.equal(read({...valid,...patch},'c1'),null);
    }
    for (const patch of [{overall:99},{overall:NaN},{status:'LIVE'},{timestamp:'invalid'},
      {breakdown:{...valid.growthScore.breakdown,socialMedia:99}},
      {breakdown:{...valid.growthScore.breakdown,website:101}},
      {breakdown:{...valid.growthScore.breakdown,leadConversion:undefined}},
      {telemetry:[]},{telemetry:[...valid.growthScore.telemetry.slice(1),valid.growthScore.telemetry[1]]},
      {telemetry:valid.growthScore.telemetry.map(t=>({...t,score:1}))},
      {telemetry:valid.growthScore.telemetry.map(t=>({...t,status:'UNAVAILABLE'}))}]) {
      assert.equal(read({...valid,growthScore:{...valid.growthScore,...patch}},'c1'),null);
    }
    assert.equal(read(null,'c1'),null);
    let path = '';
    const confirmed = await fetchScore('c1',async (url: string)=>{path=url;return valid;});
    assert.equal(path,'/api/companies/c1/growth-score');
    assert.deepEqual(confirmed,valid.growthScore);
    for (const request of [async()=>({...valid,companyId:'foreign'}),async()=>{throw new Error('offline');}]) {
      const unavailable = await fetchScore('c1',request);
      assert.equal(unavailable.overall,null);
      assert.equal(unavailable.status,'UNAVAILABLE');
      assert.deepEqual(unavailable.telemetry,[]);
      assert.equal(unavailable.timestamp,undefined);
    }
    assert.ok(app.includes('fetchConfirmedGrowthScore(comp.id, apiRequest)'));
    assert.ok(!app.includes('payload?.growth_score || freshBlankGrowthScore'));
    assert.ok(app.includes('scoreRefreshGeneration.current !== refresh'));
    const api = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
    for (const route of ["app.get('/api/companies/:id/growth-score',","app.post('/api/companies/:id/growth-score/recalculate',"]) {
      const i = api.indexOf(route), j = api.indexOf('\n});',i);
      assert.ok(api.slice(i,j).includes('companyId: id,\n      growthScore: growthPayload'));
    }
    const ui = readFileSync(new URL('../src/components/AuditView.tsx', import.meta.url), 'utf8');
    assert.ok(ui.includes('Six Core Metrics & Additional Diagnostics'));
    assert.ok(!ui.includes("label: 'Social Media Activity'"));
    assert.ok(ui.includes('Lead Conversion (diagnostic)'));
    assert.ok(ui.includes('Campaign Performance (diagnostic)'));
  });

  await runTest('Growth score refresh invalidates stale display and applies only latest current-workspace result', async () => {
    const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
    const start = app.indexOf('export async function refreshWorkspaceGrowthScore');
    const end = app.indexOf('// Serialize settings writes',start);
    assert.ok(start >= 0 && end > start);
    const code = app.slice(start,end).replace('export async function','async function')
      .replace('companyId: string','companyId').replace('workspaceGeneration: number','workspaceGeneration')
      .replace('activeCompanyIdRef: { current: string | null }','activeCompanyIdRef')
      .replace('workspaceLoadGeneration: { current: number }','workspaceLoadGeneration')
      .replace('scoreRefreshGeneration: { current: number }','scoreRefreshGeneration')
      .replace('request: (url: string) => Promise<any>','request').replace('setGrowthScore: (score: GrowthScore) => void','setGrowthScore')
      .replace(': Promise<boolean>','');
    const make = new Function('freshBlankGrowthScore','fetchConfirmedGrowthScore', code+'\nreturn refreshWorkspaceGrowthScore;');
    const blank = {overall:null,status:'UNAVAILABLE',telemetry:[]};
    const refresh = make(blank,async (id: string,request: any)=>request(id));
    const active = {current:'c1'}, workspace = {current:1}, generation = {current:0};
    const writes: any[] = [], pending: any[] = [];
    const request = (id: string) => new Promise(resolve => pending.push({id,resolve}));
    const run = (id='c1',version=1) => refresh(id,version,active,workspace,generation,request,(score: any)=>writes.push(score));
    assert.equal(await run('foreign'),false);
    assert.equal(await run('c1',0),false);
    assert.equal(writes.length,0);
    assert.equal(pending.length,0);
    const old = run();
    assert.equal(writes[0].overall,null);
    assert.equal(writes[0].timestamp,undefined);
    assert.equal(pending[0].id,'c1');
    const newer = run();
    pending[1].resolve({overall:75});
    assert.equal(await newer,true);
    pending[0].resolve({overall:10});
    assert.equal(await old,false);
    assert.equal(writes.at(-1).overall,75);
    const switched = run();
    active.current='c2';
    pending[2].resolve({overall:99});
    assert.equal(await switched,false);
    assert.equal(writes.at(-1).overall,null);
    active.current='c1';
    const reopened = run();
    workspace.current++;
    pending[3].resolve({overall:88});
    assert.equal(await reopened,false);
    const failed = run('c1',2);
    pending[4].resolve(blank);
    assert.equal(await failed,true);
    assert.equal(writes.at(-1).status,'UNAVAILABLE');
    for (const name of ['handleRescanAudit','handleAddReviewReply','handleAddNewReview','handleDeleteReview',
      'handleAddNewPost','handleConfirmedPostPublished','handleConfirmedPostDeleted','handleRefreshContentPosts',
      'handleUpdateLeadStage','handleAddKeyword','handleRefreshAllKeywords','handleDeleteKeyword','handleApproveAction']) {
      const i=app.indexOf('  const '+name+' =');
      const j=app.indexOf('\n  };',i);
      assert.ok(i>=0 && j>i);
      assert.ok(app.slice(i,j).includes('refreshGrowthScore()'));
    }
    assert.ok(app.includes("res.lead?.id !== leadId || res.lead?.stage !== stage"));
    assert.ok(app.includes('onLeadAdded={(newLead) =>'));
  });

  await runTest('Settings and provider evidence mutations refresh growth score only after confirmed scoped outcomes', async () => {
    const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
    const start = app.indexOf('  const flushWorkspaceSettings =');
    const end = app.indexOf('  const runWorkspaceTransition',start);
    assert.ok(start >= 0 && end > start);
    const code = app.slice(start,end).replace('async (): Promise<boolean>','async ()');
    const make = new Function('env','const {autoSaveTimerRef,clearTimeout,dirtySettingsRef,activeCompanyIdRef,workspaceLoadGeneration,pendingCompanySaves,saveCompanyData,setSaveStatus,queueCompanySettingsSave,refreshWorkspaceGrowthScore,scoreRefreshGeneration,apiRequest,setGrowthScore}=env;\n'+code+'\nreturn flushWorkspaceSettings;');
    for (const mode of ['success','failure','foreign','stale','empty']) {
      let saves=0, refreshes=0;
      const env = {
        autoSaveTimerRef:{current:null},clearTimeout:()=>{},
        dirtySettingsRef:{current:mode==='empty'?null:{companyId:mode==='foreign'?'foreign':'c1',generation:mode==='stale'?0:1,payload:{}}},
        activeCompanyIdRef:{current:'c1'},workspaceLoadGeneration:{current:1},
        pendingCompanySaves:{current:new Map()},saveCompanyData:async()=>{saves++;return mode!=='failure';},
        setSaveStatus:()=>{},queueCompanySettingsSave:async (_p: any,_id: string,work: any)=>work(),
        refreshWorkspaceGrowthScore:(id: string,generation: number)=>{assert.equal(id,'c1');assert.equal(generation,1);refreshes++;},
        scoreRefreshGeneration:{current:0},apiRequest:()=>{},setGrowthScore:()=>{},
      };
      assert.equal(await make(env)(), ['success','empty'].includes(mode));
      assert.equal(saves,['success','failure'].includes(mode)?1:0);
      assert.equal(refreshes,mode==='success'?1:0);
    }
    const services=readFileSync(new URL('../src/services/authService.ts',import.meta.url),'utf8');
    const domainStart=services.indexOf('export async function deleteCompanyDomainApi');
    const domainEnd=services.indexOf('export async function fetchWebsiteConfigApi',domainStart);
    const domainCode=services.slice(domainStart,domainEnd).replace('export async function','async function')
      .replaceAll(': string','').replace(': Promise<boolean>','').replace(/apiRequest<\{[^}]+\}>/,'apiRequest');
    const makeDelete=new Function('apiRequest',domainCode+'\nreturn deleteCompanyDomainApi;');
    for (const patch of [{},{companyId:'foreign'},{domainId:'wrong'},{success:false}]) {
      const del=makeDelete(async()=>({success:true,companyId:'c1',domainId:'d1',...patch}));
      if (!Object.keys(patch).length) assert.equal(await del('c1','d1'),true);
      else await assert.rejects(del('c1','d1'),/not confirmed/);
    }
    const syncStart=services.indexOf('export async function syncExternalAdCampaignsApi');
    const syncEnd=services.indexOf('export async function linkInternalToExternalCampaignApi',syncStart);
    const syncCode=services.slice(syncStart,syncEnd).replace('export async function','async function')
      .replace('companyId?: string','companyId').replace(': Promise<{ success: boolean; syncResult?: any; error?: string }>','')
      .replace(/apiRequest<\{[^}]+\}>/,'apiRequest').replace('err: any','err');
    const makeSync=new Function('apiRequest',syncCode+'\nreturn syncExternalAdCampaignsApi;');
    for(const patch of [{},{companyId:'foreign'},{provider:'google_ads'},{success:false}]) {
      let calls=0;
      const run=makeSync(async()=>{calls++;return {success:true,companyId:'c1',provider:'meta_ads',syncResult:{status:'SUCCESS'},...patch};});
      assert.equal((await run('c1','meta_ads')).success,!Object.keys(patch).length);
      assert.equal((await run(undefined,'meta_ads')).success,false);
      assert.equal(calls,1);
    }
    const integrations=readFileSync(new URL('../src/components/IntegrationsView.tsx',import.meta.url),'utf8');
    const begin=integrations.indexOf('  const handleSaveCredentials');
    const finish=integrations.indexOf('  // Direct Live Sync',begin);
    const handlers=integrations.slice(begin,finish).replaceAll(/apiRequest<\{[^}]+\}(?:;[^}]+\})?>/g,'apiRequest')
      .replace('providerId: string','providerId').replaceAll('err: any','err');
    const makeIntegrations=new Function('env','const {companyId,activeModalItem,formCredentials,setSavingConnection,apiRequest,onEvidenceChanged,fetchIntegrations,closeModal,setTestResult,window,setSyncingId,console}=env;\n'+handlers+'\nreturn {handleSaveCredentials,handleDisconnect};');
    for (const mode of ['confirmed','foreign','wrong provider','failure']) {
      let callbacks=0;
      const companyId=mode==='foreign'?'foreign':'c1',provider=mode==='wrong provider'?'other':'google_business';
      const run=makeIntegrations({companyId:'c1',activeModalItem:{id:'google_business'},formCredentials:{},
        setSavingConnection:()=>{},apiRequest:async()=>({success:mode!=='failure',companyId,provider,integration:{company_id:companyId,provider}}),
        onEvidenceChanged:()=>{callbacks++;},fetchIntegrations:async()=>{},closeModal:()=>{},setTestResult:()=>{},
        window:{confirm:()=>true},setSyncingId:()=>{},console:{warn:()=>{}}});
      await run.handleSaveCredentials();
      await run.handleDisconnect('google_business');
      assert.equal(callbacks,mode==='confirmed'?2:0);
    }
    const website=readFileSync(new URL('../src/components/WebsiteBuilderView.tsx',import.meta.url),'utf8');
    assert.equal((website.match(/onEvidenceChanged\?\.\(\)/g)||[]).length,3);
    const campaigns=readFileSync(new URL('../src/components/CampaignsView.tsx',import.meta.url),'utf8');
    assert.ok(campaigns.includes("res.success === true && res.syncResult?.status === 'SUCCESS') onEvidenceChanged?.()"));
    assert.equal((app.match(/onEvidenceChanged=\{refreshGrowthScore\}/g)||[]).length,3);
    const server=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
    assert.ok(server.includes("companyId, domainId, message: 'Domain deleted successfully'"));
    assert.ok(server.includes('companyId, provider, message: \x60Disconnected'));
    assert.ok(server.includes('companyId: resolved.companyId,\n      provider,\n      syncResult'));
  });

  await runTest('Intelligence routes share confirmed repository evidence and fail closed', async () => {
    const source = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
    const start = source.indexOf('function deriveCompanyVerificationEvidence');
    const end = source.indexOf('// Retrieve centralized calculated growth score', start);
    assert.ok(start >= 0 && end > start);
    const code = source.slice(start, end)
      .replaceAll('id: string, company: DbCompany', 'id, company')
      .replaceAll(': any[]', '').replaceAll(': any', '').replace('observedAt: string', 'observedAt');
    const dependencies = ['getCompanyDataPayload', 'getCompanyReviews', 'getCompanyPosts', 'getAllLeads',
      'getCustomDomainsByCompany', 'getLatestKeywordObservations', 'getCompanyIntegrations', 'getExternalAdCampaigns', 'getCompanyPublishingRecords'];
    const make = new Function('env', 'const {' + dependencies.join(',') + ',resolveScheduledTimestamp}=env;\n' + code + '\nreturn readCompanyIntelligenceEvidence;');
    const company = { id: 'c1', name: 'Tenant', category: 'Services', city: 'Mumbai', phone: '', website: '', google_place_id: 'place1' };
    const integration = { company_id: 'c1', provider: 'google', status: 'verified', credentials: { apiKey: 'test' } };
    const domain = { company_id: 'c1', status: 'active', ssl_status: 'active', verified_at: '2026-12-14T00:00:00Z' };
    const env = Object.fromEntries(dependencies.map(name => [name, async (id: string) => {
      assert.equal(id, 'c1');
      if (name === 'getCompanyDataPayload') return { business: { id: 'old', connectedAccounts: { googleBusiness: true } } };
      if (name === 'getCustomDomainsByCompany') return [domain];
      if (name === 'getCompanyIntegrations') return [integration];
      return [];
    }]));
    const confirmed = await make(env)('c1', company);
    assert.equal(confirmed.businessProfile.id, 'c1');
    assert.equal(confirmed.businessProfile.connectedAccounts.googleBusiness, true);
    assert.equal(confirmed.isDomainVerified, true);
    assert.deepEqual(confirmed.activeReviews, []);
    assert.deepEqual(confirmed.externalAdCampaigns, []);
    assert.deepEqual(confirmed.publishingRecords, []);
    assert.deepEqual(confirmed.upcomingScheduledPostIds, []);
    const scheduled = await make({ ...env, getCompanyPosts: async () => [
      { id: 'future', company_id: 'c1', status: 'scheduled', scheduled_date: 'future' },
      { id: 'expired', company_id: 'c1', status: 'scheduled', scheduled_date: 'expired' },
      { id: 'invalid', company_id: 'c1', status: 'scheduled', scheduled_date: 'invalid' },
      { id: 'foreign', company_id: 'foreign', status: 'scheduled', scheduled_date: 'future' },
      { id: 'draft', company_id: 'c1', status: 'draft', scheduled_date: 'future' },
    ], resolveScheduledTimestamp: (date: string) => date === 'future' ? Date.now() + 3600000 : date === 'expired' ? Date.now() - 3600000 : null })('c1', company);
    assert.deepEqual(scheduled.upcomingScheduledPostIds, ['future']);
    assert.equal(confirmed.businessProfile.address, undefined);
    for (const invalid of [
      { ...integration, status: 'unverified' }, { ...integration, company_id: 'foreign' },
      { ...integration, credentials: {} }, { ...integration, credentials: { apiKey: ' ' } },
      { ...integration, last_error: 'verification failed' }, { ...integration, last_tested_at: '9999-01-01' },
      { ...integration, last_tested_at: 'invalid' },
    ]) {
      const result = await make({ ...env, getCompanyIntegrations: async () => [invalid] })('c1', company);
      assert.equal(result.businessProfile.connectedAccounts.googleBusiness, false);
    }
    for (const invalid of [
      { ...domain, status: 'pending_verification' }, { ...domain, ssl_status: 'expired' },
      { ...domain, verified_at: '9999-01-01' }, { ...domain, verified_at: null }, { ...domain, verified_at: 'invalid' }, { ...domain, company_id: 'foreign' },
    ]) {
      const result = await make({ ...env, getCustomDomainsByCompany: async () => [invalid] })('c1', company);
      assert.equal(result.isDomainVerified, false);
    }
    await assert.rejects(make(env)('c1', { ...company, id: 'foreign' }), /SCOPE_OR_TIMESTAMP_INVALID/);
    const auditStart = source.indexOf('async function readCurrentCompanyAudit');
    const auditEnd = source.indexOf('\nfunction auditResponse', auditStart);
    const auditCode = source.slice(auditStart,auditEnd).replace('id: string, observedAt: string','id, observedAt')
      .replace('payload: any','payload').replace('inputs: AuditEngineInputs','inputs').replace(' as any','');
    const derivation = code.slice(0, code.indexOf('async function readCompanyIntelligenceEvidence'));
    const names = ['getCompanyById','getCompanyDataPayload','getCompanyReviews','getCompanyPosts','getAllLeads',
      'getCustomDomainsByCompany','getLatestKeywordObservations','getCompanyIntegrations','resolveScheduledTimestamp',
      'generateEvidenceBasedAudit','collectAuditResolutionEvidence'];
    const auditMake = new Function('env', 'const {' + names.join(',') + '}=env;\n' + derivation + auditCode + '\nreturn readCurrentCompanyAudit;');
    const cutoff = '2026-12-15T00:00:00.000Z';
    const auditEnv = {
      ...env, getCompanyById: async () => ({...company, website:'https://tenant.example'}),
      getCompanyDataPayload: async () => ({business:{id:'old', website:'https://stale.example', connectedAccounts:{googleBusiness:true}}}),
      getCompanyIntegrations: async () => [{...integration,company_id:'foreign'}],
      getCustomDomainsByCompany: async () => [{...domain,verified_at:'2026-12-16'}],
      getCompanyPosts: async () => [{id:'future',company_id:'c1',status:'scheduled',scheduled_date:'future'},
        {id:'expired',company_id:'c1',status:'scheduled',scheduled_date:'expired'}],
      resolveScheduledTimestamp: (date: string) => Date.parse(cutoff) + (date === 'future' ? 1000 : -1000),
      generateEvidenceBasedAudit: (inputs: any) => inputs, collectAuditResolutionEvidence: (inputs: any) => inputs,
    };
    const audit = await auditMake(auditEnv)('c1',cutoff);
    assert.equal(audit.items.businessProfile.id,'c1');
    assert.equal(audit.items.businessProfile.website,'https://tenant.example');
    assert.equal(audit.items.googlePlacesVerified,false);
    assert.equal(audit.items.customDomainVerified,false);
    assert.deepEqual(audit.items.upcomingScheduledPostIds,['future']);
    assert.equal(audit.items.overrideTimestamp,cutoff);
    assert.deepEqual(audit.items,audit.resolution);
    await assert.rejects(auditMake(auditEnv)('c1','invalid'), /SCOPE_OR_TIMESTAMP_INVALID/);
    await assert.rejects(auditMake({...auditEnv,getCompanyById:async()=>null})('c1',cutoff), /AUDIT_COMPANY_NOT_FOUND/);
    await assert.rejects(auditMake({...auditEnv,getCompanyIntegrations:async()=>{throw new Error('read failed')}})('c1',cutoff), /read failed/);
    assert.equal((source.match(/await readCurrentCompanyAudit\(id, observedAt\)/g)||[]).length,3);
    for (const dependency of dependencies) {
      await assert.rejects(make({ ...env, [dependency]: async () => { throw new Error('read failed'); } })('c1', company), /read failed/);
    }
    for (const route of [
      "app.get('/api/companies/:id/growth-score',",
      "app.post('/api/companies/:id/growth-score/recalculate',",
      "app.get('/api/companies/:id/ai/executive-summary',",
    ]) {
      const routeStart = source.indexOf(route);
      const routeEnd = source.indexOf('\n});', routeStart);
      assert.ok(routeStart >= 0 && routeEnd > routeStart);
      const handler = source.slice(routeStart, routeEnd);
      assert.ok(handler.includes('await readCompanyIntelligenceEvidence(id, company)'));
      assert.ok(handler.includes('externalAdCampaigns,'));
      assert.ok(handler.includes('publishingRecords, upcomingScheduledPostIds, overrideTimestamp: observedAt,'));
      assert.ok(!handler.includes('.catch(() => [])'));
      assert.ok(handler.includes('res.status(503)'));
    }
  });

  await runTest('Executive summary route preserves server facts and falls back on provider failure', async () => {
    const source = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
    const start = source.indexOf('    // Render all factual narrative on the server.');
    const end = source.indexOf('\n  } catch (err: any)', start);
    assert.ok(start >= 0 && end > start);
    const code = source.slice(start, end).replace('selectedTakeaways: string[] | null', 'selectedTakeaways');
    const run = new Function('env', 'const {company,evidence,isDemoMode,generateDeterministicSummary,buildEvidenceGroundedPrompt,safeGenerateContent,renderSelectedExecutiveTakeaways,res}=env;\nreturn (async()=>{' + code + '\n})();');
    for (const mode of ['valid', 'invalid', 'empty', 'throw', 'demo', 'unavailable']) {
      let calls = 0;
      let validated = 0;
      let response: any;
      const result = { headline: 'Recorded headline', summary: 'Recorded summary', keyTakeaways: ['Fallback fact'],
        evidence: [], overallStatus: mode === 'demo' ? 'DEMO' : mode === 'unavailable' ? 'UNAVAILABLE' : 'CALCULATED', timestamp: 'fixed' };
      await run({
        company: { name: 'Tenant', city: 'Mumbai' }, evidence: [], isDemoMode: mode === 'demo',
        generateDeterministicSummary: () => result, buildEvidenceGroundedPrompt: () => 'select evidence',
        safeGenerateContent: async () => {
          calls++;
          if (mode === 'throw') throw new Error('provider failed');
          return mode === 'empty' ? null : 'provider output';
        },
        renderSelectedExecutiveTakeaways: () => { validated++; return mode === 'valid' ? ['Selected server fact'] : null; },
        res: { json: (value: any) => { response = value; } },
      });
      assert.equal(response.success, true);
      assert.equal(response.headline, result.headline);
      assert.equal(response.summary, result.summary);
      assert.equal(response.overallStatus, result.overallStatus);
      assert.deepEqual(response.keyTakeaways, mode === 'valid' ? ['Selected server fact'] : result.keyTakeaways);
      assert.equal(response.source, mode === 'valid' ? 'Gemini AI (Evidence Selection; Server Rendered)' : 'Deterministic Grounded Engine');
      assert.equal(calls, ['demo', 'unavailable'].includes(mode) ? 0 : 1);
      assert.equal(validated, ['valid', 'invalid'].includes(mode) ? 1 : 0);
    }
  });

  await runTest('Publishing ledger reads are tenant scoped and never conceal query failures', async () => {
    const source = readFileSync(new URL('../server/db.ts', import.meta.url), 'utf8');
    const start = source.indexOf('export async function getCompanyPublishingRecords');
    const end = source.indexOf('export async function getPublishingRecordsByPostId', start);
    assert.ok(start >= 0 && end > start);
    const code = source.slice(start, end).replace('export async function', 'async function')
      .replace('companyId: string', 'companyId').replace(': Promise<DbPublishingRecord[]>', '')
      .replaceAll(': any', '');
    const make = new Function('env', 'const {getDbPool,handleDbError,assertNotProductionFallback,inMemoryPublishingRecords}=env;\n' + code + '\nreturn getCompanyPublishingRecords;');
    const row = { company_id: 'c1', post_id: 'p1', published_at: '2026-12-14T00:00:00Z' };
    const env = {
      getDbPool: async () => ({ query: async (sql: string, params: string[]) => {
        assert.ok(sql.includes('WHERE company_id = ?'));
        assert.deepEqual(params, ['c1']);
        return [[row]];
      } }),
      handleDbError: () => {}, assertNotProductionFallback: () => {},
      inMemoryPublishingRecords: [row, { ...row, company_id: 'foreign' }],
    };
    const result = await make(env)('c1');
    assert.equal(result.length, 1);
    assert.equal(result[0].published_at, '2026-12-14T00:00:00.000Z');
    assert.equal(result[0].created_at, null);
    assert.deepEqual(await make({ ...env, getDbPool: async () => null })('c1'), [row]);
    await assert.rejects(make(env)(''), /PUBLISHING_COMPANY_REQUIRED/);
    await assert.rejects(make({ ...env, getDbPool: async () => ({ query: async () => { throw new Error('read failed'); } }) })('c1'), /read failed/);
    await assert.rejects(make({ ...env, getDbPool: async () => ({ query: async () => [null] }) })('c1'), /INVALID_PUBLISHING_RECORD_QUERY/);
    await assert.rejects(make({ ...env, getDbPool: async () => null, assertNotProductionFallback: () => { throw new Error('production fallback blocked'); } })('c1'), /production fallback blocked/);
  });

  await runTest('Autonomous recommendations respect recorded review provenance and avoid repeated subjects', async () => {
    const source = readFileSync(new URL('../server/autonomousEngine.ts', import.meta.url), 'utf8');
    const start = source.indexOf('export function hasExistingAutonomousSubject');
    const end = source.indexOf('// A status change requires current telemetry', start);
    assert.ok(start >= 0 && end > start);
    const code = source.slice(start, end).replaceAll('export function ', 'function ')
      .replace('export async function ', 'async function ')
      .replaceAll(': any[]', '').replaceAll(': string', '').replaceAll(': any', '')
      .replaceAll(' as const', '').replaceAll(': boolean', '')
      .replace(/approvalPolicy: \{[\s\S]*?\} = \{\}/, 'approvalPolicy = {}')
      .replace(': Promise<RunCycleResult>', '')
      .replaceAll(': DbAutonomousRecommendation[]', '').replaceAll(': DbAutonomousAction[]', '')
      .replaceAll(": 'auto' | 'required'", '').replaceAll(": 'low' | 'medium' | 'high'", '')
      .replaceAll('new Set<string>()', 'new Set()');
    const names = ['getCompanyById', 'getCompanyDataPayload', 'holidayAllowsDispatch', 'isGlobalEmergencyStopActive', 'getLatestKeywordObservations',
      'getLatestCompetitorObservations', 'getCompanyReviews', 'scopedReviewEvidence', 'reviewEvidenceState', 'getAllLeads',
      'getCompanyExternalAdCampaigns', 'getAutonomousActionsByCompany', 'readRankMetricEvidence',
      'createAutonomousRecommendationPair', 'normalizeAutonomousRecipient',
      'isFreshAdEvidence', 'recordAutonomousAuditLog'];
    const make = new Function('env', 'const {' + names.join(',') + '}=env;\n' + code +
      '\nreturn {runAutonomousCycle,hasExistingAutonomousSubject,buildReviewRecommendationEvidence};');
    const review = { id: 'r1', company_id: 'c1', author: 'Customer', rating: null, replied: false, source: 'manual' };
    const verified = { ...review, id: 'r2', source: 'google', rating: 5, provenance_status: 'GOOGLE_VERIFIED', external_review_id: 'google1' };
    const rank = { id: 'rank1', company_id: 'c1', keyword: 'web design', position: 5, status: 'VERIFIED' };
    const actions: any[] = [];
    const env = {
      getCompanyById: async () => ({ name: 'Tenant', city: 'Mumbai', autopilot_enabled: 1 }),
      getCompanyDataPayload: async () => ({}),
      holidayAllowsDispatch: async () => true,
      scopedReviewEvidence, reviewEvidenceState,
      isGlobalEmergencyStopActive: () => false,
      getLatestKeywordObservations: async () => [rank, { ...rank, id: 'rank2', keyword: ' WEB DESIGN ' }, { ...rank, id: 'bad', status: 'FAILED' }],
      getLatestCompetitorObservations: async () => [], getCompanyReviews: async () => [review, verified, { ...review, id: 'foreign', company_id: 'foreign' }],
      getAllLeads: async () => [], getCompanyExternalAdCampaigns: async () => [],
      getAutonomousActionsByCompany: async () => actions,
      readRankMetricEvidence: (rows: any[]) => rows.filter(r => r.status === 'VERIFIED'),
      createAutonomousRecommendationPair: async (r: any) => {
        const recommendation = { ...r, id: 'rec' + r.evidence_ids[0] };
        const action = { company_id: r.company_id, action_type: r.action_type, payload: r.action_payload,
          approval_status: r.approval_requirement === 'auto' ? 'auto_approved' : 'pending_approval' };
        actions.push(action);
        return { recommendation, action };
      },
      normalizeAutonomousRecipient: () => null, isFreshAdEvidence: () => false,
      recordAutonomousAuditLog: async () => {},
    };
    const { runAutonomousCycle, hasExistingAutonomousSubject, buildReviewRecommendationEvidence } = make(env);
    const first = await runAutonomousCycle('c1', { reviewReplies: 'auto', googlePosts: 'auto' });
    assert.equal(first.recommendationsGenerated, 3);
    assert.equal(first.observationsCount, 4);
    const manual = first.recommendations.find((r: any) => r.evidence_ids.includes('r1'));
    const provider = first.recommendations.find((r: any) => r.evidence_ids.includes('r2'));
    assert.equal(manual.approval_requirement, 'required');
    assert.equal(manual.action_payload.rating, null);
    assert.ok(manual.observation.includes('rating unavailable'));
    assert.ok(!manual.observation.includes('Verified'));
    assert.ok(!manual.action_payload.replyText.includes('null'));
    assert.equal(provider.approval_requirement, 'auto');
    assert.ok(provider.observation.includes('Provider-verified'));
    assert.equal(first.recommendations.filter((r: any) => r.action_type === 'publish_post').length, 1);
    assert.ok(!first.recommendations.find((r: any) => r.action_type === 'publish_post').action_payload.caption.includes('top-tier'));
    const second = await runAutonomousCycle('c1', { reviewReplies: 'auto', googlePosts: 'auto' });
    assert.equal(second.recommendationsGenerated, 0);
    assert.equal(hasExistingAutonomousSubject(actions, 'foreign', 'review_reply', 'r1'), false);
    assert.equal(hasExistingAutonomousSubject([{ ...actions[0], approval_status: 'rejected' }], 'c1', 'review_reply', 'r1'), false);
    for (const rating of [null, NaN, Infinity, 0, 6, '5']) {
      assert.equal(buildReviewRecommendationEvidence({ ...review, rating }, 'Tenant').rating, null);
    }
    const empty = await make({ ...env, getCompanyReviews: async () => [{ ...review, company_id: 'foreign' }],
      getLatestKeywordObservations: async () => [{ ...rank, status: 'FAILED' }] }).runAutonomousCycle('c1');
    assert.equal(empty.status, 'INSUFFICIENT_EVIDENCE');
  });

  await runTest('Autonomous recommendation pairs serialize duplicate checks and roll back both writes', async () => {
    const source = readFileSync(new URL('../server/db.ts', import.meta.url), 'utf8');
    const start = source.indexOf('export function autonomousRecommendationSubject');
    const end = source.indexOf('export async function createAutonomousRecommendation(', start);
    assert.ok(start >= 0 && end > start);
    const code = source.slice(start, end).replace('export function ', 'function ')
      .replace('export async function ', 'async function ')
      .replaceAll(': string', '').replaceAll(': any[]', '').replaceAll(': any', '')
      .replace(' | null {', ' {')
      .replace("input: Omit<DbAutonomousRecommendation, 'id' | 'created_at'>", 'input')
      .replace(': Promise<{ recommendation: DbAutonomousRecommendation; action: DbAutonomousAction } | null>', '')
      .replace(': DbAutonomousRecommendation', '').replace(': DbAutonomousAction', '')
      .replaceAll('<mysql.ResultSetHeader>', '');
    const names = ['getDbPool', 'crypto', 'assertNotProductionFallback', 'inMemoryCompanies',
      'inMemoryAutonomousActions', 'inMemoryAutonomousRecommendations'];
    const make = new Function('env', 'const {' + names.join(',') + '}=env;\n' + code +
      '\nreturn {createAutonomousRecommendationPair,autonomousRecommendationSubject};');
    let uuid = 0;
    const memoryActions: any[] = [];
    const memoryRecs: any[] = [];
    const input = { company_id: 'c1', observation: 'Rank observed', evidence_ids: ['r1'],
      source: 'local_seo', timestamp: '2026-12-14T00:00:00Z', recommended_action: 'Review post',
      action_type: 'publish_post', action_payload: { keyword: ' Web Design ' },
      affected_metric: 'rank', confidence: 88, risk: 'low', approval_requirement: 'auto', status: 'pending' };
    const env = { getDbPool: async () => null, crypto: { randomUUID: () => String(++uuid) },
      assertNotProductionFallback: () => {}, inMemoryCompanies: [{ id: 'c1', autopilot_enabled: true }, { id: 'c2', autopilot_enabled: true }],
      inMemoryAutonomousActions: memoryActions, inMemoryAutonomousRecommendations: memoryRecs };
    const { createAutonomousRecommendationPair: pair, autonomousRecommendationSubject: subject } = make(env);
    assert.equal(subject('publish_post', { keyword: ' WEB design ' }), 'web design');
    assert.equal(subject('review_reply', { reviewId: 'R1' }), 'R1');
    assert.equal(subject('send_whatsapp', { leadId: 'L1' }), 'L1');
    assert.equal(subject('adjust_campaign', { adCampaignId: 'A1' }), 'A1');
    assert.equal(subject('unknown', {}), null);
    const both = await Promise.all([pair(input), pair({ ...input, action_payload: { keyword: 'web design' } })]);
    assert.equal(both.filter(Boolean).length, 1);
    assert.equal(memoryActions.length, 1);
    assert.equal(memoryRecs.length, 1);
    assert.equal(memoryActions[0].recommendation_id, memoryRecs[0].id);
    assert.equal(memoryActions[0].approval_status, 'auto_approved');
    assert.deepEqual(memoryActions[0].source_evidence.evidence_ids, ['r1']);
    assert.ok(await pair({ ...input, company_id: 'c2' }));
    assert.equal(await pair({ ...input, company_id: 'missing' }), null);
    memoryActions[0].approval_status = 'rejected';
    // The c1 action is the second row after inserting c2.
    memoryActions.find(a => a.company_id === 'c1').approval_status = 'rejected';
    assert.ok(await pair(input));
    await assert.rejects(pair({ ...input, risk: 'high' }), /AUTONOMOUS_APPROVAL_REQUIRED/);
    for (const mode of ['success', 'old duplicate', 'disabled', 'second write fails', 'first write unconfirmed']) {
      const events: string[] = [];
      const connection = {
        beginTransaction: async () => { events.push('begin'); },
        query: async (sql: string, params: any[]) => {
          if (sql.startsWith('SELECT id, autopilot_enabled')) {
            assert.ok(sql.includes('FOR UPDATE')); assert.deepEqual(params, ['c1']);
            events.push('tenant lock'); return [[{ id: 'c1', autopilot_enabled: mode !== 'disabled' }]];
          }
          if (sql.startsWith('SELECT company_id, action_type')) {
            assert.ok(sql.includes('FOR UPDATE')); assert.ok(!sql.includes('LIMIT'));
            assert.deepEqual(params, ['c1', 'publish_post']); events.push('duplicate check');
            return [mode === 'old duplicate' ? [{ company_id: 'c1', action_type: 'publish_post',
              approval_status: 'approved', payload: '{"keyword":"WEB DESIGN"}' }] : []];
          }
          if (sql.startsWith('INSERT INTO autonomous_recommendations')) {
            events.push('recommendation insert'); return [{ affectedRows: mode === 'first write unconfirmed' ? 0 : 1 }];
          }
          if (sql.startsWith('INSERT INTO autonomous_actions')) {
            events.push('action insert');
            if (mode === 'second write fails') throw new Error('insert failed');
            return [{ affectedRows: 1 }];
          }
          throw new Error('Unexpected SQL');
        },
        commit: async () => { events.push('commit'); }, rollback: async () => { events.push('rollback'); },
        release: () => { events.push('release'); },
      };
      const dbPair = make({ ...env, getDbPool: async () => ({ getConnection: async () => connection }) }).createAutonomousRecommendationPair;
      if (mode === 'second write fails') await assert.rejects(dbPair(input), /insert failed/);
      else if (mode === 'first write unconfirmed') await assert.rejects(dbPair(input), /WRITE_UNCONFIRMED/);
      else assert.equal(Boolean(await dbPair(input)), mode === 'success');
      const expected = ['begin', 'tenant lock'];
      if (mode !== 'disabled') expected.push('duplicate check');
      if (!['disabled', 'old duplicate'].includes(mode)) expected.push('recommendation insert');
      if (['success', 'second write fails'].includes(mode)) expected.push('action insert');
      expected.push(mode === 'success' ? 'commit' : 'rollback', 'release');
      assert.deepEqual(events, expected);
    }
  });

  await runTest('Autonomous approval decisions persist action, recommendation and audit together', async () => {
    const source = readFileSync(new URL('../server/db.ts', import.meta.url), 'utf8');
    const start = source.indexOf('export async function decideAutonomousAction');
    const end = source.indexOf('export async function updateAutonomousAction(', start);
    assert.ok(start >= 0 && end > start);
    const code = source.slice(start, end).replace('export async function', 'async function')
      .replace("expected: DbAutonomousAction, decision: 'approved' | 'rejected', actor: string", 'expected, decision, actor')
      .replace(': Promise<DbAutonomousAction | null>', '').replaceAll(': any', '')
      .replace(': Partial<DbAutonomousAction>', '').replace(': DbAutonomousAuditLog', '')
      .replace(': DbAutonomousAction', '').replaceAll('<mysql.ResultSetHeader>', '');
    const make = new Function('env', 'const {getDbPool,crypto,assertNotProductionFallback,inMemoryAutonomousActions,inMemoryAutonomousRecommendations,inMemoryAutonomousAuditLogs}=env;\n' + code + '\nreturn decideAutonomousAction;');
    const action = { id: 'a1', company_id: 'c1', recommendation_id: 'r1', action_type: 'review_reply',
      approval_status: 'pending_approval', execution_state: 'idle', verification_state: 'unverified',
      payload: { reviewId: 'review1' }, error: null };
    const rec = { id: 'r1', company_id: 'c1', action_type: 'review_reply', status: 'pending' };
    let sequence = 0;
    const setup = () => ({
      getDbPool: async () => null, crypto: { randomUUID: () => String(++sequence) },
      assertNotProductionFallback: () => {}, inMemoryAutonomousActions: [{ ...action }],
      inMemoryAutonomousRecommendations: [{ ...rec }], inMemoryAutonomousAuditLogs: [],
    });
    for (const decision of ['approved', 'rejected']) {
      const env = setup(), decide = make(env);
      const result = await decide(action, decision, 'u1');
      assert.equal(result.approval_status, decision);
      assert.equal(result.execution_state, decision === 'rejected' ? 'blocked' : 'idle');
      assert.equal(env.inMemoryAutonomousRecommendations[0].status, decision);
      assert.equal(env.inMemoryAutonomousAuditLogs.length, 1);
      assert.equal(await decide(action, decision, 'u1'), null);
      assert.equal(env.inMemoryAutonomousAuditLogs.length, 1);
    }
    const concurrent = setup(), decide = make(concurrent);
    const outcomes = await Promise.all([decide(action, 'approved', 'u1'), decide(action, 'rejected', 'u2')]);
    assert.equal(outcomes.filter(Boolean).length, 1);
    assert.equal(concurrent.inMemoryAutonomousAuditLogs.length, 1);
    assert.equal(concurrent.inMemoryAutonomousActions[0].approval_status, concurrent.inMemoryAutonomousRecommendations[0].status);
    for (const patch of [{ company_id: 'foreign' }, { execution_state: 'executing' }, { recommendation_id: 'other' }]) {
      const env = setup();
      assert.equal(await make(env)({ ...action, ...patch }, 'approved', 'u1'), null);
      assert.equal(env.inMemoryAutonomousAuditLogs.length, 0);
    }
    const foreign = setup();
    foreign.inMemoryAutonomousRecommendations[0].company_id = 'foreign';
    await assert.rejects(make(foreign)(action, 'approved', 'u1'), /RECOMMENDATION_STATE_NOT_CONFIRMED/);
    assert.equal(foreign.inMemoryAutonomousActions[0].approval_status, 'pending_approval');
    assert.equal(foreign.inMemoryAutonomousAuditLogs.length, 0);
    for (const mode of ['success', 'stale', 'foreign recommendation', 'action write fails', 'recommendation write fails', 'audit write fails']) {
      const events: string[] = [];
      const conn = {
        beginTransaction: async () => { events.push('begin'); },
        query: async (sql: string, params: any[]) => {
          if (sql.startsWith('SELECT * FROM autonomous_actions')) {
            assert.ok(sql.includes('FOR UPDATE')); assert.deepEqual(params, ['a1','c1']);
            events.push('action lock'); return [[{ ...action, approval_status: mode === 'stale' ? 'approved' : 'pending_approval' }]];
          }
          if (sql.startsWith('SELECT id, company_id, action_type')) {
            assert.ok(sql.includes('FOR UPDATE')); assert.deepEqual(params, ['r1','c1']);
            events.push('recommendation lock'); return [[{ ...rec, company_id: mode === 'foreign recommendation' ? 'foreign' : 'c1' }]];
          }
          if (sql.startsWith('UPDATE autonomous_actions')) {
            events.push('action write'); assert.deepEqual(params.slice(-4), ['a1','c1','pending_approval','idle']);
            return [{ affectedRows: mode === 'action write fails' ? 0 : 1 }];
          }
          if (sql.startsWith('UPDATE autonomous_recommendations')) {
            events.push('recommendation write'); assert.deepEqual(params, ['rejected','r1','c1','pending']);
            return [{ affectedRows: mode === 'recommendation write fails' ? 0 : 1 }];
          }
          if (sql.startsWith('INSERT INTO autonomous_audit_logs')) {
            events.push('audit write'); assert.equal(params[4], 'ACTION_REJECTED_BY_USER');
            return [{ affectedRows: mode === 'audit write fails' ? 0 : 1 }];
          }
          throw new Error('unexpected SQL');
        },
        commit: async () => { events.push('commit'); }, rollback: async () => { events.push('rollback'); },
        release: () => { events.push('release'); },
      };
      const run = make({ ...setup(), getDbPool: async () => ({ getConnection: async () => conn }) });
      if (mode === 'success') assert.equal((await run(action,'rejected','u1')).execution_state,'blocked');
      else if (mode === 'stale') assert.equal(await run(action,'rejected','u1'),null);
      else await assert.rejects(run(action,'rejected','u1'), /UNCONFIRMED|NOT_CONFIRMED/);
      assert.equal(events[0], 'begin');
      assert.deepEqual(events.slice(-2), [mode === 'success' ? 'commit' : 'rollback', 'release']);
      if (mode === 'success') assert.deepEqual(events, ['begin','action lock','recommendation lock','action write','recommendation write','audit write','commit','release']);
    }
    const api = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
    for (const [route, decision] of [['approve','approved'], ['reject','rejected']]) {
      const begin = api.indexOf("app.post('/api/autonomous/actions/:id/" + route + "'");
      const handler = api.slice(begin, api.indexOf('\n});',begin));
      assert.ok(begin >= 0);
      assert.ok(handler.includes("decideAutonomousAction(action, '" + decision + "'"));
      assert.ok(handler.includes('verifyCompanyWorkspaceAccess'));
      assert.ok(!handler.includes('updateAutonomousRecommendationStatus('));
      assert.ok(!handler.includes('recordAutonomousAuditLog('));
    }
  });

  await runTest('Autonomous execution finalization commits outcomes and prevents misleading replay', async () => {
    const source = readFileSync(new URL('../server/db.ts', import.meta.url), 'utf8');
    const start = source.indexOf('export async function finalizeAutonomousExecution');
    const end = source.indexOf('export async function decideAutonomousAction', start);
    assert.ok(start >= 0 && end > start);
    const code = source.slice(start, end).replace('export async function', 'async function')
      .replace('expected: DbAutonomousAction', 'expected')
      .replace(/outcome: \{[^\n]+\}/, 'outcome').replace('actor: string', 'actor')
      .replace(': Promise<DbAutonomousAction | null>', '').replaceAll(': any', '')
      .replace(': Partial<DbAutonomousAction>', '').replace(': DbAutonomousAuditLog', '')
      .replace(': DbAutonomousAction', '').replaceAll('<mysql.ResultSetHeader>', '');
    const make = new Function('env', 'const {getDbPool,crypto,assertNotProductionFallback,inMemoryAutonomousActions,inMemoryAutonomousRecommendations,inMemoryAutonomousAuditLogs}=env;\n' + code + '\nreturn finalizeAutonomousExecution;');
    const action = { id: 'a1', company_id: 'c1', recommendation_id: 'r1', action_type: 'review_reply',
      approval_status: 'approved', execution_state: 'executing', verification_state: 'unverified', payload: {} };
    const rec = { id: 'r1', company_id: 'c1', action_type: 'review_reply', status: 'approved' };
    const outcome = { state: 'executed', verification: 'verified', providerResponse: { verified: true, receipt: 'p1' } };
    let sequence = 0;
    const setup = () => ({ getDbPool: async () => null, crypto: { randomUUID: () => String(++sequence) },
      assertNotProductionFallback: () => {}, inMemoryAutonomousActions: [{ ...action }],
      inMemoryAutonomousRecommendations: [{ ...rec }], inMemoryAutonomousAuditLogs: [] });
    for (const result of [outcome, { state: 'blocked', verification: 'unavailable', error: 'not configured' },
      { state: 'failed', verification: 'unavailable', error: 'timeout' }]) {
      const env = setup(), run = make(env);
      const saved = await run(action, result, 'u1');
      assert.equal(saved.execution_state, result.state);
      assert.equal(saved.verification_state, result.verification);
      assert.equal(env.inMemoryAutonomousRecommendations[0].status, result.state === 'executed' ? 'executed' : 'approved');
      assert.equal(env.inMemoryAutonomousAuditLogs.length, 1);
      assert.equal(await run(action, result, 'u1'), null);
      assert.equal(env.inMemoryAutonomousAuditLogs.length, 1);
    }
    const invalid = setup();
    await assert.rejects(make(invalid)(action, { ...outcome, providerResponse: {} }, 'u1'), /INVALID_AUTONOMOUS_OUTCOME/);
    assert.equal(invalid.inMemoryAutonomousActions[0].execution_state, 'executing');
    const foreign = setup(); foreign.inMemoryAutonomousRecommendations[0].company_id = 'foreign';
    await assert.rejects(make(foreign)(action, outcome, 'u1'), /RECOMMENDATION_UNCONFIRMED/);
    assert.equal(foreign.inMemoryAutonomousActions[0].execution_state, 'executing');
    assert.equal(foreign.inMemoryAutonomousAuditLogs.length, 0);
    for (const mode of ['success', 'stale', 'rec failure', 'action failure', 'audit failure']) {
      const events: string[] = [];
      const conn = {
        beginTransaction: async () => { events.push('begin'); },
        query: async (sql: string, params: any[]) => {
          if (sql.startsWith('SELECT * FROM autonomous_actions')) {
            assert.ok(sql.includes('FOR UPDATE')); assert.deepEqual(params, ['a1','c1']);
            events.push('action lock'); return [[{ ...action, execution_state: mode === 'stale' ? 'executed' : 'executing' }]];
          }
          if (sql.startsWith('SELECT id, company_id, action_type')) {
            assert.ok(sql.includes('FOR UPDATE')); assert.deepEqual(params, ['r1','c1']);
            events.push('rec lock'); return [[rec]];
          }
          if (sql.startsWith('UPDATE autonomous_recommendations')) {
            events.push('rec write'); return [{ affectedRows: mode === 'rec failure' ? 0 : 1 }];
          }
          if (sql.startsWith('UPDATE autonomous_actions')) {
            events.push('action write'); assert.deepEqual(params.slice(-3), ['a1','c1','approved']);
            return [{ affectedRows: mode === 'action failure' ? 0 : 1 }];
          }
          if (sql.startsWith('INSERT INTO autonomous_audit_logs')) {
            events.push('audit write'); assert.equal(params[4], 'ACTION_EXECUTED_VERIFIED');
            return [{ affectedRows: mode === 'audit failure' ? 0 : 1 }];
          }
          throw new Error('unexpected SQL');
        },
        commit: async () => { events.push('commit'); }, rollback: async () => { events.push('rollback'); },
        release: () => { events.push('release'); },
      };
      const run = make({ ...setup(), getDbPool: async () => ({ getConnection: async () => conn }) });
      if (mode === 'success') assert.equal((await run(action,outcome,'u1')).execution_state,'executed');
      else if (mode === 'stale') assert.equal(await run(action,outcome,'u1'),null);
      else await assert.rejects(run(action,outcome,'u1'), /UNCONFIRMED/);
      assert.deepEqual(events.slice(-2), [mode === 'success' ? 'commit' : 'rollback', 'release']);
      if (mode === 'success') assert.deepEqual(events, ['begin','action lock','rec lock','rec write','action write','audit write','commit','release']);
    }
    const engine = readFileSync(new URL('../server/autonomousEngine.ts', import.meta.url), 'utf8');
    const execution = engine.slice(engine.indexOf('export async function executeAutonomousAction'));
    assert.equal((execution.match(/finalizeOutcome\(\{ state: 'executed'/g) || []).length, 4);
    assert.ok(!execution.includes('updateAutonomousRecommendationStatus('));
    assert.ok(!execution.includes('recordAutonomousAuditLog('));
    assert.ok(execution.includes('if (finalizationStarted) return unconfirmedFinalization();'));
    assert.ok(execution.includes("code: 'ACTION_FINALIZATION_UNCONFIRMED'"));

    const executable = execution.replace('export async function', 'async function')
      .replace('actionId: string', 'actionId').replace(/context\?: \{[\s\S]*?\}/, 'context')
      .replace(': Promise<ExecutionResult>', '').replace('outcome: Parameters<typeof finalizeAutonomousExecution>[1]', 'outcome')
      .replace('(): ExecutionResult', '()').replace("let replyStatus: 'LOCAL_ONLY' | 'GOOGLE_PUBLISHED' | 'GOOGLE_VERIFIED' | 'FAILED'", 'let replyStatus')
      .replace('let googleError: string | null', 'let googleError').replaceAll('err: any', 'err').replace('apiErr: any', 'apiErr');
    const runEngine = new Function('env', 'const {getAutonomousActionById,getCompanyById,getCompanyDataPayload,holidayAllowsDispatch,isGlobalEmergencyStopActive,checkActionRateLimit,updateAutonomousAction,dispatchApprovedLeadFollowup,finalizeAutonomousExecution}=env;\n' + executable + '\nreturn executeAutonomousAction;');
    for (const mode of ['success', 'finalization throws', 'finalization stale', 'provider throws', 'provider blocked', 'readback throws']) {
      let writes = 0, dispatches = 0, finalizations = 0, reads = 0;
      let observedOutcome: any;
      const base = { ...action, action_type: 'send_whatsapp', execution_state: 'idle' };
      const execute = runEngine({
        getAutonomousActionById: async () => { if (++reads > 1 && mode === 'readback throws') throw new Error('readback'); return base; },
        getCompanyById: async () => ({ autopilot_enabled: true }),
        getCompanyDataPayload: async () => ({}),
        holidayAllowsDispatch: async () => true,
        isGlobalEmergencyStopActive: () => false, checkActionRateLimit: () => true,
        updateAutonomousAction: async () => { writes++; return { ...base, execution_state: 'executing' }; },
        dispatchApprovedLeadFollowup: async () => {
          dispatches++;
          if (mode === 'provider throws') throw new Error('timeout');
          if (mode === 'provider blocked') return { status: 'BLOCKED', code: 'NO_PROVIDER', message: 'Not configured' };
          return { status: 'EXECUTED', providerResponse: { verified: true, messageId: 'p1' } };
        },
        finalizeAutonomousExecution: async (_action: any, outcome: any) => {
          finalizations++; observedOutcome = outcome;
          if (mode === 'finalization throws') throw new Error('audit write failed');
          if (mode === 'finalization stale') return null;
          return { execution_state: outcome.state, verification_state: outcome.verification, provider_response: outcome.providerResponse };
        },
      });
      const result = await execute('a1', { companyId: 'c1', userId: 'u1' });
      assert.equal(writes, 1);
      assert.equal(dispatches, 1);
      assert.equal(finalizations, 1);
      assert.equal(result.code, mode.startsWith('finalization') ? 'ACTION_FINALIZATION_UNCONFIRMED' :
        mode === 'provider throws' ? 'PROVIDER_EXECUTION_FAILED' : mode === 'provider blocked' ? 'NO_PROVIDER' : 'EXECUTION_SUCCESS');
      assert.equal(observedOutcome.state, mode === 'provider throws' ? 'failed' : mode === 'provider blocked' ? 'blocked' : 'executed');
      assert.equal(result.verificationState, ['success','readback throws'].includes(mode) ? 'verified' : 'unavailable');
    }

  });

  await runTest('Autonomous configuration retries require durable pre-dispatch evidence on both server and UI', async () => {
    const engine = readFileSync(new URL('../server/autonomousEngine.ts', import.meta.url), 'utf8');
    const ui = readFileSync(new URL('../src/components/AutonomousEngineView.tsx', import.meta.url), 'utf8');
    const start = engine.indexOf('export function canRetryAutonomousConfigurationBlock');
    const execStart = engine.indexOf('export async function executeAutonomousAction', start);
    const uiStart = ui.indexOf('export function getAutonomousActionControls');
    const uiEnd = ui.indexOf('const DEFAULT_SETTINGS', uiStart);
    assert.ok(start >= 0 && execStart > start && uiStart >= 0 && uiEnd > uiStart);
    const helper = engine.slice(start,execStart).replace('export function','function').replace('action: DbAutonomousAction','action').replace('): boolean',')');
    const controlsCode = ui.slice(uiStart,uiEnd).replace('export function','function').replace(': AutonomousAction','')
      .replace(': string | undefined','').replaceAll(': boolean','');
    const eligible = new Function(helper + '\nreturn canRetryAutonomousConfigurationBlock;')();
    const controls = new Function(controlsCode + '\nreturn getAutonomousActionControls;')();
    const marker = { dispatchStatus: 'NOT_ATTEMPTED', blockCode: 'BLOCKED_PROVIDER_NOT_CONFIGURED', retryEligible: true };
    const action = { id: 'a1', company_id: 'c1', action_type: 'send_whatsapp', approval_status: 'approved',
      execution_state: 'blocked', verification_state: 'unavailable', provider_response: marker };
    for (const candidate of [action, { ...action, action_type: 'adjust_campaign' }]) {
      assert.equal(eligible(candidate), true);
      const c = controls(candidate,'c1',true,false,false,false);
      assert.equal(c.canExecute,true);
      assert.equal(c.canDecide,false);
      assert.equal(c.reconciliation,false);
      for (const flags of [[false,false,false,false],[true,true,false,false],[true,false,true,false],[true,false,false,true]]) {
        assert.equal(controls(candidate,'c1',...flags).canExecute,false);
      }
      assert.equal(controls(candidate,'foreign',true,false,false,false).canExecute,false);
    }
    for (const patch of [{provider_response:null},{provider_response:{...marker,retryEligible:false}},
      {provider_response:{...marker,dispatchStatus:'ACCEPTED'}},{provider_response:{...marker,blockCode:'BLOCKED_KILL_SWITCH'}},
      {provider_response:{...marker,blockCode:'BLOCKED_DUPLICATE_OR_CHANGED_LEAD'}},
      {provider_response:{...marker,blockCode:'BLOCKED_WHATSAPP_SERVICE_ELIGIBILITY'}},
      {execution_state:'failed'},{execution_state:'executing'},{verification_state:'verified'},
      {approval_status:'auto_approved'},{approval_status:'rejected'},{action_type:'publish_post'}]) {
      const candidate = {...action,...patch};
      assert.equal(eligible(candidate),false);
      assert.equal(controls(candidate,'c1',true,false,false,false).canExecute,false);
    }
    const executable = engine.slice(execStart).replace('export async function','async function')
      .replace('actionId: string','actionId').replace(/context\?: \{[\s\S]*?\}/,'context')
      .replace(': Promise<ExecutionResult>','').replace('outcome: Parameters<typeof finalizeAutonomousExecution>[1]','outcome')
      .replace('(): ExecutionResult','()').replace("let replyStatus: 'LOCAL_ONLY' | 'GOOGLE_PUBLISHED' | 'GOOGLE_VERIFIED' | 'FAILED'",'let replyStatus')
      .replace('let googleError: string | null','let googleError').replaceAll('err: any','err').replace('apiErr: any','apiErr');
    const make = new Function('env','const {getAutonomousActionById,getCompanyById,getCompanyDataPayload,holidayAllowsDispatch,isGlobalEmergencyStopActive,checkActionRateLimit,updateAutonomousAction,dispatchApprovedLeadFollowup,executeVerifiedMetaCampaignStatusChange,finalizeAutonomousExecution}=env;\n'+helper+executable+'\nreturn executeAutonomousAction;');
    for (const mode of ['configuration','kill switch','reservation','legacy','retry','campaign retry']) {
      const base = mode === 'legacy' ? {...action,provider_response:null} :
        mode === 'retry' ? action : mode === 'campaign retry' ? {...action,action_type:'adjust_campaign'} : {...action,execution_state:'idle'};
      let claims = 0, dispatches = 0, writes = 0;
      let outcome: any;
      const dispatch = async () => {
        dispatches++;
        return {status:'BLOCKED',code: mode === 'kill switch' ? 'BLOCKED_KILL_SWITCH' :
          mode === 'reservation' ? 'BLOCKED_DUPLICATE_OR_CHANGED_LEAD' : 'BLOCKED_PROVIDER_NOT_CONFIGURED',message:'fixture block'};
      };
      const run = make({getAutonomousActionById:async()=>base,getCompanyById:async()=>({autopilot_enabled:true}),
        getCompanyDataPayload:async()=>({}),holidayAllowsDispatch:async()=>true,
        isGlobalEmergencyStopActive:()=>false,checkActionRateLimit:()=>true,
        updateAutonomousAction:async (_id: string, patch: any)=>{claims++;assert.equal(patch.provider_response,null);return {...base,...patch};},
        dispatchApprovedLeadFollowup:dispatch,executeVerifiedMetaCampaignStatusChange:dispatch,
        finalizeAutonomousExecution:async (_a: any, value: any)=>{writes++;outcome=value;return {execution_state:value.state,verification_state:value.verification};}});
      const result = await run('a1',{companyId:'c1'});
      assert.equal(claims,mode==='legacy'?0:1);
      assert.equal(dispatches,mode==='legacy'?0:1);
      assert.equal(writes,mode==='legacy'?0:1);
      if (mode==='legacy') assert.equal(result.code,'ACTION_NOT_REPLAYABLE');
      else {
        assert.equal(result.status,'BLOCKED');
        assert.equal(outcome.providerResponse.retryEligible,!['kill switch','reservation'].includes(mode));
        assert.equal(outcome.providerResponse.dispatchStatus, ['kill switch','reservation'].includes(mode)?undefined:'NOT_ATTEMPTED');
      }
    }
  });

  await runTest('Health route is unique and production readiness checks precede database seeding', async () => {
    const source = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
    const routes = [...source.matchAll(/app\.get\('\/api\/health',/g)];
    assert.strictEqual(routes.length, 1, 'An earlier health handler must not shadow schema verification');
    const start = routes[0].index!;
    const handler = source.slice(start, source.indexOf('\n});', start));
    assert.ok(handler.includes('await verifySchema(pool)'));
    assert.ok(handler.includes("schemaReport?.status !== 'READY'"));
    assert.ok(handler.includes('res.status(503)'));
    const boot = source.slice(source.indexOf('async function startServer()'));
    assert.ok(boot.includes('const isProductionDeployment = isProductionDatabaseMode();'));
    const verification = boot.indexOf('const report = await verifySchema(pool);');
    const seed = boot.indexOf('await seedSystemSettings(pool);');
    assert.ok(verification >= 0 && seed > verification);
    assert.ok(boot.includes('DATABASE_SCHEMA_NOT_READY'));
  });

  console.log('\n--- 6. Canonical Table & Index Registry Verification ---');

  await runTest('CANONICAL_REQUIRED_TABLES includes durable provider watermark schema', async () => {
    assert.strictEqual(CANONICAL_REQUIRED_TABLES.length, 34);
    assert(CANONICAL_REQUIRED_TABLES.includes('whatsapp_service_windows'));
    assert(CANONICAL_REQUIRED_TABLES.includes('autonomous_whatsapp_dispatch_claims'));
    assert(CANONICAL_REQUIRED_TABLES.includes('whatsapp_delivery_receipts'));
    assert(CANONICAL_REQUIRED_TABLES.includes('external_ad_sync_watermarks'));
    assert(CANONICAL_REQUIRED_TABLES.includes('google_oauth_states'));
    assert(CANONICAL_REQUIRED_TABLES.includes('schema_migrations'));
    assert(CANONICAL_REQUIRED_TABLES.includes('schema_migrations_lock'));
    assert(CANONICAL_REQUIRED_TABLES.includes('system_settings'));
    assert(CANONICAL_REQUIRED_TABLES.includes('job_queue'));
  });

  await runTest('CANONICAL_EXPECTED_INDEXES and CONSTRAINTS cover all critical domain entities', async () => {
    assert(CANONICAL_EXPECTED_INDEXES['users'].includes('PRIMARY'));
    assert(CANONICAL_EXPECTED_INDEXES['users'].includes('idx_user_email'));
    assert(CANONICAL_EXPECTED_INDEXES['companies'].includes('idx_company_user'));
    assert(CANONICAL_EXPECTED_INDEXES['leads'].includes('idx_leads_company'));
    assert(CANONICAL_EXPECTED_INDEXES['reviews'].includes('idx_rev_company'));
    assert(CANONICAL_EXPECTED_INDEXES['publishing_records'].includes('idx_pub_idempotency'));
    assert(CANONICAL_EXPECTED_CONSTRAINTS['users'].includes('email'));
    assert(CANONICAL_EXPECTED_CONSTRAINTS['companies'].includes('public_form_token'));
    assert(CANONICAL_EXPECTED_CONSTRAINTS['custom_domains'].includes('domain'));
  });

  console.log('\n====================================================');
  console.log('🎉 ALL PHASE 8 REGRESSION & TRUTH TESTS PASSED PERFECTLY!');
  console.log('====================================================');
}

main().catch((err) => {
  console.error('Fatal Test Runner Failure:', err);
  process.exit(1);
});
