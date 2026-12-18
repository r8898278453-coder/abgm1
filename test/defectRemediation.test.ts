import assert from 'assert';
import fs from 'fs';
import path from 'path';
import vm from 'vm';
import crypto from 'crypto';
import type { Request, Response } from 'express';
import {
  createGoogleOAuthAuthorizationUrl,
  consumeGoogleOAuthState,
  sha256Hex,
} from '../server/googleOAuth';
import {
  createGoogleOAuthStateRecord,
  consumeGoogleOAuthStateRecord,
  createCompany,
  createLead,
  findCompanyByPublicFormToken,
  getAllLeads,
} from '../server/db';
import {
  setGlobalEmergencyStop,
  persistGlobalEmergencyStop,
  isGlobalEmergencyStopActive,
  isGlobalEmergencyStopActiveAsync,
  hydrateGlobalEmergencyStopFromDb,
} from '../server/autonomousEngine';
import { evaluateSchedulerAuthorization } from '../server/security';
import { runSchedulerTick, runAutoPublishJob, runDailyDigestJob, runHourlyReviewReminderJob } from '../server/scheduler';
import {
  MIGRATIONS,
  CANONICAL_REQUIRED_TABLES,
  CANONICAL_EXPECTED_INDEXES,
  CANONICAL_EXPECTED_CONSTRAINTS,
} from '../server/migrator';
import { approvedReplyMatches } from '../server/googleReviewReadback';

function createMockReqRes(options: { cookie?: string; secure?: boolean; forwardedProto?: string } = {}) {
  const headers = new Map<string, string | string[]>();
  const req = {
    secure: options.secure ?? true,
    headers: {
      ...(options.cookie ? { cookie: options.cookie } : {}),
      ...(options.forwardedProto ? { 'x-forwarded-proto': options.forwardedProto } : {}),
    },
  } as unknown as Request;

  const res = {
    getHeader(name: string) {
      return headers.get(name.toLowerCase());
    },
    setHeader(name: string, value: string | string[]) {
      headers.set(name.toLowerCase(), value);
      return this;
    },
    _getSetCookies(): string[] {
      const val = headers.get('set-cookie');
      if (!val) return [];
      return Array.isArray(val) ? val : [val];
    },
  } as unknown as Response & { _getSetCookies: () => string[] };

  return { req, res };
}

function extractCookieValue(setCookies: string[], name: string): string | null {
  for (const header of setCookies) {
    const first = header.split(';')[0];
    const eqIdx = first.indexOf('=');
    if (eqIdx > 0 && first.slice(0, eqIdx).trim() === name) {
      return decodeURIComponent(first.slice(eqIdx + 1).trim());
    }
  }
  return null;
}

