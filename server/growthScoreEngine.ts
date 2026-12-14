import { reviewEvidenceState, scopedReviewEvidence } from './reviewEvidence';
import {
  BusinessProfile,
  GrowthScore,
  ReviewItem,
  RankObservation,
  KeywordRank,
  ContentPost,
  LeadItem,
  Campaign,
  AuditItem,
} from '../src/types';

export interface PillarScoreTelemetry {
  pillarKey: string;
  metricName: string;
  score: number | null;
  status: 'LIVE' | 'VERIFIED' | 'CALCULATED' | 'INCOMPLETE_DATA' | 'UNAVAILABLE' | 'USER_ENTERED';
  inputValues: Record<string, any>;
  formula: string;
  source: string;
  timestamp: string;
  notes?: string;
}

export interface GrowthScoreCalculationResult {
  overall: number | null;
  status: 'LIVE' | 'VERIFIED' | 'CALCULATED' | 'INCOMPLETE_DATA' | 'UNAVAILABLE';
  statusLabel: string;
  insufficientDataReason: string | null;
  availablePillarsCount: number;
  totalPillarsCount: number;
  timestamp: string;
  breakdown: {
    googleProfile: number | null;
    localSeo: number | null;
    reviews: number | null;
    socialMedia: number | null;
    content: number | null;
    website: number | null;
    customerEngagement: number | null;
    leadConversion?: number | null;
    campaignPerformance?: number | null;
  };
  telemetry: PillarScoreTelemetry[];
}

export interface GrowthScoreInputs {
  businessProfile?: BusinessProfile | any | null;
  reviews?: (ReviewItem | any)[] | null;
  rankObservations?: (RankObservation | any)[] | null;
  keywordRanks?: (KeywordRank | any)[] | null;
  contentPosts?: (ContentPost | any)[] | null;
  publishingRecords?: any[] | null;
  upcomingScheduledPostIds?: string[] | null;
  leads?: (LeadItem | any)[] | null;
  campaigns?: (Campaign | any)[] | null;
  externalAdCampaigns?: any[] | null;
  auditItems?: (AuditItem | any)[] | null;
  customDomainVerified?: boolean;
  rankPosition?: number | null;
  overrideTimestamp?: string;
}

// Shared evidence rules for score and executive-summary calculations.
export function readReviewMetricEvidence(records: any[], companyId?: string) {
  const reviews = scopedReviewEvidence(records, companyId);
  const rated = reviews.filter(r => typeof r.rating === 'number' && Number.isFinite(r.rating) && r.rating >= 1 && r.rating <= 5);
  const verified = reviews.length > 0 && reviews.every(r => reviewEvidenceState(r).providerVerified);
  const replied = reviews.filter(r => reviewEvidenceState(r).confirmed);
  const localOnly = reviews.filter(r => reviewEvidenceState(r).localRecorded);
  const googlePublished = reviews.filter(r => reviewEvidenceState(r).googlePublished);
  return { reviews, rated, verified, replied, localOnly, googlePublished,
    averageRating: rated.length ? rated.reduce((sum, r) => sum + r.rating, 0) / rated.length : null };
}

export function readRankMetricEvidence(records: any[], companyId?: string, observedAt?: string) {
  const cutoff = observedAt ? Date.parse(observedAt) : Date.now();
  return records.filter(r => r && ['LIVE', 'VERIFIED'].includes(r.status) &&
    ['dataforseo', 'dataforseo local serp api', 'serpapi', 'serpapi google maps serp'].includes(String(r.provider || '').trim().toLowerCase()) &&
    Number.isInteger(r.position) && r.position > 0 &&
    Number.isFinite(Date.parse(r.timestamp)) && Date.parse(r.timestamp) <= cutoff &&
    (!companyId || ((r.company_id || r.companyId) === companyId &&
      (!r.company_id || r.company_id === companyId) && (!r.companyId || r.companyId === companyId))));
}

