import { REVIEW_DISPATCH_RESERVED, validReviewDispatch, canReserveReviewDispatch, matchesReviewDispatchReservation, writeReviewDispatchReservation, finishReviewDispatchReservation } from './reviewDispatchReservation';
import mysql from 'mysql2/promise';
import crypto from 'crypto';

export interface DbUser {
  id: string;
  email: string;
  password_hash: string;
  salt: string;
  full_name: string;
  role: 'platform_admin' | 'owner' | 'manager' | 'agency';
  is_platform_admin: boolean;
  created_at?: string;
}

export interface DbCompany {
  id: string;
  user_id: string;
  name: string;
  legal_name?: string;
  category: string;
  city: string;
  phone?: string;
  website?: string;
  google_place_id?: string;
  autopilot_enabled: boolean;
  score?: number | null;
  rank_position?: number | null;
  public_form_token?: string | null;
  created_at?: string;
}

export interface DbLead {
  id: string;
  company_id?: string;
  name: string;
  company?: string;
  phone: string;
  email?: string;
  service: string;
  budget?: string;
  stage: 'new' | 'contacted' | 'qualified' | 'opportunity' | 'quotation' | 'won' | 'lost';
  intent_score: number;
  source: string;
  notes?: string;
  ai_suggested_reply?: string;
  created_at?: string;
}

export interface DbCompanyData {
  company_id: string;
  growth_score: any;
  audit_items: any[];
  reviews: any[];
  keywords: any[];
  competitors: any[];
  posts: any[];
  campaigns: any[];
  autonomous_actions: any[];
  business?: any;
  knowledge_base?: any;
  engine_settings?: any;
  customization?: any;
  isDemoMode?: boolean;
  updated_at?: string;
}

export type UniversalProviderStatus =
  | 'NOT_CONFIGURED'
  | 'CONFIGURED'
  | 'CONNECTING'
  | 'CONNECTED'
  | 'VERIFIED'
  | 'STALE'
  | 'NOT_FOUND'
  | 'FAILED'
  | 'UNAVAILABLE';

export function normalizeProviderStatus(
  status?: string | null,
  hasCredentials = false,
  _lastTested?: string | null,
  error?: string | null
): UniversalProviderStatus {
  if (!hasCredentials) return 'NOT_CONFIGURED';
  if (error) return 'FAILED';
  const clean = (status || '').toUpperCase().trim();
  if (clean === 'CONNECTED' || clean === 'ACTIVE') return 'CONNECTED';
  if (clean === 'VERIFIED') return 'VERIFIED';
  if (clean === 'CONNECTING' || clean === 'TESTING') return 'CONNECTING';
  if (clean === 'STALE') return 'STALE';
  if (clean === 'NOT_FOUND') return 'NOT_FOUND';
  if (clean === 'FAILED' || clean === 'ERROR') return 'FAILED';
  if (clean === 'UNAVAILABLE') return 'UNAVAILABLE';
  if (clean === 'CONFIGURED' || clean === 'SAVED') return 'CONFIGURED';
  return hasCredentials ? 'CONFIGURED' : 'NOT_CONFIGURED';
}

export interface DbReview {
  id: string;
  company_id: string;
  author: string;
  rating: number | null;
  date: string | null;
  relative_time?: string | null;
  content: string;
  sentiment?: 'positive' | 'neutral' | 'negative' | null;
  topic?: string | null;
  is_operational_issue?: boolean;
  replied: boolean;
  reply_text?: string | null;
  reply_date?: string | null;
  reply_status?: 'LOCAL_ONLY' | 'GOOGLE_PUBLISHED' | 'GOOGLE_VERIFIED' | 'FAILED' | 'DISPATCH_RESERVED' | null;
  external_review_id?: string | null;
  retrieved_at?: string | null;
  source: 'google' | 'facebook' | 'justdial' | 'manual' | 'google_verified' | 'facebook_verified' | 'other_provider_verified' | 'user_entered' | 'unknown' | string;
  provenance_status?: 'USER_ENTERED' | 'GOOGLE_VERIFIED' | 'FACEBOOK_VERIFIED' | 'OTHER_PROVIDER_VERIFIED' | 'UNKNOWN';
  created_at?: string;
}

export interface DbContentPost {
  id: string;
  company_id: string;
  campaign_id?: string | null;
  title?: string;
  type?: string;
  platforms?: string[];
  channel?: string;
  headline?: string;
  caption: string;
  cta?: string;
  image_url?: string;
  video_url?: string;
  status: 'draft' | 'pending_approval' | 'scheduled' | 'publishing' | 'published' | 'failed' | 'unknown';
  scheduled_date?: string;
  scheduled_time?: string;
  time_slot?: string;
  hashtags?: string[];
  reel_script?: any[];
  created_at?: string;
}

export type IntegrationStatus = 'not_configured' | 'saved' | 'testing' | 'verified' | 'connected' | 'disconnected' | 'error';

