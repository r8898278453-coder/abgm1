import React, { useState } from 'react';
import {
  TrendingUp,
  MapPin,
  Sparkles,
  ArrowUp,
  ArrowDown,
  Minus,
  Search,
  Plus,
  Compass,
  Trash2,
  RefreshCw,
  CheckCircle2,
  ShieldCheck,
  AlertCircle,
  Users2,
  ExternalLink,
  Layers,
  Globe,
  Info,
} from 'lucide-react';
import { KeywordRank } from '../types';
import { DataStatusBadge } from './DataStatusBadge';

interface LocalSeoViewProps {
  keywords: KeywordRank[];
  onAddKeyword?: (kw: string) => Promise<string> | string;
  onDeleteKeyword?: (id: string) => Promise<void> | void;
  onRefreshAll?: () => Promise<string> | string;
  onScanSingle?: (kw: string) => Promise<string> | string;
  onAddCompetitor?: (comp: { name: string }) => Promise<void> | void;
  city?: string;
  category?: string;
  isScanning?: boolean;
}

const GRID_LABELS = ['NW', 'N', 'NE', 'W', 'Center', 'E', 'SW', 'S', 'SE'];

function isObserved(status?: string) {
  return status === 'LIVE' || status === 'VERIFIED';
}

export function observedPosition(position: number | null | undefined, status?: string): number | null {
  return isObserved(status) && typeof position === 'number' && Number.isSafeInteger(position) && position > 0 ? position : null;
}

export function centerRank(keyword: KeywordRank): number | null {
  const nodes = keyword.observations?.filter((o) => o.gridIndex === 4) || [];
  if (nodes.length !== 1) return null;
  const node = nodes[0];
  if (!keyword.targetPlaceId || node.targetPlaceId !== keyword.targetPlaceId) return null;
  return observedPosition(node.position, node.status);
}