// Count distinct posts, not dispatch attempts. Every selected destination needs a receipt.
export function readContentMetricEvidence(posts: any[], records: any[] | null | undefined,
    upcomingIds: string[] | null | undefined, companyId?: string, observedAt?: string) {
  const cutoff = observedAt ? Date.parse(observedAt) : Date.now();
  const scoped = posts.filter(p => p && companyId && (p.company_id || p.companyId) === companyId &&
    (!p.company_id || p.company_id === companyId) && (!p.companyId || p.companyId === companyId) &&
    typeof p.id === 'string' && p.id.length > 0);
  const counts = new Map<string, number>();
  for (const p of scoped) counts.set(p.id, (counts.get(p.id) || 0) + 1);
  const unique = scoped.filter(p => counts.get(p.id) === 1);
  const destinations = (p: any) => {
    const values = Array.isArray(p.platforms) && p.platforms.length ? p.platforms : p.channel ? [p.channel] : [];
    return values.length && values.every((v: any) => typeof v === 'string' &&
      ['google', 'facebook', 'instagram', 'whatsapp'].includes(v)) ? [...new Set<string>(values)] : [];
  };
  const ledger = records || [];
  const published = unique.filter(p => {
    const platforms = destinations(p);
    return p.status === 'published' && platforms.length > 0 && platforms.every(platform =>
      ledger.some(r => r && r.company_id === companyId && r.post_id === p.id &&
        r.platform === platform && r.status === 'PUBLISHED' &&
        typeof r.provider_post_id === 'string' && r.provider_post_id.trim().length > 0 &&
        Number.isFinite(Date.parse(r.published_at)) && Date.parse(r.published_at) <= cutoff));
  });
  const upcoming = unique.filter(p => p.status === 'scheduled' &&
    destinations(p).length > 0 && (upcomingIds || []).includes(p.id));
  return {
    totalPosts: unique.length,
    publishedCount: records != null && unique.length ? published.length : null,
    scheduledCount: upcomingIds != null && unique.length ? upcoming.length : null,
    unconfirmedPublishedCount: unique.filter(p => p.status === 'published').length - published.length,
    draftCount: unique.filter(p => p.status === 'draft').length,
  };
}

// CRM stages are recorded pipeline state, not payment or customer verification.
export function readLeadMetricEvidence(records: any[], companyId?: string) {
  const stages = ['new', 'contacted', 'qualified', 'opportunity', 'quotation', 'proposal', 'won', 'lost'];
  const scoped = records.filter(r => r && typeof r.id === 'string' && r.id.trim() &&
    (!companyId || ((!r.company_id || r.company_id === companyId) && (!r.companyId || r.companyId === companyId))) &&
    (!r.company_id || !r.companyId || r.company_id === r.companyId));
  const counts = new Map<string, number>();
  for (const row of scoped) counts.set(row.id, (counts.get(row.id) || 0) + 1);
  const leads = scoped.filter(row => counts.get(row.id) === 1 && stages.includes(row.stage));
  return {
    totalLeads: leads.length,
    qualifiedLeads: leads.filter(l => ['qualified', 'opportunity', 'quotation', 'proposal', 'won'].includes(l.stage)).length,
    wonLeads: leads.filter(l => l.stage === 'won').length,
    newLeads: leads.filter(l => l.stage === 'new').length,
    excludedCount: records.length - leads.length,
  };
}

/**
 * Centralized Growth Intelligence Score Engine
 * Pure deterministic calculation based strictly on verified and calculated signals.
 * Never invents missing inputs.
 */
