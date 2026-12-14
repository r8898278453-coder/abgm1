import fs from 'fs';
import path from 'path';
import {
  getCompanyById,
  getCompanyIntegrations,
  getCompanyIntegration,
  getCompanyReviews,
  updateReviewReply,
  getAllLeads,
  getLatestKeywordObservations,
  getLatestCompetitorObservations,
  createAutonomousRecommendation,
  getAutonomousRecommendationsByCompany,
  updateAutonomousRecommendationStatus,
  createAutonomousAction,
  getAutonomousActionsByCompany,
  getAutonomousActionById,
  updateAutonomousAction,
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

// Global emergency stop state, persisted atomically on the shared application filesystem.
const EMERGENCY_STOP_FILE = path.join(process.cwd(), 'uploads', '.emergency_stop.json');
let globalEmergencyStop = false;
let emergencyStopPersistenceFailed = false;

// Per-company action execution rate limiter (max 10 actions per minute per company)
const companyActionTimestamps = new Map<string, number[]>();

export function setGlobalEmergencyStop(stopped: boolean): boolean {
  const temporaryFile = EMERGENCY_STOP_FILE + '.' + process.pid + '.' + Date.now() + '.tmp';
  // Fail closed if persisting either an emergency stop or a resume fails.
  try {
    fs.mkdirSync(path.dirname(EMERGENCY_STOP_FILE), { recursive: true });
    fs.writeFileSync(temporaryFile, JSON.stringify({ globalEmergencyStop: stopped, updatedAt: new Date().toISOString() }), { flag: 'wx' });
    fs.renameSync(temporaryFile, EMERGENCY_STOP_FILE);
    globalEmergencyStop = stopped;
    emergencyStopPersistenceFailed = false;
    return stopped;
  } catch (err) {
    globalEmergencyStop = true;
    emergencyStopPersistenceFailed = true;
    try { fs.unlinkSync(temporaryFile); } catch {}
    throw Object.assign(new Error('Emergency stop persistence failed; execution remains paused in this process.'), { status: 503 });
  }
}

export function isGlobalEmergencyStopActive(): boolean {
  if (emergencyStopPersistenceFailed) return true;
  try {
    const raw = fs.readFileSync(EMERGENCY_STOP_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    if (typeof parsed?.globalEmergencyStop !== 'boolean') throw new Error('Invalid emergency stop state');
    globalEmergencyStop = parsed.globalEmergencyStop;
  } catch (err: any) {
    // Missing file is normal for a fresh installation. Corruption or unreadable state is not.
    if (err?.code !== 'ENOENT') globalEmergencyStop = true;
  }
  return globalEmergencyStop;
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
  const verified = review.provenance_status === 'GOOGLE_VERIFIED' &&
    typeof review.external_review_id === 'string' && Boolean(review.external_review_id.trim());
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
  if (isGlobalEmergencyStopActive() || !company.autopilot_enabled) {
    return {
      companyId,
      lifecycleStage: 'OBSERVE_DETECT_ANALYZE_RECOMMEND',
      observationsCount: 0,
      recommendationsGenerated: 0,
      recommendations: [],
      actionsCreated: 0,
      status: 'KILL_SWITCH_ACTIVE',
      message: 'Autonomous engine is currently paused by emergency kill switch or disabled on company.',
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
  const reviews = rawReviews.filter(r => r && r.company_id === companyId && typeof r.id === 'string' && r.id.trim());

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
    (r) => !r.replied && (!r.reply_text || r.reply_text.trim().length === 0) &&
      !hasExistingAutonomousSubject(existingActions, companyId, 'review_reply', r.id)
  );

  for (const review of unrepliedReviews.slice(0, 3)) {
    const evidence = buildReviewRecommendationEvidence(review, company.name);
    const risk = evidence.risk;
    // Local-only / unknown provenance replies always require a human review.
    const policy = approvalPolicy.reviewReplies || 'approval';
    const approvalReq: 'auto' | 'required' = risk === 'low' && policy === 'auto' &&
      review.provenance_status === 'GOOGLE_VERIFIED' && review.external_review_id?.trim() ? 'auto' : 'required';

    const rec = await createAutonomousRecommendation({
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
      },
      affected_metric: 'Reputation & Google Local Review Response Rate',
      confidence: 96,
      risk,
      approval_requirement: approvalReq,
      status: 'pending',
    });

    generatedRecommendations.push(rec);

    const action = await createAutonomousAction({
      company_id: companyId,
      recommendation_id: rec.id,
      action_type: 'review_reply',
      payload: rec.action_payload,
      source_evidence: {
        evidence_ids: [review.id],
        source: 'reviews',
        observation: rec.observation,
        timestamp: rec.timestamp,
      },
      approval_status: approvalReq === 'auto' ? 'auto_approved' : 'pending_approval',
      execution_state: 'idle',
      verification_state: 'unverified',
    });

    createdActions.push(action);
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

    const rec = await createAutonomousRecommendation({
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

    generatedRecommendations.push(rec);

    const action = await createAutonomousAction({
      company_id: companyId,
      recommendation_id: rec.id,
      action_type: 'send_whatsapp',
      payload: rec.action_payload,
      source_evidence: {
        evidence_ids: [lead.id],
        source: 'leads_crm',
        observation: rec.observation,
        timestamp: rec.timestamp,
      },
      approval_status: 'pending_approval',
      execution_state: 'idle',
      verification_state: 'unverified',
    });

    createdActions.push(action);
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

    const rec = await createAutonomousRecommendation({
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
      },
      affected_metric: 'Google Maps Local 3-Pack Rank Position',
      confidence: 88,
      risk,
      approval_requirement: approvalReq,
      status: 'pending',
    });

    generatedRecommendations.push(rec);

    const action = await createAutonomousAction({
      company_id: companyId,
      recommendation_id: rec.id,
      action_type: 'publish_post',
      payload: rec.action_payload,
      source_evidence: {
        evidence_ids: [kw.id],
        source: 'local_seo',
        observation: rec.observation,
        timestamp: rec.timestamp,
      },
      approval_status: approvalReq === 'auto' ? 'auto_approved' : 'pending_approval',
      execution_state: 'idle',
      verification_state: 'unverified',
    });

    createdActions.push(action);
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

    const rec = await createAutonomousRecommendation({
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

    generatedRecommendations.push(rec);

    const action = await createAutonomousAction({
      company_id: companyId,
      recommendation_id: rec.id,
      action_type: 'adjust_campaign',
      payload: rec.action_payload,
      source_evidence: {
        evidence_ids: [ad.id],
        source: 'meta_ads',
        observation: rec.observation,
        timestamp: rec.timestamp,
      },
      approval_status: 'pending_approval',
      execution_state: 'idle',
      verification_state: 'unverified',
    });

    createdActions.push(action);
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
  if (!company?.autopilot_enabled || isGlobalEmergencyStopActive()) return blocked('BLOCKED_KILL_SWITCH', 'Execution paused before provider dispatch.');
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
  if (!company?.autopilot_enabled || isGlobalEmergencyStopActive()) return blocked('BLOCKED_KILL_SWITCH', 'Execution paused before provider dispatch.');
  if (!await hasWhatsAppServiceEligibility(action.company_id, creds.phoneNumberId, recipient, leadId)) {
    return blocked('BLOCKED_WHATSAPP_SERVICE_ELIGIBILITY', 'Recent signed inbound service evidence is missing, expired, superseded or opted out.');
  }
  if (!await claimAutonomousWhatsAppDispatch(action.company_id, leadId, action.id, recipient)) {
    return blocked('BLOCKED_DUPLICATE_OR_CHANGED_LEAD', 'Initial follow-up already reserved or lead/action evidence changed.');
  }
  // A claim is durable even if a stop or uncertain provider failure follows.
  if (isGlobalEmergencyStopActive() || !(await getCompanyById(action.company_id))?.autopilot_enabled) {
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
  if (!['idle', 'queued', 'blocked'].includes(action.execution_state)) {
    return {
      actionId, companyId: action.company_id, lifecycleStage: 'APPROVE_EXECUTE_VERIFY_MEASURE',
      status: 'BLOCKED', verificationState: 'unverified', code: 'ACTION_NOT_REPLAYABLE',
      message: 'Action is in progress or requires reconciliation before another dispatch.',
    };
  }

  // Gate 3: Kill Switch & Emergency Stop
  if (isGlobalEmergencyStopActive() || !company.autopilot_enabled) {
    return {
      actionId,
      companyId: action.company_id,
      lifecycleStage: 'APPROVE_EXECUTE_VERIFY_MEASURE',
      status: 'BLOCKED',
      verificationState: 'unavailable',
      code: 'BLOCKED_KILL_SWITCH',
      reason: 'GLOBAL_KILL_SWITCH_ACTIVE',
      message: 'Execution aborted: Emergency stop or company autopilot kill switch is ACTIVE.',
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
  const claimed = await updateAutonomousAction(actionId, { execution_state: 'executing', error: null }, action);
  if (!claimed) {
    return {
      actionId, companyId: action.company_id, lifecycleStage: 'APPROVE_EXECUTE_VERIFY_MEASURE',
      status: 'BLOCKED', verificationState: 'unverified', code: 'ACTION_STATE_CHANGED',
      message: 'Action changed before execution could be claimed. Refresh its status.',
    };
  }

  const nowIso = new Date().toISOString();

  // Gate 7: Provider Availability & Real Outbound Execution
  try {
    if (action.action_type === 'review_reply') {
      const { reviewId, replyText, externalReviewId } = action.payload || {};
      if (typeof reviewId !== 'string' || !reviewId.trim() || typeof replyText !== 'string' || !replyText.trim()) {
        throw new Error('Invalid review reply payload: reviewId and replyText are required');
      }

      const targetReview = (await getCompanyReviews(action.company_id)).find(review => review.id === reviewId && review.company_id === action.company_id);
      if (!targetReview) throw new Error('Review does not belong to the action workspace.');
      if (targetReview.replied || targetReview.reply_text?.trim()) throw new Error('REVIEW_ALREADY_REPLIED');
      if (externalReviewId && externalReviewId !== targetReview.external_review_id) throw new Error('REVIEW_PROVIDER_ID_MISMATCH');

      let replyStatus: 'LOCAL_ONLY' | 'GOOGLE_PUBLISHED' | 'GOOGLE_VERIFIED' | 'FAILED' = 'LOCAL_ONLY';
      let liveGoogleSync = false;
      let googleError: string | null = null;

      // Check if Google Business Profile OAuth API is configured for this tenant
      const gmbIntegration = await getCompanyIntegration(action.company_id, 'google_gmb_oauth');
      const oauthToken = gmbIntegration?.credentials?.oauthToken;
      const accountId = gmbIntegration?.credentials?.accountId;
      const locationId = gmbIntegration?.credentials?.locationId;

      const providerReviewId = targetReview.provenance_status === 'GOOGLE_VERIFIED' ? targetReview.external_review_id : null;
      if (oauthToken && accountId && locationId && providerReviewId) {
        const latestCompany = await getCompanyById(action.company_id);
        if (!latestCompany?.autopilot_enabled || isGlobalEmergencyStopActive()) throw new Error('REVIEW_DISPATCH_PAUSED');
        try {
          const gmbUrl = `https://mybusiness.googleapis.com/v4/${encodeURIComponent(accountId)}/${encodeURIComponent(locationId)}/reviews/${encodeURIComponent(providerReviewId)}/reply`;
          const gmbRes = await fetch(gmbUrl, {
            method: 'PUT',
            headers: {
              Authorization: `Bearer ${oauthToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ comment: replyText }),
            redirect: 'error', signal: AbortSignal.timeout(6000),
          });
          if (gmbRes.ok) {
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

      const updated = await updateReviewReply(reviewId, replyText.trim(), action.company_id, replyStatus);
      if (!updated) {
        throw new Error('Review record not found or reply update failed in database');
      }

      // Record success with genuine provider sync information
      const providerResp = {
        provider: liveGoogleSync ? 'google_business_profile_oauth' : 'local_crm_database',
        reviewId,
        repliedAt: nowIso,
        verified: true,
        replyStatus,
        liveGoogleSync,
        googleError,
        note: liveGoogleSync
          ? 'Review reply published directly to Google Business Profile via OAuth2 API.'
          : 'Review reply committed to CRM database as LOCAL_ONLY (GBP OAuth not configured or unverified).',
      };

      const saved = await updateAutonomousAction(actionId, {
        execution_state: 'executed',
        verification_state: 'verified',
        provider_response: providerResp,
        executed_at: nowIso,
        error: null,
      }, { ...action, execution_state: 'executing' });
      if (!saved || saved.execution_state !== 'executed' || saved.verification_state !== 'verified') {
        throw new Error('REVIEW_ACTION_STATE_NOT_CONFIRMED');
      }

      if (action.recommendation_id) {
        await updateAutonomousRecommendationStatus(action.recommendation_id, 'executed');
      }

      // Gate 8: Immutable Audit Logging
      await recordAutonomousAuditLog({
        company_id: action.company_id,
        action_id: actionId,
        actor: context?.actor || context?.userId || 'autonomous-engine',
        event_type: 'ACTION_EXECUTED_VERIFIED',
        details: {
          actionType: action.action_type,
          providerResponse: providerResp,
        },
      });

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
      const expected = { ...action, execution_state: 'executing' as const };
      if (result.status === 'BLOCKED') {
        const saved = await updateAutonomousAction(actionId, {
          execution_state: 'blocked', verification_state: 'unavailable', error: result.message,
        }, expected);
        if (!saved) throw new Error('WHATSAPP_ACTION_STATE_NOT_CONFIRMED');
        return {
          actionId, companyId: action.company_id, lifecycleStage: 'APPROVE_EXECUTE_VERIFY_MEASURE',
          status: 'BLOCKED', verificationState: 'unavailable', code: result.code, message: result.message,
        };
      }
      let providerResp = result.providerResponse;
      const saved = await updateAutonomousAction(actionId, {
        execution_state: 'executed', verification_state: 'verified',
        provider_response: providerResp, executed_at: new Date().toISOString(), error: null,
      }, expected);
      if (!saved || saved.execution_state !== 'executed' || saved.verification_state !== 'verified') {
        throw new Error('WHATSAPP_ACTION_STATE_NOT_CONFIRMED');
      }
      // The confirmed readback may already contain an early signed delivery receipt.
      providerResp = saved.provider_response || providerResp;
      if (action.recommendation_id) await updateAutonomousRecommendationStatus(action.recommendation_id, 'executed');
      await recordAutonomousAuditLog({
        company_id: action.company_id, action_id: actionId,
        actor: context?.actor || context?.userId || 'autonomous-engine',
        event_type: 'ACTION_EXECUTED_VERIFIED',
        details: { actionType: action.action_type, providerResponse: providerResp },
      });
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
        if (!currentCompany?.autopilot_enabled || isGlobalEmergencyStopActive()) {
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
      if (!latestCompany?.autopilot_enabled || isGlobalEmergencyStopActive()) {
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
            !isGlobalEmergencyStopActive());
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

        const saved = await updateAutonomousAction(actionId, {
          execution_state: 'executed',
          verification_state: 'verified',
          provider_response: providerResp,
          executed_at: nowIso,
          error: null,
        }, { ...action, execution_state: 'executing' });
        if (!saved || saved.execution_state !== 'executed' || saved.verification_state !== 'verified') {
          throw new Error('PUBLISHING_ACTION_STATE_NOT_CONFIRMED');
        }

        if (action.recommendation_id) {
          await updateAutonomousRecommendationStatus(action.recommendation_id, 'executed');
        }

        await recordAutonomousAuditLog({
          company_id: action.company_id,
          action_id: actionId,
          actor: context?.actor || context?.userId || 'autonomous-engine',
          event_type: 'ACTION_EXECUTED_VERIFIED',
          details: {
            actionType: action.action_type,
            providerResponse: providerResp,
          },
        });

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
        const saved = await updateAutonomousAction(actionId, {
          execution_state: 'failed',
          verification_state: pubResult.overallStatus === 'FAILED' ? 'failed' : 'unavailable',
          error: errorDetails,
          provider_response: { postId: targetPost.id, platformResults: pubResult.platformResults, status: pubResult.overallStatus },
        }, { ...action, execution_state: 'executing' });
        if (!saved || saved.execution_state !== 'failed') {
          throw new Error('PUBLISHING_ACTION_STATE_NOT_CONFIRMED');
        }

        await recordAutonomousAuditLog({
          company_id: action.company_id,
          action_id: actionId,
          actor: context?.actor || context?.userId || 'autonomous-engine',
          event_type: 'ACTION_EXECUTION_FAILED',
          details: {
            actionType: action.action_type,
            error: errorDetails,
          },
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
      const expected = { ...action, execution_state: 'executing' as const };
      if (result.status === 'BLOCKED') {
        const saved = await updateAutonomousAction(actionId, {
          execution_state: 'blocked', verification_state: 'unavailable', error: result.message,
        }, expected);
        if (!saved) throw new Error('CAMPAIGN_ACTION_STATE_NOT_CONFIRMED');
        return {
          actionId, companyId: action.company_id, lifecycleStage: 'APPROVE_EXECUTE_VERIFY_MEASURE',
          status: 'BLOCKED', verificationState: 'unavailable', code: result.code, message: result.message,
        };
      }
      const providerResp = result.providerResponse;
      const saved = await updateAutonomousAction(actionId, {
        execution_state: 'executed', verification_state: 'verified',
        provider_response: providerResp, executed_at: new Date().toISOString(), error: null,
      }, expected);
      if (!saved || saved.execution_state !== 'executed' || saved.verification_state !== 'verified') {
        throw new Error('CAMPAIGN_ACTION_STATE_NOT_CONFIRMED');
      }
      if (action.recommendation_id) await updateAutonomousRecommendationStatus(action.recommendation_id, 'executed');
      await recordAutonomousAuditLog({
        company_id: action.company_id, action_id: actionId,
        actor: context?.actor || context?.userId || 'autonomous-engine',
        event_type: 'ACTION_EXECUTED_VERIFIED',
        details: { actionType: action.action_type, providerResponse: providerResp },
      });
      return {
        actionId, companyId: action.company_id, lifecycleStage: 'APPROVE_EXECUTE_VERIFY_MEASURE',
        status: 'EXECUTED', verificationState: 'verified', code: 'EXECUTION_SUCCESS',
        message: 'Meta campaign pause confirmed by provider readback.',
        providerResponse: providerResp, affectedMetric: 'Meta campaign configured status',
      };
    } else {
      // Unknown or unsupported action type -> Strictly BLOCKED with no fake execution
      await updateAutonomousAction(actionId, {
        execution_state: 'blocked',
        verification_state: 'unavailable',
        error: `Action type "${action.action_type}" has no registered outbound provider execution adapter.`,
      });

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
    const errorMsg = err?.message || 'Execution failed';
    await updateAutonomousAction(actionId, {
      execution_state: 'failed',
      verification_state: 'failed',
      error: errorMsg,
    }, { ...action, execution_state: 'executing' });

    await recordAutonomousAuditLog({
      company_id: action.company_id,
      action_id: actionId,
      actor: context?.actor || context?.userId || 'autonomous-engine',
      event_type: 'ACTION_EXECUTION_FAILED',
      details: {
        actionType: action.action_type,
        error: errorMsg,
      },
    });

    return {
      actionId,
      companyId: action.company_id,
      lifecycleStage: 'APPROVE_EXECUTE_VERIFY_MEASURE',
      status: 'FAILED',
      verificationState: 'failed',
      code: 'PROVIDER_EXECUTION_FAILED',
      message: `Execution failed: ${errorMsg}`,
    };
  }
}
