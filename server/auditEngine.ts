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
  subjectIds?: string[];
  observationSubjects?: { key: string; timestamp: string }[];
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
  upcomingScheduledPostIds?: string[];
  overrideTimestamp?: string;
}

export interface AuditResolutionEvidence {
  confirmedReviewIds: string[];
  progressedLeadIds: string[];
  upcomingScheduledPostIds: string[];
  verifiedDomain: boolean;
  configuredWebsite?: boolean;
  improvedRatingObservations: { key: string; timestamp: string }[];
  topThreeObservations: { key: string; timestamp: string }[];
}

// Conflicting duplicate identities cannot substantiate either a finding or its closure.
function uniqueAuditSubjects(records: any[], companyId: string) {
  const scoped = records.filter(r => r && typeof r.id === 'string' && r.id.trim() &&
    (!r.company_id || r.company_id === companyId) && (!r.companyId || r.companyId === companyId));
  const counts = new Map<string, number>();
  for (const row of scoped) counts.set(row.id, (counts.get(row.id) || 0) + 1);
  return scoped.filter(row => counts.get(row.id) === 1);
}

function hasConfirmedAuditReply(review: any): boolean {
  const source = String(review.source || '').toLowerCase();
  const status = review.reply_status || review.replyStatus;
  const replied = review.replied === true || review.replied === 1;
  if (source === 'google' || source === 'google_verified' || (review.provenance_status || review.provenanceStatus) === 'GOOGLE_VERIFIED') {
    return replied && ['GOOGLE_PUBLISHED', 'GOOGLE_VERIFIED'].includes(status);
  }
  return replied && ['manual', 'user_entered'].includes(source) && status !== 'FAILED';
}

// Only comparable provider observations can establish a ranking change.
function auditRankNodes(inputs: AuditEngineInputs): { key: string; timestamp: string; position: number; index: number }[] {
  const cutoff = Date.parse(inputs.overrideTimestamp || new Date().toISOString());
  const candidates = (inputs.rankObservations || []).flatMap(o => {
    if (!o) return [];
    const company = o.company_id || o.companyId;
    if ((o.company_id && o.company_id !== inputs.companyId) || (o.companyId && o.companyId !== inputs.companyId)) return [];
    const target = o.target_place_id || o.targetPlaceId;
    const index = o.grid_index ?? o.gridIndex;
    const provider = String(o.provider || '').trim().toLowerCase();
    if (company !== inputs.companyId || typeof target !== 'string' || !target.trim() ||
        typeof o.keyword !== 'string' || !o.keyword.trim() ||
        !['dataforseo', 'dataforseo local serp api', 'serpapi', 'serpapi google maps serp'].includes(provider) ||
        !['LIVE', 'VERIFIED'].includes(o.status) ||
        !Number.isInteger(index) || index < 0 || index > 8 ||
        !Number.isFinite(o.latitude) || !Number.isFinite(o.longitude) ||
        Math.abs(o.latitude) > 90 || Math.abs(o.longitude) > 180 ||
        !Number.isInteger(o.position) || o.position < 1 ||
        !Number.isFinite(Date.parse(o.timestamp)) || !Number.isFinite(cutoff) || Date.parse(o.timestamp) > cutoff) return [];
    return [{ key: JSON.stringify([o.keyword.trim().toLowerCase(), target, provider, index, o.latitude, o.longitude]),
      timestamp: new Date(o.timestamp).toISOString(), position: o.position as number, index: index as number }];
  });
  // Ambiguous duplicate node observations cannot verify a condition.
  return candidates.filter(node => candidates.filter(other => other.key === node.key).length === 1);
}

function verifiedRatingObservation(review: any, companyId: string): { key: string; timestamp: string } | null {
  if (!review || (review.company_id || review.companyId) !== companyId ||
      (review.company_id && review.company_id !== companyId) || (review.companyId && review.companyId !== companyId) ||
      typeof review.id !== 'string' || !review.id ||
      !['GOOGLE_VERIFIED', 'FACEBOOK_VERIFIED', 'OTHER_PROVIDER_VERIFIED'].includes(review.provenance_status || review.provenanceStatus) ||
      !Number.isFinite(Date.parse(review.retrieved_at || review.retrievedAt))) return null;
  return { key: review.id, timestamp: new Date(review.retrieved_at || review.retrievedAt).toISOString() };
}