export function calculateGrowthIntelligenceScore(
  inputs: GrowthScoreInputs
): GrowthScoreCalculationResult {
  const nowIso = inputs.overrideTimestamp || new Date().toISOString();
  const telemetry: PillarScoreTelemetry[] = [];

  // 1. Google Business Profile Health
  const profile = inputs.businessProfile;
  const hasPlaceId = Boolean(profile?.connectedAccounts?.googleBusiness);
  const isGoogleConnected = Boolean(profile?.connectedAccounts?.googleBusiness);
  const hasAddress = Boolean(profile?.address && profile.address.trim().length > 3);
  const hasPhone = Boolean(profile?.phone && profile.phone.trim().length > 5);
  const hasHours = Boolean(profile?.openingHours && profile.openingHours.trim().length > 3);
  const hasDescription = Boolean(profile?.description && profile.description.trim().length > 10);

  const googleProfileInputs = {
    hasPlaceId,
    isGoogleConnected,
    hasAddress,
    hasPhone,
    hasHours,
    hasDescription,
  };

  let googleProfileScore: number | null = null;
  let googleProfileStatus: PillarScoreTelemetry['status'] = 'UNAVAILABLE';
  const googleProfileFormula =
    '(hasPlaceId ? 35 : 0) + (isGoogleConnected ? 25 : 0) + (hasAddress ? 10 : 0) + (hasPhone ? 10 : 0) + (hasHours ? 10 : 0) + (hasDescription ? 10 : 0)';

  if (profile && (hasPlaceId || isGoogleConnected || hasAddress || hasPhone)) {
    let score = 0;
    if (hasPlaceId) score += 35;
    if (isGoogleConnected) score += 25;
    if (hasAddress) score += 10;
    if (hasPhone) score += 10;
    if (hasHours) score += 10;
    if (hasDescription) score += 10;

    googleProfileScore = Math.min(100, Math.max(0, score));
    googleProfileStatus = isGoogleConnected ? 'VERIFIED' : 'USER_ENTERED';
  }

  telemetry.push({
    pillarKey: 'googleProfile',
    metricName: 'Google Business Profile Health',
    score: googleProfileScore,
    status: googleProfileStatus,
    inputValues: googleProfileInputs,
    formula: googleProfileFormula,
    source: isGoogleConnected ? 'Google Places API' : 'Business Profile Configuration',
    timestamp: nowIso,
    notes:
      googleProfileScore === null
        ? 'No Google Business Profile connected or location data provided'
        : undefined,
  });

  // 2. Local SEO & Map Pack
  const rankObs = readRankMetricEvidence(inputs.rankObservations || [], profile?.id, nowIso);
  const validObsPositions = rankObs.map(o => o.position);

  let localSeoScore: number | null = null;
  let localSeoStatus: PillarScoreTelemetry['status'] = 'UNAVAILABLE';
  const localSeoFormula =
    'avgRank <= 1.5 ? 100 : avgRank <= 3.0 ? 90 + (3.0 - avgRank)*6.67 : avgRank <= 10.0 ? 60 + (10.0 - avgRank)*4.28 : max(10, 20 + (20.0 - avgRank)*4.0)';

  let avgRank: number | null = null;
  if (validObsPositions.length > 0) {
    avgRank =
      validObsPositions.reduce((sum, val) => sum + val, 0) / validObsPositions.length;
    localSeoStatus = 'VERIFIED';
  }

  if (avgRank !== null) {
    if (avgRank <= 1.5) {
      localSeoScore = 100;
    } else if (avgRank <= 3.0) {
      localSeoScore = Math.round(90 + (3.0 - avgRank) * 6.67);
    } else if (avgRank <= 10.0) {
      localSeoScore = Math.round(60 + (10.0 - avgRank) * 4.28);
    } else if (avgRank <= 20.0) {
      localSeoScore = Math.round(Math.max(10, 20 + (20.0 - avgRank) * 4.0));
    } else {
      localSeoScore = 10;
    }
  }

  telemetry.push({
    pillarKey: 'localSeo',
    metricName: 'Local SEO & Map Pack Visibility',
    score: localSeoScore,
    status: localSeoStatus,
    inputValues: {
      gridObservationCount: validObsPositions.length,
      calculatedAverageRank: avgRank !== null ? Number(avgRank.toFixed(2)) : null,
    },
    formula: localSeoFormula,
    source: 'Stored Local SEO Geo-Radar Observations',
    timestamp: nowIso,
    notes:
      localSeoScore === null
        ? 'No qualifying provider rank observations recorded in database'
        : undefined,
  });

  // 3. Reviews & Reputation
  const reviewMetrics = readReviewMetricEvidence(inputs.reviews || [], profile?.id);
  const reviews = reviewMetrics.reviews;
  const totalReviews = reviews.length;
  const avgRating = reviewMetrics.averageRating;

  let reviewsScore: number | null = null;
  let reviewsStatus: PillarScoreTelemetry['status'] = 'UNAVAILABLE';
  const reviewsFormula =
    'round(((min(5, max(1, avgRating)) / 5.0) * 60) + ((min(50, totalReviews) / 50.0) * 40))';

  if (totalReviews > 0 && avgRating !== null) {
    const ratingComponent = (Math.min(5, Math.max(1, avgRating)) / 5.0) * 60;
    const volumeComponent = (Math.min(50, totalReviews) / 50.0) * 40;
    reviewsScore = Math.min(100, Math.max(0, Math.round(ratingComponent + volumeComponent)));
    reviewsStatus = reviewMetrics.verified ? 'VERIFIED' : 'USER_ENTERED';
  }

  telemetry.push({
    pillarKey: 'reviews',
    metricName: 'Reviews & Reputation',
    score: reviewsScore,
    status: reviewsStatus,
    inputValues: {
      totalReviews,
      ratedReviewCount: reviewMetrics.rated.length,
      averageRating: avgRating !== null ? Number(avgRating.toFixed(2)) : null,
      fiveStarCount: reviewMetrics.rated.filter(r => r.rating === 5).length,
    },
    formula: reviewsFormula,
    source: 'MySQL Reviews Database',
    timestamp: nowIso,
    notes:
      reviewsScore === null ? 'No valid recorded ratings available' : undefined,
  });

  // 4. Customer Engagement & Review Response Rate
  const repliedReviews = reviewMetrics.replied;
  const unrepliedReviews = totalReviews - repliedReviews.length;

  let customerEngagementScore: number | null = null;
  let customerEngagementStatus: PillarScoreTelemetry['status'] = 'UNAVAILABLE';
  const engagementFormula = 'round((repliedReviews / totalReviews) * 100)';

  if (totalReviews > 0) {
    const responseRate = repliedReviews.length / totalReviews;
    customerEngagementScore = Math.min(100, Math.max(0, Math.round(responseRate * 100)));
    customerEngagementStatus = 'CALCULATED';
  }

  telemetry.push({
    pillarKey: 'customerEngagement',
    metricName: 'Review Response & Customer Engagement',
    score: customerEngagementScore,
    status: customerEngagementStatus,
    inputValues: {
      totalReviews,
      repliedReviewsCount: repliedReviews.length,
      unrepliedReviewsCount: unrepliedReviews,
      locallyRecordedRepliesCount: reviewMetrics.localOnly.length,
      googlePublishedRepliesCount: reviewMetrics.googlePublished.length,
      responseRatePercent:
        totalReviews > 0
          ? Math.round((repliedReviews.length / totalReviews) * 100)
          : null,
    },
    formula: engagementFormula,
    source: 'Reputation Management Queue',
    timestamp: nowIso,
    notes:
      customerEngagementScore === null
        ? 'No reviews logged to assess engagement'
        : 'Local CRM replies and confirmed Google publication are distinct; local-only Google replies do not satisfy this metric.',
  });

  // 5. Website Presence & Experience
  let hasWebsiteUrl = false;
  try {
    const url = new URL(profile?.website || '');
    hasWebsiteUrl = ['http:', 'https:'].includes(url.protocol) && Boolean(url.hostname);
  } catch { /* No valid configured HTTP(S) URL. */ }
  const isWebsiteConnected = Boolean(profile?.connectedAccounts?.website);
  const isDomainVerified = Boolean(inputs.customDomainVerified);
  const websiteAudit = (inputs.auditItems || []).filter(a =>
    a && a.category === 'website' && profile?.id && a.id === 'aud_website_missing_' + profile.id &&
    Number.isFinite(Date.parse(a.timestamp)) && Date.parse(a.timestamp) <= Date.parse(nowIso));
  const confirmedWebsiteAudit = websiteAudit.length === 1 &&
    websiteAudit[0].resolved === true && websiteAudit[0].status === 'RESOLVED' && isDomainVerified;
  const unresolvedAuditIssues = websiteAudit.length ? websiteAudit.filter(a => !a.resolved).length : null;

  let websiteScore: number | null = null;
  let websiteStatus: PillarScoreTelemetry['status'] = 'UNAVAILABLE';
  const websiteFormula =
    'clamp(0, 100, 50 + (isDomainVerified ? 30 : 0) + (confirmedWebsiteAudit ? 20 : 0))';

  if (hasWebsiteUrl || isDomainVerified) {
    let score = 50;
    if (isDomainVerified) score += 30;
    if (confirmedWebsiteAudit) score += 20;
    websiteScore = Math.min(100, Math.max(0, score));
    websiteStatus = isDomainVerified ? 'CALCULATED' : 'USER_ENTERED';
  }

  telemetry.push({
    pillarKey: 'website',
    metricName: 'Website Presence & Verification',
    score: websiteScore,
    status: websiteStatus,
    inputValues: {
      hasWebsiteUrl,
      isWebsiteConnected,
      isDomainVerified,
      unresolvedAuditIssues,
      confirmedWebsiteAudit,
    },
    formula: websiteFormula,
    source: isDomainVerified ? 'DNS Verification Gateway' : 'Business Profile Configuration',
    timestamp: nowIso,
    notes:
      websiteScore === null
        ? 'No valid website URL or verified custom domain recorded'
        : 'Configuration and stored verification only; no page speed, uptime or conversion measurement.',
  });

  // 6. Content Consistency & Activity
  const content = readContentMetricEvidence(inputs.contentPosts || [], inputs.publishingRecords,
    inputs.upcomingScheduledPostIds, profile?.id, nowIso);
  const { publishedCount, scheduledCount } = content;
  let contentScore: number | null = null;
  const contentFormula =
    'round(((min(10, confirmedPublishedCount) / 10.0) * 60) + ((min(5, upcomingScheduledCount) / 5.0) * 40))';
  if (publishedCount !== null && scheduledCount !== null && (publishedCount > 0 || scheduledCount > 0)) {
    const pubScore = Math.min(10, publishedCount) / 10 * 60;
    const schedScore = Math.min(5, scheduledCount) / 5 * 40;
    contentScore = Math.round(pubScore + schedScore);
  }
  telemetry.push({
    pillarKey: 'content',
    metricName: 'Confirmed Publishing & Upcoming Schedule',
    score: contentScore,
    status: contentScore === null ? 'UNAVAILABLE' : 'CALCULATED',
    inputValues: content,
    formula: contentFormula,
    source: 'Tenant publishing receipt ledger & scheduler',
    timestamp: nowIso,
    notes: 'Only posts with receipts for every selected destination count as published. Upcoming schedules are plans, not delivery.',
  });

  // 7. Lead Conversion & Pipeline Activity
  const leadMetrics = readLeadMetricEvidence(inputs.leads || [], profile?.id);
  const { totalLeads, qualifiedLeads, wonLeads } = leadMetrics;

  let leadConversionScore: number | null = null;
  let leadConversionStatus: PillarScoreTelemetry['status'] = 'UNAVAILABLE';
  const leadFormula =
    'clamp(0, 100, round(((qualifiedLeads / totalLeads) * 40) + ((wonLeads / max(1, qualifiedLeads)) * 40) + min(20, totalLeads * 2)))';

  if (totalLeads > 0) {
    const qualRatio = qualifiedLeads / totalLeads;
    const winRatio = wonLeads / Math.max(1, qualifiedLeads);
    const volumeBonus = Math.min(20, totalLeads * 2);
    leadConversionScore = Math.min(
      100,
      Math.max(0, Math.round(qualRatio * 40 + winRatio * 40 + volumeBonus))
    );
    leadConversionStatus = 'CALCULATED';
  }

  telemetry.push({
    pillarKey: 'leadConversion',
    metricName: 'Lead Pipeline & Conversion',
    score: leadConversionScore,
    status: leadConversionStatus,
    inputValues: {
      totalLeads,
      qualifiedLeads,
      wonLeads,
      excludedCount: leadMetrics.excludedCount,
      qualificationRatePercent:
        totalLeads > 0 ? Math.round((qualifiedLeads / totalLeads) * 100) : null,
      winRatePercent:
        qualifiedLeads > 0 ? Math.round((wonLeads / qualifiedLeads) * 100) : null,
    },
    formula: leadFormula,
    source: 'CRM Leads Database',
    timestamp: nowIso,
    notes:
      leadConversionScore === null ? 'No eligible CRM leads recorded' : 'Recorded pipeline stages only; won does not establish payment or verified customer conversion.',
  });

  // 8. Campaign Performance — internal plans are not ad telemetry.
  const campaigns = inputs.campaigns || [];
  const totalCampaigns = campaigns.length;
  const activeCampaigns = campaigns.filter(c => c.status === 'active').length;
  const external = (inputs.externalAdCampaigns || []).filter(c =>
    c && profile?.id && c.company_id === profile.id &&
    ['meta_ads', 'google_ads'].includes(c.provider) &&
    typeof c.external_campaign_id === 'string' && c.external_campaign_id.trim().length > 0);
  const latest = new Map<string, any>();
  const ambiguous = new Set<string>();
  for (const c of external) {
    const key = JSON.stringify([c.provider, c.external_campaign_id]);
    const stamp = Date.parse(c.fetched_at);
    if (!Number.isFinite(stamp) || stamp > Date.parse(nowIso)) {
      ambiguous.add(key);
      continue;
    }
    const prev = latest.get(key);
    if (!prev || stamp > Date.parse(prev.fetched_at)) latest.set(key, c);
    else if (stamp === Date.parse(prev.fetched_at)) ambiguous.add(key);
  }
  const measured = [...latest.entries()].filter(([key, c]) =>
    !ambiguous.has(key) && ['ACTIVE', 'PAUSED', 'ARCHIVED'].includes(c.status) &&
    c.conversion_tracking_status === 'ACTIVE' &&
    typeof c.clicks === 'number' && Number.isFinite(c.clicks) && c.clicks > 0 &&
    typeof c.conversions === 'number' && Number.isFinite(c.conversions) && c.conversions >= 0
  ).map(([, c]) => c);
  const totalClicks = measured.length ? measured.reduce((sum, c) => sum + c.clicks, 0) : null;
  const campaignConversions = measured.length ? measured.reduce((sum, c) => sum + c.conversions, 0) : null;
  let campaignScore: number | null = null;
  const campaignFormula =
    'clamp(0, 100, (measuredActiveCampaigns > 0 ? 40 : 20) + min(60, round((campaignConversions / totalClicks) * 600)))';
  const measuredActiveCampaigns = measured.filter(c => c.status === 'ACTIVE').length;
  if (totalClicks !== null && campaignConversions !== null && Number.isFinite(totalClicks) &&
      Number.isFinite(campaignConversions) && totalClicks > 0) {
    const base = measuredActiveCampaigns > 0 ? 40 : 20;
    campaignScore = Math.min(100, base + Math.min(60, Math.round(campaignConversions / totalClicks * 600)));
  }
  telemetry.push({
    pillarKey: 'campaignPerformance',
    metricName: 'Observed Ad Conversion Performance',
    score: campaignScore,
    status: campaignScore === null ? 'UNAVAILABLE' : 'CALCULATED',
    inputValues: {
      totalCampaigns,
      activeCampaigns,
      observedCampaignCount: latest.size,
      measuredCampaignCount: measured.length,
      measuredActiveCampaigns,
      totalClicks,
      campaignConversions,
    },
    formula: campaignFormula,
    source: 'Stored external ad campaign provider snapshots',
    timestamp: nowIso,
    notes: campaignScore === null
      ? 'No eligible click and conversion tracking evidence; internal campaign plans do not establish performance.'
      : 'Calculated from eligible stored snapshots only; conversions are not necessarily leads or sales.',
  });

  // Composite Calculation across the 7 Core Pillars
  // (googleProfile, localSeo, reviews, customerEngagement, website, content, socialMedia mapped to content)
  const coreScores = [
    googleProfileScore,
    localSeoScore,
    reviewsScore,
    customerEngagementScore,
    websiteScore,
    contentScore,
  ];

  const availableScores = coreScores.filter((s): s is number => s !== null);
  const totalCorePillars = 6;
  const availableCount = availableScores.length;

  let overall: number | null = null;
  let overallStatus: GrowthScoreCalculationResult['status'] = 'UNAVAILABLE';
  let statusLabel = 'GROWTH SCORE UNAVAILABLE';
  let insufficientDataReason: string | null = null;

  if (availableCount === 0) {
    overall = null;
    overallStatus = 'UNAVAILABLE';
    statusLabel = 'UNAVAILABLE';
    insufficientDataReason =
      'No verified or calculated marketing signals available. Connect Google Profile, run local SEO rank scans, or log customer reviews.';
  } else if (availableCount < 3) {
    overall = Math.round(
      availableScores.reduce((sum, s) => sum + s, 0) / availableCount
    );
    overallStatus = 'INCOMPLETE_DATA';
    statusLabel = 'INCOMPLETE DATA';
    insufficientDataReason = `Computed from ${availableCount} of ${totalCorePillars} pillars. Minimum 3 verified pillars required for full composite score.`;
  } else {
    overall = Math.round(
      availableScores.reduce((sum, s) => sum + s, 0) / availableCount
    );
    overallStatus = 'CALCULATED';
    statusLabel = 'CALCULATED (EVIDENCE-BASED)';
    insufficientDataReason = null;
  }

  // Social media mapped to content consistency
  const socialMediaScore = contentScore;

  return {
    overall,
    status: overallStatus,
    statusLabel,
    insufficientDataReason,
    availablePillarsCount: availableCount,
    totalPillarsCount: totalCorePillars,
    timestamp: nowIso,
    breakdown: {
      googleProfile: googleProfileScore,
      localSeo: localSeoScore,
      reviews: reviewsScore,
      socialMedia: socialMediaScore,
      content: contentScore,
      website: websiteScore,
      customerEngagement: customerEngagementScore,
      leadConversion: leadConversionScore,
      campaignPerformance: campaignScore,
    },
    telemetry,
  };
}

/**
 * Format Growth Score into the client GrowthScore object structure while retaining full diagnostic telemetry.
 */
export function toGrowthScorePayload(
  result: GrowthScoreCalculationResult
): GrowthScore {
  return {
    overall: result.overall,
    status: result.status,
    statusLabel: result.statusLabel,
    insufficientDataReason: result.insufficientDataReason,
    breakdown: {
      googleProfile: result.breakdown.googleProfile,
      localSeo: result.breakdown.localSeo,
      reviews: result.breakdown.reviews,
      socialMedia: result.breakdown.socialMedia,
      content: result.breakdown.content,
      website: result.breakdown.website,
      customerEngagement: result.breakdown.customerEngagement,
      leadConversion: result.breakdown.leadConversion,
      campaignPerformance: result.breakdown.campaignPerformance,
    },
    telemetry: result.telemetry,
    timestamp: result.timestamp,
  };
}
