import { BusinessProfile, ReviewItem, ContentPost, LeadItem, RankObservation } from '../src/types';

export type AuditItemLifecycleStatus =
  | 'OPEN'
  | 'FIX_REQUESTED'
  | 'REMEDIATION_EXECUTED'
  | 'REVERIFYING'
  | 'RESOLVED'
  | 'MANUAL_ACTION_REQUIRED'
  | 'FAILED';

export interface AuditItemWithEvidence {
  id: string;
  issue: string;
  title: string;
  category: 'google' | 'seo' | 'reviews' | 'social' | 'content' | 'website';
  severity: 'critical' | 'important' | 'recommended' | 'good';
  evidence: string;
  source: string;
  timestamp: string;
  recommendation: string;
  impact: string;
  actionText: string;
  resolved: boolean;
  status: AuditItemLifecycleStatus;
  remediationType?: 'automated' | 'manual';
  requestedAt?: string;
  requestedBy?: string;
  resolvedAt?: string | null;
  lifecycleHistory?: { status: AuditItemLifecycleStatus; timestamp: string; evidence: string; actorId?: string }[];

  benchmark?: {
    claim: string;
    source: string;
    date: string;
    population: string;
    methodology: string;
  };
}

export interface AuditEngineInputs {
  companyId: string;
  businessProfile?: BusinessProfile | any | null;
  reviews?: (ReviewItem | any)[] | null;
  rankObservations?: (RankObservation | any)[] | null;
  contentPosts?: (ContentPost | any)[] | null;
  leads?: (LeadItem | any)[] | null;
  campaigns?: any[] | null;
  customDomainVerified?: boolean;
  googlePlacesVerified?: boolean;
  overrideTimestamp?: string;
}

/**
 * Canonical Evidence-Based Growth Audit Engine
 * Evaluates real marketing and operating evidence to produce verified audit issues.
 * STRICT ANTI-FABRICATION RULE:
 * If an area has no recorded data, do NOT generate unbacked factual claims.
 * All benchmark claims must contain authentic methodological provenance.
 */
