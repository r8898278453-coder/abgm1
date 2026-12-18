import assert from 'assert';
import fs from 'fs';
import path from 'path';
import vm from 'vm';
import http from 'http';
import crypto from 'crypto';
import { execFileSync } from 'child_process';
import express, { type Request, type Response } from 'express';
import {
  createGoogleOAuthAuthorizationUrl,
  consumeGoogleOAuthState,
  sha256Hex,
} from '../server/googleOAuth';
import {
  createGoogleOAuthStateRecord,
  consumeGoogleOAuthStateRecord,
  createCompany,
  createCustomDomain,
  updateCustomDomainStatus,
  upsertWebsiteConfig,
  findCompanyByPublicFormToken,
  getAllLeads,
  enqueueJob,
  deleteSystemSetting,
  getSystemSetting,
  setSystemSetting,
} from '../server/db';
import { createPublicLeadHandler, handlePublicFormContext } from '../server/publicLeads';
import {
  setGlobalEmergencyStop,
  persistGlobalEmergencyStop,
  isGlobalEmergencyStopActive,
  isGlobalEmergencyStopActiveAsync,
  hydrateGlobalEmergencyStopFromDb,
  executeAutonomousAction,
  getEmergencyStopMemorySnapshot,
  restoreEmergencyStopMemorySnapshot,
} from '../server/autonomousEngine';
import { evaluateSchedulerAuthorization } from '../server/security';
import {
  runSchedulerTick,
  runAutoPublishJob,
  runDailyDigestJob,
  runHourlyReviewReminderJob,
  createSchedulerTickHandler,
} from '../server/scheduler';
import {
  validateStagingDatabaseConfig,
  verifyConnectedDatabaseIdentity,
  validateStagingDatabaseTarget,
  assertLeastPrivilegeGrants,
  readOriginalEmergencyStopSettingSafely,
} from '../server/scripts/stagingAcceptance';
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

