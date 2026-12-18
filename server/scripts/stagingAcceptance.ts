import dotenv from 'dotenv';
dotenv.config();

import assert from 'assert';
import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { execFile, execFileSync } from 'child_process';
import { promisify } from 'util';
import { fileURLToPath } from 'url';
import express from 'express';
import mysql from 'mysql2/promise';
import {
  createCompany,
  createCustomDomain,
  createGoogleOAuthStateRecord,
  deleteCustomDomain,
  deleteSystemSetting,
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
import { createSchedulerTickHandler } from '../scheduler';
import {
  getEmergencyStopMemorySnapshot,
  restoreEmergencyStopMemorySnapshot,
} from '../autonomousEngine';

const execFileAsync = promisify(execFile);

const UNSAFE_DB_NAMES = new Set([
  'mysql',
  'information_schema',
  'performance_schema',
  'sys',
]);
const UNSAFE_DB_PATTERN = /(^|[_-])(prod|production|live|master|primary)([_-]|$)/i;
const FORBIDDEN_DB_USERS = new Set([
  'root',
  'mysql.sys',
  'mysql.session',
  'mysql.infoschema',
  'debian-sys-maint',
]);

export interface StagingDbValidationEnv {
  STAGING_ACCEPTANCE_ALLOWED?: string;
  NODE_ENV?: string;
  IS_PRODUCTION?: string;
  STAGING_DB_ALLOWLIST?: string;
  STAGING_EXPECTED_DB_NAME?: string;
  STAGING_ALLOWED_DB_HOSTS?: string;
  STAGING_ALLOWED_SERVER_HOSTS?: string;
  STAGING_EXPECTED_DB_USER?: string;
  DB_HOST?: string;
  DB_PORT?: string;
  DB_NAME?: string;
  DB_USER?: string;
  DB_PASSWORD?: string;
  DATABASE_URL?: string;
  MYSQL_URL?: string;
  PROD_DB_NAME?: string;
  PROD_DB_USER?: string;
  PRODUCTION_DATABASE_URL?: string;
}

export interface ConnectedDbIdentity {
  dbName: string | null;
  serverHost: string | null;
  currentUser: string | null;
}

export interface OriginalEmergencyStopSnapshot {
  present: boolean;
  value: string | null;
  tableExisted: boolean;
}

function parseCsvList(raw?: string): string[] {
  return (raw || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function extractConnectionTarget(env: StagingDbValidationEnv): {
  host: string | null;
  dbName: string | null;
  user: string | null;
  urlRaw: string | null;
} {
  const urlRaw = env.DATABASE_URL?.trim() || env.MYSQL_URL?.trim() || null;
  if (urlRaw) {
    try {
      const parsed = new URL(urlRaw);
      const dbFromUrl = parsed.pathname.replace(/^\/+/, '').split('/')[0] || null;
      const userFromUrl = parsed.username ? decodeURIComponent(parsed.username).trim() || null : null;
      return { host: parsed.hostname || null, dbName: dbFromUrl, user: userFromUrl, urlRaw };
    } catch {
      throw new Error('INVALID_DATABASE_URL: Cannot parse staging database connection URL.');
    }
  }
  return {
    host: env.DB_HOST?.trim() || null,
    dbName: env.DB_NAME?.trim() || null,
    user: env.DB_USER?.trim() || null,
    urlRaw: null,
  };
}

function normalizeMysqlIdentifier(raw: string): string {
  const unquoted = raw.replace(/^`|`$/g, '').replace(/``/g, '`');
  // MySQL SHOW GRANTS escapes literal underscores/percents in schema patterns as \_ and \%
  return unquoted.replace(/\\([_%])/g, '$1');
}

export function isMissingTableError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: string; errno?: number; message?: string };
  if (e.code === 'ER_NO_SUCH_TABLE' || e.errno === 1146) return true;
  return typeof e.message === 'string' && /\btable\b.*\bdoesn't exist\b/i.test(e.message);
}

/**
 * Reads initial global_emergency_stop safely on fresh empty databases where system_settings
 * does not exist yet. Only ER_NO_SUCH_TABLE (errno 1146) is treated as absent; all other
 * database errors fail closed by re-throwing.
 */
export async function readOriginalEmergencyStopSettingSafely(
  readFn: () => Promise<string | null>
): Promise<OriginalEmergencyStopSnapshot> {
  try {
    const value = await readFn();
    return {
      present: value !== null,
      value,
      tableExisted: true,
    };
  } catch (err) {
    if (isMissingTableError(err)) {
      return {
        present: false,
        value: null,
        tableExisted: false,
      };
    }
    throw err;
  }
}

/**
 * Verifies SHOW GRANTS FOR CURRENT_USER() reflects a dedicated, least-privilege disposable
 * staging user scoped strictly to expectedDbName (no global privileges, no GRANT OPTION,
 * no cross-database grants).
 */
export function assertLeastPrivilegeGrants(grantLines: string[], expectedDbName: string): void {
  if (!Array.isArray(grantLines) || grantLines.length === 0) {
    throw new Error('REFUSED: SHOW GRANTS FOR CURRENT_USER() returned no grant rows; cannot verify least-privilege user.');
  }

  for (const rawLine of grantLines) {
    const line = String(rawLine || '').trim();
    const match = line.match(/^GRANT\s+(.+?)\s+ON\s+([^\s]+)\s+TO\s+/i);
    if (!match) {
      // Allow role grants only if not unexpected? Fail closed for unrecognized grant syntax.
      throw new Error(`REFUSED: Unrecognized grant format prevents least-privilege verification: ${line}`);
    }

    const privilegesRaw = match[1].trim().toUpperCase();
    const scopeRaw = match[2].trim();

    if (/\bWITH\s+GRANT\s+OPTION\b/i.test(line)) {
      throw new Error('REFUSED: Staging DB user must not hold WITH GRANT OPTION.');
    }

    if (scopeRaw === '*.*') {
      const privTokens = privilegesRaw
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean);
      const hasDisallowedGlobalPriv = privTokens.some((p) => p !== 'USAGE');
      if (hasDisallowedGlobalPriv) {
        throw new Error(`REFUSED: Staging DB user holds excessive global privileges on *.* (${privilegesRaw}).`);
      }
      continue;
    }

    // Schema or table scope must target strictly the approved disposable database name.
    const dotIdx = scopeRaw.lastIndexOf('.');
    if (dotIdx <= 0) {
      throw new Error(`REFUSED: Unexpected grant scope (${scopeRaw}) for staging DB user.`);
    }
    const dbPartRaw = scopeRaw.slice(0, dotIdx);
    const dbPart = normalizeMysqlIdentifier(dbPartRaw);
    if (dbPart !== expectedDbName) {
      throw new Error(
        `REFUSED: Staging DB user holds grant on non-target database (${dbPart}); expected strictly (${expectedDbName}).`
      );
    }
  }
}

