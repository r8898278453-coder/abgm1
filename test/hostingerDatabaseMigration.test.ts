import { planReviewDispatchIdentityColumn } from '../server/migrator';
import { strict as assert } from 'assert';
import {
  MIGRATIONS,
  planReviewEvidenceColumns,
  CANONICAL_REQUIRED_TABLES,
  CANONICAL_EXPECTED_INDEXES,
  CANONICAL_EXPECTED_CONSTRAINTS,
  CANONICAL_MIGRATION_CHECKSUMS,
  KNOWN_VALID_MIGRATION_CHECKSUMS,
  computeMigrationChecksum,
  isMigrationChecksumValid,
  ensureMigrationInfrastructure,
  acquireMigrationLock,
  releaseMigrationLock,
  runMigrations,
  verifySchema,
  seedSystemSettings,
  initializeAdminUser,
} from '../server/migrator';
import {
  isProductionDatabaseMode,
  assertNotProductionFallback,
  hashPassword,
  verifyPassword,
  PBKDF2_ITERATIONS,
} from '../server/db';

console.log('🧪 Starting Hostinger MySQL Automated Migration & Database Hardening Tests...\n');

// Mock in-memory MySQL Connection & Database for reliable, isolated unit verification
class MockMySqlConnection {
  public tables = new Set<string>();
  public migrationsApplied: Array<{ name: string; checksum: string; time: number }> = [];
  public lockState = { is_locked: 0, locked_by: null as string | null, locked_at: null as string | null };
  public systemSettings = new Map<string, any>();
  public users = new Map<string, any>();
  public failQueries = false;
  public queueIdempotencyIndex = false;
  public duplicateQueueKeys = false;
  public rankIdentityColumn = false;
  public invoiceLeadColumn: { DATA_TYPE: string; CHARACTER_MAXIMUM_LENGTH: number; IS_NULLABLE: string } | null = null;
  public invoiceLeadAlterCount = 0;
  public globalDomainIndex: Array<{ COLUMN_NAME: string; NON_UNIQUE: number; SUB_PART: number | null }> = [];
  public duplicateDomainHosts = false;
  public legacyDomainHost = false;
  public reviewSourceIndex: Array<{ INDEX_NAME: string; COLUMN_NAME: string; SEQ_IN_INDEX: number; SUB_PART: number | null }> = [];
  public queueIndexPrefix: number | null = null;
  public reviewColumns = [{ COLUMN_NAME: 'date', DATA_TYPE: 'varchar', CHARACTER_MAXIMUM_LENGTH: 64, IS_NULLABLE: 'NO' }];

