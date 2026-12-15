import { decodeReviewDispatchIdentity, identityMatchesExternalId } from './reviewDispatchReservation';
// Google v4 review resource paths are hierarchical, not URL-encoded as one segment.
export function resolveGoogleReviewResource(integration: any, companyId: string, externalId: string) {
  if (!companyId || integration?.company_id !== companyId || integration.provider !== 'google_gmb_oauth') return null;
  const credentials = integration.credentials;
  const segment = (v: unknown, prefix: string) => {
    if (typeof v !== 'string') return null;
    const raw = v.startsWith(prefix + '/') ? v.slice(prefix.length + 1) : v;
    return /^[A-Za-z0-9_-]+$/.test(raw) && raw.length <= 200 ? raw : null;
  };
  const account = segment(credentials?.accountId, 'accounts');
  const location = segment(credentials?.locationId, 'locations');
  const token = credentials?.oauthToken;
  if (!account || !location || typeof token !== 'string' || !token.trim() || /[\r\n]/.test(token)) return null;
  if (typeof externalId !== 'string') return null;
  const prefix = 'accounts/' + account + '/locations/' + location + '/reviews/';
  const reviewId = segment(externalId.startsWith(prefix) ? externalId.slice(prefix.length) : externalId, 'reviews');
  if (!reviewId) return null;
  const name = prefix + reviewId;
  return { name, reviewId, token: token.trim(), url: 'https://mybusiness.googleapis.com/v4/' + name };
}

export function approvedReplyMatches(body: any, text: string): boolean {
  return typeof text === 'string' && !!text.trim() && body?.comment === text &&
    typeof body.updateTime === 'string' && Number.isFinite(Date.parse(body.updateTime)) &&
    body.reviewReplyState === 'APPROVED' && (!body.policyViolation || body.policyViolation === 'POLICY_VIOLATION_UNSPECIFIED') && !body.error;
}

export async function readReservedGoogleReply(integration: any, companyId: string, review: any, request = fetch) {
  if (!companyId || review?.company_id !== companyId || review.reply_status !== 'DISPATCH_RESERVED' ||
      (review.replied !== false && review.replied !== 0) || review.provenance_status !== 'GOOGLE_VERIFIED' ||
      !['google','google_verified'].includes(review.source) || typeof review.reply_text !== 'string' || !review.reply_text.trim())
    return { code: 'NOT_RESERVED' };
  const identity = decodeReviewDispatchIdentity(review.dispatch_identity);
  if (!identity || !identityMatchesExternalId(identity, review.external_review_id)) return { code: 'LEGACY_HOLD' };
  const resource = resolveGoogleReviewResource(integration, companyId, review.external_review_id);
  if (!resource) return { code: 'NOT_CONFIGURED' };
  if (resource.name !== identity.resource) return { code: 'IDENTITY_MISMATCH' };
  try {
    const response = await request(resource.url, { method: 'GET', headers: { Authorization: 'Bearer ' + resource.token }, redirect: 'error', signal: AbortSignal.timeout(6000) });
    if (!response.ok) return { code: 'UNCONFIRMED' };
    const body = await response.json();
    if (body?.error || body?.name !== resource.name || body?.reviewId !== resource.reviewId) return { code: 'IDENTITY_MISMATCH' };
    if (!approvedReplyMatches(body.reviewReply, review.reply_text)) return { code: 'REPLY_NOT_CONFIRMED' };
    return { code: 'CONFIRMED', providerUpdatedAt: body.reviewReply.updateTime, identity };
  } catch { return { code: 'UNCONFIRMED' }; }
}