async function runTests() {
  console.log('🧪 Starting ABGM Defect Remediation Regression Tests (DEF-001, DEF-002, RISK-001..003)...\n');

  const indexHtml = fs.readFileSync(path.join(process.cwd(), 'index.html'), 'utf-8');
  const mainTsx = fs.readFileSync(path.join(process.cwd(), 'src', 'main.tsx'), 'utf-8');
  const serverTs = fs.readFileSync(path.join(process.cwd(), 'server.ts'), 'utf-8');
  const mcpCard = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'public', '.well-known', 'mcp', 'server-card.json'), 'utf-8'));

  // ------------------------------------------------------------------
  // 1. DEF-001: Public lead capture form + server token alias parity
  // ------------------------------------------------------------------
  console.log('DEF-001: Testing public lead capture form and token contract alignment...');
  assert.ok(/<form[^>]+action=["']\/api\/public\/leads["'][^>]+method=["']POST["']/i.test(indexHtml), 'Form must POST to /api/public/leads');
  assert.ok(/<input[^>]+name=["']phone["'][^>]+required/i.test(indexHtml), 'Phone input must be required in index.html');
  assert.ok(/<input[^>]+name=["']publicFormToken["'][^>]+required/i.test(indexHtml), 'publicFormToken input must be required in index.html');
  assert.ok(!/<input[^>]+name=["']email["'][^>]+required/i.test(indexHtml), 'Email input should be optional to match /api/public/leads contract');
  assert.ok(serverTs.includes('public_form_token'), 'server.ts /api/public/leads must accept public_form_token alias');
  assert.ok(
    /const providedToken\s*=\s*form_token\s*\|\|\s*formToken\s*\|\|\s*publicFormToken\s*\|\|\s*public_form_token\s*\|\|\s*token/.test(serverTs),
    'server.ts must resolve public_form_token alias alongside publicFormToken'
  );
  const submitToolCard = mcpCard.tools.find((t: any) => t.name === 'submit_lead_inquiry');
  assert.ok(submitToolCard, 'MCP server card must declare submit_lead_inquiry');
  assert.deepStrictEqual(submitToolCard.inputSchema.required, ['name', 'phone', 'publicFormToken']);
  assert.ok(submitToolCard.inputSchema.properties.public_form_token, 'MCP card must document public_form_token alias');

  // Verify tenant-isolated token routing for public lead creation
  const leadTenantA = await createCompany({
    id: `comp_def001_a_${Date.now()}`,
    user_id: 'usr_def001_a',
    name: 'DEF001 Tenant A',
    category: 'Services',
    city: 'Mumbai',
    autopilot_enabled: 0,
    score: 0,
  });
  const leadTenantB = await createCompany({
    id: `comp_def001_b_${Date.now()}`,
    user_id: 'usr_def001_b',
    name: 'DEF001 Tenant B',
    category: 'Services',
    city: 'Pune',
    autopilot_enabled: 0,
    score: 0,
  });
  const matchedA = await findCompanyByPublicFormToken(leadTenantA.public_form_token!);
  assert.strictEqual(matchedA?.id, leadTenantA.id);
  assert.strictEqual(await findCompanyByPublicFormToken('invalid_token_xyz'), null);
  const createdLead = await createLead({
    company_id: matchedA!.id,
    name: 'Regression Lead',
    company: 'Acme',
    phone: '+91 90000 11111',
    service: 'Growth Audit',
    stage: 'new',
    intent_score: 70,
    source: 'WebMCP Form',
  });
  assert.strictEqual(createdLead.company_id, leadTenantA.id);
  assert.strictEqual((await getAllLeads(leadTenantB.id)).length, 0, 'Lead must never leak to another tenant');
  console.log('  ✅ DEF-001 Passed: Public lead form, token alias, MCP schema, and tenant routing verified.');

  // ------------------------------------------------------------------
  // 2. DEF-002: WebMCP idempotency & hardened execute handlers
  // ------------------------------------------------------------------
  console.log('DEF-002: Testing WebMCP registration idempotency and error handling...');
  assert.ok(indexHtml.includes('__abga_webmcp_registered'), 'index.html must guard against duplicate WebMCP registration');
  assert.ok(mainTsx.includes('__abga_webmcp_registered'), 'src/main.tsx must guard against duplicate WebMCP registration');

  const scriptMatches = [...indexHtml.matchAll(/<script>([\s\S]*?)<\/script>/gi)];
  const webmcpScript = scriptMatches.find((m) => m[1].includes('registerWebMCP'))?.[1];
  assert.ok(webmcpScript, 'Inline WebMCP registration script must exist in index.html');

  const registeredTools: any[] = [];
  let mockFetchImpl: (url: string, init?: any) => Promise<any> = async () => ({
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ success: true }),
  });

  const sandboxWindow: any = {
    modelContext: {
      registerTool: (tool: any) => registeredTools.push(tool),
    },
  };
  const sandbox = {
    window: sandboxWindow,
    navigator: { modelContext: sandboxWindow.modelContext },
    document: { readyState: 'complete', addEventListener: () => {} },
    localStorage: { getItem: () => 'test-jwt-token' },
    fetch: (url: string, init?: any) => mockFetchImpl(url, init),
    console,
  };
  vm.runInNewContext(webmcpScript, sandbox);
  assert.strictEqual(registeredTools.length, 3, 'Must register exactly 3 WebMCP tools');
  // Execute again to verify duplicate registration guard
  vm.runInNewContext(webmcpScript, sandbox);
  assert.strictEqual(registeredTools.length, 3, 'Re-running WebMCP script must not register duplicate tools');

  const submitTool = registeredTools.find((t) => t.name === 'submit_lead_inquiry');
  const scanTool = registeredTools.find((t) => t.name === 'scan_local_seo_ranks');
  const statusTool = registeredTools.find((t) => t.name === 'get_business_growth_status');
  assert.ok(submitTool && scanTool && statusTool);

  // Client-side missing field rejection
  const missingTokenRes = await submitTool.execute({ name: 'Test', phone: '+91 98765 43210' });
  assert.strictEqual(missingTokenRes.success, false);
  assert.strictEqual(missingTokenRes.status, 400);

  // Alias normalization: public_form_token -> publicFormToken
  let capturedBody: any = null;
  mockFetchImpl = async (_url, init) => {
    capturedBody = JSON.parse(init.body);
    return { ok: true, status: 201, text: async () => JSON.stringify({ success: true, lead: { id: 'ld_1' } }) };
  };
  const aliasRes = await submitTool.execute({ name: 'Test', phone: '+91 98765 43210', public_form_token: 'pft_abc123' });
  assert.strictEqual(aliasRes.success, true);
  assert.strictEqual(capturedBody.publicFormToken, 'pft_abc123');

  // Non-JSON 500 error handling (never throws or claims success)
  mockFetchImpl = async () => ({
    ok: false,
    status: 500,
    text: async () => '<html>Internal Server Error</html>',
  });
  const errRes = await submitTool.execute({ name: 'Test', phone: '+91 98765 43210', publicFormToken: 'pft_abc123' });
  assert.strictEqual(errRes.success, false);
  assert.strictEqual(errRes.status, 500);

  // Health non-OK handling
  const healthErr = await statusTool.execute();
  assert.strictEqual(healthErr.success, false);
  assert.strictEqual(healthErr.status, 500);

  // Rank scan validation + bearer token forwarding
  const badScan = await scanTool.execute({ keyword: 'dentist' });
  assert.strictEqual(badScan.success, false);
  assert.strictEqual(badScan.status, 400);
  let capturedAuth = '';
  mockFetchImpl = async (_url, init) => {
    capturedAuth = init?.headers?.Authorization || '';
    return { ok: false, status: 401, text: async () => JSON.stringify({ error: 'Authentication required' }) };
  };
  const unauthScan = await scanTool.execute({ companyId: 'comp_1', keyword: 'dentist' });
  assert.strictEqual(capturedAuth, 'Bearer test-jwt-token');
  assert.strictEqual(unauthScan.success, false);
  assert.strictEqual(unauthScan.status, 401);
  console.log('  ✅ DEF-002 Passed: WebMCP idempotency, token normalization, auth forwarding, and error handling verified.');

  // ------------------------------------------------------------------
  // 3. RISK-001: Durable, fail-closed emergency stop persistence
  // ------------------------------------------------------------------
  console.log('RISK-001: Testing durable fail-closed emergency stop persistence...');
  const estopFile = path.join(process.cwd(), '.runtime-state', 'emergency_stop.json');
  const originalEstopContent = fs.existsSync(estopFile) ? fs.readFileSync(estopFile, 'utf-8') : null;
  const origNodeEnv = process.env.NODE_ENV;
  const origIsProd = process.env.IS_PRODUCTION;

  try {
    await persistGlobalEmergencyStop(true);
    assert.strictEqual(isGlobalEmergencyStopActive(), true);
    assert.strictEqual(await isGlobalEmergencyStopActiveAsync(), true);
    const savedOn = JSON.parse(fs.readFileSync(estopFile, 'utf-8'));
    assert.strictEqual(savedOn.globalEmergencyStop, true);

    // Ensure no leftover .tmp files exist
    const leftoverTmp = fs.readdirSync(path.dirname(estopFile)).filter((f) => f.endsWith('.tmp'));
    assert.strictEqual(leftoverTmp.length, 0, 'Atomic write must clean up temporary files');

    // Scheduler jobs and tick must skip when emergency stop is active
    const tickPaused = await runSchedulerTick();
    assert.strictEqual(tickPaused.autoPublish.processed, 0);
    assert.strictEqual(tickPaused.queue.processedCount, 0);
    assert.strictEqual((await runAutoPublishJob()).processed, 0);
    assert.strictEqual((await runDailyDigestJob()).companiesProcessed, 0);
    assert.strictEqual((await runHourlyReviewReminderJob()).companiesChecked, 0);

    // Production unawaited sync resume must fail closed
    process.env.NODE_ENV = 'production';
    assert.throws(() => setGlobalEmergencyStop(false), /persistGlobalEmergencyStop/);
    assert.strictEqual(isGlobalEmergencyStopActive(), true);
    delete process.env.NODE_ENV;
    delete process.env.IS_PRODUCTION;

    // Corrupt file must fail closed on both sync and async checks
    fs.writeFileSync(estopFile, '{corrupt json', 'utf-8');
    assert.strictEqual(isGlobalEmergencyStopActive(), true);
    assert.strictEqual(await isGlobalEmergencyStopActiveAsync(), true);
    await hydrateGlobalEmergencyStopFromDb();
    assert.strictEqual(isGlobalEmergencyStopActive(), true, 'Hydration must stay fail-closed when local file is corrupt');

    // Explicit durable recovery resets cleanly
    await persistGlobalEmergencyStop(false);
    assert.strictEqual(isGlobalEmergencyStopActive(), false);
    assert.strictEqual(await isGlobalEmergencyStopActiveAsync(), false);

    // Server wiring verification
    assert.ok(serverTs.includes('await persistGlobalEmergencyStop(emergencyStop)'), 'kill-switch route must await durable persistence');
    assert.ok(!serverTs.includes('await hydrateGlobalEmergencyStopFromDb().catch(() => {})'), 'startup must not silently swallow hydration errors');
  } finally {
    if (origNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = origNodeEnv;
    if (origIsProd === undefined) delete process.env.IS_PRODUCTION;
    else process.env.IS_PRODUCTION = origIsProd;
    if (originalEstopContent !== null) {
      fs.writeFileSync(estopFile, originalEstopContent, 'utf-8');
    } else if (fs.existsSync(estopFile)) {
      fs.unlinkSync(estopFile);
    }
    try { await persistGlobalEmergencyStop(false); } catch {}
  }
  console.log('  ✅ RISK-001 Passed: Atomic fsync persistence, corrupt-state fail-closed, prod sync-resume block, and scheduler pause verified.');

  // ------------------------------------------------------------------
  // 4. RISK-002: Durable Google OAuth state, expiration, replay, tenant binding
  // ------------------------------------------------------------------
  console.log('RISK-002: Testing durable Google OAuth state, expiration, replay prevention, and tenant isolation...');
  const origClientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
  const origClientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
  const origAppUrl = process.env.APP_URL;

  try {
    process.env.GOOGLE_OAUTH_CLIENT_ID = 'test-client-id.apps.googleusercontent.com';
    process.env.GOOGLE_OAUTH_CLIENT_SECRET = 'test-client-secret';
    process.env.APP_URL = 'https://bga.aaditechs.in';

    const initMock = createMockReqRes({ secure: true });
    const created = await createGoogleOAuthAuthorizationUrl(initMock.req, initMock.res, {
      companyId: 'comp_oauth_tenant_a',
      userId: 'usr_oauth_owner_a',
    });
    assert.ok(created && created.url, 'Must build Google OAuth authorization URL');
    const state = new URL(created.url).searchParams.get('state')!;
    assert.ok(state && state.length >= 32, 'State token must be high-entropy');

    const setCookies = initMock.res._getSetCookies();
    const nonceCookieHeader = setCookies.find((c) => c.startsWith('abga_gbp_oauth_nonce='));
    assert.ok(nonceCookieHeader, 'Must issue browser-binding nonce cookie');
    assert.ok(/HttpOnly/i.test(nonceCookieHeader), 'Nonce cookie must be HttpOnly');
    assert.ok(/SameSite=None/i.test(nonceCookieHeader), 'Nonce cookie must be SameSite=None');
    assert.ok(/Secure/i.test(nonceCookieHeader), 'Nonce cookie must be Secure');
    assert.ok(!/Partitioned/i.test(nonceCookieHeader), 'Nonce cookie must not be Partitioned for iframe/popup compatibility');

    const nonce = extractCookieValue(setCookies, 'abga_gbp_oauth_nonce')!;
    assert.ok(nonce);

    // Mismatched nonce cookie must fail AND consume state (single-use burn)
    const badNonceMock = createMockReqRes({ cookie: 'abga_gbp_oauth_nonce=wrong_nonce_value' });
    const badNonceResult = await consumeGoogleOAuthState(badNonceMock.req, badNonceMock.res, state);
    assert.strictEqual(badNonceResult, null, 'Mismatched nonce must be rejected');

    const replayAfterBad = createMockReqRes({ cookie: `abga_gbp_oauth_nonce=${encodeURIComponent(nonce)}` });
    assert.strictEqual(await consumeGoogleOAuthState(replayAfterBad.req, replayAfterBad.res, state), null, 'State burned after failed nonce check');

    // Happy path + replay prevention
    const init2 = createMockReqRes({ secure: true });
    const created2 = await createGoogleOAuthAuthorizationUrl(init2.req, init2.res, {
      companyId: 'comp_oauth_tenant_a',
      userId: 'usr_oauth_owner_a',
    });
    const state2 = new URL(created2!.url).searchParams.get('state')!;
    const nonce2 = extractCookieValue(init2.res._getSetCookies(), 'abga_gbp_oauth_nonce')!;
    const validMock = createMockReqRes({ cookie: `abga_gbp_oauth_nonce=${encodeURIComponent(nonce2)}` });
    const session = await consumeGoogleOAuthState(validMock.req, validMock.res, state2);
    assert.deepStrictEqual(session, { companyId: 'comp_oauth_tenant_a', userId: 'usr_oauth_owner_a' });

    const replayMock = createMockReqRes({ cookie: `abga_gbp_oauth_nonce=${encodeURIComponent(nonce2)}` });
    assert.strictEqual(await consumeGoogleOAuthState(replayMock.req, replayMock.res, state2), null, 'Replayed state must be rejected');

    // Expiration & concurrent race single-use check at DB layer
    const raceState = crypto.randomBytes(32).toString('base64url');
    const raceHash = sha256Hex(raceState);
    const nowMs = Date.now();
    await createGoogleOAuthStateRecord({
      stateHash: raceHash,
      companyId: 'comp_race',
      userId: 'usr_race',
      nonceHash: sha256Hex('nonce_race'),
      redirectUri: 'https://bga.aaditechs.in/api/google/oauth/callback',
      expiresAtMs: nowMs + 5000,
      createdAtMs: nowMs,
    });
    const [race1, race2] = await Promise.all([
      consumeGoogleOAuthStateRecord(raceHash, nowMs),
      consumeGoogleOAuthStateRecord(raceHash, nowMs),
    ]);
    assert.strictEqual([race1, race2].filter(Boolean).length, 1, 'Concurrent consume must succeed strictly once');

    const expHash = sha256Hex(crypto.randomBytes(32).toString('base64url'));
    await createGoogleOAuthStateRecord({
      stateHash: expHash,
      companyId: 'comp_exp',
      userId: 'usr_exp',
      nonceHash: sha256Hex('nonce_exp'),
      redirectUri: 'https://bga.aaditechs.in/api/google/oauth/callback',
      expiresAtMs: nowMs + 1000,
      createdAtMs: nowMs,
    });
    assert.strictEqual(await consumeGoogleOAuthStateRecord(expHash, nowMs + 2000), null, 'Expired state must be rejected');

    // Redirect URI mismatch protection
    const init3 = createMockReqRes({ secure: true });
    const created3 = await createGoogleOAuthAuthorizationUrl(init3.req, init3.res, {
      companyId: 'comp_oauth_tenant_a',
      userId: 'usr_oauth_owner_a',
    });
    const state3 = new URL(created3!.url).searchParams.get('state')!;
    const nonce3 = extractCookieValue(init3.res._getSetCookies(), 'abga_gbp_oauth_nonce')!;
    process.env.APP_URL = 'https://other.example.com';
    const mismatchMock = createMockReqRes({ cookie: `abga_gbp_oauth_nonce=${encodeURIComponent(nonce3)}` });
    assert.strictEqual(await consumeGoogleOAuthState(mismatchMock.req, mismatchMock.res, state3), null, 'Redirect URI mismatch must be rejected');

    // Migration & schema registration check
    assert.ok(MIGRATIONS.some((m) => m.name === '018_google_oauth_states'), 'Migration 018_google_oauth_states must exist');
    assert.ok(CANONICAL_REQUIRED_TABLES.includes('google_oauth_states'));
    assert.ok(CANONICAL_EXPECTED_INDEXES.google_oauth_states.includes('idx_gos_company_user'));
    assert.ok(CANONICAL_EXPECTED_CONSTRAINTS.google_oauth_states.includes('PRIMARY'));
    const schemaSql = fs.readFileSync(path.join(process.cwd(), 'schema.sql'), 'utf-8');
    assert.ok(schemaSql.includes('CREATE TABLE IF NOT EXISTS `google_oauth_states`'));
    assert.ok(serverTs.includes('user.id !== session.userId'), 'Callback must enforce user ID binding');
    assert.ok(serverTs.includes('company.id !== session.companyId'), 'Callback must enforce company ID binding');
  } finally {
    if (origClientId === undefined) delete process.env.GOOGLE_OAUTH_CLIENT_ID;
    else process.env.GOOGLE_OAUTH_CLIENT_ID = origClientId;
    if (origClientSecret === undefined) delete process.env.GOOGLE_OAUTH_CLIENT_SECRET;
    else process.env.GOOGLE_OAUTH_CLIENT_SECRET = origClientSecret;
    if (origAppUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = origAppUrl;
  }
  console.log('  ✅ RISK-002 Passed: Durable hashed state, expiration, replay/race prevention, redirect URI & tenant binding verified.');

  // ------------------------------------------------------------------
  // 5. RISK-003: Mandatory scheduler authorization in every environment
  // ------------------------------------------------------------------
  console.log('RISK-003: Testing mandatory scheduler authorization in all environments...');
  assert.strictEqual(evaluateSchedulerAuthorization({}).authorized, false);
  assert.strictEqual(evaluateSchedulerAuthorization({ headerSecret: 'anything', expectedSecret: '' }).authorized, false);
  assert.strictEqual(evaluateSchedulerAuthorization({ headerSecret: 'wrong', expectedSecret: 'correct-secret' }).authorized, false);
  assert.strictEqual(evaluateSchedulerAuthorization({ headerSecret: '', expectedSecret: 'correct-secret', isPlatformAdmin: false }).authorized, false);
  assert.deepStrictEqual(
    evaluateSchedulerAuthorization({ headerSecret: 'correct-secret', expectedSecret: 'correct-secret' }),
    { authorized: true, reason: 'CRON_SECRET', status: 200 }
  );
  assert.deepStrictEqual(
    evaluateSchedulerAuthorization({ headerSecret: '', expectedSecret: '', isPlatformAdmin: true }),
    { authorized: true, reason: 'PLATFORM_ADMIN', status: 200 }
  );
  assert.ok(!serverTs.includes('if (isProductionEnvironment() || expectedSecret)'), 'Scheduler auth must not be skipped in non-production');
  assert.ok(serverTs.includes('evaluateSchedulerAuthorization('), 'Scheduler endpoint must use evaluateSchedulerAuthorization');
  console.log('  ✅ RISK-003 Passed: Scheduler authorization is mandatory in every environment.');

  // ------------------------------------------------------------------
  // 6. Google review reconciliation sanity check
  // ------------------------------------------------------------------
  console.log('Reconciliation: Checking Google review reply readback matcher...');
  assert.strictEqual(
    approvedReplyMatches(
      { comment: 'Thank you for visiting!', updateTime: '2026-12-18T10:00:00Z', reviewReplyState: 'APPROVED' },
      'Thank you for visiting!'
    ),
    true
  );
  assert.strictEqual(
    approvedReplyMatches(
      { comment: 'Thank you for visiting!', updateTime: '2026-12-18T10:00:00Z', reviewReplyState: 'PENDING' },
      'Thank you for visiting!'
    ),
    false
  );
  assert.strictEqual(
    approvedReplyMatches(
      { comment: 'Different reply', updateTime: '2026-12-18T10:00:00Z', reviewReplyState: 'APPROVED' },
      'Thank you for visiting!'
    ),
    false
  );
  console.log('  ✅ Reconciliation sanity check passed.');

  console.log('\n🎉 ALL DEFECT REMEDIATION REGRESSION TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('❌ Defect remediation regression test failed:', err);
  process.exit(1);
});