  async query(sql: string, params: any[] = []): Promise<[any[], any[]]> {
    if (this.failQueries) {
      const err: any = new Error('ER_ACCESS_DENIED_ERROR: Access denied for user');
      err.code = 'ER_ACCESS_DENIED_ERROR';
      throw err;
    }

    const cleanSql = sql.trim();

    // SELECT VERSION()
    if (cleanSql.includes('SELECT VERSION()')) {
      return [[{ version: '10.11.8-MariaDB-log' }], []];
    }

    // CREATE TABLE IF NOT EXISTS
    const createMatch = cleanSql.match(/CREATE TABLE IF NOT EXISTS `?([a-zA-Z0-9_]+)`?/i);
    if (createMatch) {
      this.tables.add(createMatch[1]);
      return [[], []];
    }

    // INSERT IGNORE INTO schema_migrations_lock
    if (cleanSql.includes('INSERT IGNORE INTO schema_migrations_lock')) {
      return [[], []];
    }

    // SELECT GET_LOCK
    if (cleanSql.includes('SELECT GET_LOCK')) {
      if (this.lockState.is_locked === 0) {
        this.lockState.is_locked = 1;
        return [[{ acquired: 1 }], []];
      }
      return [[{ acquired: 0 }], []];
    }

    // SELECT RELEASE_LOCK
    if (cleanSql.includes('SELECT RELEASE_LOCK')) {
      this.lockState.is_locked = 0;
      return [[{ released: 1 }], []];
    }

    // UPDATE schema_migrations_lock
    if (cleanSql.includes('UPDATE schema_migrations_lock')) {
      if (cleanSql.includes('is_locked = 0')) {
        this.lockState.is_locked = 0;
        this.lockState.locked_by = null;
        return [{ affectedRows: 1 } as any, []];
      }
      this.lockState.is_locked = 1;
      this.lockState.locked_by = params[0] || 'mock_instance';
      return [{ affectedRows: 1 } as any, []];
    }

    // SELECT migration_name, checksum FROM schema_migrations
    if (cleanSql.includes('FROM schema_migrations')) {
      return [this.migrationsApplied.map((m) => ({ migration_name: m.name, checksum: m.checksum, applied_at: new Date().toISOString(), execution_time_ms: m.time })), []];
    }

    // INSERT INTO schema_migrations
    if (cleanSql.includes('INSERT INTO schema_migrations')) {
      this.migrationsApplied.push({
        name: params[0],
        checksum: params[1],
        time: params[2],
      });
      return [{ affectedRows: 1 } as any, []];
    }

    // INFORMATION_SCHEMA.TABLES
    if (cleanSql.includes('INFORMATION_SCHEMA.TABLES')) {
      if (cleanSql.includes("TABLE_NAME = 'schema_migrations'")) {
        const has = this.tables.has('schema_migrations');
        return [has ? [{ TABLE_NAME: 'schema_migrations' }] : [], []];
      }
      const tableRows = Array.from(this.tables).map((t) => ({ TABLE_NAME: t }));
      return [tableRows, []];
    }

    if (cleanSql.includes("TABLE_NAME = 'reviews'") && cleanSql.includes('INFORMATION_SCHEMA.COLUMNS')) return [this.reviewColumns, []];
    const reviewAlter = cleanSql.match(/^ALTER TABLE reviews (ADD|MODIFY) COLUMN (\w+) VARCHAR\((\d+)\) DEFAULT NULL$/);
    if (reviewAlter) {
      const column = { COLUMN_NAME: reviewAlter[2], DATA_TYPE: 'varchar', CHARACTER_MAXIMUM_LENGTH: Number(reviewAlter[3]), IS_NULLABLE: 'YES' };
      this.reviewColumns = this.reviewColumns.filter(row => row.COLUMN_NAME !== column.COLUMN_NAME);
      this.reviewColumns.push(column);
      return [[], []];
    }
    if (cleanSql.includes("TABLE_NAME = 'invoices'") && cleanSql.includes("COLUMN_NAME = 'lead_id'") && cleanSql.includes('INFORMATION_SCHEMA.COLUMNS')) {
      return [this.invoiceLeadColumn ? [{ COLUMN_NAME: 'lead_id', ...this.invoiceLeadColumn }] : [], []];
    }
    if (cleanSql.startsWith('ALTER TABLE invoices ADD COLUMN lead_id')) {
      this.invoiceLeadAlterCount++;
      this.invoiceLeadColumn = { DATA_TYPE: 'varchar', CHARACTER_MAXIMUM_LENGTH: 64, IS_NULLABLE: 'YES' };
      return [[], []];
    }
    if (cleanSql.includes("COLUMN_NAME = 'target_place_id'") && cleanSql.includes('INFORMATION_SCHEMA.COLUMNS')) {
      return [this.rankIdentityColumn ? [{
        COLUMN_NAME: 'target_place_id', DATA_TYPE: 'varchar', CHARACTER_MAXIMUM_LENGTH: 128, IS_NULLABLE: 'YES',
      }] : [], []];
    }
    if (cleanSql.startsWith('ALTER TABLE rank_observations ADD COLUMN target_place_id')) {
      this.rankIdentityColumn = true;
      return [[], []];
    }
    if (cleanSql.includes("INDEX_NAME = 'uq_jq_company_idempotency'")) {
      return [this.queueIdempotencyIndex ? [
        { COLUMN_NAME: 'company_id', NON_UNIQUE: 0 },
        { COLUMN_NAME: 'idempotency_key', NON_UNIQUE: 0, SUB_PART: this.queueIndexPrefix },
      ] : [], []];
    }
    if (cleanSql.includes('GROUP BY company_id, idempotency_key HAVING COUNT(*) > 1')) {
      return [this.duplicateQueueKeys ? [{ duplicate: 1 }] : [], []];
    }
    if (cleanSql.startsWith('ALTER TABLE job_queue ADD UNIQUE KEY uq_jq_company_idempotency')) {
      this.queueIdempotencyIndex = true;
      return [[], []];
    }

    if (cleanSql.includes("TABLE_NAME = 'reviews'") && cleanSql.includes("INDEX_NAME IN ('idx_review_source', 'idx_rev_source')")) {
      return [this.reviewSourceIndex, []];
    }
    if (cleanSql.startsWith('ALTER TABLE reviews ADD INDEX idx_review_source')) {
      this.reviewSourceIndex = [{ INDEX_NAME: 'idx_review_source', COLUMN_NAME: 'source', SEQ_IN_INDEX: 1, SUB_PART: null }];
      return [[], []];
    }

    if (cleanSql.includes("INDEX_NAME = 'uq_custom_domain_host'")) {
      return [this.globalDomainIndex, []];
    }
    if (cleanSql.includes("FROM custom_domains WHERE RIGHT(domain, 1)")) {
      return [this.legacyDomainHost ? [{ id: 'legacy-domain' }] : [], []];
    }
    if (cleanSql.includes('GROUP BY domain HAVING COUNT(*) > 1')) {
      return [this.duplicateDomainHosts ? [{ duplicate: 1 }] : [], []];
    }
    if (cleanSql.startsWith('ALTER TABLE custom_domains ADD UNIQUE KEY uq_custom_domain_host')) {
      this.globalDomainIndex = [{ COLUMN_NAME: 'domain', NON_UNIQUE: 0, SUB_PART: null }];
      return [[], []];
    }

    // INFORMATION_SCHEMA.STATISTICS
    if (cleanSql.includes('INFORMATION_SCHEMA.STATISTICS')) {
      const idxRows: any[] = [];
      for (const [tbl, idxs] of Object.entries(CANONICAL_EXPECTED_INDEXES)) {
        for (const idx of idxs) {
          if (tbl === 'reviews' && idx === 'idx_rev_source') {
            idxRows.push({ TABLE_NAME: tbl, INDEX_NAME: 'idx_review_replied' });
            for (const row of this.reviewSourceIndex) idxRows.push({ TABLE_NAME: tbl, INDEX_NAME: row.INDEX_NAME });
          } else {
            idxRows.push({ TABLE_NAME: tbl, INDEX_NAME: idx });
          }
        }
      }
      return [idxRows, []];
    }

    // INFORMATION_SCHEMA.TABLE_CONSTRAINTS
    if (cleanSql.includes('INFORMATION_SCHEMA.TABLE_CONSTRAINTS')) {
      const cRows: any[] = [];
      for (const [tbl, cs] of Object.entries(CANONICAL_EXPECTED_CONSTRAINTS)) {
        for (const c of cs) {
          cRows.push({ TABLE_NAME: tbl, CONSTRAINT_NAME: c });
        }
      }
      return [cRows, []];
    }

    // System Settings INSERT ON DUPLICATE KEY UPDATE
    if (cleanSql.includes('INSERT INTO system_settings')) {
      this.systemSettings.set(params[0], {
        key: params[0],
        value: params[1],
        type: params[2],
        is_public: params[3],
        description: params[4],
      });
      return [{ affectedRows: 1 } as any, []];
    }

    // Users SELECT / INSERT / UPDATE
    if (cleanSql.includes('FROM users WHERE email = ?')) {
      const u = this.users.get(params[0]);
      return [u ? [u] : [], []];
    }
    if (cleanSql.includes('INSERT INTO users')) {
      const userObj = {
        id: params[0],
        email: params[1],
        password_hash: params[2],
        salt: params[3],
        full_name: params[4],
        role: params[5] || 'platform_admin',
        is_platform_admin: params[6] || 1,
      };
      this.users.set(params[1], userObj);
      return [{ affectedRows: 1 } as any, []];
    }
    if (cleanSql.includes('UPDATE users SET is_platform_admin = 1')) {
      const u = this.users.get(params[0]);
      if (u) {
        u.is_platform_admin = 1;
        u.role = 'platform_admin';
      }
      return [{ affectedRows: 1 } as any, []];
    }

    return [[], []];
  }

