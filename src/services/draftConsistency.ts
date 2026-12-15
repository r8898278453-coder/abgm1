// A rendered artifact must belong to the current draft, not an older generation.
export function draftCopyKey(draft: any) {
  return JSON.stringify([draft?.headline || '', draft?.caption || '', draft?.cta || '',
    Array.isArray(draft?.reelScript) ? draft.reelScript.map((s: any) => [s.scene, s.visual, s.audio]) : []]);
}
export function emptyMarketingDraft() {
  return { title: 'Marketing draft', headline: '', caption: '', cta: '', hashtags: [], reelScript: [] };
}
export function confirmedGoogleReplyReceipt(httpOk: boolean, body: any, expectedComment: string): boolean {
  return httpOk === true && typeof expectedComment === 'string' && expectedComment.trim().length > 0 &&
    body !== null && typeof body === 'object' && !Array.isArray(body) && !body.error &&
    typeof body.comment === 'string' && body.comment === expectedComment &&
    typeof body.updateTime === 'string' && Number.isFinite(Date.parse(body.updateTime));
}
