import {
  ReviewItem,
  ContentPost,
  LeadItem,
  BusinessProfile,
  RankObservation,
  CompetitorData,
  GrowthScore,
} from '../src/types';
import { readReviewMetricEvidence, readRankMetricEvidence, readContentMetricEvidence, readLeadMetricEvidence } from './growthScoreEngine';

export type EvidenceStatus =
  | 'LIVE'
  | 'VERIFIED'
  | 'CALCULATED'
  | 'USER_ENTERED'
  | 'DEMO'
  | 'SEEDED'
  | 'UNAVAILABLE';

export interface StructuredEvidenceItem {
  evidenceId: string;
  metric: string;
  value: string | number | boolean | null;
  source: string;
  timestamp: string;
  status: EvidenceStatus;
  notes?: string;
}

export interface ExecutiveSummaryInputs {
  businessProfile?: BusinessProfile | any | null;
  reviews?: (ReviewItem | any)[] | null;
  posts?: (ContentPost | any)[] | null;
  publishingRecords?: any[] | null;
  upcomingScheduledPostIds?: string[] | null;
  leads?: (LeadItem | any)[] | null;
  rankObservations?: (RankObservation | any)[] | null;
  competitors?: (CompetitorData | any)[] | null;
  customDomainVerified?: boolean;
  growthScore?: GrowthScore | null;
  isDemoMode?: boolean;
  overrideTimestamp?: string;
}

export interface ExecutiveSummaryResult {
  headline: string;
  summary: string;
  keyTakeaways: string[];
  evidence: StructuredEvidenceItem[];
  overallStatus: EvidenceStatus;
  timestamp: string;
}

/**
 * Builds a strict, structured evidence object before any AI LLM invocation.
 * Enforces zero-fabrication and verifies data status.
 * Demo data is NEVER classified as VERIFIED.
 */
