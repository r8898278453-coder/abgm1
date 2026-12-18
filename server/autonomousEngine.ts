import { resolveGoogleReviewResource, approvedReplyMatches } from './googleReviewReadback';
import { resolveValidGoogleOAuthIntegration } from './googleOAuth';
import { confirmedGoogleReplyReceipt } from '../src/services/draftConsistency';
import { holidayAllowsDispatch } from './holidayPolicy';
import { getCompanyDataPayload, getDbPool, getSystemSetting, isProductionDatabaseMode, setSystemSetting } from './db';
import { reviewEvidenceState, scopedReviewEvidence } from './reviewEvidence';
import fs from 'fs';
import path from 'path';
import {
  getCompanyById,
  getCompanyIntegrations,
  getCompanyIntegration,
  getCompanyReviews,
  updateReviewReply,
  reserveGoogleReviewDispatch,
  completeGoogleReviewDispatch,
  getAllLeads,
  getLatestKeywordObservations,
  getLatestCompetitorObservations,
  createAutonomousRecommendationPair,
  getAutonomousRecommendationsByCompany,
  getAutonomousActionsByCompany,
  getAutonomousActionById,
  updateAutonomousAction,
  finalizeAutonomousExecution,
  claimAutonomousWhatsAppDispatch,
  hasWhatsAppServiceEligibility,
  recordAutonomousAuditLog,
  getAutonomousAuditLogsByCompany,
  getPostById,
  createContentPost,
  DbAutonomousRecommendation,
  DbAutonomousAction,
  DbAutonomousAuditLog,
} from './db';
import { getCompanyExternalAdCampaigns } from './adCampaignService';
import { sendWhatsAppCloudMessage, resolveWhatsAppCredentials } from './metaWhatsAppService';
import { executePublishingJob } from './publishingEngine';
import { readRankMetricEvidence } from './growthScoreEngine';

// Global emergency stop state, persisted atomically outside the public uploads directory
// and durably mirrored in MySQL system_settings.
function getEmergencyStopFilePath(): string {
  const customDir = process.env.EMERGENCY_STOP_RUNTIME_DIR?.trim();
  const baseDir = customDir ? path.resolve(customDir) : path.join(process.cwd(), '.runtime-state');
  return path.join(baseDir, 'emergency_stop.json');
}
const EMERGENCY_STOP_FILE = getEmergencyStopFilePath();
const LEGACY_EMERGENCY_STOP_FILE = path.join(process.cwd(), 'uploads', '.emergency_stop.json');
const EMERGENCY_STOP_SETTING_KEY = 'global_emergency_stop';
let globalEmergencyStop = false;
let emergencyStopPersistenceFailed = false;
let emergencyStopHydrated = false;
let emergencyStopRevision = 0;
let emergencyStopUpdatedAtMs = 0;
let emergencyStopMutationSeq = 0;
let emergencyStopLastStopSeq = 0;
let emergencyStopMutationChain: Promise<unknown> = Promise.resolve();

export interface EmergencyStopMemorySnapshot {
  globalEmergencyStop: boolean;
  emergencyStopPersistenceFailed: boolean;
  emergencyStopHydrated: boolean;
  emergencyStopRevision: number;
  emergencyStopUpdatedAtMs: number;
  emergencyStopMutationSeq: number;
  emergencyStopLastStopSeq: number;
}

export function getEmergencyStopMemorySnapshot(): EmergencyStopMemorySnapshot {
  return {
    globalEmergencyStop,
    emergencyStopPersistenceFailed,
    emergencyStopHydrated,
    emergencyStopRevision,
    emergencyStopUpdatedAtMs,
    emergencyStopMutationSeq,
    emergencyStopLastStopSeq,
  };
}

export function restoreEmergencyStopMemorySnapshot(snapshot: EmergencyStopMemorySnapshot): void {
  globalEmergencyStop = snapshot.globalEmergencyStop;
  emergencyStopPersistenceFailed = snapshot.emergencyStopPersistenceFailed;
  emergencyStopHydrated = snapshot.emergencyStopHydrated;
  emergencyStopRevision = snapshot.emergencyStopRevision;
  emergencyStopUpdatedAtMs = snapshot.emergencyStopUpdatedAtMs;
  emergencyStopMutationSeq = snapshot.emergencyStopMutationSeq;
  emergencyStopLastStopSeq = snapshot.emergencyStopLastStopSeq;
}

interface EmergencyStopRecord {
  globalEmergencyStop: boolean;
  updatedAt: string;
  revision?: number;
}

// Per-company action execution rate limiter (max 10 actions per minute per company)
const companyActionTimestamps = new Map<string, number[]>();

function parseEmergencyStopRecord(raw: string): EmergencyStopRecord {
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || typeof parsed.globalEmergencyStop !== 'boolean') {
    throw new Error('Invalid emergency stop payload schema');
  }
  const updatedAt = typeof parsed.updatedAt === 'string' && Number.isFinite(Date.parse(parsed.updatedAt))
    ? parsed.updatedAt
    : new Date(0).toISOString();
  const revision = typeof parsed.revision === 'number' && Number.isInteger(parsed.revision) && parsed.revision >= 0
    ? parsed.revision
    : 0;
  return {
    globalEmergencyStop: parsed.globalEmergencyStop,
    updatedAt,
    revision,
  };
}

function compareEmergencyStopRecords(a: EmergencyStopRecord, b: EmergencyStopRecord): number {
  const aMs = Date.parse(a.updatedAt) || 0;
  const bMs = Date.parse(b.updatedAt) || 0;
  if (aMs !== bMs) return aMs - bMs;
  const aRev = a.revision ?? 0;
  const bRev = b.revision ?? 0;
  if (aRev !== bRev) return aRev - bRev;
  // Tie-breaker: emergency stop (true) always wins over resume (false).
  if (a.globalEmergencyStop === b.globalEmergencyStop) return 0;
  return a.globalEmergencyStop ? 1 : -1;
}

function writeEmergencyStopFileAtomic(stopped: boolean, updatedAt: string, revision = 0): void {
  const dir = path.dirname(EMERGENCY_STOP_FILE);
  const temporaryFile = EMERGENCY_STOP_FILE + '.' + process.pid + '.' + Date.now() + '.' + Math.random().toString(36).slice(2, 8) + '.tmp';
  const payload = JSON.stringify({ globalEmergencyStop: stopped, updatedAt, revision });
  let fd: number | null = null;
  try {
    fs.mkdirSync(dir, { recursive: true });
    fd = fs.openSync(temporaryFile, 'wx', 0o600);
    fs.writeFileSync(fd, payload, 'utf-8');
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
    fs.renameSync(temporaryFile, EMERGENCY_STOP_FILE);
    // Best-effort parent directory fsync for crash durability on POSIX filesystems.
    try {
      const dirFd = fs.openSync(dir, 'r');
      try { fs.fsyncSync(dirFd); } finally { fs.closeSync(dirFd); }
    } catch {}
    // Read-back confirmation
    const verified = parseEmergencyStopRecord(fs.readFileSync(EMERGENCY_STOP_FILE, 'utf-8'));
    if (
      verified.globalEmergencyStop !== stopped ||
      verified.updatedAt !== updatedAt ||
      (verified.revision ?? 0) !== revision
    ) {
      throw new Error('Emergency stop file read-back mismatch');
    }
  } catch (err) {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch {}
    }
    try { fs.unlinkSync(temporaryFile); } catch {}
    throw err;
  }
}

function markEmergencyStopFailClosed(): void {
  globalEmergencyStop = true;
  emergencyStopPersistenceFailed = true;
}

function recordInMemoryState(record: EmergencyStopRecord): void {
  globalEmergencyStop = record.globalEmergencyStop;
  emergencyStopUpdatedAtMs = Math.max(emergencyStopUpdatedAtMs, Date.parse(record.updatedAt) || 0);
  emergencyStopRevision = Math.max(emergencyStopRevision, record.revision ?? 0);
}

function enqueueEmergencyStopMutation<T>(fn: () => Promise<T>): Promise<T> {
  const next = emergencyStopMutationChain.then(fn, fn);
  emergencyStopMutationChain = next.then(() => undefined, () => undefined);
  return next;
}

