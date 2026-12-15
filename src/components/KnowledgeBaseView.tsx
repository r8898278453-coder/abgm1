import React, { useState, useRef } from 'react';
import {
  Brain,
  FileText,
  Upload,
  CheckCircle2,
  Trash2,
  Search,
  Sparkles,
  ShieldCheck,
  AlertTriangle,
  HelpCircle,
  Plus,
  X,
  BookOpen,
  Layers,
  FileCheck,
  Loader2,
  ExternalLink,
} from 'lucide-react';
import { BusinessProfile } from '../types';
import { queryKnowledgeBaseApi } from '../services/aiService';
import { apiRequest } from '../services/authService';

export interface DocumentItem {
  id: string;
  name: string;
  category: 'Service Catalog' | 'Pricing & Packages' | 'Technical Specs' | 'Policy / SLA' | 'General';
  size: string;
  uploadedAt: string;
  status: 'indexed' | 'indexing' | 'stored';
  chunksCount: number;
  textContent?: string;
}

export interface FaqItem {
  id: string;
  question: string;
  answer: string;
  category: string;
}

interface KnowledgeBaseViewProps {
  business: BusinessProfile;
  companyId?: string;
  documents?: DocumentItem[];
  faqs?: FaqItem[];
  onUpdateDocuments?: (docs: DocumentItem[]) => void;
  onUpdateFaqs?: (faqs: FaqItem[]) => void;
}

const DEFAULT_DOCUMENTS: DocumentItem[] = [];
const DEFAULT_FAQS: FaqItem[] = [];