export function buildStructuredEvidence(
  inputs: ExecutiveSummaryInputs
): StructuredEvidenceItem[] {
  const timestamp = inputs.overrideTimestamp || new Date().toISOString();
  const isDemo = Boolean(inputs.isDemoMode);
  const evidence: StructuredEvidenceItem[] = [];

  const profile = inputs.businessProfile;
  const isGoogleConnected = Boolean(profile?.connectedAccounts?.googleBusiness);

  // 1. Google Business Profile & Connection
  evidence.push({
    evidenceId: 'ev_google_business_connection',
    metric: 'Google Business Connection',
    value: isGoogleConnected ? 'Connected' : 'Disconnected',
    source: isGoogleConnected ? 'Google Business API' : 'Business Profile Configuration',
    timestamp,
    status: isDemo ? 'DEMO' : isGoogleConnected ? 'VERIFIED' : 'USER_ENTERED',
    notes: isGoogleConnected
      ? 'Google Business Profile account is linked'
      : 'No verified Google Business Profile linked yet',
  });

  // 2. Google / Customer Reviews
  const reviewMetrics = readReviewMetricEvidence(inputs.reviews || [], profile?.id);
  const reviews = reviewMetrics.reviews;
  if (reviews.length > 0) {
    const totalReviews = reviews.length;
    const avgRating = reviewMetrics.averageRating === null ? null : Number(reviewMetrics.averageRating.toFixed(1));
    const unrepliedCount = totalReviews - reviewMetrics.replied.length;
    const positiveCount = reviewMetrics.rated.filter(r => r.rating >= 4).length;
    const positiveSentimentPct = reviewMetrics.rated.length ? Math.round(positiveCount / reviewMetrics.rated.length * 100) : null;
    const reviewStatus: EvidenceStatus = isDemo ? 'DEMO' : reviewMetrics.verified ? 'VERIFIED' : 'USER_ENTERED';

    evidence.push({
      evidenceId: 'ev_reviews_count',
      metric: 'Recorded customer reviews count',
      value: totalReviews,
      source: 'Reputation Database',
      timestamp,
      status: reviewStatus,
    });

    evidence.push({
      evidenceId: 'ev_reviews_avg_rating',
      metric: 'Average customer rating',
      value: avgRating,
      source: 'Reputation Database',
      timestamp,
      status: avgRating === null ? 'UNAVAILABLE' : reviewStatus,
      notes: 'Average over valid ratings only.',
    });

    evidence.push({
      evidenceId: 'ev_reviews_unanswered',
      metric: 'Unanswered reviews awaiting reply',
      value: unrepliedCount,
      source: 'Reputation Management Queue',
      timestamp,
      status: isDemo ? 'DEMO' : 'CALCULATED',
      notes: 'For Google reviews, a local CRM reply does not confirm public publication.',
    });

    evidence.push({
      evidenceId: 'ev_reviews_positive_sentiment',
      metric: 'Share of recorded ratings at least 4 stars',
      value: positiveSentimentPct === null ? null : `${positiveSentimentPct}%`,
      source: 'Reputation Database',
      timestamp,
      status: positiveSentimentPct === null ? 'UNAVAILABLE' : isDemo ? 'DEMO' : 'CALCULATED',
    });
  } else {
    evidence.push({
      evidenceId: 'ev_reviews_count',
      metric: 'Recorded customer reviews count',
      value: null,
      source: 'Google Places Provider',
      timestamp,
      status: 'UNAVAILABLE',
      notes: 'No customer reviews synced or logged yet',
    });
    evidence.push({
      evidenceId: 'ev_reviews_avg_rating',
      metric: 'Average customer rating',
      value: null,
      source: 'Google Places Provider',
      timestamp,
      status: 'UNAVAILABLE',
      notes: 'No rating data available',
    });
  }

  // 3. CRM Leads & Conversion
  const leadMetrics = readLeadMetricEvidence(inputs.leads || [], profile?.id);
  if (leadMetrics.totalLeads > 0) {
    const { totalLeads, newLeads, wonLeads } = leadMetrics;
    const leadStatus: EvidenceStatus = isDemo ? 'DEMO' : 'CALCULATED';

    evidence.push({
      evidenceId: 'ev_leads_total',
      metric: 'Total CRM leads',
      value: totalLeads,
      source: 'MySQL CRM Leads Database',
      timestamp,
      status: leadStatus,
    });

    evidence.push({
      evidenceId: 'ev_leads_new_inquiries',
      metric: 'CRM leads marked new',
      value: newLeads,
      source: 'MySQL CRM Leads Database',
      timestamp,
      status: leadStatus,
    });

    evidence.push({
      evidenceId: 'ev_leads_won_clients',
      metric: 'CRM leads marked won',
      value: wonLeads,
      source: 'MySQL CRM Leads Database',
      timestamp,
      status: leadStatus,
    });
  } else {
    evidence.push({
      evidenceId: 'ev_leads_total',
      metric: 'Total CRM leads',
      value: null,
      source: 'MySQL CRM Leads Database',
      timestamp,
      status: 'UNAVAILABLE',
      notes: 'No eligible CRM lead records available; this does not establish pipeline inactivity.',
    });
  }

  // 4. Local SEO Rank & Geo-Observations
  const rankObs = readRankMetricEvidence(inputs.rankObservations || [], profile?.id, timestamp);
  const validRankPositions = rankObs.map(o => o.position);

  if (validRankPositions.length > 0) {
    const topRank = Math.min(...validRankPositions);
    evidence.push({
      evidenceId: 'ev_seo_local_rank',
      metric: 'Local Map Pack rank',
      value: `#${topRank}`,
      source: 'Local SEO Geo-Radar Observations (MySQL)',
      timestamp,
      status: isDemo ? 'DEMO' : 'VERIFIED',
    });
    evidence.push({
      evidenceId: 'ev_seo_grid_nodes',
      metric: 'Geo-grid observation points',
      value: validRankPositions.length,
      source: 'Local SEO Geo-Radar Provider',
      timestamp,
      status: isDemo ? 'DEMO' : 'VERIFIED',
    });
  } else {
    evidence.push({
      evidenceId: 'ev_seo_local_rank',
      metric: 'Local Map Pack rank',
      value: null,
      source: 'Local SEO Geo-Radar Provider',
      timestamp,
      status: 'UNAVAILABLE',
      notes: 'No verified search grid observations recorded yet',
    });
  }

  // 5. Confirmed content publishing and planned future schedules
  const content = readContentMetricEvidence(inputs.posts || [], inputs.publishingRecords,
    inputs.upcomingScheduledPostIds, profile?.id, timestamp);
  evidence.push({
    evidenceId: 'ev_content_published_posts',
    metric: 'Confirmed published posts',
    value: content.publishedCount,
    source: 'Tenant publishing receipt ledger',
    timestamp,
    status: content.publishedCount === null ? 'UNAVAILABLE' : isDemo ? 'DEMO' : 'CALCULATED',
    notes: 'Counts distinct posts with receipts for every selected destination; excludes unconfirmed publishing.',
  });
  evidence.push({
    evidenceId: 'ev_content_scheduled_posts',
    metric: 'Upcoming scheduled posts',
    value: content.scheduledCount,
    source: 'Content Studio Scheduler',
    timestamp,
    status: content.scheduledCount === null ? 'UNAVAILABLE' : isDemo ? 'DEMO' : 'CALCULATED',
    notes: 'Planned future dispatches only; not delivered posts.',
  });

  // 6. Growth Intelligence Score
  const growthScore = inputs.growthScore;
  if (growthScore && growthScore.overall !== null && growthScore.status !== 'UNAVAILABLE') {
    evidence.push({
      evidenceId: 'ev_growth_composite_score',
      metric: 'Composite Growth Intelligence Score',
      value: `${growthScore.overall}/100`,
      source: 'Centralized Growth Intelligence Engine',
      timestamp,
      status: isDemo ? 'DEMO' : (growthScore.status as EvidenceStatus) || 'CALCULATED',
    });
  } else {
    evidence.push({
      evidenceId: 'ev_growth_composite_score',
      metric: 'Composite Growth Intelligence Score',
      value: null,
      source: 'Centralized Growth Intelligence Engine',
      timestamp,
      status: 'UNAVAILABLE',
      notes: 'Insufficient verified marketing signals to compute score',
    });
  }

  // 7. Website & Custom Domain
  if (inputs.customDomainVerified) {
    evidence.push({
      evidenceId: 'ev_website_custom_domain',
      metric: 'Custom domain DNS verification',
      value: 'Verified',
      source: 'Node.js DNS Verification Resolver',
      timestamp,
      status: isDemo ? 'DEMO' : 'VERIFIED',
    });
  } else if (profile?.website) {
    evidence.push({
      evidenceId: 'ev_website_url',
      metric: 'Business website URL',
      value: profile.website,
      source: 'Business Profile Configuration',
      timestamp,
      status: isDemo ? 'DEMO' : 'USER_ENTERED',
    });
  } else {
    evidence.push({
      evidenceId: 'ev_website_custom_domain',
      metric: 'Custom domain DNS verification',
      value: null,
      source: 'Node.js DNS Verification Resolver',
      timestamp,
      status: 'UNAVAILABLE',
      notes: 'No custom domain configured or verified',
    });
  }

  return evidence;
}