  release() {}
}

class MockMySqlPool {
  public conn = new MockMySqlConnection();

  async getConnection(): Promise<any> {
    return this.conn;
  }

  async query(sql: string, params: any[] = []): Promise<any> {
    return this.conn.query(sql, params);
  }
}

async function runTest(testName: string, fn: () => Promise<void>) {
  try {
    process.stdout.write(`Test: ${testName}... `);
    await fn();
    console.log('✅ Passed');
  } catch (err: any) {
    console.log(`❌ Failed: ${err.message}`);
    throw err;
  }
}

async function runAllTests() {
  const pool = new MockMySqlPool();

  // Test 1: Migration Infrastructure & Locking
  await runTest('Migration infrastructure creation and locking mechanism', async () => {
    await ensureMigrationInfrastructure(pool.conn as any);
    assert.equal(pool.conn.tables.has('schema_migrations'), true, 'schema_migrations must be created');
    assert.equal(pool.conn.tables.has('schema_migrations_lock'), true, 'schema_migrations_lock must be created');

    const lockAcquired = await acquireMigrationLock(pool.conn as any, 2);
    assert.equal(lockAcquired, true, 'Lock should be acquired successfully');

    await releaseMigrationLock(pool.conn as any);
    assert.equal(pool.conn.lockState.is_locked, 0, 'Lock must be released');
  });

  // Test 2: Sequential Versioned Migration Execution
  await runTest('Fresh database sequential migration execution', async () => {
    const res = await runMigrations(pool as any);
    assert.equal(res.appliedCount, MIGRATIONS.length, 'All defined migrations must be applied on fresh DB');
    assert.equal(res.totalMigrations, MIGRATIONS.length, 'Total migrations count must match');
    assert.equal(pool.conn.migrationsApplied.length, MIGRATIONS.length, 'All migrations recorded in schema_migrations table');

    // Verify all canonical tables were created
    for (const table of CANONICAL_REQUIRED_TABLES) {
      if (table !== 'system_settings') {
        assert.equal(pool.conn.tables.has(table), true, `Table ${table} must exist after migrations`);
      }
    }
  });

  await runTest('Queue idempotency migration preserves legacy duplicates and is repeatable', async () => {
    const migration = MIGRATIONS.find((m) => m.name === '008_job_queue_tenant_idempotency');
    assert.ok(migration);
    const conn = new MockMySqlConnection();
    conn.duplicateQueueKeys = true;
    await assert.rejects(() => migration.up(conn as any), /QUEUE_IDEMPOTENCY_DUPLICATES_REQUIRE_RECONCILIATION/);
    assert.equal(conn.queueIdempotencyIndex, false);
    conn.duplicateQueueKeys = false;
    await migration.up(conn as any);
    assert.equal(conn.queueIdempotencyIndex, true);
    await migration.up(conn as any);
    assert.equal(conn.queueIdempotencyIndex, true);
  });

  // Test 3: Migration Idempotency & Zero Duplicate Re-Runs
  await runTest('Migration idempotency (Second run must apply 0 migrations)', async () => {
    const secondRun = await runMigrations(pool as any);
    assert.equal(secondRun.appliedCount, 0, 'Zero migrations should be applied on second execution');
    assert.equal(secondRun.appliedNames.length, 0, 'Applied names array must be empty');
    assert.equal(pool.conn.migrationsApplied.length, MIGRATIONS.length, 'No duplicate entries in migration table');
  });

  // Test 3b: Multi-Runtime Checksum Resilience & Fail-Closed Tampering Protection
  await runTest('Multi-runtime checksum compatibility (TSX & bundled esbuild) and tamper detection', async () => {
    const mig001 = MIGRATIONS.find((m) => m.name === '001_core_multi_tenant_schema')!;
    assert.ok(mig001, 'Migration 001 exists');

    // Both canonical TSX checksum and bundled esbuild checksum must be valid
    const canonicalHash = CANONICAL_MIGRATION_CHECKSUMS['001_core_multi_tenant_schema'];
    const bundledHash = 'ce148d0a23ed0c5610f62c822c4aa2d95ffb8c4246b16c4f44a6c385f64af79c';
    assert.equal(isMigrationChecksumValid(mig001, canonicalHash), true, 'Canonical TSX checksum must be accepted');
    assert.equal(isMigrationChecksumValid(mig001, bundledHash), true, 'Bundled esbuild checksum must be accepted');

    // Tampered / corrupted checksum must be rejected
    const tamperedHash = 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef';
    assert.equal(isMigrationChecksumValid(mig001, tamperedHash), false, 'Tampered checksum must be rejected');

    // Verify fail-closed behavior if database contains tampered checksum
    const tamperedConn = new MockMySqlConnection();
    tamperedConn.tables.add('schema_migrations');
    tamperedConn.tables.add('schema_migrations_lock');
    tamperedConn.migrationsApplied.push({
      name: '001_core_multi_tenant_schema',
      checksum: tamperedHash,
      time: 10,
    });
    const tamperedPool = {
      getConnection: async () => tamperedConn,
      query: (sql: string, params: any[]) => tamperedConn.query(sql, params),
    };

    let caughtErr: any = null;
    try {
      await runMigrations(tamperedPool as any);
    } catch (err: any) {
      caughtErr = err;
    }
    assert.ok(caughtErr, 'Must fail closed when stored checksum is invalid');
    assert.ok(
      caughtErr.message.includes('MIGRATION_CHECKSUM_MISMATCH'),
      `Error must specify MIGRATION_CHECKSUM_MISMATCH, got: ${caughtErr.message}`
    );
  });

  // Test 4: Schema Verification & Drift Detection
  await runTest('Schema verification tool (verifySchema) output and status report', async () => {
    // Also create system_settings table to complete CANONICAL_REQUIRED_TABLES
    pool.conn.tables.add('system_settings');

    const report = await verifySchema(pool as any);
    assert.equal(report.connection, 'PASS', 'Database connection must PASS');
    assert.equal(report.migrationTable, 'PASS', 'Migration table check must PASS');
    assert.equal(report.requiredTables, 'PASS', 'All required tables must PASS');
    assert.equal(report.pendingMigrations, 0, 'Zero pending migrations');
    assert.equal(report.status, 'READY', 'Status must be READY');
    assert.equal(report.appliedMigrations, MIGRATIONS.length);
  });

  await runTest('Schema verification rejects drift despite valid migration records', async () => {
    pool.conn.rankIdentityColumn = false;
    const missing = await verifySchema(pool as any);
    assert.equal(missing.status, 'MIGRATION_REQUIRED');
    assert.ok(missing.missingColumns?.includes('rank_observations.target_place_id'));
    pool.conn.rankIdentityColumn = true;

    pool.conn.queueIndexPrefix = 16;
    const truncated = await verifySchema(pool as any);
    assert.equal(truncated.status, 'MIGRATION_REQUIRED');
    assert.ok(truncated.missingIndexes?.includes('job_queue.uq_jq_company_idempotency'));
    pool.conn.queueIndexPrefix = null;
    assert.equal((await verifySchema(pool as any)).status, 'READY');
  });

  await runTest('Review source migration creates a real source index and rejects mislabeled indexes', async () => {
    const migration = MIGRATIONS.find(m => m.name === '009_review_source_index');
    assert.ok(migration);
    const conn = new MockMySqlConnection();
    await migration.up(conn as any);
    assert.equal(conn.reviewSourceIndex[0].COLUMN_NAME, 'source');
    const created = conn.reviewSourceIndex;
    await migration.up(conn as any);
    assert.strictEqual(conn.reviewSourceIndex, created);
    conn.reviewSourceIndex = [{ INDEX_NAME: 'idx_review_source', COLUMN_NAME: 'replied', SEQ_IN_INDEX: 1, SUB_PART: null }];
    await assert.rejects(() => migration.up(conn as any), /REVIEW_SOURCE_INDEX_INVALID/);

    const original = pool.conn.reviewSourceIndex;
    try {
      pool.conn.reviewSourceIndex = [];
      const missing = await verifySchema(pool as any);
      assert.equal(missing.status, 'MIGRATION_REQUIRED');
      assert.ok(missing.missingIndexes?.includes('reviews.idx_rev_source'));
      pool.conn.reviewSourceIndex = [{ INDEX_NAME: 'idx_review_source', COLUMN_NAME: 'source', SEQ_IN_INDEX: 1, SUB_PART: 8 }];
      assert.equal((await verifySchema(pool as any)).status, 'MIGRATION_REQUIRED');
    } finally {
      pool.conn.reviewSourceIndex = original;
    }
    assert.equal((await verifySchema(pool as any)).status, 'READY');
  });

  await runTest('Global domain identity migration rejects duplicates and invalid unique indexes', async () => {
    const migration = MIGRATIONS.find(m => m.name === '010_custom_domain_global_identity');
    assert.ok(migration);
    const conn = new MockMySqlConnection();
    conn.duplicateDomainHosts = true;
    await assert.rejects(() => migration.up(conn as any), /CUSTOM_DOMAIN_DUPLICATES_REQUIRE_RECONCILIATION/);
    assert.equal(conn.globalDomainIndex.length, 0);
    conn.duplicateDomainHosts = false;
    conn.legacyDomainHost = true;
    await assert.rejects(() => migration.up(conn as any), /CUSTOM_DOMAIN_LEGACY_HOST_REQUIRES_RECONCILIATION/);
    conn.legacyDomainHost = false;
    await migration.up(conn as any);
    const index = conn.globalDomainIndex;
    await migration.up(conn as any);
    assert.strictEqual(conn.globalDomainIndex, index);
    conn.globalDomainIndex = [{ COLUMN_NAME: 'domain', NON_UNIQUE: 0, SUB_PART: 16 }];
    await assert.rejects(() => migration.up(conn as any), /CUSTOM_DOMAIN_UNIQUE_INDEX_INVALID/);
    const saved = pool.conn.globalDomainIndex;
    try {
      pool.conn.globalDomainIndex = [];
      const report = await verifySchema(pool as any);
      assert.equal(report.status, 'MIGRATION_REQUIRED');
      assert.ok(report.missingIndexes?.includes('custom_domains.uq_custom_domain_host'));
    } finally {
      pool.conn.globalDomainIndex = saved;
    }
    assert.equal((await verifySchema(pool as any)).status, 'READY');
  });

  await runTest('Invoice lead binding migration is repeatable and schema drift is rejected', async () => {
    const migration = MIGRATIONS.find(m => m.name === '011_invoice_verified_lead_binding');
    assert.ok(migration);
    const conn = new MockMySqlConnection();
    await migration.up(conn as any);
    await migration.up(conn as any);
    assert.equal(conn.invoiceLeadAlterCount, 1);
    conn.invoiceLeadColumn = { DATA_TYPE: 'int', CHARACTER_MAXIMUM_LENGTH: 0, IS_NULLABLE: 'NO' };
    await assert.rejects(() => migration.up(conn as any), /INVOICE_LEAD_BINDING_COLUMN_INVALID/);
    const original = pool.conn.invoiceLeadColumn;
    try {
      pool.conn.invoiceLeadColumn = null;
      const missing = await verifySchema(pool as any);
      assert.equal(missing.status, 'MIGRATION_REQUIRED');
      assert.ok(missing.missingColumns?.includes('invoices.lead_id'));
    } finally {
      pool.conn.invoiceLeadColumn = original;
    }
    assert.equal((await verifySchema(pool as any)).status, 'READY');
  });

  await runTest('Provider snapshot watermark migration and readiness', async () => {
    const migration = MIGRATIONS.find(m => m.name === '012_external_ad_sync_watermarks');
    assert.ok(migration);
    const conn = new MockMySqlConnection();
    await migration.up(conn as any);
    await migration.up(conn as any);
    assert.ok(conn.tables.has('external_ad_sync_watermarks'));
    assert.ok(CANONICAL_REQUIRED_TABLES.includes('external_ad_sync_watermarks'));
    assert.deepEqual(CANONICAL_EXPECTED_INDEXES.external_ad_sync_watermarks, ['PRIMARY']);
    assert.deepEqual(CANONICAL_EXPECTED_CONSTRAINTS.external_ad_sync_watermarks, ['PRIMARY']);
    pool.conn.tables.delete('external_ad_sync_watermarks');
    try {
      const missing = await verifySchema(pool as any);
      assert.equal(missing.status, 'MIGRATION_REQUIRED');
      assert.ok(missing.missingTables?.includes('external_ad_sync_watermarks'));
    } finally {
      pool.conn.tables.add('external_ad_sync_watermarks');
    }
    assert.equal((await verifySchema(pool as any)).status, 'READY');
  });

  await runTest('WhatsApp delivery receipt migration and readiness', async () => {
    const migration = MIGRATIONS.find(m => m.name === '013_whatsapp_delivery_receipts');
    assert.ok(migration);
    const conn = new MockMySqlConnection();
    await migration.up(conn as any);
    await migration.up(conn as any);
    assert.ok(conn.tables.has('whatsapp_delivery_receipts'));
    assert.ok(CANONICAL_REQUIRED_TABLES.includes('whatsapp_delivery_receipts'));
    assert.deepEqual(CANONICAL_EXPECTED_INDEXES.whatsapp_delivery_receipts, ['PRIMARY', 'idx_wa_receipt_company']);
    assert.deepEqual(CANONICAL_EXPECTED_CONSTRAINTS.whatsapp_delivery_receipts, ['PRIMARY']);
    pool.conn.tables.delete('whatsapp_delivery_receipts');
    try {
      const missing = await verifySchema(pool as any);
      assert.equal(missing.status, 'MIGRATION_REQUIRED');
      assert.ok(missing.missingTables?.includes('whatsapp_delivery_receipts'));
    } finally {
      pool.conn.tables.add('whatsapp_delivery_receipts');
    }
    assert.equal((await verifySchema(pool as any)).status, 'READY');
  });

  // Test 5: Safe Production System Settings Seed
  await runTest('Safe system settings seed (zero fake business telemetry)', async () => {
    const seedRes = await seedSystemSettings(pool as any);
    assert.ok(seedRes.seeded > 0, 'System settings seeded');
    assert.equal(pool.conn.systemSettings.has('app.name'), true, 'App name setting present');
    assert.equal(pool.conn.systemSettings.has('security.password_pbkdf2_iterations'), true, 'OWASP setting present');
    assert.equal(pool.conn.systemSettings.get('security.password_pbkdf2_iterations').value, '210000', '210k iterations setting verified');
  });

  // Test 6: Administrator Provisioning & OWASP PBKDF2 Password Hashing
  await runTest('First-run administrator provisioning with OWASP PBKDF2 hashing', async () => {
    const adminEmail = 'superadmin@hostinger-prod.com';
    const adminPass = 'HostingerSecureProdPassword2026!';

    const adminResult = await initializeAdminUser(pool as any, adminEmail, adminPass, 'Super Administrator');
    assert.ok(adminResult, 'Admin result returned');
    assert.equal(adminResult.created, true, 'Admin was created on first run');
    assert.equal(adminResult.email, adminEmail);

    const userInDb = pool.conn.users.get(adminEmail);
    assert.ok(userInDb, 'User stored in database');
    assert.equal(userInDb.is_platform_admin, 1, 'is_platform_admin must be 1');
    assert.equal(userInDb.role, 'platform_admin');

    // Verify password matches using OWASP verifyPassword
    const passMatches = verifyPassword(adminPass, userInDb.password_hash, userInDb.salt);
    assert.equal(passMatches, true, 'Hashed password must verify against plain text password');

    // Test Admin Provisioning Idempotency
    const secondAdminRun = await initializeAdminUser(pool as any, adminEmail, adminPass);
    assert.ok(secondAdminRun);
    assert.equal(secondAdminRun.created, false, 'Second run must be idempotent without creating duplicate user');
  });

  // Test 7: Fail-Closed Protection in Production Database Mode
  await runTest('Fail-closed database behavior (assertNotProductionFallback)', async () => {
    // Verify when in production mode, asserting non-production fallback throws DATABASE_UNAVAILABLE / 503
    const origEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    process.env.IS_PRODUCTION = 'true';
    try {
      assert.equal(isProductionDatabaseMode(), true, 'Production mode detected');
      assert.throws(
        () => assertNotProductionFallback('testProductionDbProtection'),
        (err: any) => {
          return (
            err.message.includes('DATABASE_UNAVAILABLE') &&
            err.status === 503 &&
            err.code === 'DATABASE_UNAVAILABLE'
          );
        },
        'Must throw explicit 503 DATABASE_UNAVAILABLE error in production'
      );
    } finally {
      process.env.NODE_ENV = origEnv;
      delete process.env.IS_PRODUCTION;
    }
  });

  console.log('\n🎉 ALL HOSTINGER DATABASE MIGRATION & DEPLOYMENT TESTS PASSED WITH 100% INTEGRITY!\n');
}