/**
 * Pure pre-connection isolation check that rejects unsafe targets BEFORE opening any DB writes/migrations.
 */
export function validateStagingDatabaseConfig(env: StagingDbValidationEnv): {
  expectedDbName: string;
  configuredHost: string;
  expectedDbUser: string;
  allowlist: string[];
  allowedHosts: string[];
  allowedServerHosts: string[];
} {
  if (env.STAGING_ACCEPTANCE_ALLOWED !== 'true') {
    throw new Error('REFUSED: Set STAGING_ACCEPTANCE_ALLOWED=true on an isolated staging/test database only.');
  }
  if (env.NODE_ENV === 'production' || env.IS_PRODUCTION === 'true') {
    throw new Error('REFUSED: Staging acceptance script must never run in production mode.');
  }

  const allowlist = parseCsvList(env.STAGING_DB_ALLOWLIST);
  if (allowlist.length === 0) {
    throw new Error('REFUSED: STAGING_DB_ALLOWLIST is required and must list approved disposable database name(s).');
  }

  const allowedHosts = parseCsvList(env.STAGING_ALLOWED_DB_HOSTS).map((h) => h.toLowerCase());
  if (allowedHosts.length === 0) {
    throw new Error('REFUSED: STAGING_ALLOWED_DB_HOSTS is required and must list approved configured connection host(s).');
  }

  const allowedServerHosts = parseCsvList(env.STAGING_ALLOWED_SERVER_HOSTS).map((h) => h.toLowerCase());
  if (allowedServerHosts.length === 0) {
    throw new Error('REFUSED: STAGING_ALLOWED_SERVER_HOSTS is required and must list approved MySQL @@hostname server identity(ies).');
  }

  const expectedDbName = env.STAGING_EXPECTED_DB_NAME?.trim() || '';
  if (!expectedDbName) {
    throw new Error('REFUSED: STAGING_EXPECTED_DB_NAME is required and must match SELECT DATABASE().');
  }
  if (!allowlist.includes(expectedDbName)) {
    throw new Error(`REFUSED: STAGING_EXPECTED_DB_NAME (${expectedDbName}) is not in STAGING_DB_ALLOWLIST.`);
  }
  if (UNSAFE_DB_NAMES.has(expectedDbName.toLowerCase()) || UNSAFE_DB_PATTERN.test(expectedDbName)) {
    throw new Error(`REFUSED: Database name (${expectedDbName}) matches a forbidden system or production pattern.`);
  }

  const expectedDbUser = env.STAGING_EXPECTED_DB_USER?.trim() || '';
  if (!expectedDbUser) {
    throw new Error('REFUSED: STAGING_EXPECTED_DB_USER is required and must identify a dedicated least-privilege staging user.');
  }
  if (FORBIDDEN_DB_USERS.has(expectedDbUser.toLowerCase())) {
    throw new Error(`REFUSED: Privileged MySQL user (${expectedDbUser}) is forbidden for staging acceptance.`);
  }
  const prodDbUser = env.PROD_DB_USER?.trim();
  if (prodDbUser && prodDbUser.toLowerCase() === expectedDbUser.toLowerCase()) {
    throw new Error('REFUSED: STAGING_EXPECTED_DB_USER matches PROD_DB_USER.');
  }

  const target = extractConnectionTarget(env);
  if (!target.host) {
    throw new Error('REFUSED: Configured DB connection host is missing; cannot verify isolated staging target.');
  }
  if (!allowedHosts.includes(target.host.toLowerCase())) {
    throw new Error(`REFUSED: Configured DB host (${target.host}) is not in STAGING_ALLOWED_DB_HOSTS.`);
  }
  if (target.dbName && target.dbName !== expectedDbName) {
    throw new Error(`REFUSED: Configured DB name (${target.dbName}) does not match STAGING_EXPECTED_DB_NAME (${expectedDbName}).`);
  }
  if (!target.user) {
    throw new Error('REFUSED: Configured DB user is missing; dedicated staging credentials are required.');
  }
  if (FORBIDDEN_DB_USERS.has(target.user.toLowerCase())) {
    throw new Error(`REFUSED: Configured DB user (${target.user}) is forbidden for staging acceptance.`);
  }
  if (target.user !== expectedDbUser) {
    throw new Error(`REFUSED: Configured DB user (${target.user}) does not match STAGING_EXPECTED_DB_USER (${expectedDbUser}).`);
  }

  // Cross-check against optional production identifiers in env to prevent accidental reuse.
  const prodDbName = env.PROD_DB_NAME?.trim();
  if (prodDbName && prodDbName === expectedDbName) {
    throw new Error('REFUSED: Staging target database matches PROD_DB_NAME.');
  }
  const prodUrl = env.PRODUCTION_DATABASE_URL?.trim();
  if (prodUrl && target.urlRaw && prodUrl === target.urlRaw) {
    throw new Error('REFUSED: Staging DATABASE_URL/MYSQL_URL matches PRODUCTION_DATABASE_URL.');
  }

  return {
    expectedDbName,
    configuredHost: target.host,
    expectedDbUser,
    allowlist,
    allowedHosts,
    allowedServerHosts,
  };
}