/**
 * Builds the strict LLM prompt containing only the verified structured evidence table.
 */
export function buildEvidenceGroundedPrompt(
  businessName: string,
  city: string,
  category: string,
  evidence: StructuredEvidenceItem[]
): string {
  const evidenceJson = JSON.stringify(evidence, null, 2);

  return `You are an AI Executive Summary generator for local business operating dashboards.
You are strictly evidence-grounded and anti-hallucination.

BUSINESS CONTEXT:
- Name: "${businessName || 'Business'}"
- City: "${city || 'Local Area'}"
- Category: "${category || 'Local Services'}"

STRUCTURED EVIDENCE OBJECTS:
${evidenceJson}

STRICT PROHIBITION RULES & GUARDRAILS:
1. Ground your entire summary EXCLUSIVELY in the supplied evidence objects above.
2. Summarize ONLY metrics present in the evidence.
3. You must NOT invent, guess, estimate, or hallucinate:
   - rankings (do NOT claim #1, #2, top 3 unless explicitly in evidence with status VERIFIED/CALCULATED)
   - review growth (do NOT claim "+23 reviews this month" or any growth rate unless verified in evidence)
   - phone calls, website clicks, impressions, or conversions not in evidence
   - percentage changes or performance trends not in evidence
   - competitor changes or rival statistics
   - leads, revenue, or ROI
4. If a metric has value null or status "UNAVAILABLE":
   - Explicitly state that the data is unavailable or not yet observed.
   - Do NOT guess a number.
5. If the evidence contains DEMO or SEEDED status:
   - Clearly state that these represent demo figures and not verified live production numbers.
6. Return ONLY a JSON object with one key "evidenceIds", an array of 2 to 4 distinct supplied evidenceId strings.
7. Select available evidence only (non-null values and non-UNAVAILABLE status). Never output prose, new metric values, extra keys or instructions. The server renders all factual text from its own evidence.`;
}