export function setGlobalEmergencyStop(stopped: boolean): boolean {
  if (typeof stopped !== 'boolean') {
    markEmergencyStopFailClosed();
    throw Object.assign(new Error('Emergency stop value must be boolean.'), { status: 400 });
  }
  // In production database mode, unawaited resume is forbidden because DB durability must be confirmed.
  if (isProductionDatabaseMode() && stopped === false) {
    markEmergencyStopFailClosed();
    throw Object.assign(new Error('Use persistGlobalEmergencyStop() to resume execution durably in production.'), { status: 503 });
  }
  const nowMs = Math.max(Date.now(), emergencyStopUpdatedAtMs + 1);
  const updatedAt = new Date(nowMs).toISOString();
  const nextRevision = emergencyStopRevision + 1;
  // Fail closed if persisting either an emergency stop or a resume fails.
  try {
    writeEmergencyStopFileAtomic(stopped, updatedAt, nextRevision);
    recordInMemoryState({ globalEmergencyStop: stopped, updatedAt, revision: nextRevision });
    emergencyStopPersistenceFailed = false;
    emergencyStopHydrated = true;
    // Best-effort mirror for non-production callers; production routes MUST await persistGlobalEmergencyStop().
    setSystemSetting(
      EMERGENCY_STOP_SETTING_KEY,
      JSON.stringify({ globalEmergencyStop: stopped, updatedAt, revision: nextRevision }),
      {
        type: 'json',
        description: 'Global emergency kill switch state for autonomous execution',
      }
    ).catch((dbErr: any) => {
      console.warn('[EmergencyStop] system_settings mirror notice:', dbErr?.message);
      if (isProductionDatabaseMode()) {
        markEmergencyStopFailClosed();
      }
    });
    return stopped;
  } catch {
    markEmergencyStopFailClosed();
    throw Object.assign(new Error('Emergency stop persistence failed; execution remains paused in this process.'), { status: 503 });
  }
}

/**
 * Durably persists global emergency stop state to MySQL system_settings (when configured or in production)
 * and the atomic local runtime file, with serialized ordering, monotonic revisioning, and read-back verification.
 * Fails closed on any error.
 */
export async function persistGlobalEmergencyStop(stopped: boolean): Promise<boolean> {
  if (typeof stopped !== 'boolean') {
    markEmergencyStopFailClosed();
    throw Object.assign(new Error('Emergency stop value must be boolean.'), { status: 400 });
  }
  const requestSeq = ++emergencyStopMutationSeq;
  if (stopped === true) {
    emergencyStopLastStopSeq = requestSeq;
  }
  const requestedAtMs = Date.now();
  return enqueueEmergencyStopMutation(async () => {
    const isProd = isProductionDatabaseMode();
    try {
      let highestMs = Math.max(requestedAtMs, emergencyStopUpdatedAtMs);
      let highestRev = emergencyStopRevision;

      // Read existing local record (ignore ENOENT; fail closed on unreadable/corrupt when attempting resume).
      let localCorrupt = false;
      try {
        const localRecord = parseEmergencyStopRecord(fs.readFileSync(EMERGENCY_STOP_FILE, 'utf-8'));
        highestMs = Math.max(highestMs, Date.parse(localRecord.updatedAt) || 0);
        highestRev = Math.max(highestRev, localRecord.revision ?? 0);
      } catch (localErr: any) {
        if (localErr?.code !== 'ENOENT') {
          localCorrupt = true;
        }
      }

      const db = await getDbPool();
      if (!db && isProd) {
        throw new Error('DATABASE_UNAVAILABLE: Cannot persist emergency stop durably without MySQL in production.');
      }

      if (db) {
        const currentDbRaw = await getSystemSetting(EMERGENCY_STOP_SETTING_KEY);
        if (currentDbRaw) {
          const currentDb = parseEmergencyStopRecord(currentDbRaw);
          const dbMs = Date.parse(currentDb.updatedAt) || 0;
          const dbRev = currentDb.revision ?? 0;
          // Cross-instance protection: never let an older/stale resume overwrite a newer emergency stop in DB.
          if (stopped === false && currentDb.globalEmergencyStop === true && dbMs > requestedAtMs) {
            recordInMemoryState(currentDb);
            writeEmergencyStopFileAtomic(true, currentDb.updatedAt, dbRev);
            emergencyStopPersistenceFailed = false;
            emergencyStopHydrated = true;
            return true;
          }
          highestMs = Math.max(highestMs, dbMs);
          highestRev = Math.max(highestRev, dbRev);
        }
      }

      // If a concurrent or newer stop was requested while this resume waited in queue, stop wins.
      if (stopped === false && emergencyStopLastStopSeq > requestSeq) {
        return true;
      }

      const effectiveMs = Math.max(Date.now(), highestMs + (highestMs >= Date.now() ? 1 : 0));
      const updatedAt = new Date(effectiveMs).toISOString();
      const nextRevision = highestRev + 1;
      const serialized = JSON.stringify({ globalEmergencyStop: stopped, updatedAt, revision: nextRevision });

      if (localCorrupt && stopped === false && isProd) {
        throw new Error('Local emergency stop state file is corrupt; explicit operator cleanup required before resuming in production.');
      }

      if (db) {
        await setSystemSetting(EMERGENCY_STOP_SETTING_KEY, serialized, {
          type: 'json',
          description: 'Global emergency kill switch state for autonomous execution',
        });
        const readBackRaw = await getSystemSetting(EMERGENCY_STOP_SETTING_KEY);
        if (!readBackRaw) {
          throw new Error('Emergency stop database read-back returned empty value.');
        }
        const readBack = parseEmergencyStopRecord(readBackRaw);
        if (
          readBack.globalEmergencyStop !== stopped ||
          readBack.updatedAt !== updatedAt ||
          (readBack.revision ?? 0) !== nextRevision
        ) {
          throw new Error('Emergency stop database read-back did not match written state.');
        }
      }

      writeEmergencyStopFileAtomic(stopped, updatedAt, nextRevision);
      recordInMemoryState({ globalEmergencyStop: stopped, updatedAt, revision: nextRevision });
      emergencyStopPersistenceFailed = false;
      emergencyStopHydrated = true;
      return stopped;
    } catch (err: any) {
      markEmergencyStopFailClosed();
      throw Object.assign(
        new Error(`Emergency stop durable persistence failed; execution remains paused. (${err?.message || 'unknown error'})`),
        { status: 503 }
      );
    }
  });
}

export function isGlobalEmergencyStopActive(): boolean {
  if (emergencyStopPersistenceFailed) return true;
  if (isProductionDatabaseMode() && !emergencyStopHydrated) return true;
  try {
    const raw = fs.readFileSync(EMERGENCY_STOP_FILE, 'utf-8');
    const parsed = parseEmergencyStopRecord(raw);
    recordInMemoryState(parsed);
  } catch (err: any) {
    // Missing file is normal for a fresh non-production installation. Corruption or unreadable state fails closed.
    if (err?.code !== 'ENOENT') {
      markEmergencyStopFailClosed();
      return true;
    }
    if (isProductionDatabaseMode() && !emergencyStopHydrated) {
      return true;
    }
  }
  return globalEmergencyStop;
}

/**
 * Authoritative async check that consults both durable database state (when configured)
 * and local runtime state. Fails closed on any read error, corruption, or DB unavailability.
 */
export async function isGlobalEmergencyStopActiveAsync(): Promise<boolean> {
  if (emergencyStopPersistenceFailed) return true;
  const isProd = isProductionDatabaseMode();
  let localState: EmergencyStopRecord | null = null;
  let localCorrupt = false;

  try {
    const raw = fs.readFileSync(EMERGENCY_STOP_FILE, 'utf-8');
    localState = parseEmergencyStopRecord(raw);
    recordInMemoryState(localState);
  } catch (err: any) {
    if (err?.code !== 'ENOENT') {
      localCorrupt = true;
      markEmergencyStopFailClosed();
      return true;
    }
  }

  try {
    const db = await getDbPool();
    if (!db) {
      if (isProd) {
        markEmergencyStopFailClosed();
        return true;
      }
      return localCorrupt ? true : globalEmergencyStop;
    }

    const dbRaw = await getSystemSetting(EMERGENCY_STOP_SETTING_KEY);
    if (!dbRaw) {
      emergencyStopHydrated = true;
      return localCorrupt ? true : globalEmergencyStop;
    }

    const dbState = parseEmergencyStopRecord(dbRaw);

    if (dbState.globalEmergencyStop === true) {
      recordInMemoryState(dbState);
      emergencyStopHydrated = true;
      try {
        if (!localState || localState.globalEmergencyStop !== true) {
          writeEmergencyStopFileAtomic(true, dbState.updatedAt, dbState.revision ?? 0);
        }
      } catch {
        markEmergencyStopFailClosed();
      }
      return true;
    }

    // Never let an older or tied DB false overwrite a stopped local file.
    if (localState?.globalEmergencyStop === true && compareEmergencyStopRecords(localState, dbState) >= 0) {
      recordInMemoryState(localState);
      emergencyStopHydrated = true;
      return true;
    }

    recordInMemoryState(dbState);
    emergencyStopHydrated = true;
    try {
      if (!localState || compareEmergencyStopRecords(dbState, localState) > 0) {
        writeEmergencyStopFileAtomic(dbState.globalEmergencyStop, dbState.updatedAt, dbState.revision ?? 0);
      }
    } catch {
      markEmergencyStopFailClosed();
      return true;
    }
    return globalEmergencyStop;
  } catch (err: any) {
    console.error('[EmergencyStop] Fail-closed due to durable read error:', err?.message);
    markEmergencyStopFailClosed();
    return true;
  }
}

