import {hasAutonomousProviderVerification} from '../../shared/autonomousEvidence';
import {MessageDispatchStatus} from './MessageDispatchStatus';
import {validateScopedCollection} from '../../shared/scopedCollection';
import React, { useState, useEffect,useRef } from 'react';
import {
  Cpu,
  Zap,
  ShieldCheck,
  CheckCircle2,
  Clock,
  Settings,
  AlertTriangle,
  Play,
  RotateCw,
  Sparkles,
  ArrowRight,
  ShieldAlert,
  Send,
  ThumbsUp,
  XCircle,
  Activity,
  FileText,
  Lock,
  ExternalLink,
} from 'lucide-react';
import { AutonomousAction, AutonomousRecommendation, AutonomousAuditLog } from '../types';
import { apiRequest } from '../services/authService';

export interface ApprovalRules {
  googlePosts: 'approval' | 'auto';
  reviewReplies: 'approval' | 'auto';
  socialPosts: 'approval' | 'auto';
  promotionalOffers: 'approval' | 'auto';
  profileEdits: 'approval' | 'auto';
  analyticsReports: 'approval' | 'auto';
}

interface AutonomousEngineViewProps {
  actions: AutonomousAction[];
  isAutopilotOn: boolean;
  setIsAutopilotOn: (on: boolean) => void;
  isEmergencyPaused: boolean;
  setIsEmergencyPaused: (paused: boolean) => void;
  approvalSettings?: ApprovalRules;
  onUpdateApprovalSettings?: (settings: ApprovalRules) => void;
  companyId?: string;
}

const DEFAULT_SETTINGS: ApprovalRules = {
  googlePosts: 'approval',
  reviewReplies: 'approval',
  socialPosts: 'approval',
  promotionalOffers: 'approval',
  profileEdits: 'approval',
  analyticsReports: 'auto',
};

