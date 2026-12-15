// Generation output is an editable draft, not verified factual or publication evidence.
export function selectDraftReview(records: any[], companyId: string, reviewId: string) {
  if (!companyId || !reviewId) return null;
  const matches = records.filter(r => r?.id === reviewId);
  if (matches.length !== 1 || matches[0].company_id !== companyId) return null;
  return matches[0];
}
export function parseMarketingDraft(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Record<string, any>;
  const valid = (v: unknown, max: number) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
  if (!valid(row.headline, 500) || !valid(row.caption, 10000) || !valid(row.callToAction, 500) ||
      !valid(row.googlePostSnippet, 2000) || !Array.isArray(row.hashtags) || row.hashtags.length > 15 ||
      !row.hashtags.every((h: unknown) => valid(h, 100)) || !Array.isArray(row.reelScript) ||
      row.reelScript.length !== 3 || !row.reelScript.every((s: any) => valid(s?.scene, 200) && valid(s?.visual, 2000) && valid(s?.audio, 2000))) return null;
  return { headline: row.headline, caption: row.caption, callToAction: row.callToAction,
    googlePostSnippet: row.googlePostSnippet, hashtags: row.hashtags,
    reelScript: row.reelScript.map((s: any) => ({ scene: s.scene, visual: s.visual, audio: s.audio })) };
}
export function draftKnowledgeContext(sources: any[]) {
  return sources.slice(0, 5).filter(s => typeof s?.id === 'string' && typeof s?.excerpt === 'string')
    .map(s => ({ id: s.id, label: String(s.label || '').slice(0, 250), excerpt: s.excerpt.slice(0, 2000) }));
}
