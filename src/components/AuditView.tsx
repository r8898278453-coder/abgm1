import React, { useState } from 'react';
import {
  ShieldCheck,
  CheckCircle2,
  AlertOctagon,
  AlertTriangle,
  Info,
  Check,
  Sparkles,
  ArrowRight,
  RefreshCw,
  Eye,
  FileCode2,
  X,
} from 'lucide-react';
import { GrowthScore, AuditItem, BusinessProfile, NavigationTab } from '../types';
import { freshBlankGrowthScore } from '../data/initialData';
import { DataStatusBadge } from './DataStatusBadge';
import { apiRequest } from '../services/authService';

// Reject an entire malformed snapshot rather than displaying a misleading partial audit.
export function validateAuditSnapshot(items: unknown, companyId: string): items is AuditItem[] {
  if (!companyId || !Array.isArray(items)) return false;
  const statuses = ['OPEN', 'FIX_REQUESTED', 'REMEDIATION_EXECUTED', 'REVERIFYING', 'RESOLVED', 'MANUAL_ACTION_REQUIRED', 'FAILED'];
  const seen = new Set<string>();
  return items.every(item => {
    if (!item || typeof item.id !== 'string' || seen.has(item.id) ||
        (!getAuditActionDestination(item.id, companyId) && item.id !== 'aud_gmb_verified_' + companyId) ||
        typeof item.resolved !== 'boolean' || !statuses.includes(item.status) ||
        item.resolved !== (item.status === 'RESOLVED') ||
        typeof item.timestamp !== 'string' || !Number.isFinite(Date.parse(item.timestamp)) ||
        !['critical', 'important', 'recommended', 'good'].includes(item.severity) ||
        !['google', 'seo', 'reviews', 'social', 'content', 'website'].includes(item.category) ||
        typeof item.title !== 'string' || typeof item.evidence !== 'string' ||
        typeof item.impact !== 'string' || typeof item.actionText !== 'string' ||
        (item.recommendation != null && typeof item.recommendation !== 'string') ||
        (item.lifecycleHistory != null && (!Array.isArray(item.lifecycleHistory) ||
          !item.lifecycleHistory.every((event: any) => event && statuses.includes(event.status) &&
            typeof event.timestamp === 'string' && Number.isFinite(Date.parse(event.timestamp)) &&
            typeof event.evidence === 'string')))) return false;
    if (item.id === 'aud_gmb_verified_' + companyId && !item.resolved) return false;
    seen.add(item.id);
    return true;
  });
}

// Route only recognized, tenant-specific audit issues to their existing workspace tools.
export function getAuditActionDestination(itemId: string, companyId: string): NavigationTab | null {
  if (!companyId) return null;
  const destinations: [string, NavigationTab][] = [
    ['gmb_unlinked', 'integrations'],
    ['reviews_unreplied', 'reviews'],
    ['reviews_low_rating', 'reviews'],
    ['seo_outside_3pack', 'local_seo'],
    ['seo_perimeter_drop', 'local_seo'],
    ['content_no_scheduled', 'calendar'],
    ['leads_uncontacted', 'leads'],
    ['website_missing', 'website'],
  ];
  return destinations.find(([issue]) => itemId === 'aud_' + issue + '_' + companyId)?.[1] || null;
}

interface AuditViewProps {
  growthScore?: GrowthScore;
  auditItems?: AuditItem[];
  onResolveItem?: (id: string) => void;
  onFixItem?: (id: string) => void;
  onNavigate?: (tab: NavigationTab) => void;
  business?: BusinessProfile;
  companyId?: string;
  onRescanAudit?: (newItems: AuditItem[]) => void;
}