function httpJsonRequest(
  port: number,
  options: { method: 'GET' | 'POST'; path: string; host: string; origin?: string; headers?: Record<string, string>; body?: any }
): Promise<{ status: number; json: any }> {
  return new Promise((resolve, reject) => {
    const payload = options.body !== undefined ? JSON.stringify(options.body) : undefined;
    const headers: Record<string, string | number> = {
      Host: options.host,
      ...(options.headers || {}),
    };
    if (options.origin) headers.Origin = options.origin;
    if (payload !== undefined) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(payload);
    }

    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: options.path,
        method: options.method,
        headers,
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => { raw += chunk; });
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode || 0, json: JSON.parse(raw) });
          } catch {
            resolve({ status: res.statusCode || 0, json: { raw } });
          }
        });
      }
    );
    req.on('error', reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

async function runTests() {
  console.log('🧪 Starting ABGM Defect Remediation Behavioral Tests (DEF-001, DEF-002, RISK-001..003)...\n');

  const indexHtml = fs.readFileSync(path.join(process.cwd(), 'index.html'), 'utf-8');
  const mainTsx = fs.readFileSync(path.join(process.cwd(), 'src', 'main.tsx'), 'utf-8');
  const serverTs = fs.readFileSync(path.join(process.cwd(), 'server.ts'), 'utf-8');
  const mcpCard = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'public', '.well-known', 'mcp', 'server-card.json'), 'utf-8'));

  // ------------------------------------------------------------------
  // 1. DEF-001: Real HTTP multi-tenant automatic public lead routing
  // ------------------------------------------------------------------
  console.log('DEF-001: Testing real HTTP multi-tenant automatic public lead capture...');
  assert.ok(/<form[^>]+action=["']\/api\/public\/leads["'][^>]+method=["']POST["']/i.test(indexHtml), 'Form must POST to /api/public/leads');
  assert.ok(/<input[^>]+name=["']phone["'][^>]+required/i.test(indexHtml), 'Phone input must be required in index.html');
  assert.ok(!/<input[^>]+name=["']email["'][^>]+required/i.test(indexHtml), 'Email input should be optional');
  assert.ok(!/<input[^>]+name=["']publicFormToken["']/i.test(indexHtml), 'Ordinary customers must NOT be asked to enter publicFormToken in index.html');
  assert.ok(!indexHtml.includes('id="lead-form-token"'), 'Manual token input field must be removed from index.html');

  const submitToolCard = mcpCard.tools.find((t: any) => t.name === 'submit_lead_inquiry');
  assert.ok(submitToolCard, 'MCP server card must declare submit_lead_inquiry');
  assert.deepStrictEqual(submitToolCard.inputSchema.required, ['name', 'phone']);
  assert.ok(submitToolCard.inputSchema.properties.public_form_token, 'MCP card must document public_form_token alias');

  const suffix = `${Date.now()}`;
  const tenantA = await createCompany({
    id: `comp_def001_a_${suffix}`,
    user_id: `usr_def001_a_${suffix}`,
    name: 'Tenant A Clinic',
    category: 'Healthcare',
    city: 'Mumbai',
    autopilot_enabled: 0,
    score: 0,
  });
  const tenantB = await createCompany({
    id: `comp_def001_b_${suffix}`,
    user_id: `usr_def001_b_${suffix}`,
    name: 'Tenant B Salon',
    category: 'Beauty',
    city: 'Pune',
    autopilot_enabled: 0,
    score: 0,
  });
  const subA = `tenanta${suffix.slice(-5)}`;
  const subB = `tenantb${suffix.slice(-5)}`;
  await upsertWebsiteConfig({ company_id: tenantA.id, subdomain: subA, enable_inquiry_form: true });
  await upsertWebsiteConfig({ company_id: tenantB.id, subdomain: subB, enable_inquiry_form: true });

  const hostA = `clinic-a-${suffix}.example.test`;
  const hostBActive = `salon-b-${suffix}.example.test`;
  const hostBPending = `pending-b-${suffix}.example.test`;
  const domA = await createCustomDomain({ company_id: tenantA.id, domain: hostA, status: 'pending_verification' });
  await updateCustomDomainStatus(domA.id, 'active', 'active', tenantA.id);
  const domBActive = await createCustomDomain({ company_id: tenantB.id, domain: hostBActive, status: 'pending_verification' });
  await updateCustomDomainStatus(domBActive.id, 'active', 'active', tenantB.id);
  await createCustomDomain({ company_id: tenantB.id, domain: hostBPending, status: 'pending_verification' });

  const testApp = express();
  testApp.use(express.json());
  testApp.use(express.urlencoded({ extended: true }));
  testApp.get('/api/public/forms/context', handlePublicFormContext);
  testApp.post(['/api/public/leads', '/api/public/lead'], createPublicLeadHandler());

  const httpServer = http.createServer(testApp);
  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const port = (httpServer.address() as { port: number }).port;

  try {
    // 1a. Non-sensitive context check on verified domain (no ID/token leaked)
    const ctxA = await httpJsonRequest(port, { method: 'GET', path: '/api/public/forms/context', host: hostA });
    assert.strictEqual(ctxA.status, 200);
    assert.strictEqual(ctxA.json.routed, true);
    assert.strictEqual(ctxA.json.businessName, 'Tenant A Clinic');
    assert.strictEqual(ctxA.json.inquiryEnabled, true);
    assert.strictEqual(ctxA.json.company_id, undefined, 'Context must not expose company_id');
    assert.strictEqual(ctxA.json.publicFormToken, undefined, 'Context must not expose publicFormToken');

    // 1b. Automatic verified custom-domain routing (NO token entered by customer)
    const autoDomainRes = await httpJsonRequest(port, {
      method: 'POST',
      path: '/api/public/leads',
      host: hostA,
      body: { name: 'Customer A', phone: '+91 90000 11111', service: 'Consultation' },
    });
    assert.strictEqual(autoDomainRes.status, 201);
    assert.strictEqual(autoDomainRes.json.routingMethod, 'custom_domain');
    assert.ok(autoDomainRes.json.lead?.id);

    // 1c. Automatic tenant subdomain routing (NO token entered by customer)
    const autoSubRes = await httpJsonRequest(port, {
      method: 'POST',
      path: '/api/public/leads',
      host: `${subB}.bga.aaditechs.in`,
      body: { name: 'Customer B Sub', phone: '+91 90000 22222' },
    });
    assert.strictEqual(autoSubRes.status, 201);
    assert.strictEqual(autoSubRes.json.routingMethod, 'subdomain');

    // 1d. API / WebMCP token + snake_case alias compatibility
    const tokenRes = await httpJsonRequest(port, {
      method: 'POST',
      path: '/api/public/leads',
      host: 'bga.aaditechs.in',
      body: { name: 'API Lead A', phone: '+91 90000 33333', public_form_token: tenantA.public_form_token },
    });
    assert.strictEqual(tokenRes.status, 201);
    assert.strictEqual(tokenRes.json.routingMethod, 'public_form_token');

    // 1e. Missing route on root platform host -> strict 400 (NO default tenant fallback)
    const rootNoToken = await httpJsonRequest(port, {
      method: 'POST',
      path: '/api/public/leads',
      host: 'bga.aaditechs.in',
      body: { name: 'Unrouted', phone: '+91 90000 44444' },
    });
    assert.strictEqual(rootNoToken.status, 400);
    assert.strictEqual(rootNoToken.json.code, 'MISSING_TENANT_ROUTE');

    // 1f. Unverified custom domain -> strict 403
    const unverifiedRes = await httpJsonRequest(port, {
      method: 'POST',
      path: '/api/public/leads',
      host: hostBPending,
      body: { name: 'Pending Host', phone: '+91 90000 55555' },
    });
    assert.strictEqual(unverifiedRes.status, 403);
    assert.strictEqual(unverifiedRes.json.code, 'DOMAIN_NOT_VERIFIED');

    // 1g. Token + host mismatch -> strict 403
    const mismatchRes = await httpJsonRequest(port, {
      method: 'POST',
      path: '/api/public/leads',
      host: hostA,
      body: { name: 'Spoofed', phone: '+91 90000 66666', publicFormToken: tenantB.public_form_token },
    });
    assert.strictEqual(mismatchRes.status, 403);
    assert.strictEqual(mismatchRes.json.code, 'TENANT_ROUTING_MISMATCH');

    // 1h. Cross-tenant Origin mismatch -> strict 403 (host-routed AND token-routed root domain!)
    const originMismatch = await httpJsonRequest(port, {
      method: 'POST',
      path: '/api/public/leads',
      host: hostA,
      origin: `https://${hostBActive}`,
      body: { name: 'Bad Origin', phone: '+91 90000 77777' },
    });
    assert.strictEqual(originMismatch.status, 403);
    assert.strictEqual(originMismatch.json.code, 'ORIGIN_TENANT_MISMATCH');

    // DEF-007: Token-routed submission on platform root domain with cross-tenant active Origin -> 403
    const tokenOriginMismatch = await httpJsonRequest(port, {
      method: 'POST',
      path: '/api/public/leads',
      host: 'bga.aaditechs.in',
      origin: `https://${hostBActive}`,
      body: { name: 'Token Origin Spoof', phone: '+91 90000 77778', publicFormToken: tenantA.public_form_token },
    });
    assert.strictEqual(tokenOriginMismatch.status, 403);
    assert.strictEqual(tokenOriginMismatch.json.code, 'ORIGIN_TENANT_MISMATCH');

    // DEF-007: Token-routed submission on platform root domain with unverified registered Origin -> 403
    const tokenUnverifiedOrigin = await httpJsonRequest(port, {
      method: 'POST',
      path: '/api/public/leads',
      host: 'bga.aaditechs.in',
      origin: `https://${hostBPending}`,
      body: { name: 'Token Unverified Origin', phone: '+91 90000 77779', publicFormToken: tenantA.public_form_token },
    });
    assert.strictEqual(tokenUnverifiedOrigin.status, 403);
    assert.strictEqual(tokenUnverifiedOrigin.json.code, 'ORIGIN_DOMAIN_NOT_VERIFIED');

    // DEF-007 positive cases: matching tenant Origin, platform root Origin, and unregistered static export Origin
    const tokenOwnOrigin = await httpJsonRequest(port, {
      method: 'POST',
      path: '/api/public/leads',
      host: 'bga.aaditechs.in',
      origin: `https://${hostA}`,
      body: { name: 'Own Origin Lead', phone: '+91 90000 77780', publicFormToken: tenantA.public_form_token },
    });
    assert.strictEqual(tokenOwnOrigin.status, 201);
    const tokenRootOrigin = await httpJsonRequest(port, {
      method: 'POST',
      path: '/api/public/leads',
      host: 'bga.aaditechs.in',
      origin: 'https://bga.aaditechs.in',
      body: { name: 'Root Origin Lead', phone: '+91 90000 77781', publicFormToken: tenantA.public_form_token },
    });
    assert.strictEqual(tokenRootOrigin.status, 201);
    const tokenStaticExportOrigin = await httpJsonRequest(port, {
      method: 'POST',
      path: '/api/public/leads',
      host: 'bga.aaditechs.in',
      origin: 'https://customer-static-export.example',
      body: { name: 'Static Export Lead', phone: '+91 90000 77782', publicFormToken: tenantA.public_form_token },
    });
    assert.strictEqual(tokenStaticExportOrigin.status, 201);

    // 1i. Conflicting token aliases -> strict 400
    const conflictAliases = await httpJsonRequest(port, {
      method: 'POST',
      path: '/api/public/leads',
      host: 'bga.aaditechs.in',
      body: {
        name: 'Conflict',
        phone: '+91 90000 88888',
        publicFormToken: tenantA.public_form_token,
        public_form_token: tenantB.public_form_token,
      },
    });
    assert.strictEqual(conflictAliases.status, 400);

    // 1j. Invalid token -> strict 400
    const badToken = await httpJsonRequest(port, {
      method: 'POST',
      path: '/api/public/leads',
      host: 'bga.aaditechs.in',
      body: { name: 'Bad Tok', phone: '+91 90000 99999', publicFormToken: 'pft_invalid_does_not_exist' },
    });
    assert.strictEqual(badToken.status, 400);
    assert.strictEqual(badToken.json.code, 'UNKNOWN_OR_REVOKED_TOKEN');
    assert.strictEqual(await findCompanyByPublicFormToken('pft_invalid_does_not_exist'), null);

    // 1k. Disabled / revoked inquiry form -> strict 403 for BOTH domain & token routing
    await upsertWebsiteConfig({ company_id: tenantB.id, enable_inquiry_form: false });
    const disabledDomain = await httpJsonRequest(port, {
      method: 'POST',
      path: '/api/public/leads',
      host: hostBActive,
      body: { name: 'After Disable Domain', phone: '+91 91111 00001' },
    });
    assert.strictEqual(disabledDomain.status, 403);
    assert.strictEqual(disabledDomain.json.code, 'INQUIRY_FORM_DISABLED');
    const disabledToken = await httpJsonRequest(port, {
      method: 'POST',
      path: '/api/public/leads',
      host: 'bga.aaditechs.in',
      body: { name: 'After Disable Token', phone: '+91 91111 00002', publicFormToken: tenantB.public_form_token },
    });
    assert.strictEqual(disabledToken.status, 403);
    assert.strictEqual(disabledToken.json.code, 'INQUIRY_FORM_DISABLED');

    // 1l. Verify strict CRM tenant isolation (Tenant A: 2 original + 3 valid DEF-007 Origin leads = 5; Tenant B: 1)
    const leadsA = await getAllLeads(tenantA.id);
    const leadsB = await getAllLeads(tenantB.id);
    assert.strictEqual(leadsA.length, 5, 'Tenant A should have exactly 5 leads');
    assert.strictEqual(leadsB.length, 1, 'Tenant B should have exactly 1 lead');
    assert.ok(leadsA.every((l) => l.company_id === tenantA.id));
    assert.ok(leadsB.every((l) => l.company_id === tenantB.id));
    assert.ok(!leadsA.some((l) => l.name === 'Customer B Sub'));
    assert.ok(!leadsB.some((l) => l.name === 'Customer A'));
    assert.ok(!leadsA.some((l) => l.name === 'Token Origin Spoof'));
    assert.ok(!leadsA.some((l) => l.name === 'Token Unverified Origin'));
  } finally {
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  }
  console.log('  ✅ DEF-001 Passed: Real HTTP automatic domain/subdomain routing, rejections, and zero cross-tenant leakage verified.');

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
    document: {
      readyState: 'complete',
      addEventListener: () => {},
      getElementById: () => null,
    },
    localStorage: { getItem: () => 'test-jwt-token' },
    fetch: (url: string, init?: any) => mockFetchImpl(url, init),
    console,
  };
  vm.runInNewContext(webmcpScript, sandbox);
  assert.strictEqual(registeredTools.length, 3, 'Must register exactly 3 WebMCP tools');
  vm.runInNewContext(webmcpScript, sandbox);
  assert.strictEqual(registeredTools.length, 3, 'Re-running WebMCP script must not register duplicate tools');

  const submitTool = registeredTools.find((t) => t.name === 'submit_lead_inquiry');
  const scanTool = registeredTools.find((t) => t.name === 'scan_local_seo_ranks');
  const statusTool = registeredTools.find((t) => t.name === 'get_business_growth_status');
  assert.ok(submitTool && scanTool && statusTool);

  // Missing required name/phone rejected client-side
  const missingPhone = await submitTool.execute({ name: 'Test' });
  assert.strictEqual(missingPhone.success, false);
  assert.strictEqual(missingPhone.status, 400);

  // Host-routed call without token forwards cleanly (server decides routing)
  let capturedBody: any = null;
  mockFetchImpl = async (_url, init) => {
    capturedBody = JSON.parse(init.body);
    return { ok: true, status: 201, text: async () => JSON.stringify({ success: true, lead: { id: 'ld_host' } }) };
  };
  const hostRoutedRes = await submitTool.execute({ name: 'Host User', phone: '+91 98765 43210' });
  assert.strictEqual(hostRoutedRes.success, true);
  assert.strictEqual(capturedBody.publicFormToken, undefined);

  // Alias normalization: public_form_token -> publicFormToken
  const aliasRes = await submitTool.execute({ name: 'Test', phone: '+91 98765 43210', public_form_token: 'pft_abc123' });
  assert.strictEqual(aliasRes.success, true);
  assert.strictEqual(capturedBody.publicFormToken, 'pft_abc123');

  // Non-JSON 500 error handling
  mockFetchImpl = async () => ({ ok: false, status: 500, text: async () => '<html>Internal Server Error</html>' });
  const errRes = await submitTool.execute({ name: 'Test', phone: '+91 98765 43210', publicFormToken: 'pft_abc123' });
  assert.strictEqual(errRes.success, false);
  assert.strictEqual(errRes.status, 500);
  const healthErr = await statusTool.execute();
  assert.strictEqual(healthErr.success, false);
  assert.strictEqual(healthErr.status, 500);

  // Rank scan validation + bearer forwarding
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
  console.log('  ✅ DEF-002 Passed: WebMCP idempotency, host routing, token normalization, auth forwarding, and error handling verified.');

  // ------------------------------------------------------------------
  // 3. RISK-001: Emergency stop deployment safety (all 7 scenarios)
  // ------------------------------------------------------------------
  console.log('RISK-001: Testing emergency stop upgrade safety, restart, concurrency, corruption, and DB outage...');
  const estopFile = path.join(process.cwd(), '.runtime-state', 'emergency_stop.json');
  const legacyEstopFile = path.join(process.cwd(), 'uploads', '.emergency_stop.json');
  const originalEstopContent = fs.existsSync(estopFile) ? fs.readFileSync(estopFile, 'utf-8') : null;
  const originalLegacyContent = fs.existsSync(legacyEstopFile) ? fs.readFileSync(legacyEstopFile, 'utf-8') : null;
  const origNodeEnv = process.env.NODE_ENV;
  const origIsProd = process.env.IS_PRODUCTION;

  try {
    // 3a. Legacy uploads/.emergency_stop.json stopped state preserved across upgrade
    await persistGlobalEmergencyStop(false);
    fs.mkdirSync(path.dirname(legacyEstopFile), { recursive: true });
    fs.writeFileSync(
      legacyEstopFile,
      JSON.stringify({ globalEmergencyStop: true, updatedAt: new Date(Date.now() - 10_000).toISOString() }),
      'utf-8'
    );
    await hydrateGlobalEmergencyStopFromDb();
    assert.strictEqual(isGlobalEmergencyStopActive(), true, 'Upgrade must preserve stopped=true from legacy uploads/.emergency_stop.json');
    assert.strictEqual(fs.existsSync(legacyEstopFile), false, 'Migrated valid legacy file should be cleaned up after durable write');
    assert.strictEqual(JSON.parse(fs.readFileSync(estopFile, 'utf-8')).globalEmergencyStop, true);

    // 3b. Real process restart verification via fresh Node/tsx child process
    const restartOut = execFileSync(
      process.execPath,
      [
        '--import', 'tsx',
        '-e',
        "import { isGlobalEmergencyStopActiveAsync } from './server/autonomousEngine'; const v = await isGlobalEmergencyStopActiveAsync(); console.log('STOPPED=' + v);",
      ],
      { encoding: 'utf-8', env: { ...process.env, NODE_ENV: 'test' } }
    );
    assert.ok(restartOut.includes('STOPPED=true'), `Fresh process restart must observe stopped=true, got: ${restartOut}`);

    // 3c. Corrupt legacy file stays fail-closed and is NOT silently deleted
    fs.writeFileSync(legacyEstopFile, '{broken-legacy', 'utf-8');
    await hydrateGlobalEmergencyStopFromDb();
    assert.strictEqual(isGlobalEmergencyStopActive(), true, 'Corrupt legacy file must fail closed');
    assert.strictEqual(fs.existsSync(legacyEstopFile), true, 'Corrupt legacy file must be preserved for operator inspection');
    fs.unlinkSync(legacyEstopFile);

    // 3d. Atomic write leaves no leftover .tmp files + scheduler & autonomous execution halt
    await persistGlobalEmergencyStop(true);
    const leftoverTmp = fs.readdirSync(path.dirname(estopFile)).filter((f) => f.endsWith('.tmp'));
    assert.strictEqual(leftoverTmp.length, 0, 'Atomic write must clean up temporary files');
    const tickPaused = await runSchedulerTick();
    assert.strictEqual(tickPaused.autoPublish.processed, 0);
    assert.strictEqual(tickPaused.queue.processedCount, 0);
    assert.strictEqual((await runAutoPublishJob()).processed, 0);
    assert.strictEqual((await runDailyDigestJob()).companiesProcessed, 0);
    assert.strictEqual((await runHourlyReviewReminderJob()).companiesChecked, 0);
    const blockedAction = await executeAutonomousAction('nonexistent_action_while_stopped');
    assert.strictEqual(blockedAction.status, 'BLOCKED', 'Autonomous action execution must halt while emergency stop is active');

    // 3e. Production DB outage fails closed on sync resume, persist, check, and hydration
    process.env.NODE_ENV = 'production';
    assert.throws(() => setGlobalEmergencyStop(false), /persistGlobalEmergencyStop/);
    assert.strictEqual(isGlobalEmergencyStopActive(), true);
    await assert.rejects(() => persistGlobalEmergencyStop(false), /Emergency stop durable persistence failed/);
    assert.strictEqual(await isGlobalEmergencyStopActiveAsync(), true, 'DB outage in prod must fail closed');
    await assert.rejects(() => hydrateGlobalEmergencyStopFromDb(), /DATABASE_UNAVAILABLE/);
    delete process.env.NODE_ENV;
    delete process.env.IS_PRODUCTION;

    // 3f. Corrupt local runtime file fails closed across sync, async, and hydration
    fs.writeFileSync(estopFile, '{corrupt json', 'utf-8');
    assert.strictEqual(isGlobalEmergencyStopActive(), true);
    assert.strictEqual(await isGlobalEmergencyStopActiveAsync(), true);
    await hydrateGlobalEmergencyStopFromDb();
    assert.strictEqual(isGlobalEmergencyStopActive(), true, 'Hydration must stay fail-closed when local file is corrupt');

    // 3g. Concurrent stop vs resume race (serialized queue + stop wins)
    await persistGlobalEmergencyStop(false);
    await Promise.all([
      persistGlobalEmergencyStop(false),
      persistGlobalEmergencyStop(true),
    ]);
    assert.strictEqual(await isGlobalEmergencyStopActiveAsync(), true, 'Concurrent stop/resume must leave system stopped');

    // Clean recovery back to false
    await persistGlobalEmergencyStop(false);
    assert.strictEqual(isGlobalEmergencyStopActive(), false);
    assert.strictEqual(await isGlobalEmergencyStopActiveAsync(), false);

    assert.ok(serverTs.includes('await persistGlobalEmergencyStop(emergencyStop)'), 'kill-switch route must await durable persistence');
    assert.ok(!serverTs.includes('await hydrateGlobalEmergencyStopFromDb().catch(() => {})'), 'startup must not silently swallow hydration errors');
  } finally {
    if (origNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = origNodeEnv;
    if (origIsProd === undefined) delete process.env.IS_PRODUCTION;
    else process.env.IS_PRODUCTION = origIsProd;
    if (originalEstopContent !== null) fs.writeFileSync(estopFile, originalEstopContent, 'utf-8');
    else if (fs.existsSync(estopFile)) fs.unlinkSync(estopFile);
    if (originalLegacyContent !== null) fs.writeFileSync(legacyEstopFile, originalLegacyContent, 'utf-8');
    else if (fs.existsSync(legacyEstopFile)) fs.unlinkSync(legacyEstopFile);
    try { await persistGlobalEmergencyStop(false); } catch {}
  }
  console.log('  ✅ RISK-001 Passed: Legacy migration, process restart, concurrency, corruption, DB outage, and execution gating verified.');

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
    assert.ok(created && created.url);
    const state = new URL(created.url).searchParams.get('state')!;
    assert.ok(state && state.length >= 32);

    const setCookies = initMock.res._getSetCookies();
    const nonceCookieHeader = setCookies.find((c) => c.startsWith('abga_gbp_oauth_nonce='));
    assert.ok(nonceCookieHeader && /HttpOnly/i.test(nonceCookieHeader) && /SameSite=None/i.test(nonceCookieHeader) && /Secure/i.test(nonceCookieHeader) && !/Partitioned/i.test(nonceCookieHeader));
    const nonce = extractCookieValue(setCookies, 'abga_gbp_oauth_nonce')!;

    const badNonceMock = createMockReqRes({ cookie: 'abga_gbp_oauth_nonce=wrong_nonce_value' });
    assert.strictEqual(await consumeGoogleOAuthState(badNonceMock.req, badNonceMock.res, state), null);
    const replayAfterBad = createMockReqRes({ cookie: `abga_gbp_oauth_nonce=${encodeURIComponent(nonce)}` });
    assert.strictEqual(await consumeGoogleOAuthState(replayAfterBad.req, replayAfterBad.res, state), null);

    const init2 = createMockReqRes({ secure: true });
    const created2 = await createGoogleOAuthAuthorizationUrl(init2.req, init2.res, {
      companyId: 'comp_oauth_tenant_a',
      userId: 'usr_oauth_owner_a',
    });
    const state2 = new URL(created2!.url).searchParams.get('state')!;
    const nonce2 = extractCookieValue(init2.res._getSetCookies(), 'abga_gbp_oauth_nonce')!;
    const validMock = createMockReqRes({ cookie: `abga_gbp_oauth_nonce=${encodeURIComponent(nonce2)}` });
    assert.deepStrictEqual(await consumeGoogleOAuthState(validMock.req, validMock.res, state2), {
      companyId: 'comp_oauth_tenant_a',
      userId: 'usr_oauth_owner_a',
    });
    const replayMock = createMockReqRes({ cookie: `abga_gbp_oauth_nonce=${encodeURIComponent(nonce2)}` });
    assert.strictEqual(await consumeGoogleOAuthState(replayMock.req, replayMock.res, state2), null);

    const raceHash = sha256Hex(crypto.randomBytes(32).toString('base64url'));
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
    assert.strictEqual([race1, race2].filter(Boolean).length, 1);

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
    assert.strictEqual(await consumeGoogleOAuthStateRecord(expHash, nowMs + 2000), null);

    const init3 = createMockReqRes({ secure: true });
    const created3 = await createGoogleOAuthAuthorizationUrl(init3.req, init3.res, {
      companyId: 'comp_oauth_tenant_a',
      userId: 'usr_oauth_owner_a',
    });
    const state3 = new URL(created3!.url).searchParams.get('state')!;
    const nonce3 = extractCookieValue(init3.res._getSetCookies(), 'abga_gbp_oauth_nonce')!;
    process.env.APP_URL = 'https://other.example.com';
    const mismatchMock = createMockReqRes({ cookie: `abga_gbp_oauth_nonce=${encodeURIComponent(nonce3)}` });
    assert.strictEqual(await consumeGoogleOAuthState(mismatchMock.req, mismatchMock.res, state3), null);

    assert.ok(MIGRATIONS.some((m) => m.name === '018_google_oauth_states'));
    assert.ok(CANONICAL_REQUIRED_TABLES.includes('google_oauth_states'));
    assert.strictEqual(CANONICAL_REQUIRED_TABLES.length, 34);
    assert.ok(CANONICAL_EXPECTED_INDEXES.google_oauth_states.includes('idx_gos_company_user'));
    assert.ok(CANONICAL_EXPECTED_CONSTRAINTS.google_oauth_states.includes('PRIMARY'));
    const schemaSql = fs.readFileSync(path.join(process.cwd(), 'schema.sql'), 'utf-8');
    assert.ok(schemaSql.includes('CREATE TABLE IF NOT EXISTS `google_oauth_states`'));
    assert.ok(serverTs.includes('user.id !== session.userId'));
    assert.ok(serverTs.includes('company.id !== session.companyId'));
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
  // 5. RISK-003: Mandatory scheduler authorization in all environments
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
  assert.ok(!serverTs.includes('if (isProductionEnvironment() || expectedSecret)'));
  assert.ok(serverTs.includes('createSchedulerTickHandler('));
  const schedulerTs = fs.readFileSync(path.join(process.cwd(), 'server', 'scheduler.ts'), 'utf-8');
  assert.ok(schedulerTs.includes('evaluateSchedulerAuthorization('));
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
  console.log('  ✅ Reconciliation matcher passed.');

  // ------------------------------------------------------------------
  // 7. DEF-003 & DEF-008: Staging database isolation, @@hostname, least-privilege & fresh-DB guard
  // ------------------------------------------------------------------
  console.log('DEF-003 & DEF-008: Testing staging database isolation, @@hostname, least-privilege grants & fresh-DB guard...');
  const validStgEnv = {
    STAGING_ACCEPTANCE_ALLOWED: 'true',
    NODE_ENV: 'test',
    STAGING_DB_ALLOWLIST: 'abgm_staging_test,abgm_ci_disposable',
    STAGING_EXPECTED_DB_NAME: 'abgm_staging_test',
    STAGING_ALLOWED_DB_HOSTS: '127.0.0.1,localhost',
    STAGING_ALLOWED_SERVER_HOSTS: 'ci-mysql,stg-mysql-01',
    STAGING_EXPECTED_DB_USER: 'stg_runner',
    DB_HOST: '127.0.0.1',
    DB_NAME: 'abgm_staging_test',
    DB_USER: 'stg_runner',
  };
  const parsedCfg = validateStagingDatabaseConfig(validStgEnv);
  assert.strictEqual(parsedCfg.expectedDbName, 'abgm_staging_test');
  assert.strictEqual(parsedCfg.configuredHost, '127.0.0.1');
  assert.strictEqual(parsedCfg.expectedDbUser, 'stg_runner');

  const verifiedIdentity = verifyConnectedDatabaseIdentity(
    { dbName: 'abgm_staging_test', serverHost: 'ci-mysql', currentUser: 'stg_runner@%' },
    validStgEnv
  );
  assert.strictEqual(verifiedIdentity.dbName, 'abgm_staging_test');
  assert.strictEqual(verifiedIdentity.configuredHost, '127.0.0.1');
  assert.strictEqual(verifiedIdentity.serverHost, 'ci-mysql');

  // Negative checks: every unsafe target must throw BEFORE any migration or write runs
  assert.throws(() => validateStagingDatabaseConfig({ ...validStgEnv, STAGING_ACCEPTANCE_ALLOWED: 'false' }), /REFUSED/);
  assert.throws(() => validateStagingDatabaseConfig({ ...validStgEnv, NODE_ENV: 'production' }), /production/);
  assert.throws(() => validateStagingDatabaseConfig({ ...validStgEnv, IS_PRODUCTION: 'true' }), /production/);
  assert.throws(() => validateStagingDatabaseConfig({ ...validStgEnv, STAGING_DB_ALLOWLIST: '' }), /ALLOWLIST/);
  assert.throws(() => validateStagingDatabaseConfig({ ...validStgEnv, STAGING_ALLOWED_DB_HOSTS: '' }), /ALLOWED_DB_HOSTS/);
  assert.throws(() => validateStagingDatabaseConfig({ ...validStgEnv, STAGING_ALLOWED_SERVER_HOSTS: '' }), /STAGING_ALLOWED_SERVER_HOSTS/);
  assert.throws(() => validateStagingDatabaseConfig({ ...validStgEnv, DB_HOST: 'prod.db.example.com' }), /STAGING_ALLOWED_DB_HOSTS/);
  assert.throws(() => validateStagingDatabaseConfig({ ...validStgEnv, STAGING_EXPECTED_DB_NAME: 'other_db' }), /ALLOWLIST/);
  assert.throws(() => validateStagingDatabaseConfig({ ...validStgEnv, STAGING_DB_ALLOWLIST: 'abgm_prod', STAGING_EXPECTED_DB_NAME: 'abgm_prod', DB_NAME: 'abgm_prod' }), /forbidden/);
  assert.throws(() => validateStagingDatabaseConfig({ ...validStgEnv, STAGING_DB_ALLOWLIST: 'mysql', STAGING_EXPECTED_DB_NAME: 'mysql', DB_NAME: 'mysql' }), /forbidden/);
  assert.throws(() => validateStagingDatabaseConfig({ ...validStgEnv, PROD_DB_NAME: 'abgm_staging_test' }), /PROD_DB_NAME/);
  assert.throws(() => validateStagingDatabaseConfig({ ...validStgEnv, STAGING_EXPECTED_DB_USER: '' }), /STAGING_EXPECTED_DB_USER is required/);
  assert.throws(() => validateStagingDatabaseConfig({ ...validStgEnv, DB_USER: '' }), /Configured DB user is missing/);
  assert.throws(() => validateStagingDatabaseConfig({ ...validStgEnv, DB_USER: 'different_user' }), /does not match STAGING_EXPECTED_DB_USER/);
  assert.throws(() => validateStagingDatabaseConfig({ ...validStgEnv, PROD_DB_USER: 'stg_runner' }), /PROD_DB_USER/);
  // Root user must ALWAYS be rejected with NO bypass env var accepted
  assert.throws(
    () =>
      validateStagingDatabaseConfig({
        ...validStgEnv,
        STAGING_EXPECTED_DB_USER: 'root',
        DB_USER: 'root',
        ...({ STAGING_ALLOW_ROOT_USER: 'true' } as any),
      }),
    /forbidden/
  );
  assert.throws(
    () =>
      verifyConnectedDatabaseIdentity(
        { dbName: 'abgm_staging_test', serverHost: 'ci-mysql', currentUser: 'root@localhost' },
        { ...validStgEnv, ...({ STAGING_ALLOW_ROOT_USER: 'true' } as any) }
      ),
    /forbidden/
  );
  assert.throws(
    () => verifyConnectedDatabaseIdentity({ dbName: 'abgm_staging_test', serverHost: 'ci-mysql', currentUser: 'mysql.sys@localhost' }, validStgEnv),
    /forbidden/
  );
  // Mismatched DB name, NULL DB name, mismatched @@hostname (e.g. tunneled prod server), NULL @@hostname, mismatched user
  assert.throws(() => verifyConnectedDatabaseIdentity({ dbName: 'wrong_actual_db', serverHost: 'ci-mysql', currentUser: 'stg_runner@%' }, validStgEnv), /does not match/);
  assert.throws(() => verifyConnectedDatabaseIdentity({ dbName: null, serverHost: 'ci-mysql', currentUser: 'stg_runner@%' }, validStgEnv), /NULL/);
  assert.throws(() => verifyConnectedDatabaseIdentity({ dbName: 'abgm_staging_test', serverHost: 'prod-mysql-primary', currentUser: 'stg_runner@%' }, validStgEnv), /@@hostname/);
  assert.throws(() => verifyConnectedDatabaseIdentity({ dbName: 'abgm_staging_test', serverHost: null, currentUser: 'stg_runner@%' }, validStgEnv), /@@hostname/);
  assert.throws(() => verifyConnectedDatabaseIdentity({ dbName: 'abgm_staging_test', serverHost: 'ci-mysql', currentUser: 'other_user@%' }, validStgEnv), /STAGING_EXPECTED_DB_USER/);

  // Least-privilege grant verification (positive & negative)
  assert.doesNotThrow(() =>
    assertLeastPrivilegeGrants(
      [
        "GRANT USAGE ON *.* TO `stg_runner`@`%`",
        "GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, DROP, REFERENCES ON `abgm\\_staging\\_test`.* TO `stg_runner`@`%`",
      ],
      'abgm_staging_test'
    )
  );
  assert.throws(() => assertLeastPrivilegeGrants([], 'abgm_staging_test'), /no grant rows/);
  assert.throws(
    () => assertLeastPrivilegeGrants(["GRANT ALL PRIVILEGES ON *.* TO `stg_runner`@`%`"], 'abgm_staging_test'),
    /excessive global privileges/
  );
  assert.throws(
    () => assertLeastPrivilegeGrants(["GRANT SUPER ON *.* TO `stg_runner`@`%`"], 'abgm_staging_test'),
    /excessive global privileges/
  );
  assert.throws(
    () =>
      assertLeastPrivilegeGrants(
        ["GRANT USAGE ON *.* TO `stg_runner`@`%`", "GRANT SELECT ON `abgm_prod`.* TO `stg_runner`@`%`"],
        'abgm_staging_test'
      ),
    /non-target database/
  );
  assert.throws(
    () =>
      assertLeastPrivilegeGrants(
        ["GRANT SELECT ON `abgm\\_staging\\_test`.* TO `stg_runner`@`%` WITH GRANT OPTION"],
        'abgm_staging_test'
      ),
    /WITH GRANT OPTION/
  );
  assert.throws(
    () => assertLeastPrivilegeGrants(["GRANT SELECT ON `abgm%`.* TO `stg_runner`@`%`"], 'abgm_staging_test'),
    /non-target database/
  );

  // Mock pool: identity mismatch stops after 1 read-only query; broad grants stop before any write; least-privilege passes
  let mockPoolQueries = 0;
  const unsafeMockPool = {
    query: async (sql: string) => {
      mockPoolQueries += 1;
      assert.ok(sql.includes('SELECT DATABASE()'), 'Guard must only inspect identity, never write');
      return [[{ db_name: 'unexpected_prod_db', server_host: 'ci-mysql', current_user_name: 'stg_runner@%' }]];
    },
  } as any;
  await assert.rejects(() => validateStagingDatabaseTarget(unsafeMockPool, validStgEnv), /does not match/);
  assert.strictEqual(mockPoolQueries, 1);

  const broadGrantPool = {
    query: async (sql: string) => {
      if (sql.includes('SELECT DATABASE()')) {
        return [[{ db_name: 'abgm_staging_test', server_host: 'ci-mysql', current_user_name: 'stg_runner@%' }]];
      }
      if (sql.includes('SHOW GRANTS')) {
        return [[{ grant: "GRANT ALL PRIVILEGES ON *.* TO `stg_runner`@`%`" }]];
      }
      throw new Error(`Unexpected write/query before grant verification: ${sql}`);
    },
  } as any;
  await assert.rejects(() => validateStagingDatabaseTarget(broadGrantPool, validStgEnv), /excessive global privileges/);

  let validPoolQueries = 0;
  const validMockPool = {
    query: async (sql: string) => {
      validPoolQueries += 1;
      if (sql.includes('SELECT DATABASE()')) {
        return [[{ db_name: 'abgm_staging_test', server_host: 'stg-mysql-01', current_user_name: 'stg_runner@10.0.%' }]];
      }
      if (sql.includes('SHOW GRANTS')) {
        return [
          [
            { g: "GRANT USAGE ON *.* TO `stg_runner`@`10.0.%`" },
            { g: "GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, DROP, REFERENCES ON `abgm\\_staging\\_test`.* TO `stg_runner`@`10.0.%`" },
          ],
        ];
      }
      throw new Error(`Unexpected query: ${sql}`);
    },
  } as any;
  const okTarget = await validateStagingDatabaseTarget(validMockPool, validStgEnv);
  assert.strictEqual(okTarget.serverHost, 'stg-mysql-01');
  assert.strictEqual(okTarget.configuredHost, '127.0.0.1');
  assert.strictEqual(validPoolQueries, 2);

  // Fresh empty DB: missing system_settings table (ER_NO_SUCH_TABLE / errno 1146) must NOT fail initial snapshot;
  // real connectivity/auth errors must still throw (fail closed).
  const freshSnap = await readOriginalEmergencyStopSettingSafely(async () => {
    const err: any = new Error("Table 'abgm_staging_test.system_settings' doesn't exist");
    err.code = 'ER_NO_SUCH_TABLE';
    err.errno = 1146;
    throw err;
  });
  assert.deepStrictEqual(freshSnap, { present: false, value: null, tableExisted: false });

  const absentRowSnap = await readOriginalEmergencyStopSettingSafely(async () => null);
  assert.deepStrictEqual(absentRowSnap, { present: false, value: null, tableExisted: true });

  const stoppedRowSnap = await readOriginalEmergencyStopSettingSafely(async () => '{"globalEmergencyStop":true}');
  assert.deepStrictEqual(stoppedRowSnap, { present: true, value: '{"globalEmergencyStop":true}', tableExisted: true });

  await assert.rejects(
    () =>
      readOriginalEmergencyStopSettingSafely(async () => {
        const err: any = new Error('Access denied for user');
        err.code = 'ER_ACCESS_DENIED_ERROR';
        err.errno = 1045;
        throw err;
      }),
    /Access denied/
  );
  console.log('  ✅ DEF-003 & DEF-008 Passed: @@hostname identity, required non-root user, least-privilege grants & fresh-DB missing-table handling verified.');

  // ------------------------------------------------------------------
  // 8. DEF-005: Complete emergency stop cleanup (absent & stopped states)
  // ------------------------------------------------------------------
  console.log('DEF-005: Testing emergency stop snapshot/restore & absent DB setting cleanup...');
  const snapBefore = getEmergencyStopMemorySnapshot();
  const estopKey = 'global_emergency_stop';
  const origSetting = await getSystemSetting(estopKey);
  try {
    await deleteSystemSetting(estopKey);
    assert.strictEqual(await getSystemSetting(estopKey), null, 'Originally absent setting must be null');
    await setSystemSetting(estopKey, JSON.stringify({ globalEmergencyStop: true, updatedAt: new Date().toISOString(), revision: 5 }), { type: 'json' });
    assert.ok(await getSystemSetting(estopKey));
    await deleteSystemSetting(estopKey);
    assert.strictEqual(await getSystemSetting(estopKey), null, 'Cleanup delete must restore absent setting state');

    // Verify restoring an already-stopped snapshot keeps stopped=true (never accidentally resumes)
    restoreEmergencyStopMemorySnapshot({ ...snapBefore, globalEmergencyStop: true, emergencyStopRevision: 42 });
    assert.strictEqual(getEmergencyStopMemorySnapshot().globalEmergencyStop, true);
    assert.strictEqual(getEmergencyStopMemorySnapshot().emergencyStopRevision, 42);
  } finally {
    if (origSetting === null) await deleteSystemSetting(estopKey);
    else await setSystemSetting(estopKey, origSetting, { type: 'json' });
    restoreEmergencyStopMemorySnapshot(snapBefore);
  }
  console.log('  ✅ DEF-005 Passed: Absent DB setting deletion and in-memory snapshot restoration verified.');

  // ------------------------------------------------------------------
  // 9. DEF-006: Real HTTP integration tests for POST /api/scheduler/tick & /api/cron/tick
  // ------------------------------------------------------------------
  console.log('DEF-006: Testing real HTTP scheduler endpoints, auth matrix, queue recovery, dedup, and emergency stop...');
  const prevCron = process.env.CRON_SECRET;
  const testCronSecret = `test_cron_${crypto.randomBytes(12).toString('hex')}`;
  process.env.CRON_SECRET = testCronSecret;
  const schedApp = express();
  schedApp.use(express.json());
  let realTickCalls = 0;
  schedApp.post(
    ['/api/scheduler/tick', '/api/cron/tick'],
    createSchedulerTickHandler({
      getAuthUser: async (req) => {
        const auth = req.headers.authorization;
        if (auth === 'Bearer admin_tok') return { id: 'usr_admin', is_platform_admin: true };
        if (auth === 'Bearer user_tok') return { id: 'usr_basic', is_platform_admin: false };
        return null;
      },
      runTick: async () => {
        realTickCalls += 1;
        return runSchedulerTick();
      },
    })
  );
  const schedServer = http.createServer(schedApp);
  await new Promise<void>((resolve) => schedServer.listen(0, '127.0.0.1', resolve));
  const schedPort = (schedServer.address() as { port: number }).port;

  try {
    // Rejections produce ZERO scheduler side effects on both endpoints
    for (const ep of ['/api/scheduler/tick', '/api/cron/tick']) {
      assert.strictEqual((await httpJsonRequest(schedPort, { method: 'POST', path: ep, host: 'bga.aaditechs.in' })).status, 403);
      assert.strictEqual((await httpJsonRequest(schedPort, { method: 'POST', path: ep, host: 'bga.aaditechs.in', headers: { 'x-cron-secret': 'wrong-secret' } })).status, 403);
      assert.strictEqual((await httpJsonRequest(schedPort, { method: 'POST', path: ep, host: 'bga.aaditechs.in', headers: { Authorization: 'Bearer user_tok' } })).status, 403);
    }
    assert.strictEqual(realTickCalls, 0, 'Rejected scheduler calls must produce zero executions');

    // Queue recovery + duplicate prevention: enqueue one due job with idempotency key and race two authorized HTTP ticks
    await persistGlobalEmergencyStop(false);
    const idempKey = `def006_job_${Date.now()}`;
    const job1 = await enqueueJob({
      company_id: tenantA.id,
      job_type: 'ai_summary',
      payload: { trigger: 'def006_http_test' },
      idempotency_key: idempKey,
      scheduled_for: new Date(Date.now() - 5000).toISOString(),
    });
    const jobDup = await enqueueJob({
      company_id: tenantA.id,
      job_type: 'ai_summary',
      payload: { trigger: 'def006_http_test' },
      idempotency_key: idempKey,
      scheduled_for: new Date(Date.now() - 5000).toISOString(),
    });
    assert.strictEqual(jobDup.id, job1.id, 'Duplicate idempotency_key must deduplicate to same queued job');

    const [tickResA, tickResB] = await Promise.all([
      httpJsonRequest(schedPort, { method: 'POST', path: '/api/scheduler/tick', host: 'bga.aaditechs.in', headers: { 'x-cron-secret': testCronSecret } }),
      httpJsonRequest(schedPort, { method: 'POST', path: '/api/cron/tick', host: 'bga.aaditechs.in', headers: { Authorization: 'Bearer admin_tok' } }),
    ]);
    assert.strictEqual(tickResA.status, 200);
    assert.strictEqual(tickResB.status, 200);
    const totalProcessed = (tickResA.json.result.queue.processedCount || 0) + (tickResB.json.result.queue.processedCount || 0);
    assert.strictEqual(totalProcessed, 1, 'Due job must be processed exactly once across concurrent authorized HTTP ticks');

    // Emergency stop enforcement via real HTTP scheduler endpoints
    await persistGlobalEmergencyStop(true);
    await enqueueJob({
      company_id: tenantA.id,
      job_type: 'ai_summary',
      payload: { trigger: 'def006_stopped' },
      idempotency_key: `def006_stopped_${Date.now()}`,
      scheduled_for: new Date(Date.now() - 5000).toISOString(),
    });
    const stoppedTick = await httpJsonRequest(schedPort, {
      method: 'POST',
      path: '/api/scheduler/tick',
      host: 'bga.aaditechs.in',
      headers: { 'x-cron-secret': testCronSecret },
    });
    assert.strictEqual(stoppedTick.status, 200);
    assert.strictEqual(stoppedTick.json.result.queue.processedCount, 0, 'Emergency stop must halt queued job execution');
    assert.strictEqual(stoppedTick.json.result.autoPublish.processed, 0, 'Emergency stop must halt auto-publish');
    await persistGlobalEmergencyStop(false);
  } finally {
    if (prevCron === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = prevCron;
    try { await persistGlobalEmergencyStop(false); } catch {}
    await new Promise<void>((resolve) => schedServer.close(() => resolve()));
  }
  console.log('  ✅ DEF-006 Passed: Real HTTP scheduler auth matrix, dedup, queue recovery, and emergency stop verified.');

  console.log('\n🎉 ALL ABGM DEFECT REMEDIATION BEHAVIORAL TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('❌ DEFECT REMEDIATION TESTS FAILED:', err);
  process.exit(1);
});
