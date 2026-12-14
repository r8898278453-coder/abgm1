// Stored evidence only. A local reply is not an external publication receipt.
export function reviewEvidenceState(review: any) {
  const source = String(review?.source || '').trim().toLowerCase();
  const provenance = review?.provenance_status || review?.provenanceStatus;
  const status = review?.reply_status || review?.replyStatus;
  const conflicting = Boolean(
    (review?.provenance_status && review?.provenanceStatus && review.provenance_status !== review.provenanceStatus) ||
    (review?.reply_status && review?.replyStatus && review.reply_status !== review.replyStatus));
  const google = ['google', 'google_verified'].includes(source) || provenance === 'GOOGLE_VERIFIED';
  const providerVerified = !conflicting && (
    (provenance === 'GOOGLE_VERIFIED' && ['google', 'google_verified'].includes(source)) ||
    (provenance === 'FACEBOOK_VERIFIED' && ['facebook', 'facebook_verified'].includes(source)) ||
    (provenance === 'OTHER_PROVIDER_VERIFIED' && !['manual', 'user_entered', 'unknown', 'google', 'google_verified', 'facebook', 'facebook_verified'].includes(source) && Boolean(source)));
  const replied = review?.replied === true || review?.replied === 1;
  const localRecorded = !conflicting && replied && status === 'LOCAL_ONLY';
  // Legacy explicit Google reply receipt statuses are retained unless contradicted by provenance.
  const googlePublished = !conflicting && replied && google && provenance !== 'USER_ENTERED' &&
    (!provenance || provenance === 'UNKNOWN' || provenance === 'GOOGLE_VERIFIED') &&
    ['GOOGLE_PUBLISHED', 'GOOGLE_VERIFIED'].includes(status);
  const manualConfirmed = !conflicting && replied && !google &&
    ['manual', 'user_entered'].includes(source) && (!provenance || ['USER_ENTERED', 'UNKNOWN'].includes(provenance)) &&
    (!status || status === 'LOCAL_ONLY');
  const replyText = review?.reply_text ?? review?.replyText;
  // Automation is conservative: recorded, failed, contradictory or uncertain replies must not replay.
  const mayCreateReply = !conflicting && !replied && !status && !(typeof replyText === 'string' && replyText.trim());
  const externalId = review?.external_review_id ?? review?.externalReviewId;
  const providerDispatchEligible = providerVerified && google && typeof externalId === 'string' && Boolean(externalId.trim()) &&
    !(review?.external_review_id && review?.externalReviewId && review.external_review_id !== review.externalReviewId);
  return { providerVerified, localRecorded, googlePublished, confirmed: googlePublished || manualConfirmed,
    mayCreateReply, providerDispatchEligible };
}

// Reject duplicate record IDs and foreign or contradictory tenant aliases. Older aggregate callers
// may supply records without IDs; audit and automation require explicit IDs.
export function scopedReviewEvidence(records: any[], companyId?: string, requireId = false) {
  const scoped = records.filter(r => r && typeof r === 'object' && !Array.isArray(r) &&
    (!companyId || ((!r.company_id || r.company_id === companyId) && (!r.companyId || r.companyId === companyId))) &&
    (!r.company_id || !r.companyId || r.company_id === r.companyId) &&
    (!requireId || (typeof r.id === 'string' && Boolean(r.id.trim()))));
  const counts = new Map<string, number>();
  for (const r of scoped) if (typeof r.id === 'string' && r.id.trim()) counts.set(r.id, (counts.get(r.id) || 0) + 1);
  return scoped.filter(r => typeof r.id !== 'string' || !r.id.trim() || counts.get(r.id) === 1);
}