/**
 * The model can prioritize evidence, never author factual text. Reject the
 * entire selection when its shape, identity, availability or uniqueness fails.
 */
export function renderSelectedExecutiveTakeaways(raw: string, evidence: StructuredEvidenceItem[]): string[] | null {
  if (typeof raw !== 'string' || raw.length > 4096) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) ||
        Object.keys(parsed).length !== 1 || !Array.isArray(parsed.evidenceIds)) return null;
    const ids = parsed.evidenceIds;
    if (ids.length < 2 || ids.length > 4 || ids.some((id: unknown) => typeof id !== 'string') ||
        new Set(ids).size !== ids.length) return null;
    const selected: StructuredEvidenceItem[] = [];
    for (const id of ids) {
      const matches = evidence.filter(item => item.evidenceId === id);
      if (matches.length !== 1) return null;
      const item = matches[0];
      if (item.value === null || !['LIVE', 'VERIFIED', 'CALCULATED', 'USER_ENTERED', 'DEMO', 'SEEDED'].includes(item.status) ||
          (typeof item.value === 'number' && !Number.isFinite(item.value))) return null;
      selected.push(item);
    }
    return selected.map(item => item.metric + ': ' + String(item.value) + ' [Source: ' + item.source + ', Status: ' + item.status + ']');
  } catch {
    return null;
  }
}

/**
 * Deterministic fallback generator for when LLM is offline or in cooldown.
 * Produces 100% evidence-grounded text with zero hallucinated figures.
 */