// A configured public web URL resolves only the missing-configuration finding.
// It is not evidence of DNS ownership, SSL, uptime, or conversion performance.
function hasConfiguredAuditWebsite(profile: any): boolean {
  if (typeof profile?.website !== 'string' || !profile.website.trim()) return false;
  try {
    const url = new URL(profile.website.trim());
    return ['http:', 'https:'].includes(url.protocol) && Boolean(url.hostname) && !url.username && !url.password;
  } catch { return false; }
}

export function collectAuditResolutionEvidence(inputs: AuditEngineInputs): AuditResolutionEvidence {
  const reviews = uniqueAuditSubjects(inputs.reviews || [], inputs.companyId);
  const leads = uniqueAuditSubjects(inputs.leads || [], inputs.companyId);
  const cutoff = Date.parse(inputs.overrideTimestamp || new Date().toISOString());
  return {
    // For non-Google reviews, only a manual record can substantiate local reply completion.
    confirmedReviewIds: reviews.filter(hasConfirmedAuditReply).map(r => r.id),
    progressedLeadIds: leads.filter(l =>
      ['contacted', 'qualified', 'opportunity', 'quotation', 'proposal', 'won', 'lost'].includes(l.stage)).map(l => l.id),
    upcomingScheduledPostIds: Array.isArray(inputs.upcomingScheduledPostIds) ? inputs.upcomingScheduledPostIds : [],
    verifiedDomain: inputs.customDomainVerified === true,
    configuredWebsite: hasConfiguredAuditWebsite(inputs.businessProfile),
    improvedRatingObservations: reviews.filter(r => typeof r.rating === 'number' && r.rating > 3 && r.rating <= 5)
      .map(r => verifiedRatingObservation(r, inputs.companyId)).filter((r): r is { key: string; timestamp: string } => r !== null && Date.parse(r.timestamp) <= cutoff),
    topThreeObservations: auditRankNodes(inputs).filter(node => node.position <= 3).map(({ key, timestamp }) => ({ key, timestamp })),
  };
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
      issue: 'Google Places verification not recorded',
      title: 'Google Places Verification Required',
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
      issue: 'Google Places verification recorded',
      title: 'Google Places Verification Recorded',
      category: 'google',
      severity: 'good',
      evidence: 'Verified Google Places integration and place ID recorded',
      source: 'Google Places API',
      timestamp,
      recommendation: 'Maintain accurate operational hours and verified location metadata.',
      impact: 'Stored Places verification does not establish OAuth account access or ongoing synchronization.',
      actionText: 'View Google Profile',
      resolved: true,
      status: 'RESOLVED',
      remediationType: 'manual',
    });
  }

  // 2. Reviews & Reputation Engagement
  const reviews = uniqueAuditSubjects(inputs.reviews || [], inputs.companyId);
  if (reviews.length > 0) {
    const unreplied = reviews.filter(r => !hasConfirmedAuditReply(r));
    const lowRatingReviews = reviews.filter(r => typeof r.rating === 'number' && Number.isFinite(r.rating) && r.rating >= 1 && r.rating <= 3);

    if (unreplied.length > 0) {
      auditItems.push({
        id: `aud_reviews_unreplied_${inputs.companyId}`,
        subjectIds: unreplied.map(r => r.id).filter(id => typeof id === 'string' && id.length > 0),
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
        subjectIds: lowRatingReviews.map(r => r.id).filter(id => typeof id === 'string' && id.length > 0),
        observationSubjects: lowRatingReviews.map(r => verifiedRatingObservation(r, inputs.companyId)).filter((r): r is { key: string; timestamp: string } => r !== null),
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
  const rankObs = auditRankNodes(inputs);
  const validPositions = rankObs.map(o => o.position);

  if (validPositions.length > 0) {
    const avgRank = validPositions.reduce((a, b) => a + b, 0) / validPositions.length;
    const outerDropNodes = rankObs.filter(o => o.index !== 4 && o.position > 3);

    if (avgRank > 3) {
      auditItems.push({
        id: `aud_seo_outside_3pack_${inputs.companyId}`,
        observationSubjects: rankObs.map(({ key, timestamp }) => ({ key, timestamp })),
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
        observationSubjects: outerDropNodes.map(({ key, timestamp }) => ({ key, timestamp })),
        issue: `Rank drop detected across ${outerDropNodes.length} outer geographic nodes`,
        title: 'Perimeter Geo-Grid Visibility Drop',
        category: 'seo',
        severity: 'recommended',
        evidence: `${outerDropNodes.length} nodes (indices: ${outerDropNodes.map((n) => n.index).join(', ')}) observe position > 3`,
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
  const posts = (inputs.contentPosts || []).filter(p => p && (!p.company_id || p.company_id === inputs.companyId) && (!p.companyId || p.companyId === inputs.companyId));
  if (posts.length > 0 || Array.isArray(inputs.upcomingScheduledPostIds)) {
    const published = posts.filter((p) => p.status === 'published');
    const scheduled = Array.isArray(inputs.upcomingScheduledPostIds) ? inputs.upcomingScheduledPostIds : posts.filter(p => p.status === 'scheduled');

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
  const leads = uniqueAuditSubjects(inputs.leads || [], inputs.companyId);
  if (leads.length > 0) {
    const newLeads = leads.filter((l) => l.stage === 'new');
    if (newLeads.length > 0) {
      auditItems.push({
        id: `aud_leads_uncontacted_${inputs.companyId}`,
        subjectIds: newLeads.map(l => l.id).filter(id => typeof id === 'string' && id.length > 0),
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
  if (!inputs.customDomainVerified && !hasConfiguredAuditWebsite(profile)) {
    auditItems.push({
      id: `aud_website_missing_${inputs.companyId}`,
      issue: 'Custom domain and business website not configured',
      title: 'Website Configuration Missing',
      category: 'website',
      severity: 'recommended',
      evidence: 'No verified custom domain or website URL registered',
      source: 'Custom Domain & SSL Gateway',
      timestamp,
      recommendation: 'Save a valid HTTP(S) business website URL or connect and verify a custom domain.',
      impact: 'Dedicated websites provide higher conversion authority for digital campaigns.',
      actionText: 'Configure Website',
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
  request?: { auditId: string; actorId: string },
  resolution?: AuditResolutionEvidence
): AuditItemWithEvidence[] {
  const prefixes = ['gmb_unlinked', 'gmb_verified', 'reviews_unreplied', 'reviews_low_rating',
    'seo_outside_3pack', 'seo_perimeter_drop', 'content_no_scheduled', 'leads_uncontacted', 'website_missing'];
  const known = new Set(prefixes.map(prefix => 'aud_' + prefix + '_' + companyId));
  const prior = new Map(previous.filter(item => item && known.has(item.id)).map(item => [item.id, item]));
  const scopedFresh = fresh.filter(item => item && known.has(item.id));
  if (new Set(scopedFresh.map(item => item.id)).size !== scopedFresh.length) throw new Error('AUDIT_DUPLICATE_CURRENT_FINDING');
  const current = new Map(scopedFresh.map(item => [item.id, item]));
  const output: AuditItemWithEvidence[] = [];
  const append = (item: AuditItemWithEvidence, old?: AuditItemWithEvidence, force = false) => {
    const history = Array.isArray(old?.lifecycleHistory) ? old.lifecycleHistory.slice(-19) : [];
    if (force || !history.length || history[history.length - 1].status !== item.status) {
      history.push({ status: item.status, timestamp: observedAt, evidence: item.evidence, ...(force && request ? { actorId: request.actorId } : {}) });
    }
    output.push({ ...item, timestamp: observedAt, lifecycleHistory: history });
  };
  for (const item of scopedFresh) {
    const old = prior.get(item.id);
    const requested = request?.auditId === item.id && !item.resolved;
    const carryRequest = !item.resolved && old && !old.resolved && old.requestedAt;
    const observations = new Map<string, string>();
    for (const subject of [...(old && !old.resolved && Array.isArray(old.observationSubjects) ? old.observationSubjects : []), ...(item.observationSubjects || [])]) {
      if (!subject || typeof subject.key !== 'string' || !Number.isFinite(Date.parse(subject.timestamp))) continue;
      if (!observations.has(subject.key) || Date.parse(subject.timestamp) > Date.parse(observations.get(subject.key)!)) observations.set(subject.key, subject.timestamp);
    }
    append({
      ...item,
      subjectIds: item.subjectIds ? [...new Set([...(old && !old.resolved && Array.isArray(old.subjectIds) ? old.subjectIds : []), ...item.subjectIds])] : undefined,
      observationSubjects: observations.size ? Array.from(observations, ([key, timestamp]) => ({ key, timestamp })) : undefined,
      status: requested || carryRequest ? 'MANUAL_ACTION_REQUIRED' : item.status,
      requestedAt: requested ? observedAt : carryRequest ? old?.requestedAt : undefined,
      requestedBy: requested ? request?.actorId : carryRequest ? old?.requestedBy : undefined,
      resolvedAt: item.resolved ? old?.resolvedAt || observedAt : null,
    }, old, requested === true);
  }
  // Close only on positive evidence, including all previously tracked review/lead IDs.
  // Missing/deleted records alone are never evidence of a fix.
  const googleVerified = current.get('aud_gmb_verified_' + companyId)?.resolved === true;
  for (const [id, old] of prior) {
    if (current.has(id) || id === 'aud_gmb_verified_' + companyId) continue;
    const subjects = Array.isArray(old.subjectIds) ? old.subjectIds : [];
    const allConfirmed = (ids: string[] | undefined) => subjects.length > 0 && subjects.every(subject => ids?.includes(subject));
    const baselines = Array.isArray(old.observationSubjects) ? old.observationSubjects : [];
    const scanTime = Date.parse(observedAt);
    const allNewer = (records: { key: string; timestamp: string }[] | undefined) => Number.isFinite(scanTime) && baselines.length > 0 && baselines.every(b =>
      records?.some(r => r.key === b.key && Date.parse(r.timestamp) > Date.parse(b.timestamp) &&
        Date.parse(r.timestamp) <= scanTime));
    let proof: string | null = null;
    if (id === 'aud_gmb_unlinked_' + companyId && googleVerified) proof = 'Verified Google Places integration and place ID recorded';
    if (id === 'aud_reviews_unreplied_' + companyId && allConfirmed(resolution?.confirmedReviewIds)) {
      proof = 'All previously tracked review records have confirmed replies for their source.';
    }
    if (id === 'aud_leads_uncontacted_' + companyId && allConfirmed(resolution?.progressedLeadIds)) {
      proof = 'All previously tracked leads have left the new CRM stage; contact delivery is not verified.';
    }
    if (id === 'aud_content_no_scheduled_' + companyId && resolution?.upcomingScheduledPostIds.length) {
      proof = 'At least one saved post has a valid upcoming schedule; publication is not verified.';
    }
    if (id === 'aud_website_missing_' + companyId) {
      if (resolution?.verifiedDomain) {
        proof = 'Active custom domain, active SSL and stored domain verification evidence recorded.';
      } else if (resolution?.configuredWebsite === true) {
        proof = 'A valid business website URL is configured; domain ownership, SSL and uptime are not verified.';
      }
    }
    if (id === 'aud_reviews_low_rating_' + companyId && subjects.length > 0 && subjects.every(subject => baselines.some(b => b.key === subject)) &&
        allNewer(resolution?.improvedRatingObservations)) {
      proof = 'All tracked low-rating reviews now have newer verified ratings above 3 stars; customer satisfaction or dispute resolution is not independently verified.';
    }
    if (['aud_seo_outside_3pack_', 'aud_seo_perimeter_drop_'].some(prefix => id === prefix + companyId) && allNewer(resolution?.topThreeObservations)) {
      proof = 'All tracked keyword, place, provider and grid coordinates now have newer stored top-three rank observations.';
    }
    const verified = proof !== null;
    append({ ...old, timestamp: observedAt, resolved: verified,
      status: verified ? 'RESOLVED' : 'REVERIFYING',
      resolvedAt: verified ? old.resolvedAt || observedAt : null,
      evidence: proof ||
        'Issue not present in the latest scan; positive resolution evidence not yet confirmed.',
    }, old);
  }
  return output;
}
