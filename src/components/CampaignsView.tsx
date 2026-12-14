import React, { useState, useEffect, useRef } from 'react';
import {
  Layers,
  TrendingUp,
  DollarSign,
  Users,
  Target,
  Sparkles,
  ArrowUpRight,
  Plus,
  BarChart3,
  Calculator,
  CheckCircle2,
  Share2,
  Compass,
  X,
  Rocket,
  RefreshCw,
  ExternalLink,
  ShieldCheck,
  AlertCircle,
  Link2,
  HelpCircle,
} from 'lucide-react';
import { InternalCampaign, ExternalAdCampaign, ContentPost } from '../types';
import {
  getInternalCampaignsApi,
  createContentPostApi,
  createInternalCampaignApi,
  updateInternalCampaignApi,
  deleteInternalCampaignApi,
  getExternalAdCampaignsApi,
  syncExternalAdCampaignsApi,
  linkInternalToExternalCampaignApi,
  fetchRevenueAttributionApi,
  RevenueAttributionResult,
} from '../services/authService';
import { DataStatusBadge } from './DataStatusBadge';

interface CampaignsViewProps {
  campaigns?: any[];
  posts?: ContentPost[];
  companyId?: string;
  onRefreshPosts?: () => Promise<boolean>;
  onUpdateCampaigns?: (campaigns: any[]) => void;
  onEvidenceChanged?: () => void;
  onAddNewPost?: (post: ContentPost) => void;
  onPublishPost?: (postId: string) => void;
  onVerifyPost?: (postId: string) => Promise<void>;
  onDeletePost?: (postId: string) => void;
}

export function summarizeReportedAdCampaigns(campaigns: ExternalAdCampaign[]) {
  const unavailable = { spend: null, impressions: null, clicks: null, roas: null };
  if (!campaigns.length) return unavailable;
  const windows = new Set<string>();
  const identities = new Set<string>();
  for (const campaign of campaigns) {
    let raw: any;
    try { raw = typeof campaign.rawMetricsJson === 'string' ? JSON.parse(campaign.rawMetricsJson) : campaign.rawMetricsJson; } catch { return unavailable; }
    const row = raw?.data?.length === 1 && !raw.paging?.next ? raw.data[0] : null;
    if (campaign.provider !== 'meta_ads' || row?.account_currency !== 'INR' || !campaign.fetchedAt ||
        !/^\d{4}-\d{2}-\d{2}$/.test(row.date_start || '') || !/^\d{4}-\d{2}-\d{2}$/.test(row.date_stop || '') ||
        row.date_start > row.date_stop) return unavailable;
    windows.add(campaign.fetchedAt + ':' + row.date_start + ':' + row.date_stop);
    identities.add(campaign.provider + ':' + campaign.externalCampaignId);
  }
  if (windows.size !== 1 || identities.size !== campaigns.length) return unavailable;
  const sum = (field: 'spend' | 'impressions' | 'clicks' | 'revenue') => {
    const values = campaigns.map(c => c[field]);
    if (values.some(v => typeof v !== 'number' || !Number.isFinite(v) || v < 0)) return null;
    return (values as number[]).reduce((a, b) => a + b, 0);
  };
  const spend = sum('spend');
  const revenue = campaigns.every(c => c.revenueAttributionStatus === 'VERIFIED') ? sum('revenue') : null;
  return { spend, impressions: sum('impressions'), clicks: sum('clicks'),
    roas: spend !== null && spend > 0 && revenue !== null ? revenue / spend : null };
}

