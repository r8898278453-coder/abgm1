// Durable claim uses the existing nullable reply status and text columns.
export const REVIEW_DISPATCH_RESERVED = 'DISPATCH_RESERVED';
export function validReviewDispatch(companyId: string, reviewId: string, externalId: string, text: string) {
  return [companyId, reviewId, externalId, text].every(v => typeof v === 'string' && v.trim().length > 0) &&
    companyId.length <= 64 && reviewId.length <= 64 && externalId.length <= 128 && text.length <= 10000;
}
export function canReserveReviewDispatch(row: any, companyId: string, reviewId: string, externalId: string) {
  return row?.company_id === companyId && row.id === reviewId &&
    ['google','google_verified'].includes(row.source) && row.provenance_status === 'GOOGLE_VERIFIED' &&
    row.external_review_id === externalId && (row.replied === false || row.replied === 0 || row.replied == null) &&
    !row.reply_status && !row.reply_text?.trim();
}
export function matchesReviewDispatchReservation(row: any, companyId: string, reviewId: string, externalId: string, text: string) {
  return row?.company_id === companyId && row.id === reviewId && row.external_review_id === externalId &&
    row.reply_status === REVIEW_DISPATCH_RESERVED && (row.replied === false || row.replied === 0 || row.replied == null) &&
    row.reply_text === text;
}
export async function writeReviewDispatchReservation(query: (sql: string, params: any[]) => Promise<any>, companyId: string, reviewId: string, externalId: string, text: string) {
  if (!validReviewDispatch(companyId, reviewId, externalId, text)) return false;
  const [write] = await query(
    "UPDATE reviews SET reply_status = ?, reply_text = ? WHERE id = ? AND company_id = ? AND BINARY external_review_id = BINARY ? AND source IN ('google','google_verified') AND provenance_status = 'GOOGLE_VERIFIED' AND COALESCE(replied,0) = 0 AND COALESCE(TRIM(reply_text),'') = '' AND COALESCE(reply_status,'') = ''",
    [REVIEW_DISPATCH_RESERVED, text, reviewId, companyId, externalId]);
  return write?.affectedRows === 1;
}
export async function finishReviewDispatchReservation(query: (sql: string, params: any[]) => Promise<any>, companyId: string, reviewId: string, externalId: string, text: string, date: string) {
  if (!validReviewDispatch(companyId, reviewId, externalId, text)) return false;
  const [write] = await query(
    "UPDATE reviews SET replied = 1, reply_date = ?, reply_status = 'GOOGLE_PUBLISHED' WHERE id = ? AND company_id = ? AND BINARY external_review_id = BINARY ? AND reply_status = ? AND BINARY reply_text = BINARY ? AND COALESCE(replied,0) = 0",
    [date, reviewId, companyId, externalId, REVIEW_DISPATCH_RESERVED, text]);
  return write?.affectedRows === 1;
}