export const AutonomousEngineView: React.FC<AutonomousEngineViewProps> = ({
  actions: initialActions,
  isAutopilotOn,
  setIsAutopilotOn,
  isEmergencyPaused,
  setIsEmergencyPaused,
  approvalSettings: propSettings,
  onUpdateApprovalSettings,
  companyId,
}) => {
  const mounted=useRef(true),readRequest=useRef<AbortController|null>(null),operation=useRef<AbortController|null>(null);
  const [ready,setReady]=useState(false),[executingId,setExecutingId]=useState<string|null>(null);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;readRequest.current?.abort();operation.current?.abort();};},[]);
  const [localSettings, setLocalSettings] = useState<ApprovalRules>(propSettings || DEFAULT_SETTINGS);
  const [actions, setActions] = useState<AutonomousAction[]>([]);
  const [recommendations, setRecommendations] = useState<AutonomousRecommendation[]>([]);
  const [auditLogs, setAuditLogs] = useState<AutonomousAuditLog[]>([]);
  const [isRunningCycle, setIsRunningCycle] = useState(false);
  const [isTogglingAutopilot, setIsTogglingAutopilot] = useState(false);
  const [isTogglingEmergency, setIsTogglingEmergency] = useState(false);
  const [activeTab, setActiveTab] = useState<'actions' | 'recommendations' | 'audit'>('actions');
  const [statusNotice, setStatusNotice] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);

  const approvalSettings = propSettings || localSettings;

  const fetchAutonomousData=async()=>{
    readRequest.current?.abort();const controller=new AbortController();readRequest.current=controller;setReady(false);setActions([]);setRecommendations([]);setAuditLogs([]);
    if(!companyId)return;
    const suffix=`?companyId=${encodeURIComponent(companyId)}`;
    try{
      const [a,r,l,status]=await Promise.all([apiRequest<any>(`/api/autonomous/actions${suffix}`,{signal:controller.signal}),apiRequest<any>(`/api/autonomous/recommendations${suffix}`,{signal:controller.signal}),apiRequest<any>(`/api/autonomous/audit-logs${suffix}`,{signal:controller.signal}),apiRequest<any>(`/api/autonomous/status${suffix}`,{signal:controller.signal})]);
      if(controller.signal.aborted||!mounted.current)return;
      const rows=validateScopedCollection(a,'actions',companyId),recs=validateScopedCollection(r,'recommendations',companyId),logs=validateScopedCollection(l,'logs',companyId);
      if(status.success!==true||status.companyId!==companyId||typeof status.autopilotEnabled!=='boolean'||typeof status.globalEmergencyStop!=='boolean')throw new Error();
      setActions(rows);setRecommendations(recs);setAuditLogs(logs);setIsAutopilotOn(status.autopilotEnabled);setIsEmergencyPaused(status.globalEmergencyStop);setReady(true);
    }catch{if(!controller.signal.aborted&&mounted.current)setStatusNotice({type:'error',message:'Autonomous state unavailable. Reload before changing controls or executing work.'});}
  };
  useEffect(()=>{void fetchAutonomousData();return()=>readRequest.current?.abort();},[companyId]);
  const begin=()=>{if(!ready||operation.current)return null;const controller=new AbortController();operation.current=controller;return controller;};

  const handleToggleAutopilot = async () => {
    const controller=begin();if(!controller)return;
    setIsTogglingAutopilot(true);
    const targetState = !isAutopilotOn;
    try {
      const data = await apiRequest<{ success: boolean; companyId?:string;autopilotEnabled?: boolean; error?: string }>('/api/autonomous/kill-switch', {
        method: 'POST',signal:controller.signal,
        body: JSON.stringify({
          companyId,
          autopilotEnabled: targetState,
        }),
      });
      if(controller.signal.aborted)return;
      if (data.success===true&&data.companyId===companyId&&data.autopilotEnabled===targetState) {
        setIsAutopilotOn(targetState);
        setStatusNotice({
          type: 'success',
          message: `Autopilot preference ${targetState ? 'enabled' : 'paused'}. Execution still requires eligible work, current approvals and channel permission.`,
        });
      } else {
        setReady(false);setStatusNotice({
          type: 'error',
          message: data.error || 'Failed to update Autopilot setting on backend.',
        });
      }
    } catch (err: any) {
      if(controller.signal.aborted)return;
      setReady(false);setStatusNotice({
        type: 'error',
        message: err?.message || 'Network error updating Autopilot state.',
      });
    } finally {
      operation.current=null;
      if(controller.signal.aborted)return;
      setIsTogglingAutopilot(false);
      setTimeout(() => setStatusNotice(null), 5000);
    }
  };

  const handleToggleEmergencyStop = async () => {
    const controller=begin();if(!controller)return;
    setIsTogglingEmergency(true);
    const targetState = !isEmergencyPaused;
    try {
      const data = await apiRequest<{ success: boolean; companyId?:string;globalEmergencyStop?: boolean; error?: string }>('/api/autonomous/kill-switch', {
        method: 'POST',signal:controller.signal,
        body: JSON.stringify({
          companyId,
          emergencyStop: targetState,
        }),
      });
      if(controller.signal.aborted)return;
      if (data.success===true&&data.companyId===companyId&&data.globalEmergencyStop===targetState) {
        setIsEmergencyPaused(targetState);
        setStatusNotice({
          type: targetState ? 'error' : 'success',
          message: targetState
            ? 'EMERGENCY KILL SWITCH ENGAGED on authoritative backend.'
            : 'Emergency Stop disengaged. Eligible work can start again; review previously blocked jobs.',
        });
      } else {
        setReady(false);setStatusNotice({
          type: 'error',
          message: data.error || 'Failed to toggle Emergency Stop on backend.',
        });
      }
    } catch (err: any) {
      if(controller.signal.aborted)return;
      setReady(false);setStatusNotice({
        type: 'error',
        message: err?.message || 'Network error updating Emergency Stop.',
      });
    } finally {
      operation.current=null;
      if(controller.signal.aborted)return;
      setIsTogglingEmergency(false);
      setTimeout(() => setStatusNotice(null), 5000);
    }
  };

  const toggleSetting = (key: keyof ApprovalRules) => {
    if(!ready||operation.current)return;
    const updated: ApprovalRules = {
      ...approvalSettings,
      [key]: approvalSettings[key] === 'auto' ? 'approval' : 'auto',
    };
    setLocalSettings(updated);
    onUpdateApprovalSettings?.(updated);
  };

  const handleRunCycle = async () => {
    const controller=begin();if(!controller)return;
    setIsRunningCycle(true);
    try {
      const data = await apiRequest<{ success: boolean; result?: any; error?: string }>('/api/autonomous/run-cycle', {
        method: 'POST',signal:controller.signal,
        body: JSON.stringify({ companyId }),
      });
      if (data.success && data.result) {
        setStatusNotice({
          type: 'success',
          message: data.result.message || 'Observation response received. Inspect recorded actions; no provider effect is inferred.',
        });
        await fetchAutonomousData();
      } else {
        setStatusNotice({
          type: 'error',
          message: data.error || data.result?.message || 'Failed to complete autonomous cycle.',
        });
      }
    } catch (err: any) {
      if(controller.signal.aborted)return;
      setStatusNotice({ type: 'error', message: err?.message || 'Network error running autonomous cycle.' });
    } finally {
      operation.current=null;
      if(controller.signal.aborted)return;
      setIsRunningCycle(false);
      setTimeout(() => setStatusNotice(null), 6000);
    }
  };

  const handleApproveAndExecute = async (actionId: string) => {
    const controller=begin();if(!controller)return;
    try {
      // Step 1: Approve
      setExecutingId(actionId);
      const approval=await apiRequest<{success:boolean;action?:{id:string;company_id:string;approval_status:string}}>(`/api/autonomous/actions/${encodeURIComponent(actionId)}/approve`, {
        method: 'POST',signal:controller.signal,body:JSON.stringify({companyId}),
      });

      if(controller.signal.aborted)return;
      if(approval.success!==true||approval.action?.id!==actionId||approval.action.company_id!==companyId||approval.action.approval_status!=='approved')throw new Error('Approval unconfirmed; reload before executing.');
      // Step 2: Execute through 8-Stage Gate
      const execData = await apiRequest<{ success: boolean; result?: any; error?: string }>(
        `/api/autonomous/actions/${encodeURIComponent(actionId)}/execute`,
        {
          method: 'POST',signal:controller.signal,body:JSON.stringify({companyId}),
        }
      );

      if (execData.success===true && execData.result?.status === 'EXECUTED') {
        setStatusNotice({
          type: 'success',
          message: `Execution recorded: ${execData.result.message}`,
        });

      } else {
        setStatusNotice({
          type: 'error',
          message: execData.result?.message || execData.error || 'Execution blocked by guardrails.',
        });
      }
      await fetchAutonomousData();
    } catch (err: any) {
      if(controller.signal.aborted)return;
      setStatusNotice({ type: 'error', message: err?.message || 'Error approving action.' });
    } finally {
      operation.current=null;
      if(controller.signal.aborted)return;setExecutingId(null);
      setTimeout(() => setStatusNotice(null), 6000);
    }
  };

  const handleRejectAction = async (actionId: string) => {
    const controller=begin();if(!controller)return;
    try {
      const rejection=await apiRequest<{success:boolean}>(`/api/autonomous/actions/${encodeURIComponent(actionId)}/reject`, {
        method: 'POST',signal:controller.signal,body:JSON.stringify({companyId}),
      });
      if(controller.signal.aborted)return;if(rejection.success!==true)throw new Error('Rejection unconfirmed');
      setStatusNotice({ type: 'info', message: 'Action rejected by user.' });
      await fetchAutonomousData();
    } catch (err: any) {
      if(controller.signal.aborted)return;
      setStatusNotice({ type: 'error', message: err?.message || 'Error rejecting action.' });
    } finally {
      operation.current=null;if(controller.signal.aborted)return;
      setTimeout(() => setStatusNotice(null), 5000);
    }
  };

  return (
    <div role="region" aria-label="Autonomous execution controls" className="space-y-6 pb-12">
      <button onClick={()=>void fetchAutonomousData()} disabled={!!operation.current}>Reload autonomous state</button>
      {!ready&&<p role="status">Backend state unconfirmed; execution controls are disabled.</p>}
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-slate-900 flex items-center gap-2">
            <Cpu className="w-7 h-7 text-indigo-600" />
            Autonomous Governance & Decision Engine
          </h1>
          <p className="text-slate-500 text-xs sm:text-sm mt-0.5">
            Operating the continuous 8-stage lifecycle: Observe → Detect → Analyze → Recommend → Approve → Execute → Verify → Measure.
          </p>
        </div>

        {/* Action Controls & Emergency Stop */}
        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={handleRunCycle}
            disabled={!ready||!!operation.current||isRunningCycle || isEmergencyPaused}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold transition border shadow-xs ${
              isRunningCycle
                ? 'bg-indigo-50 border-indigo-200 text-indigo-700'
                : 'bg-indigo-600 hover:bg-indigo-700 text-white border-indigo-600'
            }`}
          >
            <RotateCw className={`w-3.5 h-3.5 ${isRunningCycle ? 'animate-spin' : ''}`} />
            {isRunningCycle ? 'Evaluating Telemetry...' : 'Run Observation Cycle'}
          </button>

          <button
            onClick={handleToggleAutopilot}
            disabled={!ready||!!operation.current||isTogglingAutopilot}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold transition border shadow-xs ${
              isAutopilotOn
                ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Activity className="w-3.5 h-3.5" />
            Autopilot: {ready?(isAutopilotOn ? 'Active' : 'Paused'):'Unconfirmed'}
          </button>

          <button
            onClick={handleToggleEmergencyStop}
            disabled={!ready||!!operation.current||isTogglingEmergency}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold transition border shadow-xs ${
              isEmergencyPaused
                ? 'bg-rose-600 text-white border-rose-600'
                : 'bg-white border-slate-200 text-slate-700 hover:bg-rose-50 hover:text-rose-600 hover:border-rose-200'
            }`}
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            {isEmergencyPaused ? 'Emergency Stop Engaged' : 'Emergency Stop'}
          </button>
        </div>
      </div>

      {/* Kill Switch Alert Banner */}
      {isEmergencyPaused && (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl p-4 text-xs font-medium text-rose-900 flex items-center gap-3 shadow-xs">
          <ShieldAlert className="w-5 h-5 text-rose-600 flex-shrink-0" />
          <div className="flex-1">
            <span className="font-bold">EMERGENCY KILL SWITCH ENGAGED:</span> New autonomous executions and publishing dispatches are paused. Requests already sent may still complete.
          </div>
        </div>
      )}

      {/* Notice Banner */}
      {statusNotice && (
        <div
          className={`border rounded-2xl p-4 text-xs font-medium flex items-center justify-between gap-3 shadow-xs animate-in fade-in ${
            statusNotice.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : statusNotice.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-900'
              : 'bg-indigo-50 border-indigo-200 text-indigo-900'
          }`}
        >
          <div className="flex items-center gap-2.5">
            {statusNotice.type === 'success' ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-600 flex-shrink-0" />
            ) : statusNotice.type === 'error' ? (
              <AlertTriangle className="w-5 h-5 text-rose-600 flex-shrink-0" />
            ) : (
              <Activity className="w-5 h-5 text-indigo-600 flex-shrink-0" />
            )}
            <span>{statusNotice.message}</span>
          </div>
          <button
            onClick={() => setStatusNotice(null)}
            className="text-slate-600 hover:text-slate-900 font-bold text-xs"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Main Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left Column: 8-Stage Lifecycle Architecture */}
        <div className="bg-white border border-slate-200 rounded-3xl p-6 shadow-sm space-y-4">
          <div>
            <span className="text-xs font-bold uppercase tracking-wider text-indigo-600">Governance Lifecycle</span>
            <h2 className="text-lg font-bold text-slate-900 mt-0.5">8-Stage Autonomous Loop</h2>
            <p className="text-xs text-slate-500 mt-1">
              Reference lifecycle only; stages below are not live progress indicators. Use recorded action and provider evidence to review actual work.
            </p>
          </div>

          <div className="space-y-2 pt-2 text-xs">
            {[
              { stage: '1. OBSERVE', desc: 'Scan real DB observations (Local SEO, Reviews, Leads, Meta Ads).', state: 'idle' },
              { stage: '2. DETECT', desc: 'Identify verified triggers without synthetic hallucinations.', state: 'idle' },
              { stage: '3. ANALYZE', desc: 'Compute deterministic impact and risk classification.', state: 'idle' },
              { stage: '4. RECOMMEND', desc: 'Generate actionable advice with evidence IDs & confidence.', state: 'idle' },
              { stage: '5. APPROVE', desc: 'Route through policy gates; High-risk strictly requires approval.', state: 'idle' },
              { stage: '6. EXECUTE', desc: 'Pass 8-stage outbound safety gate (Auth, Kill Switch, Rate Limit, Idempotency).', state: 'idle' },
              { stage: '7. VERIFY', desc: 'Require provider-confirmed post/message/review ID (no fake success).', state: 'idle' },
              { stage: '8. MEASURE', desc: 'Track empirical delta on business growth metrics.', state: 'idle' },
            ].map((s, idx) => (
              <div
                key={idx}
                className={`p-3 rounded-2xl border transition flex items-start justify-between gap-3 ${
                  s.state === 'active'
                    ? 'bg-indigo-50/80 border-indigo-200 text-indigo-950 font-semibold'
                    : 'bg-slate-50 border-slate-200 text-slate-700'
                }`}
              >
                <div>
                  <div className="font-bold text-slate-900">{s.stage}</div>
                  <div className="text-[11px] text-slate-500 mt-0.5 font-normal">{s.desc}</div>
                </div>
                {s.state === 'active' ? (
                  <span className="w-2 h-2 rounded-full bg-indigo-600 animate-ping mt-1" />
                ) : s.state === 'complete' ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 mt-0.5 flex-shrink-0" />
                ) : (
                  <Clock className="w-3.5 h-3.5 text-slate-300 mt-0.5 flex-shrink-0" />
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Right 2 Columns: Navigation Tabs & Content Panes */}
        <div className="lg:col-span-2 space-y-6">
          {/* Approval Matrix Policies */}
          <div className="bg-white border border-slate-200 rounded-3xl p-6 shadow-sm space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
                  <Settings className="w-4 h-4 text-indigo-600" />
                  Human-in-the-Loop Approval Policies
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Publishing uses saved Google, social and offer settings. If an applicable rule needs approval, approve the current post in Content Studio. Wait for “Saved to server” before publishing after a settings change.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              {[
                { key: 'googlePosts', label: 'Google Business Profile Posts', desc: 'Promotional updates, offers, and seasonal posts.' },
                { key: 'reviewReplies', label: 'Customer Review Replies', desc: 'Public responses to Google and social client reviews.' },
                { key: 'socialPosts', label: 'Social Media Updates', desc: 'LinkedIn, Instagram, & Facebook content drafts.' },
                { key: 'promotionalOffers', label: 'Discount & WhatsApp Offers', desc: 'Broadcast deals with financial concessions or quotes.' },
                { key: 'profileEdits', label: 'Business Profile & Hours Edits', desc: 'Holiday timings, phone changes, category adjustments.' },
                { key: 'analyticsReports', label: 'Weekly Performance Summaries', desc: 'WhatsApp owner notifications & audit digests.' },
              ].map((item) => {
                const isAuto = approvalSettings[item.key as keyof ApprovalRules] === 'auto';
                return (
                  <div
                    key={item.key}
                    onClick={() => toggleSetting(item.key as keyof ApprovalRules)}
                    className="p-3.5 bg-slate-50 border border-slate-200 rounded-2xl flex items-start justify-between gap-3 cursor-pointer hover:border-indigo-300 transition shadow-2xs"
                  >
                    <div>
                      <div className="font-bold text-xs text-slate-900">{item.label}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5">{item.desc}</div>
                    </div>
                    <span
                      className={`text-[10px] font-bold px-2.5 py-1 rounded-xl flex-shrink-0 transition ${
                        isAuto
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {isAuto ? '⚡ Auto-Execute' : '🛡️ Needs Approval'}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Tab Navigation: Actions / Recommendations / Audit Trail */}
          <div className="flex items-center gap-2 border-b border-slate-200 pb-2">
            <button
              onClick={() => setActiveTab('actions')}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 ${
                activeTab === 'actions'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Zap className="w-3.5 h-3.5" />
              Action Execution Queue ({actions.length})
            </button>
            <button
              onClick={() => setActiveTab('recommendations')}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 ${
                activeTab === 'recommendations'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              Grounded Recommendations ({recommendations.length})
            </button>
            <button
              onClick={() => setActiveTab('audit')}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 ${
                activeTab === 'audit'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              Immutable Audit Logs ({auditLogs.length})
            </button>
          </div>

          {/* Tab 1: Actions Execution Queue */}
          {activeTab === 'actions' && (
            <div className="space-y-3">
              {actions.length === 0 ? (
                <div className="bg-slate-50 border border-slate-200 rounded-3xl p-8 text-center text-slate-500 text-xs">
                  No active autonomous actions queued. Click "Run Observation Cycle" to evaluate verified telemetry.
                </div>
              ) : (
                actions.map((act) => {
                  const isPending = act.approval_status === 'pending_approval' || act.status === 'pending_approval';
                  const isExecuted = act.execution_state === 'executed' || act.status === 'auto_executed' || act.status === 'executed';
                  const isBlocked = act.execution_state === 'blocked' || act.status === 'blocked';
                  const isFailed = act.execution_state === 'failed' || act.status === 'failed';

                  return (
                    <div
                      key={act.id}
                      className="bg-white border border-slate-200 rounded-2xl p-4 text-xs space-y-3 shadow-xs"
                    >
                      <div className="flex items-center justify-between flex-wrap gap-2">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-indigo-700">{act.agent || act.action_type || 'Autonomous Agent'}</span>
                          <span className="text-slate-300">•</span>
                          <span className="text-slate-400 font-mono text-[11px]">{act.id}</span>
                        </div>

                        <div className="flex items-center gap-1.5">
                          {hasAutonomousProviderVerification(act) && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 flex items-center gap-1">
                              <ShieldCheck className="w-3 h-3" /> Provider Verified
                            </span>
                          )}

                          <span
                            className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full uppercase ${
                              isExecuted
                                ? 'bg-emerald-100 text-emerald-800'
                                : isPending
                                ? 'bg-amber-100 text-amber-800'
                                : isBlocked || isFailed
                                ? 'bg-rose-100 text-rose-800'
                                : 'bg-slate-100 text-slate-700'
                            }`}
                          >
                            {act.execution_state || act.status}
                          </span>
                        </div>
                      </div>

                      <div className="font-bold text-slate-900 text-sm">
                        {act.action || act.details || (act.payload ? JSON.stringify(Object.fromEntries(Object.entries(act.payload).filter(([key])=>key!=='knowledge'))) : 'Automated Action')}
                      </div>

                      {act.payload?.knowledge?.mode==='APPROVED_FACTS_ONLY'&&<details className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 text-xs">
                        <summary className="font-semibold">Saved business knowledge for draft review</summary>
                        <p>Approved statements at draft creation, not a live verification or permission to send. The public draft stays neutral. Execution rechecks the saved fact revision context.</p>
                        {act.payload.knowledge.relatedBlocked>0&&<p className="text-amber-700">Related facts need approval or conflict review. No unsupported statement has been inserted into the draft.</p>}
                        {Array.isArray(act.payload.knowledge.reviewFacts)&&act.payload.knowledge.reviewFacts.length>0?<dl className="space-y-2">{act.payload.knowledge.reviewFacts.map((f:any)=><div key={f.id}><dt className="font-semibold break-words">{f.key} — revision {f.version}</dt><dd className="whitespace-pre-wrap break-words">{f.value}</dd><dd className="text-slate-500">{f.origin==='SOURCE'?'Approved source fact':'Approved manual fact'}</dd></div>)}</dl>:<p>No matching approved statement was saved for this draft.</p>}
                      </details>}

                      {act.source_evidence && (
                        <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 text-[11px] space-y-1">
                          <div className="font-bold text-slate-700 flex items-center gap-1">
                            <Activity className="w-3 h-3 text-indigo-600" /> Evidence Grounding:
                          </div>
                          <div className="text-slate-600">{act.source_evidence.observation}</div>
                          <div className="text-slate-400 font-mono text-[10px]">
                            Source: {act.source_evidence.source} | Evidence IDs: {JSON.stringify(act.source_evidence.evidence_ids)}
                          </div>
                        </div>
                      )}

                      {companyId&&act.action_type==='send_whatsapp'&&/^[a-f0-9]{64}$/.test(act.provider_response?.requestKey||'')&&<MessageDispatchStatus companyId={companyId} requestKey={act.provider_response.requestKey}/>}

                      {act.error && (
                        <div className="text-rose-600 text-[11px] font-medium bg-rose-50 p-2 rounded-lg">
                          Error: {act.error}
                        </div>
                      )}

                      {isPending && (
                        <div className="pt-2 border-t border-slate-100 flex items-center justify-end gap-2">
                          <button
                            disabled={!ready||!!operation.current} onClick={() => handleRejectAction(act.id)}
                            className="bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 font-bold px-3 py-1.5 rounded-xl transition text-xs flex items-center gap-1"
                          >
                            <XCircle className="w-3.5 h-3.5 text-slate-500" /> Reject
                          </button>
                          <button
                            disabled={!ready||!!operation.current} onClick={() => handleApproveAndExecute(act.id)}
                            className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold px-4 py-1.5 rounded-xl transition shadow-xs text-xs flex items-center gap-1"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" /> Approve & Execute
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}

          {/* Tab 2: Grounded Recommendations */}
          {activeTab === 'recommendations' && (
            <div className="space-y-3">
              {recommendations.length === 0 ? (
                <div className="bg-slate-50 border border-slate-200 rounded-3xl p-8 text-center text-slate-500 text-xs">
                  No recommendations found. Run an observation cycle to generate evidence-grounded recommendations.
                </div>
              ) : (
                recommendations.map((rec) => (
                  <div
                    key={rec.id}
                    className="bg-white border border-slate-200 rounded-2xl p-4 text-xs space-y-2.5 shadow-xs"
                  >
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-slate-900">{rec.source.toUpperCase()}</span>
                        <span className="text-slate-300">•</span>
                        <span className="text-slate-500 font-mono text-[10px]">{rec.timestamp}</span>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full uppercase ${
                            rec.risk === 'low'
                              ? 'bg-emerald-100 text-emerald-800'
                              : rec.risk === 'medium'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-rose-100 text-rose-800'
                          }`}
                        >
                          Risk: {rec.risk}
                        </span>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800">
                          {rec.confidence}% Confidence
                        </span>
                      </div>
                    </div>

                    <div className="font-bold text-slate-900 text-sm">
                      {rec.recommended_action}
                    </div>

                    <p className="text-slate-600 leading-relaxed">
                      {rec.observation}
                    </p>

                    <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 text-[11px] flex items-center justify-between gap-2">
                      <div>
                        <span className="font-bold text-slate-700">Affected Metric: </span>
                        <span className="text-slate-600">{rec.affected_metric}</span>
                      </div>
                      <div className="text-slate-400 font-mono text-[10px]">
                        Evidence: {rec.evidence_ids.join(', ')}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* Tab 3: Immutable Audit Logs */}
          {activeTab === 'audit' && (
            <div className="space-y-2.5">
              {auditLogs.length === 0 ? (
                <div className="bg-slate-50 border border-slate-200 rounded-3xl p-8 text-center text-slate-500 text-xs">
                  No audit logs recorded yet.
                </div>
              ) : (
                auditLogs.map((log) => (
                  <div
                    key={log.id}
                    className="bg-white border border-slate-200 rounded-2xl p-3.5 text-xs flex items-start justify-between gap-3 shadow-2xs font-mono"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-indigo-700">{log.event_type}</span>
                        <span className="text-slate-300">•</span>
                        <span className="text-slate-500 text-[11px]">Actor: {log.actor}</span>
                      </div>
                      {log.details && (
                        <div className="text-slate-600 text-[11px]">
                          {typeof log.details === 'string' ? log.details : JSON.stringify(log.details)}
                        </div>
                      )}
                    </div>
                    <span className="text-slate-400 text-[10px] flex-shrink-0">
                      {log.timestamp}
                    </span>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
