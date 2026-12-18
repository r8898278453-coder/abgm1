import dotenv from 'dotenv';
dotenv.config();

import assert from 'assert';
import crypto from 'crypto';
import http from 'http';
import express from 'express';
import {
  createCompany,
  createCustomDomain,
  createGoogleOAuthStateRecord,
  consumeGoogleOAuthStateRecord,
  deleteCustomDomain,
  getAllLeads,
  getDbPool,
  getSystemSetting,
  setSystemSetting,
  updateCustomDomainStatus,
  upsertWebsiteConfig,
} from '../db';
import {
  CANONICAL_REQUIRED_TABLES,
  MIGRATIONS,
  runMigrations,
  verifySchema,
} from '../migrator';
import { createPublicLeadHandler } from '../publicLeads';
import { evaluateSchedulerAuthorization } from '../security';
import {
  isGlobalEmergencyStopActiveAsync,
  persistGlobalEmergencyStop,
} from '../autonomousEngine';
import { runSchedulerTick } from '../scheduler';

async function main() {
  console.log('==========================================================');
  console.log(' [Staging Acceptance] Isolated Real MySQL Verification    ');
  console.log('==========================================================');

  if (process.env.STAGING_ACCEPTANCE_ALLOWED !== 'true') {
    console.error('REFUSED: Set STAGING_ACCEPTANCE_ALLOWED=true on an isolated staging/test database only.');
    process.exit(1);
  }
  if (process.env.NODE_ENV === 'production' || process.env.IS_PRODUCTION === 'true') {
    console.error('REFUSED: Staging acceptance script must never run against production mode.');
    process.exit(1);
  }

  const pool = await getDbPool();
  if (!pool) {
    console.error('MYSQL_UNAVAILABLE: Real MySQL connection required. In-memory fallback is never accepted for staging sign-off.');
    process.exit(1);
  }

  const runId = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const companyAId = `comp_stg_a_${runId}`;
  const companyBId = `comp_stg_b_${runId}`;
  const domainAHost = `stg-a-${runId}.example.test`;
  const domainBHost = `stg-b-${runId}.example.test`;
  let createdDomainAId: string | null = null;
  let createdDomainBId: string | null = null;
  const originalEstopSetting = await getSystemSetting('global_emergency_stop');
  const createdStateHashes: string[] = [];

  try {
    // 1. Migrations & 018_google_oauth_states & 34 canonical tables
    console.log('1. Running migrations & verifying 34 canonical tables...');
    assert.ok(MIGRATIONS.some((m) => m.name === '018_google_oauth_states'), 'Migration 018_google_oauth_states missing');
    await runMigrations(pool);
    const report = await verifySchema(pool);
    assert.strictEqual(report.status, 'READY', `Expected schema READY, got ${report.status}`);
    assert.strictEqual(CANONICAL_REQUIRED_TABLES.length, 34, `Expected 34 canonical tables, got ${CANONICAL_REQUIRED_TABLES.length}`);
    const [tableRows]: any = await pool.query('SHOW TABLES');
    const existingTables = new Set(tableRows.map((r: any) => String(Object.values(r)[0])));
    const missing = CANONICAL_REQUIRED_TABLES.filter((t) => !existingTables.has(t));
    assert.strictEqual(missing.length, 0, `Missing canonical tables: ${missing.join(', ')}`);
    console.log('   PASS: All 34 canonical tables and migration 018 verified in MySQL.');

    // 2. OAuth state atomic consumption (real MySQL FOR UPDATE / conditional UPDATE)
    console.log('2. Verifying atomic Google OAuth state consumption...');
    const nowMs = Date.now();
    const stateHash = crypto.createHash('sha256').update(`stg_state_${runId}`).digest('hex');
    const expiredHash = crypto.createHash('sha256').update(`stg_exp_${runId}`).digest('hex');
    createdStateHashes.push(stateHash, expiredHash);
    await createGoogleOAuthStateRecord({
      stateHash,
      companyId: companyAId,
      userId: `usr_stg_a_${runId}`,
      nonceHash: crypto.createHash('sha256').update(`nonce_${runId}`).digest('hex'),
      redirectUri: 'https://staging.example.test/api/google/oauth/callback',
      expiresAtMs: nowMs + 60_000,
      createdAtMs: nowMs,
    });
    const [r1, r2] = await Promise.all([
      consumeGoogleOAuthStateRecord(stateHash, nowMs),
      consumeGoogleOAuthStateRecord(stateHash, nowMs),
    ]);
    assert.strictEqual([r1, r2].filter(Boolean).length, 1, 'MySQL atomic OAuth consume must succeed exactly once');
    assert.strictEqual(await consumeGoogleOAuthStateRecord(stateHash, nowMs), null, 'Replay must return null');

    await createGoogleOAuthStateRecord({
      stateHash: expiredHash,
      companyId: companyAId,
      userId: `usr_stg_a_${runId}`,
      nonceHash: crypto.createHash('sha256').update(`nonce_exp_${runId}`).digest('hex'),
      redirectUri: 'https://staging.example.test/api/google/oauth/callback',
      expiresAtMs: nowMs + 1000,
      createdAtMs: nowMs,
    });
    assert.strictEqual(await consumeGoogleOAuthStateRecord(expiredHash, nowMs + 5000), null, 'Expired state must be rejected');
    console.log('   PASS: Atomic consume, replay prevention, and expiration verified in MySQL.');

    // 3. Multi-instance emergency stop persistence
    console.log('3. Verifying durable emergency stop persistence in MySQL...');
    await persistGlobalEmergencyStop(true);
    const dbStoppedRaw = await getSystemSetting('global_emergency_stop');
    assert.ok(dbStoppedRaw && JSON.parse(dbStoppedRaw).globalEmergencyStop === true, 'DB must store stopped=true');
    assert.strictEqual(await isGlobalEmergencyStopActiveAsync(), true, 'Async check must observe stopped=true');
    const pausedTick = await runSchedulerTick();
    assert.strictEqual(pausedTick.queue.processedCount, 0, 'Scheduler queue must skip while stopped');
    assert.strictEqual(pausedTick.autoPublish.processed, 0, 'Auto-publish must skip while stopped');
    await persistGlobalEmergencyStop(false);
    assert.strictEqual(await isGlobalEmergencyStopActiveAsync(), false, 'Async check must observe resumed=false');
    console.log('   PASS: Durable emergency stop toggle and scheduler gating verified in MySQL.');

    // 4. Tenant isolation & automatic public lead capture via real HTTP + MySQL
    console.log('4. Verifying two-tenant public lead capture & zero cross-tenant leakage...');
    const compA = await createCompany({
      id: companyAId,
      user_id: `usr_stg_a_${runId}`,
      name: `Staging Tenant A ${runId}`,
      category: 'Services',
      city: 'Mumbai',
      autopilot_enabled: 0,
      score: 0,
    });
    const compB = await createCompany({
      id: companyBId,
      user_id: `usr_stg_b_${runId}`,
      name: `Staging Tenant B ${runId}`,
      category: 'Services',
      city: 'Pune',
      autopilot_enabled: 0,
      score: 0,
    });
    await upsertWebsiteConfig({ company_id: compA.id, subdomain: `stga${runId.slice(-6)}`, enable_inquiry_form: true });
    await upsertWebsiteConfig({ company_id: compB.id, subdomain: `stgb${runId.slice(-6)}`, enable_inquiry_form: true });
    const domA = await createCustomDomain({ company_id: compA.id, domain: domainAHost, status: 'pending_verification' });
    createdDomainAId = domA.id;
    await updateCustomDomainStatus(domA.id, 'active', 'active', compA.id);
    const domB = await createCustomDomain({ company_id: compB.id, domain: domainBHost, status: 'pending_verification' });
    createdDomainBId = domB.id;

    const app = express();
    app.use(express.json());
    app.post('/api/public/leads', createPublicLeadHandler());
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };

    try {
      const postLead = async (host: string, body: Record<string, any>) =>
        new Promise<{ status: number; json: any }>((resolve, reject) => {
          const data = JSON.stringify(body);
          const req = http.request(
            {
              hostname: '127.0.0.1',
              port: addr.port,
              path: '/api/public/leads',
              method: 'POST',
              headers: {
                Host: host,
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(data),
              },
            },
            (res) => {
              let raw = '';
              res.on('data', (c) => (raw += c));
              res.on('end', () => resolve({ status: res.statusCode || 0, json: JSON.parse(raw) }));
            }
          );
          req.on('error', reject);
          req.write(data);
          req.end();
        });

      const okA = await postLead(domainAHost, { name: 'Staging Lead A', phone: '+91 90000 00001' });
      assert.strictEqual(okA.status, 201, `Expected 201 for active custom domain, got ${okA.status}`);
      assert.strictEqual(okA.json.routingMethod, 'custom_domain');

      const unverifiedB = await postLead(domainBHost, { name: 'Blocked Lead B', phone: '+91 90000 00002' });
      assert.strictEqual(unverifiedB.status, 403, 'Unverified custom domain must be rejected');

      const mismatch = await postLead(domainAHost, {
        name: 'Mismatch Attempt',
        phone: '+91 90000 00003',
        publicFormToken: compB.public_form_token,
      });
      assert.strictEqual(mismatch.status, 403, 'Cross-tenant host/token mismatch must be rejected');

      const leadsA = await getAllLeads(compA.id);
      const leadsB = await getAllLeads(compB.id);
      assert.strictEqual(leadsA.length, 1);
      assert.strictEqual(leadsB.length, 0);
      assert.strictEqual(leadsA[0].company_id, compA.id);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    console.log('   PASS: Automatic domain routing, rejection rules, and zero cross-tenant leakage verified.');

    // 5. Scheduler auth invariant
    console.log('5. Verifying scheduler authorization invariants...');
    assert.strictEqual(evaluateSchedulerAuthorization({}).authorized, false);
    assert.strictEqual(evaluateSchedulerAuthorization({ headerSecret: 'bad', expectedSecret: 'real' }).authorized, false);
    assert.strictEqual(evaluateSchedulerAuthorization({ headerSecret: 'real', expectedSecret: 'real' }).authorized, true);
    console.log('   PASS: Scheduler authorization invariants verified.');

    console.log('\nSTAGING ACCEPTANCE STATUS: PASS (Real MySQL)');
    process.exitCode = 0;
  } finally {
    // Cleanup staging records cleanly
    try {
      if (originalEstopSetting !== null) {
        await setSystemSetting('global_emergency_stop', originalEstopSetting, { type: 'json' });
      }
      if (createdDomainAId) await deleteCustomDomain(createdDomainAId, companyAId);
      if (createdDomainBId) await deleteCustomDomain(createdDomainBId, companyBId);
      await pool.query('DELETE FROM leads WHERE company_id IN (?, ?)', [companyAId, companyBId]);
      await pool.query('DELETE FROM website_configs WHERE company_id IN (?, ?)', [companyAId, companyBId]);
      await pool.query('DELETE FROM companies WHERE id IN (?, ?)', [companyAId, companyBId]);
      for (const h of createdStateHashes) {
        await pool.query('DELETE FROM google_oauth_states WHERE state_hash = ?', [h]);
      }
    } catch (cleanupErr: any) {
      console.warn('[Staging Acceptance] Cleanup notice:', cleanupErr?.message);
    }
  }
}

main().catch((err) => {
  console.error('❌ STAGING ACCEPTANCE FAILED:', err);
  process.exit(1);
});