export const KnowledgeBaseView: React.FC<KnowledgeBaseViewProps> = ({
  business,
  companyId,
  documents: propDocs,
  faqs: propFaqs,
  onUpdateDocuments,
  onUpdateFaqs,
}) => {
  const [localDocs, setLocalDocs] = useState<DocumentItem[]>(propDocs || []);
  const [localFaqs, setLocalFaqs] = useState<FaqItem[]>(propFaqs || []);

  const documents = propDocs || localDocs;
  const faqs = propFaqs || localFaqs;

  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const fileGeneration = useRef(0);
  const mutate = async (kind: 'documents' | 'faqs', operation: 'add' | 'delete', id: string, record?: any) => {
    if (!companyId || savingRef.current) return false;
    savingRef.current = true; setSaving(true); setSaveError(null);
    try {
      const result = await apiRequest<any>(`/api/companies/${encodeURIComponent(companyId)}/knowledge`, {
        method: 'POST', body: JSON.stringify({ kind, operation, id, record }),
      });
      if (result.success !== true || result.companyId !== companyId || result.kind !== kind ||
          result.operation !== operation || result.id !== id || !Array.isArray(result.documents) || !Array.isArray(result.faqs) ||
          result[kind].filter((r: any) => r?.id === id).length !== (operation === 'add' ? 1 : 0)) throw new Error('Knowledge save not confirmed.');
      setLocalDocs(result.documents); setLocalFaqs(result.faqs);
      onUpdateDocuments?.(result.documents); onUpdateFaqs?.(result.faqs);
      setTestResponse(null);
      return true;
    } catch (err: any) { setSaveError(err?.message || 'Knowledge change not confirmed.'); return false; }
    finally { savingRef.current = false; setSaving(false); }
  };

  // Test Fact Search
  const [testQuery, setTestQuery] = useState('');
  const [testResponse, setTestResponse] = useState<string | null>(null);
  const [isSearching, setIsSearching] = useState(false);

  // Add FAQ Modal State
  const [isAddFaqOpen, setIsAddFaqOpen] = useState(false);
  const [faqQuestion, setFaqQuestion] = useState('');
  const [faqAnswer, setFaqAnswer] = useState('');
  const [faqCategory, setFaqCategory] = useState('General');

  // Add Document Modal State
  const [isAddDocOpen, setIsAddDocOpen] = useState(false);
  const [docName, setDocName] = useState('');
  const [docCategory, setDocCategory] = useState<DocumentItem['category']>('Service Catalog');
  const [docContent, setDocContent] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleTestFactSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!companyId || !testQuery.trim() || isSearching || savingRef.current) return;
    setIsSearching(true); setTestResponse(null);
    try {
      const res = await queryKnowledgeBaseApi({ companyId, query: testQuery.trim() });
      setTestResponse(res.success ? res.answer : 'Search unavailable: ' + (res.answer || 'Response not confirmed.'));
    } catch { setTestResponse('Search unavailable. No saved evidence was confirmed.'); }
    finally { setIsSearching(false); }
  };

  const handleSaveFaq = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!faqQuestion.trim() || !faqAnswer.trim()) return;
    const id = 'faq_' + crypto.randomUUID();
    if (await mutate('faqs', 'add', id, { question: faqQuestion, answer: faqAnswer, category: faqCategory || 'General' })) {
      setFaqQuestion(''); setFaqAnswer(''); setIsAddFaqOpen(false);
    }
  };

  const handleSaveDocument = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!docName.trim() || !docContent.trim()) return;
    const id = 'doc_' + crypto.randomUUID();
    if (await mutate('documents', 'add', id, { name: docName, category: docCategory, textContent: docContent })) {
      setDocName(''); setDocContent(''); setIsAddDocOpen(false);
    }
  };

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const generation = ++fileGeneration.current;
    if (!file) return;
    setDocContent(''); setSaveError(null);
    if (!/\.(txt|md)$/i.test(file.name) || file.size > 200000) {
      setSaveError('Only TXT/Markdown text files up to 200 KB are supported. For PDF/DOCX, paste the extracted text manually.');
      return;
    }
    try {
      const content = await file.text();
      if (generation !== fileGeneration.current) return;
      if (!content.trim() || content.length > 50000 || content.includes('\0')) throw new Error('Invalid or oversized text');
      setDocName(file.name); setDocContent(content);
    } catch { if (generation === fileGeneration.current) setSaveError('Could not read supported text (maximum 50,000 characters).'); }
  };

  return (
    <div className="space-y-6 pb-12">
      {saveError && <div role="alert" className="rounded-xl bg-rose-50 p-3 text-xs text-rose-800">{saveError}</div>}
      {saving && <div role="status" className="text-xs text-slate-600">Saving knowledge…</div>}
      {/* Banner */}
      <div className="bg-slate-900 text-white rounded-3xl p-6 shadow-sm border border-slate-800 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="px-2.5 py-0.5 bg-indigo-500/30 border border-indigo-400/40 text-indigo-200 text-xs font-bold rounded-full flex items-center gap-1">
              <Brain className="w-3 h-3" /> Grounded Business Memory
            </span>
            <span className="text-xs text-emerald-400 font-bold flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5" /> Saved workspace text
            </span>
          </div>
          <h1 className="text-2xl font-black tracking-tight">{business.name} Knowledge Base & Fact Memory</h1>
          <p className="text-slate-300 text-xs sm:text-sm mt-1 max-w-2xl">
            Save text excerpts and owner-entered FAQs. Search returns matching saved text; this does not independently verify facts or automatically ground all AI modules.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-shrink-0">
          <button
            onClick={() => setIsAddDocOpen(true)}
            className="flex items-center gap-2 px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-2xl text-xs font-bold transition shadow-xs"
          >
            <Upload className="w-4 h-4" /> Upload Document / Policy
          </button>
        </div>
      </div>

      {/* Grounded Fact Search Tester */}
      <div className="bg-white rounded-3xl p-6 border border-slate-200 shadow-xs space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-indigo-600" /> Test AI Memory & Fact-Checking Engine
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Search saved workspace text and exact FAQ questions. Results are excerpts, not AI-generated fact verification.
            </p>
          </div>
          <span className="text-[11px] text-slate-400 font-mono hidden sm:inline-block">Saved text search</span>
        </div>

        <form onSubmit={handleTestFactSearch} className="flex gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
            <input
              type="text"
              value={testQuery}
              onChange={(e) => setTestQuery(e.target.value)}
              placeholder="Ask anything (e.g., 'What are our website delivery timelines?' or 'What is our starting price for app development?')"
              className="w-full pl-9 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 focus:outline-none focus:border-indigo-500 font-medium"
            />
          </div>
          <button
            type="submit"
            disabled={!companyId || saving || isSearching || !testQuery.trim()}
            className="px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 text-white text-xs font-bold rounded-xl transition flex items-center gap-1.5"
          >
            {isSearching ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" /> Verifying...
              </>
            ) : (
              'Verify Fact'
            )}
          </button>
        </form>

        {/* Quick Suggestion Chips */}
        <div className="flex flex-wrap gap-2 text-[11px]">
          <span className="text-slate-400 font-semibold self-center">Try:</span>
          {[
            'What is our starting website delivery timeframe?',
            'What is the price for custom mobile app development?',
            'Do we offer post-launch warranty or SLA support?',
          ].map((prompt, idx) => (
            <button
              key={idx}
              onClick={() => setTestQuery(prompt)}
              className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg transition"
            >
              {prompt}
            </button>
          ))}
        </div>

        {testResponse && (
          <div className="p-4 bg-indigo-50/80 border border-indigo-200 rounded-2xl flex items-start gap-3 text-xs">
            <ShieldCheck className="w-5 h-5 text-indigo-700 flex-shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="font-bold text-indigo-950 uppercase tracking-wide text-[10px]">
                Saved knowledge search result
              </div>
              <div className="text-indigo-950 font-medium leading-relaxed whitespace-pre-line">
                {testResponse}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Two Columns: Uploaded Documents & Verified Business FAQs */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Document Repository */}
        <div className="bg-white rounded-3xl p-6 border border-slate-200 shadow-xs space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
              <FileText className="w-4 h-4 text-indigo-600" /> Saved Knowledge Documents ({documents.length})
            </h3>
            <button
              onClick={() => setIsAddDocOpen(true)}
              className="text-xs text-indigo-600 hover:text-indigo-800 font-bold flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" /> Add Doc
            </button>
          </div>

          <div className="space-y-3">
            {documents.map((doc) => (
              <div
                key={doc.id}
                className="p-4 bg-slate-50 border border-slate-200 rounded-2xl flex items-center justify-between gap-3 hover:border-indigo-300 transition shadow-2xs"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-indigo-600 font-black text-[11px] flex-shrink-0 shadow-2xs">
                    {doc.name.endsWith('.pdf') ? 'PDF' : doc.name.endsWith('.docx') ? 'DOC' : 'TXT'}
                  </div>
                  <div className="min-w-0">
                    <div className="font-bold text-xs text-slate-900 truncate">{doc.name}</div>
                    <div className="text-[11px] text-slate-500 flex items-center gap-2 mt-0.5">
                      <span className="font-semibold text-slate-700">{doc.category}</span>
                      <span>•</span>
                      <span>{doc.size}</span>
                      <span>•</span>
                      <span className="text-indigo-600 font-bold">{doc.status === 'stored' ? 'Text stored' : 'Legacy record'}</span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 flex-shrink-0">
                  <span className="px-2 py-0.5 bg-emerald-100 text-emerald-800 text-[10px] font-bold rounded-md flex items-center gap-1">
                    {doc.status === 'stored' ? 'Saved text' : 'Legacy · unverified'}
                  </span>
                  <button
                    onClick={() => void mutate('documents', 'delete', doc.id)}
                    disabled={saving || isSearching}
                    title="Delete document"
                    className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg transition"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Verified FAQ Memory */}
        <div className="bg-white rounded-3xl p-6 border border-slate-200 shadow-xs space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
              <HelpCircle className="w-4 h-4 text-indigo-600" /> Grounded Business FAQs ({faqs.length})
            </h3>
            <button
              onClick={() => setIsAddFaqOpen(true)}
              className="text-xs text-indigo-600 font-bold hover:text-indigo-800 flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" /> Add FAQ
            </button>
          </div>

          <div className="space-y-3">
            {faqs.map((faq) => (
              <div key={faq.id} className="p-4 bg-slate-50 border border-slate-200 rounded-2xl space-y-1.5 shadow-2xs">
                <div className="flex items-start justify-between gap-2">
                  <span className="font-bold text-xs text-slate-900">{faq.question}</span>
                  <div className="flex items-center gap-1.5 flex-shrink-0">
                    <span className="px-2 py-0.5 bg-slate-100 text-slate-600 text-[10px] font-bold rounded-md">
                      {faq.category}
                    </span>
                    <button
                      onClick={() => void mutate('faqs', 'delete', faq.id)}
                      disabled={saving || isSearching}
                      className="text-slate-400 hover:text-rose-600 p-0.5"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">{faq.answer}</p>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Add FAQ Modal */}
      {isAddFaqOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
                <HelpCircle className="w-4 h-4 text-indigo-600" /> Add Grounded FAQ
              </h3>
              <button
                onClick={() => setIsAddFaqOpen(false)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveFaq} className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Category
                </label>
                <select
                  value={faqCategory}
                  onChange={(e) => setFaqCategory(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-900"
                >
                  <option value="Websites">Websites</option>
                  <option value="Mobile Apps">Mobile Apps</option>
                  <option value="SEO">SEO & Google 3-Pack</option>
                  <option value="Pricing">Pricing & Payments</option>
                  <option value="Delivery / SLA">Delivery & SLA</option>
                  <option value="General">General</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Question
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g., Do you provide support after launch?"
                  value={faqQuestion}
                  onChange={(e) => setFaqQuestion(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Owner-entered answer
                </label>
                <textarea
                  required
                  rows={3}
                  placeholder="e.g., Yes, all custom software solutions include 90-day comprehensive post-launch warranty with bug resolution..."
                  value={faqAnswer}
                  onChange={(e) => setFaqAnswer(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsAddFaqOpen(false)}
                  className="px-4 py-2 bg-slate-100 text-slate-700 text-xs font-bold rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving || isSearching || !companyId}
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl shadow-xs"
                >
                  Save to AI Memory
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Document Modal */}
      {isAddDocOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 shadow-xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
                <FileText className="w-4 h-4 text-indigo-600" /> Add Knowledge Document / Rate Card
              </h3>
              <button
                onClick={() => { fileGeneration.current++; setIsAddDocOpen(false); }}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveDocument} className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Choose File or Enter Name
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    required
                    placeholder="e.g. Aaditech_Custom_Software_Rates_2026.pdf"
                    value={docName}
                    onChange={(e) => setDocName(e.target.value)}
                    className="flex-1 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900"
                  />
                  <input
                    type="file"
                    ref={fileInputRef}
                    onChange={handleFileSelect}
                    accept=".txt,.md"
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl flex items-center gap-1.5"
                  >
                    <Upload className="w-3.5 h-3.5" /> Browse
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Document Category
                </label>
                <select
                  value={docCategory}
                  onChange={(e) => setDocCategory(e.target.value as any)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-900"
                >
                  <option value="Service Catalog">Service Catalog</option>
                  <option value="Pricing & Packages">Pricing & Packages</option>
                  <option value="Technical Specs">Technical Specs</option>
                  <option value="Policy / SLA">Policy / SLA</option>
                  <option value="General">General</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Key Document Summary / Fact Excerpts
                </label>
                <textarea
                  rows={4}
                  placeholder="Paste key terms, packages, pricing tables, or SLA commitments. PDF/DOCX extraction is not supported; paste relevant text."
                  value={docContent}
                  onChange={(e) => setDocContent(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 leading-relaxed"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => { fileGeneration.current++; setIsAddDocOpen(false); }}
                  className="px-4 py-2 bg-slate-100 text-slate-700 text-xs font-bold rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving || isSearching || !companyId}
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl shadow-xs"
                >
                  Save document text
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