export function generateEvidenceBasedAudit(inputs: AuditEngineInputs): AuditItemWithEvidence[] {
  const timestamp = inputs.overrideTimestamp || new Date().toISOString();
  const auditItems: AuditItemWithEvidence[] = [];

  const profile = inputs.businessProfile;
  const isGoogleConnected = inputs.googlePlacesVerified === true;

  // 1. Google Profile Presence & Verification
  if (!isGoogleConnected) {
    auditItems.push({
      id: `aud_gmb_unlinked_${inputs.companyId}`,
      issue: 'Google Business Profile not linked',
      title: 'Google Business Profile Disconnected',
      category: 'google',
      severity: 'critical',
      evidence: 'No verified Google Places integration evidence supplied',
      source: 'Business Profile Configuration',
      timestamp,
      recommendation: 'Connect Google Places ID in Integrations to sync place details, hours, and customer reviews.',
      impact: 'Missing direct Google Maps synchronization and automated reputation sync.',
      actionText: 'Connect Google Places in Integrations',
      resolved: false,
      status: 'MANUAL_ACTION_REQUIRED',
      remediationType: 'manual',
    });
  } else {
    auditItems.push({
      id: `aud_gmb_verified_${inputs.companyId}`,
      issue: 'Google Business Profile connection active',
      title: 'Google Business Profile Connected',
      category: 'google',
      severity: 'good',
      evidence: 'Verified Google Places integration and place ID recorded',
      source: 'Google Places API',
      timestamp,
      recommendation: 'Maintain accurate operational hours and verified location metadata.',
      impact: 'Enables continuous synchronization of reviews and Google Maps place details.',
      actionText: 'View Google Profile',
      resolved: true,
      status: 'RESOLVED',
      remediationType: 'manual',
    });
  }

  // 2. Reviews & Reputation Engagement
  const reviews = inputs.reviews || [];
  if (reviews.length > 0) {
    const unreplied = reviews.filter(r => {
      const source = String(r.source || '').toLowerCase();
      const status = r.reply_status || r.replyStatus;
      if (source === 'google' || source === 'google_verified' || r.provenance_status === 'GOOGLE_VERIFIED') {
        return !r.replied || !['GOOGLE_PUBLISHED', 'GOOGLE_VERIFIED'].includes(status);
      }
      return !r.replied || status === 'FAILED';
    });
    const lowRatingReviews = reviews.filter(r => typeof r.rating === 'number' && Number.isFinite(r.rating) && r.rating >= 1 && r.rating <= 3);

    if (unreplied.length > 0) {
      auditItems.push({
        id: `aud_reviews_unreplied_${inputs.companyId}`,
        issue: `${unreplied.length} customer review${unreplied.length > 1 ? 's' : ''} awaiting response`,
        title: 'Unanswered Customer Reviews in Queue',
        category: 'reviews',
        severity: unreplied.length >= 3 ? 'critical' : 'important',
        evidence: `${unreplied.length} of ${reviews.length} reviews without a confirmed reply for their source`,
        source: 'MySQL Reviews Database',
        timestamp,
        recommendation: 'Respond to pending customer reviews to boost local consumer trust and Google engagement algorithm signals.',
        impact: 'Unanswered reviews reduce conversion rates and customer satisfaction scores.',
        actionText: 'Reply to Reviews',
        resolved: false,
        status: 'MANUAL_ACTION_REQUIRED',
        remediationType: 'manual',
      });
    }

    if (lowRatingReviews.length > 0) {
      auditItems.push({
        id: `aud_reviews_low_rating_${inputs.companyId}`,
        issue: `${lowRatingReviews.length} critical review${lowRatingReviews.length > 1 ? 's' : ''} (<= 3 stars) requiring resolution`,
        title: 'Critical Customer Feedback Flagged',
        category: 'reviews',
        severity: 'important',
        evidence: `${lowRatingReviews.length} reviews with rating <= 3 detected`,
        source: 'MySQL Reviews Database',
        timestamp,
        recommendation: 'Reach out to dissatisfied customers and publish professional resolution responses.',
        impact: 'Lower ratings directly impact local search click-through rate.',
        actionText: 'Manage Critical Reviews',
        resolved: false,
        status: 'MANUAL_ACTION_REQUIRED',
        remediationType: 'manual',
      });
    }
  }

  // 3. Local SEO & Map Pack Radar Observations
  const rankObs = inputs.rankObservations || [];
  const validPositions = rankObs
    .map((o) => o.position)
    .filter((p): p is number => typeof p === 'number' && p > 0);

  if (validPositions.length > 0) {
    const avgRank = validPositions.reduce((a, b) => a + b, 0) / validPositions.length;
    const outerDropNodes = rankObs.filter((o) => typeof o.position === 'number' && o.position > 3);

    if (avgRank > 3) {
      auditItems.push({
        id: `aud_seo_outside_3pack_${inputs.companyId}`,
        issue: `Local ranking outside Google 3-Pack (Average rank: #${avgRank.toFixed(1)})`,
        title: 'Map Pack Visibility Below 3-Pack',
        category: 'seo',
        severity: avgRank > 7 ? 'critical' : 'important',
        evidence: `Average rank position #${avgRank.toFixed(1)} across ${validPositions.length} geocoded grid nodes`,
        source: 'Local SEO Geo-Radar Observations',
        timestamp,
        recommendation: 'Optimize primary Google category, local citation consistency, and local review keyword velocity.',
        impact: 'Lower map pack rankings reduce local visibility and direct consumer calls.',
        actionText: 'Optimize Local SEO',
        resolved: false,
        status: 'OPEN',
        remediationType: 'automated',
      });
    }

    if (outerDropNodes.length > 0) {
      auditItems.push({
        id: `aud_seo_perimeter_drop_${inputs.companyId}`,
        issue: `Rank drop detected across ${outerDropNodes.length} outer geographic nodes`,
        title: 'Perimeter Geo-Grid Visibility Drop',
        category: 'seo',
        severity: 'recommended',
        evidence: `${outerDropNodes.length} nodes (indices: ${outerDropNodes.map((n) => n.gridIndex).join(', ')}) observe position > 3`,
        source: 'Local SEO Geo-Radar (3x3 Multi-Coordinate Scan)',
        timestamp,
        recommendation: 'Create localized service pages and geo-tagged project updates targeting outer node areas.',
        impact: 'Limits discovery for high-intent nearby customers in outer transit corridors.',
        actionText: 'View Geo-Grid Map',
        resolved: false,
        status: 'MANUAL_ACTION_REQUIRED',
        remediationType: 'manual',
      });
    }
  }

  // 4. Content Publishing Activity & Consistency
  const posts = inputs.contentPosts || [];
  if (posts.length > 0) {
    const published = posts.filter((p) => p.status === 'published');
    const scheduled = posts.filter((p) => p.status === 'scheduled');

    if (scheduled.length === 0) {
      auditItems.push({
        id: `aud_content_no_scheduled_${inputs.companyId}`,
        issue: 'No upcoming content scheduled in publishing calendar',
        title: 'Empty Publishing Schedule',
        category: 'content',
        severity: 'recommended',
        evidence: `0 scheduled posts found in active content schedule (${published.length} past published)`,
        source: 'Content Studio Scheduler',
        timestamp,
        recommendation: 'Schedule at least 2 promotional or educational posts per week to maintain Google & social activity.',
        impact: 'Consistent weekly publishing provides active engagement signals to local search algorithms.',
        actionText: 'Schedule Posts',
        resolved: false,
        status: 'OPEN',
        remediationType: 'automated',
      });
    }
  }

  // 5. CRM Leads & Pipeline Response Velocity
  const leads = inputs.leads || [];
  if (leads.length > 0) {
    const newLeads = leads.filter((l) => l.stage === 'new');
    if (newLeads.length > 0) {
      auditItems.push({
        id: `aud_leads_uncontacted_${inputs.companyId}`,
        issue: `${newLeads.length} new inbound lead${newLeads.length > 1 ? 's' : ''} awaiting initial contact`,
        title: 'Uncontacted Inbound Leads in CRM',
        category: 'website',
        severity: 'critical',
        evidence: `${newLeads.length} leads in stage 'new' in CRM pipeline`,
        source: 'MySQL CRM Leads Database',
        timestamp,
        recommendation: 'Reach out to new leads via WhatsApp or Phone Call promptly to maximize close rate.',
        impact: 'Prompt lead follow-up significantly improves inquiry qualification and close probability.',
        actionText: 'Open Leads CRM',
        resolved: false,
        status: 'OPEN',
        remediationType: 'automated',
      });
    }
  }

  // 6. Website & Domain Verification
  if (!inputs.customDomainVerified && (!profile?.website || profile.website.trim().length === 0)) {
    auditItems.push({
      id: `aud_website_missing_${inputs.companyId}`,
      issue: 'Custom domain and business website not configured',
      title: 'No Verified Web Storefront',
      category: 'website',
      severity: 'recommended',
      evidence: 'No verified custom domain or website URL registered',
      source: 'Custom Domain & SSL Gateway',
      timestamp,
      recommendation: 'Connect a custom domain with automated SSL edge caching in Custom Domains.',
      impact: 'Dedicated websites provide higher conversion authority for digital campaigns.',
      actionText: 'Configure Custom Domain',
      resolved: false,
      status: 'MANUAL_ACTION_REQUIRED',
      remediationType: 'manual',
    });
  }

  return auditItems;
}