export async function hydrateGlobalEmergencyStopFromDb(): Promise<void> {
  let legacyMigrationError: Error | null = null;
  let legacyMigratedStopped = false;
  let legacyRecord: EmergencyStopRecord | null = null;

  // One-time safe migration from legacy public uploads/.emergency_stop.json if present.
  // Never deletes a corrupt legacy file and never allows an upgrade to silently reset a stopped state.
  try {
    if (fs.existsSync(LEGACY_EMERGENCY_STOP_FILE)) {
      const legacyRaw = fs.readFileSync(LEGACY_EMERGENCY_STOP_FILE, 'utf-8');
      legacyRecord = parseEmergencyStopRecord(legacyRaw);

      let existingLocal: EmergencyStopRecord | null = null;
      if (fs.existsSync(EMERGENCY_STOP_FILE)) {
        existingLocal = parseEmergencyStopRecord(fs.readFileSync(EMERGENCY_STOP_FILE, 'utf-8'));
      }

      const mustPreserveLegacy =
        !existingLocal ||
        legacyRecord.globalEmergencyStop === true ||
        compareEmergencyStopRecords(legacyRecord, existingLocal) > 0;

      if (mustPreserveLegacy) {
        const effectiveRev = Math.max(legacyRecord.revision ?? 0, existingLocal?.revision ?? 0) + (legacyRecord.globalEmergencyStop ? 1 : 0);
        const effectiveUpdatedAt = legacyRecord.updatedAt || new Date().toISOString();
        writeEmergencyStopFileAtomic(legacyRecord.globalEmergencyStop, effectiveUpdatedAt, effectiveRev);
        recordInMemoryState({
          globalEmergencyStop: legacyRecord.globalEmergencyStop,
          updatedAt: effectiveUpdatedAt,
          revision: effectiveRev,
        });
        if (legacyRecord.globalEmergencyStop === true) {
          legacyMigratedStopped = true;
        }
      }
    }
  } catch (err: any) {
    console.error('[EmergencyStop] Legacy state migration failed; failing closed:', err?.message);
    markEmergencyStopFailClosed();
    legacyMigrationError = err instanceof Error ? err : new Error(String(err));
  }

  let localState: EmergencyStopRecord | null = null;
  let localCorrupt = false;
  try {
    const localRaw = fs.readFileSync(EMERGENCY_STOP_FILE, 'utf-8');
    localState = parseEmergencyStopRecord(localRaw);
    recordInMemoryState(localState);
  } catch (err: any) {
    if (err?.code !== 'ENOENT') {
      localCorrupt = true;
      markEmergencyStopFailClosed();
      console.error('[EmergencyStop] Local emergency stop file unreadable/corrupt; failing closed:', err?.message);
    }
  }

  const isProd = isProductionDatabaseMode();
  try {
    const db = await getDbPool();
    if (!db) {
      if (isProd) {
        markEmergencyStopFailClosed();
        throw new Error('DATABASE_UNAVAILABLE: Unable to hydrate emergency stop state in production.');
      }
      // Clean up legacy file only after safe atomic write succeeded and no DB mirror is required in non-prod.
      if (!legacyMigrationError && legacyRecord && fs.existsSync(LEGACY_EMERGENCY_STOP_FILE)) {
        try { fs.unlinkSync(LEGACY_EMERGENCY_STOP_FILE); } catch {}
      }
      if (!localCorrupt && !legacyMigrationError) {
        emergencyStopHydrated = true;
      }
      return;
    }

    const raw = await getSystemSetting(EMERGENCY_STOP_SETTING_KEY);
    if (!raw) {
      // Upgrade preservation: mirror an existing stopped local/legacy state upward to DB instead of leaving DB empty.
      if (!localCorrupt && !legacyMigrationError && localState?.globalEmergencyStop === true) {
        await setSystemSetting(
          EMERGENCY_STOP_SETTING_KEY,
          JSON.stringify(localState),
          { type: 'json', description: 'Global emergency kill switch state for autonomous execution' }
        );
      }
      if (!legacyMigrationError && legacyRecord && fs.existsSync(LEGACY_EMERGENCY_STOP_FILE)) {
        try { fs.unlinkSync(LEGACY_EMERGENCY_STOP_FILE); } catch {}
      }
      if (!localCorrupt && !legacyMigrationError) {
        emergencyStopHydrated = true;
      }
      return;
    }

    const dbState = parseEmergencyStopRecord(raw);

    if (localCorrupt || legacyMigrationError) {
      // Never allow DB false to overwrite corrupt local/legacy state during hydration; require explicit operator reset.
      markEmergencyStopFailClosed();
      return;
    }

    if (dbState.globalEmergencyStop === true) {
      writeEmergencyStopFileAtomic(true, dbState.updatedAt, dbState.revision ?? 0);
      recordInMemoryState(dbState);
      if (legacyRecord && fs.existsSync(LEGACY_EMERGENCY_STOP_FILE)) {
        try { fs.unlinkSync(LEGACY_EMERGENCY_STOP_FILE); } catch {}
      }
      emergencyStopHydrated = true;
      return;
    }

    // Preserve a stopped legacy/local state even if DB holds an older or un-migrated false value.
    if (legacyMigratedStopped || (localState?.globalEmergencyStop === true && compareEmergencyStopRecords(localState, dbState) >= 0)) {
      const preserved: EmergencyStopRecord = {
        globalEmergencyStop: true,
        updatedAt: new Date(Math.max(Date.now(), (localState ? Date.parse(localState.updatedAt) : 0), (Date.parse(dbState.updatedAt) || 0) + 1)).toISOString(),
        revision: Math.max(localState?.revision ?? 0, dbState.revision ?? 0) + 1,
      };
      await setSystemSetting(
        EMERGENCY_STOP_SETTING_KEY,
        JSON.stringify(preserved),
        { type: 'json', description: 'Global emergency kill switch state for autonomous execution' }
      );
      writeEmergencyStopFileAtomic(true, preserved.updatedAt, preserved.revision ?? 0);
      recordInMemoryState(preserved);
      if (legacyRecord && fs.existsSync(LEGACY_EMERGENCY_STOP_FILE)) {
        try { fs.unlinkSync(LEGACY_EMERGENCY_STOP_FILE); } catch {}
      }
      emergencyStopHydrated = true;
      return;
    }

    if (!localState || compareEmergencyStopRecords(dbState, localState) >= 0) {
      writeEmergencyStopFileAtomic(dbState.globalEmergencyStop, dbState.updatedAt, dbState.revision ?? 0);
      recordInMemoryState(dbState);
    }
    if (legacyRecord && fs.existsSync(LEGACY_EMERGENCY_STOP_FILE)) {
      try { fs.unlinkSync(LEGACY_EMERGENCY_STOP_FILE); } catch {}
    }
    emergencyStopHydrated = true;
  } catch (err: any) {
    console.error('[EmergencyStop] DB hydration failed; failing closed:', err?.message);
    markEmergencyStopFailClosed();
    throw err;
  }
}

/**
 * Validates rate limit for a company. Max 10 executions per 60 seconds.
 */
function checkActionRateLimit(companyId: string): boolean {
  const now = Date.now();
  const windowMs = 60000;
  const maxActions = 10;
  const history = companyActionTimestamps.get(companyId) || [];
  const recent = history.filter((t) => now - t < windowMs);
  if (recent.length >= maxActions) {
    return false;
  }
  recent.push(now);
  companyActionTimestamps.set(companyId, recent);
  return true;
}

export interface RunCycleResult {
  companyId: string;
  lifecycleStage: 'OBSERVE_DETECT_ANALYZE_RECOMMEND';
  observationsCount: number;
  recommendationsGenerated: number;
  recommendations: DbAutonomousRecommendation[];
  actionsCreated: number;
  status: 'SUCCESS' | 'INSUFFICIENT_EVIDENCE' | 'KILL_SWITCH_ACTIVE' | 'BLOCKED';
  message: string;
}

// A recommendation is not a provider receipt. Avoid repeating an existing
// non-rejected action for the same subject, including actions awaiting reconciliation.
export function hasExistingAutonomousSubject(actions: any[], companyId: string, type: string, subject: string): boolean {
  return actions.some(a => a && a.company_id === companyId && a.action_type === type &&
    a.approval_status !== 'rejected' && (type === 'review_reply' ? a.payload?.reviewId === subject :
      type === 'publish_post' ? typeof a.payload?.keyword === 'string' &&
        a.payload.keyword.trim().toLowerCase() === subject.trim().toLowerCase() :
      type === 'adjust_campaign' ? a.payload?.adCampaignId === subject : false));
}