export const CampaignsView: React.FC<CampaignsViewProps> = ({
  companyId,
  posts = [],
  onVerifyPost,
  onRefreshPosts,
  onAddNewPost,
  onEvidenceChanged,
}) => {
  const [verifyingPostId, setVerifyingPostId] = useState<string | null>(null);
  const verificationInFlight = useRef(false);
  const handleVerifyPost = async (postId: string) => {
    if (!companyId || !onVerifyPost || verificationInFlight.current || !posts.some(p => p.id === postId && p.status === 'unknown')) return;
    verificationInFlight.current = true;
    setVerifyingPostId(postId);
    try { await onVerifyPost(postId); } finally {
      verificationInFlight.current = false;
      setVerifyingPostId(null);
    }
  };
  const [activeTab, setActiveTab] = useState<'internal' | 'external_ads' | 'attribution'>('internal');
  const [internalCampaigns, setInternalCampaigns] = useState<InternalCampaign[]>([]);
  const [externalCampaigns, setExternalCampaigns] = useState<ExternalAdCampaign[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const loadGeneration = useRef(0);
  const mounted = useRef(false);
  const syncInFlight = useRef(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState<boolean>(false);
  const [feedbackToast, setFeedbackToast] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);

  const [refreshingPosts, setRefreshingPosts] = useState(false);
  const refreshPostsInFlight = React.useRef(false);
  const handleRefreshPosts = async () => {
    if (!companyId || !onRefreshPosts || refreshPostsInFlight.current || verifyingPostId || loading || syncing) return;
    refreshPostsInFlight.current = true;
    setRefreshingPosts(true);
    try {
      const ok = await onRefreshPosts();
      setFeedbackToast({ type: ok ? 'success' : 'error', message: ok ? 'Linked post records refreshed.' : 'Post refresh not confirmed. Try again.' });
    } catch {
      setFeedbackToast({ type: 'error', message: 'Post refresh could not be confirmed.' });
    } finally {
      refreshPostsInFlight.current = false;
      setRefreshingPosts(false);
    }
  };

  // New Internal Campaign Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [newCampName, setNewCampName] = useState('');
  const [newCampObjective, setNewCampObjective] = useState('');
  const [newCampBudget, setNewCampBudget] = useState(0);
  const [newCampStartDate, setNewCampStartDate] = useState(new Date().toISOString().split('T')[0]);
  const [newCampEndDate, setNewCampEndDate] = useState(new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString().split('T')[0]);
  const [newCampChannels, setNewCampChannels] = useState<string[]>(['Google Business', 'Instagram Reels', 'WhatsApp']);

  // Link Campaign Modal State
  const [linkingInternalId, setLinkingInternalId] = useState<string | null>(null);
  const [selectedExternalId, setSelectedExternalId] = useState<string>('');

  // Interactive ROI Calculator State
  const [customSpend, setCustomSpend] = useState<number>(20000);
  const [customLeads, setCustomLeads] = useState<number>(143);
  const [customCustomers, setCustomCustomers] = useState<number>(31);
  const [customRevenue, setCustomRevenue] = useState<number>(182000);
  const [attributionData, setAttributionData] = useState<RevenueAttributionResult | null>(null);

  const loadData = async () => {
    if (campaignMutation.current) return;
    const generation = ++loadGeneration.current;
    const current = () => mounted.current && generation === loadGeneration.current;
    setLoading(true);
    setLoadError(null);
    setInternalCampaigns([]);
    setExternalCampaigns([]);
    setAttributionData(null);
    try {
      if (!companyId) throw new Error('Select a company first.');
      const [internalRes, externalRes, attrRes] = await Promise.all([
        getInternalCampaignsApi(companyId),
        getExternalAdCampaignsApi(companyId),
        fetchRevenueAttributionApi(companyId),
      ]);
      if (!current()) return;
      setInternalCampaigns(internalRes);
      setExternalCampaigns(externalRes);
      setAttributionData(attrRes?.companyId === companyId ? attrRes : null);
    } catch {
      if (current()) setLoadError('Campaign data could not be confirmed. Refresh to retry.');
    } finally {
      if (current()) setLoading(false);
    }
  };

  useEffect(() => {
    mounted.current = true;
    void loadData();
    return () => { mounted.current = false; loadGeneration.current++; };
  }, [companyId]);

  const handleSyncExternal = async (provider = 'meta_ads') => {
    if (!companyId || !mounted.current || syncInFlight.current || campaignMutation.current) return;
    syncInFlight.current = true;
    const generation = loadGeneration.current;
    const current = () => mounted.current && generation === loadGeneration.current;
    setSyncing(true);
    setFeedbackToast({ type: 'info', message: 'Checking provider telemetry…' });
    try {
      const res = await syncExternalAdCampaignsApi(companyId, provider);
      if (res.success === true && res.syncResult?.status === 'SUCCESS') onEvidenceChanged?.();
      if (!current()) return;
      if (res.success === true && res.syncResult?.status === 'SUCCESS') {
        const updated = await getExternalAdCampaignsApi(companyId);
        if (!current()) return;
        setExternalCampaigns(updated);
        setFeedbackToast({ type: 'success', message: 'Provider sync confirmed: ' + res.syncResult.campaignsCount + ' campaigns.' });
      } else {
        setExternalCampaigns([]);
        setFeedbackToast({ type: 'error', message: res.syncResult?.message || res.error || 'Provider sync not confirmed.' });
      }
    } catch {
      if (current()) {
        setExternalCampaigns([]);
        setFeedbackToast({ type: 'error', message: 'Provider telemetry could not be confirmed.' });
      }
    } finally {
      syncInFlight.current = false;
      if (current()) setSyncing(false);
    }
  };

  const campaignMutation = useRef(false);
  const runCampaignMutation = async (work: (current: () => boolean) => Promise<void>) => {
    if (!companyId || !mounted.current || campaignMutation.current || loading || syncing) return;
    campaignMutation.current = true;
    const generation = loadGeneration.current;
    const current = () => mounted.current && generation === loadGeneration.current;
    try {
      await work(current);
    } catch {
      if (current()) setFeedbackToast({ type: 'error', message: 'Campaign operation could not be confirmed.' });
    } finally {
      campaignMutation.current = false;
    }
  };

  const [linkedDraft, setLinkedDraft] = useState<{ campaignId: string; title: string; caption: string; platform: ContentPost['platforms'][number]; scheduledDate: string; timeSlot: string } | null>(null);
  const [savingLinkedDraft, setSavingLinkedDraft] = useState(false);
  const linkedDraftInFlight = useRef(false);

  const openLinkedDraft = (campaign: InternalCampaign) => {
    if (!companyId || campaign.companyId !== companyId || linkedDraftInFlight.current) return;
    setLinkedDraft({ campaignId: campaign.id, title: '', caption: '', platform: 'google',
      scheduledDate: new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10), timeSlot: '10:00' });
    setFeedbackToast(null);
  };

  const handleCreateLinkedDraft = async () => {
    if (!companyId || !linkedDraft || !onAddNewPost || !mounted.current ||
        linkedDraftInFlight.current || campaignMutation.current || loading || syncing) return;
    if (!internalCampaigns.some(c => c.id === linkedDraft.campaignId && c.companyId === companyId)) {
      setFeedbackToast({ type: 'error', message: 'Campaign is no longer available in this workspace.' });
      return;
    }
    const { campaignId, title, caption, platform, scheduledDate, timeSlot } = linkedDraft;
    if (!title.trim() || caption.trim().length < 3 || !['google', 'facebook', 'instagram', 'whatsapp'].includes(platform) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(scheduledDate) || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(timeSlot)) {
      setFeedbackToast({ type: 'error', message: 'Enter a title, caption and valid schedule.' });
      return;
    }
    linkedDraftInFlight.current = true;
    setSavingLinkedDraft(true);
    const generation = loadGeneration.current;
    const current = () => mounted.current && generation === loadGeneration.current;
    try {
      const created = await createContentPostApi({
        companyId, campaignId, title: title.trim(), caption: caption.trim(), type: 'announcement',
        platforms: [platform], scheduledDate, timeSlot, status: 'draft',
      });
      if (!current()) return;
      if (!created?.id || (created.companyId || created.company_id) !== companyId ||
          (created.campaignId || created.campaign_id) !== campaignId || created.status !== 'draft') {
        setFeedbackToast({ type: 'error', message: 'Linked draft save not confirmed. Refresh Posts before retrying.' });
        return;
      }
      onAddNewPost(created);
      setLinkedDraft(null);
      setFeedbackToast({ type: 'success', message: 'Campaign-linked draft saved for review in Calendar.' });
    } catch {
      if (current()) setFeedbackToast({ type: 'error', message: 'Linked draft save could not be confirmed.' });
    } finally {
      linkedDraftInFlight.current = false;
      if (current()) setSavingLinkedDraft(false);
    }
  };

  const handleCreateInternalCampaign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCampName.trim()) return;
    await runCampaignMutation(async current => {
      const created = await createInternalCampaignApi({
        companyId, name: newCampName, objective: newCampObjective, status: 'active',
        startDate: newCampStartDate, endDate: newCampEndDate, plannedBudget: newCampBudget, channels: newCampChannels,
      });
      if (!current()) return;
      if (!created || created.companyId !== companyId) throw new Error('Campaign not confirmed');
      setInternalCampaigns(prev => [created, ...prev.filter(c => c.id !== created.id)]);
      setIsModalOpen(false);
      setFeedbackToast({ type: 'success', message: 'Internal marketing campaign created and stored.' });
    });
  };

  const handleToggleStatus = async (camp: InternalCampaign) => {
    if (camp.companyId !== companyId) return;
    const newStatus = camp.status === 'active' ? 'paused' : 'active';
    await runCampaignMutation(async current => {
      const success = await updateInternalCampaignApi(camp.id, { status: newStatus }, companyId);
      if (!current()) return;
      if (!success) throw new Error('Status not confirmed');
      setInternalCampaigns(prev => prev.map(c => c.id === camp.id ? { ...c, status: newStatus } : c));
      setFeedbackToast({ type: 'success', message: newStatus === 'paused'
        ? 'Campaign paused. New linked publishing attempts are deferred.'
        : 'Campaign activated. Linked scheduled posts may become eligible for publishing.' });
    });
  };

  const handleDeleteCampaign = async (campId: string, name: string) => {
    if (!internalCampaigns.some(c => c.id === campId && c.companyId === companyId)) return;
    if (posts.some(p => (p.companyId || p.company_id) === companyId && (p.campaignId || p.campaign_id) === campId)) {
      setFeedbackToast({ type: 'error', message: 'Campaign has linked content. Pause it to preserve the content history.' });
      return;
    }
    await runCampaignMutation(async current => {
      if (typeof window !== 'undefined' && typeof window.confirm === 'function' &&
          !window.confirm('Delete internal campaign "' + name + '"?')) return;
      const success = await deleteInternalCampaignApi(campId, companyId);
      if (!current()) return;
      if (!success) {
        setFeedbackToast({ type: 'error', message: 'Campaign deletion not confirmed. Refresh Posts; campaigns with linked content must be preserved.' });
        return;
      }
      setInternalCampaigns(prev => prev.filter(c => c.id !== campId));
      setFeedbackToast({ type: 'success', message: 'Internal campaign removed.' });
    });
  };

  const handleLinkToExternal = async () => {
    const id = linkingInternalId;
    if (!id || !internalCampaigns.some(c => c.id === id && c.companyId === companyId)) return;
    const extId = selectedExternalId === '__NONE__' || !selectedExternalId ? null : selectedExternalId;
    if (extId && !externalCampaigns.some(c => c.externalCampaignId === extId && c.companyId === companyId && c.provider === 'meta_ads')) {
      setFeedbackToast({ type: 'error', message: 'Select a current provider campaign.' });
      return;
    }
    await runCampaignMutation(async current => {
      const success = await linkInternalToExternalCampaignApi(id, extId, companyId);
      if (!current()) return;
      if (!success) throw new Error('Link not confirmed');
      setInternalCampaigns(prev => prev.map(c => c.id === id ? { ...c, externalCampaignId: extId } : c));
      setFeedbackToast({ type: 'success', message: 'External ad campaign link updated.' });
      setLinkingInternalId(null);
    });
  };

  // Planned Budget Summary (User-entered / Planned)
  const totalPlannedBudget = internalCampaigns.reduce((acc, c) => acc + (c.plannedBudget || 0), 0);

  // Never combine partially available, differently dated or differently fetched campaign metrics.
  const summary = summarizeReportedAdCampaigns(externalCampaigns);
  const verifiedTotalSpend = summary.spend ?? 0;
  const verifiedSpendAvailable = summary.spend !== null;
  const verifiedTotalImpressions = summary.impressions ?? 0;
  const verifiedImpressionsAvailable = summary.impressions !== null;
  const verifiedTotalClicks = summary.clicks ?? 0;
  const verifiedClicksAvailable = summary.clicks !== null;
  const verifiedRoas = summary.roas === null ? 'UNAVAILABLE' : summary.roas.toFixed(2);

  // Interactive ROI Calculator calculations
  const customRoas = customSpend > 0 ? (customRevenue / customSpend).toFixed(1) : '0';
  const customCac = customCustomers > 0 ? Math.round(customSpend / customCustomers) : 0;
  const customConversionRate = customLeads > 0 ? ((customCustomers / customLeads) * 100).toFixed(1) : '0';

  return (
    <div className="space-y-6 pb-12">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-black text-slate-900 flex items-center gap-2">
              <Layers className="w-7 h-7 text-indigo-600" />
              Campaign Manager & Attribution
            </h1>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-300 shadow-2xs">
              <ShieldCheck className="w-3 h-3 text-indigo-600" />
              Strict Telemetry Separation
            </span>
          </div>
          <p className="text-slate-500 text-xs sm:text-sm mt-0.5">
            Clear architectural separation between <strong className="text-slate-700">Internal Marketing Initiatives</strong> and <strong className="text-slate-700">Verified External Ad Telemetry</strong>.
          </p>
        </div>

        {onRefreshPosts && (
            <button type="button" onClick={() => { void handleRefreshPosts(); }}
              disabled={!companyId || refreshingPosts || Boolean(verifyingPostId || loading || syncing)}
              className="flex items-center gap-1.5 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-700 disabled:opacity-50">
              <RefreshCw className={`w-4 h-4 ${refreshingPosts ? 'animate-spin' : ''}`} />
              {refreshingPosts ? 'Refreshing…' : 'Refresh Posts'}
            </button>
          )}
        {/* Tab switcher */}
        <div className="flex items-center gap-1 bg-white p-1.5 rounded-2xl border border-slate-200 text-xs shadow-xs">
          <button
            onClick={() => setActiveTab('internal')}
            className={`px-3.5 py-1.5 rounded-xl font-bold transition ${
              activeTab === 'internal' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Internal Initiatives ({internalCampaigns.length})
          </button>
          <button
            onClick={() => setActiveTab('external_ads')}
            className={`px-3.5 py-1.5 rounded-xl font-bold transition flex items-center gap-1.5 ${
              activeTab === 'external_ads' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            External Ad Telemetry ({externalCampaigns.length})
          </button>
          <button
            onClick={() => setActiveTab('attribution')}
            className={`px-3.5 py-1.5 rounded-xl font-bold transition ${
              activeTab === 'attribution' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Attribution & ROI Model
          </button>
        </div>
      </div>

      {loadError && <div role="alert" className="rounded-xl border p-3 text-sm text-rose-700">{loadError} <button type="button" disabled={loading || syncing} onClick={() => { void loadData(); }} className="font-semibold">Retry</button></div>}
      {/* Feedback Banner */}
      {feedbackToast && (
        <div
          className={`border px-4 py-3 rounded-2xl flex items-center justify-between text-xs font-bold animate-in fade-in shadow-xs ${
            feedbackToast.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : feedbackToast.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-900'
              : 'bg-indigo-50 border-indigo-200 text-indigo-900'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedbackToast.type === 'success' && <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />}
            {feedbackToast.type === 'error' && <AlertCircle className="w-4 h-4 text-rose-600 flex-shrink-0" />}
            {feedbackToast.type === 'info' && <RefreshCw className="w-4 h-4 text-indigo-600 animate-spin flex-shrink-0" />}
            <span>{feedbackToast.message}</span>
          </div>
          <button
            onClick={() => setFeedbackToast(null)}
            className="text-slate-500 hover:text-slate-800 font-black px-2 py-0.5 rounded-md hover:bg-slate-200/50"
          >
            ✕
          </button>
        </div>
      )}

      {/* Top Metrics Bento Grid (Differentiated with explicit data classifications) */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-slate-500 font-bold">Planned Budget</span>
            <span className="text-[9px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-semibold uppercase">User-Entered</span>
          </div>
          <div className="text-xl font-black text-slate-900 mt-1">₹{totalPlannedBudget.toLocaleString()}</div>
          <span className="text-[10px] text-slate-400">Across {internalCampaigns.length} initiatives</span>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-slate-500 font-bold">Reported Campaign Spend</span>
            <span className="text-[9px] px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 font-semibold uppercase">API Live</span>
          </div>
          <div className="text-xl font-black text-indigo-600 mt-1">
            {verifiedSpendAvailable ? `₹${verifiedTotalSpend.toLocaleString()}` : 'UNAVAILABLE'}
          </div>
          <span className="text-[10px] text-slate-400">Meta Marketing API</span>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-slate-500 font-bold">Verified Impressions</span>
            <span className="text-[9px] px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 font-semibold uppercase">API Live</span>
          </div>
          <div className="text-xl font-black text-slate-900 mt-1">
            {verifiedImpressionsAvailable ? verifiedTotalImpressions.toLocaleString() : 'UNAVAILABLE'}
          </div>
          <span className="text-[10px] text-slate-400">From verified ad providers</span>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-slate-500 font-bold">Verified Ad Clicks</span>
            <span className="text-[9px] px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 font-semibold uppercase">API Live</span>
          </div>
          <div className="text-xl font-black text-slate-900 mt-1">
            {verifiedClicksAvailable ? verifiedTotalClicks.toLocaleString() : 'UNAVAILABLE'}
          </div>
          <span className="text-[10px] text-slate-400">Direct ad link clicks</span>
        </div>

        <div className="bg-indigo-50 border border-indigo-200 rounded-2xl p-4 col-span-2 sm:col-span-1 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-indigo-700 font-bold uppercase tracking-wider">Provider ROAS</span>
            <span className="text-[9px] px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 font-semibold uppercase">Computed</span>
          </div>
          <div className="text-2xl font-black text-indigo-950 mt-0.5">
            {verifiedRoas !== 'UNAVAILABLE' ? `${verifiedRoas}x` : 'UNAVAILABLE'}
          </div>
          <span className="text-[10px] text-indigo-600 font-semibold">
            {verifiedRoas !== 'UNAVAILABLE' ? 'Same-window provider-reported value/spend' : 'Requires complete comparable campaign metrics'}
          </span>
        </div>
      </div>

      {/* Tab 1: Internal Marketing Initiatives */}
      {activeTab === 'internal' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900 uppercase tracking-wider flex items-center gap-2">
                <Target className="w-4 h-4 text-indigo-600" />
                Internal Marketing Initiatives
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Internal campaign records represent your strategic goals, timelines, and planned budgets. (Does not prove an external ad exists).
              </p>
            </div>
            <button
              onClick={() => setIsModalOpen(true)}
              className="flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold px-3.5 py-2 rounded-xl transition shadow-xs self-start sm:self-auto"
            >
              <Plus className="w-3.5 h-3.5" /> Plan New Initiative
            </button>
          </div>

          {loading ? (
            <div className="p-8 text-center text-xs text-slate-400 bg-white rounded-3xl border border-slate-200">
              Loading initiatives...
            </div>
          ) : internalCampaigns.length === 0 ? (
            <div className="p-8 text-center bg-white rounded-3xl border border-slate-200 space-y-3">
              <p className="text-xs text-slate-500 font-medium">No internal marketing initiatives created yet.</p>
              <button
                onClick={() => setIsModalOpen(true)}
                className="inline-flex items-center gap-1.5 bg-indigo-600 text-white text-xs font-bold px-4 py-2 rounded-xl"
              >
                <Plus className="w-3.5 h-3.5" /> Create Your First Initiative
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {internalCampaigns.map((camp) => {
                const linkedExternal = externalCampaigns.find((e) => e.externalCampaignId === camp.externalCampaignId);
                return (
                  <div
                    key={camp.id}
                    className="bg-white border border-slate-200 rounded-3xl p-6 shadow-sm space-y-4 flex flex-col justify-between"
                  >
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-base text-slate-900">{camp.name}</span>
                            <span
                              className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full uppercase tracking-wider ${
                                camp.status === 'active'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-amber-100 text-amber-800'
                              }`}
                            >
                              {camp.status}
                            </span>
                          </div>
                          <p className="text-xs text-slate-500 mt-1">{camp.objective}</p>
                        </div>
                        <div className="flex items-center gap-1.5 flex-shrink-0">
                          <button
                            onClick={() => handleToggleStatus(camp)}
                            className={`text-[11px] font-bold px-2.5 py-1 rounded-xl border transition ${
                              camp.status === 'active'
                                ? 'bg-slate-50 hover:bg-slate-100 text-slate-600 border-slate-200'
                                : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border-emerald-200'
                            }`}
                            title={camp.status === 'active' ? 'Pause initiative' : 'Activate initiative'}
                          >
                            {camp.status === 'active' ? 'Pause' : 'Activate'}
                          </button>
                          <button
                            onClick={() => handleDeleteCampaign(camp.id, camp.name)}
                            className="p-1.5 text-slate-400 hover:text-rose-600 rounded-xl hover:bg-rose-50 transition"
                            title="Delete initiative"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Initiative Planning Details */}
                      <div className="grid grid-cols-2 gap-2 text-xs p-3 bg-slate-50 rounded-2xl border border-slate-200">
                        <div>
                          <span className="text-[10px] text-slate-500 font-bold block">Planned Budget</span>
                          <span className="text-sm font-black text-slate-900">₹{(camp.plannedBudget || 0).toLocaleString()}</span>
                        </div>
                        <div>
                          <span className="text-[10px] text-slate-500 font-bold block">Timeline</span>
                          <span className="text-xs font-semibold text-slate-700">
                            {camp.startDate ? camp.startDate.split('T')[0] : 'N/A'} → {camp.endDate ? camp.endDate.split('T')[0] : 'N/A'}
                          </span>
                        </div>
                      </div>

                      {/* Channels list */}
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {camp.channels.map((ch) => (
                          <span
                            key={ch}
                            className="bg-slate-100 text-slate-700 text-[10px] px-2.5 py-0.5 rounded-lg border border-slate-200 font-medium"
                          >
                            {ch}
                          </span>
                        ))}
                      </div>

                      <button type="button" disabled={!companyId || savingLinkedDraft || !onAddNewPost || camp.companyId !== companyId}
                        onClick={() => openLinkedDraft(camp)} className="inline-flex items-center gap-1 text-xs font-bold text-indigo-700 disabled:opacity-50">
                        <Plus className="w-3.5 h-3.5" /> Create Linked Draft
                      </button>
                      {/* Bound Content Posts Summary */}
                      {(() => {
                        const linkedPosts = posts.filter(p => (p.companyId || p.company_id) === companyId && (p.campaignId || p.campaign_id) === camp.id);
                        return linkedPosts.length > 0 ? (
                          <div className="space-y-2 text-[11px] bg-indigo-50/80 rounded-xl px-3 py-2 border border-indigo-100">
                            <div className="flex items-center justify-between">
                              <span className="font-semibold text-indigo-950">{linkedPosts.length} Content {linkedPosts.length === 1 ? 'Post' : 'Posts'} Linked</span>
                              <span className="text-[10px] text-indigo-600 font-bold uppercase tracking-wider">{camp.status === 'active' ? 'Bound Execution' : 'Dispatch Deferred'}</span>
                            </div>
                            {linkedPosts.map(post => (
                              <div key={post.id} className="flex items-center justify-between gap-2 border-t border-indigo-100 pt-2">
                                <span className="min-w-0 truncate">{post.title || post.id}</span>
                                <span className="uppercase font-semibold">{post.status}</span>
                                {post.status === 'unknown' && onVerifyPost && (
                                  <button type="button" disabled={!!verifyingPostId || !companyId}
                                    onClick={() => { void handleVerifyPost(post.id); }}
                                    className="text-indigo-700 font-bold disabled:opacity-50">
                                    {verifyingPostId === post.id ? 'Checking…' : 'Verify Status'}
                                  </button>
                                )}
                              </div>
                            ))}
                          </div>
                        ) : null;
                      })()}
                    </div>

                    {/* Link to External Ad Campaign section */}
                    <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs">
                      {linkedExternal ? (
                        <div className="flex items-center gap-2">
                          <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
                          <span className="text-[11px] text-slate-700">
                            Linked to: <strong className="text-indigo-600">{linkedExternal.name}</strong> ({linkedExternal.provider})
                          </span>
                        </div>
                      ) : (
                        <div className="flex items-center gap-2 text-[11px] text-slate-400">
                          <AlertCircle className="w-3.5 h-3.5" />
                          <span>No external ad campaign linked</span>
                        </div>
                      )}
                      <button
                        onClick={() => {
                          setLinkingInternalId(camp.id);
                          setSelectedExternalId(camp.externalCampaignId || '');
                        }}
                        className="text-[11px] font-bold text-indigo-600 hover:text-indigo-800 flex items-center gap-1 hover:underline"
                      >
                        <Link2 className="w-3 h-3" />
                        {linkedExternal ? 'Change Link' : 'Link to Ad'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Verified External Ad Telemetry */}
      {activeTab === 'external_ads' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900 uppercase tracking-wider flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-indigo-600" />
                Verified External Ad Campaigns (Meta Marketing API)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Telemetry stored strictly as returned by the ad provider API. Metrics are marked <strong className="text-slate-700">UNAVAILABLE</strong> when not reported or unconfigured.
              </p>
            </div>
            <button
              onClick={() => handleSyncExternal('meta_ads')}
              disabled={syncing}
              className="flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold px-3.5 py-2 rounded-xl transition shadow-xs self-start sm:self-auto disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              {syncing ? 'Syncing...' : 'Sync Meta Ads Now'}
            </button>
          </div>

          {/* Provider Guarantee Banner */}
          <div className="bg-slate-900 text-slate-100 rounded-2xl p-4 text-xs flex items-start gap-3 shadow-sm">
            <ShieldCheck className="w-5 h-5 text-emerald-400 flex-shrink-0 mt-0.5" />
            <div>
              <strong className="text-white block font-bold">Data Integrity & Anti-Fabrication Rule:</strong>
              <p className="text-slate-300 mt-0.5 leading-relaxed">
                Reported campaigns may not represent every account or all marketing costs. Monetary values require INR and a confirmed reporting window. If conversion tracking or revenue attribution is unavailable from the provider, the system preserves honest <span className="font-mono bg-slate-800 px-1.5 py-0.5 rounded text-amber-300">UNAVAILABLE</span> telemetry rather than guessing numbers.
              </p>
            </div>
          </div>

          {loading ? (
            <div className="p-8 text-center text-xs text-slate-400 bg-white rounded-3xl border border-slate-200">
              Loading external ad telemetry...
            </div>
          ) : externalCampaigns.length === 0 ? (
            <div className="p-8 text-center bg-white rounded-3xl border border-slate-200 space-y-3">
              <p className="text-xs text-slate-500 font-medium">No campaigns in the current confirmed snapshot. Sync to check provider records.</p>
              <p className="text-[11px] text-slate-400 max-w-md mx-auto">
                Connect your Meta Marketing API credentials under Integrations, or click the button below to sync live campaign telemetry.
              </p>
              <button
                onClick={() => handleSyncExternal('meta_ads')}
                disabled={syncing}
                className="inline-flex items-center gap-1.5 bg-indigo-600 text-white text-xs font-bold px-4 py-2 rounded-xl hover:bg-indigo-700 transition"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                Sync Meta Ads
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {externalCampaigns.map((ad) => (
                <div
                  key={ad.id}
                  className="bg-white border border-slate-200 rounded-3xl p-6 shadow-sm space-y-4"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
                    <div className="flex items-center gap-2.5">
                      <div className="w-8 h-8 rounded-xl bg-blue-50 text-blue-600 border border-blue-200 flex items-center justify-center font-bold text-xs">
                        {ad.provider === 'meta_ads' ? 'META' : 'AD'}
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-base text-slate-900">{ad.name}</span>
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-md uppercase ${
                              ad.status === 'ACTIVE'
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-slate-100 text-slate-700'
                            }`}
                          >
                            {ad.status}
                          </span>
                        </div>
                        <span className="text-[10px] font-mono text-slate-400">
                          ID: {ad.externalCampaignId} • Provider: {ad.provider} • Fetched: {new Date(ad.fetchedAt).toLocaleString()}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Telemetry Grid */}
                  <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 text-center text-xs py-3 bg-slate-50 rounded-2xl border border-slate-200">
                    <div>
                      <div className="text-[10px] text-slate-500 font-bold uppercase">Spend</div>
                      <div className="font-black text-slate-900 mt-1">
                        {typeof ad.spend === 'number' ? `₹${ad.spend.toLocaleString()}` : 'UNAVAILABLE'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500 font-bold uppercase">Impressions</div>
                      <div className="font-bold text-slate-800 mt-1">
                        {typeof ad.impressions === 'number' ? ad.impressions.toLocaleString() : 'UNAVAILABLE'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500 font-bold uppercase">Clicks</div>
                      <div className="font-bold text-indigo-600 mt-1">
                        {typeof ad.clicks === 'number' ? ad.clicks.toLocaleString() : 'UNAVAILABLE'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500 font-bold uppercase">Conversions</div>
                      <div className="font-bold text-slate-800 mt-1">
                        {typeof ad.conversions === 'number' ? ad.conversions : (
                          <span className="text-[10px] font-bold text-amber-600 bg-amber-50 px-1.5 py-0.5 rounded">
                            {ad.conversionTrackingStatus}
                          </span>
                        )}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500 font-bold uppercase">Revenue</div>
                      <div className="font-bold text-emerald-600 mt-1">
                        {typeof ad.revenue === 'number' ? `₹${ad.revenue.toLocaleString()}` : (
                          <span className="text-[10px] font-bold text-amber-600 bg-amber-50 px-1.5 py-0.5 rounded">
                            {ad.revenueAttributionStatus}
                          </span>
                        )}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-indigo-700 font-bold uppercase">ROAS</div>
                      <div className="font-black text-indigo-900 mt-1">
                        {typeof ad.roas === 'number' ? `${ad.roas.toFixed(2)}x` : 'UNAVAILABLE'}
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tab 3: Attribution & ROI Model */}
      {activeTab === 'attribution' && (
        <div className="space-y-6">
          {/* Interactive Calculator Bento Card */}
          <div className="bg-white border border-slate-200 rounded-3xl p-6 shadow-sm space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-4">
              <div>
                <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <Calculator className="w-5 h-5 text-indigo-600" />
                  Business ROI & Revenue Attribution Model
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Hypothetical calculator only; inputs are not verified ledger or provider data.
                </p>
              </div>
              <span className="text-xs font-bold px-3 py-1 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-xl self-start sm:self-auto">
                Interactive Model
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4">
                <label className="text-[11px] font-bold text-slate-600 block mb-1">Simulated Spend (₹)</label>
                <input
                  type="number"
                  value={customSpend}
                  onChange={(e) => setCustomSpend(Number(e.target.value))}
                  className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm font-black text-slate-900 focus:outline-none focus:border-indigo-500"
                />
                <span className="text-[10px] text-slate-400 mt-1 block">Default: ₹20,000</span>
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4">
                <label className="text-[11px] font-bold text-slate-600 block mb-1">Generated Inquiries</label>
                <input
                  type="number"
                  value={customLeads}
                  onChange={(e) => setCustomLeads(Number(e.target.value))}
                  className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm font-black text-indigo-600 focus:outline-none focus:border-indigo-500"
                />
                <span className="text-[10px] text-slate-400 mt-1 block">Default: 143</span>
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4">
                <label className="text-[11px] font-bold text-slate-600 block mb-1">Paying Customers</label>
                <input
                  type="number"
                  value={customCustomers}
                  onChange={(e) => setCustomCustomers(Number(e.target.value))}
                  className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm font-black text-emerald-600 focus:outline-none focus:border-indigo-500"
                />
                <span className="text-[10px] text-slate-400 mt-1 block">Default: 31</span>
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4">
                <label className="text-[11px] font-bold text-slate-600 block mb-1">Simulated Revenue (₹)</label>
                <input
                  type="number"
                  value={customRevenue}
                  onChange={(e) => setCustomRevenue(Number(e.target.value))}
                  className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm font-black text-slate-900 focus:outline-none focus:border-indigo-500"
                />
                <span className="text-[10px] text-slate-400 mt-1 block">Default: ₹1,82,000</span>
              </div>
            </div>

            {/* Calculated Results Bento Summary */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
              <div className="bg-indigo-50 border border-indigo-200 rounded-2xl p-4 text-center">
                <span className="text-[11px] font-bold text-indigo-700 uppercase tracking-wider">Model ROAS</span>
                <div className="text-3xl font-black text-indigo-950 mt-1">{customRoas}x</div>
                <span className="text-xs text-indigo-600 font-medium">Return on Ad Spend</span>
              </div>

              <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 text-center">
                <span className="text-[11px] font-bold text-emerald-700 uppercase tracking-wider">Customer Acquisition (CAC)</span>
                <div className="text-3xl font-black text-emerald-950 mt-1">₹{customCac.toLocaleString()}</div>
                <span className="text-xs text-emerald-600 font-medium">Cost per paying customer</span>
              </div>

              <div className="bg-purple-50 border border-purple-200 rounded-2xl p-4 text-center">
                <span className="text-[11px] font-bold text-purple-700 uppercase tracking-wider">Sales Close Rate</span>
                <div className="text-3xl font-black text-purple-950 mt-1">{customConversionRate}%</div>
                <span className="text-xs text-purple-600 font-medium">Lead-to-customer ratio</span>
              </div>
            </div>
          </div>

          {/* Attribution Channel Matrix */}
          <div className="bg-white border border-slate-200 rounded-3xl p-6 shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wider flex items-center gap-2">
                  <Compass className="w-4 h-4 text-indigo-600" />
                  Captured Payment Attribution by CRM Source
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  CRM lifecycle tracking across Google, WhatsApp, Website, Social, and Telegram channels.
                </p>
              </div>
              <DataStatusBadge
                status={attributionData?.attributionStatus || 'UNAVAILABLE'}
                label={attributionData?.attributionStatus || 'UNAVAILABLE'}
              />
            </div>

            {attributionData?.sourcesList && attributionData.sourcesList.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-500 uppercase text-[10px] font-bold border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-3 rounded-l-xl">Channel Source</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Inquiries</th>
                      <th className="px-4 py-3">Qualified</th>
                      <th className="px-4 py-3">Won Leads</th>
                      <th className="px-4 py-3">Conversion</th>
                      <th className="px-4 py-3 rounded-r-xl">Attributed Revenue</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-medium text-slate-700">
                    {attributionData.sourcesList.map((src, sIdx) => (
                      <tr key={sIdx} className="hover:bg-slate-50/60 transition">
                        <td className="px-4 py-3 font-bold text-slate-900 flex items-center gap-2">
                          <span className={`w-2 h-2 rounded-full ${
                            src.source.includes('Google') ? 'bg-blue-500' :
                            src.source.includes('WhatsApp') ? 'bg-emerald-500' :
                            src.source.includes('Social') ? 'bg-pink-500' :
                            src.source.includes('Website') ? 'bg-indigo-500' : 'bg-slate-400'
                          }`} />
                          {src.source}
                        </td>
                        <td className="px-4 py-3">
                          <DataStatusBadge status={src.status} />
                        </td>
                        <td className="px-4 py-3">{src.leads} leads</td>
                        <td className="px-4 py-3">{src.qualifiedLeads}</td>
                        <td className="px-4 py-3 font-bold text-emerald-600">{src.won} won</td>
                        <td className="px-4 py-3 font-semibold text-indigo-600">{src.conversionRate}%</td>
                        <td className="px-4 py-3 font-black text-slate-900">
                          {src.revenue > 0 ? `₹${src.revenue.toLocaleString()}` : '₹0'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="p-8 text-center bg-slate-50 border border-slate-200 rounded-2xl space-y-2">
                <Compass className="w-8 h-8 text-slate-300 mx-auto" />
                <div className="text-xs font-bold text-slate-800">Attribution data unavailable</div>
                <p className="text-[11px] text-slate-500 max-w-md mx-auto">
                  Refresh after confirming CRM and payment records. Unavailable data is not zero revenue.
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {linkedDraft && (
        <div role="dialog" aria-modal="true" aria-label="Create campaign linked draft" className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60">
          <form onSubmit={e => { e.preventDefault(); void handleCreateLinkedDraft(); }} className="bg-white rounded-2xl w-full max-w-lg p-5 space-y-3">
            <h2 className="font-bold">Create linked draft</h2>
            <p className="text-xs text-slate-600">{internalCampaigns.find(c => c.id === linkedDraft.campaignId)?.name || 'Campaign'} · Review before scheduling. Times are IST.</p>
            {feedbackToast?.type === 'error' && <p role="alert" className="text-sm text-rose-700">{feedbackToast.message}</p>}
            <label className="block text-sm">Title<input required maxLength={255} disabled={savingLinkedDraft} className="block w-full border rounded-lg p-2" value={linkedDraft.title} onChange={e => setLinkedDraft(prev => prev && ({ ...prev, title: e.target.value }))} /></label>
            <label className="block text-sm">Caption<textarea required minLength={3} maxLength={5000} rows={4} disabled={savingLinkedDraft} className="block w-full border rounded-lg p-2" value={linkedDraft.caption} onChange={e => setLinkedDraft(prev => prev && ({ ...prev, caption: e.target.value }))} /></label>
            <label className="block text-sm">Channel<select disabled={savingLinkedDraft} className="block w-full border rounded-lg p-2" value={linkedDraft.platform} onChange={e => setLinkedDraft(prev => prev && ({ ...prev, platform: e.target.value as ContentPost['platforms'][number] }))}>
              <option value="google">Google Business Profile</option><option value="facebook">Facebook</option><option value="instagram">Instagram</option><option value="whatsapp">WhatsApp</option>
            </select></label>
            <div className="grid grid-cols-2 gap-2">
              <label className="block text-sm">Date<input required type="date" disabled={savingLinkedDraft} className="block w-full border rounded-lg p-2" value={linkedDraft.scheduledDate} onChange={e => setLinkedDraft(prev => prev && ({ ...prev, scheduledDate: e.target.value }))} /></label>
              <label className="block text-sm">Time (IST)<input required type="time" disabled={savingLinkedDraft} className="block w-full border rounded-lg p-2" value={linkedDraft.timeSlot} onChange={e => setLinkedDraft(prev => prev && ({ ...prev, timeSlot: e.target.value }))} /></label>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" disabled={savingLinkedDraft} onClick={() => setLinkedDraft(null)} className="border rounded-lg px-4 py-2">Cancel</button>
              <button type="submit" disabled={savingLinkedDraft} className="bg-indigo-600 text-white rounded-lg px-4 py-2 disabled:opacity-50">{savingLinkedDraft ? 'Saving…' : 'Save Draft'}</button>
            </div>
          </form>
        </div>
      )}

      {/* New Internal Initiative Creator Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in">
          <div className="bg-white border border-slate-200 rounded-3xl w-full max-w-lg shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
                  <Rocket className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-slate-900">Plan New Marketing Initiative</h3>
                  <p className="text-[11px] text-slate-500">Internal planning record (Timelines & Budgets)</p>
                </div>
              </div>
              <button
                onClick={() => setIsModalOpen(false)}
                className="w-7 h-7 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateInternalCampaign} className="space-y-3.5 text-xs">
              <div>
                <label className="font-bold text-slate-700 block mb-1">Initiative Title</label>
                <input
                  type="text"
                  value={newCampName}
                  onChange={(e) => setNewCampName(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900 font-semibold focus:bg-white focus:outline-none focus:border-indigo-600"
                  required
                />
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">Strategic Objective</label>
                <input
                  type="text"
                  value={newCampObjective}
                  onChange={(e) => setNewCampObjective(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900 focus:bg-white focus:outline-none focus:border-indigo-600"
                  required
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Planned Budget (₹)</label>
                  <input
                    type="number"
                    value={newCampBudget}
                    onChange={(e) => setNewCampBudget(Number(e.target.value))}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900 font-bold focus:bg-white focus:outline-none focus:border-indigo-600"
                    required
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Start Date</label>
                  <input
                    type="date"
                    value={newCampStartDate}
                    onChange={(e) => setNewCampStartDate(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900 font-medium focus:bg-white focus:outline-none focus:border-indigo-600"
                    required
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">End Date</label>
                  <input
                    type="date"
                    value={newCampEndDate}
                    onChange={(e) => setNewCampEndDate(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900 font-medium focus:bg-white focus:outline-none focus:border-indigo-600"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">Target Channels</label>
                <div className="flex flex-wrap gap-2">
                  {['Google Business', 'Instagram Reels', 'WhatsApp', 'Facebook Ads', 'Local SEO'].map((ch) => {
                    const selected = newCampChannels.includes(ch);
                    return (
                      <button
                        type="button"
                        key={ch}
                        onClick={() => {
                          if (selected) {
                            setNewCampChannels((prev) => prev.filter((c) => c !== ch));
                          } else {
                            setNewCampChannels((prev) => [...prev, ch]);
                          }
                        }}
                        className={`px-3 py-1.5 rounded-xl font-bold border transition ${
                          selected
                            ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                            : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {selected ? '✓ ' : '+ '}
                        {ch}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 rounded-xl text-slate-600 font-bold hover:bg-slate-100"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold shadow-xs flex items-center gap-1.5"
                >
                  <Rocket className="w-3.5 h-3.5" /> Save Initiative
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Link to External Ad Campaign Modal */}
      {linkingInternalId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in">
          <div className="bg-white border border-slate-200 rounded-3xl w-full max-w-md shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
                  <Link2 className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-slate-900">Link to External Ad Campaign</h3>
                  <p className="text-[11px] text-slate-500">Connect this initiative to verified provider telemetry</p>
                </div>
              </div>
              <button
                onClick={() => setLinkingInternalId(null)}
                className="w-7 h-7 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <label className="font-bold text-slate-700 block">Select Synced External Ad Campaign</label>
              {externalCampaigns.length === 0 ? (
                <p className="text-slate-400 italic">No current confirmed campaigns available. Sync via Meta Ads first.</p>
              ) : (
                <select
                  value={selectedExternalId}
                  onChange={(e) => setSelectedExternalId(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900 font-medium focus:bg-white focus:outline-none focus:border-indigo-600"
                >
                  <option value="__NONE__">-- None (Unlink) --</option>
                  {externalCampaigns.map((ad) => (
                    <option key={ad.externalCampaignId} value={ad.externalCampaignId}>
                      {ad.name} ({ad.provider} - ID: {ad.externalCampaignId})
                    </option>
                  ))}
                </select>
              )}

              <div className="pt-3 flex items-center justify-end gap-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setLinkingInternalId(null)}
                  className="px-4 py-2 rounded-xl text-slate-600 font-bold hover:bg-slate-100"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleLinkToExternal}
                  className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold shadow-xs"
                >
                  Save Link
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
