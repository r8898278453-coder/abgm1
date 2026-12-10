import {fixedProviderRequest} from './core/safeProviderRequest';
import {localProviderJson} from './localProviderJson';
import {runtimeExecutionAllowed} from './scopedExecutionStop';
import { createHash } from 'node:crypto';
import { isGlobalEmergencyStopActive } from './executionStop';
import { googleBusinessBinding } from './googleBusinessAccess';
import type { DbIntegration, DbReview } from './db';

export interface AutonomousReviewOutcome {
  replyStatus: 'LOCAL_ONLY' | 'GOOGLE_PUBLISHED' | 'GOOGLE_VERIFIED';
  publication: 'LOCAL_ONLY' | 'API_ACCEPTED' | 'VERIFIED' | 'UNKNOWN' | 'REJECTED' | 'CONFLICT';
  verified: boolean;
}
const localOnly = ():AutonomousReviewOutcome => ({
  replyStatus: 'LOCAL_ONLY',
  publication: 'LOCAL_ONLY',
  verified: false,
});

export function reviewNeedsHumanReview(review: Pick<DbReview, 'rating' | 'is_operational_issue' | 'sentiment'>) {
  return !Number.isInteger(review.rating) || review.rating! < 4 || review.rating! > 5 ||
    Boolean(review.is_operational_issue) || review.sentiment === 'negative';
}

type ReviewIntegration = Pick<DbIntegration, 'company_id' | 'provider' | 'status' | 'credentials'>;

function reviewTarget(company: string, review: DbReview, integration: ReviewIntegration | null) {
  if (review.company_id !== company) return null;
  if (!integration || integration.company_id !== company || integration.provider !== 'google_gmb_oauth' ||
      !['connected', 'verified'].includes(integration.status) || reviewNeedsHumanReview(review)) return null;

  const binding = googleBusinessBinding(integration.credentials || {});
  const reviewId = review.external_review_id;
  if (!binding || (review.source !== 'google_verified' && review.provenance_status !== 'GOOGLE_VERIFIED') ||
      typeof reviewId !== 'string' || !/^[A-Za-z0-9_-]{1,255}$/.test(reviewId)) return null;
  const name = `accounts/${binding.account}/locations/${binding.location}/reviews/${reviewId}`;
  const url = 'https://mybusiness.googleapis.com/v4/' + name;
  const headers = { Authorization: 'Bearer ' + binding.token, 'Content-Type': 'application/json' };
  async function observe(transport: typeof fetch) {
    try {
      const response = await fixedProviderRequest('googleBusinessV4',url, { headers, redirect: 'error', signal: AbortSignal.timeout(6000) },transport);
      if (!response.ok) return null;
      const result = await localProviderJson(response,256*1024);
      return result?.name === name ? result : null;
    } catch {
      return null;
    }
  }
  return {name,url,headers,observe,binding};
}

export function autonomousReviewClaim(company: string, review: DbReview, reply: string, integration: ReviewIntegration | null) {
  const target = reviewTarget(company,review,integration);
  if (!target) return null;
  return { kind:'AUTONOMOUS_REVIEW_REPLY', fingerprint:createHash('sha256').update(JSON.stringify([
    company,review.id,target.name,reply,review.reply_text ?? null,review.reply_status ?? null,
    review.rating,review.content,Boolean(review.replied),
  ])).digest('hex') };
}

export async function verifyAutonomousReviewClaim(company: string, review: DbReview, reply: string,
  integration: ReviewIntegration | null, claim: unknown, transport: typeof fetch = fetch) {
  const expected = autonomousReviewClaim(company,review,reply,integration);
  if (!expected || !claim || typeof claim !== 'object' ||
      !('kind' in claim) || claim.kind !== expected.kind ||
      !('fingerprint' in claim) || claim.fingerprint !== expected.fingerprint) return false;
  return (await reviewTarget(company,review,integration)?.observe(transport))?.reviewReply?.comment === reply;
}

/** Read the exact review before writing, and verify publication with an exact resource read-back. */
export async function dispatchAutonomousReviewReply(
  company: string,
  review: DbReview | null,
  reply: unknown,
  integration: ReviewIntegration | null,
  transport: typeof fetch = fetch,
  canWrite: () => Promise<boolean> = async () => true,
): Promise<AutonomousReviewOutcome> {
  if (!review || review.company_id !== company) throw new Error('Review workspace mismatch');
  if (typeof reply !== 'string' || !reply.trim() || reply.length > 4096) throw new Error('Invalid review reply');
  const target = reviewTarget(company,review,integration);
  if (!target) return localOnly();
  if (isGlobalEmergencyStopActive()) throw new Error('Global execution stop is active');
  const {url,headers,observe} = target;

  const prior = await observe(transport);
  if (!prior) return { ...localOnly(), publication: 'REJECTED' };
  const verified: AutonomousReviewOutcome = { replyStatus: 'GOOGLE_VERIFIED', publication: 'VERIFIED', verified: true };
  if (prior.reviewReply?.comment === reply) return verified;
  if (prior.reviewReply != null) return { ...localOnly(), publication: 'CONFLICT' };
  if (!await canWrite() || isGlobalEmergencyStopActive() || !await runtimeExecutionAllowed(company,['google'])) {
    return localOnly();
  }

  const current=reviewTarget(company,review,integration);
  if(!current||current.name!==target.name||current.binding.token!==target.binding.token||isGlobalEmergencyStopActive())return localOnly();
  let accepted: Response;
  try {
    accepted = await fixedProviderRequest('googleBusinessV4',url + '/reply', {
      headers, redirect: 'error', signal: AbortSignal.timeout(6000),
      method: 'PUT', body: JSON.stringify({ comment: reply }),
    },transport);
  } catch {
    return { ...localOnly(), publication: 'UNKNOWN' };
  }
  if (!accepted.ok) {
    return { ...localOnly(), publication: accepted.status === 408 || accepted.status >= 500 ? 'UNKNOWN' : 'REJECTED' };
  }
  return (await observe(transport))?.reviewReply?.comment === reply
    ? verified : { replyStatus: 'GOOGLE_PUBLISHED', publication: 'API_ACCEPTED', verified: false };
}