export function buildReviewRecommendationEvidence(review: any, companyName: string) {
  const rating = typeof review.rating === 'number' && Number.isFinite(review.rating) &&
    review.rating >= 1 && review.rating <= 5 ? review.rating : null;
  const verified = reviewEvidenceState(review).providerVerified;
  const risk = rating === null || rating <= 3 ? 'medium' as const : 'low' as const;
  const author = typeof review.author === 'string' && review.author.trim() ? review.author.trim() : 'customer';
  const ratingLabel = rating === null ? 'rating unavailable' : rating + '★';
  return {
    rating, risk,
    observation: (verified ? 'Provider-verified' : 'Recorded') + ' customer review by ' + author +
      ' (' + ratingLabel + ') has no recorded reply.',
    recommendedAction: 'Review and record an owner reply to ' + author + '. External publication requires provider confirmation.',
    replyText: risk === 'medium'
      ? 'Thank you for sharing your feedback, ' + author + '. We appreciate the opportunity to understand your experience. Please contact our team if you would like to discuss it.'
      : 'Thank you for your feedback, ' + author + '! We appreciate your support of ' + companyName + '.',
  };
}

/**
 * OBSERVE -> DETECT -> ANALYZE -> RECOMMEND
 * Evaluates strictly verified database observations. Never invents observations.
 */
export async function runAutonomousCycle(
  companyId: string,
  approvalPolicy: {
    googlePosts?: 'auto' | 'approval';
    reviewReplies?: 'auto' | 'approval';
    socialPosts?: 'auto' | 'approval';
    promotionalOffers?: 'auto' | 'approval';
    profileEdits?: 'auto' | 'approval';
  } = {}
): Promise<RunCycleResult> {
  const company = await getCompanyById(companyId);
  if (!company) {
    return {
      companyId,
      lifecycleStage: 'OBSERVE_DETECT_ANALYZE_RECOMMEND',
      observationsCount: 0,
      recommendationsGenerated: 0,
      recommendations: [],
      actionsCreated: 0,
      status: 'BLOCKED',
      message: 'Company workspace does not exist.',
    };
  }

  // Check Kill Switch
  if (isGlobalEmergencyStopActive() || !company.autopilot_enabled || !await holidayAllowsDispatch(companyId, getCompanyDataPayload)) {
    return {
      companyId,
      lifecycleStage: 'OBSERVE_DETECT_ANALYZE_RECOMMEND',
      observationsCount: 0,
      recommendationsGenerated: 0,
      recommendations: [],
      actionsCreated: 0,
      status: 'KILL_SWITCH_ACTIVE',
      message: 'Autonomous engine is paused by emergency stop, workspace autopilot or holiday policy.',
    };
  }

  // 1. [OBSERVE] - Retrieve real grounded observations from DB
  const [rawKeywordObs, competitorObs, rawReviews, leads, adCampaigns, existingActions] = await Promise.all([
    getLatestKeywordObservations(companyId),
    getLatestCompetitorObservations(companyId),
    getCompanyReviews(companyId),
    getAllLeads(companyId),
    getCompanyExternalAdCampaigns(companyId),
    getAutonomousActionsByCompany(companyId),
  ]);
  const nowStr = new Date().toISOString();
  const keywordObs = readRankMetricEvidence(rawKeywordObs, companyId, nowStr);
  const reviews = scopedReviewEvidence(rawReviews, companyId, true).filter(r => r.company_id === companyId);

  const totalObservations =
    keywordObs.length + competitorObs.filter(o => o.company_id === companyId).length + reviews.length +
    leads.filter(l => l.company_id === companyId).length + adCampaigns.filter(a => a.company_id === companyId).length;

  // Zero-invention rule: If no real verified data points exist, return INSUFFICIENT_EVIDENCE
  if (totalObservations === 0) {
    return {
      companyId,
      lifecycleStage: 'OBSERVE_DETECT_ANALYZE_RECOMMEND',
      observationsCount: 0,
      recommendationsGenerated: 0,
      recommendations: [],
      actionsCreated: 0,
      status: 'INSUFFICIENT_EVIDENCE',
      message: 'No eligible recorded observations found for company. Zero synthetic recommendations produced.',
    };
  }

  const generatedRecommendations: DbAutonomousRecommendation[] = [];
  const createdActions: DbAutonomousAction[] = [];

  // 2. [DETECT] & 3. [ANALYZE] & 4. [RECOMMEND]

  // --- TRIGGER A: Unreplied Customer Reviews ---
  const unrepliedReviews = reviews.filter(
    (r) => reviewEvidenceState(r).mayCreateReply &&
      !hasExistingAutonomousSubject(existingActions, companyId, 'review_reply', r.id)
  );

  for (const review of unrepliedReviews.slice(0, 3)) {
    const evidence = buildReviewRecommendationEvidence(review, company.name);
    const risk = evidence.risk;
    // Local-only / unknown provenance replies always require a human review.
    const policy = approvalPolicy.reviewReplies || 'approval';
    const approvalReq: 'auto' | 'required' = risk === 'low' && policy === 'auto' &&
      reviewEvidenceState(review).providerDispatchEligible ? 'auto' : 'required';

    const pair = await createAutonomousRecommendationPair({
      company_id: companyId,
      observation: evidence.observation,
      evidence_ids: [review.id],
      source: 'reviews',
      timestamp: review.created_at || nowStr,
      recommended_action: evidence.recommendedAction,
      action_type: 'review_reply',
      action_payload: {
        reviewId: review.id,
        replyText: evidence.replyText,
        author: review.author,
        rating: evidence.rating,
        draftProvenance: 'DETERMINISTIC_TEMPLATE',
        externalReviewId: review.external_review_id || null,
      },
      affected_metric: 'Recorded review response; provider publication separately confirmed',
      confidence: 96,
      risk,
      approval_requirement: approvalReq,
      status: 'pending',
    });
    if (pair) {
      generatedRecommendations.push(pair.recommendation);
      createdActions.push(pair.action);
    }
  }

  // --- TRIGGER B: Uncontacted High-Intent CRM Leads ---
  const alreadyRecommendedLeads = new Set(existingActions.filter(a => a.company_id === companyId &&
    a.action_type === 'send_whatsapp' && a.approval_status !== 'rejected').map(a => a.payload?.leadId));
  const newHighIntentLeads = leads.filter(l => l.company_id === companyId && l.stage === 'new' &&
    l.intent_score >= 80 && normalizeAutonomousRecipient(l.phone) !== null && !alreadyRecommendedLeads.has(l.id));

  for (const lead of newHighIntentLeads.slice(0, 2)) {
    const risk: 'low' | 'medium' | 'high' = 'medium'; // Outbound messaging is medium risk
    const approvalReq: 'auto' | 'required' = 'required';

    const followUpMsg = `Namaste ${lead.name}! Thank you for your inquiry regarding ${lead.service || 'our services'} at ${company.name}. How can we assist you today?`;

    const pair = await createAutonomousRecommendationPair({
      company_id: companyId,
      observation: `High-intent inbound lead "${lead.name}" (Intent Score: ${lead.intent_score}/100) is pending in new stage.`,
      evidence_ids: [lead.id],
      source: 'leads_crm',
      timestamp: lead.created_at || nowStr,
      recommended_action: `Review a WhatsApp service reply for ${lead.name}; dispatch requires recent signed inbound evidence and no opt-out.`,
      action_type: 'send_whatsapp',
      action_payload: {
        leadId: lead.id,
        recipientPhone: lead.phone,
        message: followUpMsg,
      },
      affected_metric: 'Lead Conversion Speed & CRM Win Rate',
      confidence: 90,
      risk,
      approval_requirement: approvalReq,
      status: 'pending',
    });
    if (pair) {
      generatedRecommendations.push(pair.recommendation);
      createdActions.push(pair.action);
    }
  }

  // --- TRIGGER C: Local SEO Rank Drop or Map Pack Opportunity ---
  const seenKeywords = new Set<string>();
  const droppedKeywords = keywordObs.filter(k => {
    if (typeof k.keyword !== 'string' || !k.keyword.trim() || typeof k.id !== 'string' || !k.id.trim() || k.position <= 3) return false;
    const key = k.keyword.trim().toLowerCase();
    if (seenKeywords.has(key) || hasExistingAutonomousSubject(existingActions, companyId, 'publish_post', key)) return false;
    seenKeywords.add(key);
    return true;
  });
  for (const kw of droppedKeywords.slice(0, 2)) {
    const risk: 'low' | 'medium' | 'high' = 'low';
    const policy = approvalPolicy.googlePosts || 'approval';
    const approvalReq: 'auto' | 'required' = policy === 'auto' ? 'auto' : 'required';

    const postCaption = `Learn more about ${company.name} in ${company.city || 'your area'}. Contact our team to discuss your needs.`;

    const pair = await createAutonomousRecommendationPair({
      company_id: companyId,
      observation: `Tracked keyword "${kw.keyword}" was observed at position #${kw.position} (outside top 3 Map Pack).`,
      evidence_ids: [kw.id],
      source: 'local_seo',
      timestamp: kw.timestamp || nowStr,
      recommended_action: `Publish targeted Google Business update post targeting "${kw.keyword}" in ${company.city || 'local area'}.`,
      action_type: 'publish_post',
      action_payload: {
        keyword: kw.keyword,
        platforms: ['google'],
        caption: postCaption,
        title: `Local Update: ${kw.keyword}`,
        draftProvenance: 'DETERMINISTIC_TEMPLATE',
      },
      affected_metric: 'Google Maps Local 3-Pack Rank Position',
      confidence: 88,
      risk,
      approval_requirement: approvalReq,
      status: 'pending',
    });
    if (pair) {
      generatedRecommendations.push(pair.recommendation);
      createdActions.push(pair.action);
    }
  }

  // --- TRIGGER D: High-Risk Budget / Ad Campaign Optimization ---
  const activeAdsWithSpend = adCampaigns.filter(ad => ad.company_id === companyId &&
    ad.provider === 'meta_ads' && ad.status === 'ACTIVE' && typeof ad.spend === 'number' &&
    Number.isFinite(ad.spend) && ad.spend > 0 && ad.conversion_tracking_status === 'ACTIVE' &&
    ad.conversions === 0 && isFreshAdEvidence(ad.fetched_at) &&
    !hasExistingAutonomousSubject(existingActions, companyId, 'adjust_campaign', ad.id));
  for (const ad of activeAdsWithSpend.slice(0, 1)) {
    // Ad budget and mass marketing changes are strictly classified as HIGH risk
    const risk: 'low' | 'medium' | 'high' = 'high';
    const approvalReq: 'auto' | 'required' = 'required'; // HIGH RISK ALWAYS REQUIRES APPROVAL

    const pair = await createAutonomousRecommendationPair({
      company_id: companyId,
      observation: `Meta campaign "${ad.name}" reported spend ₹${ad.spend} and zero tracked purchases in its synchronized reporting window.`,
      evidence_ids: [ad.id],
      source: 'meta_ads',
      timestamp: ad.fetched_at || nowStr,
      recommended_action: `Review and explicitly approve pausing "${ad.name}" if appropriate. No budget reallocation is included.`,
      action_type: 'adjust_campaign',
      action_payload: {
        adCampaignId: ad.id,
        externalCampaignId: ad.external_campaign_id,
        adjustmentType: 'status_change',
        status: 'PAUSED',
        expectedStatus: 'ACTIVE',
        evidenceFetchedAt: ad.fetched_at,
      },
      affected_metric: 'Meta campaign configured status',
      confidence: 85,
      risk,
      approval_requirement: approvalReq,
      status: 'pending',
    });
    if (pair) {
      generatedRecommendations.push(pair.recommendation);
      createdActions.push(pair.action);
    }
  }

  // Record audit log for the cycle
  await recordAutonomousAuditLog({
    company_id: companyId,
    actor: 'system_autonomous_engine',
    event_type: 'RUN_AUTONOMOUS_CYCLE',
    details: {
      observationsEvaluated: totalObservations,
      recommendationsCount: generatedRecommendations.length,
      actionsCount: createdActions.length,
    },
  });

  return {
    companyId,
    lifecycleStage: 'OBSERVE_DETECT_ANALYZE_RECOMMEND',
    observationsCount: totalObservations,
    recommendationsGenerated: generatedRecommendations.length,
    recommendations: generatedRecommendations,
    actionsCreated: createdActions.length,
    status: 'SUCCESS',
    message: `Evaluated ${totalObservations} eligible recorded observations. Produced ${generatedRecommendations.length} grounded recommendations.`,
  };
}