export interface DbIntegration {
  id: string;
  company_id: string;
  provider: string;
  status: IntegrationStatus;
  credentials?: Record<string, any>;
  config?: Record<string, any>;
  last_tested_at?: string | null;
  last_error?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface DbGoogleProfileCache {
  company_id: string;
  place_id: string;
  data: any;
  cached_at: string;
}

export interface DbPasswordResetToken {
  id: string;
  user_id: string;
  token_hash: string;
  expires_at: string;
  used_at: string | null;
  created_at: string;
}

export interface DbCompanyAsset {
  id: string;
  company_id: string;
  asset_type: 'logo' | 'photo';
  url: string;
  label?: string | null;
  created_at?: string;
}

export interface DbThemeHistory {
  id: string;
  company_id: string;
  template_id: string;
  palette_id: string;
  used_at: string;
}

export interface DbInvoice {
  id: string;
  company_id: string;
  lead_id?: string;
  deal_id?: string;
  date: string;
  plan: string;
  amount: number;
  gst_amount: number;
  total_amount: number;
  payment_method: string;
  payment_id?: string;
  order_id?: string;
  payment_link_id?: string;
  customer_name?: string;
  customer_email?: string;
  customer_phone?: string;
  status: 'Paid' | 'Pending' | 'Failed' | 'Refunded';
  hsn_code?: string;
  pdf_url?: string;
  created_at?: string;
}

export interface DbSubscription {
  id: string;
  company_id: string;
  plan_id: string;
  plan_name: string;
  status: 'trial' | 'active' | 'past_due' | 'payment_failed' | 'cancelled' | 'expired' | 'trialing';
  amount: number;
  billing_cycle: 'monthly' | 'yearly';
  current_period_start: string;
  current_period_end: string;
  razorpay_subscription_id?: string;
  created_at?: string;
  updated_at?: string;
}

export interface DbCustomDomain {
  id: string;
  company_id: string;
  domain: string;
  status: 'active' | 'pending_verification' | 'failed';
  ssl_status: 'active' | 'provisioning' | 'expired';
  cname_target: string;
  a_record_target: string;
  dns_txt_record: string;
  verified_at?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface DbWebsiteConfig {
  id: string;
  company_id: string;
  subdomain: string;
  primary_color: string;
  secondary_color: string;
  tagline?: string;
  hero_title?: string;
  hero_subtitle?: string;
  meta_description?: string;
  keywords?: string;
  google_analytics_id?: string;
  custom_header_html?: string;
  enable_whatsapp_cta: boolean;
  enable_direct_call_cta: boolean;
  enable_inquiry_form: boolean;
  pages_json?: string;
  created_at?: string;
  updated_at?: string;
}

export interface DbRankObservation {
  id: string;
  company_id: string;
  keyword: string;
  target_place_id?: string | null;
  latitude: number;
  longitude: number;
  grid_index: number;
  grid_label?: string;
  timestamp: string;
  provider: string;
  position: number | null;
  status: 'LIVE' | 'VERIFIED' | 'UNAVAILABLE' | 'FAILED';
  source_evidence?: string;
  top_competitors_json?: string;
}

export interface DbCompetitorObservation {
  id: string;
  company_id: string;
  competitor_id: string;
  name: string;
  place_id?: string | null;
  address?: string | null;
  rating: number | null;
  reviews_count: number | null;
  photos_count: number | null;
  posts_per_week: number | null;
  rank_position: number | null;
  provider: string;
  timestamp: string;
  status: 'LIVE' | 'VERIFIED' | 'USER_ENTERED' | 'UNAVAILABLE' | 'ESTIMATED';
  raw_payload?: string | null;
}

export interface DbPublishingRecord {
  id: string;
  post_id: string;
  company_id: string;
  platform: string;
  status: 'PUBLISHED' | 'FAILED' | 'UNKNOWN' | 'RETRYING';
  provider_post_id?: string | null;
  attempt_count: number;
  max_attempts: number;
  error_type?: 'PERMANENT' | 'RETRYABLE' | 'TIMEOUT_UNKNOWN' | null;
  error_message?: string | null;
  idempotency_key: string;
  published_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface DbInternalCampaign {
  id: string;
  company_id: string;
  name: string;
  objective: string;
  status: 'draft' | 'active' | 'paused' | 'completed';
  start_date: string;
  end_date: string;
  planned_budget: number;
  channels: string[];
  external_campaign_id?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface DbExternalAdCampaign {
  id: string;
  company_id: string;
  internal_campaign_id?: string | null;
  provider: string; // 'meta_ads' | 'google_ads'
  external_campaign_id: string;
  name: string;
  status: 'ACTIVE' | 'PAUSED' | 'ARCHIVED' | 'UNKNOWN' | 'NOT_CONFIGURED';
  fetched_at: string | null;
  spend: number | null;
  impressions: number | null;
  clicks: number | null;
  conversions: number | null;
  conversion_tracking_status: 'ACTIVE' | 'UNAVAILABLE';
  revenue: number | null;
  revenue_attribution_status: 'VERIFIED' | 'UNAVAILABLE';
  roas: number | null;
  raw_metrics_json?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface DbAutonomousRecommendation {
  id: string;
  company_id: string;
  observation: string;
  evidence_ids: string[];
  source: string;
  timestamp: string;
  recommended_action: string;
  action_type: string;
  action_payload?: any;
  affected_metric: string;
  confidence: number;
  risk: 'low' | 'medium' | 'high';
  approval_requirement: 'auto' | 'required';
  status: 'pending' | 'approved' | 'rejected' | 'executed' | 'dismissed';
  created_at?: string;
}

export interface DbAutonomousAction {
  id: string;
  company_id: string;
  recommendation_id?: string | null;
  action_type: string;
  payload?: any;
  source_evidence?: any;
  approval_status: 'pending_approval' | 'approved' | 'rejected' | 'auto_approved';
  execution_state: 'idle' | 'queued' | 'executing' | 'executed' | 'failed' | 'blocked';
  provider_response?: any;
  verification_state: 'unverified' | 'verified' | 'failed' | 'unavailable';
  error?: string | null;
  executed_at?: string | null;
  created_at?: string;
}

export interface DbAutonomousAuditLog {
  id: string;
  company_id: string;
  action_id?: string | null;
  actor: string;
  event_type: string;
  details?: any;
  timestamp?: string;
}

export type JobQueueStatus = 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'RETRY_WAIT' | 'FAILED' | 'CANCELLED';

export interface DbJobQueue {
  id: string;
  company_id: string;
  job_type: 'publishing' | 'ai_summary' | 'seo_scan' | 'competitor_scan' | 'lead_nurture' | 'report' | 'media_render' | string;
  payload: Record<string, any>;
  status: JobQueueStatus;
  attempts: number;
  max_attempts: number;
  locked_at?: string | null;
  locked_by?: string | null;
  idempotency_key?: string | null;
  result?: Record<string, any> | null;
  error_message?: string | null;
  scheduled_for: string;
  created_at?: string;
  updated_at?: string;
}

let pool: mysql.Pool | null = null;
let isMySqlAvailable = false;
let tablesInitialized = false;
let poolInitPromise: Promise<mysql.Pool | null> | null = null;
let lastFailureTime = 0;
let hasLoggedFailure = false;
const RETRY_COOLDOWN_MS = 60000;
const inMemoryCompanyAssets: DbCompanyAsset[] = [];
const inMemoryThemeHistory: DbThemeHistory[] = [];
const inMemoryRankObservations: DbRankObservation[] = [];
const inMemoryCompetitorObservations: DbCompetitorObservation[] = [];
const inMemoryPublishingRecords: DbPublishingRecord[] = [];
const inMemoryAutonomousRecommendations: DbAutonomousRecommendation[] = [];
const inMemoryAutonomousActions: DbAutonomousAction[] = [];
const inMemoryWhatsAppDispatchClaims = new Set<string>();
const inMemoryWhatsAppServiceWindows = new Map<string, { lastInboundAt: number; leadId: string; optedOut: boolean }>();
const inMemoryWhatsAppDeliveryReceipts = new Map<string, WhatsAppDeliveryReceipt>();
const inMemoryAutonomousAuditLogs: DbAutonomousAuditLog[] = [];
const inMemoryInternalCampaigns: DbInternalCampaign[] = [];
const inMemoryExternalAdCampaigns: DbExternalAdCampaign[] = [];
const inMemoryAdSyncWatermarks = new Map<string, { fetchedAt: string; count: number }>();
const inMemoryCustomDomains: DbCustomDomain[] = [];
const inMemoryWebsiteConfigs: DbWebsiteConfig[] = [];
const inMemoryInvoices: DbInvoice[] = [];
const inMemorySubscriptions: DbSubscription[] = [];
const inMemoryJobQueue: DbJobQueue[] = [];

export function isProductionDatabaseMode(): boolean {
  return process.env.NODE_ENV === 'production' || (process.env.IS_PRODUCTION === 'true' && process.env.NODE_ENV !== 'development' && process.env.NODE_ENV !== 'test');
}

export function assertNotProductionFallback(operation: string): void {
  if (isProductionDatabaseMode()) {
    const prodErr: any = new Error(`DATABASE_UNAVAILABLE: Database is unreachable in production mode for operation: ${operation}. In-memory fallback is strictly disabled.`);
    prodErr.code = 'DATABASE_UNAVAILABLE';
    prodErr.status = 503;
    throw prodErr;
  }
}

export function handleDbError(context: string, err: any): never | void {
  const isProd = isProductionDatabaseMode();
  if (isProd) {
    const errMsg = String(err?.message || '');
    const isConnErr =
      err?.code === 'ECONNREFUSED' ||
      err?.code === 'ETIMEDOUT' ||
      err?.code === 'ENOTFOUND' ||
      err?.code === 'PROTOCOL_CONNECTION_LOST' ||
      err?.code === 'DATABASE_UNAVAILABLE' ||
      errMsg.includes('ECONNREFUSED') ||
      errMsg.includes('DATABASE_UNAVAILABLE') ||
      errMsg.includes('connect ECONNREFUSED');

    if (isConnErr) {
      isMySqlAvailable = false;
      if (pool) {
        pool.end().catch(() => {});
        pool = null;
      }
      lastFailureTime = Date.now();
      const prodErr: any = new Error(`DATABASE_UNAVAILABLE: Connection to database failed in production mode (${err?.message || context})`);
      prodErr.code = 'DATABASE_UNAVAILABLE';
      prodErr.status = 503;
      throw prodErr;
    }

    const prodErr: any = new Error(`DATABASE_OPERATION_FAILED: ${context} failed (${err?.message || 'Database operation error'})`);
    prodErr.code = err?.code || 'DATABASE_OPERATION_FAILED';
    prodErr.status = 500;
    throw prodErr;
  }

  if (isMySqlAvailable) {
    console.warn(`[${context}] MySQL error:`, err?.message);
  }
}

function resolveDatabaseConnectionConfig(): {
  host: string;
  user: string;
  password: string;
  database: string;
  port: number;
} | null {
  const envHost = process.env.DB_HOST?.trim();
  const envUser = process.env.DB_USER?.trim();
  const envDatabase = process.env.DB_NAME?.trim();
  if (envHost && envUser && envDatabase) {
    return {
      host: envHost,
      user: envUser,
      password: process.env.DB_PASSWORD || '',
      database: envDatabase,
      port: Number(process.env.DB_PORT) || 3306,
    };
  }

  const rawUrl = process.env.DATABASE_URL?.trim();
  if (rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol === 'mysql:' || parsed.protocol === 'mysql2:') {
        const host = parsed.hostname;
        const user = decodeURIComponent(parsed.username || '');
        const password = decodeURIComponent(parsed.password || '');
        const database = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
        const port = parsed.port ? Number(parsed.port) : 3306;
        if (host && user && database) {
          return { host, user, password, database, port: Number.isFinite(port) && port > 0 ? port : 3306 };
        }
      }
    } catch {
      // Malformed DATABASE_URL treated as unconfigured
    }
  }
  return null;
}

export function getDbStatus(): { connected: boolean; provider: 'mysql' | 'in-memory'; configured: boolean } {
  return {
    connected: isMySqlAvailable,
    provider: isMySqlAvailable ? 'mysql' : 'in-memory',
    configured: Boolean(resolveDatabaseConnectionConfig()),
  };
}

// OWASP standard PBKDF2 iteration count for HMAC-SHA512 (minimum 210,000 iterations)
export const PBKDF2_ITERATIONS = 210000;
const LEGACY_PBKDF2_ITERATIONS = 1000;
const PBKDF2_KEYLEN = 64;
const PBKDF2_DIGEST = 'sha512';

// Authenticated Encryption at Rest for Provider Credentials (AES-256-GCM with key-rotation versioning)
function getCredentialEncryptionSecret(): string {
  const secret = process.env.CREDENTIAL_ENCRYPTION_KEY || process.env.AUTH_SECRET || process.env.JWT_SECRET;
  if (!secret) {
    if (isProductionDatabaseMode()) {
      throw new Error('FATAL_SECURITY_ERROR: CREDENTIAL_ENCRYPTION_KEY or AUTH_SECRET is strictly mandatory in production mode.');
    }
    return 'localpulse_default_sec_enc_key_32b_aes256gcm';
  }
  return secret;
}

const CRED_ENC_KEY = crypto.createHash('sha256').update(getCredentialEncryptionSecret()).digest();

export function encryptCredential(plainText: string): string {
  if (!plainText || typeof plainText !== 'string') return '';
  if (plainText.startsWith('enc:v1:')) return plainText; // already encrypted
  const iv = crypto.randomBytes(12); // 12-byte IV for GCM
  const cipher = crypto.createCipheriv('aes-256-gcm', CRED_ENC_KEY, iv);
  let encrypted = cipher.update(plainText, 'utf8', 'hex');
  encrypted += cipher.final('hex');
  const tag = cipher.getAuthTag().toString('hex');
  return `enc:v1:${iv.toString('hex')}:${tag}:${encrypted}`;
}

export function decryptCredential(cipherText: string): string {
  if (!cipherText || typeof cipherText !== 'string') return '';
  if (!cipherText.startsWith('enc:v1:')) return cipherText; // unencrypted legacy plaintext
  try {
    const parts = cipherText.split(':');
    if (parts.length !== 5) return cipherText;
    const [, , ivHex, tagHex, encryptedHex] = parts;
    const iv = Buffer.from(ivHex, 'hex');
    const tag = Buffer.from(tagHex, 'hex');
    const decipher = crypto.createDecipheriv('aes-256-gcm', CRED_ENC_KEY, iv);
    decipher.setAuthTag(tag);
    let decrypted = decipher.update(encryptedHex, 'hex', 'utf8');
    decrypted += decipher.final('utf8');
    return decrypted;
  } catch (err) {
    console.warn('[decryptCredential] Decryption failed:', err);
    return '';
  }
}

export function encryptCredentialsObject(creds: Record<string, any>): Record<string, any> {
  const result: Record<string, any> = {};
  for (const [k, v] of Object.entries(creds)) {
    const lower = k.toLowerCase();
    const isSensitive = lower.includes('token') || lower.includes('secret') || lower.includes('key') || lower.includes('password') || lower.includes('auth');
    if (isSensitive && typeof v === 'string' && v.trim() && !v.includes('••••')) {
      result[k] = encryptCredential(v.trim());
    } else {
      result[k] = v;
    }
  }
  return result;
}

export function decryptCredentialsObject(creds: Record<string, any>): Record<string, any> {
  const result: Record<string, any> = {};
  for (const [k, v] of Object.entries(creds)) {
    if (typeof v === 'string' && v.startsWith('enc:v1:')) {
      result[k] = decryptCredential(v);
    } else {
      result[k] = v;
    }
  }
  return result;
}

function safeTimingCompare(a: string, b: string): boolean {
  try {
    const bufA = Buffer.from(a, 'hex');
    const bufB = Buffer.from(b, 'hex');
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
  } catch {
    return false;
  }
}

// Password security helpers using native Node crypto with OWASP-hardened parameters
export function hashPassword(password: string): { hash: string; salt: string } {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.pbkdf2Sync(password, salt, PBKDF2_ITERATIONS, PBKDF2_KEYLEN, PBKDF2_DIGEST).toString('hex');
  return { hash, salt };
}

export function verifyPassword(password: string, hash: string, salt: string): boolean {
  if (!password || !hash || !salt) return false;

  // Primary verification using OWASP 210,000 iterations
  const primaryHash = crypto.pbkdf2Sync(password, salt, PBKDF2_ITERATIONS, PBKDF2_KEYLEN, PBKDF2_DIGEST).toString('hex');
  if (safeTimingCompare(primaryHash, hash)) {
    return true;
  }

  // Graceful backward-compatibility check for any pre-existing legacy hashes
  const legacyHash = crypto.pbkdf2Sync(password, salt, LEGACY_PBKDF2_ITERATIONS, PBKDF2_KEYLEN, PBKDF2_DIGEST).toString('hex');
  if (safeTimingCompare(legacyHash, hash)) {
    return true;
  }

  return false;
}

export async function upgradeUserPassword(userId: string, newPlainPassword: string): Promise<void> {
  try {
    const db = await getDbPool();
    if (db) {
      const [rows]: any = await db.query('SELECT password_hash, salt FROM users WHERE id = ? LIMIT 1', [userId]);
      if (!rows || rows.length === 0) return;
      const currentHash = rows[0].password_hash;
      const currentSalt = rows[0].salt;
      if (currentSalt && currentHash) {
        const expectedPrimary = crypto.pbkdf2Sync(newPlainPassword, currentSalt, PBKDF2_ITERATIONS, PBKDF2_KEYLEN, PBKDF2_DIGEST).toString('hex');
        if (safeTimingCompare(expectedPrimary, currentHash)) {
          return;
        }
      }
      const { hash, salt } = hashPassword(newPlainPassword);
      await db.query('UPDATE users SET password_hash = ?, salt = ? WHERE id = ?', [hash, salt, userId]);
      console.log(`[Security] Upgraded user password hash to OWASP 210,000 iterations for user: ${userId}`);
      return;
    }

    assertNotProductionFallback('upgradeUserPassword');
    const memUser = inMemoryUsers.find((u) => u.id === userId);
    if (!memUser) return;
    if (memUser.salt && memUser.password_hash) {
      const expectedPrimary = crypto.pbkdf2Sync(newPlainPassword, memUser.salt, PBKDF2_ITERATIONS, PBKDF2_KEYLEN, PBKDF2_DIGEST).toString('hex');
      if (safeTimingCompare(expectedPrimary, memUser.password_hash)) {
        return;
      }
    }
    const { hash, salt } = hashPassword(newPlainPassword);
    memUser.password_hash = hash;
    memUser.salt = salt;
    console.log(`[Security] Upgraded user password hash to OWASP 210,000 iterations for user: ${userId}`);
  } catch (err: any) {
    console.warn('[upgradeUserPassword] error:', err?.message);
  }
}

// In-Memory stores for development fallback (no hardcoded backdoor credentials)
function getInitialEnvAdmin(): DbUser[] {
  const envEmail = process.env.INITIAL_ADMIN_EMAIL?.trim().toLowerCase();
  const envPass = process.env.INITIAL_ADMIN_PASSWORD?.trim();
  if (envEmail && envPass) {
    const { hash, salt } = hashPassword(envPass);
    return [{
      id: `usr_${crypto.randomUUID().replace(/-/g, '')}`,
      email: envEmail,
      password_hash: hash,
      salt,
      full_name: process.env.INITIAL_ADMIN_NAME?.trim() || 'System Administrator',
      role: 'platform_admin',
      is_platform_admin: true,
      created_at: new Date().toISOString(),
    }];
  }
  return [];
}

const inMemoryUsers: DbUser[] = getInitialEnvAdmin();

const inMemoryCompanies: DbCompany[] = [];
const inMemoryCompanyData: Record<string, DbCompanyData> = {};
const inMemoryLeads: DbLead[] = [];
const inMemoryPasswordResetTokens: DbPasswordResetToken[] = [];
const inMemoryReviews: DbReview[] = [];
const inMemoryContentPosts: DbContentPost[] = [];

/**
 * Returns the primary/default company ID from MySQL or in-memory fallback.
 * Ensures leads submitted via public channels are never orphaned.
 */
export async function getDefaultCompanyId(): Promise<string | null> {
  try {
    const db = await getDbPool();
    if (db) {
      const [rows]: any = await db.query('SELECT id FROM companies ORDER BY created_at ASC LIMIT 1');
      if (rows && rows.length > 0) return rows[0].id;
      return null;
    }
  } catch (err: any) {
    handleDbError('getDefaultCompanyId', err);
  }
  assertNotProductionFallback('getDefaultCompanyId');
  return inMemoryCompanies[0]?.id || null;
}

export async function getDbPool(): Promise<mysql.Pool | null> {
  if (pool && isMySqlAvailable) return pool;

  const dbConfig = resolveDatabaseConnectionConfig();
  if (!dbConfig) {
    if (isProductionDatabaseMode()) {
      const prodErr: any = new Error('DATABASE_UNAVAILABLE: MySQL connection parameters (DB_HOST/DB_NAME/DB_USER or DATABASE_URL) are missing in production mode.');
      prodErr.code = 'DATABASE_UNAVAILABLE';
      prodErr.status = 503;
      throw prodErr;
    }
    return null;
  }

  const { host, user, password, database, port } = dbConfig;

  // If connection recently failed, do not hammer unreachable host on every query
  const now = Date.now();
  if (!isMySqlAvailable && lastFailureTime > 0 && now - lastFailureTime < RETRY_COOLDOWN_MS) {
    if (isProductionDatabaseMode()) {
      const prodErr: any = new Error('DATABASE_UNAVAILABLE: MySQL database is currently unreachable in production mode.');
      prodErr.code = 'DATABASE_UNAVAILABLE';
      prodErr.status = 503;
      throw prodErr;
    }
    return null;
  }

  // If a connection attempt is already in flight, await the same single promise
  if (poolInitPromise) {
    return poolInitPromise;
  }

  poolInitPromise = (async () => {
    let candidatePool: mysql.Pool | null = null;
    try {
      candidatePool = mysql.createPool({
        host,
        user,
        password: password || '',
        database,
        port,
        waitForConnections: true,
        connectionLimit: 10,
        queueLimit: 0,
        connectTimeout: 3000,
      });

      // Verify connection before assigning to global pool
      const connection = await candidatePool.getConnection();
      connection.release();

      pool = candidatePool;
      isMySqlAvailable = true;
      lastFailureTime = 0;
      hasLoggedFailure = false;
      console.log(`[Hostinger MySQL] Successfully connected to database: ${database} at ${host}`);

      if (!tablesInitialized) {
        await autoInitializeTables(pool);
        tablesInitialized = true;
      }

      return pool;
    } catch (err: any) {
      if (!hasLoggedFailure) {
        console.warn(`[Hostinger MySQL] Could not connect to MySQL at ${host}:${port} (${err?.message}). Seamlessly running with resilient in-memory store.`);
        hasLoggedFailure = true;
      }
      if (candidatePool) {
        candidatePool.end().catch(() => {});
      }
      pool = null;
      isMySqlAvailable = false;
      lastFailureTime = Date.now();
      if (isProductionDatabaseMode()) {
        const prodErr: any = new Error(`DATABASE_UNAVAILABLE: Could not connect to database in production mode (${err?.message})`);
        prodErr.code = 'DATABASE_UNAVAILABLE';
        prodErr.status = 503;
        throw prodErr;
      }
      return null;
    } finally {
      poolInitPromise = null;
    }
  })();

  return poolInitPromise;
}

// Auto-create relational tables for users, companies, profiles & leads
async function autoInitializeTables(dbPool: mysql.Pool) {
  try {
    const connection = await dbPool.getConnection();
    try {
      // 1. Users table
      await connection.query(`
        CREATE TABLE IF NOT EXISTS users (
          id VARCHAR(64) PRIMARY KEY,
          email VARCHAR(191) NOT NULL UNIQUE,
          password_hash VARCHAR(255) NOT NULL,
          salt VARCHAR(64) NOT NULL,
          full_name VARCHAR(128) NOT NULL,
          role VARCHAR(32) DEFAULT 'owner',
          is_platform_admin TINYINT(1) NOT NULL DEFAULT 0,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);

      // Ensure is_platform_admin column exists if table was created in an earlier schema
      try {
        const [adminCol]: any = await connection.query(`
          SELECT COLUMN_NAME
          FROM INFORMATION_SCHEMA.COLUMNS
          WHERE TABLE_SCHEMA = DATABASE()
            AND TABLE_NAME = 'users'
            AND COLUMN_NAME = 'is_platform_admin'
        `);
        if (!adminCol || adminCol.length === 0) {
          console.log('[Hostinger MySQL] Self-healing schema: Adding missing is_platform_admin column to users table...');
          await connection.query(`
            ALTER TABLE users
            ADD COLUMN is_platform_admin TINYINT(1) NOT NULL DEFAULT 0 AFTER role
          `);
          console.log('[Hostinger MySQL] Self-healing complete: is_platform_admin column added to users.');
        }
      } catch (colErr: any) {
        console.warn('[Hostinger MySQL] is_platform_admin column check notice:', colErr?.message);
      }

      // Optional: Seed initial admin in MySQL if explicitly configured in environment variables
      const envAdminEmail = process.env.INITIAL_ADMIN_EMAIL?.trim().toLowerCase();
      const envAdminPass = process.env.INITIAL_ADMIN_PASSWORD?.trim();
      if (envAdminEmail && envAdminPass) {
        const [existing]: any = await connection.query('SELECT id FROM users WHERE email = ? LIMIT 1', [envAdminEmail]);
        if (!existing || existing.length === 0) {
          const { hash: adminHash, salt: adminSalt } = hashPassword(envAdminPass);
          const adminId = `usr_${crypto.randomUUID().replace(/-/g, '')}`;
          const adminName = process.env.INITIAL_ADMIN_NAME?.trim() || 'System Administrator';
          await connection.query(`
            INSERT INTO users (id, email, password_hash, salt, full_name, role, is_platform_admin)
            VALUES (?, ?, ?, ?, ?, 'platform_admin', 1)
          `, [adminId, envAdminEmail, adminHash, adminSalt, adminName]);
          console.log(`[Hostinger MySQL] Initial administrator provisioned for: ${envAdminEmail} (is_platform_admin = 1)`);
        } else {
          // Ensure existing bootstrapped INITIAL_ADMIN has is_platform_admin = 1
          await connection.query('UPDATE users SET is_platform_admin = 1 WHERE email = ?', [envAdminEmail]);
        }
      }

      // 2. Companies table
      await connection.query(`
        CREATE TABLE IF NOT EXISTS companies (
          id VARCHAR(64) PRIMARY KEY,
          user_id VARCHAR(64) NOT NULL,
          name VARCHAR(191) NOT NULL,
          legal_name VARCHAR(191),
          category VARCHAR(128) NOT NULL,
          city VARCHAR(128) NOT NULL,
          phone VARCHAR(64),
          website VARCHAR(255),
          google_place_id VARCHAR(128),
          autopilot_enabled TINYINT(1) DEFAULT 0,
          score INT DEFAULT NULL,
          rank_position INT DEFAULT NULL,
          public_form_token VARCHAR(64) DEFAULT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          UNIQUE KEY idx_comp_public_form_token (public_form_token),
          INDEX idx_user (user_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);

      // Ensure public_form_token column exists if table was created in an earlier schema
      try {
        const [tokenCol]: any = await connection.query(`
          SELECT COLUMN_NAME
          FROM INFORMATION_SCHEMA.COLUMNS
          WHERE TABLE_SCHEMA = DATABASE()
            AND TABLE_NAME = 'companies'
            AND COLUMN_NAME = 'public_form_token'
        `);
        if (!tokenCol || tokenCol.length === 0) {
          console.log('[Hostinger MySQL] Self-healing schema: Adding missing public_form_token column to companies table...');
          await connection.query(`
            ALTER TABLE companies
            ADD COLUMN public_form_token VARCHAR(64) DEFAULT NULL AFTER rank_position,
            ADD UNIQUE KEY idx_comp_public_form_token (public_form_token)
          `);
        }
      } catch (colErr: any) {
        console.warn('[Hostinger MySQL] public_form_token column check notice:', colErr?.message);
      }

      // 3. Company Data (Isolated metrics, audits, competitors, etc.)
      await connection.query(`
        CREATE TABLE IF NOT EXISTS company_profiles_data (
          company_id VARCHAR(64) PRIMARY KEY,
          data_payload LONGTEXT NOT NULL,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);

      // 4. Leads table with company isolation
      await connection.query(`
        CREATE TABLE IF NOT EXISTS leads (
          id VARCHAR(64) PRIMARY KEY,
          company_id VARCHAR(64) DEFAULT NULL,
          name VARCHAR(128) NOT NULL,
          company VARCHAR(128),
          phone VARCHAR(64) NOT NULL,
          email VARCHAR(191),
          service VARCHAR(191),
          budget VARCHAR(64),
          stage VARCHAR(32) DEFAULT 'new',
          intent_score INT DEFAULT NULL,
          source VARCHAR(64) DEFAULT 'website',
          notes TEXT,
          ai_suggested_reply TEXT,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          INDEX idx_company_lead (company_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);

      // Proactive Self-Healing Migrations:
      // Verify and add company_id columns & indexes across child tables if imported from legacy schemas
      const tablesToCheck = [
        { table: 'leads', col: 'company_id', idx: 'idx_company_lead' },
        { table: 'reviews', col: 'company_id', idx: 'idx_company_review' },
        { table: 'content_posts', col: 'company_id', idx: 'idx_company_post' },
        { table: 'autonomous_actions', col: 'company_id', idx: 'idx_company_action' },
      ];

      for (const { table, col, idx } of tablesToCheck) {
        try {
          const [cols]: any = await connection.query(`
            SELECT COLUMN_NAME
            FROM INFORMATION_SCHEMA.COLUMNS
            WHERE TABLE_SCHEMA = DATABASE()
              AND TABLE_NAME = ?
              AND COLUMN_NAME = ?
          `, [table, col]);
          if (!cols || cols.length === 0) {
            console.log(`[Hostinger MySQL] Self-healing schema: Adding missing ${col} column to ${table}...`);
            await connection.query(`
              ALTER TABLE \`${table}\`
              ADD COLUMN \`${col}\` VARCHAR(64) DEFAULT NULL AFTER id,
              ADD INDEX \`${idx}\` (\`${col}\`)
            `);
            console.log(`[Hostinger MySQL] Self-healing complete: ${col} column and index added to ${table}.`);
          }
        } catch (colErr: any) {
          console.warn(`[Hostinger MySQL] Column verification notice for ${table}:`, colErr?.message);
        }
      }

      // 5. Reviews table
      await connection.query(`
        CREATE TABLE IF NOT EXISTS reviews (
          id VARCHAR(64) PRIMARY KEY,
          company_id VARCHAR(64) DEFAULT NULL,
          author VARCHAR(255) NOT NULL,
          rating INT DEFAULT NULL,
          date VARCHAR(64) DEFAULT NULL,
          relative_time VARCHAR(64),
          content TEXT NOT NULL,
          sentiment VARCHAR(32) DEFAULT NULL,
          topic VARCHAR(128),
          is_operational_issue TINYINT(1) DEFAULT 0,
          replied TINYINT(1) DEFAULT 0,
          reply_text TEXT,
          reply_date VARCHAR(64),
          source VARCHAR(64) DEFAULT 'manual',
          reply_status VARCHAR(32) DEFAULT NULL,
          external_review_id VARCHAR(128) DEFAULT NULL,
          retrieved_at VARCHAR(64) DEFAULT NULL,
          provenance_status VARCHAR(32) DEFAULT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          INDEX idx_company_review (company_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);

      // 6. Content Posts table
      await connection.query(`
        CREATE TABLE IF NOT EXISTS content_posts (
          id VARCHAR(64) PRIMARY KEY,
          company_id VARCHAR(64) DEFAULT NULL,
          title VARCHAR(255) DEFAULT NULL,
          type VARCHAR(64) DEFAULT 'offer',
          platforms TEXT DEFAULT NULL,
          channel VARCHAR(64) NOT NULL DEFAULT 'google',
          headline VARCHAR(255) DEFAULT NULL,
          caption TEXT NOT NULL,
          cta VARCHAR(255) DEFAULT NULL,
          image_url TEXT,
          status VARCHAR(32) DEFAULT 'draft',
          scheduled_date VARCHAR(64) DEFAULT NULL,
          scheduled_time VARCHAR(64) DEFAULT NULL,
          time_slot VARCHAR(64) DEFAULT NULL,
          hashtags TEXT,
          reel_script TEXT DEFAULT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          INDEX idx_company_post (company_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);

      // Self-heal extended columns on content_posts if table already existed with minimal columns
      const postColumnsToCheck = [
        { col: 'campaign_id', def: 'VARCHAR(64) DEFAULT NULL AFTER company_id' },
        { col: 'title', def: 'VARCHAR(255) DEFAULT NULL AFTER company_id' },
        { col: 'type', def: "VARCHAR(64) DEFAULT 'offer' AFTER title" },
        { col: 'platforms', def: 'TEXT DEFAULT NULL AFTER type' },
        { col: 'headline', def: 'VARCHAR(255) DEFAULT NULL AFTER channel' },
        { col: 'cta', def: 'VARCHAR(255) DEFAULT NULL AFTER caption' },
        { col: 'scheduled_date', def: 'VARCHAR(64) DEFAULT NULL AFTER status' },
        { col: 'time_slot', def: 'VARCHAR(64) DEFAULT NULL AFTER scheduled_time' },
        { col: 'video_url', def: 'TEXT DEFAULT NULL AFTER image_url' },
        { col: 'reel_script', def: 'TEXT DEFAULT NULL AFTER hashtags' },
      ];

      for (const { col, def } of postColumnsToCheck) {
        try {
          const [cols]: any = await connection.query(`
            SELECT COLUMN_NAME
            FROM INFORMATION_SCHEMA.COLUMNS
            WHERE TABLE_SCHEMA = DATABASE()
              AND TABLE_NAME = 'content_posts'
              AND COLUMN_NAME = ?
          `, [col]);
          if (!cols || cols.length === 0) {
            console.log(`[Hostinger MySQL] Self-healing schema: Adding missing column ${col} to content_posts...`);
            await connection.query(`ALTER TABLE content_posts ADD COLUMN \`${col}\` ${def}`);
          }
        } catch (colErr: any) {
          console.warn(`[Hostinger MySQL] Column check warning for content_posts.${col}:`, colErr?.message);
        }
      }

      // 7. Autonomous Actions table
      await connection.query(`
        CREATE TABLE IF NOT EXISTS autonomous_actions (
          id VARCHAR(64) PRIMARY KEY,
          company_id VARCHAR(64) DEFAULT NULL,
          type VARCHAR(64) NOT NULL,
          title VARCHAR(255) NOT NULL,
          description TEXT NOT NULL,
          impact VARCHAR(128),
          action_type VARCHAR(64) DEFAULT 'automatic',
          status VARCHAR(32) DEFAULT 'pending_approval',
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          INDEX idx_company_action (company_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);

      // 8. Business Profile table
      await connection.query(`
        CREATE TABLE IF NOT EXISTS business_profile (
          id VARCHAR(64) PRIMARY KEY,
          name VARCHAR(255) NOT NULL,
          category VARCHAR(255) NOT NULL,
          address TEXT NOT NULL,
          city VARCHAR(128) NOT NULL,
          phone VARCHAR(64) NOT NULL,
          email VARCHAR(255) NOT NULL,
          website VARCHAR(255) NOT NULL,
          whatsapp VARCHAR(64) NOT NULL,
          services_json JSON,
          settings_json JSON,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);

      // 9. Company Integrations table (Real API credentials & live verification)
      await connection.query(`
        CREATE TABLE IF NOT EXISTS company_integrations (
          id VARCHAR(64) PRIMARY KEY,
          company_id VARCHAR(64) NOT NULL,
          provider VARCHAR(64) NOT NULL,
          status VARCHAR(32) NOT NULL DEFAULT 'not_configured',
          credentials TEXT,
          config TEXT,
          last_tested_at VARCHAR(64),
          last_error TEXT,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY idx_company_provider (company_id, provider),
          INDEX idx_comp_integ (company_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);

      // 10. Google Business Profile & Places API Cache table (Short TTL to prevent redundant Places API costs)
      await connection.query(`
        CREATE TABLE IF NOT EXISTS google_profile_cache (
          company_id VARCHAR(64) PRIMARY KEY,
          place_id VARCHAR(128) NOT NULL,
          data_payload LONGTEXT NOT NULL,
          cached_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          INDEX idx_gpc_comp (company_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);

      // 11. Password Reset Tokens (Self-Service Recovery)
      await connection.query(`
        CREATE TABLE IF NOT EXISTS password_reset_tokens (
          id VARCHAR(64) PRIMARY KEY,
          user_id VARCHAR(64) NOT NULL,
          token_hash VARCHAR(64) NOT NULL,
          expires_at DATETIME NOT NULL,
          used_at DATETIME DEFAULT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          INDEX idx_prt_token_hash (token_hash),
          INDEX idx_prt_user_id (user_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);

      // 12. Company Assets (Logo, Photos, Brand Media Library)
      await connection.query(`
        CREATE TABLE IF NOT EXISTS company_assets (
          id VARCHAR(64) PRIMARY KEY,
          company_id VARCHAR(64) NOT NULL,
          asset_type ENUM('logo', 'photo') NOT NULL,
          url VARCHAR(512) NOT NULL,
          label VARCHAR(255) DEFAULT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          INDEX idx_company_assets_comp (company_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);

      // 13. Content Theme History (Combinatorial Theme & Palette Rotation Engine)
      await connection.query(`
        CREATE TABLE IF NOT EXISTS content_theme_history (
          id VARCHAR(64) PRIMARY KEY,
          company_id VARCHAR(64) NOT NULL,
          template_id VARCHAR(64) NOT NULL,
          palette_id VARCHAR(64) NOT NULL,
          used_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          INDEX idx_cth_company_used (company_id, used_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);

      // 14. Invoices Table (GST Compliant Invoices via Razorpay / Direct)
      await connection.query(`
        CREATE TABLE IF NOT EXISTS invoices (
          id VARCHAR(64) PRIMARY KEY,
          company_id VARCHAR(64) NOT NULL,
          lead_id VARCHAR(64) DEFAULT NULL,
          date VARCHAR(32) NOT NULL,
          plan VARCHAR(128) NOT NULL,
          amount DECIMAL(10,2) NOT NULL,
          gst_amount DECIMAL(10,2) NOT NULL DEFAULT 0.00,
          total_amount DECIMAL(10,2) NOT NULL,
          payment_method VARCHAR(128) NOT NULL DEFAULT 'UPI / Razorpay',
          payment_id VARCHAR(128) DEFAULT NULL,
          order_id VARCHAR(128) DEFAULT NULL,
          payment_link_id VARCHAR(128) DEFAULT NULL,
          customer_name VARCHAR(255) DEFAULT NULL,
          customer_email VARCHAR(255) DEFAULT NULL,
          customer_phone VARCHAR(64) DEFAULT NULL,
          status VARCHAR(32) NOT NULL DEFAULT 'Paid',
          hsn_code VARCHAR(32) DEFAULT '998314',
          pdf_url VARCHAR(512) DEFAULT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          INDEX idx_invoices_company (company_id),
          INDEX idx_invoices_payment (payment_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);

      // 15. Subscriptions Table
      await connection.query(`
        CREATE TABLE IF NOT EXISTS subscriptions (
          id VARCHAR(64) PRIMARY KEY,
          company_id VARCHAR(64) NOT NULL,
          plan_id VARCHAR(64) NOT NULL DEFAULT 'growth',
          plan_name VARCHAR(128) NOT NULL DEFAULT 'Growth Tier',
          status VARCHAR(32) NOT NULL DEFAULT 'active',
          amount DECIMAL(10,2) NOT NULL DEFAULT 799.00,
          billing_cycle VARCHAR(32) NOT NULL DEFAULT 'monthly',
          current_period_start TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          current_period_end TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          razorpay_subscription_id VARCHAR(128) DEFAULT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY idx_company_sub (company_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);

      // 15b. Processed Webhook Events Table (Idempotency)
      await connection.query(`
        CREATE TABLE IF NOT EXISTS processed_webhook_events (
          id VARCHAR(128) PRIMARY KEY,
          event_type VARCHAR(64) NOT NULL,
          company_id VARCHAR(64) DEFAULT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);

      // 16. Custom Domains Table (Static Hosting & Domain Routing)
      await connection.query(`
        CREATE TABLE IF NOT EXISTS custom_domains (
          id VARCHAR(64) PRIMARY KEY,
          company_id VARCHAR(64) NOT NULL,
          domain VARCHAR(255) NOT NULL,
          status VARCHAR(32) NOT NULL DEFAULT 'pending_verification',
          ssl_status VARCHAR(32) NOT NULL DEFAULT 'provisioning',
          cname_target VARCHAR(255) NOT NULL DEFAULT 'cname.bga.aaditechs.in',
          a_record_target VARCHAR(64) NOT NULL DEFAULT '77.37.54.108',
          dns_txt_record VARCHAR(255) DEFAULT NULL,
          verified_at TIMESTAMP NULL DEFAULT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY idx_company_domain (company_id, domain),
          UNIQUE KEY uq_custom_domain_host (domain),
          INDEX idx_domains_company (company_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);

      // 17. Website Configs Table (Storefront metadata, SEO, custom HTML)
      await connection.query(`
        CREATE TABLE IF NOT EXISTS website_configs (
          id VARCHAR(64) PRIMARY KEY,
          company_id VARCHAR(64) NOT NULL,
          subdomain VARCHAR(128) NOT NULL,
          primary_color VARCHAR(32) NOT NULL DEFAULT '#4f46e5',
          secondary_color VARCHAR(32) NOT NULL DEFAULT '#06b6d4',
          tagline VARCHAR(255) DEFAULT NULL,
          hero_title VARCHAR(255) DEFAULT NULL,
          hero_subtitle TEXT DEFAULT NULL,
          meta_description TEXT DEFAULT NULL,
          keywords TEXT DEFAULT NULL,
          google_analytics_id VARCHAR(64) DEFAULT NULL,
          custom_header_html TEXT DEFAULT NULL,
          enable_whatsapp_cta BOOLEAN NOT NULL DEFAULT TRUE,
          enable_direct_call_cta BOOLEAN NOT NULL DEFAULT TRUE,
          enable_inquiry_form BOOLEAN NOT NULL DEFAULT TRUE,
          pages_json LONGTEXT DEFAULT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY idx_company_webconfig (company_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);

      // 18. Rank Observations Table (Geocoded 3x3 Grid Historical Observations)
      await connection.query(`
        CREATE TABLE IF NOT EXISTS rank_observations (
          id VARCHAR(64) PRIMARY KEY,
          company_id VARCHAR(64) NOT NULL,
          keyword VARCHAR(191) NOT NULL,
          target_place_id VARCHAR(128) DEFAULT NULL,
          latitude DECIMAL(10,7) NOT NULL,
          longitude DECIMAL(10,7) NOT NULL,
          grid_index INT NOT NULL,
          grid_label VARCHAR(128) DEFAULT NULL,
          timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          provider VARCHAR(64) NOT NULL,
          position INT DEFAULT NULL,
          status VARCHAR(32) NOT NULL,
          source_evidence TEXT DEFAULT NULL,
          top_competitors_json LONGTEXT DEFAULT NULL,
          INDEX idx_ro_comp_kw (company_id, keyword),
          INDEX idx_ro_timestamp (timestamp)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);

      // 19. Competitor Observations Table (Historical Snapshots & Change Tracking)
      await connection.query(`
        CREATE TABLE IF NOT EXISTS competitor_observations (
          id VARCHAR(64) PRIMARY KEY,
          company_id VARCHAR(64) NOT NULL,
          competitor_id VARCHAR(64) NOT NULL,
          name VARCHAR(255) NOT NULL,
          place_id VARCHAR(128) DEFAULT NULL,
          address VARCHAR(512) DEFAULT NULL,
          rating DECIMAL(3,2) DEFAULT NULL,
          reviews_count INT DEFAULT NULL,
          photos_count INT DEFAULT NULL,
          posts_per_week DECIMAL(4,2) DEFAULT NULL,
          rank_position INT DEFAULT NULL,
          provider VARCHAR(64) NOT NULL,
          timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          status VARCHAR(32) NOT NULL,
          raw_payload LONGTEXT DEFAULT NULL,
          INDEX idx_co_comp_competitor (company_id, competitor_id),
          INDEX idx_co_timestamp (timestamp)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);

      // 20. Publishing Records Table (Content -> Job -> Provider API -> Provider Success -> Record -> Published)
      await connection.query(`
        CREATE TABLE IF NOT EXISTS publishing_records (
          id VARCHAR(64) PRIMARY KEY,
          post_id VARCHAR(64) NOT NULL,
          company_id VARCHAR(64) NOT NULL,
          platform VARCHAR(64) NOT NULL,
          status VARCHAR(32) NOT NULL DEFAULT 'RETRYING',
          provider_post_id VARCHAR(128) DEFAULT NULL,
          attempt_count INT NOT NULL DEFAULT 1,
          max_attempts INT NOT NULL DEFAULT 3,
          error_type VARCHAR(64) DEFAULT NULL,
          error_message TEXT DEFAULT NULL,
          idempotency_key VARCHAR(128) NOT NULL,
          published_at TIMESTAMP NULL DEFAULT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          INDEX idx_pub_post_plat (post_id, platform),
          INDEX idx_pub_company (company_id),
          INDEX idx_pub_idempotency (idempotency_key),
          INDEX idx_pub_status (status)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);

      // 21. Internal Campaigns Table (Marketing Plans, Objectives, Timelines & Budgets)
      await connection.query(`
        CREATE TABLE IF NOT EXISTS internal_campaigns (
          id VARCHAR(64) PRIMARY KEY,
          company_id VARCHAR(64) NOT NULL,
          name VARCHAR(255) NOT NULL,
          objective TEXT NOT NULL,
          status ENUM('draft', 'active', 'paused', 'completed') NOT NULL DEFAULT 'active',
          start_date VARCHAR(64) NOT NULL,
          end_date VARCHAR(64) NOT NULL,
          planned_budget DECIMAL(10,2) NOT NULL DEFAULT 0.00,
          channels TEXT DEFAULT NULL,
          external_campaign_id VARCHAR(128) DEFAULT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          INDEX idx_int_camp_company (company_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);

      // 22. External Ad Campaigns Table (Telemetry from Verified Ad Providers)
      await connection.query(`
        CREATE TABLE IF NOT EXISTS external_ad_campaigns (
          id VARCHAR(64) PRIMARY KEY,
          company_id VARCHAR(64) NOT NULL,
          internal_campaign_id VARCHAR(64) DEFAULT NULL,
          provider VARCHAR(64) NOT NULL,
          external_campaign_id VARCHAR(128) NOT NULL,
          name VARCHAR(255) NOT NULL,
          status VARCHAR(32) NOT NULL DEFAULT 'UNKNOWN',
          fetched_at VARCHAR(64) DEFAULT NULL,
          spend DECIMAL(10,2) DEFAULT NULL,
          impressions BIGINT DEFAULT NULL,
          clicks BIGINT DEFAULT NULL,
          conversions BIGINT DEFAULT NULL,
          conversion_tracking_status VARCHAR(32) NOT NULL DEFAULT 'UNAVAILABLE',
          revenue DECIMAL(10,2) DEFAULT NULL,
          revenue_attribution_status VARCHAR(32) NOT NULL DEFAULT 'UNAVAILABLE',
          roas DECIMAL(10,2) DEFAULT NULL,
          raw_metrics_json LONGTEXT DEFAULT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY idx_ext_camp_prov_id (company_id, provider, external_campaign_id),
          INDEX idx_ext_camp_company (company_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);

      await connection.query(`
        CREATE TABLE IF NOT EXISTS external_ad_sync_watermarks (
          company_id VARCHAR(64) NOT NULL, provider VARCHAR(64) NOT NULL,
          fetched_at VARCHAR(64) NOT NULL, campaign_count INT UNSIGNED NOT NULL,
          PRIMARY KEY (company_id, provider)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);

      await connection.query(`
        CREATE TABLE IF NOT EXISTS whatsapp_delivery_receipts (
          id CHAR(64) NOT NULL PRIMARY KEY,
          company_id VARCHAR(64) NOT NULL,
          sender_id VARCHAR(64) NOT NULL,
          message_id VARCHAR(512) NOT NULL,
          recipient_id VARCHAR(32) NOT NULL,
          delivery_status VARCHAR(16) NOT NULL,
          status_rank TINYINT UNSIGNED NOT NULL,
          provider_timestamp BIGINT UNSIGNED NOT NULL,
          INDEX idx_wa_receipt_company (company_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);

      await connection.query(`
        CREATE TABLE IF NOT EXISTS autonomous_whatsapp_dispatch_claims (
          company_id VARCHAR(64) NOT NULL,
          lead_id VARCHAR(64) NOT NULL,
          action_id VARCHAR(64) NOT NULL,
          claimed_at VARCHAR(64) NOT NULL,
          PRIMARY KEY (company_id, lead_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);

      await connection.query(`
        CREATE TABLE IF NOT EXISTS whatsapp_service_windows (
          company_id VARCHAR(64) NOT NULL,
          sender_id VARCHAR(64) NOT NULL,
          recipient_id VARCHAR(32) NOT NULL,
          last_inbound_at BIGINT UNSIGNED NOT NULL,
          lead_id VARCHAR(64) NOT NULL,
          opted_out TINYINT(1) NOT NULL DEFAULT 0,
          PRIMARY KEY (company_id, sender_id, recipient_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);

      await connection.query(`
        CREATE TABLE IF NOT EXISTS google_oauth_states (
          state_hash VARCHAR(64) PRIMARY KEY,
          company_id VARCHAR(64) NOT NULL,
          user_id VARCHAR(64) NOT NULL,
          nonce_hash VARCHAR(64) NOT NULL,
          redirect_uri VARCHAR(512) NOT NULL,
          expires_at_ms BIGINT UNSIGNED NOT NULL,
          consumed_at_ms BIGINT UNSIGNED DEFAULT NULL,
          created_at_ms BIGINT UNSIGNED NOT NULL,
          INDEX idx_gos_company_user (company_id, user_id),
          INDEX idx_gos_expires (expires_at_ms)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);

      // 23. Autonomous Recommendations Table
      await connection.query(`
        CREATE TABLE IF NOT EXISTS autonomous_recommendations (
          id VARCHAR(64) PRIMARY KEY,
          company_id VARCHAR(64) NOT NULL,
          observation TEXT NOT NULL,
          evidence_ids TEXT NOT NULL,
          source VARCHAR(64) NOT NULL,
          timestamp VARCHAR(64) NOT NULL,
          recommended_action TEXT NOT NULL,
          action_type VARCHAR(64) NOT NULL,
          action_payload LONGTEXT DEFAULT NULL,
          affected_metric VARCHAR(128) NOT NULL,
          confidence INT NOT NULL DEFAULT 85,
          risk ENUM('low', 'medium', 'high') NOT NULL DEFAULT 'medium',
          approval_requirement ENUM('auto', 'required') NOT NULL DEFAULT 'required',
          status VARCHAR(32) NOT NULL DEFAULT 'pending',
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          INDEX idx_ar_company (company_id),
          INDEX idx_ar_status (status)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);

      // 24. Autonomous Actions Table (Execution State Machine)
      await connection.query(`
        CREATE TABLE IF NOT EXISTS autonomous_actions (
          id VARCHAR(64) PRIMARY KEY,
          company_id VARCHAR(64) NOT NULL,
          recommendation_id VARCHAR(64) DEFAULT NULL,
          action_type VARCHAR(64) NOT NULL,
          payload LONGTEXT DEFAULT NULL,
          source_evidence LONGTEXT DEFAULT NULL,
          approval_status VARCHAR(32) NOT NULL DEFAULT 'pending_approval',
          execution_state VARCHAR(32) NOT NULL DEFAULT 'idle',
          provider_response LONGTEXT DEFAULT NULL,
          verification_state VARCHAR(32) NOT NULL DEFAULT 'unverified',
          error TEXT DEFAULT NULL,
          executed_at VARCHAR(64) DEFAULT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          INDEX idx_aa_company (company_id),
          INDEX idx_aa_approval (approval_status),
          INDEX idx_aa_execution (execution_state)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);

      // 25. Autonomous Audit Logs Table (Immutable Governance Trail)
      await connection.query(`
        CREATE TABLE IF NOT EXISTS autonomous_audit_logs (
          id VARCHAR(64) PRIMARY KEY,
          company_id VARCHAR(64) NOT NULL,
          action_id VARCHAR(64) DEFAULT NULL,
          actor VARCHAR(128) NOT NULL,
          event_type VARCHAR(64) NOT NULL,
          details LONGTEXT DEFAULT NULL,
          timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          INDEX idx_aal_company (company_id),
          INDEX idx_aal_timestamp (timestamp)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);

      // 26. Job Queue Table (Shared-Hosting-Safe Persistent Task Queue)
      await connection.query(`
        CREATE TABLE IF NOT EXISTS job_queue (
          id VARCHAR(64) PRIMARY KEY,
          company_id VARCHAR(64) NOT NULL,
          job_type VARCHAR(64) NOT NULL,
          payload LONGTEXT NOT NULL,
          status VARCHAR(32) NOT NULL DEFAULT 'QUEUED',
          attempts INT NOT NULL DEFAULT 0,
          max_attempts INT NOT NULL DEFAULT 3,
          locked_at TIMESTAMP NULL DEFAULT NULL,
          locked_by VARCHAR(128) DEFAULT NULL,
          idempotency_key VARCHAR(128) DEFAULT NULL,
          result LONGTEXT DEFAULT NULL,
          error_message TEXT DEFAULT NULL,
          scheduled_for TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          INDEX idx_jq_status_sched (status, scheduled_for),
          INDEX idx_jq_company (company_id),
          INDEX idx_jq_idempotency (idempotency_key),
          UNIQUE KEY uq_jq_company_idempotency (company_id, idempotency_key)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);

      console.log('[Hostinger MySQL] Relational Multi-Tenant Tables verified & ready!');
    } finally {
      connection.release();
    }
  } catch (err: any) {
    console.warn('[Hostinger MySQL] Table auto-initialization error (proceeding safely):', err?.message);
  }
}

// ---------------- USER AUTHENTICATION ---------------- //

export async function findUserByEmail(email: string): Promise<DbUser | null> {
  const cleanEmail = email.toLowerCase().trim();
  try {
    const db = await getDbPool();
    if (db) {
      const [rows]: any = await db.query('SELECT * FROM users WHERE email = ? LIMIT 1', [cleanEmail]);
      if (rows && rows.length > 0) {
        const u = rows[0];
        return {
          ...u,
          is_platform_admin: Boolean(u.is_platform_admin),
        } as DbUser;
      }
      return null;
    }
  } catch (err: any) {
    handleDbError('findUserByEmail', err);
  }

  assertNotProductionFallback('findUserByEmail');
  const memUser = inMemoryUsers.find((u) => u.email.toLowerCase() === cleanEmail);
  return memUser ? { ...memUser, is_platform_admin: Boolean(memUser.is_platform_admin) } : null;
}

export async function findUserById(id: string): Promise<DbUser | null> {
  try {
    const db = await getDbPool();
    if (db) {
      const [rows]: any = await db.query('SELECT * FROM users WHERE id = ? LIMIT 1', [id]);
      if (rows && rows.length > 0) {
        const u = rows[0];
        return {
          ...u,
          is_platform_admin: Boolean(u.is_platform_admin),
        } as DbUser;
      }
      return null;
    }
  } catch (err: any) {
    handleDbError('findUserById', err);
  }

  assertNotProductionFallback('findUserById');
  const memUser = inMemoryUsers.find((u) => u.id === id);
  return memUser ? { ...memUser, is_platform_admin: Boolean(memUser.is_platform_admin) } : null;
}

export const getUserByEmail = findUserByEmail;
export const getUserById = findUserById;

export async function createUser(data: {
  email: string;
  password: string;
  full_name: string;
  role?: 'owner' | 'manager' | 'agency';
}): Promise<DbUser> {
  const { hash, salt } = hashPassword(data.password);
  const allowedRoles = ['owner', 'manager', 'agency'] as const;
  const safeRole: DbUser['role'] = (data.role && allowedRoles.includes(data.role as any)) ? data.role : 'owner';

  const newUser: DbUser = {
    id: `usr_${crypto.randomUUID().replace(/-/g, '')}`,
    email: data.email.toLowerCase().trim(),
    password_hash: hash,
    salt,
    full_name: data.full_name.trim(),
    role: safeRole,
    is_platform_admin: false, // Never settable via public registration
    created_at: new Date().toISOString(),
  };

  try {
    const db = await getDbPool();
    if (db) {
      await db.query(
        'INSERT INTO users (id, email, password_hash, salt, full_name, role, is_platform_admin) VALUES (?, ?, ?, ?, ?, ?, 0)',
        [newUser.id, newUser.email, newUser.password_hash, newUser.salt, newUser.full_name, newUser.role]
      );
      return newUser;
    }
  } catch (err: any) {
    handleDbError('createUser', err);
  }

  assertNotProductionFallback('createUser');
  inMemoryUsers.push(newUser);
  return newUser;
}

export async function updateUserPassword(userId: string, newPlainPassword: string): Promise<boolean> {
  const { hash, salt } = hashPassword(newPlainPassword);
  try {
    const db = await getDbPool();
    if (db) {
      await db.query('UPDATE users SET password_hash = ?, salt = ? WHERE id = ?', [hash, salt, userId]);
      return true;
    }
  } catch (err: any) {
    handleDbError('updateUserPassword', err);
  }

  assertNotProductionFallback('updateUserPassword');
  const memUser = inMemoryUsers.find((u) => u.id === userId);
  if (memUser) {
    memUser.password_hash = hash;
    memUser.salt = salt;
    return true;
  }
  return false;
}

export async function createPasswordResetToken(
  userId: string,
  tokenHash: string,
  expiresAt: Date
): Promise<string> {
  const id = `prt_${crypto.randomUUID().replace(/-/g, '')}`;
  const expiresAtIso = expiresAt.toISOString();
  const mysqlExpiresAt = expiresAtIso.slice(0, 19).replace('T', ' ');
  const nowIso = new Date().toISOString();

  try {
    const db = await getDbPool();
    if (db) {
      await db.query(
        'INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at) VALUES (?, ?, ?, ?)',
        [id, userId, tokenHash, mysqlExpiresAt]
      );
      return id;
    }
  } catch (err: any) {
    handleDbError('createPasswordResetToken', err);
  }

  assertNotProductionFallback('createPasswordResetToken');
  inMemoryPasswordResetTokens.push({
    id,
    user_id: userId,
    token_hash: tokenHash,
    expires_at: expiresAtIso,
    used_at: null,
    created_at: nowIso,
  });

  return id;
}

export async function findPasswordResetToken(tokenHash: string): Promise<DbPasswordResetToken | null> {
  try {
    const db = await getDbPool();
    if (db) {
      const [rows]: any = await db.query(
        'SELECT * FROM password_reset_tokens WHERE token_hash = ? LIMIT 1',
        [tokenHash]
      );
      if (rows && rows.length > 0) {
        const r = rows[0];
        return {
          id: r.id,
          user_id: r.user_id,
          token_hash: r.token_hash,
          expires_at: r.expires_at instanceof Date ? r.expires_at.toISOString() : String(r.expires_at),
          used_at: r.used_at ? (r.used_at instanceof Date ? r.used_at.toISOString() : String(r.used_at)) : null,
          created_at: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
        };
      }
      return null;
    }
  } catch (err: any) {
    handleDbError('findPasswordResetToken', err);
  }

  assertNotProductionFallback('findPasswordResetToken');
  const mem = inMemoryPasswordResetTokens.find((t) => t.token_hash === tokenHash);
  return mem ? { ...mem } : null;
}

export async function markPasswordResetTokenUsed(tokenId: string, userId: string): Promise<void> {
  const now = new Date();
  const mysqlNow = now.toISOString().slice(0, 19).replace('T', ' ');
  const nowIso = now.toISOString();

  try {
    const db = await getDbPool();
    if (db) {
      await db.query(
        'UPDATE password_reset_tokens SET used_at = ? WHERE id = ? OR (user_id = ? AND used_at IS NULL)',
        [mysqlNow, tokenId, userId]
      );
      return;
    }
  } catch (err: any) {
    handleDbError('markPasswordResetTokenUsed', err);
  }

  assertNotProductionFallback('markPasswordResetTokenUsed');

  for (const t of inMemoryPasswordResetTokens) {
    if (t.id === tokenId || (t.user_id === userId && !t.used_at)) {
      t.used_at = nowIso;
    }
  }
}

// ---------------- MULTI-COMPANY MANAGEMENT ---------------- //

export async function getAllCompanies(): Promise<DbCompany[]> {
  try {
    const db = await getDbPool();
    if (db) {
      const [rows]: any = await db.query('SELECT * FROM companies ORDER BY created_at ASC');
      return rows as DbCompany[];
    }
  } catch (err: any) {
    handleDbError('getAllCompanies', err);
  }

  assertNotProductionFallback('getAllCompanies');
  return inMemoryCompanies;
}

export async function getUserCompanies(userId: string): Promise<DbCompany[]> {
  try {
    const db = await getDbPool();
    if (db) {
      const [rows]: any = await db.query('SELECT * FROM companies WHERE user_id = ? ORDER BY created_at ASC', [userId]);
      return rows as DbCompany[];
    }
  } catch (err: any) {
    handleDbError('getUserCompanies', err);
    throw err;
  }

  assertNotProductionFallback('getUserCompanies');
  return inMemoryCompanies.filter((c) => c.user_id === userId);
}

export async function getCompanyById(companyId: string): Promise<DbCompany | null> {
  try {
    const db = await getDbPool();
    if (db) {
      const [rows]: any = await db.query('SELECT * FROM companies WHERE id = ? LIMIT 1', [companyId]);
      if (rows && rows.length > 0) return rows[0] as DbCompany;
      return null;
    }
  } catch (err: any) {
    handleDbError('getCompanyById', err);
  }

  assertNotProductionFallback('getCompanyById');
  return inMemoryCompanies.find((c) => c.id === companyId) || null;
}

/** Persist the workspace kill switch before reporting a successful change. */
export async function setCompanyAutopilotEnabled(companyId: string, enabled: boolean): Promise<boolean | null> {
  try {
    const db = await getDbPool();
    if (db) {
      await db.query('UPDATE companies SET autopilot_enabled = ? WHERE id = ?', [enabled ? 1 : 0, companyId]);
      const [rows]: any = await db.query('SELECT autopilot_enabled FROM companies WHERE id = ? LIMIT 1', [companyId]);
      return rows.length ? Boolean(rows[0].autopilot_enabled) : null;
    }
  } catch (err: any) {
    handleDbError('setCompanyAutopilotEnabled', err);
    throw err;
  }
  assertNotProductionFallback('setCompanyAutopilotEnabled');
  const company = inMemoryCompanies.find(c => c.id === companyId);
  if (!company) return null;
  company.autopilot_enabled = enabled;
  return enabled;
}

export async function createCompany(data: {
  id?: string;
  user_id: string;
  name: string;
  legal_name?: string;
  category: string;
  city: string;
  phone?: string;
  website?: string;
  google_place_id?: string;
  autopilot_enabled?: boolean | number;
  score?: number | null;
  rank_position?: number | null;
  public_form_token?: string;
}): Promise<DbCompany> {
  const publicFormToken = data.public_form_token || `pft_${crypto.randomUUID().replace(/-/g, '')}`;
  const newCompany: DbCompany = {
    id: data.id || `comp_${crypto.randomUUID().replace(/-/g, '')}`,
    user_id: data.user_id,
    name: data.name.trim(),
    legal_name: data.legal_name?.trim() || data.name.trim(),
    category: data.category.trim(),
    city: data.city.trim(),
    phone: data.phone || '',
    website: data.website || '',
    google_place_id: data.google_place_id || '',
    autopilot_enabled: data.autopilot_enabled !== undefined ? Boolean(data.autopilot_enabled) : false,
    score: data.score !== undefined && data.score !== null ? data.score : null,
    rank_position: data.rank_position !== undefined ? data.rank_position : undefined,
    public_form_token: publicFormToken,
    created_at: new Date().toISOString(),
  };

  try {
    const db = await getDbPool();
    if (db) {
      await db.query(
        `INSERT INTO companies (id, user_id, name, legal_name, category, city, phone, website, google_place_id, autopilot_enabled, score, rank_position, public_form_token)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          newCompany.id,
          newCompany.user_id,
          newCompany.name,
          newCompany.legal_name,
          newCompany.category,
          newCompany.city,
          newCompany.phone,
          newCompany.website,
          newCompany.google_place_id,
          newCompany.autopilot_enabled ? 1 : 0,
          newCompany.score,
          newCompany.rank_position !== undefined ? newCompany.rank_position : null,
          newCompany.public_form_token,
        ]
      );
      return newCompany;
    }
  } catch (err: any) {
    handleDbError('createCompany', err);
  }

  assertNotProductionFallback('createCompany');
  inMemoryCompanies.push(newCompany);
  return newCompany;
}

export async function findCompanyByPublicFormToken(token: string): Promise<DbCompany | null> {
  if (!token || typeof token !== 'string') return null;
  try {
    const db = await getDbPool();
    if (db) {
      const [rows]: any = await db.query('SELECT * FROM companies WHERE public_form_token = ? LIMIT 1', [token]);
      if (rows && rows.length > 0) return rows[0] as DbCompany;
      return null;
    }
  } catch (err: any) {
    handleDbError('findCompanyByPublicFormToken', err);
  }

  assertNotProductionFallback('findCompanyByPublicFormToken');
  return inMemoryCompanies.find((c) => c.public_form_token === token) || null;
}

export async function getCompanyDataPayload(companyId: string): Promise<DbCompanyData | null> {
  try {
    const db = await getDbPool();
    if (db) {
      const [rows]: any = await db.query('SELECT data_payload FROM company_profiles_data WHERE company_id = ? LIMIT 1', [companyId]);
      if (rows && rows.length > 0) {
        return JSON.parse(rows[0].data_payload);
      }
      return null;
    }
  } catch (err: any) {
    handleDbError('getCompanyDataPayload', err);
    throw err;
  }

  assertNotProductionFallback('getCompanyDataPayload');
  return inMemoryCompanyData[companyId] || null;
}

export async function saveCompanyDataPayload(companyId: string, payload: any): Promise<boolean> {
  const jsonString = JSON.stringify(payload);
  try {
    const db = await getDbPool();
    if (db) {
      await db.query(
        `INSERT INTO company_profiles_data (company_id, data_payload)
         VALUES (?, ?)
         ON DUPLICATE KEY UPDATE data_payload = ?`,
        [companyId, jsonString, jsonString]
      );
      return true;
    }
  } catch (err: any) {
    handleDbError('saveCompanyDataPayload', err);
  }

  assertNotProductionFallback('saveCompanyDataPayload');
  inMemoryCompanyData[companyId] = payload;
  return true;
}

/**
 * Merge a synchronous mutation into the latest tenant payload under a row lock.
 * Null means the caller rejected the mutation; no data is committed.
 */
export async function mutateCompanyDataPayload(
  companyId: string,
  mutate: (current: DbCompanyData) => DbCompanyData | null,
  createIfMissing = true
): Promise<DbCompanyData | null> {
  const blank = (): DbCompanyData => ({
    company_id: companyId, growth_score: null, audit_items: [], reviews: [], keywords: [],
    competitors: [], posts: [], campaigns: [], autonomous_actions: [],
  });
  const db = await getDbPool();
  if (db) {
    const connection = await db.getConnection();
    try {
      await connection.beginTransaction();
      if (createIfMissing) {
        await connection.query(
          'INSERT INTO company_profiles_data (company_id, data_payload) VALUES (?, ?) ON DUPLICATE KEY UPDATE company_id = company_id',
          [companyId, JSON.stringify(blank())]);
      }
      const [rows]: any = await connection.query(
        'SELECT data_payload FROM company_profiles_data WHERE company_id = ? LIMIT 1 FOR UPDATE',
        [companyId]);
      const updated = rows.length ? mutate(JSON.parse(rows[0].data_payload)) : null;
      if (!updated) {
        await connection.rollback();
        return null;
      }
      await connection.query('UPDATE company_profiles_data SET data_payload = ? WHERE company_id = ?',
        [JSON.stringify(updated), companyId]);
      await connection.commit();
      return updated;
    } catch (err: any) {
      try { await connection.rollback(); } catch {}
      handleDbError('mutateCompanyDataPayload', err);
      throw err;
    } finally {
      connection.release();
    }
  }
  assertNotProductionFallback('mutateCompanyDataPayload');
  const current = inMemoryCompanyData[companyId];
  if (!current && !createIfMissing) return null;
  // Clone before invoking the callback so a rejected mutation cannot alter the stored object.
  const updated = mutate(current ? JSON.parse(JSON.stringify(current)) : blank());
  if (updated) inMemoryCompanyData[companyId] = updated;
  return updated;
}

/**
 * Update only a tracked competitor, without replacing a stale copy of the tenant payload.
 * The expected snapshot prevents a late worker from overwriting a newer edit or refresh.
 */
export async function updateTrackedCompetitorSnapshot(
  companyId: string,
  competitorId: string,
  expectedSnapshot: string,
  patch: Record<string, unknown>,
  observation?: DbCompetitorObservation,
  mode: 'refresh' | 'create' | 'edit' | 'delete' = 'refresh',
  lease?: ScanJobLease
): Promise<'UPDATED' | 'CHANGED' | 'CONFLICT'> {
  if (observation && (observation.company_id !== companyId || observation.competitor_id !== competitorId)) {
    throw new Error('COMPETITOR_OBSERVATION_SCOPE_MISMATCH');
  }
  if (lease && !observation) throw new Error('COMPETITOR_SCAN_OBSERVATION_REQUIRED');
  if (lease?.outcome?.succeeded && (!observation || !['LIVE', 'VERIFIED'].includes(observation.status))) {
    throw new Error('SCAN_JOB_SUCCESS_REQUIRES_VERIFIED_OBSERVATION');
  }
  if (lease && mode !== 'refresh') throw new Error('INVALID_COMPETITOR_SCAN_MODE');
  if (mode === 'delete' && observation) throw new Error('COMPETITOR_DELETE_WITH_OBSERVATION');
  const blankPayload = (): DbCompanyData => ({
    company_id: companyId, growth_score: null, audit_items: [], reviews: [], keywords: [],
    competitors: [], posts: [], campaigns: [], autonomous_actions: [],
  });
  const merge = (payload: DbCompanyData | null): DbCompanyData | null => {
    if (!payload && mode === 'create') payload = blankPayload();
    if (!payload) return null;
    const competitors = Array.isArray(payload.competitors) ? [...payload.competitors] : [];
    const index = competitors.findIndex((c) => c?.id === competitorId);
    if (mode === 'create') {
      if (index >= 0 || typeof patch.name !== 'string' || !patch.name.trim()) return null;
      competitors.push({ ...patch, id: competitorId, name: patch.name.trim(), isSelf: false });
    } else {
      if (index < 0 || competitors[index].isSelf ||
          JSON.stringify(competitors[index]) !== expectedSnapshot) return null;
      const current = competitors[index];
      if (mode === 'delete') competitors.splice(index, 1);
      else competitors[index] = {
        ...current, ...patch, id: current.id, isSelf: current.isSelf,
        name: mode === 'edit' && typeof patch.name === 'string' && patch.name.trim()
          ? patch.name.trim() : current.name,
      };
    }
    return { ...payload, competitors };
  };

  const db = await getDbPool();
  if (db) {
    const connection = await db.getConnection();
    try {
      await connection.beginTransaction();
      const finishedJob = await lockScanJobLease(connection, companyId, 'competitor_scan', lease);
      if (mode === 'create') {
        // Seed only missing payloads. Never replace a tenant's existing data.
        await connection.query(
          'INSERT INTO company_profiles_data (company_id, data_payload) VALUES (?, ?) ON DUPLICATE KEY UPDATE company_id = company_id',
          [companyId, JSON.stringify(blankPayload())]
        );
      }
      const [rows]: any = await connection.query(
        'SELECT data_payload FROM company_profiles_data WHERE company_id = ? LIMIT 1 FOR UPDATE',
        [companyId]
      );
      const updated = rows?.length ? merge(JSON.parse(rows[0].data_payload)) : null;
      if (!updated) {
        await connection.rollback();
        return 'CHANGED';
      }
      if (observation) {
        // Insert, not upsert: a duplicate observation ID must never overwrite another history row.
        await connection.query(COMPETITOR_OBSERVATION_INSERT_SQL, competitorObservationValues(observation));
      }
      await connection.query(
        'UPDATE company_profiles_data SET data_payload = ? WHERE company_id = ?',
        [JSON.stringify(updated), companyId]
      );
      if (finishedJob) await writeJobTransition(connection, finishedJob);
      await connection.commit();
      return 'UPDATED';
    } catch (err: any) {
      try { await connection.rollback(); } catch { /* Preserve the original error. */ }
      handleDbError('updateTrackedCompetitorSnapshot', err);
      throw err;
    } finally {
      connection.release();
    }
  }

  assertNotProductionFallback('updateTrackedCompetitorSnapshot');
  const finishedJob = assertMemoryScanLease(companyId, 'competitor_scan', lease);
  const updated = merge(inMemoryCompanyData[companyId] || null);
  if (!updated) return 'CHANGED';
  if (observation) {
    if (inMemoryCompetitorObservations.some((row) => row.id === observation.id)) {
      throw new Error('COMPETITOR_OBSERVATION_DUPLICATE_ID');
    }
    inMemoryCompetitorObservations.unshift({ ...observation });
  }
  inMemoryCompanyData[companyId] = updated;
  applyMemoryJobTransition(finishedJob);
  return 'UPDATED';
}

// ---------------- LEADS MANAGEMENT ---------------- //

export async function getAllLeads(companyId?: string): Promise<DbLead[]> {
  try {
    const db = await getDbPool();
    if (db) {
      if (companyId) {
        const [rows] = await db.query('SELECT * FROM leads WHERE company_id = ? ORDER BY created_at DESC', [companyId]);
        return rows as DbLead[];
      }
      const [rows] = await db.query('SELECT * FROM leads ORDER BY created_at DESC');
      return rows as DbLead[];
    }
  } catch (err: any) {
    handleDbError('getAllLeads', err);
    throw err;
  }

  assertNotProductionFallback('getAllLeads');
  if (companyId) {
    // Strict isolation: only return leads explicitly linked to this company
    return inMemoryLeads.filter((l) => l.company_id === companyId);
  }
  return inMemoryLeads;
}

export async function createLead(lead: Omit<DbLead, 'id'> & { id?: string }): Promise<DbLead> {
  const resolvedCompanyId = lead.company_id || undefined;

  let companyName = 'Our Team';
  if (resolvedCompanyId) {
    const comp = await getCompanyById(resolvedCompanyId);
    if (comp?.name) companyName = comp.name;
  }

  const newLead: DbLead = {
    id: lead.id || `lead_${crypto.randomUUID().replace(/-/g, '')}`,
    company_id: resolvedCompanyId,
    name: lead.name,
    company: lead.company || 'Direct Client',
    phone: lead.phone,
    email: lead.email || '',
    service: lead.service || 'General Inquiry',
    budget: lead.budget || 'Custom Quote',
    stage: lead.stage || 'new',
    intent_score: lead.intent_score !== undefined && lead.intent_score !== null ? lead.intent_score : null,
    source: lead.source || 'Website Lead Form',
    notes: lead.notes || '',
    ai_suggested_reply:
      lead.ai_suggested_reply ||
      `Hello ${lead.name}, thank you for contacting ${companyName}. We have received your inquiry regarding ${lead.service || 'our services'} and our team will get in touch with you shortly.`,
  };

  try {
    const db = await getDbPool();
    if (db) {
      await db.query(
        `INSERT INTO leads (id, company_id, name, company, phone, email, service, budget, stage, intent_score, source, notes, ai_suggested_reply)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          newLead.id,
          newLead.company_id || null,
          newLead.name,
          newLead.company,
          newLead.phone,
          newLead.email,
          newLead.service,
          newLead.budget,
          newLead.stage,
          newLead.intent_score,
          newLead.source,
          newLead.notes,
          newLead.ai_suggested_reply,
        ]
      );
      return newLead;
    }
  } catch (err: any) {
    handleDbError('createLead', err);
    throw err;
  }

  assertNotProductionFallback('createLead');
  if (inMemoryLeads.some(l => l.id === newLead.id)) throw new Error('LEAD_ID_CONFLICT');
  inMemoryLeads.unshift(newLead);
  return newLead;
}

export async function getLeadById(id: string): Promise<DbLead | null> {
  try {
    const db = await getDbPool();
    if (db) {
      const [rows]: any = await db.query('SELECT * FROM leads WHERE id = ? LIMIT 1', [id]);
      if (rows && rows.length > 0) return rows[0] as DbLead;
      return null;
    }
  } catch (err: any) {
    handleDbError('getLeadById', err);
    throw err;
  }

  assertNotProductionFallback('getLeadById');
  return inMemoryLeads.find((l) => l.id === id) || null;
}

export async function updateLeadStatus(id: string, stage: DbLead['stage'], companyId?: string | null): Promise<boolean> {
  if (!['new', 'contacted', 'qualified', 'opportunity', 'quotation', 'won', 'lost'].includes(stage)) {
    throw new Error('INVALID_LEAD_STAGE');
  }
  try {
    const db = await getDbPool();
    if (db) {
      const scope = companyId === undefined ? '' : companyId === null ? ' AND company_id IS NULL' : ' AND company_id = ?';
      const scopeParams = typeof companyId === 'string' ? [companyId] : [];
      const [write] = await db.query<mysql.ResultSetHeader>(
        `UPDATE leads SET stage = ? WHERE id = ?${scope}`, [stage, id, ...scopeParams]);
      if (write.affectedRows === 1) return true;
      // MySQL can report zero changed rows for an idempotent update.
      const [rows]: any = await db.query(
        `SELECT id FROM leads WHERE id = ?${scope} AND stage = ? LIMIT 1`, [id, ...scopeParams, stage]);
      return rows.length === 1;
    }
  } catch (err: any) {
    handleDbError('updateLeadStatus', err);
    throw err;
  }

  assertNotProductionFallback('updateLeadStatus');
  const existing = inMemoryLeads.find(l => l.id === id &&
    (companyId === undefined || (l.company_id ?? null) === companyId));
  if (!existing) return false;
  existing.stage = stage;
  return true;
}

// ---------------- TELEGRAM DISPATCH ---------------- //

export async function sendTelegramPushAlert(message: string): Promise<boolean> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;

  if (!token || !chatId) {
    return false;
  }

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: message,
        parse_mode: 'Markdown',
      }),
      signal: AbortSignal.timeout(5000),
    });
    return res.ok;
  } catch (err: any) {
    console.warn('[sendTelegramPushAlert] Failed to send Telegram alert:', err?.message);
    return false;
  }
}

// ---------------- INTEGRATIONS MANAGEMENT ---------------- //

const inMemoryIntegrations: DbIntegration[] = [];

export async function getCompanyIntegrations(companyId: string): Promise<DbIntegration[]> {
  try {
    const db = await getDbPool();
    if (db) {
      const [rows]: any = await db.query(
        'SELECT id, company_id, provider, status, credentials, config, last_tested_at, last_error, created_at, updated_at FROM company_integrations WHERE company_id = ?',
        [companyId]
      );
      return rows.map((r: any) => {
        const parsedCreds = r.credentials ? (typeof r.credentials === 'string' ? JSON.parse(r.credentials) : r.credentials) : {};
        return {
          ...r,
          credentials: decryptCredentialsObject(parsedCreds),
          config: r.config ? (typeof r.config === 'string' ? JSON.parse(r.config) : r.config) : {},
        };
      });
    }
  } catch (err: any) {
    handleDbError('getCompanyIntegrations', err);
  }

  assertNotProductionFallback('getCompanyIntegrations');
  return inMemoryIntegrations.filter((i) => i.company_id === companyId).map((i) => ({
    ...i,
    credentials: decryptCredentialsObject(i.credentials || {}),
  }));
}

export async function getCompanyIntegration(companyId: string, provider: string): Promise<DbIntegration | null> {
  try {
    const db = await getDbPool();
    if (db) {
      const [rows]: any = await db.query(
        'SELECT id, company_id, provider, status, credentials, config, last_tested_at, last_error, created_at, updated_at FROM company_integrations WHERE company_id = ? AND provider = ? LIMIT 1',
        [companyId, provider]
      );
      if (rows && rows.length > 0) {
        const r = rows[0];
        const parsedCreds = r.credentials ? (typeof r.credentials === 'string' ? JSON.parse(r.credentials) : r.credentials) : {};
        return {
          ...r,
          credentials: decryptCredentialsObject(parsedCreds),
          config: r.config ? (typeof r.config === 'string' ? JSON.parse(r.config) : r.config) : {},
        };
      }
      return null;
    }
  } catch (err: any) {
    handleDbError('getCompanyIntegration', err);
  }

  assertNotProductionFallback('getCompanyIntegration');
  const mem = inMemoryIntegrations.find((i) => i.company_id === companyId && i.provider === provider);
  return mem ? { ...mem, credentials: decryptCredentialsObject(mem.credentials || {}) } : null;
}

export async function getCompanyIntegrationsByProvider(provider: string): Promise<DbIntegration[]> {
  try {
    const db = await getDbPool();
    if (db) {
      const [rows]: any = await db.query(
        'SELECT id, company_id, provider, status, credentials, config, last_tested_at, last_error, created_at, updated_at FROM company_integrations WHERE provider = ?',
        [provider]
      );
      if (rows && Array.isArray(rows)) {
        return rows.map((r: any) => {
          const parsedCreds = r.credentials ? (typeof r.credentials === 'string' ? JSON.parse(r.credentials) : r.credentials) : {};
          return {
            ...r,
            credentials: decryptCredentialsObject(parsedCreds),
            config: r.config ? (typeof r.config === 'string' ? JSON.parse(r.config) : r.config) : {},
          };
        });
      }
      return [];
    }
  } catch (err: any) {
    handleDbError('getCompanyIntegrationsByProvider', err);
    throw err;
  }

  assertNotProductionFallback('getCompanyIntegrationsByProvider');
  return inMemoryIntegrations.filter((i) => i.provider === provider).map((i) => ({
    ...i,
    credentials: decryptCredentialsObject(i.credentials || {}),
  }));
}

export async function saveCompanyIntegration(
  companyId: string,
  provider: string,
  data: {
    status: IntegrationStatus;
    credentials?: Record<string, any>;
    config?: Record<string, any>;
    last_tested_at?: string;
    last_error?: string | null;
  }
): Promise<DbIntegration> {
  const id = `int_${crypto.randomUUID().replace(/-/g, '')}`;
  const encryptedCreds = encryptCredentialsObject(data.credentials || {});
  const credsJson = JSON.stringify(encryptedCreds);
  const configJson = JSON.stringify(data.config || {});
  const now = new Date().toISOString();

  try {
    const db = await getDbPool();
    if (db) {
      await db.query(
        `INSERT INTO company_integrations (id, company_id, provider, status, credentials, config, last_tested_at, last_error)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           status = VALUES(status),
           credentials = VALUES(credentials),
           config = VALUES(config),
           last_tested_at = VALUES(last_tested_at),
           last_error = VALUES(last_error)`,
        [id, companyId, provider, data.status, credsJson, configJson, data.last_tested_at || now, data.last_error || null]
      );
      const [idRows]: any = await db.query(
        'SELECT id, created_at, updated_at FROM company_integrations WHERE company_id = ? AND provider = ? LIMIT 1',
        [companyId, provider]
      );
      const savedRow = Array.isArray(idRows) && idRows.length > 0 ? idRows[0] : null;
      return {
        id: savedRow?.id || id,
        company_id: companyId,
        provider,
        status: data.status,
        credentials: decryptCredentialsObject(encryptedCreds),
        config: data.config || {},
        last_tested_at: data.last_tested_at || now,
        last_error: data.last_error || null,
        created_at: savedRow?.created_at instanceof Date ? savedRow.created_at.toISOString() : savedRow?.created_at,
        updated_at: savedRow?.updated_at instanceof Date ? savedRow.updated_at.toISOString() : now,
      };
    }
  } catch (err: any) {
    handleDbError('saveCompanyIntegration', err);
  }

  assertNotProductionFallback('saveCompanyIntegration');
  const existingIdx = inMemoryIntegrations.findIndex((i) => i.company_id === companyId && i.provider === provider);
  const record: DbIntegration = {
    id: existingIdx >= 0 ? inMemoryIntegrations[existingIdx].id : id,
    company_id: companyId,
    provider,
    status: data.status,
    credentials: encryptedCreds,
    config: data.config || {},
    last_tested_at: data.last_tested_at || now,
    last_error: data.last_error || null,
    updated_at: now,
  };

  if (existingIdx >= 0) {
    inMemoryIntegrations[existingIdx] = record;
  } else {
    inMemoryIntegrations.push(record);
  }

  return {
    ...record,
    credentials: decryptCredentialsObject(record.credentials || {}),
  };
}

export async function deleteCompanyIntegration(companyId: string, provider: string): Promise<boolean> {
  try {
    const db = await getDbPool();
    if (db) {
      await db.query('DELETE FROM company_integrations WHERE company_id = ? AND provider = ?', [companyId, provider]);
      return true;
    }
  } catch (err: any) {
    handleDbError('deleteCompanyIntegration', err);
  }

  assertNotProductionFallback('deleteCompanyIntegration');
  const idx = inMemoryIntegrations.findIndex((i) => i.company_id === companyId && i.provider === provider);
  if (idx >= 0) {
    inMemoryIntegrations.splice(idx, 1);
    return true;
  }
  return false;
}

// ---------------- GOOGLE PROFILE & PLACES DATA CACHE ---------------- //

const inMemoryGoogleProfileCache = new Map<
  string,
  { company_id: string; place_id: string; data: any; cached_at: string }
>();

export async function getGoogleProfileCache(companyId: string): Promise<DbGoogleProfileCache | null> {
  try {
    const db = await getDbPool();
    if (db) {
      const [rows]: any = await db.query(
        'SELECT company_id, place_id, data_payload, cached_at FROM google_profile_cache WHERE company_id = ? LIMIT 1',
        [companyId]
      );
      if (rows && rows.length > 0) {
        const r = rows[0];
        return {
          company_id: r.company_id,
          place_id: r.place_id,
          data: typeof r.data_payload === 'string' ? JSON.parse(r.data_payload) : r.data_payload,
          cached_at: r.cached_at instanceof Date ? r.cached_at.toISOString() : String(r.cached_at),
        };
      }
      return null;
    }
  } catch (err: any) {
    handleDbError('getGoogleProfileCache', err);
  }
  assertNotProductionFallback('getGoogleProfileCache');
  return inMemoryGoogleProfileCache.get(companyId) || null;
}

export async function saveGoogleProfileCache(
  companyId: string,
  placeId: string,
  data: any
): Promise<boolean> {
  const jsonPayload = JSON.stringify(data);
  const now = new Date().toISOString();
  try {
    const db = await getDbPool();
    if (db) {
      await db.query(
        `INSERT INTO google_profile_cache (company_id, place_id, data_payload, cached_at)
         VALUES (?, ?, ?, NOW())
         ON DUPLICATE KEY UPDATE
           place_id = VALUES(place_id),
           data_payload = VALUES(data_payload),
           cached_at = NOW()`,
        [companyId, placeId, jsonPayload]
      );
      return true;
    }
  } catch (err: any) {
    handleDbError('saveGoogleProfileCache', err);
  }
  assertNotProductionFallback('saveGoogleProfileCache');
  inMemoryGoogleProfileCache.set(companyId, {
    company_id: companyId,
    place_id: placeId,
    data,
    cached_at: now,
  });
  return true;
}

// ---------------- REVIEWS MANAGEMENT (PER-TENANT MYSQL PERSISTENCE) ---------------- //

export async function getCompanyReviews(companyId?: string): Promise<DbReview[]> {
  if (!companyId) return [];
  try {
    const db = await getDbPool();
    if (db) {
      const [rows]: any = await db.query('SELECT * FROM reviews WHERE company_id = ? ORDER BY date DESC, created_at DESC', [companyId]);
      return rows.map((r: any) => ({
        ...r,
        rating: r.rating !== null && r.rating !== undefined ? Number(r.rating) : null,
        is_operational_issue: Boolean(r.is_operational_issue),
        replied: Boolean(r.replied),
      }));
    }
  } catch (err: any) {
    handleDbError('getCompanyReviews', err);
    throw err;
  }

  assertNotProductionFallback('getCompanyReviews');
  return inMemoryReviews.filter((r) => r.company_id === companyId);
}

export async function getReviewById(id: string): Promise<DbReview | null> {
  try {
    const db = await getDbPool();
    if (db) {
      const [rows]: any = await db.query('SELECT * FROM reviews WHERE id = ? LIMIT 1', [id]);
      if (rows && rows.length > 0) {
        const r = rows[0];
        return {
          ...r,
          rating: r.rating !== null && r.rating !== undefined ? Number(r.rating) : null,
          is_operational_issue: Boolean(r.is_operational_issue),
          replied: Boolean(r.replied),
        };
      }
      return null;
    }
  } catch (err: any) {
    handleDbError('getReviewById', err);
  }

  assertNotProductionFallback('getReviewById');
  return inMemoryReviews.find((r) => r.id === id) || null;
}

export async function getReviewCompanyId(reviewId: string): Promise<string | null> {
  try {
    const db = await getDbPool();
    if (db) {
      const [rows]: any = await db.query('SELECT company_id FROM reviews WHERE id = ? LIMIT 1', [reviewId]);
      if (rows && rows.length > 0 && rows[0].company_id) {
        return rows[0].company_id;
      }
      return null;
    }
  } catch (err: any) {
    handleDbError('getReviewCompanyId', err);
  }

  assertNotProductionFallback('getReviewCompanyId');
  const inMem = inMemoryReviews.find((r) => r.id === reviewId);
  return inMem ? inMem.company_id : null;
}

export async function createReview(review: Omit<DbReview, 'id'> & { id?: string }): Promise<DbReview> {
  const ratingNum = review.rating !== undefined && review.rating !== null ? Number(review.rating) : null;
  const newReview: DbReview = {
    id: review.id || `rev_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
    company_id: review.company_id,
    author: review.author,
    rating: ratingNum !== null && !isNaN(ratingNum) ? ratingNum : null,
    date: review.date !== undefined && review.date !== null ? review.date : null,
    relative_time: review.relative_time || null,
    content: review.content,
    sentiment: review.sentiment || (ratingNum !== null ? (ratingNum >= 4 ? 'positive' : ratingNum === 3 ? 'neutral' : 'negative') : null),
    topic: review.topic || 'General Feedback',
    is_operational_issue: Boolean(review.is_operational_issue),
    replied: Boolean(review.replied),
    reply_text: review.reply_text || undefined,
    reply_date: review.reply_date || undefined,
    source: review.source || 'manual',
    provenance_status: review.provenance_status || 'USER_ENTERED',
    created_at: new Date().toISOString(),
  };

  try {
    const db = await getDbPool();
    if (db) {
      await db.query(
        `INSERT INTO reviews (id, company_id, author, rating, date, relative_time, content, sentiment, topic, is_operational_issue, replied, reply_text, reply_date, source, provenance_status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          newReview.id,
          newReview.company_id || null,
          newReview.author,
          newReview.rating,
          newReview.date,
          newReview.relative_time || null,
          newReview.content,
          newReview.sentiment || null,
          newReview.topic || null,
          newReview.is_operational_issue ? 1 : 0,
          newReview.replied ? 1 : 0,
          newReview.reply_text || null,
          newReview.reply_date || null,
          newReview.source,
          newReview.provenance_status,
        ]
      );
      return newReview;
    }
  } catch (err: any) {
    handleDbError('createReview', err);
  }

  assertNotProductionFallback('createReview');
  inMemoryReviews.unshift(newReview);
  return newReview;
}

// Only a successful conditional claim may authorize the following external request.
export async function reserveGoogleReviewDispatch(companyId: string, reviewId: string, externalId: string, text: string): Promise<boolean> {
  if (!validReviewDispatch(companyId, reviewId, externalId, text)) return false;
  const db = await getDbPool();
  if (db) return writeReviewDispatchReservation((sql, params) => db.query(sql, params), companyId, reviewId, externalId, text);
  assertNotProductionFallback('reserveGoogleReviewDispatch');
  const row = inMemoryReviews.find(r => r.id === reviewId && r.company_id === companyId);
  if (!row || !canReserveReviewDispatch(row, companyId, reviewId, externalId)) return false;
  row.reply_status = REVIEW_DISPATCH_RESERVED;
  row.reply_text = text;
  return true;
}

// Caller must hold the successful claim and have a matching provider receipt.
// No release or retry on ambiguous outcomes: preserve evidence for reconciliation.
export async function completeGoogleReviewDispatch(companyId: string, reviewId: string, externalId: string, text: string): Promise<boolean> {
  if (!validReviewDispatch(companyId, reviewId, externalId, text)) return false;
  const date = new Date().toISOString().split('T')[0];
  const db = await getDbPool();
  if (db) return finishReviewDispatchReservation((sql, params) => db.query(sql, params), companyId, reviewId, externalId, text, date);
  assertNotProductionFallback('completeGoogleReviewDispatch');
  const row = inMemoryReviews.find(r => r.id === reviewId && r.company_id === companyId);
  if (!row || !matchesReviewDispatchReservation(row, companyId, reviewId, externalId, text)) return false;
  row.replied = true; row.reply_date = date; row.reply_status = 'GOOGLE_PUBLISHED';
  return true;
}

export async function updateReviewReply(
  reviewId: string,
  replyText: string,
  companyId?: string,
  replyStatus: 'LOCAL_ONLY' | 'GOOGLE_PUBLISHED' | 'GOOGLE_VERIFIED' | 'FAILED' = 'LOCAL_ONLY',
  onlyIfUnrecorded = false
): Promise<boolean> {
  const replyDate = new Date().toISOString().split('T')[0];
  try {
    const db = await getDbPool();
    if (db) {
      const scope = companyId ? ' AND company_id = ?' : '';
      const scopeParams = companyId ? [companyId] : [];
      const [write] = await db.query<mysql.ResultSetHeader>(
        'UPDATE reviews SET replied = 1, reply_text = ?, reply_date = ?, reply_status = ? WHERE id = ?' + scope +
        " AND COALESCE(reply_status, '') <> 'DISPATCH_RESERVED'" +
        (onlyIfUnrecorded ? " AND COALESCE(replied, 0) = 0 AND COALESCE(TRIM(reply_text), '') = '' AND COALESCE(reply_status, '') = ''" : ''),
        [replyText, replyDate, replyStatus, reviewId, ...scopeParams]);
      if (write.affectedRows === 1) return true;
      const [rows]: any = await db.query(
        'SELECT id FROM reviews WHERE id = ?' + scope + ' AND replied = 1 AND reply_text = ? AND reply_status = ? LIMIT 1',
        [reviewId, ...scopeParams, replyText, replyStatus]);
      return rows.length === 1;
    }
  } catch (err: any) {
    handleDbError('updateReviewReply', err);
    throw err;
  }

  assertNotProductionFallback('updateReviewReply');
  const existing = inMemoryReviews.find((r) => r.id === reviewId && (!companyId || r.company_id === companyId));
  if (existing) {
    if (existing.reply_status === REVIEW_DISPATCH_RESERVED) return false;
    if (onlyIfUnrecorded && (existing.replied || existing.reply_text?.trim() || existing.reply_status)) {
      return existing.replied === true && existing.reply_text === replyText && existing.reply_status === replyStatus;
    }
    existing.replied = true;
    existing.reply_text = replyText;
    existing.reply_date = replyDate;
    existing.reply_status = replyStatus;
    return true;
  }
  return false;
}

export async function deleteReview(reviewId: string, companyId?: string): Promise<boolean> {
  try {
    const db = await getDbPool();
    if (db) {
      const [write] = companyId
        ? await db.query<mysql.ResultSetHeader>("DELETE FROM reviews WHERE id = ? AND company_id = ? AND COALESCE(reply_status, '') <> 'DISPATCH_RESERVED'", [reviewId, companyId])
        : await db.query<mysql.ResultSetHeader>("DELETE FROM reviews WHERE id = ? AND COALESCE(reply_status, '') <> 'DISPATCH_RESERVED'", [reviewId]);
      return write.affectedRows === 1;
    }
  } catch (err: any) {
    handleDbError('deleteReview', err);
    throw err;
  }

  assertNotProductionFallback('deleteReview');
  const idx = inMemoryReviews.findIndex((r) => r.id === reviewId && (!companyId || r.company_id === companyId));
  if (idx >= 0 && inMemoryReviews[idx].reply_status !== REVIEW_DISPATCH_RESERVED) {
    inMemoryReviews.splice(idx, 1);
    return true;
  }
  return false;
}

export async function persistGoogleReviewBatch(connection: mysql.PoolConnection, companyId: string, reviews: DbReview[]): Promise<number> {
  let insertedCount = 0;
  try {
    await connection.beginTransaction();
    // All Google ingestion entry points share a tenant lock, including GET cache refresh.
    const [companies] = await connection.query('SELECT id FROM companies WHERE id = ? FOR UPDATE', [companyId]);
    if (!Array.isArray(companies) || companies.length !== 1 || (companies[0] as { id: string }).id !== companyId) {
      throw new Error('GOOGLE_REVIEW_WORKSPACE_NOT_CONFIRMED');
    }
    for (const review of reviews) {
      if (review.company_id !== companyId || review.source !== 'google') throw new Error('GOOGLE_REVIEW_TENANT_MISMATCH');
      const [existing] = review.external_review_id
        ? await connection.query(
          'SELECT id FROM reviews WHERE company_id = ? AND source = ? AND BINARY external_review_id = BINARY ? LIMIT 1 FOR UPDATE',
          [companyId, 'google', review.external_review_id])
        : await connection.query(
          'SELECT id FROM reviews WHERE company_id = ? AND source = ? AND external_review_id IS NULL AND author = ? AND content = ? AND date <=> ? AND rating <=> ? LIMIT 1 FOR UPDATE',
          [companyId, 'google', review.author, review.content, review.date, review.rating]);
      if (!Array.isArray(existing)) throw new Error('GOOGLE_REVIEW_LOOKUP_NOT_CONFIRMED');
      if (existing.length > 0) continue;
      const [write] = await connection.query<mysql.ResultSetHeader>(
        `INSERT INTO reviews (id, company_id, author, rating, date, relative_time, content, sentiment, topic, is_operational_issue, replied, source, external_review_id, retrieved_at, provenance_status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [review.id, companyId, review.author, review.rating, review.date, review.relative_time,
          review.content, review.sentiment, review.topic, review.is_operational_issue ? 1 : 0, 0, 'google',
          review.external_review_id || null, review.retrieved_at || null, 'GOOGLE_VERIFIED']
      );
      if (write.affectedRows !== 1) throw new Error('GOOGLE_REVIEW_WRITE_NOT_CONFIRMED');
      insertedCount++;
    }
    await connection.commit();
    return insertedCount;
  } catch (err) {
    try { await connection.rollback(); } catch { /* Preserve the original failure; never report a count. */ }
    throw err;
  } finally {
    connection.release();
  }
}

export async function syncGoogleReviewsToDatabase(companyId: string, googleReviews: any[]): Promise<number> {
  if (!companyId) throw new Error('Company ID required for Google review ingestion');
  if (!Array.isArray(googleReviews) || googleReviews.length === 0) return 0;
  const retrievedAt = new Date().toISOString();
  const candidates: DbReview[] = [];
  // Normalize the complete batch before any writes, including development memory writes.
  for (const gr of googleReviews) {
    if (!gr || typeof gr !== 'object') throw new Error('INVALID_GOOGLE_REVIEW');
    const author = gr.author_name || gr.author || 'Google User';
    const content = (gr.text || gr.content || '').trim();
    const rating = typeof gr.rating === 'number' && Number.isInteger(gr.rating) && gr.rating >= 1 && gr.rating <= 5 ? gr.rating : null;
    if (!content && rating === null) continue;
    const sentiment = rating === null ? null : rating >= 4 ? 'positive' : rating === 3 ? 'neutral' : 'negative';
    const date = gr.time ? new Date(gr.time * 1000).toISOString().split('T')[0] : null;
    const suppliedId = gr.review_id || gr.name;
    const externalReviewId = typeof suppliedId === 'string' && suppliedId.trim() && suppliedId.length <= 128 ? suppliedId : null;
    candidates.push({
      id: `rev_gmb_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
      company_id: companyId, author, rating, date, relative_time: gr.relative_time_description || null,
      content, sentiment, topic: 'Google Review', is_operational_issue: rating !== null && rating <= 2, replied: false,
      source: 'google', provenance_status: 'GOOGLE_VERIFIED', external_review_id: externalReviewId,
      retrieved_at: retrievedAt, reply_status: null,
    });
  }
  if (!candidates.length) return 0;
  const db = await getDbPool();
  if (db) {
    try {
      return await persistGoogleReviewBatch(await db.getConnection(), companyId, candidates);
    } catch (err) {
      handleDbError('syncGoogleReviewsToDatabase', err);
      throw err;
    }
  }
  assertNotProductionFallback('syncGoogleReviewsToDatabase');
  let insertedCount = 0;
  // No await inside this memory check/write loop.
  for (const review of candidates) {
    if (inMemoryReviews.some(r => r.company_id === companyId && r.source === 'google' &&
      (review.external_review_id ? r.external_review_id === review.external_review_id : !r.external_review_id &&
        r.author === review.author && r.content === review.content && r.date === review.date && r.rating === review.rating))) continue;
    inMemoryReviews.unshift(review);
    insertedCount++;
  }
  return insertedCount;
}

// ---------------- CONTENT POSTS MANAGEMENT (PER-TENANT MYSQL PERSISTENCE) ---------------- //

export async function getCompanyPosts(companyId?: string): Promise<DbContentPost[]> {
  if (!companyId) return [];
  try {
    const db = await getDbPool();
    if (db) {
      // Query content posts from database
      const [rows]: any = await db.query('SELECT * FROM content_posts WHERE company_id = ? ORDER BY created_at DESC', [companyId]);
      return rows.map((r: any) => {
        let platforms: string[] = ['google'];
        if (r.platforms) {
          try {
            platforms = typeof r.platforms === 'string' ? JSON.parse(r.platforms) : r.platforms;
          } catch {
            platforms = String(r.platforms).split(',').map((s: string) => s.trim());
          }
        }

        let hashtags: string[] = [];
        if (r.hashtags) {
          try {
            hashtags = typeof r.hashtags === 'string' ? JSON.parse(r.hashtags) : r.hashtags;
          } catch {
            hashtags = String(r.hashtags).split(',').map((s: string) => s.trim());
          }
        }

        let reel_script = undefined;
        if (r.reel_script) {
          try {
            reel_script = typeof r.reel_script === 'string' ? JSON.parse(r.reel_script) : r.reel_script;
          } catch {
            reel_script = undefined;
          }
        }

        return {
          ...r,
          platforms,
          hashtags,
          reel_script,
        };
      });
    }
  } catch (err: any) {
    handleDbError('getCompanyPosts', err);
    throw err;
  }

  assertNotProductionFallback('getCompanyPosts');
  return inMemoryContentPosts.filter((p) => p.company_id === companyId);
}

export const getContentPosts = getCompanyPosts;

export async function getPostById(id: string): Promise<DbContentPost | null> {
  try {
    const db = await getDbPool();
    if (db) {
      const [rows]: any = await db.query('SELECT * FROM content_posts WHERE id = ? LIMIT 1', [id]);
      if (rows && rows.length > 0) {
        const r = rows[0];
        let platforms = ['google'];
        if (r.platforms) {
          try {
            platforms = typeof r.platforms === 'string' ? JSON.parse(r.platforms) : r.platforms;
          } catch {
            platforms = String(r.platforms).split(',').map((s: string) => s.trim());
          }
        }
        let hashtags: string[] = [];
        if (r.hashtags) {
          try {
            hashtags = typeof r.hashtags === 'string' ? JSON.parse(r.hashtags) : r.hashtags;
          } catch {
            hashtags = String(r.hashtags).split(',').map((s: string) => s.trim());
          }
        }
        return { ...r, platforms, hashtags };
      }
      return null;
    }
  } catch (err: any) {
    handleDbError('getPostById', err);
  }

  assertNotProductionFallback('getPostById');
  return inMemoryContentPosts.find((p) => p.id === id) || null;
}

export async function getContentPostCompanyId(postId: string): Promise<string | null> {
  try {
    const db = await getDbPool();
    if (db) {
      const [rows]: any = await db.query('SELECT company_id FROM content_posts WHERE id = ? LIMIT 1', [postId]);
      if (rows && rows.length > 0 && rows[0].company_id) {
        return rows[0].company_id;
      }
      return null;
    }
  } catch (err: any) {
    handleDbError('getContentPostCompanyId', err);
  }

  assertNotProductionFallback('getContentPostCompanyId');
  const inMem = inMemoryContentPosts.find((p) => p.id === postId);
  return inMem ? inMem.company_id : null;
}

export async function createContentPost(post: Omit<DbContentPost, 'id'> & { id?: string }, requestKey?: string): Promise<DbContentPost> {
  if (requestKey !== undefined && (!post.company_id || !/^[a-zA-Z0-9_-]{16,80}$/.test(requestKey))) throw new Error('CONTENT_REQUEST_KEY_INVALID');
  const newPost: DbContentPost = {
    id: requestKey
      ? 'post_req_' + crypto.createHash('sha256').update(JSON.stringify([post.company_id, requestKey])).digest('hex').slice(0, 48)
      : post.id || `post_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
    company_id: post.company_id,
    campaign_id: post.campaign_id || null,
    title: post.title || 'Untitled Post',
    type: post.type || 'offer',
    platforms: post.platforms && post.platforms.length > 0 ? post.platforms : ['google'],
    channel: post.channel || post.platforms?.[0] || 'google',
    headline: post.headline || '',
    caption: post.caption,
    cta: post.cta || '',
    image_url: post.image_url || undefined,
    video_url: post.video_url || undefined,
    status: post.status || 'scheduled',
    scheduled_date: post.scheduled_date || new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10),
    scheduled_time: post.scheduled_time || post.time_slot || '10:00 AM',
    time_slot: post.time_slot || '10:00 AM',
    hashtags: post.hashtags || [],
    reel_script: post.reel_script || undefined,
    created_at: new Date().toISOString(),
  };

  // An exact retry may return a previously committed record, never rewrite it.
  const comparable = (p: DbContentPost) => JSON.stringify([
    p.company_id, p.campaign_id || null, p.title || '', p.type || '', p.platforms || [], p.channel || '',
    p.headline || '', p.caption, p.cta || '', p.image_url || '', p.video_url || '',
    p.scheduled_date || '', p.scheduled_time || '', p.time_slot || '', p.hashtags || [],
    typeof p.reel_script === 'string' ? JSON.parse(p.reel_script) : p.reel_script || [],
  ]);
  const confirmedReplay = (existing: DbContentPost | null) => {
    if (!existing || existing.id !== newPost.id || comparable(existing) !== comparable(newPost)) {
      throw new Error('CONTENT_REQUEST_CONFLICT');
    }
    return existing;
  };
  try {
    const db = await getDbPool();
    if (db) {
      const connection = await db.getConnection();
      try {
        await connection.beginTransaction();
        if (newPost.campaign_id) {
          const [campaigns]: any = await connection.query(
            'SELECT id FROM internal_campaigns WHERE id = ? AND company_id = ? FOR UPDATE',
            [newPost.campaign_id, newPost.company_id]
          );
          if (!Array.isArray(campaigns) || campaigns.length !== 1) throw new Error('CAMPAIGN_BINDING_INVALID');
        }
        const [result]: any = await connection.query(
        `INSERT INTO content_posts (id, company_id, campaign_id, title, type, platforms, channel, headline, caption, cta, image_url, video_url, status, scheduled_date, scheduled_time, time_slot, hashtags, reel_script)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          newPost.id,
          newPost.company_id || null,
          newPost.campaign_id || null,
          newPost.title || null,
          newPost.type || 'offer',
          JSON.stringify(newPost.platforms || []),
          newPost.channel,
          newPost.headline || null,
          newPost.caption,
          newPost.cta || null,
          newPost.image_url || null,
          newPost.video_url || null,
          newPost.status,
          newPost.scheduled_date || null,
          newPost.scheduled_time || null,
          newPost.time_slot || null,
          JSON.stringify(newPost.hashtags || []),
          newPost.reel_script ? JSON.stringify(newPost.reel_script) : null,
        ]
        );
        if (result.affectedRows !== 1) throw new Error('CONTENT_INSERT_NOT_CONFIRMED');
        await connection.commit();
        return newPost;
      } catch (err) {
        try { await connection.rollback(); } catch {}
        if (requestKey && (err as { code?: string })?.code === 'ER_DUP_ENTRY') {
          // Read from the same connection after rollback; do not use an in-memory fallback.
          const [rows]: any = await connection.query('SELECT * FROM content_posts WHERE id = ? AND company_id = ? LIMIT 1', [newPost.id, newPost.company_id]);
          const row = Array.isArray(rows) && rows.length === 1 ? rows[0] : null;
          if (!row) throw new Error('CONTENT_REQUEST_CONFLICT');
          const decode = (value: any) => typeof value === 'string' ? JSON.parse(value) : value;
          return confirmedReplay({ ...row, platforms: decode(row.platforms), hashtags: decode(row.hashtags), reel_script: decode(row.reel_script) });
        }
        throw err;
      } finally {
        connection.release();
      }
    }
  } catch (err: any) {
    if (["CAMPAIGN_BINDING_INVALID","CONTENT_REQUEST_CONFLICT","CONTENT_REQUEST_KEY_INVALID"].includes(err?.message)) throw err;
    handleDbError('createContentPost', err);
    throw err;
  }

  assertNotProductionFallback('createContentPost');
  if (requestKey) {
    const existing = inMemoryContentPosts.find(p => p.id === newPost.id);
    if (existing) return confirmedReplay(existing);
  }
  if (newPost.campaign_id && !inMemoryInternalCampaigns.some(c => c.id === newPost.campaign_id && c.company_id === newPost.company_id)) {
    throw new Error('CAMPAIGN_BINDING_INVALID');
  }
  inMemoryContentPosts.unshift(newPost);
  return newPost;
}

export async function getCompanyPostsByCampaignId(companyId: string, campaignId: string): Promise<DbContentPost[]> {
  if (!companyId || !campaignId) return [];
  try {
    const db = await getDbPool();
    if (db) {
      const [rows]: any = await db.query(
        'SELECT * FROM content_posts WHERE company_id = ? AND campaign_id = ? ORDER BY created_at DESC',
        [companyId, campaignId]
      );
      if (rows && Array.isArray(rows)) {
        return rows.map((r: any) => {
          let platforms: string[] = ['google'];
          if (r.platforms) {
            try {
              platforms = typeof r.platforms === 'string' ? JSON.parse(r.platforms) : r.platforms;
            } catch {
              platforms = String(r.platforms).split(',').map((s: string) => s.trim());
            }
          }
          let hashtags: string[] = [];
          if (r.hashtags) {
            try {
              hashtags = typeof r.hashtags === 'string' ? JSON.parse(r.hashtags) : r.hashtags;
            } catch {
              hashtags = String(r.hashtags).split(',').map((s: string) => s.trim());
            }
          }
          return { ...r, platforms, hashtags };
        });
      }
      return [];
    }
  } catch (err: any) {
    handleDbError('getCompanyPostsByCampaignId', err);
  }

  assertNotProductionFallback('getCompanyPostsByCampaignId');
  return inMemoryContentPosts.filter((p) => p.company_id === companyId && p.campaign_id === campaignId);
}

export async function getAllScheduledPosts(): Promise<DbContentPost[]> {
  try {
    const db = await getDbPool();
    if (db) {
      const [rows]: any = await db.query("SELECT * FROM content_posts WHERE status = 'scheduled' ORDER BY created_at ASC");
      if (rows && Array.isArray(rows)) {
        return rows.map((r: any) => {
          let platforms: string[] = ['google'];
          if (r.platforms) {
            try {
              platforms = typeof r.platforms === 'string' ? JSON.parse(r.platforms) : r.platforms;
            } catch {
              platforms = String(r.platforms).split(',').map((s: string) => s.trim());
            }
          }
          let hashtags: string[] = [];
          if (r.hashtags) {
            try {
              hashtags = typeof r.hashtags === 'string' ? JSON.parse(r.hashtags) : r.hashtags;
            } catch {
              hashtags = String(r.hashtags).split(',').map((s: string) => s.trim());
            }
          }
          return {
            id: r.id,
            company_id: r.company_id,
            title: r.title,
            type: r.type,
            platforms,
            channel: r.channel,
            headline: r.headline,
            caption: r.caption,
            cta: r.cta,
            image_url: r.image_url,
            video_url: r.video_url || undefined,
            status: r.status,
            scheduled_date: r.scheduled_date,
            scheduled_time: r.scheduled_time,
            time_slot: r.time_slot,
            hashtags,
            reel_script: r.reel_script ? (typeof r.reel_script === 'string' ? JSON.parse(r.reel_script) : r.reel_script) : undefined,
            created_at: r.created_at,
          };
        });
      }
      return [];
    }
  } catch (err: any) {
    handleDbError('getAllScheduledPosts', err);
  }

  assertNotProductionFallback('getAllScheduledPosts');
  return inMemoryContentPosts.filter((p) => p.status === 'scheduled');
}

export async function updateContentPostStatus(
  postId: string,
  status: DbContentPost['status'],
  companyId?: string,
  expectedStatus?: DbContentPost['status']
): Promise<boolean> {
  if (expectedStatus !== undefined && !companyId) return false;
  try {
    const db = await getDbPool();
    if (db) {
      let where = 'id = ?';
      const params: any[] = [status, postId];
      if (companyId) {
        where += ' AND company_id = ?';
        params.push(companyId);
      }
      if (expectedStatus !== undefined) {
        where += ' AND status = ?';
        params.push(expectedStatus);
      }
      const [result]: any = await db.query(
        'UPDATE content_posts SET status = ? WHERE ' + where, params
      );
      return result.affectedRows > 0;
    }
  } catch (err: any) {
    handleDbError('updateContentPostStatus', err);
    if (expectedStatus !== undefined) throw err;
  }

  assertNotProductionFallback('updateContentPostStatus');
  const existing = inMemoryContentPosts.find((p) => p.id === postId && (!companyId || p.company_id === companyId));
  if (!existing || (expectedStatus !== undefined && existing.status !== expectedStatus)) return false;
  existing.status = status;
  return true;
}

/** Edit only unpublished review drafts without provider execution history. */
export async function updateContentDraft(
  postId: string,
  companyId: string,
  expectedStatus: 'draft' | 'pending_approval',
  fields: { title: string; caption: string; scheduled_date: string; scheduled_time: string; time_slot: string }
): Promise<boolean> {
  if (!companyId || !['draft', 'pending_approval'].includes(expectedStatus)) return false;
  try {
    const db = await getDbPool();
    if (db) {
      const [result]: any = await db.query(
        "UPDATE content_posts SET title = ?, caption = ?, scheduled_date = ?, scheduled_time = ?, time_slot = ? WHERE id = ? AND company_id = ? AND status = ? AND NOT EXISTS (SELECT 1 FROM publishing_records WHERE post_id = ?)",
        [fields.title, fields.caption, fields.scheduled_date, fields.scheduled_time, fields.time_slot, postId, companyId, expectedStatus, postId]
      );
      return result.affectedRows === 1;
    }
  } catch (err: any) {
    handleDbError('updateContentDraft', err);
    throw err;
  }
  assertNotProductionFallback('updateContentDraft');
  const post = inMemoryContentPosts.find(p => p.id === postId && p.company_id === companyId && p.status === expectedStatus);
  if (!post || inMemoryPublishingRecords.some(record => record.post_id === postId)) return false;
  post.title = fields.title;
  post.caption = fields.caption;
  post.scheduled_date = fields.scheduled_date;
  post.scheduled_time = fields.scheduled_time;
  post.time_slot = fields.time_slot;
  return true;
}

export async function deleteContentPost(postId: string, companyId?: string): Promise<boolean> {
  if (!companyId) return false;
  // Provider outcomes and their audit history must survive content management.
  try {
    const db = await getDbPool();
    if (db) {
      const [result]: any = await db.query(
        "DELETE FROM content_posts WHERE id = ? AND company_id = ? AND status IN ('draft', 'pending_approval', 'scheduled') AND NOT EXISTS (SELECT 1 FROM publishing_records WHERE post_id = ?)",
        [postId, companyId, postId]
      );
      return result.affectedRows === 1;
    }
  } catch (err: any) {
    handleDbError('deleteContentPost', err);
    throw err;
  }

  assertNotProductionFallback('deleteContentPost');
  const idx = inMemoryContentPosts.findIndex((p) => p.id === postId && p.company_id === companyId &&
    ['draft', 'pending_approval', 'scheduled'].includes(p.status));
  if (idx < 0 || inMemoryPublishingRecords.some(record => record.post_id === postId)) return false;
  inMemoryContentPosts.splice(idx, 1);
  return true;
}

// ---------------- CONTENT PUBLISHING RECORDS & IDEMPOTENCY ---------------- //

export async function createPublishingRecord(
  data: Omit<DbPublishingRecord, 'id' | 'created_at' | 'updated_at'> & { id?: string }
): Promise<DbPublishingRecord> {
  const id = data.id || `pubrec_${crypto.randomUUID().replace(/-/g, '')}`;
  const now = new Date().toISOString();
  const record: DbPublishingRecord = {
    id,
    post_id: data.post_id,
    company_id: data.company_id,
    platform: data.platform,
    status: data.status,
    provider_post_id: data.provider_post_id || null,
    attempt_count: data.attempt_count || 1,
    max_attempts: data.max_attempts || 3,
    error_type: data.error_type || null,
    error_message: data.error_message || null,
    idempotency_key: data.idempotency_key,
    published_at: data.published_at || null,
    created_at: now,
    updated_at: now,
  };

  try {
    const db = await getDbPool();
    if (db) {
      await db.query(`
        INSERT INTO publishing_records (
          id, post_id, company_id, platform, status, provider_post_id,
          attempt_count, max_attempts, error_type, error_message,
          idempotency_key, published_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, [
        record.id,
        record.post_id,
        record.company_id,
        record.platform,
        record.status,
        record.provider_post_id,
        record.attempt_count,
        record.max_attempts,
        record.error_type,
        record.error_message,
        record.idempotency_key,
        record.published_at ? new Date(record.published_at) : null,
        new Date(record.created_at),
        new Date(record.updated_at),
      ]);
      return record;
    }
  } catch (err: any) {
    handleDbError('createPublishingRecord', err);
    throw err;
  }

  assertNotProductionFallback('createPublishingRecord');
  inMemoryPublishingRecords.unshift(record);
  return record;
}

export async function updatePublishingRecord(
  id: string,
  updates: Partial<DbPublishingRecord>
): Promise<boolean> {
  const now = new Date().toISOString();

  try {
    const db = await getDbPool();
    if (db) {
      const setClauses: string[] = ['updated_at = ?'];
      const setValues: any[] = [new Date(now)];

      if (updates.status !== undefined) {
        setClauses.push('status = ?');
        setValues.push(updates.status);
      }
      if (updates.provider_post_id !== undefined) {
        setClauses.push('provider_post_id = ?');
        setValues.push(updates.provider_post_id);
      }
      if (updates.attempt_count !== undefined) {
        setClauses.push('attempt_count = ?');
        setValues.push(updates.attempt_count);
      }
      if (updates.error_type !== undefined) {
        setClauses.push('error_type = ?');
        setValues.push(updates.error_type);
      }
      if (updates.error_message !== undefined) {
        setClauses.push('error_message = ?');
        setValues.push(updates.error_message);
      }
      if (updates.published_at !== undefined) {
        setClauses.push('published_at = ?');
        setValues.push(updates.published_at ? new Date(updates.published_at) : null);
      }

      setValues.push(id);
      const [result]: any = await db.query(`UPDATE publishing_records SET ${setClauses.join(', ')} WHERE id = ?`, setValues);
      return result.affectedRows > 0;
    }
  } catch (err: any) {
    handleDbError('updatePublishingRecord', err);
    throw err;
  }

  assertNotProductionFallback('updatePublishingRecord');
  const inMem = inMemoryPublishingRecords.find((r) => r.id === id);
  if (inMem) {
    Object.assign(inMem, updates, { updated_at: now });
    return true;
  }

  return false;
}

// Intelligence metrics use a tenant-scoped ledger read, never an unscoped post lookup.
export async function getCompanyPublishingRecords(companyId: string): Promise<DbPublishingRecord[]> {
  if (!companyId) throw new Error('PUBLISHING_COMPANY_REQUIRED');
  try {
    const db = await getDbPool();
    if (db) {
      const [rows]: any = await db.query(
        'SELECT * FROM publishing_records WHERE company_id = ? ORDER BY created_at DESC',
        [companyId]
      );
      if (!Array.isArray(rows)) throw new Error('INVALID_PUBLISHING_RECORD_QUERY');
      return rows.map((r: any) => ({
        ...r,
        published_at: r.published_at ? new Date(r.published_at).toISOString() : null,
        created_at: r.created_at ? new Date(r.created_at).toISOString() : null,
        updated_at: r.updated_at ? new Date(r.updated_at).toISOString() : null,
      }));
    }
  } catch (err: any) {
    handleDbError('getCompanyPublishingRecords', err);
    throw err;
  }
  assertNotProductionFallback('getCompanyPublishingRecords');
  return inMemoryPublishingRecords.filter(r => r.company_id === companyId);
}

export async function getPublishingRecordsByPostId(postId: string): Promise<DbPublishingRecord[]> {
  try {
    const db = await getDbPool();
    if (db) {
      const [rows]: any = await db.query(
        'SELECT * FROM publishing_records WHERE post_id = ? ORDER BY created_at DESC',
        [postId]
      );
      if (Array.isArray(rows)) {
        return rows.map((r: any) => ({
          ...r,
          published_at: r.published_at ? new Date(r.published_at).toISOString() : null,
          created_at: r.created_at ? new Date(r.created_at).toISOString() : new Date().toISOString(),
          updated_at: r.updated_at ? new Date(r.updated_at).toISOString() : new Date().toISOString(),
        }));
      }
      return [];
    }
  } catch (err: any) {
    handleDbError('getPublishingRecordsByPostId', err);
  }

  assertNotProductionFallback('getPublishingRecordsByPostId');
  return inMemoryPublishingRecords.filter((r) => r.post_id === postId);
}

export async function getLatestPublishingRecord(
  postId: string,
  platform?: string
): Promise<DbPublishingRecord | null> {
  try {
    const db = await getDbPool();
    if (db) {
      let query = 'SELECT * FROM publishing_records WHERE post_id = ?';
      const params: any[] = [postId];
      if (platform) {
        query += ' AND platform = ?';
        params.push(platform);
      }
      query += ' ORDER BY created_at DESC LIMIT 1';
      const [rows]: any = await db.query(query, params);
      if (Array.isArray(rows) && rows.length > 0) {
        const r = rows[0];
        return {
          ...r,
          published_at: r.published_at ? new Date(r.published_at).toISOString() : null,
          created_at: r.created_at ? new Date(r.created_at).toISOString() : new Date().toISOString(),
          updated_at: r.updated_at ? new Date(r.updated_at).toISOString() : new Date().toISOString(),
        };
      }
      return null;
    }
  } catch (err: any) {
    handleDbError('getLatestPublishingRecord', err);
  }

  assertNotProductionFallback('getLatestPublishingRecord');
  const filtered = inMemoryPublishingRecords.filter(
    (r) => r.post_id === postId && (!platform || r.platform === platform)
  );
  return filtered[0] || null;
}

export async function isPostAlreadyPublished(postId: string, platform?: string): Promise<boolean> {
  try {
    const db = await getDbPool();
    if (db) {
      let query = "SELECT id FROM publishing_records WHERE post_id = ? AND status = 'PUBLISHED'";
      const params: any[] = [postId];
      if (platform) {
        query += ' AND platform = ?';
        params.push(platform);
      }
      query += ' LIMIT 1';
      const [rows]: any = await db.query(query, params);
      if (Array.isArray(rows) && rows.length > 0) {
        return true;
      }
      return false;
    }
  } catch (err: any) {
    handleDbError('isPostAlreadyPublished', err);
  }

  assertNotProductionFallback('isPostAlreadyPublished');
  return inMemoryPublishingRecords.some(
    (r) => r.post_id === postId && r.status === 'PUBLISHED' && (!platform || r.platform === platform)
  );
}

// ---------------- INTERNAL & EXTERNAL CAMPAIGNS (METRIC SEPARATION) ---------------- //

export async function getInternalCampaigns(companyId?: string): Promise<DbInternalCampaign[]> {
  if (!companyId) return [];
  try {
    const db = await getDbPool();
    if (db) {
      const [rows]: any = await db.query(
        'SELECT * FROM internal_campaigns WHERE company_id = ? ORDER BY created_at DESC',
        [companyId]
      );
      if (Array.isArray(rows)) {
        return rows.map((r: any) => {
          let channels: string[] = [];
          if (r.channels) {
            try {
              channels = typeof r.channels === 'string' ? JSON.parse(r.channels) : r.channels;
            } catch {
              channels = String(r.channels).split(',').map((s: string) => s.trim());
            }
          }
          return {
            id: r.id,
            company_id: r.company_id,
            name: r.name,
            objective: r.objective,
            status: r.status,
            start_date: r.start_date,
            end_date: r.end_date,
            planned_budget: Number(r.planned_budget) || 0,
            channels,
            external_campaign_id: r.external_campaign_id || null,
            created_at: r.created_at ? new Date(r.created_at).toISOString() : new Date().toISOString(),
            updated_at: r.updated_at ? new Date(r.updated_at).toISOString() : new Date().toISOString(),
          };
        });
      }
      throw new Error('INVALID_INTERNAL_CAMPAIGN_QUERY');
    }
  } catch (err: any) {
    handleDbError('getInternalCampaigns', err);
    throw err;
  }

  assertNotProductionFallback('getInternalCampaigns');
  return inMemoryInternalCampaigns.filter((c) => c.company_id === companyId);
}

// Internal initiatives currently link only to Meta provider identities.
async function assertInternalCampaignLink(companyId: string, externalId: string | null | undefined): Promise<void> {
  if (externalId === undefined || externalId === null) return;
  if (typeof externalId !== 'string' || !externalId.trim() || externalId.length > 128) throw new Error('INVALID_EXTERNAL_CAMPAIGN_LINK');
  const records = await getExternalAdCampaigns(companyId);
  if (!records.some(c => c.company_id === companyId && c.provider === 'meta_ads' && c.external_campaign_id === externalId)) {
    throw new Error('INVALID_EXTERNAL_CAMPAIGN_LINK');
  }
}

export async function createInternalCampaign(
  data: Omit<DbInternalCampaign, 'id' | 'created_at' | 'updated_at'> & { id?: string }
): Promise<DbInternalCampaign> {
  if (!data.company_id) throw new Error('CAMPAIGN_SCOPE_REQUIRED');
  await assertInternalCampaignLink(data.company_id, data.external_campaign_id);
  const id = data.id || `camp_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const now = new Date().toISOString();
  const campaign: DbInternalCampaign = {
    id,
    company_id: data.company_id,
    name: data.name,
    objective: data.objective,
    status: data.status || 'active',
    start_date: data.start_date,
    end_date: data.end_date,
    planned_budget: Number(data.planned_budget) || 0,
    channels: Array.isArray(data.channels) ? data.channels : [],
    external_campaign_id: data.external_campaign_id || null,
    created_at: now,
    updated_at: now,
  };

  try {
    const db = await getDbPool();
    if (db) {
      await db.query(
        `INSERT INTO internal_campaigns (id, company_id, name, objective, status, start_date, end_date, planned_budget, channels, external_campaign_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          campaign.id,
          campaign.company_id,
          campaign.name,
          campaign.objective,
          campaign.status,
          campaign.start_date,
          campaign.end_date,
          campaign.planned_budget,
          JSON.stringify(campaign.channels),
          campaign.external_campaign_id,
          new Date(campaign.created_at),
          new Date(campaign.updated_at),
        ]
      );
      const confirmed = (await getInternalCampaigns(data.company_id)).find(c => c.id === id);
      if (!confirmed) throw new Error('CAMPAIGN_WRITE_NOT_CONFIRMED');
      return confirmed;
    }
  } catch (err: any) {
    handleDbError('createInternalCampaign', err);
    throw err;
  }

  assertNotProductionFallback('createInternalCampaign');
  inMemoryInternalCampaigns.unshift(campaign);
  return campaign;
}

export async function updateInternalCampaign(
  id: string,
  updates: Partial<DbInternalCampaign>,
  companyId?: string
): Promise<boolean> {
  const now = new Date().toISOString();
  if (!companyId) throw new Error('CAMPAIGN_SCOPE_REQUIRED');
  await assertInternalCampaignLink(companyId, updates.external_campaign_id);

  try {
    const db = await getDbPool();
    if (db) {
      const setClauses: string[] = ['updated_at = ?'];
      const setValues: any[] = [new Date(now)];

      if (updates.name !== undefined) {
        setClauses.push('name = ?');
        setValues.push(updates.name);
      }
      if (updates.objective !== undefined) {
        setClauses.push('objective = ?');
        setValues.push(updates.objective);
      }
      if (updates.status !== undefined) {
        setClauses.push('status = ?');
        setValues.push(updates.status);
      }
      if (updates.start_date !== undefined) {
        setClauses.push('start_date = ?');
        setValues.push(updates.start_date);
      }
      if (updates.end_date !== undefined) {
        setClauses.push('end_date = ?');
        setValues.push(updates.end_date);
      }
      if (updates.planned_budget !== undefined) {
        setClauses.push('planned_budget = ?');
        setValues.push(Number(updates.planned_budget) || 0);
      }
      if (updates.channels !== undefined) {
        setClauses.push('channels = ?');
        setValues.push(JSON.stringify(updates.channels));
      }
      if (updates.external_campaign_id !== undefined) {
        setClauses.push('external_campaign_id = ?');
        setValues.push(updates.external_campaign_id);
      }

      let query = `UPDATE internal_campaigns SET ${setClauses.join(', ')} WHERE id = ?`;
      setValues.push(id);
      if (companyId) {
        query += ' AND company_id = ?';
        setValues.push(companyId);
      }

      const [result]: any = await db.query(query, setValues);
      if (result.affectedRows > 0) return true;
      // MySQL may report zero changed rows for an identical update.
      const [rows]: any = await db.query('SELECT id FROM internal_campaigns WHERE id = ? AND company_id = ? LIMIT 1', [id, companyId]);
      return rows.length === 1;
    }
  } catch (err: any) {
    handleDbError('updateInternalCampaign', err);
    throw err;
  }

  assertNotProductionFallback('updateInternalCampaign');
  const existing = inMemoryInternalCampaigns.find((c) => c.id === id && (!companyId || c.company_id === companyId));
  if (existing) {
    const allowed = ['name','objective','status','start_date','end_date','planned_budget','channels','external_campaign_id'] as const;
    for (const key of allowed) if (updates[key] !== undefined) Object.assign(existing, { [key]: updates[key] });
    existing.updated_at = now;
    return true;
  }
  return false;
}

export async function deleteInternalCampaign(id: string, companyId?: string): Promise<boolean> {
  if (!companyId) throw new Error('CAMPAIGN_SCOPE_REQUIRED');
  try {
    const db = await getDbPool();
    if (db) {
      const connection = await db.getConnection();
      try {
        await connection.beginTransaction();
        // Both creation and deletion lock the same parent row first.
        const [campaigns]: any = await connection.query(
          'SELECT id FROM internal_campaigns WHERE id = ? AND company_id = ? FOR UPDATE', [id, companyId]
        );
        if (!Array.isArray(campaigns) || campaigns.length === 0) {
          await connection.rollback();
          return false;
        }
        const [linked]: any = await connection.query(
          'SELECT id FROM content_posts WHERE campaign_id = ? AND company_id = ? LIMIT 1 FOR UPDATE', [id, companyId]
        );
        if (!Array.isArray(linked)) throw new Error('CAMPAIGN_LINK_CHECK_UNCONFIRMED');
        if (linked.length) throw new Error('CAMPAIGN_HAS_LINKED_CONTENT');
        const [result]: any = await connection.query('DELETE FROM internal_campaigns WHERE id = ? AND company_id = ?', [id, companyId]);
        if (result.affectedRows !== 1) throw new Error('CAMPAIGN_DELETE_NOT_CONFIRMED');
        await connection.commit();
        return true;
      } catch (err) {
        try { await connection.rollback(); } catch {}
        throw err;
      } finally {
        connection.release();
      }
    }
  } catch (err: any) {
    if (["CAMPAIGN_HAS_LINKED_CONTENT"].includes(err?.message)) throw err;
    handleDbError('deleteInternalCampaign', err);
    throw err;
  }

  assertNotProductionFallback('deleteInternalCampaign');
  const idx = inMemoryInternalCampaigns.findIndex((c) => c.id === id && (!companyId || c.company_id === companyId));
  if (idx >= 0) {
    if (inMemoryContentPosts.some(p => p.company_id === companyId && p.campaign_id === id)) throw new Error('CAMPAIGN_HAS_LINKED_CONTENT');
    inMemoryInternalCampaigns.splice(idx, 1);
    return true;
  }
  return false;
}

export async function getExternalAdCampaigns(companyId?: string): Promise<DbExternalAdCampaign[]> {
  if (!companyId) return [];
  try {
    const db = await getDbPool();
    if (db) {
      const [rows]: any = await db.query(
        'SELECT * FROM external_ad_campaigns WHERE company_id = ? ORDER BY fetched_at DESC, created_at DESC',
        [companyId]
      );
      if (Array.isArray(rows)) {
        return rows.map((r: any) => ({
          id: r.id,
          company_id: r.company_id,
          internal_campaign_id: r.internal_campaign_id || null,
          provider: r.provider,
          external_campaign_id: r.external_campaign_id,
          name: r.name,
          status: r.status,
          fetched_at: r.fetched_at ? new Date(r.fetched_at).toISOString() : null,
          spend: r.spend !== null ? Number(r.spend) : null,
          impressions: r.impressions !== null ? Number(r.impressions) : null,
          clicks: r.clicks !== null ? Number(r.clicks) : null,
          conversions: r.conversions !== null ? Number(r.conversions) : null,
          conversion_tracking_status: r.conversion_tracking_status || 'UNAVAILABLE',
          revenue: r.revenue !== null ? Number(r.revenue) : null,
          revenue_attribution_status: r.revenue_attribution_status || 'UNAVAILABLE',
          roas: r.roas !== null ? Number(r.roas) : null,
          raw_metrics_json: r.raw_metrics_json || null,
          created_at: r.created_at ? new Date(r.created_at).toISOString() : new Date().toISOString(),
          updated_at: r.updated_at ? new Date(r.updated_at).toISOString() : new Date().toISOString(),
        }));
      }
      throw new Error('INVALID_AD_QUERY_RESULT');
    }
  } catch (err: any) {
    handleDbError('getExternalAdCampaigns', err);
    throw err;
  }

  assertNotProductionFallback('getExternalAdCampaigns');
  return inMemoryExternalAdCampaigns.filter((c) => c.company_id === companyId);
}

/**
 * Commit one complete provider snapshot atomically. Retain historical campaigns
 * and their internal links; never overwrite a newer snapshot with an older run.
 */
export async function commitExternalAdCampaignSnapshot(
  companyId: string,
  provider: string,
  fetchedAt: string,
  campaigns: Omit<DbExternalAdCampaign, 'id' | 'created_at' | 'updated_at'>[]
): Promise<DbExternalAdCampaign[]> {
  const stamp = Date.parse(fetchedAt);
  const watermarkKey = JSON.stringify([companyId, provider]);
  const checkWatermark = (previousStamp?: string) => {
    if (previousStamp && (!Number.isFinite(Date.parse(previousStamp)) || Date.parse(previousStamp) >= stamp)) throw new Error('STALE_AD_SNAPSHOT');
  };
  if (!companyId || !provider || !Number.isFinite(stamp) || new Date(stamp).toISOString() !== fetchedAt ||
      campaigns.some(c => c.company_id !== companyId || c.provider !== provider ||
        c.fetched_at !== fetchedAt || !c.external_campaign_id) ||
      new Set(campaigns.map(c => c.external_campaign_id)).size !== campaigns.length) {
    throw new Error('INVALID_AD_SNAPSHOT');
  }
  const checkFresh = (rows: DbExternalAdCampaign[]) => {
    if (rows.some(row => row.fetched_at && Date.parse(row.fetched_at) >= stamp)) {
      throw new Error('STALE_AD_SNAPSHOT');
    }
  };
  const toRecord = (c: Omit<DbExternalAdCampaign, 'id' | 'created_at' | 'updated_at'>, old?: DbExternalAdCampaign): DbExternalAdCampaign => ({
    ...c, id: old?.id || 'extcamp_' + crypto.randomUUID().replace(/-/g, ''),
    internal_campaign_id: old?.internal_campaign_id || null,
    created_at: old?.created_at || fetchedAt, updated_at: fetchedAt,
  });
  const db = await getDbPool();
  if (db) {
    const connection = await db.getConnection();
    try {
      await connection.beginTransaction();
      // Serialize this company's snapshot commits across database workers.
      const [companies]: any = await connection.query('SELECT id FROM companies WHERE id = ? FOR UPDATE', [companyId]);
      if (!companies.length) throw new Error('AD_WORKSPACE_NOT_FOUND');
      const [previous]: any = await connection.query(
        'SELECT * FROM external_ad_campaigns WHERE company_id = ? AND provider = ? FOR UPDATE', [companyId, provider]);
      checkFresh(previous);
      const [watermarks]: any = await connection.query('SELECT fetched_at FROM external_ad_sync_watermarks WHERE company_id = ? AND provider = ? FOR UPDATE', [companyId, provider]);
      checkWatermark(watermarks[0]?.fetched_at);
      const result: DbExternalAdCampaign[] = [];
      for (const c of campaigns) {
        const old = previous.find((row: DbExternalAdCampaign) => row.external_campaign_id === c.external_campaign_id);
        const row = toRecord(c, old);
        await connection.query(
          `INSERT INTO external_ad_campaigns
            (id, company_id, provider, external_campaign_id, name, status, fetched_at, spend,
             impressions, clicks, conversions, conversion_tracking_status, revenue, revenue_attribution_status, roas, raw_metrics_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE name = VALUES(name), status = VALUES(status), fetched_at = VALUES(fetched_at),
             spend = VALUES(spend), impressions = VALUES(impressions), clicks = VALUES(clicks), conversions = VALUES(conversions),
             conversion_tracking_status = VALUES(conversion_tracking_status), revenue = VALUES(revenue),
             revenue_attribution_status = VALUES(revenue_attribution_status), roas = VALUES(roas), raw_metrics_json = VALUES(raw_metrics_json)`,
          [row.id, companyId, provider, row.external_campaign_id, row.name, row.status, fetchedAt,
            row.spend, row.impressions, row.clicks, row.conversions, row.conversion_tracking_status,
            row.revenue, row.revenue_attribution_status, row.roas, row.raw_metrics_json || null]);
        const [confirmed]: any = await connection.query(
          'SELECT * FROM external_ad_campaigns WHERE company_id = ? AND provider = ? AND external_campaign_id = ?',
          [companyId, provider, row.external_campaign_id]);
        const saved = confirmed[0];
        if (!saved || saved.fetched_at !== fetchedAt || saved.company_id !== companyId ||
            saved.provider !== provider || saved.external_campaign_id !== row.external_campaign_id ||
            (saved.spend === null ? null : Number(saved.spend)) !== row.spend ||
            (saved.revenue === null ? null : Number(saved.revenue)) !== row.revenue) throw new Error('AD_SNAPSHOT_WRITE_NOT_CONFIRMED');
        result.push({ ...row, id: saved.id, internal_campaign_id: saved.internal_campaign_id || null });
      }
      await connection.query(
        `INSERT INTO external_ad_sync_watermarks (company_id, provider, fetched_at, campaign_count) VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE fetched_at = VALUES(fetched_at), campaign_count = VALUES(campaign_count)`,
        [companyId, provider, fetchedAt, campaigns.length]);
      await connection.commit();
      return result;
    } catch (err) {
      await connection.rollback();
      throw err;
    } finally {
      connection.release();
    }
  }
  assertNotProductionFallback('commitExternalAdCampaignSnapshot');
  const previous = inMemoryExternalAdCampaigns.filter(c => c.company_id === companyId && c.provider === provider);
  checkFresh(previous);
  checkWatermark(inMemoryAdSyncWatermarks.get(watermarkKey)?.fetchedAt);
  const result = campaigns.map(c => toRecord(c, previous.find(row => row.external_campaign_id === c.external_campaign_id)));
  for (const row of result) {
    const index = inMemoryExternalAdCampaigns.findIndex(c => c.company_id === companyId && c.provider === provider && c.external_campaign_id === row.external_campaign_id);
    if (index === -1) inMemoryExternalAdCampaigns.push(row);
    else inMemoryExternalAdCampaigns[index] = row;
  }
  inMemoryAdSyncWatermarks.set(watermarkKey, { fetchedAt, count: result.length });
  return result.map(row => ({ ...row }));
}

/**
 * Current snapshot only; historical rows are preserved for audit/linkage.
 * A single SQL statement reads the watermark and matching rows consistently.
 */
export async function getCurrentExternalAdCampaigns(companyId: string, provider: string): Promise<DbExternalAdCampaign[]> {
  if (!companyId || !provider) throw new Error('AD_SCOPE_REQUIRED');
  const db = await getDbPool();
  if (db) {
    const [rows]: any = await db.query(
      `SELECT c.*, w.campaign_count AS snapshot_count, w.fetched_at AS snapshot_at
       FROM external_ad_sync_watermarks w
       LEFT JOIN external_ad_campaigns c ON c.company_id = w.company_id AND c.provider = w.provider AND c.fetched_at = w.fetched_at
       WHERE w.company_id = ? AND w.provider = ? ORDER BY c.id`, [companyId, provider]);
    if (!Array.isArray(rows)) throw new Error('INVALID_AD_SNAPSHOT_READ');
    if (!rows.length) return [];
    const count = Number(rows[0].snapshot_count);
    const current = rows.filter((r: any) => r.id != null);
    if (!Number.isSafeInteger(count) || count < 0 || current.length !== count ||
        current.some((r: any) => r.company_id !== companyId || r.provider !== provider || r.fetched_at !== rows[0].snapshot_at)) throw new Error('AD_SNAPSHOT_COUNT_MISMATCH');
    return current.map((r: any) => {
      const { snapshot_count, snapshot_at, ...row } = r;
      for (const key of ['spend', 'impressions', 'clicks', 'conversions', 'revenue', 'roas']) {
        row[key] = row[key] == null ? null : Number(row[key]);
      }
      return row as DbExternalAdCampaign;
    });
  }
  assertNotProductionFallback('getCurrentExternalAdCampaigns');
  const watermark = inMemoryAdSyncWatermarks.get(JSON.stringify([companyId, provider]));
  if (!watermark) return [];
  const rows = inMemoryExternalAdCampaigns.filter(c => c.company_id === companyId && c.provider === provider && c.fetched_at === watermark.fetchedAt);
  if (rows.length !== watermark.count) throw new Error('AD_SNAPSHOT_COUNT_MISMATCH');
  return rows.map(row => ({ ...row }));
}

export async function upsertExternalAdCampaign(
  campaign: Omit<DbExternalAdCampaign, 'id' | 'created_at' | 'updated_at'> & { id?: string }
): Promise<DbExternalAdCampaign> {
  const id = campaign.id || `extcamp_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const now = new Date().toISOString();

  const record: DbExternalAdCampaign = {
    id,
    company_id: campaign.company_id,
    internal_campaign_id: campaign.internal_campaign_id || null,
    provider: campaign.provider,
    external_campaign_id: campaign.external_campaign_id,
    name: campaign.name,
    status: campaign.status,
    fetched_at: campaign.fetched_at || now,
    spend: campaign.spend !== undefined ? campaign.spend : null,
    impressions: campaign.impressions !== undefined ? campaign.impressions : null,
    clicks: campaign.clicks !== undefined ? campaign.clicks : null,
    conversions: campaign.conversions !== undefined ? campaign.conversions : null,
    conversion_tracking_status: campaign.conversion_tracking_status || 'UNAVAILABLE',
    revenue: campaign.revenue !== undefined ? campaign.revenue : null,
    revenue_attribution_status: campaign.revenue_attribution_status || 'UNAVAILABLE',
    roas: campaign.roas !== undefined ? campaign.roas : null,
    raw_metrics_json: campaign.raw_metrics_json || null,
    created_at: now,
    updated_at: now,
  };

  try {
    const db = await getDbPool();
    if (db) {
      await db.query(
        `INSERT INTO external_ad_campaigns (
          id, company_id, internal_campaign_id, provider, external_campaign_id,
          name, status, fetched_at, spend, impressions, clicks, conversions,
          conversion_tracking_status, revenue, revenue_attribution_status, roas,
          raw_metrics_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          name = VALUES(name),
          status = VALUES(status),
          fetched_at = VALUES(fetched_at),
          spend = VALUES(spend),
          impressions = VALUES(impressions),
          clicks = VALUES(clicks),
          conversions = VALUES(conversions),
          conversion_tracking_status = VALUES(conversion_tracking_status),
          revenue = VALUES(revenue),
          revenue_attribution_status = VALUES(revenue_attribution_status),
          roas = VALUES(roas),
          raw_metrics_json = VALUES(raw_metrics_json),
          updated_at = VALUES(updated_at)`,
        [
          record.id,
          record.company_id,
          record.internal_campaign_id,
          record.provider,
          record.external_campaign_id,
          record.name,
          record.status,
          record.fetched_at,
          record.spend,
          record.impressions,
          record.clicks,
          record.conversions,
          record.conversion_tracking_status,
          record.revenue,
          record.revenue_attribution_status,
          record.roas,
          record.raw_metrics_json,
          new Date(record.created_at),
          new Date(record.updated_at),
        ]
      );
      const confirmed = (await getExternalAdCampaigns(record.company_id)).find(c => c.provider === record.provider && c.external_campaign_id === record.external_campaign_id);
      if (!confirmed || !confirmed.fetched_at || Math.abs(Date.parse(confirmed.fetched_at) - Date.parse(record.fetched_at!)) >= 1000 || confirmed.spend !== record.spend || confirmed.revenue !== record.revenue) throw new Error('AD_WRITE_NOT_CONFIRMED');
      return confirmed;
    }
  } catch (err: any) {
    handleDbError('upsertExternalAdCampaign', err);
    throw err;
  }

  assertNotProductionFallback('upsertExternalAdCampaign');
  const existingIdx = inMemoryExternalAdCampaigns.findIndex(
    (c) => c.company_id === record.company_id && c.provider === record.provider && c.external_campaign_id === record.external_campaign_id
  );
  if (existingIdx >= 0) {
    record.id = inMemoryExternalAdCampaigns[existingIdx].id;
    inMemoryExternalAdCampaigns[existingIdx] = record;
  } else {
    inMemoryExternalAdCampaigns.unshift(record);
  }

  return record;
}

// ---------------- COMPANY ASSETS (LOGO, PHOTOS, BRAND MEDIA) ---------------- //

export async function createCompanyAsset(
  companyId: string,
  assetType: 'logo' | 'photo',
  url: string,
  label?: string | null
): Promise<DbCompanyAsset> {
  const asset: DbCompanyAsset = {
    id: `ast_${crypto.randomUUID().replace(/-/g, '')}`,
    company_id: companyId,
    asset_type: assetType,
    url,
    label: label || null,
    created_at: new Date().toISOString(),
  };

  try {
    const db = await getDbPool();
    if (db) {
      await db.query(
        'INSERT INTO company_assets (id, company_id, asset_type, url, label, created_at) VALUES (?, ?, ?, ?, ?, NOW())',
        [asset.id, asset.company_id, asset.asset_type, asset.url, asset.label]
      );
      return asset;
    }
  } catch (err: any) {
    handleDbError('createCompanyAsset', err);
  }

  assertNotProductionFallback('createCompanyAsset');
  inMemoryCompanyAssets.push(asset);
  return asset;
}

export async function getCompanyAssets(companyId: string): Promise<DbCompanyAsset[]> {
  try {
    const db = await getDbPool();
    if (db) {
      const [rows]: any = await db.query(
        'SELECT * FROM company_assets WHERE company_id = ? ORDER BY created_at DESC',
        [companyId]
      );
      return rows || [];
    }
  } catch (err: any) {
    handleDbError('getCompanyAssets', err);
  }

  assertNotProductionFallback('getCompanyAssets');
  return inMemoryCompanyAssets.filter((a) => a.company_id === companyId);
}

export async function getCompanyAssetById(assetId: string): Promise<DbCompanyAsset | null> {
  try {
    const db = await getDbPool();
    if (db) {
      const [rows]: any = await db.query(
        'SELECT * FROM company_assets WHERE id = ? LIMIT 1',
        [assetId]
      );
      if (rows && rows.length > 0) return rows[0];
      return null;
    }
  } catch (err: any) {
    handleDbError('getCompanyAssetById', err);
  }

  assertNotProductionFallback('getCompanyAssetById');
  const found = inMemoryCompanyAssets.find((a) => a.id === assetId);
  return found || null;
}

export async function deleteCompanyAsset(assetId: string): Promise<boolean> {
  let deleted = false;
  try {
    const db = await getDbPool();
    if (db) {
      const [res]: any = await db.query('DELETE FROM company_assets WHERE id = ?', [assetId]);
      return res?.affectedRows > 0;
    }
  } catch (err: any) {
    handleDbError('deleteCompanyAsset', err);
  }

  assertNotProductionFallback('deleteCompanyAsset');
  const idx = inMemoryCompanyAssets.findIndex((a) => a.id === assetId);
  if (idx !== -1) {
    inMemoryCompanyAssets.splice(idx, 1);
    deleted = true;
  }
  return deleted;
}

// ---------------- THEME COMBINATORIAL ROTATION HISTORY ---------------- //

export async function recordThemeUsage(
  companyId: string,
  templateId: string,
  paletteId: string
): Promise<void> {
  const id = `cth_${crypto.randomUUID().replace(/-/g, '')}`;
  const nowIso = new Date().toISOString();

  try {
    const db = await getDbPool();
    if (db) {
      await db.query(
        'INSERT INTO content_theme_history (id, company_id, template_id, palette_id) VALUES (?, ?, ?, ?)',
        [id, companyId, templateId, paletteId]
      );
      return;
    }
  } catch (err: any) {
    handleDbError('recordThemeUsage', err);
  }

  assertNotProductionFallback('recordThemeUsage');
  inMemoryThemeHistory.unshift({
    id,
    company_id: companyId,
    template_id: templateId,
    palette_id: paletteId,
    used_at: nowIso,
  });

  // Keep memory footprint bounded
  if (inMemoryThemeHistory.length > 500) {
    inMemoryThemeHistory.splice(500);
  }
}

export async function getRecentThemeHistory(
  companyId: string,
  limit = 5
): Promise<Array<{ templateId: string; paletteId: string; usedAt: string }>> {
  try {
    const db = await getDbPool();
    if (db) {
      const [rows]: any = await db.query(
        'SELECT template_id, palette_id, used_at FROM content_theme_history WHERE company_id = ? ORDER BY used_at DESC LIMIT ?',
        [companyId, limit]
      );
      if (rows && Array.isArray(rows)) {
        return rows.map((r: any) => ({
          templateId: r.template_id,
          paletteId: r.palette_id,
          usedAt: r.used_at instanceof Date ? r.used_at.toISOString() : String(r.used_at),
        }));
      }
      return [];
    }
  } catch (err: any) {
    handleDbError('getRecentThemeHistory', err);
  }

  assertNotProductionFallback('getRecentThemeHistory');
  return inMemoryThemeHistory
    .filter((h) => h.company_id === companyId)
    .slice(0, limit)
    .map((h) => ({
      templateId: h.template_id,
      paletteId: h.palette_id,
      usedAt: h.used_at,
    }));
}

// ---------------- INVOICES & SUBSCRIPTIONS (BILLING & LEDGER) ---------------- //

export async function getInvoicesByCompany(companyId: string): Promise<DbInvoice[]> {
  try {
    const db = await getDbPool();
    if (db) {
      const [rows]: any = await db.query(
        'SELECT * FROM invoices WHERE company_id = ? ORDER BY created_at DESC',
        [companyId]
      );
      if (rows && Array.isArray(rows)) {
        return rows.map((r: any) => ({
          ...r,
          amount: Number(r.amount),
          gst_amount: Number(r.gst_amount),
          total_amount: Number(r.total_amount),
          created_at: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
        }));
      }
      throw new Error('INVALID_INVOICE_QUERY_RESULT');
    }
  } catch (err: any) {
    handleDbError('getInvoicesByCompany', err);
    throw err;
  }

  assertNotProductionFallback('getInvoicesByCompany');
  return inMemoryInvoices
    .filter((inv) => inv.company_id === companyId)
    .sort((a, b) => new Date(b.created_at || b.date).getTime() - new Date(a.created_at || a.date).getTime());
}

export async function getInvoiceById(invoiceId: string): Promise<DbInvoice | null> {
  try {
    const db = await getDbPool();
    if (db) {
      const [rows]: any = await db.query(
        'SELECT * FROM invoices WHERE id = ? LIMIT 1',
        [invoiceId]
      );
      if (rows && rows.length > 0) {
        const r = rows[0];
        return {
          ...r,
          amount: Number(r.amount),
          gst_amount: Number(r.gst_amount),
          total_amount: Number(r.total_amount),
          created_at: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
        };
      }
      return null;
    }
  } catch (err: any) {
    handleDbError('getInvoiceById', err);
    throw err;
  }

  assertNotProductionFallback('getInvoiceById');
  const found = inMemoryInvoices.find((inv) => inv.id === invoiceId);
  return found || null;
}

export async function getInvoiceByPaymentId(paymentId: string, companyId?: string): Promise<DbInvoice | null> {
  if (!paymentId) return null;
  try {
    const db = await getDbPool();
    if (db) {
      const sql = companyId
        ? 'SELECT * FROM invoices WHERE payment_id = ? AND company_id = ? LIMIT 1'
        : 'SELECT * FROM invoices WHERE payment_id = ? LIMIT 1';
      const params = companyId ? [paymentId, companyId] : [paymentId];
      const [rows]: any = await db.query(sql, params);
      if (rows && rows.length > 0) {
        const r = rows[0];
        return {
          ...r,
          amount: Number(r.amount),
          gst_amount: Number(r.gst_amount),
          total_amount: Number(r.total_amount),
          created_at: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
        };
      }
      return null;
    }
  } catch (err: any) {
    handleDbError('getInvoiceByPaymentId', err);
    throw err;
  }

  assertNotProductionFallback('getInvoiceByPaymentId');
  const found = inMemoryInvoices.find(
    (inv) => inv.payment_id === paymentId && (!companyId || inv.company_id === companyId)
  );
  return found || null;
}

export async function getInvoiceByOrderId(orderId: string, companyId?: string): Promise<DbInvoice | null> {
  if (!orderId) return null;
  try {
    const db = await getDbPool();
    if (db) {
      const sql = companyId
        ? 'SELECT * FROM invoices WHERE order_id = ? AND company_id = ? LIMIT 1'
        : 'SELECT * FROM invoices WHERE order_id = ? LIMIT 1';
      const params = companyId ? [orderId, companyId] : [orderId];
      const [rows]: any = await db.query(sql, params);
      if (rows && rows.length > 0) {
        const r = rows[0];
        return {
          ...r,
          amount: Number(r.amount),
          gst_amount: Number(r.gst_amount),
          total_amount: Number(r.total_amount),
          created_at: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
        };
      }
      return null;
    }
  } catch (err: any) {
    handleDbError('getInvoiceByOrderId', err);
    throw err;
  }

  assertNotProductionFallback('getInvoiceByOrderId');
  const found = inMemoryInvoices.find(
    (inv) => inv.order_id === orderId && (!companyId || inv.company_id === companyId)
  );
  return found || null;
}

/** One immutable ledger receipt per provider payment, without inferred tax or plan data. */
export async function recordCapturedRazorpayReceipt(input: {
  companyId: string; paymentId: string; amountPaise: number;
  orderId?: string; paymentLinkId?: string; leadId?: string;
}): Promise<DbInvoice> {
  if (!input.companyId || !/^pay_[A-Za-z0-9]+$/.test(input.paymentId) ||
      !Number.isSafeInteger(input.amountPaise) || input.amountPaise <= 0 ||
      input.amountPaise > 9999999999) throw new Error('INVALID_CAPTURED_PAYMENT');
  if (input.leadId) {
    if (!input.paymentLinkId || input.leadId.length > 64) throw new Error('INVALID_PAYMENT_LEAD_BINDING');
    const lead = await getLeadById(input.leadId);
    if (!lead || lead.company_id !== input.companyId) throw new Error('INVALID_PAYMENT_LEAD_BINDING');
  }
  const id = 'RZP-' + crypto.createHash('sha256').update(input.paymentId).digest('hex').slice(0, 60);
  const amount = input.amountPaise / 100;
  const receipt: DbInvoice = {
    id, company_id: input.companyId, date: new Date().toISOString().slice(0, 10),
    plan: 'Captured payment receipt (tax not allocated)',
    amount, gst_amount: 0, total_amount: amount,
    payment_method: 'Razorpay (verified capture)', payment_id: input.paymentId,
    order_id: input.orderId, payment_link_id: input.paymentLinkId,
    status: 'Paid', created_at: new Date().toISOString(),
  };
  const confirm = (row: any): DbInvoice => {
    if (!row || row.id !== id || row.payment_method !== receipt.payment_method ||
        Number(row.gst_amount) !== 0 || Math.round(Number(row.amount) * 100) !== input.amountPaise ||
        row.company_id !== input.companyId || row.payment_id !== input.paymentId ||
        Math.round(Number(row.total_amount) * 100) !== input.amountPaise ||
        row.status !== 'Paid' ||
        (input.orderId && row.order_id && row.order_id !== input.orderId) ||
        (input.paymentLinkId && row.payment_link_id && row.payment_link_id !== input.paymentLinkId) ||
        (input.leadId && row.lead_id && row.lead_id !== input.leadId)) throw new Error('PAYMENT_LEDGER_CONFLICT');
    return { ...row, amount: Number(row.amount), gst_amount: Number(row.gst_amount), total_amount: Number(row.total_amount) };
  };
  const db = await getDbPool();
  if (db) {
    // The deterministic primary key prevents duplicate inserts across concurrent webhook workers.
    const [legacy]: any = await db.query('SELECT * FROM invoices WHERE payment_id = ? LIMIT 2', [input.paymentId]);
    if (legacy.length > 1) throw new Error('PAYMENT_LEDGER_CONFLICT');
    if (legacy.length === 1) confirm(legacy[0]);
    else await db.query(
      `INSERT INTO invoices (id, company_id, date, plan, amount, gst_amount, total_amount,
       payment_method, payment_id, order_id, payment_link_id, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE id = id`,
      [id, receipt.company_id, receipt.date, receipt.plan, amount, 0, amount,
       receipt.payment_method, input.paymentId, input.orderId || null, input.paymentLinkId || null, 'Paid']);
    // Enrich only missing references. A payment.captured event may precede payment_link.paid.
    if (input.orderId || input.paymentLinkId || input.leadId) {
      await db.query(
        `UPDATE invoices SET order_id = COALESCE(order_id, ?),
          payment_link_id = COALESCE(payment_link_id, ?), lead_id = COALESCE(lead_id, ?)
          WHERE id = ? AND company_id = ? AND payment_id = ? AND status = 'Paid'
          AND payment_method = ? AND amount = ? AND total_amount = ? AND gst_amount = 0
          AND (? IS NULL OR order_id IS NULL OR order_id = ?)
          AND (? IS NULL OR payment_link_id IS NULL OR payment_link_id = ?)
          AND (? IS NULL OR lead_id IS NULL OR lead_id = ?)`,
        [input.orderId || null, input.paymentLinkId || null, input.leadId || null,
          id, input.companyId, input.paymentId, receipt.payment_method, amount, amount,
          input.orderId || null, input.orderId || null,
          input.paymentLinkId || null, input.paymentLinkId || null,
          input.leadId || null, input.leadId || null]);
    }
    const [rows]: any = await db.query('SELECT * FROM invoices WHERE id = ? LIMIT 1', [id]);
    const saved = confirm(rows[0]);
    if ((input.orderId && saved.order_id !== input.orderId) ||
        (input.paymentLinkId && saved.payment_link_id !== input.paymentLinkId) ||
        (input.leadId && saved.lead_id !== input.leadId)) throw new Error('PAYMENT_BINDING_NOT_CONFIRMED');
    return saved;
  }
  assertNotProductionFallback('recordCapturedRazorpayReceipt');
  const existing = inMemoryInvoices.filter(inv => inv.payment_id === input.paymentId || inv.id === id);
  if (existing.length > 1) throw new Error('PAYMENT_LEDGER_CONFLICT');
  const row = existing[0] || receipt;
  confirm(row);
  row.order_id ??= input.orderId;
  row.payment_link_id ??= input.paymentLinkId;
  row.lead_id ??= input.leadId;
  if (!existing.length) inMemoryInvoices.unshift(row);
  return { ...row };
}

export async function createInvoice(invoice: Partial<DbInvoice> & { company_id: string }): Promise<DbInvoice> {
  // Duplicate prevention check: Check if an invoice with matching payment_id or order_id already exists
  if (invoice.payment_id) {
    const existingByPayment = await getInvoiceByPaymentId(invoice.payment_id, invoice.company_id);
    if (existingByPayment) {
      return existingByPayment;
    }
  }
  if (invoice.order_id) {
    const existingByOrder = await getInvoiceByOrderId(invoice.order_id, invoice.company_id);
    if (existingByOrder) {
      return existingByOrder;
    }
  }

  const now = new Date();
  const dateFormatted = invoice.date || now.toISOString().split('T')[0];
  const yearMonth = now.toISOString().replace(/-/g, '').slice(0, 6);
  const randomSuffix = crypto.randomBytes(12).toString('hex');
  const invoiceId = invoice.id || `INV-${yearMonth}-${randomSuffix}`;
  
  const baseAmount = Number(invoice.amount || 0);
  const gstAmount = Number(invoice.gst_amount !== undefined ? invoice.gst_amount : +(baseAmount * 0.18).toFixed(2));
  const totalAmount = Number(invoice.total_amount !== undefined ? invoice.total_amount : +(baseAmount + gstAmount).toFixed(2));

  const newInvoice: DbInvoice = {
    id: invoiceId,
    company_id: invoice.company_id,
    lead_id: invoice.lead_id,
    deal_id: invoice.deal_id,
    date: dateFormatted,
    plan: invoice.plan || 'Growth Tier (Monthly)',
    amount: baseAmount,
    gst_amount: gstAmount,
    total_amount: totalAmount,
    payment_method: invoice.payment_method || 'UPI / Razorpay',
    payment_id: invoice.payment_id,
    order_id: invoice.order_id,
    payment_link_id: invoice.payment_link_id,
    customer_name: invoice.customer_name || 'Aaditech Solution Client',
    customer_email: invoice.customer_email || 'billing@aaditechs.in',
    customer_phone: invoice.customer_phone || '+91 22 4963 8603',
    status: invoice.status || 'Paid',
    hsn_code: invoice.hsn_code || '998314',
    pdf_url: invoice.pdf_url,
    created_at: now.toISOString(),
  };

  try {
    const db = await getDbPool();
    if (db) {
      await db.query(
        `INSERT INTO invoices (
          id, company_id, date, plan, amount, gst_amount, total_amount,
          payment_method, payment_id, order_id, payment_link_id,
          customer_name, customer_email, customer_phone, status, hsn_code, pdf_url
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          newInvoice.id,
          newInvoice.company_id,
          newInvoice.date,
          newInvoice.plan,
          newInvoice.amount,
          newInvoice.gst_amount,
          newInvoice.total_amount,
          newInvoice.payment_method,
          newInvoice.payment_id || null,
          newInvoice.order_id || null,
          newInvoice.payment_link_id || null,
          newInvoice.customer_name || null,
          newInvoice.customer_email || null,
          newInvoice.customer_phone || null,
          newInvoice.status,
          newInvoice.hsn_code || '998314',
          newInvoice.pdf_url || null,
        ]
      );
      const confirmed = await getInvoiceById(newInvoice.id);
      if (!confirmed || confirmed.company_id !== newInvoice.company_id) throw new Error('INVOICE_WRITE_NOT_CONFIRMED');
      return confirmed;
    }
  } catch (err: any) {
    handleDbError('createInvoice', err);
    throw err;
  }

  assertNotProductionFallback('createInvoice');
  // Update in-memory store
  const existingIdx = inMemoryInvoices.findIndex((inv) => inv.id === newInvoice.id);
  if (existingIdx >= 0) {
    throw new Error('INVOICE_ID_CONFLICT');
  } else {
    inMemoryInvoices.unshift(newInvoice);
  }

  return newInvoice;
}

export async function getSubscriptionByCompany(companyId: string): Promise<DbSubscription | null> {
  try {
    const db = await getDbPool();
    if (db) {
      const [rows]: any = await db.query(
        'SELECT * FROM subscriptions WHERE company_id = ? LIMIT 1',
        [companyId]
      );
      if (rows && rows.length > 0) {
        const r = rows[0];
        return {
          ...r,
          amount: Number(r.amount),
          current_period_start: r.current_period_start instanceof Date ? r.current_period_start.toISOString() : String(r.current_period_start),
          current_period_end: r.current_period_end instanceof Date ? r.current_period_end.toISOString() : String(r.current_period_end),
          created_at: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
          updated_at: r.updated_at instanceof Date ? r.updated_at.toISOString() : String(r.updated_at),
        };
      }
      return null;
    }
  } catch (err: any) {
    handleDbError('getSubscriptionByCompany', err);
  }

  assertNotProductionFallback('getSubscriptionByCompany');
  const found = inMemorySubscriptions.find((sub) => sub.company_id === companyId);
  return found || null;
}

export async function upsertSubscription(
  sub: Partial<DbSubscription> & { company_id: string; plan_id: string }
): Promise<DbSubscription> {
  const now = new Date();
  const nextMonth = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  const subId = sub.id || `sub_${sub.company_id}_${sub.plan_id}`;

  const planNames: Record<string, string> = {
    starter: 'Starter Tier',
    growth: 'Growth Tier',
    pro: 'Pro Automation Tier',
    agency: 'Agency Multi-Client',
  };
  const planPrices: Record<string, number> = {
    starter: 499,
    growth: 799,
    pro: 1499,
    agency: 4999,
  };

  const updatedSub: DbSubscription = {
    id: subId,
    company_id: sub.company_id,
    plan_id: sub.plan_id,
    plan_name: sub.plan_name || planNames[sub.plan_id] || 'Custom Plan',
    status: sub.status || 'active',
    amount: sub.amount !== undefined ? Number(sub.amount) : (planPrices[sub.plan_id] || 799),
    billing_cycle: sub.billing_cycle || 'monthly',
    current_period_start: sub.current_period_start || now.toISOString(),
    current_period_end: sub.current_period_end || nextMonth.toISOString(),
    razorpay_subscription_id: sub.razorpay_subscription_id,
    created_at: now.toISOString(),
    updated_at: now.toISOString(),
  };

  try {
    const db = await getDbPool();
    if (db) {
      await db.query(
        `INSERT INTO subscriptions (
          id, company_id, plan_id, plan_name, status, amount,
          billing_cycle, current_period_start, current_period_end, razorpay_subscription_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          plan_id = VALUES(plan_id),
          plan_name = VALUES(plan_name),
          status = VALUES(status),
          amount = VALUES(amount),
          billing_cycle = VALUES(billing_cycle),
          current_period_start = VALUES(current_period_start),
          current_period_end = VALUES(current_period_end),
          razorpay_subscription_id = VALUES(razorpay_subscription_id)`,
        [
          updatedSub.id,
          updatedSub.company_id,
          updatedSub.plan_id,
          updatedSub.plan_name,
          updatedSub.status,
          updatedSub.amount,
          updatedSub.billing_cycle,
          new Date(updatedSub.current_period_start),
          new Date(updatedSub.current_period_end),
          updatedSub.razorpay_subscription_id || null,
        ]
      );
      const confirmed = await getSubscriptionByCompany(updatedSub.company_id);
      if (!confirmed) throw new Error('SUBSCRIPTION_WRITE_NOT_CONFIRMED');
      return confirmed;
    }
  } catch (err: any) {
    handleDbError('upsertSubscription', err);
    throw err;
  }

  assertNotProductionFallback('upsertSubscription');
  const existingIdx = inMemorySubscriptions.findIndex((s) => s.company_id === updatedSub.company_id);
  if (existingIdx >= 0) {
    inMemorySubscriptions[existingIdx] = updatedSub;
  } else {
    inMemorySubscriptions.push(updatedSub);
  }

  return updatedSub;
}

// ---------------- CUSTOM DOMAINS & WEBSITE CONFIGURATION ---------------- //

export async function getCustomDomainsByCompany(companyId: string): Promise<DbCustomDomain[]> {
  try {
    const db = await getDbPool();
    if (db) {
      const [rows]: any = await db.query(
        'SELECT * FROM custom_domains WHERE company_id = ? ORDER BY created_at DESC',
        [companyId]
      );
      if (rows && Array.isArray(rows)) {
        return rows.map((r: any) => ({
          ...r,
          verified_at: r.verified_at instanceof Date ? r.verified_at.toISOString() : r.verified_at ? String(r.verified_at) : null,
          created_at: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
          updated_at: r.updated_at instanceof Date ? r.updated_at.toISOString() : String(r.updated_at),
        }));
      }
      return [];
    }
  } catch (err: any) {
    handleDbError('getCustomDomainsByCompany', err);
  }

  assertNotProductionFallback('getCustomDomainsByCompany');
  return inMemoryCustomDomains.filter((d) => d.company_id === companyId);
}

export async function getCustomDomainById(domainId: string): Promise<DbCustomDomain | null> {
  try {
    const db = await getDbPool();
    if (db) {
      const [rows]: any = await db.query(
        'SELECT * FROM custom_domains WHERE id = ? LIMIT 1',
        [domainId]
      );
      if (rows && rows.length > 0) {
        const r = rows[0];
        return {
          ...r,
          verified_at: r.verified_at instanceof Date ? r.verified_at.toISOString() : r.verified_at ? String(r.verified_at) : null,
          created_at: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
          updated_at: r.updated_at instanceof Date ? r.updated_at.toISOString() : String(r.updated_at),
        };
      }
      return null;
    }
  } catch (err: any) {
    handleDbError('getCustomDomainById', err);
    throw err;
  }

  assertNotProductionFallback('getCustomDomainById');
  return inMemoryCustomDomains.find((d) => d.id === domainId) || null;
}

export function normalizeRoutingHostname(rawHost?: string | null): string | null {
  if (!rawHost || typeof rawHost !== 'string') return null;
  const trimmed = rawHost.trim().toLowerCase();
  if (!trimmed) return null;
  // Strip protocol if caller passes an origin URL, then strip path/query/fragment and port.
  let host = trimmed.replace(/^https?:\/\//, '').split(/[/?#]/)[0];
  // Reject IPv6 bracket hosts or malformed strings containing whitespace/auth info.
  if (!host || host.includes('@') || host.includes('[') || /\s/.test(host)) return null;
  host = host.replace(/:\d+$/, '').replace(/\.$/, '');
  if (!host || host.length > 253) return null;
  const labels = host.split('.');
  if (labels.length < 2) return null;
  if (!labels.every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return null;
  if (!/[a-z]/.test(labels[labels.length - 1])) return null;
  return host;
}

export async function findCustomDomainByHost(host: string): Promise<DbCustomDomain | null> {
  const normalized = normalizeRoutingHostname(host);
  if (!normalized) return null;
  try {
    const db = await getDbPool();
    if (db) {
      const [rows]: any = await db.query(
        'SELECT * FROM custom_domains WHERE LOWER(domain) = ? LIMIT 2',
        [normalized]
      );
      if (!Array.isArray(rows) || rows.length !== 1) return null;
      const r = rows[0];
      return {
        ...r,
        verified_at: r.verified_at instanceof Date ? r.verified_at.toISOString() : r.verified_at ? String(r.verified_at) : null,
        created_at: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
        updated_at: r.updated_at instanceof Date ? r.updated_at.toISOString() : String(r.updated_at),
      };
    }
  } catch (err: any) {
    handleDbError('findCustomDomainByHost', err);
    throw err;
  }

  assertNotProductionFallback('findCustomDomainByHost');
  const matches = inMemoryCustomDomains.filter((d) => normalizeRoutingHostname(d.domain) === normalized);
  return matches.length === 1 ? { ...matches[0] } : null;
}

export async function findCompanyByWebsiteSubdomain(subdomain: string): Promise<DbCompany | null> {
  if (!subdomain || typeof subdomain !== 'string') return null;
  const normalized = subdomain.trim().toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(normalized)) return null;
  try {
    const db = await getDbPool();
    if (db) {
      const [rows]: any = await db.query(
        'SELECT company_id FROM website_configs WHERE LOWER(subdomain) = ? LIMIT 2',
        [normalized]
      );
      if (!Array.isArray(rows) || rows.length !== 1 || !rows[0]?.company_id) return null;
      return getCompanyById(String(rows[0].company_id));
    }
  } catch (err: any) {
    handleDbError('findCompanyByWebsiteSubdomain', err);
    throw err;
  }

  assertNotProductionFallback('findCompanyByWebsiteSubdomain');
  const matches = inMemoryWebsiteConfigs.filter((c) => (c.subdomain || '').trim().toLowerCase() === normalized);
  if (matches.length !== 1) return null;
  return getCompanyById(matches[0].company_id);
}

export async function createCustomDomain(
  data: Partial<DbCustomDomain> & { company_id: string; domain: string }
): Promise<DbCustomDomain> {
  const cleanDomain = typeof data.domain === 'string'
    ? data.domain.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, '').replace(/\.$/, '')
    : '';
  const labels = cleanDomain.split('.');
  if (cleanDomain.length > 253 || labels.length < 2 ||
      !labels.every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ||
      !/[a-z]/.test(labels[labels.length - 1])) {
    throw Object.assign(new Error('INVALID_CUSTOM_DOMAIN'), { statusCode: 400 });
  }
  const domainConflict = () => Object.assign(new Error('CUSTOM_DOMAIN_ALREADY_REGISTERED'), { statusCode: 409 });
  const id = data.id || `dom_${crypto.randomUUID().replace(/-/g, '')}`;
  const now = new Date().toISOString();
  const txtRecord = `bga-site-verification=${crypto.randomUUID().replace(/-/g, '')}`;

  const newDomain: DbCustomDomain = {
    id,
    company_id: data.company_id,
    domain: cleanDomain,
    status: data.status || 'pending_verification',
    ssl_status: data.ssl_status || 'provisioning',
    cname_target: data.cname_target || 'cname.bga.aaditechs.in',
    a_record_target: data.a_record_target || '77.37.54.108',
    dns_txt_record: data.dns_txt_record || txtRecord,
    verified_at: data.verified_at || null,
    created_at: now,
    updated_at: now,
  };

  try {
    const db = await getDbPool();
    if (db) {
      await db.query(
        `INSERT INTO custom_domains (
          id, company_id, domain, status, ssl_status, cname_target,
          a_record_target, dns_txt_record, verified_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
`,
        [
          newDomain.id,
          newDomain.company_id,
          newDomain.domain,
          newDomain.status,
          newDomain.ssl_status,
          newDomain.cname_target,
          newDomain.a_record_target,
          newDomain.dns_txt_record,
          newDomain.verified_at ? new Date(newDomain.verified_at) : null,
        ]
      );
      return newDomain;
    }
  } catch (err: any) {
    if (err?.code === 'ER_DUP_ENTRY') {
      const db = await getDbPool();
      if (!db) throw err;
      const [rows]: any = await db.query(
        'SELECT id, company_id FROM custom_domains WHERE domain = ? LIMIT 2', [newDomain.domain]);
      if (rows.length > 1 || (rows.length === 1 && rows[0].company_id !== newDomain.company_id)) {
        throw domainConflict();
      }
      if (rows.length === 1) {
        const existing = await getCustomDomainById(rows[0].id);
        if (existing?.company_id === newDomain.company_id && existing.domain === newDomain.domain) return existing;
      }
    }
    handleDbError('createCustomDomain', err);
    throw err;
  }

  assertNotProductionFallback('createCustomDomain');
  const existing = inMemoryCustomDomains.find(d => d.domain.toLowerCase().replace(/\.$/, '') === newDomain.domain);
  if (existing && existing.company_id !== newDomain.company_id) throw domainConflict();
  if (existing) return { ...existing };
  if (inMemoryCustomDomains.some(d => d.id === newDomain.id)) throw new Error('CUSTOM_DOMAIN_ID_CONFLICT');
  inMemoryCustomDomains.push(newDomain);

  return newDomain;
}

export const getCompanyLeads = getAllLeads;
export const getInvoices = getInvoicesByCompany;
export const getSubscription = getSubscriptionByCompany;
export const getCustomDomain = getCustomDomainsByCompany;
export const getCustomDomains = getCustomDomainsByCompany;

export async function updateCustomDomainStatus(
  domainId: string,
  status: 'active' | 'pending_verification' | 'failed',
  sslStatus: 'active' | 'provisioning' | 'expired' = 'provisioning',
  companyId?: string
): Promise<DbCustomDomain | null> {
  const verifiedAt = status === 'active' ? new Date().toISOString() : null;
  try {
    const db = await getDbPool();
    if (db) {
      const scope = companyId === undefined ? '' : ' AND company_id = ?';
      const [write] = await db.query<mysql.ResultSetHeader>(
        `UPDATE custom_domains SET status = ?, ssl_status = ?, verified_at = ? WHERE id = ?${scope}`,
        [status, sslStatus, verifiedAt ? new Date(verifiedAt) : null, domainId, ...(companyId === undefined ? [] : [companyId])]
      );
      if (write.affectedRows !== 1) return null;
      const saved = await getCustomDomainById(domainId);
      return saved && (companyId === undefined || saved.company_id === companyId) ? saved : null;
    }
  } catch (err: any) {
    handleDbError('updateCustomDomainStatus', err);
    throw err;
  }

  assertNotProductionFallback('updateCustomDomainStatus');
  const found = inMemoryCustomDomains.find((d) => d.id === domainId && (companyId === undefined || d.company_id === companyId));
  if (found) {
    found.status = status;
    found.ssl_status = sslStatus;
    found.verified_at = verifiedAt;
    found.updated_at = new Date().toISOString();
    return { ...found };
  }
  return null;
}

export async function deleteCustomDomain(domainId: string, companyId?: string): Promise<boolean> {
  try {
    const db = await getDbPool();
    if (db) {
      const scope = companyId === undefined ? '' : ' AND company_id = ?';
      const [write] = await db.query<mysql.ResultSetHeader>(
        `DELETE FROM custom_domains WHERE id = ?${scope}`,
        [domainId, ...(companyId === undefined ? [] : [companyId])]);
      return write.affectedRows === 1;
    }
  } catch (err: any) {
    handleDbError('deleteCustomDomain', err);
    throw err;
  }

  assertNotProductionFallback('deleteCustomDomain');
  const idx = inMemoryCustomDomains.findIndex((d) => d.id === domainId && (companyId === undefined || d.company_id === companyId));
  if (idx >= 0) {
    inMemoryCustomDomains.splice(idx, 1);
    return true;
  }
  return false;
}

export async function getWebsiteConfigByCompany(companyId: string): Promise<DbWebsiteConfig | null> {
  try {
    const db = await getDbPool();
    if (db) {
      const [rows]: any = await db.query(
        'SELECT * FROM website_configs WHERE company_id = ? LIMIT 1',
        [companyId]
      );
      if (rows && rows.length > 0) {
        const r = rows[0];
        return {
          ...r,
          enable_whatsapp_cta: Boolean(r.enable_whatsapp_cta),
          enable_direct_call_cta: Boolean(r.enable_direct_call_cta),
          enable_inquiry_form: Boolean(r.enable_inquiry_form),
          created_at: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
          updated_at: r.updated_at instanceof Date ? r.updated_at.toISOString() : String(r.updated_at),
        };
      }
      return null;
    }
  } catch (err: any) {
    handleDbError('getWebsiteConfigByCompany', err);
    throw err;
  }

  assertNotProductionFallback('getWebsiteConfigByCompany');
  return inMemoryWebsiteConfigs.find((c) => c.company_id === companyId) || null;
}

export async function upsertWebsiteConfig(
  data: Partial<DbWebsiteConfig> & { company_id: string }
): Promise<DbWebsiteConfig> {
  const id = `web_${crypto.randomUUID().replace(/-/g, '')}`;
  const now = new Date().toISOString();

  const updatedConfig: DbWebsiteConfig = {
    id,
    company_id: data.company_id,
    subdomain: data.subdomain ?? data.company_id.replace(/^comp_/, ''),
    primary_color: data.primary_color ?? '#4f46e5',
    secondary_color: data.secondary_color ?? '#06b6d4',
    tagline: data.tagline ?? '',
    hero_title: data.hero_title ?? 'Official Services Hub',
    hero_subtitle: data.hero_subtitle ?? '',
    meta_description: data.meta_description ?? 'Official storefront and local SEO hub.',
    keywords: data.keywords ?? '',
    google_analytics_id: data.google_analytics_id,
    custom_header_html: data.custom_header_html,
    enable_whatsapp_cta: data.enable_whatsapp_cta !== undefined ? data.enable_whatsapp_cta : true,
    enable_direct_call_cta: data.enable_direct_call_cta !== undefined ? data.enable_direct_call_cta : true,
    enable_inquiry_form: data.enable_inquiry_form !== undefined ? data.enable_inquiry_form : true,
    pages_json: data.pages_json,
    created_at: now,
    updated_at: now,
  };

  try {
    const db = await getDbPool();
    if (db) {
      // Only supplied editable fields are replaced; row identity and unrelated settings survive.
      const editable = ['subdomain', 'primary_color', 'secondary_color', 'tagline', 'hero_title',
        'hero_subtitle', 'meta_description', 'keywords', 'google_analytics_id', 'custom_header_html',
        'enable_whatsapp_cta', 'enable_direct_call_cta', 'enable_inquiry_form', 'pages_json'] as const;
      const updates = editable.filter(key => data[key] !== undefined)
        .map(key => `${key} = VALUES(${key})`);
      await db.query(
        `INSERT INTO website_configs (
          id, company_id, subdomain, primary_color, secondary_color,
          tagline, hero_title, hero_subtitle, meta_description, keywords,
          google_analytics_id, custom_header_html, enable_whatsapp_cta,
          enable_direct_call_cta, enable_inquiry_form, pages_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE ${updates.length ? updates.join(', ') : 'company_id = company_id'}`,
        [
          updatedConfig.id,
          updatedConfig.company_id,
          updatedConfig.subdomain,
          updatedConfig.primary_color,
          updatedConfig.secondary_color,
          updatedConfig.tagline ?? null,
          updatedConfig.hero_title ?? null,
          updatedConfig.hero_subtitle ?? null,
          updatedConfig.meta_description ?? null,
          updatedConfig.keywords ?? null,
          updatedConfig.google_analytics_id ?? null,
          updatedConfig.custom_header_html ?? null,
          updatedConfig.enable_whatsapp_cta ? 1 : 0,
          updatedConfig.enable_direct_call_cta ? 1 : 0,
          updatedConfig.enable_inquiry_form ? 1 : 0,
          updatedConfig.pages_json ?? null,
        ]
      );
      const persisted = await getWebsiteConfigByCompany(data.company_id);
      if (!persisted) throw new Error('WEBSITE_CONFIG_WRITE_NOT_CONFIRMED');
      return persisted;
    }
  } catch (err: any) {
    handleDbError('upsertWebsiteConfig', err);
    throw err;
  }

  assertNotProductionFallback('upsertWebsiteConfig');
  const existingIdx = inMemoryWebsiteConfigs.findIndex((c) => c.company_id === updatedConfig.company_id);
  if (existingIdx >= 0) {
    const existing = inMemoryWebsiteConfigs[existingIdx];
    const patch = Object.fromEntries(Object.entries(data).filter(([key, value]) =>
      value !== undefined && !['id', 'company_id', 'created_at', 'updated_at'].includes(key)));
    const merged = { ...existing, ...patch, updated_at: now };
    inMemoryWebsiteConfigs[existingIdx] = merged;
    return { ...merged };
  } else {
    inMemoryWebsiteConfigs.push(updatedConfig);
  }

  return { ...updatedConfig };
}

// ---------------- LOCAL SEO RANK OBSERVATIONS & HISTORICAL PERSISTENCE ---------------- //

export async function saveRankObservations(
  observationsOrCompanyId: DbRankObservation[] | string,
  keywordParam?: string,
  observationsParam?: any[]
): Promise<void> {
  let rawList: any[] = [];
  let companyIdFallback = '';
  let keywordFallback = '';

  if (typeof observationsOrCompanyId === 'string') {
    companyIdFallback = observationsOrCompanyId;
    keywordFallback = keywordParam || '';
    rawList = Array.isArray(observationsParam) ? observationsParam : [];
  } else if (Array.isArray(observationsOrCompanyId)) {
    rawList = observationsOrCompanyId;
  }

  if (!rawList || rawList.length === 0) return;

  const batchTimestamp = rawList[0]?.timestamp || new Date().toISOString();
  const normalizeTimestamp = (value: unknown): string => {
    if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) {
      throw new Error('SEO_INVALID_OBSERVATION_TIMESTAMP');
    }
    return new Date(value).toISOString();
  };
  const observations: DbRankObservation[] = rawList.map((obs: any) => ({
    id: obs.id || `obs_${crypto.randomUUID().slice(0, 10)}`,
    company_id: obs.company_id || obs.companyId || companyIdFallback,
    keyword: obs.keyword || keywordFallback,
    target_place_id: typeof (obs.target_place_id ?? obs.targetPlaceId) === 'string'
      ? (obs.target_place_id ?? obs.targetPlaceId).trim() || null : null,
    latitude: Number(obs.latitude ?? obs.lat ?? 0),
    longitude: Number(obs.longitude ?? obs.lng ?? 0),
    grid_index: Number(obs.grid_index ?? obs.gridIndex ?? 0),
    grid_label: obs.grid_label || obs.gridLabel || null,
    timestamp: normalizeTimestamp(obs.timestamp ?? batchTimestamp),
    provider: obs.provider || 'dataforseo',
    position: typeof obs.position === 'number' ? obs.position : null,
    status: obs.status || 'LIVE',
    source_evidence: obs.source_evidence || obs.sourceEvidence || null,
    top_competitors_json: obs.top_competitors_json || (obs.topCompetitors ? JSON.stringify(obs.topCompetitors) : null),
  }));

  try {
    const db = await getDbPool();
    if (db) {
      const values = observations.map((obs) => [
        obs.id,
        obs.company_id,
        obs.keyword,
        obs.target_place_id ?? null,
        obs.latitude,
        obs.longitude,
        obs.grid_index,
        obs.grid_label || null,
        new Date(obs.timestamp),
        obs.provider,
        obs.position,
        obs.status,
        obs.source_evidence || null,
        obs.top_competitors_json || null,
      ]);

      await db.query(
        `INSERT INTO rank_observations (
          id, company_id, keyword, target_place_id, latitude, longitude,
          grid_index, grid_label, timestamp, provider,
          position, status, source_evidence, top_competitors_json
        ) VALUES ?`,
        [values]
      );
      return;
    }
  } catch (err: any) {
    handleDbError('saveRankObservations', err);
    throw err;
  }

  assertNotProductionFallback('saveRankObservations');
  // Always keep in-memory backup
  for (const obs of observations) {
    inMemoryRankObservations.unshift(obs);
  }
}

/**
 * Commit a rank scan and its dashboard record together, without replacing unrelated tenant data.
 * The expected keyword snapshot and tracked Place ID fence late scans.
 */
export async function persistRankScanSnapshot(
  companyId: string,
  keyword: string,
  targetPlaceId: string | null,
  expectedSnapshot: string | null,
  observations: DbRankObservation[],
  patch: Record<string, unknown>,
  lease?: ScanJobLease
): Promise<DbCompanyData | null> {
  const key = keyword.trim().toLowerCase();
  if (!key || !observations.length) throw new Error('SEO_EMPTY_SCAN');
  if (lease?.outcome?.succeeded && !observations.some(row => ['LIVE', 'VERIFIED'].includes(row.status))) {
    throw new Error('SCAN_JOB_SUCCESS_REQUIRES_VERIFIED_OBSERVATION');
  }
  const timestamp = observations[0].timestamp;
  if (observations.some((row) => ['LIVE', 'VERIFIED'].includes(row.status)) && !targetPlaceId) {
    throw new Error('SEO_TARGET_PLACE_ID_REQUIRED');
  }
  const provider = observations[0].provider;
  const center = observations.find((row) => row.grid_index === 4);
  const seen = new Set<number>();
  const ids = new Set<string>();
  for (const row of observations) {
    if (row.company_id !== companyId || row.keyword.trim().toLowerCase() !== key ||
        (row.target_place_id ?? null) !== targetPlaceId || row.timestamp !== timestamp ||
        row.provider !== provider || !Number.isFinite(Date.parse(row.timestamp)) ||
        !Number.isInteger(row.grid_index) || row.grid_index < 0 || row.grid_index > 8 ||
        seen.has(row.grid_index) || !row.id || ids.has(row.id) ||
        !Number.isFinite(row.latitude) || Math.abs(row.latitude) > 90 ||
        !Number.isFinite(row.longitude) || Math.abs(row.longitude) > 180 ||
        !['LIVE', 'VERIFIED', 'FAILED', 'UNAVAILABLE'].includes(row.status) ||
        (row.position !== null && (!Number.isSafeInteger(row.position) || row.position <= 0 ||
          !targetPlaceId || !['LIVE', 'VERIFIED'].includes(row.status)))) {
      throw new Error('SEO_INVALID_OBSERVATION_SCOPE');
    }
    seen.add(row.grid_index);
    ids.add(row.id);
  }
  const rank = center && ['LIVE', 'VERIFIED'].includes(center.status) ? center.position : null;
  const blankPayload = (): DbCompanyData => ({
    company_id: companyId, growth_score: null, audit_items: [], reviews: [], keywords: [],
    competitors: [], posts: [], campaigns: [], autonomous_actions: [],
  });
  const merge = (payload: DbCompanyData | null, previous: DbRankObservation | null): DbCompanyData | null => {
    const base = payload || blankPayload();
    const keywords = Array.isArray(base.keywords) ? [...base.keywords] : [];
    const index = keywords.findIndex((k) => typeof k?.keyword === 'string' && k.keyword.trim().toLowerCase() === key);
    const existing = index >= 0 ? keywords[index] : null;
    if ((existing ? JSON.stringify(existing) : null) !== expectedSnapshot) return null;
    const oldTime = Date.parse(existing?.lastScannedAt || '');
    if (Number.isFinite(oldTime) && Date.parse(timestamp) < oldTime) return null;
    const previousPosition = previous?.position == null ? null : Number(previous.position);
    const previousRank = center && previous && targetPlaceId &&
      previous.target_place_id === targetPlaceId && previous.provider === center.provider &&
      ['LIVE', 'VERIFIED'].includes(previous.status) &&
      Math.abs(Number(previous.latitude) - center.latitude) < 0.000001 &&
      Math.abs(Number(previous.longitude) - center.longitude) < 0.000001 &&
      Date.parse(previous.timestamp) < Date.parse(timestamp) &&
      previousPosition !== null && Number.isSafeInteger(previousPosition) && previousPosition > 0
      ? previousPosition : null;
    const entry = {
      ...existing, ...patch, id: existing?.id || `kw_${crypto.randomUUID().replace(/-/g, '')}`,
      keyword: keyword.trim(), rank, previousRank,
      diff: rank !== null && previousRank !== null ? previousRank - rank : null,
      targetPlaceId, provider, lastScannedAt: timestamp,
    };
    if (index >= 0) keywords[index] = entry;
    else keywords.unshift(entry);
    return { ...base, keywords };
  };
  const values = observations.map((row) => [
    row.id, companyId, keyword.trim(), targetPlaceId, row.latitude, row.longitude,
    row.grid_index, row.grid_label ?? null, new Date(timestamp), provider,
    row.position, row.status, row.source_evidence ?? null, row.top_competitors_json ?? null,
  ]);
  const db = await getDbPool();
  if (db) {
    const connection = await db.getConnection();
    try {
      await connection.beginTransaction();
      const finishedJob = await lockScanJobLease(connection, companyId, 'seo_scan', lease);
      const [companies]: any = await connection.query(
        'SELECT google_place_id FROM companies WHERE id = ? LIMIT 1 FOR UPDATE', [companyId]);
      if (!companies.length || (companies[0].google_place_id?.trim() || null) !== targetPlaceId) {
        await connection.rollback();
        return null;
      }
      await connection.query(
        'INSERT INTO company_profiles_data (company_id, data_payload) VALUES (?, ?) ON DUPLICATE KEY UPDATE company_id = company_id',
        [companyId, JSON.stringify(blankPayload())]);
      const [rows]: any = await connection.query(
        'SELECT data_payload FROM company_profiles_data WHERE company_id = ? LIMIT 1 FOR UPDATE', [companyId]);
      const [previousRows]: any = await connection.query(
        `SELECT * FROM rank_observations WHERE company_id = ? AND keyword = ? AND grid_index = 4
         AND timestamp = (SELECT MAX(timestamp) FROM rank_observations WHERE company_id = ? AND keyword = ?)`,
        [companyId, keyword.trim(), companyId, keyword.trim()]);
      const previous = previousRows.length === 1 ? {
        ...previousRows[0], timestamp: previousRows[0].timestamp instanceof Date
          ? previousRows[0].timestamp.toISOString() : String(previousRows[0].timestamp),
      } : null;
      const updated = merge(JSON.parse(rows[0].data_payload), previous);
      if (!updated) {
        await connection.rollback();
        return null;
      }
      await connection.query(
        `INSERT INTO rank_observations (id, company_id, keyword, target_place_id, latitude, longitude,
          grid_index, grid_label, timestamp, provider, position, status, source_evidence, top_competitors_json) VALUES ?`,
        [values]);
      await connection.query('UPDATE company_profiles_data SET data_payload = ? WHERE company_id = ?',
        [JSON.stringify(updated), companyId]);
      if (finishedJob) await writeJobTransition(connection, finishedJob);
      await connection.commit();
      return updated;
    } catch (err: any) {
      try { await connection.rollback(); } catch {}
      handleDbError('persistRankScanSnapshot', err);
      throw err;
    } finally {
      connection.release();
    }
  }
  assertNotProductionFallback('persistRankScanSnapshot');
  const finishedJob = assertMemoryScanLease(companyId, 'seo_scan', lease);
  const company = inMemoryCompanies.find((c) => c.id === companyId);
  if (!company || (company.google_place_id?.trim() || null) !== targetPlaceId) return null;
  const history = inMemoryRankObservations.filter((row) => row.company_id === companyId && row.keyword.trim().toLowerCase() === key);
  const latest = history.map((row) => row.timestamp).sort().pop();
  const previousRows = history.filter((row) => row.timestamp === latest && row.grid_index === 4);
  const updated = merge(inMemoryCompanyData[companyId] || null, previousRows.length === 1 ? previousRows[0] : null);
  if (!updated) return null;
  if (inMemoryRankObservations.some((row) => ids.has(row.id))) throw new Error('SEO_DUPLICATE_OBSERVATION');
  inMemoryRankObservations.unshift(...observations);
  inMemoryCompanyData[companyId] = updated;
  applyMemoryJobTransition(finishedJob);
  return updated;
}

function decodeRankObservation(row: any): DbRankObservation {
  return {
    id: row.id, company_id: row.company_id, keyword: row.keyword,
    target_place_id: row.target_place_id ?? null,
    latitude: Number(row.latitude), longitude: Number(row.longitude),
    grid_index: Number(row.grid_index), grid_label: row.grid_label,
    timestamp: row.timestamp instanceof Date ? row.timestamp.toISOString() : String(row.timestamp),
    provider: row.provider, position: row.position == null ? null : Number(row.position),
    status: row.status, source_evidence: row.source_evidence,
    top_competitors_json: row.top_competitors_json,
  };
}

export async function getLatestKeywordObservations(
  companyId: string,
  keyword?: string
): Promise<DbRankObservation[]> {
  const db = await getDbPool();
  if (db) {
    try {
      // Return only the latest scan timestamp for each keyword; never backfill
      // missing grid nodes from an older scan. A single query avoids read races.
      const keywordClause = keyword !== undefined ? ' AND keyword = ?' : '';
      const params = keyword !== undefined ? [companyId, keyword, companyId] : [companyId, companyId];
      const [rows]: any = await db.query(
        `SELECT ro.* FROM rank_observations ro
         INNER JOIN (
           SELECT keyword, MAX(timestamp) AS max_time FROM rank_observations
           WHERE company_id = ?${keywordClause} GROUP BY keyword
         ) latest ON ro.keyword = latest.keyword AND ro.timestamp = latest.max_time
         WHERE ro.company_id = ?
         ORDER BY ro.keyword ASC, ro.grid_index ASC, ro.id ASC`,
        params
      );
      return rows.map(decodeRankObservation);
    } catch (err: any) {
      handleDbError('getLatestKeywordObservations', err);
      throw err;
    }
  }
  assertNotProductionFallback('getLatestKeywordObservations');
  const matching = inMemoryRankObservations.filter(row => row.company_id === companyId &&
    (keyword === undefined || row.keyword.toLowerCase() === keyword.toLowerCase()));
  const latest = new Map<string, number>();
  for (const row of matching) {
    const time = Date.parse(row.timestamp);
    if (!Number.isFinite(time)) continue;
    const key = row.keyword.toLowerCase();
    if (!latest.has(key) || time > latest.get(key)!) latest.set(key, time);
  }
  return matching.filter(row => Date.parse(row.timestamp) === latest.get(row.keyword.toLowerCase()))
    .sort((a, b) => a.keyword.localeCompare(b.keyword) || a.grid_index - b.grid_index || a.id.localeCompare(b.id))
    .map(decodeRankObservation);
}

export async function getKeywordObservationHistory(
  companyId: string,
  keyword: string,
  limit = 50
): Promise<DbRankObservation[]> {
  const boundedLimit = Number.isSafeInteger(limit) && limit > 0 ? Math.min(limit, 500) : 50;
  const db = await getDbPool();
  if (db) {
    try {
      const [rows]: any = await db.query(
        `SELECT * FROM rank_observations WHERE company_id = ? AND keyword = ?
         ORDER BY timestamp DESC, grid_index ASC, id ASC LIMIT ?`,
        [companyId, keyword, boundedLimit]
      );
      return rows.map(decodeRankObservation);
    } catch (err: any) {
      handleDbError('getKeywordObservationHistory', err);
      throw err;
    }
  }
  assertNotProductionFallback('getKeywordObservationHistory');
  return inMemoryRankObservations
    .filter(row => row.company_id === companyId && row.keyword.toLowerCase() === keyword.toLowerCase())
    .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp) || a.grid_index - b.grid_index || a.id.localeCompare(b.id))
    .slice(0, boundedLimit).map(decodeRankObservation);
}

export async function calculateHistoricalTrend(
  companyId: string,
  keyword: string,
  currentRank: number | null,
  currentCenter?: { provider: string; latitude: number; longitude: number; id: string; targetPlaceId?: string | null }
): Promise<{ previousRank: number | null; diff: number | null; historyCount: number }> {
  const summarize = (previous: any, historyCount: number) => {
    const position = previous?.position == null ? null : Number(previous.position);
    const previousRank = previous && Number(previous.grid_index) === 4 &&
      (previous.status === 'LIVE' || previous.status === 'VERIFIED') &&
      Number.isSafeInteger(position) && position! > 0 &&
      Boolean(currentCenter?.targetPlaceId) && previous.target_place_id === currentCenter?.targetPlaceId &&
      (currentCenter && (previous.provider === currentCenter.provider &&
        Math.abs(Number(previous.latitude) - currentCenter.latitude) < 0.000001 &&
        Math.abs(Number(previous.longitude) - currentCenter.longitude) < 0.000001))
      ? position : null;
    return {
      previousRank,
      diff: previousRank !== null && currentRank !== null &&
        Number.isSafeInteger(currentRank) && currentRank > 0 ? previousRank - currentRank : null,
      historyCount,
    };
  };

  try {
    const db = await getDbPool();
    if (db) {
      const [timeRows]: any = await db.query(
        `SELECT DISTINCT timestamp FROM rank_observations
         WHERE company_id = ? AND keyword = ?
         ${currentCenter ? 'AND timestamp <= (SELECT timestamp FROM rank_observations WHERE id = ? AND company_id = ? AND keyword = ?)' : ''}
         ORDER BY timestamp DESC LIMIT 5`,
        currentCenter ? [companyId, keyword, currentCenter.id, companyId, keyword] : [companyId, keyword]
      );
      if (timeRows.length < 2) return summarize(null, timeRows.length);
      const [prevRows]: any = await db.query(
        `SELECT position, grid_index, status, provider, latitude, longitude, target_place_id FROM rank_observations
         WHERE company_id = ? AND keyword = ? AND timestamp = ? AND grid_index = 4`,
        [companyId, keyword, timeRows[1].timestamp]
      );
      // Ambiguous duplicate center observations must not produce a trend.
      return summarize(prevRows.length === 1 ? prevRows[0] : null, timeRows.length);
    }
  } catch (err: any) {
    handleDbError('calculateHistoricalTrend', err);
  }

  assertNotProductionFallback('calculateHistoricalTrend');
  const matching = inMemoryRankObservations.filter(
    (o) => o.company_id === companyId && o.keyword.toLowerCase() === keyword.toLowerCase()
  );
  const current = currentCenter ? matching.find((o) => o.id === currentCenter.id) : undefined;
  if (currentCenter && !current) return summarize(null, 0);
  const timestamps = Array.from(new Set(matching
    .filter((o) => !current || o.timestamp <= current.timestamp)
    .map((o) => o.timestamp))).sort((a, b) => b.localeCompare(a));
  const previous = matching.filter((o) => o.timestamp === timestamps[1] && o.grid_index === 4);
  return summarize(previous.length === 1 ? previous[0] : null, timestamps.length);
}

// ---------------- COMPETITOR OBSERVATIONS & HISTORICAL PERSISTENCE ---------------- //

const COMPETITOR_OBSERVATION_INSERT_SQL = `INSERT INTO competitor_observations 
         (id, company_id, competitor_id, name, place_id, address, rating, reviews_count, photos_count, posts_per_week, rank_position, provider, timestamp, status, raw_payload)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

function competitorObservationValues(obs: DbCompetitorObservation) {
  return [
          obs.id,
          obs.company_id,
          obs.competitor_id,
          obs.name,
          obs.place_id || null,
          obs.address || null,
          obs.rating !== null && obs.rating !== undefined ? Number(obs.rating) : null,
          obs.reviews_count !== null && obs.reviews_count !== undefined ? Number(obs.reviews_count) : null,
          obs.photos_count !== null && obs.photos_count !== undefined ? Number(obs.photos_count) : null,
          obs.posts_per_week !== null && obs.posts_per_week !== undefined ? Number(obs.posts_per_week) : null,
          obs.rank_position !== null && obs.rank_position !== undefined ? Number(obs.rank_position) : null,
          obs.provider,
          obs.timestamp ? new Date(obs.timestamp) : new Date(),
          obs.status,
          obs.raw_payload || null,
        ];
}

export async function saveCompetitorObservation(obs: DbCompetitorObservation): Promise<void> {
  try {
    const db = await getDbPool();
    if (db) {
      await db.query(
        COMPETITOR_OBSERVATION_INSERT_SQL + `\n         ON DUPLICATE KEY UPDATE 
           name = VALUES(name),
           place_id = VALUES(place_id),
           address = VALUES(address),
           rating = VALUES(rating),
           reviews_count = VALUES(reviews_count),
           photos_count = VALUES(photos_count),
           posts_per_week = VALUES(posts_per_week),
           rank_position = VALUES(rank_position),
           provider = VALUES(provider),
           status = VALUES(status),
           raw_payload = VALUES(raw_payload)`,
        competitorObservationValues(obs)
      );
      return;
    }
  } catch (err: any) {
    handleDbError('saveCompetitorObservation', err);
  }

  assertNotProductionFallback('saveCompetitorObservation');
  // In-memory update
  const existingIdx = inMemoryCompetitorObservations.findIndex((o) => o.id === obs.id);
  if (existingIdx >= 0) {
    inMemoryCompetitorObservations[existingIdx] = { ...obs };
  } else {
    inMemoryCompetitorObservations.unshift({ ...obs });
  }
}

export async function saveCompetitorObservations(observations: DbCompetitorObservation[]): Promise<void> {
  if (!observations || observations.length === 0) return;
  for (const obs of observations) {
    await saveCompetitorObservation(obs);
  }
}

export async function getCompetitorObservationHistory(
  companyId: string,
  competitorId: string,
  limit = 50
): Promise<DbCompetitorObservation[]> {
  try {
    const db = await getDbPool();
    if (db) {
      const [rows]: any = await db.query(
        `SELECT * FROM competitor_observations 
         WHERE company_id = ? AND competitor_id = ? 
         ORDER BY timestamp DESC 
         LIMIT ?`,
        [companyId, competitorId, limit]
      );

      if (rows && rows.length > 0) {
        return rows.map((r: any) => ({
          id: r.id,
          company_id: r.company_id,
          competitor_id: r.competitor_id,
          name: r.name,
          place_id: r.place_id,
          address: r.address,
          rating: r.rating !== null ? Number(r.rating) : null,
          reviews_count: r.reviews_count !== null ? Number(r.reviews_count) : null,
          photos_count: r.photos_count !== null ? Number(r.photos_count) : null,
          posts_per_week: r.posts_per_week !== null ? Number(r.posts_per_week) : null,
          rank_position: r.rank_position !== null ? Number(r.rank_position) : null,
          provider: r.provider,
          timestamp: r.timestamp instanceof Date ? r.timestamp.toISOString() : String(r.timestamp),
          status: r.status,
          raw_payload: r.raw_payload,
        }));
      }
      return [];
    }
  } catch (err: any) {
    handleDbError('getCompetitorObservationHistory', err);
  }

  assertNotProductionFallback('getCompetitorObservationHistory');
  // In-memory fallback
  return inMemoryCompetitorObservations
    .filter((o) => o.company_id === companyId && o.competitor_id === competitorId)
    .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
    .slice(0, limit);
}

export async function getLatestCompetitorObservations(companyId: string): Promise<DbCompetitorObservation[]> {
  try {
    const db = await getDbPool();
    if (db) {
      const [rows]: any = await db.query(
        `SELECT co.* FROM competitor_observations co
         INNER JOIN (
           SELECT competitor_id, MAX(timestamp) AS max_timestamp
           FROM competitor_observations
           WHERE company_id = ?
           GROUP BY competitor_id
         ) latest ON co.competitor_id = latest.competitor_id AND co.timestamp = latest.max_timestamp
         WHERE co.company_id = ?`,
        [companyId, companyId]
      );

      if (rows && rows.length > 0) {
        return rows.map((r: any) => ({
          id: r.id,
          company_id: r.company_id,
          competitor_id: r.competitor_id,
          name: r.name,
          place_id: r.place_id,
          address: r.address,
          rating: r.rating !== null ? Number(r.rating) : null,
          reviews_count: r.reviews_count !== null ? Number(r.reviews_count) : null,
          photos_count: r.photos_count !== null ? Number(r.photos_count) : null,
          posts_per_week: r.posts_per_week !== null ? Number(r.posts_per_week) : null,
          rank_position: r.rank_position !== null ? Number(r.rank_position) : null,
          provider: r.provider,
          timestamp: r.timestamp instanceof Date ? r.timestamp.toISOString() : String(r.timestamp),
          status: r.status,
          raw_payload: r.raw_payload,
        }));
      }
      return [];
    }
  } catch (err: any) {
    handleDbError('getLatestCompetitorObservations', err);
  }

  assertNotProductionFallback('getLatestCompetitorObservations');
  // In-memory fallback
  const map = new Map<string, DbCompetitorObservation>();
  const matching = inMemoryCompetitorObservations
    .filter((o) => o.company_id === companyId)
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp));

  for (const obs of matching) {
    map.set(obs.competitor_id, obs);
  }
  return Array.from(map.values());
}

export async function getCompetitorHistoricalBaseline(
  companyId: string,
  competitorId: string
): Promise<{ latest: DbCompetitorObservation | null; current: DbCompetitorObservation | null; previous: DbCompetitorObservation | null }> {
  try {
    const history = await getCompetitorObservationHistory(companyId, competitorId, 5);
    if (history.length >= 2) {
      return {
        latest: history[0],
        current: history[0],
        previous: history[1],
      };
    } else if (history.length === 1) {
      return {
        latest: history[0],
        current: history[0],
        previous: null,
      };
    }
  } catch (err: any) {
    handleDbError('getCompetitorHistoricalBaseline', err);
  }

  assertNotProductionFallback('getCompetitorHistoricalBaseline');
  return {
    latest: null,
    current: null,
    previous: null,
  };
}

// ---------------- AUTONOMOUS GOVERNANCE & EXECUTION QUERIES ---------------- //

// Canonical subject identity for recommendation-cycle actions, including legacy payloads.
export function autonomousRecommendationSubject(type: string, payload: any): string | null {
  const value = type === 'review_reply' ? payload?.reviewId :
    type === 'send_whatsapp' ? payload?.leadId :
    type === 'publish_post' ? payload?.keyword :
    type === 'adjust_campaign' ? payload?.adCampaignId : null;
  if (typeof value !== 'string' || !value.trim()) return null;
  return type === 'publish_post' ? value.trim().toLowerCase() : value;
}

// Atomic creation: both records persist or neither does. The tenant row serializes
// concurrent recommendation-cycle writers, including those on different workers.
export async function createAutonomousRecommendationPair(
  input: Omit<DbAutonomousRecommendation, 'id' | 'created_at'>
): Promise<{ recommendation: DbAutonomousRecommendation; action: DbAutonomousAction } | null> {
  const companyId = input.company_id;
  const subject = autonomousRecommendationSubject(input.action_type, input.action_payload);
  if (!companyId || !subject || !Array.isArray(input.evidence_ids) || !input.evidence_ids.length ||
      input.status !== 'pending') throw new Error('INVALID_AUTONOMOUS_RECOMMENDATION');
  if ((input.risk !== 'low' || ['send_whatsapp', 'adjust_campaign'].includes(input.action_type)) &&
      input.approval_requirement !== 'required') throw new Error('AUTONOMOUS_APPROVAL_REQUIRED');
  const now = new Date().toISOString();
  const recommendation: DbAutonomousRecommendation = {
    ...input, id: 'rec_' + crypto.randomUUID().replace(/-/g, ''), created_at: now,
  };
  const action: DbAutonomousAction = {
    id: 'act_' + crypto.randomUUID().replace(/-/g, ''), company_id: companyId,
    recommendation_id: recommendation.id, action_type: recommendation.action_type,
    payload: recommendation.action_payload,
    source_evidence: { evidence_ids: recommendation.evidence_ids, source: recommendation.source,
      observation: recommendation.observation, timestamp: recommendation.timestamp },
    approval_status: recommendation.approval_requirement === 'auto' ? 'auto_approved' : 'pending_approval',
    execution_state: 'idle', verification_state: 'unverified', created_at: now,
  };
  const duplicate = (rows: any[]) => rows.some(r => r.company_id === companyId &&
    r.action_type === input.action_type && r.approval_status !== 'rejected' &&
    autonomousRecommendationSubject(r.action_type, typeof r.payload === 'string' ? JSON.parse(r.payload) : r.payload) === subject);
  const db = await getDbPool();
  if (db) {
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      const [companies]: any = await conn.query(
        'SELECT id, autopilot_enabled FROM companies WHERE id = ? FOR UPDATE', [companyId]);
      if (!Array.isArray(companies)) throw new Error('INVALID_AUTONOMOUS_COMPANY_QUERY');
      if (companies.length !== 1 || !companies[0].autopilot_enabled) { await conn.rollback(); return null; }
      // No UI pagination limit here: old or uncertain actions must still suppress duplicates.
      const [rows]: any = await conn.query(
        "SELECT company_id, action_type, approval_status, payload FROM autonomous_actions WHERE company_id = ? AND action_type = ? AND approval_status <> 'rejected' FOR UPDATE",
        [companyId, input.action_type]);
      if (!Array.isArray(rows)) throw new Error('INVALID_AUTONOMOUS_ACTION_QUERY');
      if (duplicate(rows)) { await conn.rollback(); return null; }
      const [recWrite] = await conn.query<mysql.ResultSetHeader>(
        'INSERT INTO autonomous_recommendations (id, company_id, observation, evidence_ids, source, timestamp, recommended_action, action_type, action_payload, affected_metric, confidence, risk, approval_requirement, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [recommendation.id, companyId, recommendation.observation, JSON.stringify(recommendation.evidence_ids),
          recommendation.source, recommendation.timestamp, recommendation.recommended_action, recommendation.action_type,
          JSON.stringify(recommendation.action_payload), recommendation.affected_metric, recommendation.confidence,
          recommendation.risk, recommendation.approval_requirement, recommendation.status, new Date(now)]);
      if (recWrite.affectedRows !== 1) throw new Error('AUTONOMOUS_RECOMMENDATION_WRITE_UNCONFIRMED');
      const [actionWrite] = await conn.query<mysql.ResultSetHeader>(
        'INSERT INTO autonomous_actions (id, company_id, recommendation_id, action_type, payload, source_evidence, approval_status, execution_state, verification_state, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [action.id, companyId, recommendation.id, action.action_type, JSON.stringify(action.payload),
          JSON.stringify(action.source_evidence), action.approval_status, action.execution_state, action.verification_state, new Date(now)]);
      if (actionWrite.affectedRows !== 1) throw new Error('AUTONOMOUS_ACTION_WRITE_UNCONFIRMED');
      await conn.commit();
      return { recommendation, action };
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally { conn.release(); }
  }
  assertNotProductionFallback('createAutonomousRecommendationPair');
  // No await between the in-memory duplicate check and the paired writes.
  if (!inMemoryCompanies.some(c => c.id === companyId && c.autopilot_enabled) ||
      duplicate(inMemoryAutonomousActions)) return null;
  inMemoryAutonomousRecommendations.unshift(recommendation);
  inMemoryAutonomousActions.unshift(action);
  return { recommendation, action };
}

export async function createAutonomousRecommendation(
  rec: Omit<DbAutonomousRecommendation, 'id' | 'created_at'> & { id?: string }
): Promise<DbAutonomousRecommendation> {
  const id = rec.id || `rec_${crypto.randomUUID().replace(/-/g, '')}`;
  const now = new Date().toISOString();
  const fullRec: DbAutonomousRecommendation = {
    id,
    company_id: rec.company_id,
    observation: rec.observation,
    evidence_ids: rec.evidence_ids || [],
    source: rec.source,
    timestamp: rec.timestamp || now,
    recommended_action: rec.recommended_action,
    action_type: rec.action_type,
    action_payload: rec.action_payload,
    affected_metric: rec.affected_metric,
    confidence: rec.confidence ?? 85,
    risk: rec.risk || 'medium',
    approval_requirement: rec.approval_requirement || 'required',
    status: rec.status || 'pending',
    created_at: now,
  };

  try {
    const db = await getDbPool();
    if (db) {
      await db.query(
        `INSERT INTO autonomous_recommendations 
        (id, company_id, observation, evidence_ids, source, timestamp, recommended_action, action_type, action_payload, affected_metric, confidence, risk, approval_requirement, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          fullRec.id,
          fullRec.company_id,
          fullRec.observation,
          JSON.stringify(fullRec.evidence_ids),
          fullRec.source,
          fullRec.timestamp,
          fullRec.recommended_action,
          fullRec.action_type,
          fullRec.action_payload ? JSON.stringify(fullRec.action_payload) : null,
          fullRec.affected_metric,
          fullRec.confidence,
          fullRec.risk,
          fullRec.approval_requirement,
          fullRec.status,
          new Date(fullRec.created_at),
        ]
      );
      return fullRec;
    }
  } catch (err: any) {
    handleDbError('createAutonomousRecommendation', err);
    throw err;
  }

  assertNotProductionFallback('createAutonomousRecommendation');
  inMemoryAutonomousRecommendations.unshift(fullRec);
  return fullRec;
}

export async function getAutonomousRecommendationsByCompany(
  companyId: string,
  limit = 50
): Promise<DbAutonomousRecommendation[]> {
  try {
    const db = await getDbPool();
    if (db) {
      const [rows]: any = await db.query(
        'SELECT * FROM autonomous_recommendations WHERE company_id = ? ORDER BY created_at DESC LIMIT ?',
        [companyId, limit]
      );
      return rows.map((r: any) => ({
          id: r.id,
          company_id: r.company_id,
          observation: r.observation,
          evidence_ids: typeof r.evidence_ids === 'string' ? JSON.parse(r.evidence_ids) : (r.evidence_ids || []),
          source: r.source,
          timestamp: r.timestamp,
          recommended_action: r.recommended_action,
          action_type: r.action_type,
          action_payload: typeof r.action_payload === 'string' ? JSON.parse(r.action_payload) : r.action_payload,
          affected_metric: r.affected_metric,
          confidence: Number(r.confidence),
          risk: r.risk,
          approval_requirement: r.approval_requirement,
          status: r.status,
          created_at: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
        }));
    }
  } catch (err: any) {
    handleDbError('getAutonomousRecommendationsByCompany', err);
    throw err;
  }

  assertNotProductionFallback('getAutonomousRecommendationsByCompany');
  return inMemoryAutonomousRecommendations
    .filter((r) => r.company_id === companyId)
    .slice(0, limit);
}

export async function updateAutonomousRecommendationStatus(
  id: string,
  status: 'pending' | 'approved' | 'rejected' | 'executed' | 'dismissed'
): Promise<boolean> {
  try {
    const db = await getDbPool();
    if (db) {
      const [result]: any = await db.query('UPDATE autonomous_recommendations SET status = ? WHERE id = ?', [status, id]);
      return result.affectedRows > 0;
    }
  } catch (err: any) {
    handleDbError('updateAutonomousRecommendationStatus', err);
    throw err;
  }

  assertNotProductionFallback('updateAutonomousRecommendationStatus');
  const inMem = inMemoryAutonomousRecommendations.find((r) => r.id === id);
  if (inMem) {
    inMem.status = status;
    return true;
  }
  return false;
}

export async function createAutonomousAction(
  action: Omit<DbAutonomousAction, 'id' | 'created_at'> & { id?: string }
): Promise<DbAutonomousAction> {
  const id = action.id || `act_${crypto.randomUUID().replace(/-/g, '')}`;
  const now = new Date().toISOString();
  const fullAction: DbAutonomousAction = {
    id,
    company_id: action.company_id,
    recommendation_id: action.recommendation_id || null,
    action_type: action.action_type,
    payload: action.payload,
    source_evidence: action.source_evidence,
    approval_status: action.approval_status || 'pending_approval',
    execution_state: action.execution_state || 'idle',
    provider_response: action.provider_response,
    verification_state: action.verification_state || 'unverified',
    error: action.error || null,
    executed_at: action.executed_at || null,
    created_at: now,
  };

  try {
    const db = await getDbPool();
    if (db) {
      await db.query(
        `INSERT INTO autonomous_actions 
        (id, company_id, recommendation_id, action_type, payload, source_evidence, approval_status, execution_state, provider_response, verification_state, error, executed_at, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          fullAction.id,
          fullAction.company_id,
          fullAction.recommendation_id,
          fullAction.action_type,
          fullAction.payload ? JSON.stringify(fullAction.payload) : null,
          fullAction.source_evidence ? JSON.stringify(fullAction.source_evidence) : null,
          fullAction.approval_status,
          fullAction.execution_state,
          fullAction.provider_response ? JSON.stringify(fullAction.provider_response) : null,
          fullAction.verification_state,
          fullAction.error,
          fullAction.executed_at,
          new Date(fullAction.created_at),
        ]
      );
      return fullAction;
    }
  } catch (err: any) {
    handleDbError('createAutonomousAction', err);
    throw err;
  }

  assertNotProductionFallback('createAutonomousAction');
  inMemoryAutonomousActions.unshift(fullAction);
  return fullAction;
}

export async function getAutonomousActionsByCompany(
  companyId: string,
  limit = 50
): Promise<DbAutonomousAction[]> {
  try {
    const db = await getDbPool();
    if (db) {
      const [rows]: any = await db.query(
        'SELECT * FROM autonomous_actions WHERE company_id = ? ORDER BY created_at DESC LIMIT ?',
        [companyId, limit]
      );
      return Promise.all(rows.map((r: any) => withWhatsAppDeliveryReceipt({
          id: r.id,
          company_id: r.company_id,
          recommendation_id: r.recommendation_id,
          action_type: r.action_type,
          payload: typeof r.payload === 'string' ? JSON.parse(r.payload) : r.payload,
          source_evidence: typeof r.source_evidence === 'string' ? JSON.parse(r.source_evidence) : r.source_evidence,
          approval_status: r.approval_status,
          execution_state: r.execution_state,
          provider_response: typeof r.provider_response === 'string' ? JSON.parse(r.provider_response) : r.provider_response,
          verification_state: r.verification_state,
          error: r.error,
          executed_at: r.executed_at,
          created_at: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
        })));
    }
  } catch (err: any) {
    handleDbError('getAutonomousActionsByCompany', err);
    throw err;
  }

  assertNotProductionFallback('getAutonomousActionsByCompany');
  return Promise.all(inMemoryAutonomousActions
    .filter((a) => a.company_id === companyId)
    .slice(0, limit).map(withWhatsAppDeliveryReceipt));
}

export async function getAutonomousActionById(id: string): Promise<DbAutonomousAction | null> {
  try {
    const db = await getDbPool();
    if (db) {
      const [rows]: any = await db.query('SELECT * FROM autonomous_actions WHERE id = ? LIMIT 1', [id]);
      if (rows && rows.length > 0) {
        const r = rows[0];
        return withWhatsAppDeliveryReceipt({
          id: r.id,
          company_id: r.company_id,
          recommendation_id: r.recommendation_id,
          action_type: r.action_type,
          payload: typeof r.payload === 'string' ? JSON.parse(r.payload) : r.payload,
          source_evidence: typeof r.source_evidence === 'string' ? JSON.parse(r.source_evidence) : r.source_evidence,
          approval_status: r.approval_status,
          execution_state: r.execution_state,
          provider_response: typeof r.provider_response === 'string' ? JSON.parse(r.provider_response) : r.provider_response,
          verification_state: r.verification_state,
          error: r.error,
          executed_at: r.executed_at,
          created_at: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
        });
      }
      return null;
    }
  } catch (err: any) {
    handleDbError('getAutonomousActionById', err);
    throw err;
  }

  assertNotProductionFallback('getAutonomousActionById');
  const action = inMemoryAutonomousActions.find((a) => a.id === id);
  return action ? withWhatsAppDeliveryReceipt(action) : null;
}

// A user decision, its linked recommendation and its audit record must commit together.
// Finalize a claimed action without splitting the result, recommendation and audit writes.
export async function finalizeAutonomousExecution(
  expected: DbAutonomousAction,
  outcome: { state: 'executed' | 'blocked' | 'failed'; verification: 'verified' | 'failed' | 'unavailable'; providerResponse?: any; error?: string },
  actor: string
): Promise<DbAutonomousAction | null> {
  if (!expected.id || !expected.company_id || !actor ||
      !['approved', 'auto_approved'].includes(expected.approval_status) ||
      !['executed', 'blocked', 'failed'].includes(outcome.state) ||
      (outcome.state === 'executed' ? outcome.verification !== 'verified' || outcome.providerResponse?.verified !== true :
        !['failed', 'unavailable'].includes(outcome.verification) || !outcome.error)) {
    throw new Error('INVALID_AUTONOMOUS_OUTCOME');
  }
  const eligible = (row: any) => row && row.id === expected.id && row.company_id === expected.company_id &&
    row.action_type === expected.action_type && row.approval_status === expected.approval_status &&
    row.execution_state === 'executing' && (row.recommendation_id || null) === (expected.recommendation_id || null);
  const now = new Date().toISOString();
  const patch: Partial<DbAutonomousAction> = {
    execution_state: outcome.state, verification_state: outcome.verification,
    provider_response: outcome.providerResponse ?? null,
    executed_at: outcome.state === 'executed' ? now : null, error: outcome.error ?? null,
  };
  const log: DbAutonomousAuditLog = {
    id: 'aal_' + crypto.randomUUID().replace(/-/g, ''), company_id: expected.company_id,
    action_id: expected.id, actor, timestamp: now,
    event_type: outcome.state === 'executed' ? 'ACTION_EXECUTED_VERIFIED' :
      outcome.state === 'blocked' ? 'ACTION_EXECUTION_BLOCKED' : 'ACTION_EXECUTION_FAILED',
    details: { actionType: expected.action_type, providerResponse: patch.provider_response, error: patch.error,
      verificationState: outcome.verification },
  };
  const validRec = (row: any) => row && row.id === expected.recommendation_id &&
    row.company_id === expected.company_id && row.action_type === expected.action_type &&
    ['pending', 'approved'].includes(row.status);
  const db = await getDbPool();
  if (db) {
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      const [rows]: any = await conn.query('SELECT * FROM autonomous_actions WHERE id = ? AND company_id = ? FOR UPDATE',
        [expected.id, expected.company_id]);
      if (!Array.isArray(rows)) throw new Error('INVALID_AUTONOMOUS_ACTION_QUERY');
      if (rows.length !== 1 || !eligible(rows[0])) { await conn.rollback(); return null; }
      if (outcome.state === 'executed' && expected.recommendation_id) {
        const [recs]: any = await conn.query('SELECT id, company_id, action_type, status FROM autonomous_recommendations WHERE id = ? AND company_id = ? FOR UPDATE',
          [expected.recommendation_id, expected.company_id]);
        if (!Array.isArray(recs) || recs.length !== 1 || !validRec(recs[0])) throw new Error('AUTONOMOUS_FINALIZATION_RECOMMENDATION_UNCONFIRMED');
        const [recWrite] = await conn.query<mysql.ResultSetHeader>(
          "UPDATE autonomous_recommendations SET status = 'executed' WHERE id = ? AND company_id = ? AND status = ?",
          [expected.recommendation_id, expected.company_id, recs[0].status]);
        if (recWrite.affectedRows !== 1) throw new Error('AUTONOMOUS_FINALIZATION_RECOMMENDATION_UNCONFIRMED');
      }
      const [write] = await conn.query<mysql.ResultSetHeader>(
        "UPDATE autonomous_actions SET execution_state = ?, verification_state = ?, provider_response = ?, executed_at = ?, error = ? WHERE id = ? AND company_id = ? AND approval_status = ? AND execution_state = 'executing'",
        [patch.execution_state, patch.verification_state, patch.provider_response === null ? null : JSON.stringify(patch.provider_response),
          patch.executed_at, patch.error, expected.id, expected.company_id, expected.approval_status]);
      if (write.affectedRows !== 1) throw new Error('AUTONOMOUS_FINALIZATION_ACTION_UNCONFIRMED');
      const [auditWrite] = await conn.query<mysql.ResultSetHeader>(
        'INSERT INTO autonomous_audit_logs (id, company_id, action_id, actor, event_type, details, timestamp) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [log.id, log.company_id, log.action_id, log.actor, log.event_type, JSON.stringify(log.details), new Date(now)]);
      if (auditWrite.affectedRows !== 1) throw new Error('AUTONOMOUS_FINALIZATION_AUDIT_UNCONFIRMED');
      const row = rows[0];
      const result: DbAutonomousAction = {
        id: row.id,
        company_id: row.company_id,
        recommendation_id: row.recommendation_id ?? null,
        action_type: row.action_type,
        payload: typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload,
        source_evidence: typeof row.source_evidence === 'string' ? JSON.parse(row.source_evidence) : row.source_evidence,
        approval_status: row.approval_status,
        execution_state: row.execution_state,
        provider_response: typeof row.provider_response === 'string' ? JSON.parse(row.provider_response) : row.provider_response,
        verification_state: row.verification_state,
        error: row.error ?? null,
        executed_at: row.executed_at ?? null,
        created_at: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at ?? now),
        ...patch,
      };
      await conn.commit();
      return result;
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally { conn.release(); }
  }
  assertNotProductionFallback('finalizeAutonomousExecution');
  const row = inMemoryAutonomousActions.find(a => a.id === expected.id && a.company_id === expected.company_id);
  if (!row || !eligible(row)) return null;
  const rec = outcome.state === 'executed' && expected.recommendation_id
    ? inMemoryAutonomousRecommendations.find(r => r.id === expected.recommendation_id && r.company_id === expected.company_id) : undefined;
  if (outcome.state === 'executed' && expected.recommendation_id && (!rec || !validRec(rec))) throw new Error('AUTONOMOUS_FINALIZATION_RECOMMENDATION_UNCONFIRMED');
  Object.assign(row, patch);
  if (rec) rec.status = 'executed';
  inMemoryAutonomousAuditLogs.unshift(log);
  return { ...row };
}

export async function decideAutonomousAction(
  expected: DbAutonomousAction, decision: 'approved' | 'rejected', actor: string
): Promise<DbAutonomousAction | null> {
  if (!expected.id || !expected.company_id || !actor || !['approved', 'rejected'].includes(decision)) {
    throw new Error('INVALID_AUTONOMOUS_DECISION');
  }
  const eligible = (row: any) => row && row.id === expected.id && row.company_id === expected.company_id &&
    row.approval_status === 'pending_approval' && row.approval_status === expected.approval_status &&
    row.execution_state === expected.execution_state && ['idle', 'queued', 'blocked'].includes(row.execution_state) &&
    (row.recommendation_id || null) === (expected.recommendation_id || null) && row.action_type === expected.action_type;
  const patch: Partial<DbAutonomousAction> = decision === 'rejected'
    ? { approval_status: 'rejected', execution_state: 'blocked', error: 'Rejected by user' }
    : { approval_status: 'approved' };
  const log: DbAutonomousAuditLog = {
    id: 'aal_' + crypto.randomUUID().replace(/-/g, ''), company_id: expected.company_id,
    action_id: expected.id, actor, event_type: decision === 'approved' ? 'ACTION_APPROVED_BY_USER' : 'ACTION_REJECTED_BY_USER',
    details: { actionType: expected.action_type }, timestamp: new Date().toISOString(),
  };
  const validRecommendation = (row: any) => row && row.id === expected.recommendation_id &&
    row.company_id === expected.company_id && row.action_type === expected.action_type && row.status === 'pending';
  const db = await getDbPool();
  if (db) {
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      const [rows]: any = await conn.query('SELECT * FROM autonomous_actions WHERE id = ? AND company_id = ? FOR UPDATE',
        [expected.id, expected.company_id]);
      if (!Array.isArray(rows)) throw new Error('INVALID_AUTONOMOUS_ACTION_QUERY');
      if (rows.length !== 1 || !eligible(rows[0])) { await conn.rollback(); return null; }
      if (expected.recommendation_id) {
        const [recs]: any = await conn.query('SELECT id, company_id, action_type, status FROM autonomous_recommendations WHERE id = ? AND company_id = ? FOR UPDATE',
          [expected.recommendation_id, expected.company_id]);
        if (!Array.isArray(recs) || recs.length !== 1 || !validRecommendation(recs[0])) {
          throw new Error('AUTONOMOUS_RECOMMENDATION_STATE_NOT_CONFIRMED');
        }
      }
      const [write] = await conn.query<mysql.ResultSetHeader>(
        'UPDATE autonomous_actions SET approval_status = ?, execution_state = ?, error = ? WHERE id = ? AND company_id = ? AND approval_status = ? AND execution_state = ?',
        [decision, patch.execution_state || rows[0].execution_state, decision === 'rejected' ? patch.error : rows[0].error,
          expected.id, expected.company_id, expected.approval_status, expected.execution_state]);
      if (write.affectedRows !== 1) throw new Error('AUTONOMOUS_DECISION_WRITE_UNCONFIRMED');
      if (expected.recommendation_id) {
        const [recWrite] = await conn.query<mysql.ResultSetHeader>(
          'UPDATE autonomous_recommendations SET status = ? WHERE id = ? AND company_id = ? AND status = ?',
          [decision, expected.recommendation_id, expected.company_id, 'pending']);
        if (recWrite.affectedRows !== 1) throw new Error('AUTONOMOUS_RECOMMENDATION_WRITE_UNCONFIRMED');
      }
      const [auditWrite] = await conn.query<mysql.ResultSetHeader>(
        'INSERT INTO autonomous_audit_logs (id, company_id, action_id, actor, event_type, details, timestamp) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [log.id, log.company_id, log.action_id, log.actor, log.event_type, JSON.stringify(log.details), new Date(log.timestamp)]);
      if (auditWrite.affectedRows !== 1) throw new Error('AUTONOMOUS_DECISION_AUDIT_UNCONFIRMED');
      const row = rows[0];
      const result: DbAutonomousAction = {
        id: row.id,
        company_id: row.company_id,
        recommendation_id: row.recommendation_id ?? null,
        action_type: row.action_type,
        payload: typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload,
        source_evidence: typeof row.source_evidence === 'string' ? JSON.parse(row.source_evidence) : row.source_evidence,
        approval_status: row.approval_status,
        execution_state: row.execution_state,
        provider_response: typeof row.provider_response === 'string' ? JSON.parse(row.provider_response) : row.provider_response,
        verification_state: row.verification_state,
        error: row.error ?? null,
        executed_at: row.executed_at ?? null,
        created_at: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at ?? log.timestamp),
        ...patch,
      };
      await conn.commit();
      return result;
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally { conn.release(); }
  }
  assertNotProductionFallback('decideAutonomousAction');
  const row = inMemoryAutonomousActions.find(a => a.id === expected.id && a.company_id === expected.company_id);
  if (!row || !eligible(row)) return null;
  const rec = expected.recommendation_id ? inMemoryAutonomousRecommendations.find(r => r.id === expected.recommendation_id &&
    r.company_id === expected.company_id) : undefined;
  if (expected.recommendation_id && (!rec || !validRecommendation(rec))) throw new Error('AUTONOMOUS_RECOMMENDATION_STATE_NOT_CONFIRMED');
  Object.assign(row, patch);
  if (rec) rec.status = decision;
  inMemoryAutonomousAuditLogs.unshift(log);
  return { ...row };
}

export async function updateAutonomousAction(
  id: string,
  updates: Partial<DbAutonomousAction>,
  expected?: Pick<DbAutonomousAction, 'company_id' | 'approval_status' | 'execution_state'>
): Promise<DbAutonomousAction | null> {
  try {
    const db = await getDbPool();
    if (db) {
      const setClauses: string[] = [];
      const values: any[] = [];

      if (updates.approval_status !== undefined) {
        setClauses.push('approval_status = ?');
        values.push(updates.approval_status);
      }
      if (updates.execution_state !== undefined) {
        setClauses.push('execution_state = ?');
        values.push(updates.execution_state);
      }
      if (updates.provider_response !== undefined) {
        setClauses.push('provider_response = ?');
        values.push(updates.provider_response ? JSON.stringify(updates.provider_response) : null);
      }
      if (updates.verification_state !== undefined) {
        setClauses.push('verification_state = ?');
        values.push(updates.verification_state);
      }
      if (updates.error !== undefined) {
        setClauses.push('error = ?');
        values.push(updates.error);
      }
      if (updates.executed_at !== undefined) {
        setClauses.push('executed_at = ?');
        values.push(updates.executed_at);
      }

      if (setClauses.length > 0) {
        values.push(id);
        let where = 'id = ?';
        if (expected) {
          where += ' AND company_id = ? AND approval_status = ? AND execution_state = ?';
          values.push(expected.company_id, expected.approval_status, expected.execution_state);
        }
        const [result]: any = await db.query(`UPDATE autonomous_actions SET ${setClauses.join(', ')} WHERE ${where}`, values);
        if (!result.affectedRows) return null;
      }
      return await getAutonomousActionById(id);
    }
  } catch (err: any) {
    handleDbError('updateAutonomousAction', err);
    throw err;
  }

  assertNotProductionFallback('updateAutonomousAction');
  const inMem = inMemoryAutonomousActions.find((a) => a.id === id);
  if (inMem) {
    if (expected && (inMem.company_id !== expected.company_id || inMem.approval_status !== expected.approval_status || inMem.execution_state !== expected.execution_state)) return null;
    Object.assign(inMem, updates);
    return { ...inMem };
  }
  return null;
}

// Inbound service evidence is not marketing consent. Opt-outs remain sticky.
export function isWhatsAppOptOut(text: string): boolean {
  const normalized = text.trim().toLowerCase().replace(/[.!?]+$/g, '').trim();
  return /^(stop|unsubscribe|opt[\s-]?out|cancel messages|stop messages|stop messaging me|do not contact me|don't contact me|no more messages|stop sending (?:me )?messages)$/.test(normalized);
}

export async function recordWhatsAppServiceEvidence(companyId: string, senderId: string, recipientId: string, leadId: string, timestamp: number, optedOut: boolean): Promise<void> {
  if (!companyId || companyId.length > 64 || !/^[0-9]{1,64}$/.test(senderId) ||
      !/^[1-9][0-9]{7,14}$/.test(recipientId) || !leadId || leadId.length > 64 ||
      !Number.isSafeInteger(timestamp) || timestamp <= 0 || timestamp > Math.floor(Date.now() / 1000) ||
      typeof optedOut !== 'boolean') throw new Error('INVALID_WHATSAPP_SERVICE_EVIDENCE');
  const db = await getDbPool();
  if (db) {
    await db.query(
      'INSERT INTO whatsapp_service_windows (company_id, sender_id, recipient_id, last_inbound_at, lead_id, opted_out) VALUES (?, ?, ?, ?, ?, ?) ' +
      'ON DUPLICATE KEY UPDATE lead_id = IF(VALUES(last_inbound_at) > last_inbound_at, VALUES(lead_id), lead_id), ' +
      'last_inbound_at = GREATEST(last_inbound_at, VALUES(last_inbound_at)), opted_out = GREATEST(opted_out, VALUES(opted_out))',
      [companyId, senderId, recipientId, timestamp, leadId, optedOut ? 1 : 0]);
    return;
  }
  assertNotProductionFallback('recordWhatsAppServiceEvidence');
  const key = JSON.stringify([companyId, senderId, recipientId]);
  const old = inMemoryWhatsAppServiceWindows.get(key);
  if (!old && inMemoryWhatsAppServiceWindows.size >= 10000) throw new Error('WHATSAPP_SERVICE_MEMORY_FULL');
  inMemoryWhatsAppServiceWindows.set(key, {
    lastInboundAt: Math.max(old?.lastInboundAt || 0, timestamp),
    leadId: !old || timestamp > old.lastInboundAt ? leadId : old.leadId,
    optedOut: optedOut || Boolean(old?.optedOut),
  });
}

export async function hasWhatsAppServiceEligibility(companyId: string, senderId: string, recipientId: string, leadId: string, now = Math.floor(Date.now() / 1000)): Promise<boolean> {
  if (!companyId || !senderId || !recipientId || !leadId || !Number.isSafeInteger(now)) return false;
  const db = await getDbPool();
  let state: { lastInboundAt: number; leadId: string; optedOut: boolean } | undefined;
  if (db) {
    const [rows]: any = await db.query(
      'SELECT last_inbound_at, lead_id, opted_out FROM whatsapp_service_windows WHERE company_id = ? AND sender_id = ? AND recipient_id = ? LIMIT 1',
      [companyId, senderId, recipientId]);
    if (rows.length) state = { lastInboundAt: Number(rows[0].last_inbound_at), leadId: rows[0].lead_id, optedOut: Number(rows[0].opted_out) !== 0 };
  } else {
    assertNotProductionFallback('hasWhatsAppServiceEligibility');
    state = inMemoryWhatsAppServiceWindows.get(JSON.stringify([companyId, senderId, recipientId]));
  }
  return Boolean(state && !state.optedOut && state.leadId === leadId &&
    Number.isSafeInteger(state.lastInboundAt) && state.lastInboundAt > 0 &&
    now >= state.lastInboundAt && now - state.lastInboundAt < 86400);
}

/**
 * Reserve one autonomous initial follow-up per lead before making a provider call.
 * Never release on ambiguous dispatch failure: the provider may have accepted it.
 */
export async function claimAutonomousWhatsAppDispatch(companyId: string, leadId: string, actionId: string, recipient: string): Promise<boolean> {
  if ([companyId, leadId, actionId].some(v => typeof v !== 'string' || !v.trim() || v.length > 64) ||
      !/^[1-9][0-9]{10,14}$/.test(recipient)) throw new Error('INVALID_WHATSAPP_DISPATCH_CLAIM');
  const key = JSON.stringify([companyId, leadId]);
  const validLead = (lead: DbLead | undefined) => lead?.company_id === companyId &&
    lead.stage === 'new' && lead.phone.replace(/[^0-9]/g, '') === recipient;
  const validAction = (action: DbAutonomousAction | undefined) => action?.company_id === companyId &&
    action.action_type === 'send_whatsapp' && action.approval_status === 'approved' &&
    action.execution_state === 'executing' && action.payload?.leadId === leadId &&
    typeof action.payload?.recipientPhone === 'string' && action.payload.recipientPhone.replace(/[^0-9]/g, '') === recipient;
  const db = await getDbPool();
  if (db) {
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      // Serialize claims for the same lead across workers, including legacy actions.
      const [leads]: any = await conn.query('SELECT * FROM leads WHERE id = ? AND company_id = ? FOR UPDATE', [leadId, companyId]);
      const [actions]: any = await conn.query('SELECT * FROM autonomous_actions WHERE id = ? AND company_id = ? FOR UPDATE', [actionId, companyId]);
      const raw = actions[0];
      const action = raw ? { ...raw, payload: typeof raw.payload === 'string' ? JSON.parse(raw.payload) : raw.payload } : undefined;
      if (!validLead(leads[0]) || !validAction(action)) { await conn.rollback(); return false; }
      const [claims]: any = await conn.query('SELECT action_id FROM autonomous_whatsapp_dispatch_claims WHERE company_id = ? AND lead_id = ? FOR UPDATE', [companyId, leadId]);
      if (claims.length) { await conn.rollback(); return false; }
      // Existing pre-migration successful or uncertain dispatches must not be replayed.
      const [legacy]: any = await conn.query(
        "SELECT id FROM autonomous_actions WHERE company_id = ? AND action_type = 'send_whatsapp' AND execution_state IN ('executed','failed') AND JSON_UNQUOTE(JSON_EXTRACT(payload, '$.leadId')) = ? LIMIT 1",
        [companyId, leadId]);
      if (legacy.length) { await conn.rollback(); return false; }
      const [write] = await conn.query<mysql.ResultSetHeader>(
        'INSERT INTO autonomous_whatsapp_dispatch_claims (company_id, lead_id, action_id, claimed_at) VALUES (?, ?, ?, ?)',
        [companyId, leadId, actionId, new Date().toISOString()]);
      if (write.affectedRows !== 1) throw new Error('WHATSAPP_DISPATCH_CLAIM_NOT_CONFIRMED');
      await conn.commit();
      return true;
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally { conn.release(); }
  }
  assertNotProductionFallback('claimAutonomousWhatsAppDispatch');
  if (!validLead(inMemoryLeads.find(l => l.id === leadId && l.company_id === companyId)) ||
      !validAction(inMemoryAutonomousActions.find(a => a.id === actionId && a.company_id === companyId)) ||
      inMemoryWhatsAppDispatchClaims.has(key) ||
      inMemoryAutonomousActions.some(a => a.company_id === companyId && a.action_type === 'send_whatsapp' &&
        ['executed', 'failed'].includes(a.execution_state) && a.payload?.leadId === leadId)) return false;
  inMemoryWhatsAppDispatchClaims.add(key);
  return true;
}

// Status events can arrive out of order. Delivery/read evidence never regresses.
interface WhatsAppDeliveryIdentity {
  companyId: string; senderId: string; messageId: string; recipientId: string;
}
interface WhatsAppDeliveryReceipt {
  deliveryStatus: string; deliveryStatusAt: number;
}
function whatsAppDeliveryKey(input: WhatsAppDeliveryIdentity): string {
  if (typeof input.companyId !== 'string' || !input.companyId || input.companyId.length > 64 ||
      typeof input.senderId !== 'string' || !/^[0-9]{1,64}$/.test(input.senderId) ||
      typeof input.messageId !== 'string' || !input.messageId.trim() || input.messageId.length > 512 ||
      typeof input.recipientId !== 'string' || !/^[1-9][0-9]{7,14}$/.test(input.recipientId)) {
    throw new Error('INVALID_WHATSAPP_DELIVERY_IDENTITY');
  }
  return crypto.createHash('sha256').update(JSON.stringify([
    input.companyId, input.senderId, input.messageId, input.recipientId,
  ])).digest('hex');
}

// Save signed provider status before action lookup. A callback may precede the
// provider acceptance write or arrive when that write cannot yet be read.
export async function persistWhatsAppDeliveryReceipt(input: WhatsAppDeliveryIdentity & {
  status: string; timestamp: number;
}): Promise<void> {
  const key = whatsAppDeliveryKey(input);
  const ranks: Record<string, number> = { SENT: 1, FAILED: 2, DELIVERED: 3, READ: 4 };
  const status = input.status.toUpperCase();
  if (!Object.prototype.hasOwnProperty.call(ranks, status) || !Number.isSafeInteger(input.timestamp) || input.timestamp <= 0) {
    throw new Error('INVALID_WHATSAPP_STATUS');
  }
  const db = await getDbPool();
  if (db) {
    // MySQL evaluates assignments left-to-right: update rank last.
    await db.query(`
      INSERT INTO whatsapp_delivery_receipts
        (id, company_id, sender_id, message_id, recipient_id, delivery_status, status_rank, provider_timestamp)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        delivery_status = IF(VALUES(status_rank) > status_rank, VALUES(delivery_status), delivery_status),
        provider_timestamp = IF(VALUES(status_rank) > status_rank, VALUES(provider_timestamp), provider_timestamp),
        status_rank = GREATEST(status_rank, VALUES(status_rank))`,
      [key, input.companyId, input.senderId, input.messageId, input.recipientId, status, ranks[status], input.timestamp]);
    return;
  }
  assertNotProductionFallback('persistWhatsAppDeliveryReceipt');
  const previous = inMemoryWhatsAppDeliveryReceipts.get(key);
  const next = mergeWhatsAppDelivery(previous || {}, status, input.timestamp);
  if (next) {
    if (!previous && inMemoryWhatsAppDeliveryReceipts.size >= 10000) throw new Error('WHATSAPP_RECEIPT_MEMORY_FULL');
    inMemoryWhatsAppDeliveryReceipts.set(key, next);
  }
}

export async function withWhatsAppDeliveryReceipt(action: DbAutonomousAction): Promise<DbAutonomousAction> {
  const p = action.provider_response;
  if (action.action_type !== 'send_whatsapp' || action.execution_state !== 'executed' ||
      p?.provider !== 'meta_whatsapp_cloud_api' || !p.senderId || !p.recipientId || !p.messageId) return action;
  const input = { companyId: action.company_id, senderId: p.senderId, messageId: p.messageId, recipientId: p.recipientId };
  const key = whatsAppDeliveryKey(input);
  const db = await getDbPool();
  let receipt: WhatsAppDeliveryReceipt | undefined;
  if (db) {
    const [rows]: any = await db.query(
      'SELECT delivery_status, provider_timestamp FROM whatsapp_delivery_receipts WHERE id = ? AND company_id = ? AND sender_id = ? AND message_id = ? AND recipient_id = ? LIMIT 1',
      [key, input.companyId, input.senderId, input.messageId, input.recipientId]);
    if (rows.length) receipt = { deliveryStatus: rows[0].delivery_status, deliveryStatusAt: Number(rows[0].provider_timestamp) };
  } else {
    assertNotProductionFallback('withWhatsAppDeliveryReceipt');
    receipt = inMemoryWhatsAppDeliveryReceipts.get(key);
  }
  if (!receipt) return action;
  const next = mergeWhatsAppDelivery(p, receipt.deliveryStatus, receipt.deliveryStatusAt);
  return next ? { ...action, provider_response: next } : action;
}

export function mergeWhatsAppDelivery(previous: any, status: string, timestamp: number): any | null {
  const ranks: Record<string, number> = { UNCONFIRMED: 0, SENT: 1, FAILED: 2, DELIVERED: 3, READ: 4 };
  const next = status.toUpperCase();
  const current = previous.deliveryStatus || 'UNCONFIRMED';
  if (!Object.prototype.hasOwnProperty.call(ranks, next) || next === 'UNCONFIRMED' ||
      !Number.isSafeInteger(timestamp) || timestamp <= 0) throw new Error('INVALID_WHATSAPP_STATUS');
  if (ranks[next] <= (ranks[current] ?? 0)) return null;
  // A failure after positive delivery cannot undo delivery; delayed delivery may supersede a failure.
  return { ...previous, deliveryStatus: next, deliveryStatusAt: timestamp };
}

export async function reconcileAutonomousWhatsAppDelivery(input: {
  companyId: string; senderId: string; messageId: string; recipientId: string; status: string; timestamp: number;
}): Promise<'UPDATED' | 'UNCHANGED' | 'UNMATCHED'> {
  const matches = (row: DbAutonomousAction) => {
    const p = row.provider_response;
    return row.company_id === input.companyId && row.action_type === 'send_whatsapp' &&
      row.execution_state === 'executed' && p?.provider === 'meta_whatsapp_cloud_api' &&
      p.messageId === input.messageId && p.senderId === input.senderId && p.recipientId === input.recipientId;
  };
  const db = await getDbPool();
  if (db) {
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      const [rows]: any = await conn.query(
        "SELECT * FROM autonomous_actions WHERE company_id = ? AND action_type = 'send_whatsapp' AND execution_state = 'executed' AND JSON_UNQUOTE(JSON_EXTRACT(provider_response, '$.messageId')) = ? FOR UPDATE",
        [input.companyId, input.messageId]);
      const candidates = rows.map((r: any) => ({ ...r, provider_response: typeof r.provider_response === 'string' ? JSON.parse(r.provider_response) : r.provider_response })).filter(matches);
      if (candidates.length > 1) throw new Error('AMBIGUOUS_WHATSAPP_MESSAGE');
      const action = candidates[0];
      let result: 'UPDATED' | 'UNCHANGED' | 'UNMATCHED' = 'UNMATCHED';
      if (action) {
        const next = mergeWhatsAppDelivery(action.provider_response, input.status, input.timestamp);
        result = 'UNCHANGED';
        if (next) {
          const [write] = await conn.query<mysql.ResultSetHeader>('UPDATE autonomous_actions SET provider_response = ? WHERE id = ? AND company_id = ?', [JSON.stringify(next), action.id, input.companyId]);
          if (write.affectedRows !== 1) throw new Error('WHATSAPP_STATUS_WRITE_UNCONFIRMED');
          result = 'UPDATED';
        }
      }
      await conn.commit();
      return result;
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally { conn.release(); }
  }
  assertNotProductionFallback('reconcileAutonomousWhatsAppDelivery');
  const candidates = inMemoryAutonomousActions.filter(matches);
  if (candidates.length > 1) throw new Error('AMBIGUOUS_WHATSAPP_MESSAGE');
  const action = candidates[0];
  if (!action) return 'UNMATCHED';
  const next = mergeWhatsAppDelivery(action.provider_response, input.status, input.timestamp);
  if (!next) return 'UNCHANGED';
  action.provider_response = next;
  return 'UPDATED';
}

export async function recordAutonomousAuditLog(
  log: Omit<DbAutonomousAuditLog, 'id' | 'timestamp'> & { id?: string }
): Promise<DbAutonomousAuditLog> {
  const id = log.id || `aal_${crypto.randomUUID().replace(/-/g, '')}`;
  const now = new Date().toISOString();
  const fullLog: DbAutonomousAuditLog = {
    id,
    company_id: log.company_id,
    action_id: log.action_id || null,
    actor: log.actor,
    event_type: log.event_type,
    details: log.details,
    timestamp: now,
  };

  try {
    const db = await getDbPool();
    if (db) {
      await db.query(
        `INSERT INTO autonomous_audit_logs (id, company_id, action_id, actor, event_type, details, timestamp)
        VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          fullLog.id,
          fullLog.company_id,
          fullLog.action_id,
          fullLog.actor,
          fullLog.event_type,
          fullLog.details ? JSON.stringify(fullLog.details) : null,
          new Date(fullLog.timestamp),
        ]
      );
      return fullLog;
    }
  } catch (err: any) {
    handleDbError('recordAutonomousAuditLog', err);
    throw err;
  }

  assertNotProductionFallback('recordAutonomousAuditLog');
  inMemoryAutonomousAuditLogs.unshift(fullLog);
  return fullLog;
}

export async function getAutonomousAuditLogsByCompany(
  companyId: string,
  limit = 50
): Promise<DbAutonomousAuditLog[]> {
  try {
    const db = await getDbPool();
    if (db) {
      const [rows]: any = await db.query(
        'SELECT * FROM autonomous_audit_logs WHERE company_id = ? ORDER BY timestamp DESC LIMIT ?',
        [companyId, limit]
      );
      return rows.map((r: any) => ({
          id: r.id,
          company_id: r.company_id,
          action_id: r.action_id,
          actor: r.actor,
          event_type: r.event_type,
          details: typeof r.details === 'string' ? JSON.parse(r.details) : r.details,
          timestamp: r.timestamp instanceof Date ? r.timestamp.toISOString() : String(r.timestamp),
        }));
    }
  } catch (err: any) {
    handleDbError('getAutonomousAuditLogsByCompany', err);
    throw err;
  }

  assertNotProductionFallback('getAutonomousAuditLogsByCompany');
  return inMemoryAutonomousAuditLogs
    .filter((l) => l.company_id === companyId)
    .slice(0, limit);
}

// ---------------- PERSISTENT JOB QUEUE (HOSTINGER SHARED-SAFE WORKER ENGINE) ---------------- //

function queueInputError(code: string, statusCode = 400): Error {
  return Object.assign(new Error(code), { statusCode, code });
}

// JSON object key order is not part of a job's identity. Array order is.
function canonicalQueuePayload(value: any): string {
  const sortKeys = (item: any): any => {
    if (Array.isArray(item)) return item.map(sortKeys);
    if (item !== null && typeof item === 'object') {
      return Object.fromEntries(Object.keys(item).sort().map((key) => [key, sortKeys(item[key])]));
    }
    return item;
  };
  return JSON.stringify(sortKeys(value));
}

export async function enqueueJob(options: {
  company_id: string;
  job_type: string;
  payload: Record<string, any>;
  idempotency_key?: string;
  scheduled_for?: string;
  max_attempts?: number;
}): Promise<DbJobQueue> {
  if (typeof options.company_id !== 'string' || !options.company_id.trim() ||
      options.company_id.length > 64 || typeof options.job_type !== 'string' ||
      !options.job_type.trim() || options.job_type.length > 64) {
    throw queueInputError('INVALID_JOB_SCOPE_OR_TYPE');
  }
  if (!options.payload || typeof options.payload !== 'object' || Array.isArray(options.payload)) {
    throw queueInputError('INVALID_JOB_PAYLOAD');
  }
  let payload: Record<string, any>;
  try {
    payload = JSON.parse(JSON.stringify(options.payload));
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('INVALID_JOB_PAYLOAD');
  } catch {
    throw queueInputError('INVALID_JOB_PAYLOAD');
  }
  const key = options.idempotency_key == null ? null : options.idempotency_key;
  if (key !== null && (typeof key !== 'string' || !key.trim() || key.length > 128 || key !== key.trim())) {
    throw queueInputError('INVALID_JOB_IDEMPOTENCY_KEY');
  }
  const maxAttempts = options.max_attempts ?? 3;
  if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 2147483647) {
    throw queueInputError('INVALID_JOB_MAX_ATTEMPTS');
  }
  const scheduled = options.scheduled_for == null ? new Date() :
    typeof options.scheduled_for === 'string' && options.scheduled_for.trim()
      ? new Date(options.scheduled_for) : new Date(NaN);
  if (!Number.isFinite(scheduled.getTime())) throw queueInputError('INVALID_JOB_SCHEDULE');
  const now = new Date().toISOString();
  const newJob: DbJobQueue = {
    id: `jq_${crypto.randomUUID().replace(/-/g, '')}`,
    company_id: options.company_id,
    job_type: options.job_type,
    payload,
    status: 'QUEUED',
    attempts: 0,
    max_attempts: maxAttempts,
    idempotency_key: key,
    scheduled_for: scheduled.toISOString(),
    created_at: now,
    updated_at: now,
  };
  const replay = (existing: DbJobQueue): DbJobQueue => {
    if (existing.job_type !== newJob.job_type ||
        canonicalQueuePayload(existing.payload) !== canonicalQueuePayload(payload) ||
        (options.max_attempts != null && Number(existing.max_attempts) !== maxAttempts)) {
      throw queueInputError('JOB_IDEMPOTENCY_CONFLICT', 409);
    }
    // Keep the first request's schedule and current execution state, including retry backoff.
    return JSON.parse(JSON.stringify(existing));
  };

  const db = await getDbPool();
  if (db) {
    try {
      // A unique (company_id, idempotency_key) index is the concurrency arbiter.
      // NULL keys intentionally allow independent jobs.
      await db.query(
        `INSERT INTO job_queue (id, company_id, job_type, payload, status, attempts, max_attempts, idempotency_key, scheduled_for)
         VALUES (?, ?, ?, ?, 'QUEUED', 0, ?, ?, ?)`,
        [newJob.id, newJob.company_id, newJob.job_type, JSON.stringify(newJob.payload),
          newJob.max_attempts, newJob.idempotency_key, scheduled]
      );
      return newJob;
    } catch (err: any) {
      if (err?.code === 'ER_DUP_ENTRY' && key !== null) {
        const [rows]: any = await db.query(
          'SELECT * FROM job_queue WHERE company_id = ? AND idempotency_key = ? LIMIT 2',
          [newJob.company_id, key]
        );
        if (rows.length === 1) return replay(decodeQueueRow(rows[0]));
        if (rows.length > 1) throw new Error('QUEUE_IDEMPOTENCY_DUPLICATES_REQUIRE_RECONCILIATION');
      }
      handleDbError('enqueueJob', err);
      throw err;
    }
  }

  assertNotProductionFallback('enqueueJob');
  // Match the case-insensitive key semantics of the default MySQL collation for ordinary keys.
  if (key !== null) {
    const fold = (value: string) => value.trimEnd().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    const existing = inMemoryJobQueue.find(
      (job) => job.company_id === options.company_id && job.idempotency_key != null &&
        fold(job.idempotency_key) === fold(key)
    );
    if (existing) return replay(existing);
  }
  inMemoryJobQueue.push(newJob);
  return JSON.parse(JSON.stringify(newJob));
}

export type JobLease = Pick<DbJobQueue, 'locked_by' | 'attempts'>;

/** Internal worker context. Manual API writes do not carry a queue lease. */
export type ScanJobOutcome =
  | { succeeded: true; result: Record<string, any> }
  | { succeeded: false; error: string; retryable: boolean };
export type ScanJobLease = JobLease & { jobId: string; outcome: ScanJobOutcome };

function assertScanLeaseRow(row: DbJobQueue | undefined, companyId: string,
  jobType: 'seo_scan' | 'competitor_scan', lease: ScanJobLease): void {
  if (!row || row.company_id !== companyId || row.job_type !== jobType ||
      !matchesJobLease(row, lease)) throw new Error('JOB_LEASE_LOST');
}

// Lock the job before any company or payload row; reclaim and completion use the same job lock.
async function lockScanJobLease(connection: mysql.PoolConnection, companyId: string,
  jobType: 'seo_scan' | 'competitor_scan', lease?: ScanJobLease): Promise<DbJobQueue | null> {
  if (!lease) return null;
  const [rows]: any = await connection.query(
    'SELECT * FROM job_queue WHERE id = ? FOR UPDATE', [lease.jobId]);
  assertScanLeaseRow(rows[0], companyId, jobType, lease);
  return prepareScanCompletion(decodeQueueRow(rows[0]), lease);
}

function assertMemoryScanLease(companyId: string, jobType: 'seo_scan' | 'competitor_scan',
  lease?: ScanJobLease): DbJobQueue | null {
  if (!lease) return null;
  const row = inMemoryJobQueue.find((job) => job.id === lease.jobId);
  assertScanLeaseRow(row, companyId, jobType, lease);
  return prepareScanCompletion(row!, lease);
}

function prepareScanCompletion(job: DbJobQueue, lease: ScanJobLease): DbJobQueue {
  const outcome = lease.outcome;
  if (!outcome || typeof outcome.succeeded !== 'boolean') throw new Error('SCAN_JOB_OUTCOME_REQUIRED');
  return JSON.parse(JSON.stringify(outcome.succeeded === true
    ? buildJobTransition(job, true, outcome.result, null, false)
    : buildJobTransition(job, false, null, outcome.error, outcome.retryable)));
}

function buildJobTransition(job: DbJobQueue, succeeded: boolean, result: Record<string, any> | null,
  errorMessage: string | null, retryable: boolean): DbJobQueue {
  const retry = !succeeded && retryable && job.attempts < job.max_attempts;
  return {
    ...job, status: succeeded ? 'SUCCEEDED' : retry ? 'RETRY_WAIT' : 'FAILED',
    result: succeeded ? result : null, error_message: succeeded ? null : errorMessage,
    scheduled_for: retry ? new Date(Date.now() + job.attempts * 30_000).toISOString() : job.scheduled_for,
    locked_by: null, locked_at: null, updated_at: new Date().toISOString(),
  };
}

async function writeJobTransition(connection: mysql.PoolConnection, updated: DbJobQueue): Promise<void> {
  const [write] = await connection.query<mysql.ResultSetHeader>(
    `UPDATE job_queue SET status = ?, result = ?, error_message = ?, scheduled_for = ?,
       locked_at = NULL, locked_by = NULL, updated_at = NOW() WHERE id = ?`,
    [updated.status, updated.result ? JSON.stringify(updated.result) : null,
      updated.error_message, new Date(updated.scheduled_for), updated.id]
  );
  if (write.affectedRows !== 1) throw new Error('QUEUE_TRANSITION_WRITE_FAILED');
}

function applyMemoryJobTransition(updated: DbJobQueue | null): void {
  if (updated) inMemoryJobQueue[inMemoryJobQueue.findIndex(job => job.id === updated.id)] = updated;
}


function decodeQueueRow(row: any): DbJobQueue {
  return {
    ...row,
    payload: typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload,
    result: typeof row.result === 'string' ? JSON.parse(row.result) : row.result,
  };
}

function matchesJobLease(job: DbJobQueue, lease: JobLease): boolean {
  return job.status === 'RUNNING' && Boolean(lease?.locked_by) &&
    job.locked_by === lease.locked_by && Number(job.attempts) === lease.attempts;
}

export async function claimNextJob(
  workerId: string,
  supportedTypes?: string[]
): Promise<DbJobQueue | null> {
  if (!workerId.trim() || workerId.length > 128) throw new Error('INVALID_QUEUE_WORKER_ID');
  const db = await getDbPool();
  if (db) {
    const connection = await db.getConnection();
    try {
      await connection.beginTransaction();
      const types = supportedTypes?.length ? supportedTypes : [];
      const typeClause = types.length ? `AND job_type IN (${types.map(() => '?').join(', ')})` : '';
      // Expired publishing attempts may have already reached an external platform.
      // Do not automatically replay an ambiguous publishing operation.
      await connection.query(
        `UPDATE job_queue SET error_message = CASE WHEN job_type = 'publishing' AND status = 'RUNNING'
             THEN 'PUBLISHING_LEASE_EXPIRED_RECONCILIATION_REQUIRED' ELSE 'JOB_ATTEMPTS_EXHAUSTED' END,
           status = 'FAILED', locked_at = NULL, locked_by = NULL, updated_at = NOW()
         WHERE ((status IN ('QUEUED', 'RETRY_WAIT') AND attempts >= max_attempts)
           OR (status = 'RUNNING' AND locked_at <= DATE_SUB(NOW(), INTERVAL 5 MINUTE)
             AND (attempts >= max_attempts OR job_type = 'publishing'))) ${typeClause}`,
        types
      );
      const [candidates]: any = await connection.query(
        `SELECT id FROM job_queue
         WHERE attempts < max_attempts AND (
           (status IN ('QUEUED', 'RETRY_WAIT') AND scheduled_for <= NOW())
           OR (status = 'RUNNING' AND job_type <> 'publishing'
             AND locked_at <= DATE_SUB(NOW(), INTERVAL 5 MINUTE))
         ) ${typeClause}
         ORDER BY scheduled_for ASC, id ASC LIMIT 1 FOR UPDATE`,
        types
      );
      if (!candidates.length) {
        await connection.commit();
        return null;
      }
      const jobId = candidates[0].id;
      await connection.query(
        `UPDATE job_queue SET status = 'RUNNING', locked_at = NOW(), locked_by = ?,
           attempts = attempts + 1, updated_at = NOW() WHERE id = ?`,
        [workerId, jobId]
      );
      const [claimed]: any = await connection.query('SELECT * FROM job_queue WHERE id = ? LIMIT 1', [jobId]);
      if (!claimed.length) throw new Error('QUEUE_CLAIM_ROW_MISSING');
      const job = decodeQueueRow(claimed[0]);
      await connection.commit();
      return job;
    } catch (err: any) {
      try { await connection.rollback(); } catch {}
      handleDbError('claimNextJob', err);
      throw err;
    } finally {
      connection.release();
    }
  }
  assertNotProductionFallback('claimNextJob');
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const allowed = (j: DbJobQueue) => !supportedTypes?.length || supportedTypes.includes(j.job_type);
  const pending = (j: DbJobQueue) => j.status === 'QUEUED' || j.status === 'RETRY_WAIT';
  const expired = (j: DbJobQueue) => j.status === 'RUNNING' && Boolean(j.locked_at) &&
    Date.parse(j.locked_at!) <= nowMs - 5 * 60 * 1000;
  for (const job of inMemoryJobQueue) {
    if (!allowed(job)) continue;
    if ((pending(job) && job.attempts >= job.max_attempts) ||
        (expired(job) && (job.attempts >= job.max_attempts || job.job_type === 'publishing'))) {
      job.error_message = expired(job) && job.job_type === 'publishing'
        ? 'PUBLISHING_LEASE_EXPIRED_RECONCILIATION_REQUIRED' : 'JOB_ATTEMPTS_EXHAUSTED';
      job.status = 'FAILED';
      job.locked_at = null;
      job.locked_by = null;
      job.updated_at = nowIso;
    }
  }
  const candidate = inMemoryJobQueue.filter((j) => allowed(j) && j.attempts < j.max_attempts &&
    ((pending(j) && Date.parse(j.scheduled_for) <= nowMs) || (expired(j) && j.job_type !== 'publishing')))
    .sort((a, b) => Date.parse(a.scheduled_for) - Date.parse(b.scheduled_for) || a.id.localeCompare(b.id))[0];
  if (!candidate) return null;
  candidate.status = 'RUNNING';
  candidate.locked_at = nowIso;
  candidate.locked_by = workerId;
  candidate.attempts += 1;
  candidate.updated_at = nowIso;
  // Return an immutable claim snapshot (the stored job is mutated on later attempts).
  return JSON.parse(JSON.stringify(candidate));
}

/** Terminal transitions must be fenced by both worker ID and claim attempt. */
async function finishClaimedJob(
  jobId: string,
  lease: JobLease,
  succeeded: boolean,
  result: Record<string, any> | null,
  errorMessage: string | null,
  retryable: boolean
): Promise<DbJobQueue | null> {
  if (!lease?.locked_by || !Number.isSafeInteger(lease.attempts) || lease.attempts < 1) return null;
  const db = await getDbPool();
  if (db) {
    const connection = await db.getConnection();
    try {
      await connection.beginTransaction();
      const [rows]: any = await connection.query('SELECT * FROM job_queue WHERE id = ? LIMIT 1 FOR UPDATE', [jobId]);
      if (!rows.length || !matchesJobLease(rows[0], lease)) {
        await connection.rollback();
        return null;
      }
      const updated = buildJobTransition(decodeQueueRow(rows[0]), succeeded, result, errorMessage, retryable);
      await writeJobTransition(connection, updated);
      await connection.commit();
      return updated;
    } catch (err: any) {
      try { await connection.rollback(); } catch {}
      handleDbError('finishClaimedJob', err);
      throw err;
    } finally {
      connection.release();
    }
  }
  assertNotProductionFallback('finishClaimedJob');
  const index = inMemoryJobQueue.findIndex((job) => job.id === jobId);
  if (index < 0 || !matchesJobLease(inMemoryJobQueue[index], lease)) return null;
  const updated = buildJobTransition(inMemoryJobQueue[index], succeeded, result, errorMessage, retryable);
  inMemoryJobQueue[index] = updated;
  return JSON.parse(JSON.stringify(updated));
}

export async function completeJob(
  jobId: string,
  result: Record<string, any> | undefined,
  lease: JobLease
): Promise<DbJobQueue | null> {
  return finishClaimedJob(jobId, lease, true, result ?? null, null, false);
}

export async function failJob(
  jobId: string,
  errorMessage: string,
  retryable: boolean,
  lease: JobLease
): Promise<DbJobQueue | null> {
  return finishClaimedJob(jobId, lease, false, null, errorMessage, retryable);
}

export async function getJobById(jobId: string): Promise<DbJobQueue | null> {
  try {
    const db = await getDbPool();
    if (db) {
      const [rows]: any = await db.query('SELECT * FROM job_queue WHERE id = ? LIMIT 1', [jobId]);
      if (rows && rows.length > 0) {
        const row = rows[0];
        return {
          ...row,
          payload: typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload,
          result: typeof row.result === 'string' ? JSON.parse(row.result) : row.result,
        };
      }
      return null;
    }
  } catch (err: any) {
    handleDbError('getJobById', err);
  }

  assertNotProductionFallback('getJobById');
  return inMemoryJobQueue.find((j) => j.id === jobId) || null;
}

export async function getJobsByCompany(companyId: string, limit = 50): Promise<DbJobQueue[]> {
  try {
    const db = await getDbPool();
    if (db) {
      const [rows]: any = await db.query(
        'SELECT * FROM job_queue WHERE company_id = ? ORDER BY created_at DESC LIMIT ?',
        [companyId, limit]
      );
      if (rows && rows.length > 0) {
        return rows.map((row: any) => ({
          ...row,
          payload: typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload,
          result: typeof row.result === 'string' ? JSON.parse(row.result) : row.result,
        }));
      }
      return [];
    }
  } catch (err: any) {
    handleDbError('getJobsByCompany', err);
  }

  assertNotProductionFallback('getJobsByCompany');
  return inMemoryJobQueue
    .filter((j) => j.company_id === companyId)
    .slice(0, limit);
}

export async function cancelJob(jobId: string, companyId?: string): Promise<DbJobQueue | null> {
  const nowIso = new Date().toISOString();
  try {
    const db = await getDbPool();
    if (db) {
      const whereComp = companyId ? ' AND company_id = ?' : '';
      const params = companyId ? [jobId, companyId] : [jobId];
      const [updated] = await db.query<mysql.ResultSetHeader>(
        `UPDATE job_queue 
         SET status = 'CANCELLED', locked_at = NULL, locked_by = NULL, updated_at = NOW()
         WHERE id = ? AND status IN ('QUEUED', 'RETRY_WAIT') ${whereComp}`,
        params
      );
      if (updated.affectedRows !== 1) return null;
      const [rows]: any = await db.query(`SELECT * FROM job_queue WHERE id = ?${whereComp} LIMIT 1`, params);
      if (rows && rows.length > 0) {
        const row = rows[0];
        return {
          ...row,
          payload: typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload,
          result: typeof row.result === 'string' ? JSON.parse(row.result) : row.result,
        };
      }
      return null;
    }
  } catch (err: any) {
    handleDbError('cancelJob', err);
    throw err;
  }

  assertNotProductionFallback('cancelJob');

  const job = inMemoryJobQueue.find((j) => j.id === jobId && (!companyId || j.company_id === companyId));
  if (job && (job.status === 'QUEUED' || job.status === 'RETRY_WAIT')) {
    job.status = 'CANCELLED';
    job.locked_at = null;
    job.locked_by = null;
    job.updated_at = nowIso;
    return job;
  }
  return null;
}

export async function getPendingJobsCount(companyId?: string): Promise<{ queued: number; running: number; failed: number }> {
  try {
    const db = await getDbPool();
    if (db) {
      const whereComp = companyId ? 'WHERE company_id = ?' : '';
      const params = companyId ? [companyId] : [];
      const [rows]: any = await db.query(
        `SELECT status, COUNT(*) as cnt FROM job_queue ${whereComp} GROUP BY status`,
        params
      );
      const counts = { queued: 0, running: 0, failed: 0 };
      if (rows && Array.isArray(rows)) {
        for (const r of rows) {
          if (r.status === 'QUEUED' || r.status === 'RETRY_WAIT') counts.queued += Number(r.cnt);
          if (r.status === 'RUNNING') counts.running += Number(r.cnt);
          if (r.status === 'FAILED') counts.failed += Number(r.cnt);
        }
      }
      return counts;
    }
  } catch (err: any) {
    handleDbError('getPendingJobsCount', err);
  }

  assertNotProductionFallback('getPendingJobsCount');

  const list = companyId ? inMemoryJobQueue.filter((j) => j.company_id === companyId) : inMemoryJobQueue;
  return {
    queued: list.filter((j) => j.status === 'QUEUED' || j.status === 'RETRY_WAIT').length,
    running: list.filter((j) => j.status === 'RUNNING').length,
    failed: list.filter((j) => j.status === 'FAILED').length,
  };
}

// ---------------- SYSTEM SETTINGS (KEY-VALUE STORE) ---------------- //

const inMemorySystemSettings = new Map<string, string>();

export async function getSystemSetting(key: string): Promise<string | null> {
  if (!key) return null;
  try {
    const db = await getDbPool();
    if (db) {
      const [rows]: any = await db.query(
        'SELECT setting_value FROM system_settings WHERE setting_key = ? LIMIT 1',
        [key]
      );
      if (Array.isArray(rows) && rows.length > 0 && rows[0].setting_value !== undefined && rows[0].setting_value !== null) {
        return String(rows[0].setting_value);
      }
      return null;
    }
  } catch (err: any) {
    handleDbError('getSystemSetting', err);
    throw err;
  }

  assertNotProductionFallback('getSystemSetting');
  return inMemorySystemSettings.has(key) ? inMemorySystemSettings.get(key)! : null;
}

export async function setSystemSetting(
  key: string,
  value: string,
  options?: { type?: string; description?: string; isPublic?: boolean }
): Promise<void> {
  if (!key) return;
  const settingType = options?.type || 'string';
  const description = options?.description || null;
  const isPublic = options?.isPublic ? 1 : 0;
  try {
    const db = await getDbPool();
    if (db) {
      await db.query(
        `INSERT INTO system_settings (setting_key, setting_value, setting_type, is_public, description)
         VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           setting_value = VALUES(setting_value),
           setting_type = VALUES(setting_type),
           is_public = VALUES(is_public),
           description = COALESCE(VALUES(description), description)`,
        [key, value, settingType, isPublic, description]
      );
      return;
    }
  } catch (err: any) {
    handleDbError('setSystemSetting', err);
    throw err;
  }

  assertNotProductionFallback('setSystemSetting');
  inMemorySystemSettings.set(key, value);
}

export async function deleteSystemSetting(key: string): Promise<boolean> {
  if (!key) return false;
  try {
    const db = await getDbPool();
    if (db) {
      const [result]: any = await db.query('DELETE FROM system_settings WHERE setting_key = ?', [key]);
      return Boolean(result && result.affectedRows > 0);
    }
  } catch (err: any) {
    handleDbError('deleteSystemSetting', err);
    throw err;
  }

  assertNotProductionFallback('deleteSystemSetting');
  return inMemorySystemSettings.delete(key);
}

// ---------------- DURABLE GOOGLE OAUTH STATES ---------------- //

export interface DbGoogleOAuthState {
  state_hash: string;
  company_id: string;
  user_id: string;
  nonce_hash: string;
  redirect_uri: string;
  expires_at_ms: number;
  consumed_at_ms: number | null;
  created_at_ms: number;
}

const inMemoryGoogleOAuthStates = new Map<string, DbGoogleOAuthState>();
const MAX_IN_MEMORY_OAUTH_STATES = 500;
const OAUTH_STATE_RETENTION_MS = 60 * 60 * 1000;

export async function pruneExpiredGoogleOAuthStates(nowMs = Date.now()): Promise<void> {
  const cutoffMs = nowMs - OAUTH_STATE_RETENTION_MS;
  try {
    const db = await getDbPool();
    if (db) {
      await db.query(
        'DELETE FROM google_oauth_states WHERE expires_at_ms < ? OR (consumed_at_ms IS NOT NULL AND consumed_at_ms < ?)',
        [cutoffMs, cutoffMs]
      );
      return;
    }
  } catch (err: any) {
    handleDbError('pruneExpiredGoogleOAuthStates', err);
    throw err;
  }

  assertNotProductionFallback('pruneExpiredGoogleOAuthStates');
  for (const [key, entry] of inMemoryGoogleOAuthStates.entries()) {
    if (entry.expires_at_ms < cutoffMs || (entry.consumed_at_ms !== null && entry.consumed_at_ms < cutoffMs)) {
      inMemoryGoogleOAuthStates.delete(key);
    }
  }
}

export async function createGoogleOAuthStateRecord(record: {
  stateHash: string;
  companyId: string;
  userId: string;
  nonceHash: string;
  redirectUri: string;
  expiresAtMs: number;
  createdAtMs?: number;
}): Promise<void> {
  const createdAtMs = typeof record.createdAtMs === 'number' && Number.isFinite(record.createdAtMs)
    ? Math.floor(record.createdAtMs)
    : Date.now();
  const expiresAtMs = Math.floor(record.expiresAtMs);

  if (
    !/^[a-f0-9]{64}$/i.test(record.stateHash) ||
    !/^[a-f0-9]{64}$/i.test(record.nonceHash) ||
    !record.companyId.trim() ||
    !record.userId.trim() ||
    !record.redirectUri.trim() ||
    !Number.isFinite(expiresAtMs) ||
    expiresAtMs <= createdAtMs
  ) {
    throw new Error('INVALID_GOOGLE_OAUTH_STATE_RECORD');
  }

  try {
    const db = await getDbPool();
    if (db) {
      await db.query(
        `DELETE FROM google_oauth_states WHERE expires_at_ms < ?`,
        [createdAtMs - OAUTH_STATE_RETENTION_MS]
      );
      await db.query(
        `INSERT INTO google_oauth_states
         (state_hash, company_id, user_id, nonce_hash, redirect_uri, expires_at_ms, consumed_at_ms, created_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, NULL, ?)`,
        [
          record.stateHash.toLowerCase(),
          record.companyId.trim(),
          record.userId.trim(),
          record.nonceHash.toLowerCase(),
          record.redirectUri.trim(),
          expiresAtMs,
          createdAtMs,
        ]
      );
      return;
    }
  } catch (err: any) {
    handleDbError('createGoogleOAuthStateRecord', err);
    throw err;
  }

  assertNotProductionFallback('createGoogleOAuthStateRecord');
  for (const [key, entry] of inMemoryGoogleOAuthStates.entries()) {
    if (entry.expires_at_ms <= createdAtMs) {
      inMemoryGoogleOAuthStates.delete(key);
    }
  }
  while (inMemoryGoogleOAuthStates.size >= MAX_IN_MEMORY_OAUTH_STATES) {
    const oldest = inMemoryGoogleOAuthStates.keys().next().value;
    if (!oldest) break;
    inMemoryGoogleOAuthStates.delete(oldest);
  }
  inMemoryGoogleOAuthStates.set(record.stateHash.toLowerCase(), {
    state_hash: record.stateHash.toLowerCase(),
    company_id: record.companyId.trim(),
    user_id: record.userId.trim(),
    nonce_hash: record.nonceHash.toLowerCase(),
    redirect_uri: record.redirectUri.trim(),
    expires_at_ms: expiresAtMs,
    consumed_at_ms: null,
    created_at_ms: createdAtMs,
  });
}

/**
 * Atomically consumes a single-use Google OAuth state row by SHA-256 state hash.
 * Returns null if missing, expired, or already consumed (replay blocked).
 */
export async function consumeGoogleOAuthStateRecord(
  stateHash: string,
  nowMs = Date.now()
): Promise<DbGoogleOAuthState | null> {
  if (!/^[a-f0-9]{64}$/i.test(stateHash)) return null;
  const normalizedHash = stateHash.toLowerCase();
  const safeNow = Math.floor(nowMs);

  try {
    const db = await getDbPool();
    if (db) {
      const connection = await db.getConnection();
      try {
        await connection.beginTransaction();
        const [rows]: any = await connection.query(
          `SELECT state_hash, company_id, user_id, nonce_hash, redirect_uri, expires_at_ms, consumed_at_ms, created_at_ms
           FROM google_oauth_states
           WHERE state_hash = ?
           LIMIT 1
           FOR UPDATE`,
          [normalizedHash]
        );
        if (!Array.isArray(rows) || rows.length === 0) {
          await connection.commit();
          return null;
        }
        const row = rows[0];
        if (row.consumed_at_ms !== null && row.consumed_at_ms !== undefined) {
          await connection.commit();
          return null;
        }
        const expiresAtMs = Number(row.expires_at_ms);
        const [updateRes]: any = await connection.query(
          `UPDATE google_oauth_states
           SET consumed_at_ms = ?
           WHERE state_hash = ? AND consumed_at_ms IS NULL`,
          [safeNow, normalizedHash]
        );
        await connection.commit();
        if (!updateRes || Number(updateRes.affectedRows) !== 1) return null;
        if (!Number.isFinite(expiresAtMs) || expiresAtMs <= safeNow) return null;

        return {
          state_hash: String(row.state_hash),
          company_id: String(row.company_id),
          user_id: String(row.user_id),
          nonce_hash: String(row.nonce_hash),
          redirect_uri: String(row.redirect_uri),
          expires_at_ms: expiresAtMs,
          consumed_at_ms: safeNow,
          created_at_ms: Number(row.created_at_ms),
        };
      } catch (txErr) {
        try { await connection.rollback(); } catch {}
        throw txErr;
      } finally {
        connection.release();
      }
    }
  } catch (err: any) {
    handleDbError('consumeGoogleOAuthStateRecord', err);
    throw err;
  }

  assertNotProductionFallback('consumeGoogleOAuthStateRecord');
  const entry = inMemoryGoogleOAuthStates.get(normalizedHash);
  if (!entry) return null;
  if (entry.consumed_at_ms !== null) return null;
  entry.consumed_at_ms = safeNow;
  if (entry.expires_at_ms <= safeNow) return null;
  return { ...entry };
}







