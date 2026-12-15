// Canonical, immutable identity stored on the existing review reservation.
export const REVIEW_DISPATCH_RESERVED = 'DISPATCH_RESERVED';
export type ReviewDispatchIdentity = { resource: string; kind: 'manual' | 'autonomous'; actionId: string | null };
export type ReviewDispatchReceipt = { reviewId: string; externalId: string; text: string; identity: ReviewDispatchIdentity; providerUpdatedAt: string };
export function encodeReviewDispatchIdentity(identity: any): string | null {
  if (!identity || typeof identity.resource !== 'string' ||
      !/^accounts\/[A-Za-z0-9_-]{1,200}\/locations\/[A-Za-z0-9_-]{1,200}\/reviews\/[A-Za-z0-9_-]{1,200}$/.test(identity.resource)) return null;
  if (identity.kind === 'manual' ? identity.actionId !== null :
      identity.kind !== 'autonomous' || typeof identity.actionId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(identity.actionId)) return null;
  return JSON.stringify({ resource: identity.resource, kind: identity.kind, actionId: identity.actionId });
}
export function decodeReviewDispatchIdentity(value: any): ReviewDispatchIdentity | null {
  if (typeof value !== 'string') return null;
  try { const identity = JSON.parse(value); return encodeReviewDispatchIdentity(identity) === value ? identity : null; } catch { return null; }
}
export function validReviewDispatch(companyId: string, reviewId: string, externalId: string, text: string) {
  return [companyId, reviewId, externalId, text].every(v => typeof v === 'string' && v.trim().length > 0) &&
    companyId.length <= 64 && reviewId.length <= 64 && externalId.length <= 128 && text.length <= 10000;
}
export function identityMatchesExternalId(identity: ReviewDispatchIdentity, externalId: string) {
  const resource = identity.resource;
  const id = resource.split('/').pop();
  return externalId === resource || externalId === id || externalId === 'reviews/' + id;
}
export function canReserveReviewDispatch(row: any, companyId: string, reviewId: string, externalId: string) {
  return row?.company_id === companyId && row.id === reviewId &&
    ['google','google_verified'].includes(row.source) && row.provenance_status === 'GOOGLE_VERIFIED' &&
    row.external_review_id === externalId && (row.replied === false || row.replied === 0 || row.replied == null) &&
    !row.reply_status && !row.reply_text?.trim() && !row.dispatch_identity;
}
export function matchesReviewDispatchReservation(row: any, companyId: string, reviewId: string, externalId: string, text: string, identity: ReviewDispatchIdentity) {
  const encoded = encodeReviewDispatchIdentity(identity);
  return !!encoded && identityMatchesExternalId(identity, externalId) && row?.company_id === companyId && row.id === reviewId &&
    row.external_review_id === externalId && row.dispatch_identity === encoded &&
    row.reply_status === REVIEW_DISPATCH_RESERVED && (row.replied === false || row.replied === 0 || row.replied == null) &&
    row.reply_text === text && row.provenance_status === 'GOOGLE_VERIFIED' && ['google','google_verified'].includes(row.source);
}
export function matchesDispatchAction(action: any, companyId: string, receipt: ReviewDispatchReceipt, states: string[]) {
  const identity = receipt.identity;
  let payload;
  try { payload = typeof action?.payload === 'string' ? JSON.parse(action.payload) : action?.payload; } catch { return false; }
  return identity.kind === 'autonomous' && action?.id === identity.actionId && action.company_id === companyId &&
    action.action_type === 'review_reply' && ['approved','auto_approved'].includes(action.approval_status) &&
    states.includes(action.execution_state) && payload?.reviewId === receipt.reviewId &&
    typeof payload.replyText === 'string' && payload.replyText.trim() === receipt.text &&
    (!payload.externalReviewId || payload.externalReviewId === receipt.externalId);
}
export async function writeReviewDispatchReservation(query: (sql: string, params: any[]) => Promise<any>, companyId: string, reviewId: string, externalId: string, text: string, identity: ReviewDispatchIdentity) {
  const encoded = encodeReviewDispatchIdentity(identity);
  if (!validReviewDispatch(companyId, reviewId, externalId, text) || !encoded || !identityMatchesExternalId(identity, externalId)) return false;
  const [write] = await query(
    "UPDATE reviews SET reply_status = ?, reply_text = ?, dispatch_identity = ? WHERE id = ? AND company_id = ? AND BINARY external_review_id = BINARY ? AND source IN ('google','google_verified') AND provenance_status = 'GOOGLE_VERIFIED' AND COALESCE(replied,0) = 0 AND COALESCE(TRIM(reply_text),'') = '' AND COALESCE(reply_status,'') = '' AND dispatch_identity IS NULL",
    [REVIEW_DISPATCH_RESERVED, text, encoded, reviewId, companyId, externalId]);
  return write?.affectedRows === 1;
}
export async function finishReviewDispatchReservation(query: (sql: string, params: any[]) => Promise<any>, companyId: string, receipt: ReviewDispatchReceipt) {
  const { reviewId, externalId, text, identity, providerUpdatedAt } = receipt;
  const encoded = encodeReviewDispatchIdentity(identity);
  if (!validReviewDispatch(companyId, reviewId, externalId, text) || !encoded || !identityMatchesExternalId(identity, externalId) ||
      typeof providerUpdatedAt !== 'string' || !Number.isFinite(Date.parse(providerUpdatedAt))) return false;
  const [write] = await query(
    "UPDATE reviews SET replied = 1, reply_date = ?, reply_status = 'GOOGLE_PUBLISHED' WHERE id = ? AND company_id = ? AND BINARY external_review_id = BINARY ? AND reply_status = ? AND BINARY reply_text = BINARY ? AND BINARY dispatch_identity = BINARY ? AND provenance_status = 'GOOGLE_VERIFIED' AND source IN ('google','google_verified') AND COALESCE(replied,0) = 0",
    [providerUpdatedAt, reviewId, companyId, externalId, REVIEW_DISPATCH_RESERVED, text, encoded]);
  return write?.affectedRows === 1;
}