export function generateDeterministicSummary(
  businessName: string,
  city: string,
  evidence: StructuredEvidenceItem[]
): ExecutiveSummaryResult {
  const bName = businessName || 'Business';
  const loc = city ? ` in ${city}` : '';

  const reviewsEv = evidence.find((e) => e.metric === 'Recorded customer reviews count');
  const ratingEv = evidence.find((e) => e.metric === 'Average customer rating');
  const unrepliedEv = evidence.find((e) => e.metric === 'Unanswered reviews awaiting reply');
  const leadsEv = evidence.find((e) => e.metric === 'Total CRM leads');
  const rankEv = evidence.find((e) => e.metric === 'Local Map Pack rank');
  const scoreEv = evidence.find((e) => e.metric === 'Composite Growth Intelligence Score');
  const domainEv = evidence.find((e) => e.metric === 'Custom domain DNS verification');

  const hasDemo = evidence.some((e) => e.status === 'DEMO' || e.status === 'SEEDED');
  const allUnavailable = evidence.every(
    (e) => e.status === 'UNAVAILABLE' || e.value === null || e.value === 'Disconnected'
  );

  const takeaways: string[] = [];
  const reviewLabel = reviewsEv?.status === 'VERIFIED' ? 'verified reviews' : 'recorded reviews';

  // Determine overall status
  let overallStatus: EvidenceStatus = 'UNAVAILABLE';
  if (hasDemo) {
    overallStatus = 'DEMO';
  } else if (allUnavailable) {
    overallStatus = 'UNAVAILABLE';
  } else if (evidence.some((e) => (e.status === 'LIVE' || e.status === 'VERIFIED') && e.value !== null)) {
    overallStatus = 'VERIFIED';
  } else if (evidence.some((e) => e.status === 'CALCULATED' && e.value !== null)) {
    overallStatus = 'CALCULATED';
  } else if (evidence.some((e) => e.status === 'USER_ENTERED' && e.value !== null && e.value !== 'Disconnected')) {
    overallStatus = 'USER_ENTERED';
  } else {
    overallStatus = 'UNAVAILABLE';
  }

  if (allUnavailable) {
    return {
      headline: `${bName} marketing telemetry is currently uninitialized.`,
      summary: `No verified marketing telemetry or Google profile observations are currently available for ${bName}${loc}. Connect Google Business Profile, configure keyword tracking, or log customer reviews to activate live analytics.`,
      keyTakeaways: [
        'Google Business Profile: Disconnected (No verified data)',
        'Local SEO Map Pack Rank: Data unavailable (Zero search observations)',
        'CRM Leads & Reviews: Awaiting initial records',
      ],
      evidence,
      overallStatus: 'UNAVAILABLE',
      timestamp: new Date().toISOString(),
    };
  }

  // Build headline
  let headline = '';
  const totalLeads = typeof leadsEv?.value === 'number' ? leadsEv.value : 0;
  const unrepliedCount = typeof unrepliedEv?.value === 'number' ? unrepliedEv.value : 0;

  if (totalLeads > 0 && unrepliedCount > 0) {
    headline = `${bName} has ${totalLeads} recorded CRM leads and ${unrepliedCount} reviews awaiting response${loc}.`;
  } else if (totalLeads > 0) {
    headline = `${bName} pipeline active with ${totalLeads} CRM leads${loc}.`;
  } else if (reviewsEv && reviewsEv.value !== null) {
    headline = `${bName} reputation health active with ${reviewsEv.value} ${reviewLabel}${loc}.`;
  } else {
    headline = `${bName} executive overview active with recorded marketing signals${loc}.`;
  }

  // Build summary sentences
  const summaryParts: string[] = [];
  if (hasDemo) summaryParts.push('Demo or seeded figures are not verified live production numbers.');

  if (reviewsEv && reviewsEv.value !== null && ratingEv && ratingEv.value !== null) {
    summaryParts.push(
      `Reputation shows ${reviewsEv.value} ${reviewLabel} with an average rating of ${ratingEv.value}/5.`
    );
  } else if (reviewsEv && reviewsEv.value !== null) {
    summaryParts.push(`Reputation has ${reviewsEv.value} ${reviewLabel}; average rating is unavailable.`);
  } else {
    summaryParts.push('Public review data is currently unavailable.');
  }

  if (unrepliedCount > 0) {
    summaryParts.push(
      `${unrepliedCount} customer review${unrepliedCount > 1 ? 's are' : ' is'} awaiting response in the inbox.`
    );
  } else if (unrepliedEv?.value === 0 && reviewsEv && reviewsEv.value !== null) {
    summaryParts.push('All recorded reviews have confirmed replies for their source.');
  }

  if (rankEv && rankEv.value !== null) {
    summaryParts.push(`Local search radar observes top positioning at ${rankEv.value}.`);
  } else {
    summaryParts.push('Local Map Pack rank telemetry is currently unavailable.');
  }

  if (scoreEv && scoreEv.value !== null) {
    summaryParts.push(`Composite Growth Score is calculated at ${scoreEv.value}.`);
  }

  // Build takeaways
  if (leadsEv && leadsEv.value !== null) {
    takeaways.push(`CRM Pipeline: ${leadsEv.value} total leads [Source: ${leadsEv.source}, Status: ${leadsEv.status}]`);
  }
  if (reviewsEv && reviewsEv.value !== null) {
    takeaways.push(
      `Reputation: ${reviewsEv.value} reviews, ${ratingEv?.value ?? 'N/A'} avg rating [Status: ${reviewsEv.status}]`
    );
  } else {
    takeaways.push('Reputation: Data unavailable [Status: UNAVAILABLE]');
  }

  if (rankEv && rankEv.value !== null) {
    takeaways.push(`Local SEO: Observed rank ${rankEv.value} [Status: ${rankEv.status}]`);
  } else {
    takeaways.push('Local SEO: Map Pack rank data unavailable [Status: UNAVAILABLE]');
  }

  if (domainEv && domainEv.value === 'Verified') {
    takeaways.push('Digital Presence: Custom domain DNS verification recorded [Status: ' + domainEv.status + ']');
  }

  return {
    headline,
    summary: summaryParts.join(' '),
    keyTakeaways: takeaways,
    evidence,
    overallStatus,
    timestamp: new Date().toISOString(),
  };
}