/**
 * Verifies the ACTUAL connected database identity returned by SELECT DATABASE(), @@hostname, CURRENT_USER()
 * BEFORE running any migration or write statement.
 */
export function verifyConnectedDatabaseIdentity(
  identity: ConnectedDbIdentity,
  env: StagingDbValidationEnv
): { dbName: string; configuredHost: string; serverHost: string; currentUser: string } {
  const cfg = validateStagingDatabaseConfig(env);
  const actualDb = identity.dbName?.trim() || '';
  if (!actualDb) {
    throw new Error('REFUSED: SELECT DATABASE() returned NULL/empty database identity.');
  }
  if (actualDb !== cfg.expectedDbName) {
    throw new Error(`REFUSED: Connected DB (${actualDb}) does not match STAGING_EXPECTED_DB_NAME (${cfg.expectedDbName}).`);
  }
  if (!cfg.allowlist.includes(actualDb)) {
    throw new Error(`REFUSED: Connected DB (${actualDb}) is not present in STAGING_DB_ALLOWLIST.`);
  }
  if (UNSAFE_DB_NAMES.has(actualDb.toLowerCase()) || UNSAFE_DB_PATTERN.test(actualDb)) {
    throw new Error(`REFUSED: Connected DB (${actualDb}) matches a forbidden system or production pattern.`);
  }

  const actualServerHost = identity.serverHost?.trim() || '';
  if (!actualServerHost) {
    throw new Error('REFUSED: MySQL @@hostname returned empty server identity.');
  }
  if (!cfg.allowedServerHosts.includes(actualServerHost.toLowerCase())) {
    throw new Error(
      `REFUSED: Connected MySQL server identity @@hostname (${actualServerHost}) is not in STAGING_ALLOWED_SERVER_HOSTS (configured connection host was ${cfg.configuredHost}).`
    );
  }

  const currentUser = identity.currentUser?.trim() || '';
  if (!currentUser) {
    throw new Error('REFUSED: CURRENT_USER() returned empty user identity.');
  }
  const usernamePart = currentUser.split('@')[0];
  if (FORBIDDEN_DB_USERS.has(usernamePart.toLowerCase())) {
    throw new Error(`REFUSED: Privileged MySQL user (${usernamePart}) is forbidden for staging acceptance.`);
  }
  if (usernamePart !== cfg.expectedDbUser) {
    throw new Error(`REFUSED: Connected DB user (${usernamePart}) does not match STAGING_EXPECTED_DB_USER (${cfg.expectedDbUser}).`);
  }

  return {
    dbName: actualDb,
    configuredHost: cfg.configuredHost,
    serverHost: actualServerHost,
    currentUser,
  };
}

