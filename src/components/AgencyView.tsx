import React, { useState } from 'react';
import {
  Building,
  TrendingUp,
  Globe,
  ExternalLink,
  Plus,
  ArrowUpRight,
  Sparkles,
  MapPin,
  Settings,
  ChevronRight,
  ShieldCheck,
  X,
  Building2,
  Check,
  CheckCircle2,
} from 'lucide-react';
import { BusinessProfile, CompanyRecord } from '../types';

interface AgencyViewProps {
  business: BusinessProfile;
  onNavigate?: (tab: any) => void;
  companies?: CompanyRecord[];
  activeCompanyId?: string;
  onSelectCompany?: (companyId: string) => void;
  onOpenCreateCompany?: () => void;
}

export const AgencyView: React.FC<AgencyViewProps> = ({
  business,
  onNavigate = (_tab: any) => {},
  companies = [],
  activeCompanyId,
  onSelectCompany,
  onOpenCreateCompany,
}) => {
  const [activeTab, setActiveTab] = useState<'branches' | 'whitelabel'>('branches');

  const totalBranchesCount = companies.length;

  return (
    <div className="space-y-6 pb-12">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-slate-900 flex items-center gap-2">
            <Building className="w-7 h-7 text-indigo-600" />
            Agency & Multi-Branch Command Center
          </h1>
          <p className="text-slate-500 text-xs sm:text-sm mt-0.5">
            Centralized governance for client workspaces, agency white-label portals, and cross-location growth analytics.
          </p>
        </div>

        {/* Tab Switcher */}
        <div className="flex items-center bg-slate-100 p-1 rounded-2xl border border-slate-200">
          <button
            onClick={() => setActiveTab('branches')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${
              activeTab === 'branches' ? 'bg-white text-indigo-600 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Workspaces ({totalBranchesCount})
          </button>
          <button
            onClick={() => setActiveTab('whitelabel')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${
              activeTab === 'whitelabel' ? 'bg-white text-indigo-600 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            White-Label Settings
          </button>
        </div>
      </div>

      {/* Aggregate Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
          <div className="text-xs font-medium text-slate-500">Total Workspaces</div>
          <div className="text-2xl font-black text-slate-900 mt-1">{totalBranchesCount}</div>
          <div className="text-[11px] text-slate-500 font-semibold mt-1">
            {companies.length} Database Tenants
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
          <div className="text-xs font-medium text-slate-500">Active Session</div>
          <div className="text-xl font-bold text-slate-900 mt-1 truncate">{business.name || 'Workspace'}</div>
          <div className="text-[11px] text-indigo-600 font-semibold mt-1 truncate">{business.city || 'Local Area'}</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
          <div className="text-xs font-medium text-slate-500">Isolation Mode</div>
          <div className="text-2xl font-black text-emerald-600 mt-1">STRICT</div>
          <div className="text-[11px] text-emerald-700 font-semibold mt-1">Tenant-Scoped DB</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
          <div className="text-xs font-medium text-slate-500">White-Label Status</div>
          <div className="text-2xl font-black text-slate-500 mt-1">NOT ENABLED</div>
          <div className="text-[11px] text-slate-500 font-semibold mt-1">Portal rebranding pending</div>
        </div>
      </div>

      {activeTab === 'branches' && (
        <div className="space-y-6">
          {/* Registered Database Workspaces */}
          {companies.length > 0 && (
            <div className="bg-gradient-to-r from-indigo-900 via-slate-900 to-slate-900 border border-indigo-500/20 text-white rounded-3xl p-6 shadow-sm space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-indigo-300">
                      MySQL Database Workspaces
                    </span>
                    <span className="px-2 py-0.5 bg-indigo-500/30 text-indigo-200 text-[10px] font-black rounded-full border border-indigo-400/30">
                      {companies.length} Active
                    </span>
                  </div>
                  <h3 className="text-base font-bold text-white mt-1">Multi-Client Tenant Accounts</h3>
                  <p className="text-xs text-slate-300">
                    Switch between customer workspaces instantly. Data, leads, keywords, and review channels remain completely isolated.
                  </p>
                </div>
                {onOpenCreateCompany && (
                  <button
                    onClick={onOpenCreateCompany}
                    className="flex items-center gap-1.5 px-4 py-2 bg-indigo-500 hover:bg-indigo-600 text-white text-xs font-bold rounded-xl transition shadow-sm flex-shrink-0"
                  >
                    <Plus className="w-4 h-4" /> Register New Client
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 pt-2">
                {companies.map((c) => {
                  const isCurrent = c.id === activeCompanyId;
                  return (
                    <div
                      key={c.id}
                      className={`p-4 rounded-2xl border transition flex flex-col justify-between ${
                        isCurrent
                          ? 'bg-white/10 border-indigo-400/60 shadow-inner ring-1 ring-indigo-400/40'
                          : 'bg-slate-800/60 border-slate-700/60 hover:bg-slate-800'
                      }`}
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <div className="font-bold text-sm text-white truncate">{c.name}</div>
                          {isCurrent ? (
                            <span className="px-2 py-0.5 bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[10px] font-black rounded-full flex-shrink-0">
                              CURRENT
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 bg-slate-700 text-slate-300 text-[10px] font-semibold rounded-full flex-shrink-0">
                              {c.city}
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-300 mt-1 flex items-center gap-1">
                          <MapPin className="w-3.5 h-3.5 text-indigo-400 flex-shrink-0" />
                          <span className="truncate">{c.city} • {c.category}</span>
                        </div>
                      </div>

                      <div className="mt-4 pt-3 border-t border-slate-700/50 flex items-center justify-between">
                        <span className="text-[11px] text-slate-400">
                          Score: <strong className="text-white">{c.score !== null && c.score !== undefined ? `${c.score}/100` : 'N/A'}</strong>
                        </span>
                        {!isCurrent && onSelectCompany ? (
                          <button
                            onClick={() => onSelectCompany(c.id)}
                            className="text-xs font-bold text-indigo-300 hover:text-white bg-indigo-600/40 hover:bg-indigo-600 px-2.5 py-1 rounded-lg transition"
                          >
                            Switch Workspace →
                          </button>
                        ) : (
                          <span className="text-[11px] text-emerald-400 font-bold flex items-center gap-1">
                            <Check className="w-3.5 h-3.5" /> Active Session
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-3xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-slate-900">Branches & Additional Locations</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {companies.length === 0
                  ? 'No saved workspaces found yet. Create a workspace to track a business or branch.'
                  : 'Create a dedicated workspace for each physical branch or client location so leads, reviews, and credentials stay isolated and persisted.'}
              </p>
            </div>
            {onOpenCreateCompany && (
              <button
                onClick={onOpenCreateCompany}
                className="flex items-center gap-1.5 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold transition shadow-xs shrink-0"
              >
                <Plus className="w-4 h-4" /> Add Branch / Workspace
              </button>
            )}
          </div>
        </div>
      )}

      {activeTab === 'whitelabel' && (
        <div className="bg-white border border-slate-200 rounded-3xl p-6 shadow-xs space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Globe className="w-5 h-5 text-indigo-600" />
                White-Label Agency Branding
              </h2>
              <p className="text-xs text-slate-500 mt-0.5 max-w-2xl">
                Server-backed dashboard rebranding and automatic agency portal SSL provisioning are not yet configured in this deployment.
              </p>
            </div>
            <span className="px-3 py-1 bg-slate-100 text-slate-700 text-xs font-bold rounded-full border border-slate-200 shrink-0">
              Unavailable
            </span>
          </div>

          <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-700">
            <div>
              <div className="font-bold text-slate-900">Need a custom domain for a business storefront?</div>
              <div className="mt-0.5 text-slate-600">
                Manage and verify per-workspace storefront domains with live DNS checks inside Website Builder.
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('website')}
              className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold transition shrink-0 flex items-center gap-1.5"
            >
              Open Website Builder <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