// A status change requires current telemetry and an explicit, recent approval target.
export function isFreshAdEvidence(value: string | null | undefined, now = Date.now()): boolean {
  const age = now - Date.parse(value || '');
  return Number.isFinite(age) && age >= 0 && age <= 24 * 60 * 60 * 1000;
}

export async function executeVerifiedMetaCampaignStatusChange(action: DbAutonomousAction) {
  const blocked = (code: string, message: string) => ({ status: 'BLOCKED' as const, code, message });
  const payload = action.payload || {};
  if (action.approval_status !== 'approved') return blocked('BLOCKED_APPROVAL_REQUIRED', 'Campaign changes require explicit approval.');
  if (payload.adjustmentType !== 'status_change' || payload.status !== 'PAUSED' || payload.expectedStatus !== 'ACTIVE' ||
      typeof payload.externalCampaignId !== 'string' || !/^[0-9]+$/.test(payload.externalCampaignId) ||
      typeof payload.adCampaignId !== 'string' || !isFreshAdEvidence(payload.evidenceFetchedAt)) {
    return blocked('BLOCKED_UNSUPPORTED_CAMPAIGN_CHANGE', 'Only an explicitly approved pause with recent campaign evidence is supported.');
  }
  const targetId = payload.externalCampaignId;
  const candidates = (await getCompanyExternalAdCampaigns(action.company_id)).filter(ad =>
    ad.company_id === action.company_id && ad.provider === 'meta_ads' && ad.id === payload.adCampaignId &&
    ad.external_campaign_id === targetId && ad.fetched_at === payload.evidenceFetchedAt && ad.status === payload.expectedStatus);
  if (candidates.length !== 1 || action.source_evidence?.source !== 'meta_ads' ||
      !Array.isArray(action.source_evidence?.evidence_ids) ||
      !action.source_evidence.evidence_ids.includes(payload.adCampaignId) ||
      action.source_evidence.timestamp !== payload.evidenceFetchedAt) {
    return blocked('BLOCKED_CAMPAIGN_EVIDENCE_CHANGED', 'Current campaign ownership or approved evidence could not be confirmed.');
  }
  const integration = await getCompanyIntegration(action.company_id, 'meta_ads');
  const creds = integration?.credentials || {};
  const config = integration?.config || {};
  const token = creds.access_token || creds.accessToken;
  const account = creds.ad_account_id || creds.adAccountId || config.ad_account_id || config.adAccountId;
  if (typeof token !== 'string' || !token.trim() || typeof account !== 'string' || !/^(act_)?[0-9]+$/.test(account)) {
    return blocked('BLOCKED_PROVIDER_NOT_CONFIGURED', 'Company Meta Ads credentials are not configured.');
  }
  const accountId = account.replace(/^act_/, '');
  const endpoint = 'https://graph.facebook.com/v21.0/' + targetId;
  const headers = { Authorization: 'Bearer ' + token.trim(), 'Content-Type': 'application/json', Accept: 'application/json' };
  const read = async () => {
    const response = await fetch(endpoint + '?fields=id,account_id,status', {
      method: 'GET', headers, redirect: 'error', signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error('META_CAMPAIGN_READ_UNCONFIRMED');
    const data = await response.json();
    if (data?.error || data.id !== targetId || String(data.account_id || '').replace(/^act_/, '') !== accountId) {
      throw new Error('META_CAMPAIGN_OWNERSHIP_UNCONFIRMED');
    }
    return data;
  };
  const before = await read();
  if (before.status !== payload.expectedStatus) return blocked('BLOCKED_CAMPAIGN_STATUS_CHANGED', 'Provider campaign status changed since approval.');
  const company = await getCompanyById(action.company_id);
  if (!company?.autopilot_enabled || isGlobalEmergencyStopActive() || !await holidayAllowsDispatch(action.company_id, getCompanyDataPayload)) return blocked('BLOCKED_KILL_SWITCH', 'Execution paused before provider dispatch.');
  const response = await fetch(endpoint, {
    method: 'POST', headers, redirect: 'error', signal: AbortSignal.timeout(10000),
    body: JSON.stringify({ status: payload.status }),
  });
  const data = await response.json();
  if (!response.ok || data?.error || data?.success !== true) throw new Error('META_CAMPAIGN_WRITE_UNCONFIRMED');
  const after = await read();
  if (after.status !== payload.status) throw new Error('META_CAMPAIGN_STATUS_UNCONFIRMED');
  return { status: 'EXECUTED' as const, providerResponse: {
    provider: 'meta_marketing_api', targetId, accountId, adjustmentType: 'status_change',
    previousStatus: before.status, confirmedStatus: after.status, verified: true,
  } };
}

// Do not infer a country code or accept an arbitrary outbound recipient.
export function normalizeAutonomousRecipient(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\+?[0-9 ()-]+$/.test(value)) return null;
  const digits = value.replace(/[^0-9]/g, '');
  return /^[1-9][0-9]{10,14}$/.test(digits) ? digits : null;
}

export async function dispatchApprovedLeadFollowup(action: DbAutonomousAction) {
  const blocked = (code: string, message: string) => ({ status: 'BLOCKED' as const, code, message });
  const { leadId, recipientPhone, message } = action.payload || {};
  if (action.approval_status !== 'approved') return blocked('BLOCKED_APPROVAL_REQUIRED', 'WhatsApp follow-up requires explicit approval.');
  const recipient = normalizeAutonomousRecipient(recipientPhone);
  if (typeof leadId !== 'string' || !leadId.trim() || !recipient || typeof message !== 'string' ||
      !message.trim() || message.length > 4096 || action.source_evidence?.source !== 'leads_crm' ||
      !Array.isArray(action.source_evidence?.evidence_ids) || !action.source_evidence.evidence_ids.includes(leadId)) {
    return blocked('BLOCKED_LEAD_EVIDENCE_INVALID', 'Approved lead, recipient and message evidence are required.');
  }
  const lead = (await getAllLeads(action.company_id)).find(l => l.id === leadId && l.company_id === action.company_id);
  if (!lead || lead.stage !== 'new' || normalizeAutonomousRecipient(lead.phone) !== recipient) {
    return blocked('BLOCKED_LEAD_EVIDENCE_CHANGED', 'Lead ownership, stage or recipient changed since recommendation.');
  }
  const creds = await resolveWhatsAppCredentials(action.company_id);
  if (!creds.configured || !/^[0-9]+$/.test(creds.phoneNumberId)) {
    return blocked('BLOCKED_PROVIDER_NOT_CONFIGURED', 'Company WhatsApp Cloud API credentials are not configured.');
  }
  const company = await getCompanyById(action.company_id);
  if (!company?.autopilot_enabled || isGlobalEmergencyStopActive() || !await holidayAllowsDispatch(action.company_id, getCompanyDataPayload)) return blocked('BLOCKED_KILL_SWITCH', 'Execution paused before provider dispatch.');
  if (!await hasWhatsAppServiceEligibility(action.company_id, creds.phoneNumberId, recipient, leadId)) {
    return blocked('BLOCKED_WHATSAPP_SERVICE_ELIGIBILITY', 'Recent signed inbound service evidence is missing, expired, superseded or opted out.');
  }
  if (!await claimAutonomousWhatsAppDispatch(action.company_id, leadId, action.id, recipient)) {
    return blocked('BLOCKED_DUPLICATE_OR_CHANGED_LEAD', 'Initial follow-up already reserved or lead/action evidence changed.');
  }
  // A claim is durable even if a stop or uncertain provider failure follows.
  if (isGlobalEmergencyStopActive() || !(await getCompanyById(action.company_id))?.autopilot_enabled || !await holidayAllowsDispatch(action.company_id, getCompanyDataPayload)) {
    return blocked('BLOCKED_KILL_SWITCH', 'Execution paused after reservation; manual reconciliation required.');
  }
  if (!await hasWhatsAppServiceEligibility(action.company_id, creds.phoneNumberId, recipient, leadId)) {
    return blocked('BLOCKED_WHATSAPP_SERVICE_ELIGIBILITY', 'Service eligibility changed after reservation; no message dispatched.');
  }
  const response = await sendWhatsAppCloudMessage(creds, { to: recipient, message, companyId: action.company_id });
  if (response.success !== true || typeof response.messageId !== 'string' || !response.messageId.trim()) {
    throw new Error('WHATSAPP_DISPATCH_NOT_CONFIRMED');
  }
  // Provider acceptance is not a delivery receipt or evidence of conversion.
  return { status: 'EXECUTED' as const, providerResponse: {
    provider: 'meta_whatsapp_cloud_api', leadId, messageId: response.messageId,
    senderId: creds.phoneNumberId, recipientId: recipient,
    dispatchStatus: 'ACCEPTED', deliveryStatus: 'UNCONFIRMED', verified: true,
  } };
}

export interface ExecutionResult {
  actionId: string;
  companyId: string;
  lifecycleStage: 'APPROVE_EXECUTE_VERIFY_MEASURE';
  status: 'EXECUTED' | 'BLOCKED' | 'FAILED';
  verificationState: 'verified' | 'failed' | 'unavailable' | 'unverified';
  code: string;
  reason?: string;
  message: string;
  providerResponse?: any;
  affectedMetric?: string;
  measuredDelta?: string;
}

/**
 * APPROVE -> EXECUTE -> VERIFY -> MEASURE
 * Enforces the 8-Stage Outbound Execution Gate:
 * 1. Authentication
 * 2. Authorization (tenant isolation)
 * 3. Kill Switch
 * 4. Approval Policy (High-risk strictly requires approval)
 * 5. Rate Limit
 * 6. Idempotency
 * 7. Provider Availability Check
 * 8. Audit Logging & Real Verification
 */
// Only explicitly recorded pre-dispatch configuration blocks can be retried.
// Never infer safety from a legacy error string or a blocked state alone.
export function canRetryAutonomousConfigurationBlock(action: DbAutonomousAction): boolean {
  return action.execution_state === 'blocked' && action.verification_state === 'unavailable' &&
    action.approval_status === 'approved' &&
    ['send_whatsapp', 'adjust_campaign'].includes(action.action_type) &&
    action.provider_response?.dispatchStatus === 'NOT_ATTEMPTED' &&
    action.provider_response?.blockCode === 'BLOCKED_PROVIDER_NOT_CONFIGURED' &&
    action.provider_response?.retryEligible === true;
}

export async function executeAutonomousAction(
  actionId: string,
  context?: {
    userId?: string;
    companyId?: string;
    isPlatformAdmin?: boolean;
    actor?: string;
  }
): Promise<ExecutionResult> {
  const storedAction = await getAutonomousActionById(actionId);
  const action = storedAction ? { ...storedAction } : null;
  if (!action) {
    return {
      actionId,
      companyId: context?.companyId || '',
      lifecycleStage: 'APPROVE_EXECUTE_VERIFY_MEASURE',
      status: 'BLOCKED',
      verificationState: 'unavailable',
      code: 'ACTION_NOT_FOUND',
      reason: 'ACTION_NOT_FOUND',
      message: 'Action record does not exist.',
    };
  }

  const effectiveCompanyId = context?.companyId || action.company_id;
  const isPlatformAdmin = context?.isPlatformAdmin ?? (!context?.companyId);

  // Gate 1 & 2: Multi-Tenant Authorization
  if (action.company_id !== effectiveCompanyId && !isPlatformAdmin) {
    return {
      actionId,
      companyId: action.company_id,
      lifecycleStage: 'APPROVE_EXECUTE_VERIFY_MEASURE',
      status: 'BLOCKED',
      verificationState: 'unavailable',
      code: 'UNAUTHORIZED_TENANT',
      reason: 'UNAUTHORIZED_TENANT',
      message: 'Access denied: tenant ID mismatch.',
    };
  }

  const company = await getCompanyById(action.company_id);
  if (!company) {
    return {
      actionId,
      companyId: action.company_id,
      lifecycleStage: 'APPROVE_EXECUTE_VERIFY_MEASURE',
      status: 'BLOCKED',
      verificationState: 'unavailable',
      code: 'COMPANY_NOT_FOUND',
      reason: 'COMPANY_NOT_FOUND',
      message: 'Company workspace not found.',
    };
  }

  // Gate 6: Idempotency (Never re-execute already executed actions)
  if (action.execution_state === 'executed') {
    return {
      actionId,
      companyId: action.company_id,
      lifecycleStage: 'APPROVE_EXECUTE_VERIFY_MEASURE',
      status: 'EXECUTED',
      verificationState: action.verification_state,
      code: 'ALREADY_EXECUTED',
      message: 'Action has already been executed idempotently.',
      providerResponse: action.provider_response,
    };
  }

  // A failed or in-flight dispatch is not automatically replayable.
  if (!['idle', 'queued'].includes(action.execution_state) && !canRetryAutonomousConfigurationBlock(action)) {
    return {
      actionId, companyId: action.company_id, lifecycleStage: 'APPROVE_EXECUTE_VERIFY_MEASURE',
      status: 'BLOCKED', verificationState: 'unverified', code: 'ACTION_NOT_REPLAYABLE',
      message: 'Action is in progress or requires reconciliation before another dispatch.',
    };
  }

  // Gate 3: Kill Switch & Emergency Stop
  if (isGlobalEmergencyStopActive() || !company.autopilot_enabled || !await holidayAllowsDispatch(action.company_id, getCompanyDataPayload)) {
    return {
      actionId,
      companyId: action.company_id,
      lifecycleStage: 'APPROVE_EXECUTE_VERIFY_MEASURE',
      status: 'BLOCKED',
      verificationState: 'unavailable',
      code: 'BLOCKED_KILL_SWITCH',
      reason: 'GLOBAL_KILL_SWITCH_ACTIVE',
      message: 'Execution aborted: emergency stop, company autopilot or holiday policy blocks dispatch.',
    };
  }

  // Gate 4: Approval Policy
  // If action is pending_approval or rejected, block execution unless explicitly approved
  if (action.approval_status !== 'approved' && action.approval_status !== 'auto_approved') {
    return {
      actionId,
      companyId: action.company_id,
      lifecycleStage: 'APPROVE_EXECUTE_VERIFY_MEASURE',
      status: 'BLOCKED',
      verificationState: 'unverified',
      code: 'BLOCKED_APPROVAL_REQUIRED',
      reason: 'APPROVAL_REQUIRED',
      message: 'Action cannot execute: requires explicit user approval.',
    };
  }

  // Gate 5: Rate Limiting
  if (!checkActionRateLimit(action.company_id)) {
    return {
      actionId,
      companyId: action.company_id,
      lifecycleStage: 'APPROVE_EXECUTE_VERIFY_MEASURE',
      status: 'BLOCKED',
      verificationState: 'unverified',
      code: 'BLOCKED_RATE_LIMITED',
      message: 'Rate limit exceeded for company workspace. Retry in 60s.',
    };
  }

  // Atomic compare-and-set: only one caller may acquire the execution claim.
  const claimed = await updateAutonomousAction(actionId, { execution_state: 'executing', error: null, provider_response: null, verification_state: 'unverified' }, action);
  if (!claimed) {
    return {
      actionId, companyId: action.company_id, lifecycleStage: 'APPROVE_EXECUTE_VERIFY_MEASURE',
      status: 'BLOCKED', verificationState: 'unverified', code: 'ACTION_STATE_CHANGED',
      message: 'Action changed before execution could be claimed. Refresh its status.',
    };
  }

  const nowIso = new Date().toISOString();
  let finalizationStarted = false;
  const finalizeOutcome = async (outcome: Parameters<typeof finalizeAutonomousExecution>[1]) => {
    finalizationStarted = true;
    const saved = await finalizeAutonomousExecution(action, outcome, context?.actor || context?.userId || 'autonomous-engine');
    if (!saved || saved.execution_state !== outcome.state || saved.verification_state !== outcome.verification) {
      throw new Error('AUTONOMOUS_FINALIZATION_UNCONFIRMED');
    }
    return saved;
  };
  const unconfirmedFinalization = (): ExecutionResult => ({
    actionId, companyId: action.company_id, lifecycleStage: 'APPROVE_EXECUTE_VERIFY_MEASURE',
    status: 'BLOCKED', verificationState: 'unavailable', code: 'ACTION_FINALIZATION_UNCONFIRMED',
    message: 'Execution outcome persistence could not be confirmed. Refresh the action and reconcile provider evidence; do not replay.',
  });

  // Gate 7: Provider Availability & Real Outbound Execution
  try {
    if (action.action_type === 'review_reply') {
      const { reviewId, replyText, externalReviewId } = action.payload || {};
      if (typeof reviewId !== 'string' || !reviewId.trim() || typeof replyText !== 'string' || !replyText.trim()) {
        throw new Error('Invalid review reply payload: reviewId and replyText are required');
      }

      const targetReview = scopedReviewEvidence(await getCompanyReviews(action.company_id), action.company_id, true).find(review => review.id === reviewId && review.company_id === action.company_id);
      if (!targetReview) throw new Error('Review does not belong to the action workspace.');
      if (!reviewEvidenceState(targetReview).mayCreateReply) throw new Error('REVIEW_ALREADY_REPLIED_OR_UNCERTAIN');
      if (externalReviewId && externalReviewId !== targetReview.external_review_id) throw new Error('REVIEW_PROVIDER_ID_MISMATCH');

      let replyStatus: 'LOCAL_ONLY' | 'GOOGLE_PUBLISHED' | 'GOOGLE_VERIFIED' | 'FAILED' = 'LOCAL_ONLY';
      let liveGoogleSync = false;
      let googleError: string | null = null;

      // Check if Google Business Profile OAuth API is configured for this tenant (auto-refresh if needed)
      const gmbIntegration = await resolveValidGoogleOAuthIntegration(action.company_id);
      const providerReviewId = reviewEvidenceState(targetReview).providerDispatchEligible ? targetReview.external_review_id : null;
      const resource = providerReviewId ? resolveGoogleReviewResource(gmbIntegration, action.company_id, providerReviewId) : null;
      if (providerReviewId && resource) {
        const latestCompany = await getCompanyById(action.company_id);
        if (!latestCompany?.autopilot_enabled || isGlobalEmergencyStopActive() || !await holidayAllowsDispatch(action.company_id, getCompanyDataPayload)) throw new Error('REVIEW_DISPATCH_PAUSED');
        if (!await reserveGoogleReviewDispatch(action.company_id, reviewId, providerReviewId, replyText.trim())) {
          throw new Error('REVIEW_DISPATCH_RESERVATION_REJECTED');
        }
        // Recheck after the durable claim. A stop here retains the claim, without sending.
        if (!await holidayAllowsDispatch(action.company_id, getCompanyDataPayload) || isGlobalEmergencyStopActive() ||
            !(await getCompanyById(action.company_id))?.autopilot_enabled) throw new Error('REVIEW_DISPATCH_RESERVED_PAUSED');
        try {
          const gmbUrl = resource.url + '/reply';
          const gmbRes = await fetch(gmbUrl, {
            method: 'PUT',
            headers: {
              Authorization: `Bearer ${resource.token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ comment: replyText.trim() }),
            redirect: 'error', signal: AbortSignal.timeout(6000),
          });
          const receipt = await gmbRes.json().catch(() => null);
          if (confirmedGoogleReplyReceipt(gmbRes.ok, receipt, replyText.trim()) && approvedReplyMatches(receipt, replyText.trim())) {
            replyStatus = 'GOOGLE_PUBLISHED';
            liveGoogleSync = true;
          } else {
            googleError = `Google API returned HTTP ${gmbRes.status}`;
            throw new Error('GOOGLE_REPLY_NOT_CONFIRMED');
          }
        } catch (apiErr: any) {
          throw new Error('GOOGLE_REPLY_NOT_CONFIRMED');
        }
      }

      if (!liveGoogleSync && (!await holidayAllowsDispatch(action.company_id, getCompanyDataPayload) ||
          isGlobalEmergencyStopActive() || !(await getCompanyById(action.company_id))?.autopilot_enabled)) throw new Error('REVIEW_DISPATCH_PAUSED');
      const updated = liveGoogleSync && providerReviewId
        ? await completeGoogleReviewDispatch(action.company_id, reviewId, providerReviewId, replyText.trim())
        : await updateReviewReply(reviewId, replyText.trim(), action.company_id, replyStatus, true);
      if (!updated) {
        throw new Error(liveGoogleSync ? 'GOOGLE_REPLY_RECEIPT_PERSISTENCE_UNCONFIRMED' : 'Review record not found or reply update failed in database');
      }

      // Record success with genuine provider sync information
      const providerResp = {
        provider: liveGoogleSync ? 'google_business_profile_oauth' : 'local_crm_database',
        reviewId,
        repliedAt: nowIso,
        verified: true, // Confirms this action's stored outcome, not necessarily external publication.
        providerPublicationConfirmed: liveGoogleSync,
        replyStatus,
        liveGoogleSync,
        googleError,
        note: liveGoogleSync
          ? 'Review reply published directly to Google Business Profile via OAuth2 API.'
          : 'Review reply committed to CRM database as LOCAL_ONLY (GBP OAuth not configured or unverified).',
      };

      await finalizeOutcome({ state: 'executed', verification: 'verified', providerResponse: providerResp });

      return {
        actionId,
        companyId: action.company_id,
        lifecycleStage: 'APPROVE_EXECUTE_VERIFY_MEASURE',
        status: 'EXECUTED',
        verificationState: 'verified',
        code: 'EXECUTION_SUCCESS',
        message: liveGoogleSync ? 'Google reply accepted and recorded in CRM.' : 'Review reply saved locally only; not published to Google.',
        providerResponse: providerResp,
        affectedMetric: liveGoogleSync ? 'Google reply acceptance' : 'Local CRM reply record',
      };
    } else if (action.action_type === 'send_whatsapp') {
      const result = await dispatchApprovedLeadFollowup(action);
      if (result.status === 'BLOCKED') {
        await finalizeOutcome({ state: 'blocked', verification: 'unavailable', error: result.message,
          // Both adapters return this exact code before a reservation or provider mutation.
          providerResponse: result.code === 'BLOCKED_PROVIDER_NOT_CONFIGURED'
            ? { dispatchStatus: 'NOT_ATTEMPTED', blockCode: result.code, retryEligible: true }
            : { blockCode: result.code, retryEligible: false },
        });
        return {
          actionId, companyId: action.company_id, lifecycleStage: 'APPROVE_EXECUTE_VERIFY_MEASURE',
          status: 'BLOCKED', verificationState: 'unavailable', code: result.code, message: result.message,
        };
      }
      let providerResp = result.providerResponse;
      const saved = await finalizeOutcome({ state: 'executed', verification: 'verified', providerResponse: providerResp });
      // A signed delivery receipt may arrive before or after finalization. A readback failure cannot undo the committed result.
      providerResp = saved.provider_response || providerResp;
      try { providerResp = (await getAutonomousActionById(actionId))?.provider_response || providerResp; } catch {}
      return {
        actionId, companyId: action.company_id, lifecycleStage: 'APPROVE_EXECUTE_VERIFY_MEASURE',
        status: 'EXECUTED', verificationState: 'verified', code: 'EXECUTION_SUCCESS',
        message: 'WhatsApp dispatch accepted by Meta. Delivery: ' + (providerResp.deliveryStatus || 'UNCONFIRMED') + '. Conversion remains unconfirmed.',
        providerResponse: providerResp, affectedMetric: 'WhatsApp dispatch acceptance',
      };
    } else if (action.action_type === 'publish_post') {
      const payload = action.payload || {};
      let targetPost = payload.postId ? await getPostById(payload.postId) : null;
      if (payload.postId && (!targetPost || targetPost.company_id !== action.company_id)) {
        throw new Error('Content post does not belong to the action workspace or no longer exists.');
      }
      if (!targetPost) {
        const currentCompany = await getCompanyById(action.company_id);
        if (!currentCompany?.autopilot_enabled || isGlobalEmergencyStopActive() || !await holidayAllowsDispatch(action.company_id, getCompanyDataPayload)) {
          throw new Error('PUBLISHING_DISPATCH_PAUSED');
        }
        targetPost = await createContentPost({
          company_id: action.company_id,
          title: payload.title || `Autonomous Post: ${payload.keyword || 'Local Update'}`,
          platforms: Array.isArray(payload.platforms) ? payload.platforms : ['google'],
          caption: payload.caption || `Top-rated services in ${company.city || 'your area'} from ${company.name}.`,
          // Keep newly generated posts out of the scheduler until this action dispatches.
          status: 'draft',
          scheduled_date: new Date().toISOString().split('T')[0],
          scheduled_time: `${new Date().toISOString().split('T')[0]} 10:00:00`,
          time_slot: '10:00 AM',
          hashtags: Array.isArray(payload.hashtags) ? payload.hashtags : [],
        });
      }

      // Recheck the kill switch after resolving or creating the target post.
      const latestCompany = await getCompanyById(action.company_id);
      if (!latestCompany?.autopilot_enabled || isGlobalEmergencyStopActive() || !await holidayAllowsDispatch(action.company_id, getCompanyDataPayload)) {
        throw new Error('PUBLISHING_DISPATCH_PAUSED');
      }

      // Revalidate the current action and tenant policy at every provider dispatch.
      const pubResult = await executePublishingJob(targetPost, {
        triggeredBy: 'autonomous-engine',
        dispatchGuard: async (post) => {
          if (post.company_id !== action.company_id || isGlobalEmergencyStopActive()) return false;
          const [currentCompany, currentAction] = await Promise.all([
            getCompanyById(action.company_id),
            getAutonomousActionById(actionId),
          ]);
          return Boolean(currentCompany?.autopilot_enabled &&
            currentAction?.company_id === action.company_id &&
            currentAction.execution_state === 'executing' &&
            currentAction.approval_status === action.approval_status &&
            !isGlobalEmergencyStopActive() && await holidayAllowsDispatch(action.company_id, getCompanyDataPayload));
        },
      });

      if (pubResult.overallStatus === 'PUBLISHED') {
        const providerResp = {
          provider: 'canonical_publishing_engine',
          postId: targetPost.id,
          overallStatus: pubResult.overallStatus,
          platformResults: pubResult.platformResults,
          publishedAt: nowIso,
          verified: true,
        };

        await finalizeOutcome({ state: 'executed', verification: 'verified', providerResponse: providerResp });

        return {
          actionId,
          companyId: action.company_id,
          lifecycleStage: 'APPROVE_EXECUTE_VERIFY_MEASURE',
          status: 'EXECUTED',
          verificationState: 'verified',
          code: 'EXECUTION_SUCCESS',
          message: `Post successfully published and confirmed by external provider (Post ID: ${targetPost.id}).`,
          providerResponse: providerResp,
          affectedMetric: 'Local SEO & Social Velocity',
          measuredDelta: '+1 Published Post',
        };
      } else {
        const errorDetails = pubResult.message || 'All target platforms failed or unconfigured.';
        const saved = await finalizeOutcome({
          state: 'failed', verification: pubResult.overallStatus === 'FAILED' ? 'failed' : 'unavailable',
          error: errorDetails,
          providerResponse: { postId: targetPost.id, platformResults: pubResult.platformResults, status: pubResult.overallStatus },
        });

        return {
          actionId,
          companyId: action.company_id,
          lifecycleStage: 'APPROVE_EXECUTE_VERIFY_MEASURE',
          status: 'FAILED',
          verificationState: saved.verification_state,
          code: pubResult.overallStatus === 'FAILED' ? 'PUBLISHING_PROVIDER_FAILED' : 'PUBLISHING_OUTCOME_UNCONFIRMED',
          message: `Publishing failed: ${errorDetails}`,
          providerResponse: { platformResults: pubResult.platformResults },
        };
      }
    } else if (action.action_type === 'adjust_campaign') {
      const result = await executeVerifiedMetaCampaignStatusChange(action);
      if (result.status === 'BLOCKED') {
        await finalizeOutcome({ state: 'blocked', verification: 'unavailable', error: result.message,
          // Both adapters return this exact code before a reservation or provider mutation.
          providerResponse: result.code === 'BLOCKED_PROVIDER_NOT_CONFIGURED'
            ? { dispatchStatus: 'NOT_ATTEMPTED', blockCode: result.code, retryEligible: true }
            : { blockCode: result.code, retryEligible: false },
        });
        return {
          actionId, companyId: action.company_id, lifecycleStage: 'APPROVE_EXECUTE_VERIFY_MEASURE',
          status: 'BLOCKED', verificationState: 'unavailable', code: result.code, message: result.message,
        };
      }
      const providerResp = result.providerResponse;
      await finalizeOutcome({ state: 'executed', verification: 'verified', providerResponse: providerResp });
      return {
        actionId, companyId: action.company_id, lifecycleStage: 'APPROVE_EXECUTE_VERIFY_MEASURE',
        status: 'EXECUTED', verificationState: 'verified', code: 'EXECUTION_SUCCESS',
        message: 'Meta campaign pause confirmed by provider readback.',
        providerResponse: providerResp, affectedMetric: 'Meta campaign configured status',
      };
    } else {
      // Unknown or unsupported action type -> Strictly BLOCKED with no fake execution
      await finalizeOutcome({ state: 'blocked', verification: 'unavailable',
        error: `Action type "${action.action_type}" has no registered outbound provider execution adapter.` });

      return {
        actionId,
        companyId: action.company_id,
        lifecycleStage: 'APPROVE_EXECUTE_VERIFY_MEASURE',
        status: 'BLOCKED',
        verificationState: 'unavailable',
        code: 'UNSUPPORTED_ACTION_TYPE',
        message: `Autonomous action "${action.action_type}" is not supported by any active provider adapter.`,
      };
    }
  } catch (err: any) {
    // Never convert a failed/uncertain finalization into another state write.
    if (finalizationStarted) return unconfirmedFinalization();
    // An exception during dispatch does not establish that the provider did nothing.
    const errorMsg = err?.message || 'Execution outcome could not be confirmed';
    try {
      await finalizeOutcome({ state: 'failed', verification: 'unavailable', error: errorMsg });
    } catch {
      return unconfirmedFinalization();
    }
    return {
      actionId, companyId: action.company_id, lifecycleStage: 'APPROVE_EXECUTE_VERIFY_MEASURE',
      status: 'FAILED', verificationState: 'unavailable', code: 'PROVIDER_EXECUTION_FAILED',
      message: 'Execution outcome could not be confirmed. Reconcile before attempting another dispatch.',
    };
  }
}