export async function validateStagingDatabaseTarget(pool: mysql.Pool, env: StagingDbValidationEnv): Promise<{
  dbName: string;
  configuredHost: string;
  serverHost: string;
  currentUser: string;
}> {
  validateStagingDatabaseConfig(env);
  const [rows]: any = await pool.query(
    'SELECT DATABASE() AS db_name, @@hostname AS server_host, CURRENT_USER() AS current_user_name'
  );
  const row = Array.isArray(rows) && rows.length > 0 ? rows[0] : {};
  const verified = verifyConnectedDatabaseIdentity(
    {
      dbName: row.db_name ?? null,
      serverHost: row.server_host ?? null,
      currentUser: row.current_user_name ?? null,
    },
    env
  );

  // Verify least-privilege grants BEFORE running any migration or write statement.
  const [grantRows]: any = await pool.query('SHOW GRANTS FOR CURRENT_USER()');
  const grantLines = Array.isArray(grantRows)
    ? grantRows.map((r: any) => String(Object.values(r)[0] ?? ''))
    : [];
  assertLeastPrivilegeGrants(grantLines, verified.dbName);

  return verified;
}

function getIsolatedMysqlConnectionOptions(): mysql.ConnectionOptions {
  const urlRaw = process.env.DATABASE_URL?.trim() || process.env.MYSQL_URL?.trim();
  if (urlRaw) return { uri: urlRaw };
  return {
    host: process.env.DB_HOST,
    port: process.env.DB_PORT ? parseInt(process.env.DB_PORT, 10) : 3306,
    database: process.env.DB_NAME,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
  };
}

function httpRequestJson(
  port: number,
  options: { method: 'GET' | 'POST'; path: string; host?: string; origin?: string; headers?: Record<string, string>; body?: any }
): Promise<{ status: number; json: any }> {
  return new Promise((resolve, reject) => {
    const data = options.body !== undefined ? JSON.stringify(options.body) : undefined;
    const headers: Record<string, string | number> = {
      ...(options.host ? { Host: options.host } : {}),
      ...(options.origin ? { Origin: options.origin } : {}),
      ...(options.headers || {}),
    };
    if (data !== undefined) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(data);
    }
    const req = http.request(
      { hostname: '127.0.0.1', port, path: options.path, method: options.method, headers },
      (res) => {
        let raw = '';
        res.on('data', (c) => (raw += c));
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
    if (data !== undefined) req.write(data);
    req.end();
  });
}

async function runChildScript(runtimeDir: string, code: string, extraEnv: Record<string, string | undefined> = {}): Promise<string> {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    EMERGENCY_STOP_RUNTIME_DIR: runtimeDir,
  };
  for (const [k, v] of Object.entries(extraEnv)) {
    if (v === undefined) delete env[k];
    else env[k] = v;
  }
  const { stdout } = await execFileAsync(process.execPath, ['--import', 'tsx', '-e', code], { env });
  return stdout;
}

