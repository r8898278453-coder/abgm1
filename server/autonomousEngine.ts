import {autonomousDraftKnowledge,autonomousDraftKnowledgeCurrent} from './knowledgeDrafts';
import {readKnowledgeFactsSql} from './knowledgeFacts';
import {admitClientAction} from './clientPolicy';
import {readAutonomousPublicationAcceptance} from './publishingClaims';
import {createHash} from 'node:crypto';
import {platformDateKey} from '../shared/platformTime';
import {readAutomaticPublishingControls} from './publishingExecutionControls';
import {clientActiveForExecution} from './clientActivity';
import {googleBusinessBinding} from './googleBusinessAccess';
import {changeMetaCampaignStatus,claimMetaCampaignWrite,verifyMetaCampaignClaim,tenantMetaAdsCredentials} from './metaAdsControl';
import {autonomousReviewClaim,dispatchAutonomousReviewReply,reviewNeedsHumanReview,verifyAutonomousReviewClaim} from './autonomousReviewReply';
import {dispatchAutonomousMessage,readAutonomousMessageAcceptance} from './autonomousMessageDispatch';
import {
  getDbPool,
  getCompanyById,
  getCompanyDataPayload,
  getCompanyIntegrations,
  getCompanyIntegration,
  getCompanyReviews,
  getReviewById,
  getAllLeads,
  getLatestKeywordObservations,
  getLatestCompetitorObservations,
  createAutonomousRecommendation,
  writeAutonomousCycle,
  hasAutonomousRecommendationEvidence,
  getAutonomousRecommendationsByCompany,
  settleAutonomousExecution,
  createAutonomousAction,
  getAutonomousActionsByCompany,
  getAutonomousActionById,
  updateAutonomousAction,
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

import {isGlobalEmergencyStopActive} from './executionStop';
export {setGlobalEmergencyStop,isGlobalEmergencyStopActive} from './executionStop';

// Per-company action execution rate limiter (max 10 actions per minute per company)
const companyActionTimestamps = new Map<string, number[]>();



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

/**
 * OBSERVE -> DETECT -> ANALYZE -> RECOMMEND
 * Evaluates strictly verified database observations. Never invents observations.
 */
async function autonomousHolidayPaused(companyId: string): Promise<boolean> {
  const pool = await getDbPool();
  if (pool) return (await readAutomaticPublishingControls(pool,companyId)).holiday;
  const settings = (await getCompanyDataPayload(companyId))?.engine_settings;
  if (settings === undefined) return false;
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return true;
  const pause = (settings as {isHolidayPaused?: unknown}).isHolidayPaused;
  return pause !== undefined && pause !== false;
}

export async function runAutonomousCycle(companyId: string): Promise<RunCycleResult> {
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
  if (isGlobalEmergencyStopActive() || !company.autopilot_enabled || await autonomousHolidayPaused(companyId)) {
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

  if (!await clientActiveForExecution(companyId)) {
    return {companyId,lifecycleStage:'OBSERVE_DETECT_ANALYZE_RECOMMEND',
      observationsCount:0,recommendationsGenerated:0,recommendations:[],actionsCreated:0,
      status:'BLOCKED',message:'Workspace execution policy is inactive or unavailable.'};
  }

  // 1. [OBSERVE] - Retrieve real grounded observations from DB
  const [keywordObs, competitorObs, reviews, leads, adCampaigns] = await Promise.all([
    getLatestKeywordObservations(companyId),
    getLatestCompetitorObservations(companyId),
    getCompanyReviews(companyId),
    getAllLeads(companyId),
    getCompanyExternalAdCampaigns(companyId),
  ]);

  const totalObservations =
    keywordObs.length + competitorObs.length + reviews.length + leads.length + adCampaigns.length;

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
      message: 'No verified telemetry observations found for company. Zero synthetic recommendations produced.',
    };
  }

  const generatedRecommendations: DbAutonomousRecommendation[] = [];
  const createdActions: DbAutonomousAction[] = [];
  const nowStr = new Date().toISOString();

  const approvalPolicy = (await getCompanyDataPayload(companyId))?.engine_settings?.approvalSettings;

  await writeAutonomousCycle(companyId,async connection => {
    const facts=connection?await readKnowledgeFactsSql(connection,companyId):null;
    const draftKnowledge=(topic:string)=>facts?autonomousDraftKnowledge(companyId,facts,topic):undefined;
    // 2. [DETECT] & 3. [ANALYZE] & 4. [RECOMMEND]

    // --- TRIGGER A: Unreplied Customer Reviews ---
    const unrepliedReviews = reviews.filter(
      (r) => !r.replied && (!r.reply_text || r.reply_text.trim().length === 0)
    );

    const reviewStart = generatedRecommendations.length;
    for (const review of unrepliedReviews.slice(0, 50)) {
      if (generatedRecommendations.length - reviewStart >= 3) break;
      if (await hasAutonomousRecommendationEvidence(companyId,'reviews','review_reply',review.id,connection)) continue;
      const isCritical = reviewNeedsHumanReview(review);
      const risk: 'low' | 'medium' | 'high' = isCritical ? 'medium' : 'low';
      const policy = approvalPolicy?.reviewReplies;
      const knowledge=draftKnowledge(review.content||'');
      const approvalReq: 'auto' | 'required' = risk === 'low' && policy === 'auto' && !knowledge?.requiresReview ? 'auto' : 'required';

      const ratingLabel = review.rating === null ? 'rating unavailable' : review.rating + '★';
      const suggestedReply = isCritical
        ? 'Thank you for sharing your feedback. Please contact us if you would like to discuss your experience.'
        : 'Thank you for taking the time to leave a review. We appreciate your feedback.';

      const rec = await createAutonomousRecommendation({
        company_id: companyId,
        observation: `Saved review by ${review.author} (${ratingLabel}) has no recorded owner reply.`,
        evidence_ids: [review.id],
        source: 'reviews',
        timestamp: review.created_at || nowStr,
        recommended_action: isCritical ? 'Review this feedback and prepare a local reply.' : 'Review and prepare an owner reply.',
        action_type: 'review_reply',
        action_payload: {
          reviewId: review.id,
          replyText: suggestedReply,
          author: review.author,
          rating: review.rating,
          ...(knowledge?{knowledge}:{}),
        },
        affected_metric: 'Reputation & Google Local Review Response Rate',
        confidence: 96,
        risk,
        approval_requirement: approvalReq,
        status: 'pending',
      }, connection);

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
      }, connection);

      createdActions.push(action);
    }

    // --- TRIGGER B: Uncontacted High-Intent CRM Leads ---
    const newHighIntentLeads = leads.filter(
      (l) => l.stage === 'new' && l.intent_score >= 80 && l.phone && l.phone.trim().length > 0
    );

    const leadStart = generatedRecommendations.length;
    for (const lead of newHighIntentLeads.slice(0, 50)) {
      if (generatedRecommendations.length - leadStart >= 2) break;
      if (await hasAutonomousRecommendationEvidence(companyId,'leads_crm','send_whatsapp',lead.id,connection)) continue;
      const risk: 'low' | 'medium' | 'high' = 'medium'; // Outbound messaging is medium risk
      const approvalReq: 'auto' | 'required' = 'required';

      const knowledge=draftKnowledge(lead.service||'');
      const followUpMsg = `Namaste! Thank you for contacting ${company.name}. How can we assist you today?`;

      const rec = await createAutonomousRecommendation({
        company_id: companyId,
        observation: `High-intent inbound lead "${lead.name}" (Intent Score: ${lead.intent_score}/100) is pending in new stage.`,
        evidence_ids: [lead.id],
        source: 'leads_crm',
        timestamp: lead.created_at || nowStr,
        recommended_action: `Dispatch automated WhatsApp initial consultation greeting to ${lead.name}.`,
        action_type: 'send_whatsapp',
        action_payload: {
          leadId: lead.id,
          recipientPhone: lead.phone,
          message: followUpMsg,
          ...(knowledge?{knowledge}:{}),
        },
        affected_metric: 'Lead Conversion Speed & CRM Win Rate',
        confidence: 90,
        risk,
        approval_requirement: approvalReq,
        status: 'pending',
      }, connection);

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
      }, connection);

      createdActions.push(action);
    }

    // --- TRIGGER C: Local SEO Rank Drop or Map Pack Opportunity ---
    const droppedKeywords = keywordObs.filter((k) => k.position !== null && k.position > 3);
    const kwStart = generatedRecommendations.length;
    for (const kw of droppedKeywords.slice(0, 50)) {
      if (generatedRecommendations.length - kwStart >= 2) break;
      if (await hasAutonomousRecommendationEvidence(companyId,'local_seo','publish_post',kw.id,connection)) continue;
      const risk: 'low' | 'medium' | 'high' = 'low';
      const policy = approvalPolicy?.googlePosts;
      const knowledge=draftKnowledge(kw.keyword);
      const approvalReq: 'auto' | 'required' = policy === 'auto' && !knowledge?.requiresReview ? 'auto' : 'required';

      const postCaption = `Contact ${company.name} to learn more about our services.`;

      const rec = await createAutonomousRecommendation({
        company_id: companyId,
        observation: `Tracked keyword "${kw.keyword}" is currently ranking at position #${kw.position} (outside top 3 Map Pack).`,
        evidence_ids: [kw.id],
        source: 'local_seo',
        timestamp: kw.timestamp || nowStr,
        recommended_action: `Publish targeted Google Business update post targeting "${kw.keyword}" in ${company.city || 'local area'}.`,
        action_type: 'publish_post',
        action_payload: {
          keyword: kw.keyword,
          platforms: ['google'],
          caption: postCaption,
          title: 'Local business update',
          ...(knowledge?{knowledge}:{}),
        },
        affected_metric: 'Google Maps Local 3-Pack Rank Position',
        confidence: 88,
        risk,
        approval_requirement: approvalReq,
        status: 'pending',
      }, connection);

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
      }, connection);

      createdActions.push(action);
    }

    // --- TRIGGER D: High-Risk Budget / Ad Campaign Optimization ---
    const activeAdsWithSpend = adCampaigns.filter((ad) => ad.provider==='meta_ads' && ad.spend !== null && Number.isFinite(ad.spend) && ad.spend > 0);
    const adStart = generatedRecommendations.length;
    for (const ad of activeAdsWithSpend.slice(0, 50)) {
      if (generatedRecommendations.length - adStart >= 1) break;
      if (await hasAutonomousRecommendationEvidence(companyId,'meta_ads','campaign_review',ad.id,connection)) continue;
      // Ad budget and mass marketing changes are strictly classified as HIGH risk
      const risk: 'low' | 'medium' | 'high' = 'high';
      const approvalReq: 'auto' | 'required' = 'required'; // HIGH RISK ALWAYS REQUIRES APPROVAL

      const rec = await createAutonomousRecommendation({
        company_id: companyId,
        observation: `Meta Ad campaign "${ad.name}" recorded provider spend ${ad.spend} with ${ad.clicks ?? 'unavailable'} clicks and ${ad.conversions ?? 'unavailable'} conversions.`,
        evidence_ids: [ad.id],
        source: 'meta_ads',
        timestamp: ad.fetched_at || nowStr,
        recommended_action: `Review spend and tracking for "${ad.name}". Budget/audience optimization is a recommendation only and has no execution adapter.`,
        action_type: 'campaign_review',
        action_payload: {
          adCampaignId: ad.id,
          externalCampaignId: ad.external_campaign_id,
          adjustmentType: 'budget_reallocation',
        },
        affected_metric: 'Meta ROAS & Cost Per Acquisition',
        confidence: 85,
        risk,
        approval_requirement: approvalReq,
        status: 'pending',
      }, connection);

      generatedRecommendations.push(rec);

      // Review-only recommendation: no executable budget/audience command is created.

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
    }, connection);

  });

  return {
    companyId,
    lifecycleStage: 'OBSERVE_DETECT_ANALYZE_RECOMMEND',
    observationsCount: totalObservations,
    recommendationsGenerated: generatedRecommendations.length,
    recommendations: generatedRecommendations,
    actionsCreated: createdActions.length,
    status: 'SUCCESS',
    message: `Evaluated ${totalObservations} verified telemetry signals. Produced ${generatedRecommendations.length} grounded recommendations.`,
  };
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
  const action = await getAutonomousActionById(actionId);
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

  const expectedState = {
    company_id: action.company_id,
    approval_status: action.approval_status,
    execution_state: action.execution_state,
  };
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

  // Resolve terminal and in-flight actions before any mutable preflight.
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

  if (action.execution_state === 'executing') {
    if(action.action_type==='adjust_campaign'&&action.provider_response?.kind==='AUTONOMOUS_META_CAMPAIGN_STATUS'&&['approved','auto_approved'].includes(action.approval_status)){
      try{
        const pool=await getDbPool(),integration=await getCompanyIntegration(action.company_id,'meta_ads');
        if(!pool)return executionUnconfirmed();
        const providerResponse=await verifyMetaCampaignClaim(action.company_id,actionId,action.payload,integration,action.provider_response);
        if(!providerResponse)return executionUnconfirmed();
        await settleAutonomousExecution(action,{execution_state:'executed',verification_state:'verified',provider_response:providerResponse,executed_at:new Date().toISOString(),error:null},{actor:context?.actor||context?.userId||'system',event_type:'CAMPAIGN_STATUS_RECOVERED',details:providerResponse},pool);
        return {actionId,companyId:action.company_id,lifecycleStage:'APPROVE_EXECUTE_VERIFY_MEASURE',status:'EXECUTED',verificationState:'verified',code:'CAMPAIGN_STATUS_RECOVERED',message:'Recovered current campaign status by read-back without repeating the provider write.',providerResponse};
      }catch{return executionUnconfirmed();}
    }
    if (action.action_type === 'review_reply' && action.provider_response?.kind === 'AUTONOMOUS_REVIEW_REPLY' &&
        ['approved','auto_approved'].includes(action.approval_status)) {
      try {
        const {reviewId,replyText} = action.payload || {};
        const pool = await getDbPool();
        if (!pool || typeof reviewId !== 'string' || typeof replyText !== 'string' ||
            !replyText.trim() || replyText.length > 4096) return executionUnconfirmed();
        const review = await getReviewById(reviewId);
        const integration = await getCompanyIntegration(action.company_id,'google_gmb_oauth');
        if (!review || !await verifyAutonomousReviewClaim(action.company_id,review,replyText,integration,action.provider_response)) {
          return executionUnconfirmed();
        }
        const now = new Date().toISOString();
        const providerResponse = {provider:'google_business_profile_oauth',reviewId,observedAt:now,
          localSaved:true,verified:true,replyStatus:'GOOGLE_VERIFIED',publication:'VERIFIED'};
        await settleAutonomousExecution(action,{
          execution_state:'executed',verification_state:'verified',provider_response:providerResponse,executed_at:now,error:null,
        },{actor:context.actor || context.userId,event_type:'ACTION_REVIEW_REPLY_RECOVERED',
          reviewReply:{previous:review,text:replyText,status:'GOOGLE_VERIFIED'},
          details:{reviewId,publication:'VERIFIED'}},pool);
        return {actionId,companyId:action.company_id,lifecycleStage:'APPROVE_EXECUTE_VERIFY_MEASURE',
          status:'EXECUTED',verificationState:'verified',code:'REVIEW_REPLY_VERIFIED_RECOVERED',
          message:'Recovered Google reply verification without resending.',providerResponse};
      } catch {
        return executionUnconfirmed();
      }
    }

    if (action.action_type === 'send_whatsapp' || action.action_type === 'publish_post') {
      try {
        const pool = await getDbPool();
        const isMessage = action.action_type === 'send_whatsapp';
        const acceptance = pool && (isMessage
          ? await readAutonomousMessageAcceptance(pool,action)
          : await readAutonomousPublicationAcceptance(pool,action));
        if (acceptance) {
          await settleAutonomousExecution(action,{
            execution_state:'executed',verification_state:'unverified',provider_response:acceptance,
            executed_at:acceptance.acceptedAt,error:null,
          },{actor:context.actor || context.userId,event_type:'ACTION_API_ACCEPTANCE_RECOVERED'},pool);
          return {
            actionId,companyId:action.company_id,lifecycleStage:'APPROVE_EXECUTE_VERIFY_MEASURE',
            status:'EXECUTED',verificationState:'unverified',code:isMessage?'MESSAGE_API_ACCEPTANCE_RECOVERED':'PUBLICATION_API_ACCEPTANCE_RECOVERED',
            message:isMessage?'Recovered saved WhatsApp API acceptance. Recipient delivery remains unobserved.'
              :'Recovered saved publication API acceptance from the bound claim.',
            providerResponse:acceptance,
          };
        }
      } catch {
        return executionUnconfirmed();
      }
    }
    return executionUnconfirmed();
  }

  // Gate 3: Kill Switch & Emergency Stop
  if (isGlobalEmergencyStopActive() || !company.autopilot_enabled) {
    await updateAutonomousAction(actionId, {
      execution_state: 'blocked',
      error: 'Blocked by active kill switch.',
    }, expectedState);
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
  if (action.approval_status === 'pending_approval' || action.approval_status === 'rejected') {
    await updateAutonomousAction(actionId, {
      execution_state: 'blocked',
      error: 'Action requires explicit approval before execution.',
    }, expectedState);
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

  if (action.approval_status === 'auto_approved') {
    if (await autonomousHolidayPaused(action.company_id)) {
      return {actionId,companyId:action.company_id,lifecycleStage:'APPROVE_EXECUTE_VERIFY_MEASURE',
        status:'BLOCKED',verificationState:'unverified',code:'CLIENT_HOLIDAY_PAUSED',
        message:'Automatic execution is paused by the workspace holiday setting.'};
    }

    const policy = (await getCompanyDataPayload(action.company_id))?.engine_settings?.approvalSettings;
    const allowed = (action.action_type === 'review_reply' && policy?.reviewReplies === 'auto') ||
      (action.action_type === 'publish_post' && policy?.googlePosts === 'auto');
    if (!allowed) {
      const message = 'The saved automation policy requires approval for this action.';
      await updateAutonomousAction(actionId,{approval_status:'pending_approval',execution_state:'blocked',error:message},expectedState);
      return {actionId,companyId:action.company_id,lifecycleStage:'APPROVE_EXECUTE_VERIFY_MEASURE',
        status:'BLOCKED',verificationState:'unverified',code:'BLOCKED_APPROVAL_REQUIRED',message};
    }
  }

  // Only new claims are checked here; terminal/in-flight recovery above never resends.
  const knowledgeCurrent=async()=>autonomousDraftKnowledgeCurrent(action.company_id,action.payload?.knowledge,await getDbPool());
  if(!await knowledgeCurrent()||(action.approval_status==='auto_approved'&&action.payload?.knowledge?.requiresReview===true)){
    const message='Saved business knowledge changed, is unavailable, or requires explicit review. Do not execute this draft.';
    await updateAutonomousAction(actionId,{execution_state:'blocked',error:message},expectedState);
    return {actionId,companyId:action.company_id,lifecycleStage:'APPROVE_EXECUTE_VERIFY_MEASURE',status:'BLOCKED',verificationState:'unverified',code:'KNOWLEDGE_REVIEW_REQUIRED',message};
  }

  // Gate 5: Rate Limiting
  if (!checkActionRateLimit(action.company_id)) {
    await updateAutonomousAction(actionId, {
      execution_state: 'blocked',
      error: 'Rate limit exceeded for company workspace (max 10 actions/min).',
    }, expectedState);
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

  if (!await clientActiveForExecution(action.company_id) || isGlobalEmergencyStopActive()) return executionUnconfirmed();
  const claimed = await updateAutonomousAction(actionId, { execution_state: 'executing' }, expectedState);
  if (!claimed || claimed.execution_state !== 'executing') return executionUnconfirmed();

  function executionUnconfirmed(): ExecutionResult {
    return {
      actionId, companyId: expectedState.company_id,
      lifecycleStage: 'APPROVE_EXECUTE_VERIFY_MEASURE',
      status: 'BLOCKED', verificationState: 'unverified',
      code: 'ACTION_STATE_CHANGED',
      message: 'Execution already started or the saved action changed. Refresh before retrying.',
    };
  }

  const nowIso = new Date().toISOString();
  let settlementAttempted = false;
  let providerExecutionStarted = false;
  const settle = async (
    outcome: Parameters<typeof settleAutonomousExecution>[1],
    event: Omit<Parameters<typeof settleAutonomousExecution>[2],'actor'>,
  ) => {
    settlementAttempted = true;
    await settleAutonomousExecution(claimed,outcome,{...event,actor:context.actor || context.userId});
  };
  const settlementUnconfirmed = (): ExecutionResult => ({
    actionId, companyId: expectedState.company_id, lifecycleStage:'APPROVE_EXECUTE_VERIFY_MEASURE',
    status:'BLOCKED', verificationState:'unverified', code:'ACTION_SETTLEMENT_UNCONFIRMED',
    message:'The outcome could not be saved or confirmed. Review provider evidence before retrying.',
  });

  // Gate 7: Provider Availability & Real Outbound Execution
  try {
    if(!await knowledgeCurrent()){
      const message='Saved business knowledge changed before execution.';
      await settle({execution_state:'blocked',verification_state:'unverified',error:message},{event_type:'ACTION_KNOWLEDGE_CHANGED'});
      return {actionId,companyId:action.company_id,lifecycleStage:'APPROVE_EXECUTE_VERIFY_MEASURE',status:'BLOCKED',verificationState:'unverified',code:'KNOWLEDGE_REVIEW_REQUIRED',message};
    }
    if (action.action_type === 'review_reply') {
      const { reviewId, replyText } = action.payload || {};
      if (!reviewId || !replyText) {
        throw new Error('Invalid review reply payload: reviewId and replyText are required');
      }

      const review=await getReviewById(reviewId);
      if(!review||review.company_id!==action.company_id)throw new Error('Review workspace mismatch');
      const gmbIntegration=await getCompanyIntegration(action.company_id,'google_gmb_oauth');
      const selectedBinding=googleBusinessBinding(gmbIntegration?.credentials||{});
      const outcome=await dispatchAutonomousReviewReply(action.company_id,review,replyText,gmbIntegration,fetch,async()=>{
        if(!selectedBinding||!await clientActiveForExecution(action.company_id))return false;
        if (action.approval_status === 'auto_approved' &&
            ((await getCompanyDataPayload(action.company_id))?.engine_settings?.approvalSettings?.reviewReplies !== 'auto' ||
             await autonomousHolidayPaused(action.company_id))) return false;
        const current=await getCompanyIntegration(action.company_id,'google_gmb_oauth');
        const binding=googleBusinessBinding(current?.credentials||{});
        if (!binding || binding.account!==selectedBinding.account || binding.location!==selectedBinding.location ||
            binding.token!==selectedBinding.token) return false;
        const providerResponse = autonomousReviewClaim(action.company_id,review,replyText,current);
        const latestReview = await getReviewById(reviewId);
        const latestClaim = latestReview && autonomousReviewClaim(action.company_id,latestReview,replyText,current);
        if (!providerResponse || latestClaim?.fingerprint !== providerResponse.fingerprint ||
            isGlobalEmergencyStopActive()) return false;
        const budgetPool=await getDbPool();if(!budgetPool)return false;
        try{await admitClientAction(budgetPool,action.company_id,'PUBLISH','review-reply:'+actionId,['google']);}catch{return false;}
        if(!await clientActiveForExecution(action.company_id)||isGlobalEmergencyStopActive()||!await knowledgeCurrent())return false;
        providerExecutionStarted = true;
        return Boolean(await updateAutonomousAction(actionId,{provider_response:providerResponse},claimed));
      });
      if (outcome.publication === 'UNKNOWN') return settlementUnconfirmed();
      if (outcome.publication === 'CONFLICT') {
        const error = 'Google already has a different reply. Review it before making any changes.';
        await settle({
          execution_state: 'blocked', verification_state: 'unverified', error,
        }, { event_type: 'ACTION_BLOCKED', details: { reason: 'GOOGLE_REVIEW_REPLY_CONFLICT', reviewId } });
        return {
          actionId, companyId: action.company_id, lifecycleStage: 'APPROVE_EXECUTE_VERIFY_MEASURE',
          status: 'BLOCKED', verificationState: 'unverified', code: 'GOOGLE_REVIEW_REPLY_CONFLICT', message: error,
        };
      }
      const replyStatus=outcome.replyStatus;

      // Record success with genuine provider sync information
      const providerResp = {provider:outcome.publication==='LOCAL_ONLY'?'local_crm_database':'google_business_profile_oauth',reviewId,repliedAt:nowIso,localSaved:true,verified:outcome.verified,replyStatus,publication:outcome.publication};

      await settle({
        execution_state: 'executed',
        verification_state: outcome.verified?'verified':'unverified',
        provider_response: providerResp,
        executed_at: nowIso,
        error: null,
      }, {event_type: outcome.verified?'ACTION_EXECUTED_VERIFIED':'ACTION_REVIEW_REPLY_SAVED',
        reviewReply: {previous:review,text:replyText,status:replyStatus},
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
        verificationState: outcome.verified?'verified':'unverified',
        code: outcome.verified?'REVIEW_REPLY_VERIFIED':outcome.publication==='LOCAL_ONLY'?'REVIEW_REPLY_SAVED_LOCALLY':`REVIEW_REPLY_${outcome.publication}`,
        message: `Review reply saved in this workspace. Google publication: ${outcome.publication}.`,
        providerResponse: providerResp,
        affectedMetric: outcome.verified?'Verified Google replies':'Saved review replies',
        measuredDelta: outcome.verified?'+1 provider-read-back verified reply':'Local save recorded; no public response-rate claim',
      };
    } else if (action.action_type === 'send_whatsapp') {
      const { recipientPhone, message } = action.payload || {};
      const creds = await resolveWhatsAppCredentials(action.company_id);

      // Provider Availability Check
      if (!creds.configured) {
        await settle({
          execution_state: 'blocked',
          verification_state: 'unavailable',
          error: 'WhatsApp Cloud API credentials not configured.',
        }, {event_type:'ACTION_PROVIDER_UNAVAILABLE'});
        return {
          actionId,
          companyId: action.company_id,
          lifecycleStage: 'APPROVE_EXECUTE_VERIFY_MEASURE',
          status: 'BLOCKED',
          verificationState: 'unavailable',
          code: 'BLOCKED_PROVIDER_NOT_CONFIGURED',
          message: 'WhatsApp Cloud API credentials are not configured in Integrations.',
        };
      }

      const messagePool=await getDbPool();if(!messagePool)throw new Error('Durable message dispatch storage unavailable');
      providerExecutionStarted = true;
      const waRes = await dispatchAutonomousMessage(messagePool,action.company_id,actionId,creds.phoneNumberId,recipientPhone,message,async(phone,text,correlation)=>!await knowledgeCurrent()?{success:false,status:'PAUSED' as const}:sendWhatsAppCloudMessage(creds,{to:phone,message:text,opaqueCallbackData:correlation?.opaqueCallbackData,companyId:action.company_id}),context.userId||context.actor||'system');

      if (!waRes.success || !waRes.messageId) {
        const state=waRes.status||'UNKNOWN';
        const response={provider:'meta_whatsapp_cloud_api',requestKey:waRes.requestKey,dispatchStatus:state,verified:false,delivery:'UNOBSERVED'};
        if (state === 'UNKNOWN' || state === 'API_ACCEPTED') {
          return {...settlementUnconfirmed(),code:'MESSAGE_UNKNOWN',
            message:'WhatsApp acceptance is unconfirmed. Retry checks the existing dispatch record.',providerResponse:response};
        }
        await settle({execution_state:'blocked',verification_state:'unverified',provider_response:response,error:waRes.error||'Message dispatch unconfirmed'}, {event_type:'ACTION_MESSAGE_UNCONFIRMED',details:{dispatchStatus:state,requestKey:waRes.requestKey}});
        return {actionId,companyId:action.company_id,lifecycleStage:'APPROVE_EXECUTE_VERIFY_MEASURE',status:'BLOCKED',verificationState:'unverified',code:`MESSAGE_${state}`,message:waRes.error||'Message dispatch unconfirmed; inspect stored request before retrying.',providerResponse:response};
      }

      const providerResp = {
        provider: 'meta_whatsapp_cloud_api',
        messageId: waRes.messageId,
        requestKey: waRes.requestKey,
        dispatchStatus: 'API_ACCEPTED',
        verified: false,
        delivery: 'UNOBSERVED',
      };

      await settle({
        execution_state: 'executed',
        verification_state: 'unverified',
        provider_response: providerResp,
        executed_at: nowIso,
        error: null,
      }, {event_type: 'ACTION_API_ACCEPTED',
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
        verificationState: 'unverified',
        code: 'MESSAGE_API_ACCEPTED',
        message: `WhatsApp request accepted by Meta Cloud API (ID: ${waRes.messageId}); delivery is unobserved.`,
        providerResponse: providerResp,
        affectedMetric: 'WhatsApp API acceptance',
        measuredDelta: '+1 API-accepted message; no conversion or delivery claim',
      };
    } else if (action.action_type === 'publish_post') {
      const payload = action.payload || {};
      const stablePostId = 'auto_'+createHash('sha256').update(JSON.stringify([action.company_id,actionId])).digest('hex').slice(0,48);
      const recordedPostId = action.provider_response?.postId;
      const boundPostId = payload.postId === undefined ? recordedPostId : payload.postId;
      const postId = boundPostId === undefined ? stablePostId : boundPostId;
      let targetPost = typeof postId === 'string' && postId ? await getPostById(postId) : null;
      if ((targetPost && targetPost.company_id !== action.company_id) || (boundPostId !== undefined && !targetPost)) {
        await settle({execution_state:'blocked',verification_state:'unavailable',provider_response:action.provider_response,error:'Saved post unavailable in this workspace.'},
          {event_type:'ACTION_POST_SCOPE_REFUSED'});
        return {
          actionId,companyId:action.company_id,lifecycleStage:'APPROVE_EXECUTE_VERIFY_MEASURE',
          status:'BLOCKED',verificationState:'unavailable',code:'ACTION_POST_SCOPE_REFUSED',
          message:'The saved publishing target is unavailable in this workspace.',
        };
      }
      if (!targetPost && (action.provider_response != null || expectedState.execution_state === 'failed')) {
        await settle({execution_state:'blocked',verification_state:'unverified',
          provider_response:action.provider_response ?? {status:'POST_LINK_UNCONFIRMED'},
          error:'Previous publishing attempt has no confirmed post link.'},
          {event_type:'ACTION_POST_RECONCILIATION_REQUIRED'});
        return {
          actionId,companyId:action.company_id,lifecycleStage:'APPROVE_EXECUTE_VERIFY_MEASURE',
          status:'BLOCKED',verificationState:'unverified',code:'ACTION_POST_RECONCILIATION_REQUIRED',
          message:'Identify the post from the previous attempt before retrying this action.',
        };
      }
      if (!targetPost) {
        const date = platformDateKey();
        targetPost = await createContentPost({
          id: stablePostId,
          company_id: action.company_id,
          title: payload.title || `Autonomous Post: ${payload.keyword || 'Local Update'}`,
          platforms: Array.isArray(payload.platforms) ? payload.platforms : ['google'],
          caption: payload.caption || `Contact ${company.name} to learn more about our services.`,
          status: 'scheduled',
          scheduled_date: date,
          scheduled_time: `${date} 10:00:00`,
          time_slot: '10:00 AM',
          hashtags: Array.isArray(payload.hashtags) ? payload.hashtags : [],
        });
      }

      // Execute canonical publishing job
      providerExecutionStarted = true;
      const pubResult = await executePublishingJob(targetPost,{executionMode:'automatic',actionOwner:claimed,beforeProvider:knowledgeCurrent});

      if (pubResult.overallStatus === 'PUBLISHED') {
        const providerResp = {
          provider: 'canonical_publishing_engine',
          postId: targetPost.id,
          overallStatus: pubResult.overallStatus,
          platformResults: pubResult.platformResults,
          publishedAt: nowIso,
          verified: false,
        };

        await settle({
          execution_state: 'executed',
          verification_state: 'unverified',
          provider_response: providerResp,
          executed_at: nowIso,
          error: null,
        }, {event_type: 'ACTION_API_ACCEPTED',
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
          verificationState: 'unverified',
          code: 'PUBLICATION_API_ACCEPTED',
          message: `Publishing APIs accepted the post (Post ID: ${targetPost.id}).`,
          providerResponse: providerResp,
          affectedMetric: 'Publishing API acceptance',
          measuredDelta: '+1 post with all targets API-accepted',
        };
      } else if (pubResult.overallStatus === 'SKIPPED_ALREADY_PUBLISHED') {
        await settle({execution_state:'blocked',verification_state:'unverified',
          provider_response:{postId:targetPost.id,status:pubResult.overallStatus}},
          {event_type:'ACTION_PUBLICATION_ALREADY_RECORDED'});
        return {
          actionId,companyId:action.company_id,lifecycleStage:'APPROVE_EXECUTE_VERIFY_MEASURE',
          status:'BLOCKED',verificationState:'unverified',code:'PUBLICATION_ALREADY_RECORDED',
          message:'The post already has a recorded publication. This action made no new dispatch.',
        };
      } else if (pubResult.overallStatus === 'UNKNOWN' || pubResult.overallStatus === 'IN_PROGRESS') {
        const providerResponse = {postId:targetPost.id,platformResults:pubResult.platformResults,status:pubResult.overallStatus};
        const currentAction = await getAutonomousActionById(actionId);
        if (currentAction?.company_id === action.company_id &&
            currentAction.execution_state === 'executing' &&
            currentAction.provider_response?.kind === 'AUTONOMOUS_PUBLICATION_CLAIM' &&
            currentAction.provider_response.postId === targetPost.id) {
          return {...settlementUnconfirmed(),code:'PUBLICATION_UNCONFIRMED',
            message:'Publication is unconfirmed. Retry checks the existing claim.',providerResponse};
        }
        await settle({execution_state:'blocked',verification_state:'unverified',provider_response:providerResponse,
          error:'Publication requires reconciliation.'}, {event_type:'ACTION_PUBLICATION_UNCONFIRMED'});
        return {
          actionId,companyId:action.company_id,lifecycleStage:'APPROVE_EXECUTE_VERIFY_MEASURE',
          status:'BLOCKED',verificationState:'unverified',code:'PUBLICATION_UNCONFIRMED',
          message:'Review the existing publication claim before retrying.',providerResponse,
        };
      } else {
        const errorDetails = pubResult.message || 'All target platforms failed or unconfigured.';
        await settle({
          execution_state: 'failed',
          verification_state: 'failed',
          error: errorDetails,
          provider_response: { postId:targetPost.id, platformResults: pubResult.platformResults, status: pubResult.overallStatus },
        }, {event_type: 'ACTION_EXECUTION_FAILED',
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
          verificationState: 'failed',
          code: 'PUBLISHING_PROVIDER_FAILED',
          message: `Publishing failed: ${errorDetails}`,
          providerResponse: { platformResults: pubResult.platformResults },
        };
      }
    } else if (action.action_type === 'adjust_campaign') {
      const integration=await getCompanyIntegration(action.company_id,'meta_ads');
      const binding=tenantMetaAdsCredentials(action.company_id,integration);
      const outcome=await changeMetaCampaignStatus(action.company_id,action.payload,integration,fetch,undefined,async()=>{
        const pool=await getDbPool(),current=await getCompanyIntegration(action.company_id,'meta_ads'),fresh=tenantMetaAdsCredentials(action.company_id,current);
        if(!pool||!binding||!fresh||fresh.account!==binding.account||fresh.token!==binding.token)return false;
        // A failed acknowledgement might have committed the marker. Do not overwrite it.
        providerExecutionStarted=true;
        return claimMetaCampaignWrite(pool,action.company_id,actionId,action.payload,current,context?.actor||context?.userId||'system');
      });
      if(providerExecutionStarted&&['UNKNOWN','PAUSED'].includes(outcome.status))return settlementUnconfirmed();
      const accepted=['VERIFIED','API_ACCEPTED'].includes(outcome.status);
      const providerResp={provider:'meta_marketing_api',...outcome};
      await settle({execution_state:accepted?'executed':'blocked',verification_state:outcome.verified?'verified':'unverified',provider_response:providerResp,...(accepted?{executed_at:nowIso}:{}),error:accepted?null:outcome.code}, {event_type:outcome.verified?'CAMPAIGN_STATUS_VERIFIED':'CAMPAIGN_STATUS_OBSERVED',details:{providerResponse:providerResp}});
      return {actionId,companyId:action.company_id,lifecycleStage:'APPROVE_EXECUTE_VERIFY_MEASURE',status:accepted?'EXECUTED':'BLOCKED',verificationState:outcome.verified?'verified':'unverified',code:outcome.code,message:`Campaign status control: ${outcome.status}. No budget, targeting or ROAS improvement is implied.`,providerResponse:providerResp,affectedMetric:'Configured campaign status'};
    } else {
      // Unknown or unsupported action type -> Strictly BLOCKED with no fake execution
      await settle({
        execution_state: 'blocked',
        verification_state: 'unavailable',
        error: `Action type "${action.action_type}" has no registered outbound provider execution adapter.`,
      }, {event_type:'ACTION_PROVIDER_UNAVAILABLE'});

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
    if (settlementAttempted || providerExecutionStarted) return settlementUnconfirmed();
    const errorMsg = err?.message || 'Execution failed';
    try {
      await settle({
        execution_state: 'failed',
        verification_state: 'failed',
        error: errorMsg,
      }, {
        event_type: 'ACTION_EXECUTION_FAILED',
        details: { actionType: action.action_type, error: errorMsg },
      });
    } catch {
      return settlementUnconfirmed();
    }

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