/** Merge current evidence with the stored issue lifecycle. Absence alone is not proof of resolution. */
export function mergeAuditLifecycle(
  companyId: string,
  fresh: AuditItemWithEvidence[],
  previous: AuditItemWithEvidence[],
  observedAt: string,
  request?: { auditId: string; actorId: string }
): AuditItemWithEvidence[] {
  const prefixes = ['gmb_unlinked', 'gmb_verified', 'reviews_unreplied', 'reviews_low_rating',
    'seo_outside_3pack', 'seo_perimeter_drop', 'content_no_scheduled', 'leads_uncontacted', 'website_missing'];
  const known = new Set(prefixes.map(prefix => 'aud_' + prefix + '_' + companyId));
  const prior = new Map(previous.filter(item => item && known.has(item.id)).map(item => [item.id, item]));
  const current = new Map(fresh.map(item => [item.id, item]));
  const output: AuditItemWithEvidence[] = [];
  const append = (item: AuditItemWithEvidence, old?: AuditItemWithEvidence, force = false) => {
    const history = Array.isArray(old?.lifecycleHistory) ? old.lifecycleHistory.slice(-19) : [];
    if (force || !history.length || history[history.length - 1].status !== item.status) {
      history.push({ status: item.status, timestamp: observedAt, evidence: item.evidence, ...(force && request ? { actorId: request.actorId } : {}) });
    }
    output.push({ ...item, timestamp: observedAt, lifecycleHistory: history });
  };
  for (const item of fresh) {
    const old = prior.get(item.id);
    const requested = request?.auditId === item.id && !item.resolved;
    const carryRequest = !item.resolved && old && !old.resolved && old.requestedAt;
    append({
      ...item,
      status: requested || carryRequest ? 'MANUAL_ACTION_REQUIRED' : item.status,
      requestedAt: requested ? observedAt : carryRequest ? old?.requestedAt : undefined,
      requestedBy: requested ? request?.actorId : carryRequest ? old?.requestedBy : undefined,
      resolvedAt: item.resolved ? old?.resolvedAt || observedAt : null,
    }, old, requested === true);
  }
  // Only the explicit positive Google Places condition currently verifies a missing setup issue.
  // Other absent issues need fresh positive evidence before they can be closed.
  const googleVerified = current.get('aud_gmb_verified_' + companyId)?.resolved === true;
  for (const [id, old] of prior) {
    if (current.has(id) || id === 'aud_gmb_verified_' + companyId) continue;
    const verified = id === 'aud_gmb_unlinked_' + companyId && googleVerified;
    append({ ...old, timestamp: observedAt, resolved: verified,
      status: verified ? 'RESOLVED' : 'REVERIFYING',
      resolvedAt: verified ? old.resolvedAt || observedAt : null,
      evidence: verified ? 'Verified Google Places integration and place ID recorded' :
        'Issue not present in the latest scan; positive resolution evidence not yet confirmed.',
    }, old);
  }
  return output;
}