runAllTests().catch((err) => {
  console.error('Test run failed:', err);
  process.exit(1);
});

// Review evidence schema changes are additive or nullable-only, and idempotent.
{
  const col = (name: string, length: number, nullable = 'YES') => ({ COLUMN_NAME: name, DATA_TYPE: 'varchar', CHARACTER_MAXIMUM_LENGTH: length, IS_NULLABLE: nullable });
  const legacy = [col('date', 64, 'NO')];
  assert.strictEqual(planReviewEvidenceColumns(legacy).length, 5);
  assert.ok(planReviewEvidenceColumns(legacy).includes('ALTER TABLE reviews MODIFY COLUMN date VARCHAR(64) DEFAULT NULL'));
  const current = [col('date',64),col('reply_status',32),col('external_review_id',128),col('retrieved_at',64),col('provenance_status',32)];
  assert.deepStrictEqual(planReviewEvidenceColumns(current), []);
  assert.throws(() => planReviewEvidenceColumns([]), /DATE_COLUMN_MISSING/);
  assert.throws(() => planReviewEvidenceColumns([col('date',32)]), /COLUMN_INVALID/);
  assert.throws(() => planReviewEvidenceColumns([...current,col('date',64)]), /COLUMN_INVALID/);
  assert.ok(planReviewEvidenceColumns([col('date',100,'NO')])[0].includes('VARCHAR(100)'));
}

 // ABGM-01: additive migration is retry-safe and rejects incompatible schema.
 {
   const column = { COLUMN_NAME: 'dispatch_identity', DATA_TYPE: 'varchar', CHARACTER_MAXIMUM_LENGTH: 900, IS_NULLABLE: 'YES' };
   assert.deepEqual(planReviewDispatchIdentityColumn([]), ['ALTER TABLE reviews ADD COLUMN dispatch_identity VARCHAR(900) DEFAULT NULL']);
   assert.deepEqual(planReviewDispatchIdentityColumn([column]), []);
   for (const invalid of [{ ...column, CHARACTER_MAXIMUM_LENGTH: 899 }, { ...column, CHARACTER_MAXIMUM_LENGTH: 'bad' }, { ...column, IS_NULLABLE: 'NO' }, { ...column, DATA_TYPE: 'text' }]) {
     assert.throws(() => planReviewDispatchIdentityColumn([invalid]), /REVIEW_DISPATCH_IDENTITY_COLUMN_INVALID/);
   }
 }