export const LocalSeoView: React.FC<LocalSeoViewProps> = ({
  keywords = [],
  onAddKeyword,
  onDeleteKeyword,
  onRefreshAll,
  onScanSingle,
  onAddCompetitor,
  city = 'Thane',
  category = 'IT Services & Web Development',
  isScanning = false,
}) => {
  const [newKw, setNewKw] = useState('');
  const [selectedKwId, setSelectedKwId] = useState<string | null>(null);
  const [isRefreshingAll, setIsRefreshingAll] = useState(false);
  const [activeScanningKw, setActiveScanningKw] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [statusError, setStatusError] = useState(false);

  const selectedKw = keywords.length > 0 ? keywords.find((k) => k.id === selectedKwId) || keywords[0] : null;

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newKw.trim() || isScanning) return;
    const target = newKw.trim();
    setStatusError(false);
    setStatusMessage(null);
    setActiveScanningKw(target);
    try {
      if (onAddKeyword) {
        const message = await onAddKeyword(target);
        setNewKw('');
        setStatusMessage(message);
      }
    } catch (err: any) {
      setStatusError(true);
      setStatusMessage(err?.message || 'Scan request failed.');
    } finally {
      setActiveScanningKw(null);
    }
  };

  const handleRefreshAllClick = async () => {
    if (isRefreshingAll || keywords.length === 0) return;
    setStatusError(false);
    setStatusMessage(null);
    setIsRefreshingAll(true);
    try {
      if (onRefreshAll) {
        setStatusMessage(await onRefreshAll());
      }
    } catch (err: any) {
      setStatusError(true);
      setStatusMessage(err?.message || 'Refresh request failed.');
    } finally {
      setIsRefreshingAll(false);
    }
  };

  const handleRescanSingle = async (kwText: string) => {
    if (activeScanningKw || isRefreshingAll) return;
    setStatusError(false);
    setStatusMessage(null);
    setActiveScanningKw(kwText);
    try {
      if (onScanSingle) {
        setStatusMessage(await onScanSingle(kwText));
      }
    } catch (err: any) {
      setStatusError(true);
      setStatusMessage(err?.message || 'Scan request failed.');
    } finally {
      setActiveScanningKw(null);
    }
  };

  const suggestions = [
    `custom website development in ${city}`,
    `mobile app developer near me`,
    `best ${category.toLowerCase().slice(0, 20)} agency`,
    `google 3-pack local seo services`,
  ];

  const getClassificationBadge = (classification?: string) => {
    return <DataStatusBadge status={classification || 'UNAVAILABLE'} />;
  };

  // Missing nodes are not observations. Never infer coordinates or ranks from legacy data.
  const observationsList = GRID_LABELS.map((label, idx) => {
    const obs = selectedKw?.observations?.find((o) => o.gridIndex === idx);
    return {
      gridIndex: idx,
      label: obs?.gridLabel || label,
      lat: obs?.latitude ?? null,
      lng: obs?.longitude ?? null,
      position: selectedKw?.targetPlaceId && obs?.targetPlaceId === selectedKw.targetPlaceId
        ? observedPosition(obs?.position, obs?.status) : null,
      status: selectedKw?.targetPlaceId && obs?.targetPlaceId === selectedKw.targetPlaceId
        ? obs.status : obs?.status === 'FAILED' ? 'FAILED' : 'UNAVAILABLE',
      evidence: obs?.sourceEvidence,
    };
  });

  const [deletingKeywordId, setDeletingKeywordId] = useState<string | null>(null);
  const handleDelete = async (id: string) => {
    if (!onDeleteKeyword || deletingKeywordId || activeScanningKw || isRefreshingAll) return;
    setDeletingKeywordId(id);
    setStatusError(false);
    setStatusMessage(null);
    try {
      await onDeleteKeyword(id);
      setStatusMessage('Keyword removed from tracking. Historical observations retained.');
    } catch (err: any) {
      setStatusError(true);
      setStatusMessage(err?.message || 'Keyword deletion failed.');
    } finally {
      setDeletingKeywordId(null);
    }
  };

  const handleTrack = async (name: string) => {
    setStatusError(false);
    try {
      await onAddCompetitor?.({ name });
      setStatusMessage('Competitor saved as a manual entry. Refresh it to verify identity and metrics.');
    } catch (err: any) {
      setStatusError(true);
      setStatusMessage(err?.message || 'Competitor was not saved.');
    }
  };

  return (
    <div className="space-y-6 pb-12">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-slate-900 flex items-center gap-2">
            <Compass className="w-7 h-7 text-indigo-600" />
            Local SEO 3x3 Geo-Rank Radar
          </h1>
          <p className="text-slate-500 text-xs sm:text-sm mt-0.5">
            Provider-based 9-node Google Maps rank tracking across physical coordinates for {city}.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={handleRefreshAllClick}
            disabled={isRefreshingAll || Boolean(activeScanningKw) || keywords.length === 0}
            className="px-3.5 py-2 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 transition flex items-center gap-2 shadow-2xs disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-slate-500 ${isRefreshingAll ? 'animate-spin text-indigo-600' : ''}`} />
            {isRefreshingAll ? 'Scanning Grid...' : 'Refresh All Rankings'}
          </button>
        </div>
      </div>

      {/* Live Status Toast Banner */}
      {statusMessage && (
        <div className={`border rounded-2xl p-3.5 text-xs flex items-center gap-2.5 shadow-2xs ${statusError ? 'bg-rose-50 border-rose-200 text-rose-800' : 'bg-slate-50 border-slate-200 text-slate-800'}`}>
          <Info className="w-4 h-4 flex-shrink-0" />
          <span className="font-semibold">{statusMessage}</span>
        </div>
      )}

      {/* Provider Status Notice */}
      {selectedKw?.dataClassification === 'UNAVAILABLE' && (
        <div className="bg-amber-50/90 border border-amber-200 rounded-3xl p-5 shadow-sm flex items-start gap-3.5">
          <AlertCircle className="w-5 h-5 text-amber-600 flex-shrink-0 mt-0.5" />
          <div className="space-y-1 text-xs">
            <div className="font-bold text-amber-900 flex items-center gap-2">
              <span>Verified Rank Measurement Unavailable</span>
              <DataStatusBadge status="UNAVAILABLE" />
            </div>
            <p className="text-amber-800 leading-relaxed">
              {selectedKw.evidenceNotes || 'A tracked Google Place ID and configured ranking provider are required for verified measurements.'}
            </p>
          </div>
        </div>
      )}

      {/* Add Keyword Card */}
      <div className="bg-white border border-slate-200 rounded-3xl p-5 shadow-sm space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider flex items-center gap-1.5">
            <Plus className="w-3.5 h-3.5 text-indigo-600" /> Track & Scan New Local Keyword
          </h3>
          <span className="text-[11px] text-slate-400">Scans 9 physical coordinates across {city}</span>
        </div>

        <form onSubmit={handleAddSubmit} className="flex gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
            <input
              type="text"
              value={newKw}
              onChange={(e) => setNewKw(e.target.value)}
              placeholder="e.g. website development in thane, mobile app company near me"
              className="w-full pl-9 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 focus:outline-none focus:border-indigo-500 font-medium"
            />
          </div>
          <button
            type="submit"
            disabled={!newKw.trim() || Boolean(activeScanningKw) || isRefreshingAll}
            className="px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 text-white text-xs font-bold rounded-xl transition flex items-center gap-1.5 shadow-xs"
          >
            {activeScanningKw ? (
              <>
                <RefreshCw className="w-3.5 h-3.5 animate-spin" /> Scanning Grid...
              </>
            ) : (
              <>
                <Plus className="w-3.5 h-3.5" /> Scan 3x3 Grid
              </>
            )}
          </button>
        </form>

        {/* Quick Suggestions */}
        <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[11px]">
          <span className="text-slate-400 font-medium">Quick suggestions:</span>
          {suggestions.map((sug, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => setNewKw(sug)}
              className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg transition"
            >
              + {sug}
            </button>
          ))}
        </div>
      </div>

      {/* Interactive 3x3 Geo-Rank Grid & SERP Competitors */}
      {selectedKw ? (
        <div className="bg-white border border-slate-200 rounded-3xl p-6 shadow-sm space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-slate-100">
            <div>
              <div className="flex items-center gap-2 mb-1 flex-wrap">
                <span className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                  Inspecting Keyword:
                </span>
                {getClassificationBadge(selectedKw.dataClassification)}
                {selectedKw.provider && (
                  <span className="text-[10px] font-mono bg-slate-100 text-slate-700 px-2 py-0.5 rounded border border-slate-200">
                    Provider: {selectedKw.provider}
                  </span>
                )}
                {selectedKw.lastScannedAt && (
                  <span className="text-[10px] text-slate-400">
                    Scanned {new Date(selectedKw.lastScannedAt).toLocaleString()}
                  </span>
                )}
              </div>
              <h2 className="text-lg font-black text-indigo-900">
                "{selectedKw.keyword}"
              </h2>
            </div>
            <div className="flex items-center gap-3">
              <div className="text-right">
                <div className="text-[10px] text-slate-400 uppercase font-semibold">Center Position</div>
                <div className="text-base font-black text-slate-900">
                  {centerRank(selectedKw) !== null ? `#${centerRank(selectedKw)}` : <span className="text-slate-400 font-normal">Not verified</span>}
                </div>
              </div>
              <button
                onClick={() => handleRescanSingle(selectedKw.keyword)}
                disabled={Boolean(activeScanningKw) || isRefreshingAll}
                className="p-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl transition text-xs font-semibold flex items-center gap-1.5"
                title="Rescan 3x3 grid for this keyword"
              >
                <RefreshCw className={`w-4 h-4 ${activeScanningKw === selectedKw.keyword ? 'animate-spin text-indigo-600' : ''}`} />
                <span className="hidden sm:inline">Rescan</span>
              </button>
            </div>
          </div>

          {/* 3x3 Geographic Grid Matrix (9 Real Coordinates) */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-900 uppercase tracking-wider">
                <Layers className="w-4 h-4 text-indigo-600" />
                <span>3x3 Geographic Radius Matrix (9 Points • 3.5 km Radius)</span>
              </div>
              <span className="text-[11px] text-slate-400">Centered at {city}</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {observationsList.map((obs) => {
                const isCenter = obs.gridIndex === 4;
                const isRanked = typeof obs.position === 'number' && obs.position > 0;
                const isTop3 = isRanked && (obs.position as number) <= 3;
                const isTop10 = isRanked && (obs.position as number) <= 10;

                return (
                  <div
                    key={obs.gridIndex}
                    className={`border rounded-2xl p-3.5 transition flex flex-col justify-between ${
                      isCenter
                        ? 'bg-indigo-50/50 border-indigo-200 shadow-2xs'
                        : 'bg-slate-50 border-slate-200'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-1">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className={`w-4 h-4 rounded-full text-[10px] font-black flex items-center justify-center ${
                            isCenter ? 'bg-indigo-600 text-white' : 'bg-slate-200 text-slate-700'
                          }`}>
                            {obs.gridIndex + 1}
                          </span>
                          <span className="text-[11px] font-bold text-slate-800 truncate">{obs.label}</span>
                        </div>
                        <div className="text-[10px] font-mono text-slate-400 mt-1 flex items-center gap-1">
                          <Globe className="w-3 h-3 text-slate-400 flex-shrink-0" />
                          <span>{typeof obs.lat === 'number' && Number.isFinite(obs.lat) && typeof obs.lng === 'number' && Number.isFinite(obs.lng) ? `${obs.lat.toFixed(4)}°, ${obs.lng.toFixed(4)}°` : 'No measured coordinates'}</span>
                        </div>
                      </div>

                      <div className="text-right flex-shrink-0">
                        {isRanked ? (
                          <div className={`text-xl font-black ${isTop3 ? 'text-emerald-600' : isTop10 ? 'text-amber-600' : 'text-slate-700'}`}>
                            #{obs.position}
                          </div>
                        ) : (
                          <div className="text-xs font-semibold text-slate-400 mt-1">
                            {isObserved(obs.status) ? 'Not found' : obs.status === 'FAILED' ? 'Failed' : 'N/A'}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="mt-2.5 pt-2 border-t border-slate-200/60 flex items-center justify-between text-[10px]">
                      <span className="text-slate-400 font-medium">
                        {isCenter ? 'Center Origin' : `Grid Node #${obs.gridIndex + 1}`}
                      </span>
                      {isRanked ? (
                        <span className={`px-2 py-0.5 rounded-full font-bold text-[9px] ${
                          isTop3 ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                        }`}>
                          {isTop3 ? 'Top 3 Maps' : `Position #${obs.position}`}
                        </span>
                      ) : (
                        <span className="text-slate-400 italic">
                          {isObserved(obs.status) ? 'Not in returned listings' : obs.status === 'FAILED' ? 'Scan failed' : 'No verified observation'}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Real SERP Competitors Discovered */}
          {selectedKw.topCompetitors && selectedKw.topCompetitors.length > 0 && (
            <div className="pt-3 border-t border-slate-100 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-900 uppercase tracking-wider flex items-center gap-1.5">
                  <Users2 className="w-3.5 h-3.5 text-indigo-600" /> Discovered SERP Competitors on Google Maps
                </span>
                <span className="text-[11px] text-slate-400">{selectedKw.topCompetitors.length} local listings</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {selectedKw.topCompetitors.map((comp, cIdx) => (
                  <div key={cIdx} className="bg-slate-50 border border-slate-200 rounded-xl p-3 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="w-4 h-4 rounded-full bg-slate-200 text-slate-800 text-[10px] font-black flex items-center justify-center">
                          {Number.isSafeInteger(comp.position) && comp.position > 0 ? comp.position : '—'}
                        </span>
                        <h4 className="text-xs font-bold text-slate-900 truncate">{comp.name}</h4>
                      </div>
                      <div className="flex items-center gap-2 mt-0.5 text-[11px] text-slate-500">
                        <span>⭐ {comp.rating ?? 'N/A'}</span>
                        <span>•</span>
                        <span>{comp.reviewsCount == null ? 'Reviews unavailable' : `${comp.reviewsCount} reviews`}</span>
                      </div>
                    </div>
                    {onAddCompetitor && (
                      <button
                        onClick={() => handleTrack(comp.name)}
                        className="px-2 py-1 bg-white hover:bg-indigo-50 text-indigo-700 border border-indigo-200 rounded-lg text-[10px] font-bold whitespace-nowrap transition"
                      >
                        + Track
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-3xl p-8 shadow-sm text-center">
          <Compass className="w-10 h-10 text-slate-300 mx-auto mb-2" />
          <h3 className="font-bold text-slate-800 text-sm">No Keyword Selected</h3>
          <p className="text-xs text-slate-500 mt-1">Add or choose a target keyword above to inspect local 3x3 Google Maps rankings.</p>
        </div>
      )}

      {/* Keywords Performance Table */}
      <div className="bg-white border border-slate-200 rounded-3xl p-6 shadow-sm space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wider">
            Tracked Local Keywords ({keywords.length})
          </h3>
          <span className="text-xs text-slate-400 font-medium">Historical Observations Persisted</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-600 uppercase text-[10px] tracking-wider border-b border-slate-200 font-bold">
              <tr>
                <th className="p-3">Target Keyword</th>
                <th className="p-3">Center Rank</th>
                <th className="p-3">Data Truth</th>
                <th className="p-3">Trend</th>
                <th className="p-3">Search Vol</th>
                <th className="p-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {keywords.map((kw) => {
                const diff = centerRank(kw) !== null && typeof kw.diff === 'number' && Number.isFinite(kw.diff) ? kw.diff : null;
                const isSelected = selectedKw?.id === kw.id;
                return (
                  <tr
                    key={kw.id}
                    className={`hover:bg-slate-50 transition cursor-pointer ${
                      isSelected ? 'bg-indigo-50/60 font-semibold' : ''
                    }`}
                    onClick={() => setSelectedKwId(kw.id)}
                  >
                    <td className="p-3 font-bold text-slate-900">
                      {kw.keyword}
                    </td>
                    <td className="p-3 font-black text-slate-900">
                      {centerRank(kw) !== null ? `#${centerRank(kw)}` : <span className="text-slate-400 font-normal">--</span>}
                    </td>
                    <td className="p-3">
                      {getClassificationBadge(kw.dataClassification)}
                    </td>
                    <td className="p-3">
                      {diff === null ? <span className="text-slate-400">No baseline</span> : diff > 0 ? (
                        <span className="text-emerald-700 flex items-center gap-1 font-bold">
                          <ArrowUp className="w-3 h-3" /> +{diff} spots
                        </span>
                      ) : diff < 0 ? (
                        <span className="text-rose-700 flex items-center gap-1 font-bold">
                          <ArrowDown className="w-3 h-3" /> {diff} spots
                        </span>
                      ) : (
                        <span className="text-slate-500 flex items-center gap-1 font-medium">
                          <Minus className="w-3 h-3" /> Steady
                        </span>
                      )}
                    </td>
                    <td className="p-3 text-slate-500">{kw.searchVolume || '--'}</td>
                    <td className="p-3 text-right">
                      <div className="flex items-center justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
                        <button
                          onClick={() => handleRescanSingle(kw.keyword)}
                          disabled={Boolean(activeScanningKw) || isRefreshingAll}
                          title="Rescan on Google SERP"
                          className="p-1 text-slate-500 hover:text-indigo-600 rounded-lg transition"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${activeScanningKw === kw.keyword ? 'animate-spin text-indigo-600' : ''}`} />
                        </button>
                        <button
                          onClick={() => setSelectedKwId(kw.id)}
                          className={`px-2.5 py-1 rounded-xl text-xs font-bold transition ${
                            isSelected ? 'bg-indigo-600 text-white shadow-xs' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                          }`}
                        >
                          {isSelected ? 'Viewing' : 'Inspect'}
                        </button>
                        {onDeleteKeyword && (
                          <button
                            onClick={() => handleDelete(kw.id)}
                            disabled={Boolean(deletingKeywordId) || Boolean(activeScanningKw) || isRefreshingAll}
                            title="Delete tracker"
                            className="p-1 text-slate-400 hover:text-rose-600 rounded-lg transition"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};


