// Owner-entered knowledge is persisted text, not independent provider verification.
export function readKnowledgeBase(payload: any) {
  const value = payload?.knowledge_base;
  return {
    documents: Array.isArray(value?.documents) ? value.documents : [],
    faqs: Array.isArray(value?.faqs) ? value.faqs : [],
  };
}
export function mutateKnowledgeRecords(payload: any, command: any, now: string) {
  const kind = command?.kind;
  if (!['documents','faqs'].includes(kind) || !['add','delete'].includes(command?.operation)) return null;
  const id = command.id;
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(id)) return null;
  const base = readKnowledgeBase(payload);
  const records = base[kind as 'documents' | 'faqs'];
  const matches = records.filter((row: any) => row?.id === id);
  if (command.operation === 'delete') {
    if (matches.length !== 1) return null;
    return { ...base, [kind]: records.filter((row: any) => row?.id !== id) };
  }
  if (matches.length || records.length >= 200) return null;
  const text = (v: any, max: number) => typeof v === 'string' && v.trim() && v.trim().length <= max ? v.trim() : null;
  const category = text(command.record?.category, 100);
  if (!category) return null;
  if (kind === 'faqs') {
    const question = text(command.record?.question, 1000), answer = text(command.record?.answer, 10000);
    if (!question || !answer) return null;
    return { ...base, faqs: [{ id, question, answer, category }, ...records] };
  }
  const name = text(command.record?.name, 250), content = text(command.record?.textContent, 50000);
  if (!name || !content || /^Document .+ uploaded \(.+\)\. Grounded for AI/i.test(content)) return null;
  if (!['Service Catalog','Pricing & Packages','Technical Specs','Policy / SLA','General'].includes(category)) return null;
  return { ...base, documents: [{ id, name, category, textContent: content, uploadedAt: now,
    size: new TextEncoder().encode(content).length + ' bytes text', status: 'stored', chunksCount: 0 }, ...records] };
}
export function searchSavedKnowledge(payload: any, query: string) {
  const base = readKnowledgeBase(payload);
  const normalize = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const normalized = normalize(query);
  const stop = new Set(['what','when','where','which','does','have','with','your','our','this','that','about','please','tell','the','and','for','are','how']);
  const terms = [...new Set(normalized.split(' ').filter(t => t.length >= 3 && !stop.has(t)))];
  const sources: { id: string; label: string; excerpt: string }[] = [];
  const all = [...base.faqs, ...base.documents];
  const unique = (row: any) => typeof row?.id === 'string' && row.id && all.filter((r: any) => r?.id === row.id).length === 1;
  if (!normalized) return { status: 'NO_MATCH', sources, answer: 'No matching saved knowledge found.' };
  for (const f of base.faqs) {
    if (!unique(f) || typeof f.question !== 'string' || typeof f.answer !== 'string' || !f.answer.trim()) continue;
    if (normalize(f.question) === normalized) sources.push({ id: f.id, label: 'FAQ: ' + f.question, excerpt: f.answer.slice(0,10000) });
  }
  if (!sources.length && terms.length) {
    for (const d of base.documents) {
      if (!unique(d) || typeof d.name !== 'string' || typeof d.textContent !== 'string' ||
          /^Document .+ uploaded \(.+\)\. Grounded for AI/i.test(d.textContent)) continue;
      for (const paragraph of d.textContent.slice(0,50000).split(/\n\s*\n|\n/)) {
        const words = new Set(normalize(paragraph).split(' '));
        if (paragraph.trim() && terms.every(t => words.has(t))) {
          sources.push({ id: d.id, label: 'Document: ' + d.name, excerpt: paragraph.trim().slice(0,2000) }); break;
        }
      }
      if (sources.length >= 5) break;
    }
  }
  if (!sources.length) return { status: 'NO_MATCH', sources, answer: 'No matching saved knowledge found. Add relevant text or ask the exact saved FAQ question.' };
  const selected = sources.slice(0,5);
  return { status: 'MATCH', sources: selected, answer: selected.map(s => s.label + '\n' + s.excerpt).join('\n\n') };
}