async function main() {
  console.log('===================================================================');
  console.log(' [Staging Acceptance] Guarded Isolated Real MySQL Verification     ');
  console.log('===================================================================');

  // DEF-003: Pre-connection safety check BEFORE obtaining pool or running migrations/writes.
  validateStagingDatabaseConfig(process.env);

  const pool = await getDbPool();
  if (!pool) {
    console.error('MYSQL_UNAVAILABLE: Real MySQL connection required. In-memory fallback is never accepted for staging sign-off.');
    process.exit(1);
  }

  // DEF-003 & DEF-008: Verify ACTUAL connected database identity, @@hostname, user & least-privilege grants.
  const verifiedDb = await validateStagingDatabaseTarget(pool, process.env);
  console.log(
    `VERIFIED DISPOSABLE TARGET: database=${verifiedDb.dbName}, configuredHost=${verifiedDb.configuredHost}, serverHost=${verifiedDb.serverHost}, user=${verifiedDb.currentUser}`
  );

  const runId = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const companyAId = `comp_stg_a_${runId}`;
  const companyBId = `comp_stg_b_${runId}`;
  const domainAHost = `stg-a-${runId}.example.test`;
  const domainBHost = `stg-b-${runId}.example.test`;
  const domainBActiveHost = `stg-b-act-${runId}.example.test`;
  let createdDomainAId: string | null = null;
  let createdDomainBId: string | null = null;
  let createdDomainBActiveId: string | null = null;
  const createdStateHashes: string[] = [];

  // DEF-005 & DEF-008: Snapshot exact original DB setting presence/value safely (tolerating absent table on fresh DBs).
  const originalDbState = await readOriginalEmergencyStopSettingSafely(() =>
    getSystemSetting('global_emergency_stop')
  );
  if (!originalDbState.tableExisted) {
    console.log('   INFO: system_settings table does not exist yet (fresh database); original emergency stop recorded as absent.');
  }
  const defaultLocalFile = path.join(
    process.env.EMERGENCY_STOP_RUNTIME_DIR?.trim()
      ? path.resolve(process.env.EMERGENCY_STOP_RUNTIME_DIR.trim())
      : path.join(process.cwd(), '.runtime-state'),
    'emergency_stop.json'
  );
  const originalLocalFileExisted = fs.existsSync(defaultLocalFile);
  const originalLocalFileContent = originalLocalFileExisted ? fs.readFileSync(defaultLocalFile, 'utf-8') : null;
  const originalMemSnapshot = getEmergencyStopMemorySnapshot();

  const tmpDirA = fs.mkdtempSync(path.join(os.tmpdir(), 'abgm-estop-a-'));
  const tmpDirB = fs.mkdtempSync(path.join(os.tmpdir(), 'abgm-estop-b-'));
  let testError: unknown = null;

  try {
    // 1. Migrations, 018_google_oauth_states, and all 34 canonical tables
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

    // 2. OAuth atomic consumption using TWO INDEPENDENT MySQL connections
    console.log('2. Verifying OAuth atomic consumption across two independent MySQL connections...');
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
    const conn1 = await mysql.createConnection(getIsolatedMysqlConnectionOptions());
    const conn2 = await mysql.createConnection(getIsolatedMysqlConnectionOptions());
    try {
      const atomicConsume = async (conn: mysql.Connection, hash: string, atMs: number) => {
        await conn.beginTransaction();
        try {
          const [rows]: any = await conn.query(
            'SELECT state_hash, company_id, user_id, consumed_at_ms, expires_at_ms FROM google_oauth_states WHERE state_hash = ? FOR UPDATE',
            [hash]
          );
          if (!Array.isArray(rows) || rows.length !== 1) {
            await conn.rollback();
            return null;
          }
          const r = rows[0];
          if (r.consumed_at_ms !== null || Number(r.expires_at_ms) <= atMs) {
            await conn.rollback();
            return null;
          }
          const [upd]: any = await conn.query(
            'UPDATE google_oauth_states SET consumed_at_ms = ? WHERE state_hash = ? AND consumed_at_ms IS NULL AND expires_at_ms > ?',
            [atMs, hash, atMs]
          );
          if (upd.affectedRows !== 1) {
            await conn.rollback();
            return null;
          }
          await conn.commit();
          return r;
        } catch (err) {
          await conn.rollback();
          throw err;
        }
      };

      const [r1, r2] = await Promise.all([
        atomicConsume(conn1, stateHash, nowMs),
        atomicConsume(conn2, stateHash, nowMs),
      ]);
      assert.strictEqual([r1, r2].filter(Boolean).length, 1, 'Independent-connection MySQL OAuth consume must succeed exactly once');
      assert.strictEqual(await atomicConsume(conn1, stateHash, nowMs), null, 'Replay must return null');

      await createGoogleOAuthStateRecord({
        stateHash: expiredHash,
        companyId: companyAId,
        userId: `usr_stg_a_${runId}`,
        nonceHash: crypto.createHash('sha256').update(`nonce_exp_${runId}`).digest('hex'),
        redirectUri: 'https://staging.example.test/api/google/oauth/callback',
        expiresAtMs: nowMs + 1000,
        createdAtMs: nowMs,
      });
      assert.strictEqual(await atomicConsume(conn2, expiredHash, nowMs + 5000), null, 'Expired state must be rejected');
    } finally {
      await conn1.end();
      await conn2.end();
    }
    console.log('   PASS: Independent-connection FOR UPDATE atomic consume, replay & expiry verified.');

    // 3. DEF-004: Real TWO independent Node.js processes with separate runtime state dirs & same MySQL DB
    console.log('3. Verifying real two-process multi-instance emergency stop (separate runtime dirs)...');
    // Seed Instance B with a stale local false file
    fs.writeFileSync(
      path.join(tmpDirB, 'emergency_stop.json'),
      JSON.stringify({ globalEmergencyStop: false, updatedAt: new Date(Date.now() - 60_000).toISOString(), revision: 1 }),
      'utf-8'
    );
    // Instance A activates stop
    const outA = await runChildScript(
      tmpDirA,
      "import { persistGlobalEmergencyStop } from './server/autonomousEngine'; await persistGlobalEmergencyStop(true); console.log('A_STOPPED=true');"
    );
    assert.ok(outA.includes('A_STOPPED=true'));

    // Instance B (separate PID & runtime dir with stale local false) must observe stop & halt scheduler/actions
    const outB = await runChildScript(
      tmpDirB,
      "import { isGlobalEmergencyStopActiveAsync, executeAutonomousAction } from './server/autonomousEngine'; import { runSchedulerTick } from './server/scheduler'; const stopped = await isGlobalEmergencyStopActiveAsync(); const tick = await runSchedulerTick(); const act = await executeAutonomousAction('nonexistent_action_b'); console.log(JSON.stringify({ stopped, q: tick.queue.processedCount, ap: tick.autoPublish.processed, actStatus: act.status }));"
    );
    const parsedB = JSON.parse(outB.trim().split('\n').pop()!);
    assert.strictEqual(parsedB.stopped, true, 'Instance B must observe Instance A stop via shared MySQL');
    assert.strictEqual(parsedB.q, 0, 'Instance B scheduler queue must skip while stopped');
    assert.strictEqual(parsedB.ap, 0, 'Instance B auto-publish must skip while stopped');
    assert.strictEqual(parsedB.actStatus, 'BLOCKED', 'Instance B autonomous action must be BLOCKED while stopped');

    // Restart check: Instance C (fresh PID, tmpDirB) must observe stop
    const outC = await runChildScript(
      tmpDirB,
      "import { isGlobalEmergencyStopActiveAsync } from './server/autonomousEngine'; console.log('RESTART_STOPPED=' + (await isGlobalEmergencyStopActiveAsync()));"
    );
    assert.ok(outC.includes('RESTART_STOPPED=true'), 'Restarted instance must remain stopped');

    // DB outage fail-closed on independent instance
    const outOutage = await runChildScript(
      tmpDirB,
      "import { isGlobalEmergencyStopActiveAsync, persistGlobalEmergencyStop } from './server/autonomousEngine'; const stopped = await isGlobalEmergencyStopActiveAsync(); let failed = false; try { await persistGlobalEmergencyStop(false); } catch { failed = true; } console.log(JSON.stringify({ stopped, failed }));",
      { NODE_ENV: 'production', DB_HOST: '127.0.0.1', DB_PORT: '1', DATABASE_URL: undefined, MYSQL_URL: undefined }
    );
    const parsedOutage = JSON.parse(outOutage.trim().split('\n').pop()!);
    assert.strictEqual(parsedOutage.stopped, true, 'DB outage must fail closed');
    assert.strictEqual(parsedOutage.failed, true, 'DB outage must reject resume with 503 error');

    // Stale-state overwrite protection: seed DB with future-stamped stop and verify older local resume does not clear it
    const futureStop = JSON.stringify({
      globalEmergencyStop: true,
      updatedAt: new Date(Date.now() + 30_000).toISOString(),
      revision: 999999,
    });
    await setSystemSetting('global_emergency_stop', futureStop, { type: 'json' });
    const outStale = await runChildScript(
      tmpDirB,
      "import { persistGlobalEmergencyStop } from './server/autonomousEngine'; const res = await persistGlobalEmergencyStop(false); console.log('STALE_RESULT=' + res);"
    );
    assert.ok(outStale.includes('STALE_RESULT=true'), 'Stale resume must NOT overwrite newer emergency stop in DB');

    // Explicit concurrent stop/resume check across two independent processes
    await runChildScript(
      tmpDirA,
      "import { persistGlobalEmergencyStop } from './server/autonomousEngine'; await persistGlobalEmergencyStop(false);"
    );
    await Promise.all([
      runChildScript(tmpDirA, "import { persistGlobalEmergencyStop } from './server/autonomousEngine'; await persistGlobalEmergencyStop(false);"),
      runChildScript(tmpDirB, "import { persistGlobalEmergencyStop } from './server/autonomousEngine'; await persistGlobalEmergencyStop(true);"),
    ]);
    // Ensure instance A sees authoritative DB state and recovery works cleanly
    const postRecoveryRaw = execFileSync(
      process.execPath,
      ['--import', 'tsx', '-e', "import { persistGlobalEmergencyStop, isGlobalEmergencyStopActiveAsync } from './server/autonomousEngine'; await persistGlobalEmergencyStop(false); console.log('RECOVERED=' + (await isGlobalEmergencyStopActiveAsync()));"],
      { encoding: 'utf-8', env: { ...process.env, EMERGENCY_STOP_RUNTIME_DIR: tmpDirA } }
    );
    assert.ok(postRecoveryRaw.includes('RECOVERED=false'), 'Explicit recovery must return false');
    console.log('   PASS: Two-process stop propagation, restart, DB outage, stale-stop protection, and recovery verified.');

    // 4. Two-tenant public lead capture & DEF-007 Origin checks against real MySQL + HTTP
    console.log('4. Verifying two-tenant public lead capture, Origin checks, and zero cross-tenant leakage...');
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
    const domBActive = await createCustomDomain({ company_id: compB.id, domain: domainBActiveHost, status: 'pending_verification' });
    createdDomainBActiveId = domBActive.id;
    await updateCustomDomainStatus(domBActive.id, 'active', 'active', compB.id);

    const app = express();
    app.use(express.json());
    app.post('/api/public/leads', createPublicLeadHandler());
    const cronSecret = `stg_cron_${crypto.randomBytes(12).toString('hex')}`;
    const prevCronSecret = process.env.CRON_SECRET;
    process.env.CRON_SECRET = cronSecret;
    let tickExecutions = 0;
    app.post(
      ['/api/scheduler/tick', '/api/cron/tick'],
      createSchedulerTickHandler({
        getAuthUser: async (req) => {
          const auth = req.headers.authorization;
          if (auth === 'Bearer stg_admin') return { id: 'usr_stg_admin', is_platform_admin: true };
          if (auth === 'Bearer stg_user') return { id: 'usr_stg_user', is_platform_admin: false };
          return null;
        },
        runTick: async () => {
          tickExecutions += 1;
          return {
            timestamp: new Date().toISOString(),
            autoPublish: { processed: 0, publishedCount: 0, publishedPosts: [] },
            queue: { workerId: 'stg_http', processedCount: 0, succeededCount: 0, failedCount: 0, jobs: [], timestamp: new Date().toISOString() },
          };
        },
      })
    );

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;

    try {
      const okA = await httpRequestJson(port, {
        method: 'POST', path: '/api/public/leads', host: domainAHost,
        body: { name: 'Staging Lead A', phone: '+91 90000 00001' },
      });
      assert.strictEqual(okA.status, 201);
      assert.strictEqual(okA.json.routingMethod, 'custom_domain');

      const unverifiedB = await httpRequestJson(port, {
        method: 'POST', path: '/api/public/leads', host: domainBHost,
        body: { name: 'Blocked Lead B', phone: '+91 90000 00002' },
      });
      assert.strictEqual(unverifiedB.status, 403);

      const mismatch = await httpRequestJson(port, {
        method: 'POST', path: '/api/public/leads', host: domainAHost,
        body: { name: 'Mismatch Attempt', phone: '+91 90000 00003', publicFormToken: compB.public_form_token },
      });
      assert.strictEqual(mismatch.status, 403);

      // DEF-007: Root-domain token submission with cross-tenant Origin must be rejected (403)
      const rootOriginMismatch = await httpRequestJson(port, {
        method: 'POST', path: '/api/public/leads', host: 'bga.aaditechs.in',
        origin: `https://${domainBActiveHost}`,
        body: { name: 'Spoof Origin Token', phone: '+91 90000 00004', publicFormToken: compA.public_form_token },
      });
      assert.strictEqual(rootOriginMismatch.status, 403);
      assert.strictEqual(rootOriginMismatch.json.code, 'ORIGIN_TENANT_MISMATCH');

      // DEF-007: Root-domain token submission with unverified Origin must be rejected (403)
      const rootUnverifiedOrigin = await httpRequestJson(port, {
        method: 'POST', path: '/api/public/leads', host: 'bga.aaditechs.in',
        origin: `https://${domainBHost}`,
        body: { name: 'Unverified Origin Token', phone: '+91 90000 00005', publicFormToken: compA.public_form_token },
      });
      assert.strictEqual(rootUnverifiedOrigin.status, 403);
      assert.strictEqual(rootUnverifiedOrigin.json.code, 'ORIGIN_DOMAIN_NOT_VERIFIED');

      // Legitimate API call (no Origin) with valid token succeeds
      const tokenApiB = await httpRequestJson(port, {
        method: 'POST', path: '/api/public/leads', host: 'bga.aaditechs.in',
        body: { name: 'API Lead B', phone: '+91 90000 00006', publicFormToken: compB.public_form_token },
      });
      assert.strictEqual(tokenApiB.status, 201);

      const leadsA = await getAllLeads(compA.id);
      const leadsB = await getAllLeads(compB.id);
      assert.strictEqual(leadsA.length, 1);
      assert.strictEqual(leadsB.length, 1);
      assert.strictEqual(leadsA[0].company_id, compA.id);
      assert.strictEqual(leadsB[0].company_id, compB.id);

      // 5. DEF-006: Real HTTP scheduler endpoint verification
      console.log('5. Verifying real HTTP scheduler authorization on /api/scheduler/tick & /api/cron/tick...');
      for (const endpoint of ['/api/scheduler/tick', '/api/cron/tick']) {
        assert.strictEqual((await httpRequestJson(port, { method: 'POST', path: endpoint, host: 'bga.aaditechs.in' })).status, 403);
        assert.strictEqual((await httpRequestJson(port, { method: 'POST', path: endpoint, host: 'bga.aaditechs.in', headers: { 'x-cron-secret': 'wrong' } })).status, 403);
        assert.strictEqual((await httpRequestJson(port, { method: 'POST', path: endpoint, host: 'bga.aaditechs.in', headers: { Authorization: 'Bearer stg_user' } })).status, 403);
        assert.strictEqual(tickExecutions, 0, 'Rejected scheduler calls must produce zero side effects');
      }
      assert.strictEqual((await httpRequestJson(port, { method: 'POST', path: '/api/scheduler/tick', host: 'bga.aaditechs.in', headers: { 'x-cron-secret': cronSecret } })).status, 200);
      assert.strictEqual((await httpRequestJson(port, { method: 'POST', path: '/api/cron/tick', host: 'bga.aaditechs.in', headers: { Authorization: 'Bearer stg_admin' } })).status, 200);
      assert.strictEqual(tickExecutions, 2);
      console.log('   PASS: Real HTTP scheduler authorization & zero-side-effect rejections verified.');
    } finally {
      if (prevCronSecret === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = prevCronSecret;
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    console.log('   PASS: Two-tenant lead capture, Origin checks, and zero cross-tenant leakage verified.');
  } catch (err) {
    testError = err;
  } finally {
    // DEF-005: Strict cleanup on success AND failure — any cleanup failure fails acceptance!
    const cleanupErrors: string[] = [];
    const runCleanup = async (label: string, fn: () => Promise<void> | void) => {
      try {
        await fn();
      } catch (err: any) {
        cleanupErrors.push(`${label}: ${err?.message || String(err)}`);
      }
    };

    await runCleanup('restore global_emergency_stop DB setting', async () => {
      if (originalDbState.present && originalDbState.value !== null) {
        await setSystemSetting('global_emergency_stop', originalDbState.value, { type: 'json' });
        const check = await getSystemSetting('global_emergency_stop');
        if (check !== originalDbState.value) {
          throw new Error('DB read-back mismatch after restoring global_emergency_stop');
        }
      } else {
        try {
          await deleteSystemSetting('global_emergency_stop');
          const check = await getSystemSetting('global_emergency_stop');
          if (check !== null) {
            throw new Error('DB global_emergency_stop row still exists after cleanup delete');
          }
        } catch (err) {
          // On a fresh DB where migrations failed before creating system_settings, no row could exist.
          if (!originalDbState.tableExisted && isMissingTableError(err)) {
            return;
          }
          throw err;
        }
      }
    });

    await runCleanup('restore local emergency_stop.json', () => {
      if (originalLocalFileExisted && originalLocalFileContent !== null) {
        fs.mkdirSync(path.dirname(defaultLocalFile), { recursive: true });
        fs.writeFileSync(defaultLocalFile, originalLocalFileContent, 'utf-8');
        if (fs.readFileSync(defaultLocalFile, 'utf-8') !== originalLocalFileContent) {
          throw new Error('Local file read-back mismatch after restore');
        }
      } else if (fs.existsSync(defaultLocalFile)) {
        fs.unlinkSync(defaultLocalFile);
        if (fs.existsSync(defaultLocalFile)) {
          throw new Error('Local emergency_stop.json could not be removed');
        }
      }
    });

    await runCleanup('restore in-memory emergency stop snapshot', () => {
      restoreEmergencyStopMemorySnapshot(originalMemSnapshot);
    });

    await runCleanup('delete synthetic custom domains', async () => {
      if (createdDomainAId) await deleteCustomDomain(createdDomainAId, companyAId);
      if (createdDomainBId) await deleteCustomDomain(createdDomainBId, companyBId);
      if (createdDomainBActiveId) await deleteCustomDomain(createdDomainBActiveId, companyBId);
    });

    await runCleanup('delete synthetic leads', async () => {
      await pool.query('DELETE FROM leads WHERE company_id IN (?, ?)', [companyAId, companyBId]);
    });

    await runCleanup('delete synthetic website configs', async () => {
      await pool.query('DELETE FROM website_configs WHERE company_id IN (?, ?)', [companyAId, companyBId]);
    });

    await runCleanup('delete synthetic companies', async () => {
      await pool.query('DELETE FROM companies WHERE id IN (?, ?)', [companyAId, companyBId]);
    });

    await runCleanup('delete synthetic OAuth states', async () => {
      for (const h of createdStateHashes) {
        await pool.query('DELETE FROM google_oauth_states WHERE state_hash = ?', [h]);
      }
    });

    await runCleanup('remove temp runtime directories', () => {
      fs.rmSync(tmpDirA, { recursive: true, force: true });
      fs.rmSync(tmpDirB, { recursive: true, force: true });
    });

    if (cleanupErrors.length > 0) {
      console.error('❌ CLEANUP FAILURE (acceptance FAILED):');
      for (const e of cleanupErrors) console.error('   -', e);
      if (testError) console.error('Original test error:', testError);
      process.exit(1);
    }
    if (testError) {
      throw testError;
    }
  }

  console.log('\nSTAGING ACCEPTANCE STATUS: PASS (Isolated Real MySQL, Cleanup Verified)');
}

const isMainEntry =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainEntry) {
  main().catch((err) => {
    console.error('❌ STAGING ACCEPTANCE FAILED:', err);
    process.exit(1);
  });
}