export const AuditView: React.FC<AuditViewProps> = ({
  growthScore = freshBlankGrowthScore,
  auditItems = [],
  onResolveItem,
  onFixItem,
  onNavigate,
  companyId,
  onRescanAudit,
}) => {
  const [filter, setFilter] = useState<'all' | 'critical' | 'important' | 'recommended' | 'resolved'>('all');
  const [isScanning, setIsScanning] = useState(false);
  const [fixingItemId, setFixingItemId] = useState<string | null>(null);
  const [showTelemetryModal, setShowTelemetryModal] = useState(false);

  const auditRequestInFlight = React.useRef(false);
  const auditMounted = React.useRef(false);
  React.useEffect(() => {
    auditMounted.current = true;
    return () => { auditMounted.current = false; };
  }, []);
  const openRemediationWorkspace = (item: AuditItem) => {
    if (!auditMounted.current || !companyId || !onNavigate || item.resolved || auditRequestInFlight.current) return;
    const destination = getAuditActionDestination(item.id, companyId);
    if (destination) onNavigate(destination);
  };
  const [auditNotice, setAuditNotice] = useState<string | null>(null);
  const [auditError, setAuditError] = useState<string | null>(null);

  const handleFix = async (item: AuditItem) => {
    if (!auditMounted.current || !companyId || !onRescanAudit || auditRequestInFlight.current || item.resolved || !getAuditActionDestination(item.id, companyId)) return;
    auditRequestInFlight.current = true;
    setFixingItemId(item.id);
    setAuditError(null);
    setAuditNotice(null);
    try {
      const data = await apiRequest<{ success: boolean; companyId: string; auditId: string; status: string; auditItems: AuditItem[]; message: string }>(
        `/api/companies/${encodeURIComponent(companyId)}/audit/${encodeURIComponent(item.id)}/resolve`,
        { method: 'POST' }
      );
      if (!auditMounted.current) return;
      if (data.success !== true || data.companyId !== companyId || data.auditId !== item.id ||
          data.status !== 'MANUAL_ACTION_REQUIRED' || !validateAuditSnapshot(data.auditItems, companyId) ||
          !data.auditItems.some(a => a.id === item.id && a.resolved === false && a.status === 'MANUAL_ACTION_REQUIRED')) {
        setAuditError('Remediation request not confirmed. Run a fresh audit.');
        return;
      }
      onRescanAudit(data.auditItems);
      setAuditNotice('Action request recorded. Complete the work and scan again to verify.');
    } catch {
      if (auditMounted.current) setAuditError('Remediation request could not be confirmed. Run a fresh audit.');
    } finally {
      auditRequestInFlight.current = false;
      if (auditMounted.current) setFixingItemId(null);
    }
  };

  const handleRescan = async () => {
    if (!auditMounted.current || !companyId || !onRescanAudit || auditRequestInFlight.current) return;
    auditRequestInFlight.current = true;
    setIsScanning(true);
    setAuditError(null);
    setAuditNotice(null);
    try {
      const data = await apiRequest<{ success: boolean; companyId: string; auditItems: AuditItem[] }>(
        `/api/companies/${encodeURIComponent(companyId)}/audit/scan`, { method: 'POST' }
      );
      if (!auditMounted.current) return;
      if (data.success !== true || data.companyId !== companyId || !validateAuditSnapshot(data.auditItems, companyId)) {
        setAuditError('Audit scan not confirmed. Previous results retained.');
        return;
      }
      onRescanAudit(data.auditItems);
      setAuditNotice('Fresh evidence scan completed.');
    } catch {
      if (auditMounted.current) setAuditError('Audit evidence could not be confirmed. Previous results retained.');
    } finally {
      auditRequestInFlight.current = false;
      if (auditMounted.current) setIsScanning(false);
    }
  };

  const safeAuditItems = companyId && validateAuditSnapshot(auditItems, companyId) ? auditItems : [];

  const filteredItems = safeAuditItems.filter((item) => {
    if (filter === 'all') return true;
    if (filter === 'resolved') return item.resolved;
    return item.severity === filter && !item.resolved;
  });

  const getSeverityBadge = (severity: AuditItem['severity']) => {
    switch (severity) {
      case 'critical':
        return (
          <span className="flex items-center gap-1 bg-rose-50 text-rose-700 border border-rose-200 px-2.5 py-0.5 rounded-full text-xs font-bold">
            <AlertOctagon className="w-3.5 h-3.5 text-rose-600" />
            Critical
          </span>
        );
      case 'important':
        return (
          <span className="flex items-center gap-1 bg-amber-50 text-amber-700 border border-amber-200 px-2.5 py-0.5 rounded-full text-xs font-bold">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
            Important
          </span>
        );
      case 'recommended':
        return (
          <span className="flex items-center gap-1 bg-blue-50 text-blue-700 border border-blue-200 px-2.5 py-0.5 rounded-full text-xs font-bold">
            <Info className="w-3.5 h-3.5 text-blue-600" />
            Recommended
          </span>
        );
      case 'good':
        return (
          <span className="flex items-center gap-1 bg-emerald-50 text-emerald-700 border border-emerald-200 px-2.5 py-0.5 rounded-full text-xs font-bold">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
            Good
          </span>
        );
    }
  };

  const isUnavailable = growthScore.overall === null || growthScore.status === 'UNAVAILABLE';
  const isIncomplete = growthScore.status === 'INCOMPLETE_DATA';
  const statusLabel = growthScore.statusLabel || (isUnavailable ? 'UNAVAILABLE' : isIncomplete ? 'INCOMPLETE DATA' : 'CALCULATED');

  return (
    <div className="space-y-6 pb-12">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-slate-900 flex items-center gap-2">
            <ShieldCheck className="w-7 h-7 text-indigo-600" />
            AI Business Growth Audit
          </h1>
          <p className="text-slate-500 text-xs sm:text-sm mt-0.5">
            Evidence-based workspace health scan across Google Maps, Reviews, Local SEO, Content & Leads.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {growthScore.telemetry && growthScore.telemetry.length > 0 && (
            <button
              onClick={() => setShowTelemetryModal(true)}
              className="flex items-center gap-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold px-3.5 py-2.5 rounded-2xl transition border border-slate-300"
            >
              <FileCode2 className="w-3.5 h-3.5 text-slate-600" />
              <span>Telemetry & Formula Audit</span>
            </button>
          )}
          <button
            onClick={handleRescan}
            disabled={isScanning || !!fixingItemId || !companyId}
            className="flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold px-4 py-2.5 rounded-2xl transition shadow-xs w-fit"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isScanning ? 'animate-spin' : ''}`} />
            <span>{isScanning ? 'Scanning Business...' : 'Run Evidence Audit'}</span>
          </button>
        </div>
      </div>

      {auditError && <p role="alert" className="text-sm text-rose-700 bg-rose-50 rounded-xl p-3">{auditError}</p>}
      {auditNotice && <p role="status" className="text-sm text-slate-700 bg-slate-50 rounded-xl p-3">{auditNotice}</p>}

      {/* Growth Score & Core Metric Breakdown in Bento Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Dark Bento Tile for Composite Score */}
        <div className="lg:col-span-4 bg-slate-900 rounded-3xl p-6 shadow-xl text-white flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-3">
              <div className="text-xs text-slate-400 font-bold uppercase tracking-widest">
                Growth Intelligence Score
              </div>
              <DataStatusBadge
                status={growthScore.status || (isUnavailable ? 'UNAVAILABLE' : 'CALCULATED')}
                label={statusLabel}
                className="bg-white/10 text-white border-white/20 text-[10px]"
              />
            </div>
            <div className="text-6xl font-black tracking-tight flex items-baseline gap-1">
              <span>{growthScore.overall !== null ? growthScore.overall : '--'}</span>
              <span className="text-xl text-slate-500 font-bold">/100</span>
            </div>

            {isUnavailable ? (
              <div className="text-xs font-semibold text-amber-400 mt-2 flex items-center gap-1.5">
                <Info className="w-3.5 h-3.5" /> Insufficient Recorded Signals
              </div>
            ) : isIncomplete ? (
              <div className="text-xs font-semibold text-sky-400 mt-2 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" /> Partial Recorded Signals
              </div>
            ) : (
              <div className="text-xs font-semibold text-emerald-400 mt-2 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" /> Deterministic Composite Active
              </div>
            )}

            <p className="text-xs text-slate-300 mt-3 leading-relaxed">
              {isUnavailable
                ? (growthScore.insufficientDataReason || 'No verified marketing signals available yet. Connect Google Business, website, or log reviews to compute score.')
                : isIncomplete
                ? (growthScore.insufficientDataReason || 'Score calculated from available pillars. Connect remaining channels for the remaining core metrics.')
                : 'Score calculated from deterministic evidence across Google Business NAP consistency, 3x3 local SEO ranking, review volume, and reply engagement.'}
            </p>
          </div>

          <div className="pt-4 mt-6 border-t border-slate-800 flex items-center justify-between text-xs text-slate-400">
            <span>Engine: Six core metrics</span>
            {growthScore.telemetry && growthScore.telemetry.length > 0 ? (
              <button
                onClick={() => setShowTelemetryModal(true)}
                className="text-indigo-400 hover:text-indigo-300 font-bold flex items-center gap-1"
              >
                <Eye className="w-3 h-3" /> View Audit Telemetry
              </button>
            ) : (
              <span className="text-slate-500 font-mono text-[11px]">Audit Ready</span>
            )}
          </div>
        </div>

        {/* Right: White Bento Tile for core metrics */}
        <div className="lg:col-span-8 bg-white rounded-3xl border border-slate-200 p-6 shadow-sm space-y-3">
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider">
              Six Core Metrics & Additional Diagnostics
            </h3>
            <span className="text-xs font-bold text-indigo-600 bg-indigo-50 px-2.5 py-0.5 rounded-full">
              Automated Diagnostics
            </span>
          </div>

          <div className="space-y-3">
            {[
              { label: 'Google Profile', score: growthScore.breakdown.googleProfile, color: 'bg-indigo-600' },
              { label: 'Local SEO & Map Pack', score: growthScore.breakdown.localSeo, color: 'bg-indigo-500' },
              { label: 'Reviews & Reputation', score: growthScore.breakdown.reviews, color: 'bg-emerald-600' },
              
              { label: 'Content Consistency', score: growthScore.breakdown.content, color: 'bg-amber-500' },
              { label: 'Website Experience', score: growthScore.breakdown.website, color: 'bg-cyan-600' },
              { label: 'Customer Engagement', score: growthScore.breakdown.customerEngagement, color: 'bg-teal-600' },
              { label: 'Lead Conversion (diagnostic)', score: growthScore.breakdown.leadConversion, color: 'bg-slate-500' },
              { label: 'Campaign Performance (diagnostic)', score: growthScore.breakdown.campaignPerformance, color: 'bg-slate-500' },
            ].map((pillar) => (
              <div key={pillar.label} className="space-y-1">
                <div className="flex justify-between text-xs font-medium">
                  <span className="text-slate-700 font-semibold">{pillar.label}</span>
                  {pillar.score !== null && pillar.score !== undefined ? (
                    <span className="font-bold text-slate-900">{pillar.score} / 100</span>
                  ) : (
                    <span className="font-bold text-slate-400 text-[11px] uppercase">UNAVAILABLE</span>
                  )}
                </div>
                <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden">
                  <div
                    className={`${pillar.color} h-2 rounded-full transition-all duration-700 ease-out`}
                    style={{ width: `${pillar.score !== null && pillar.score !== undefined ? pillar.score : 0}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Telemetry / Formula Inspector Modal */}
      {showTelemetryModal && growthScore.telemetry && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl max-w-3xl w-full max-h-[85vh] flex flex-col overflow-hidden">
            <div className="p-5 border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="p-2 bg-indigo-50 text-indigo-600 rounded-xl">
                  <FileCode2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Growth Intelligence Score Telemetry & Formulas
                  </h3>
                  <p className="text-xs text-slate-500">
                    Strict audit log of input values, deterministic equations, timestamps, and data statuses.
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowTelemetryModal(false)}
                className="p-2 text-slate-400 hover:text-slate-700 rounded-xl transition hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              {growthScore.telemetry.map((t, idx) => (
                <div key={idx} className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-sm text-slate-900">{t.metric}</span>
                      <span className="text-xs font-bold text-indigo-600 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded-md">
                        Weight: {t.weight}%
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <DataStatusBadge status={t.status} label={t.status} className="text-[10px]" />
                      <span className="font-black text-sm text-slate-900">
                        {t.score !== null ? `${t.score} / 100` : 'UNAVAILABLE'}
                      </span>
                    </div>
                  </div>

                  <div className="space-y-1 text-xs">
                    <div className="text-slate-500">
                      <strong className="text-slate-700">Formula:</strong> <code className="bg-white px-1.5 py-0.5 rounded border border-slate-200 font-mono text-[11px] text-slate-800">{t.formula}</code>
                    </div>
                    <div className="text-slate-500">
                      <strong className="text-slate-700">Audit Timestamp:</strong> <span className="font-mono text-[11px] text-slate-600">{t.timestamp}</span>
                    </div>
                    <div className="text-slate-500">
                      <strong className="text-slate-700">Verified Input Values:</strong>
                      <pre className="mt-1 bg-slate-900 text-emerald-400 p-2.5 rounded-xl font-mono text-[11px] overflow-x-auto max-h-32">
                        {JSON.stringify(t.inputValues, null, 2)}
                      </pre>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div className="p-4 border-t border-slate-100 bg-slate-50 flex items-center justify-between text-xs text-slate-500">
              <span>All scores are computed with 0 hardcoded growth or fabricated metrics.</span>
              <button
                onClick={() => setShowTelemetryModal(false)}
                className="bg-slate-900 text-white font-bold px-4 py-2 rounded-xl hover:bg-slate-800 transition"
              >
                Close Audit
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Top 10 Prioritized Problems in Bento Container */}
      <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              Business Growth Audit Findings
            </h2>
            <p className="text-xs text-slate-500">
              Review evidence, complete recommended work, and run a new audit to verify the outcome.
            </p>
          </div>

          {/* Filter tabs */}
          <div className="flex items-center gap-1.5 bg-slate-50 p-1.5 rounded-2xl border border-slate-200 text-xs">
            <button
              onClick={() => setFilter('all')}
              className={`px-3 py-1 rounded-xl font-bold transition ${
                filter === 'all' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              All ({safeAuditItems.length})
            </button>
            <button
              onClick={() => setFilter('critical')}
              className={`px-3 py-1 rounded-xl font-bold transition ${
                filter === 'critical' ? 'bg-rose-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Critical
            </button>
            <button
              onClick={() => setFilter('important')}
              className={`px-3 py-1 rounded-xl font-bold transition ${
                filter === 'important' ? 'bg-amber-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Important
            </button>
            <button
              onClick={() => setFilter('recommended')}
              className={`px-3 py-1 rounded-xl font-bold transition ${
                filter === 'recommended' ? 'bg-blue-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Recommended
            </button>
            <button
              onClick={() => setFilter('resolved')}
              className={`px-3 py-1 rounded-xl font-bold transition ${
                filter === 'resolved' ? 'bg-emerald-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Resolved
            </button>
          </div>
        </div>

        {/* Audit item list */}
        <div className="space-y-3">
          {filteredItems.length === 0 && (
            <p className="text-sm text-slate-500 p-4 border border-dashed rounded-xl">
              {safeAuditItems.length === 0 ? 'No audit results recorded here yet. Run an evidence audit to evaluate this workspace.' : 'No findings match this filter.'}
            </p>
          )}
          {filteredItems.map((item) => (
            <div
              key={item.id}
              className={`p-5 rounded-2xl border transition flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
                item.resolved
                  ? 'bg-slate-50/70 border-slate-200 opacity-60'
                  : 'bg-white border-slate-200 hover:border-slate-300 shadow-xs'
              }`}
            >
              <div className="space-y-1.5 max-w-3xl">
                <div className="flex items-center gap-2 flex-wrap">
                  {getSeverityBadge(item.severity)}
                  <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wide">
                    Category: {item.category}
                  </span>
                  <span className="text-[11px] text-emerald-700 font-bold bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                    Impact: {item.impact}
                  </span>
                </div>
                <h3 className={`font-bold text-sm ${item.resolved ? 'line-through text-slate-400' : 'text-slate-900'}`}>
                  {item.title}
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {item.evidence || item.description}
                </p>
                {!item.resolved && item.recommendation && (
                  <p className="text-xs text-slate-700 leading-relaxed"><strong>Recommended work:</strong> {item.recommendation}</p>
                )}
              </div>

              {(item.requestedAt || item.lifecycleHistory?.length) ? (
                <details className="text-xs text-slate-600 max-w-md">
                  <summary className="cursor-pointer font-semibold">{item.status === 'REVERIFYING' ? 'Verification pending' : item.requestedAt && !item.resolved ? 'Action requested' : 'Evidence history'}</summary>
                  <div className="mt-2 space-y-1.5">
                    {item.lifecycleHistory?.map((event, index) => (
                      <div key={index} className="border-l-2 border-slate-200 pl-2">
                        <div className="font-semibold">{event.status.replaceAll('_', ' ')}</div>
                        <div>{new Date(event.timestamp).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST</div>
                        <div>{event.evidence}</div>
                      </div>
                    ))}
                  </div>
                </details>
              ) : null}

              {/* Action */}
              <div className="flex flex-wrap items-center gap-2 flex-shrink-0">
                {!item.resolved && companyId && onNavigate && getAuditActionDestination(item.id, companyId) && (
                  <button onClick={() => openRemediationWorkspace(item)} disabled={isScanning || !!fixingItemId}
                    className="text-xs font-bold text-indigo-700 border rounded-xl px-3 py-2 disabled:opacity-50">
                    {item.actionText || 'Open workspace tool'} <ArrowRight className="w-3 h-3 inline" />
                  </button>
                )}
                {item.resolved ? (
                  <span className="flex items-center gap-1.5 text-xs text-emerald-700 font-bold bg-emerald-50 border border-emerald-200 px-3 py-1.5 rounded-xl">
                    <Check className="w-3.5 h-3.5" /> Resolved in audit
                  </span>
                ) : item.status === 'REVERIFYING' ? (
                  <button onClick={handleRescan} disabled={isScanning || !!fixingItemId || !companyId}
                    className="text-xs font-bold text-indigo-700 border rounded-xl px-3 py-2 disabled:opacity-50">
                    Verify again
                  </button>
                ) : (
                  <button
                    onClick={() => handleFix(item)}
                    disabled={!!fixingItemId || isScanning || !companyId}
                    className="flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold px-4 py-2.5 rounded-2xl transition shadow-xs disabled:opacity-50"
                  >
                    {fixingItemId === item.id ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    <span>{fixingItemId === item.id ? 'Requesting...' : item.requestedAt ? 'Request again' : 'Record action request'}</span>
                    <ArrowRight className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
