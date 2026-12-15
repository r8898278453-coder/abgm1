import { reviewEvidenceState, scopedReviewEvidence } from './services/reviewEvidence';
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Header } from './components/Header';
import { Sidebar } from './components/Sidebar';
import { DashboardView } from './components/DashboardView';
import { AuditView, validateAuditSnapshot } from './components/AuditView';
import { GoogleProfileView } from './components/GoogleProfileView';
import { LocalSeoView } from './components/LocalSeoView';
import { CompetitorsView } from './components/CompetitorsView';
import { ReviewsView } from './components/ReviewsView';
import { ContentStudioView } from './components/ContentStudioView';
import { CalendarView } from './components/CalendarView';
import { CampaignsView } from './components/CampaignsView';
import { LeadsCrmView } from './components/LeadsCrmView';
import { WebsiteBuilderView } from './components/WebsiteBuilderView';
import { TelegramBotView } from './components/TelegramBotView';
import { AutonomousEngineView, ApprovalRules } from './components/AutonomousEngineView';
import { TrustSafetyView } from './components/TrustSafetyView';
import { AgencyView } from './components/AgencyView';
import { MobileAppView } from './components/MobileAppView';
import { IntegrationsView } from './components/IntegrationsView';
import { BillingAdminView } from './components/BillingAdminView';
import { KnowledgeBaseView, DocumentItem, FaqItem } from './components/KnowledgeBaseView';
import { OnboardingModal } from './components/OnboardingModal';
import { AskAiModal } from './components/AskAiModal';
import { ResetSystemModal } from './components/ResetSystemModal';
import { AuthScreen } from './components/AuthScreen';
import { CreateCompanyModal } from './components/CreateCompanyModal';
import { PublicInfoModal, PublicInfoTab } from './components/PublicInfoModal';
import { Sparkles, Building2, Loader2, AlertTriangle, ArrowRight } from 'lucide-react';

import {
  clearStoredSession,
  fetchUserCompanies,
  fetchCompanyData,
  saveCompanyData,
  fetchCompanyLeads,
  getStoredActiveCompanyId,
  setStoredActiveCompanyId,
  checkAuthSession,
  fetchCompanyReviews,
  replyToReviewApi,
  fetchCompanyPosts,
  publishContentPostApi,
  reconcileContentPostApi,
  scanKeywordRankApi,
  apiRequest,
  refreshAllKeywordRanksApi,
  updateLeadStageApi,
} from './services/authService';

import {
  initialBusiness,
  initialReviews,
  initialKeywords,
  initialCompetitors,
  initialPosts,
  initialCampaigns,
  initialLeads,
  initialGrowthScore,
  freshBlankBusiness,
  freshBlankGrowthScore,
} from './data/initialData';

import {
  UserRole,
  ViewMode,
  NavigationTab,
  BusinessProfile,
  AuditItem,
  ReviewItem,
  LeadItem,
  ContentPost,
  AutonomousAction,
  GrowthScore,
  AuthUser,
  CompanyRecord,
  KeywordRank,
  CompetitorData,
  Campaign,
} from './types';

// The composite uses six independent core metrics; socialMedia is a content alias.
export function readConfirmedGrowthScore(response: any, companyId: string): GrowthScore | null {
  const score = response?.growthScore;
  if (!companyId || response?.success !== true || response.companyId !== companyId ||
      !score || !score.breakdown || typeof score.timestamp !== 'string' ||
      !Number.isFinite(Date.parse(score.timestamp)) || response.timestamp !== score.timestamp) return null;
  const validScore = (value: any) => value === null ||
    (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100);
  const core = ['googleProfile', 'localSeo', 'reviews', 'customerEngagement', 'website', 'content'];
  const values = core.map(key => score.breakdown[key]);
  if (![...values, score.breakdown.socialMedia, score.breakdown.leadConversion,
      score.breakdown.campaignPerformance, score.overall].every(validScore) ||
      score.breakdown.socialMedia !== score.breakdown.content) return null;
  const available = values.filter(value => value !== null);
  const expectedStatus = available.length === 0 ? 'UNAVAILABLE' : available.length < 3 ? 'INCOMPLETE_DATA' : 'CALCULATED';
  const expectedOverall = available.length ? Math.round(available.reduce((sum, value) => sum + value, 0) / available.length) : null;
  if (score.overall !== expectedOverall || score.status !== expectedStatus || response.status !== expectedStatus ||
      response.totalPillarsCount !== core.length || response.availablePillarsCount !== available.length ||
      typeof score.statusLabel !== 'string' || score.statusLabel !== response.statusLabel ||
      (score.insufficientDataReason !== null && typeof score.insufficientDataReason !== 'string')) return null;
  if (!Array.isArray(score.telemetry) || score.telemetry.length !== 8) return null;
  const keys = [...core, 'leadConversion', 'campaignPerformance'];
  for (const key of keys) {
    const rows = score.telemetry.filter((row: any) => row?.pillarKey === key);
    if (rows.length !== 1) return null;
    const row = rows[0];
    if (row.score !== score.breakdown[key] || row.timestamp !== score.timestamp ||
        !['LIVE', 'VERIFIED', 'CALCULATED', 'INCOMPLETE_DATA', 'UNAVAILABLE', 'USER_ENTERED'].includes(row.status) ||
        (row.score === null) !== (row.status === 'UNAVAILABLE') ||
        typeof row.metricName !== 'string' || typeof row.formula !== 'string' ||
        !row.inputValues || typeof row.inputValues !== 'object' || Array.isArray(row.inputValues)) return null;
  }
  return score;
}

export async function fetchConfirmedGrowthScore(companyId: string, request: (url: string) => Promise<any>): Promise<GrowthScore> {
  try {
    const response = await request(`/api/companies/${encodeURIComponent(companyId)}/growth-score`);
    const score = readConfirmedGrowthScore(response, companyId);
    if (score) return score;
  } catch { /* Failure is unavailable, never a cached score presented as fresh. */ }
  return { ...freshBlankGrowthScore, insufficientDataReason: 'Current server score could not be confirmed. Reopen the workspace or run an audit to refresh.', telemetry: [], timestamp: undefined };
}

// Every confirmed mutation shares one latest-request-wins score refresh.
export async function refreshWorkspaceGrowthScore(
  companyId: string, workspaceGeneration: number,
  activeCompanyIdRef: { current: string | null }, workspaceLoadGeneration: { current: number },
  scoreRefreshGeneration: { current: number }, request: (url: string) => Promise<any>,
  setGrowthScore: (score: GrowthScore) => void
): Promise<boolean> {
  const isCurrent = () => activeCompanyIdRef.current === companyId && workspaceLoadGeneration.current === workspaceGeneration;
  if (!companyId || !isCurrent()) return false;
  const refresh = ++scoreRefreshGeneration.current;
  setGrowthScore({ ...freshBlankGrowthScore, telemetry: [], timestamp: undefined,
    insufficientDataReason: 'Refreshing score from current server evidence.' });
  const score = await fetchConfirmedGrowthScore(companyId, request);
  if (!isCurrent() || scoreRefreshGeneration.current !== refresh) return false;
  setGrowthScore(score);
  return true;
}

// Serialize settings writes per company so a slow earlier request cannot overwrite a newer edit.
export function queueCompanySettingsSave(
  pending: Map<string, Promise<void>>,
  companyId: string,
  work: () => Promise<void>
): Promise<void> {
  const previous = pending.get(companyId) || Promise.resolve();
  const next = previous.catch(() => {}).then(work);
  pending.set(companyId, next);
  return next.finally(() => {
    if (pending.get(companyId) === next) pending.delete(companyId);
  });
}

export default function App() {
  // Authentication & Multi-Company States
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isVerifyingSession, setIsVerifyingSession] = useState(true);
  const [companies, setCompanies] = useState<CompanyRecord[]>([]);
  const [activeCompanyId, setActiveCompanyId] = useState<string | null>(() => getStoredActiveCompanyId());
  const [isCreateCompanyOpen, setIsCreateCompanyOpen] = useState<boolean>(false);
  const [loadingCompanies, setLoadingCompanies] = useState<boolean>(false);

  // Global System Controls
  const [activeTab, setActiveTab] = useState<NavigationTab>('dashboard');
  const [userRole, setUserRole] = useState<UserRole>('owner');
  const [viewMode, setViewMode] = useState<ViewMode>('web');
  const [isAutopilotOn, setIsAutopilotOn] = useState<boolean>(false);
  const [isEmergencyPaused, setIsEmergencyPaused] = useState<boolean>(false);
  const [notificationsCount, setNotificationsCount] = useState<number>(3);
  const [isOnboardingOpen, setIsOnboardingOpen] = useState<boolean>(false);
  const [isAskAiOpen, setIsAskAiOpen] = useState<boolean>(false);
  const [isResetModalOpen, setIsResetModalOpen] = useState<boolean>(false);
  const [isLiveMode, setIsLiveMode] = useState<boolean>(true);
  const [readOnlyPreview, setReadOnlyPreview] = useState<{ label: string; businessName: string; reviews: number; leads: number; posts: number; campaigns: number } | null>(null);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [infoModalTab, setInfoModalTab] = useState<PublicInfoTab | null>(null);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const path = window.location.pathname.replace(/^\//, '').toLowerCase();
      if (['about', 'contact', 'services', 'pricing', 'terms', 'privacy'].includes(path)) {
        setInfoModalTab(path as PublicInfoTab);
      }
    }
  }, []);

  // Core Data States - initialized with empty states and loaded cleanly from server
  const [business, setBusiness] = useState<BusinessProfile>(freshBlankBusiness);
  const [growthScore, setGrowthScore] = useState<GrowthScore>(freshBlankGrowthScore);
  const [auditItems, setAuditItems] = useState<AuditItem[]>([]);
  const [reviews, setReviewsState] = useState<ReviewItem[]>([]);
  const reviewsRevision = useRef(0);
  const reviewRefreshGeneration = useRef(0);
  const setReviews = useCallback((update: React.SetStateAction<ReviewItem[]>) => {
    reviewsRevision.current++;
    setReviewsState(update);
  }, []);
  const [keywords, setKeywords] = useState<KeywordRank[]>([]);
  const [competitors, setCompetitors] = useState<CompetitorData[]>([]);
  const [contentPosts, setContentPostsState] = useState<ContentPost[]>([]);
  const contentPostsRevision = useRef(0);
  const setContentPosts = useCallback((update: React.SetStateAction<ContentPost[]>) => {
    contentPostsRevision.current++;
    setContentPostsState(update);
  }, []);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [leads, setLeads] = useState<LeadItem[]>([]);
  const [actions, setActions] = useState<AutonomousAction[]>([]);
  const [knowledgeDocs, setKnowledgeDocs] = useState<DocumentItem[]>([]);
  const [knowledgeFaqs, setKnowledgeFaqs] = useState<FaqItem[]>([]);
  const [approvalSettings, setApprovalSettings] = useState<ApprovalRules>({
    googlePosts: 'approval',
    reviewReplies: 'approval',
    socialPosts: 'auto',
    promotionalOffers: 'approval',
    profileEdits: 'approval',
    analyticsReports: 'auto',
  });
  const [isHolidayPaused, setIsHolidayPaused] = useState<boolean>(false);
  const [isLoadingCompanyData, setIsLoadingCompanyData] = useState<boolean>(true);
  const [workspaceLoadError, setWorkspaceLoadError] = useState<string | null>(null);

  // References for debounced auto-save & concurrency management
  const autoSaveTimerRef = useRef<NodeJS.Timeout | null>(null);
  const isInitialLoadRef = useRef<boolean>(true);
  const pendingCompanySaves = useRef(new Map<string, Promise<void>>());
  const dirtySettingsRef = useRef<{ companyId: string; generation: number; payload: any; inFlight?: Promise<boolean> } | null>(null);
  const settingsBaselineRef = useRef<string | null>(null);
  const workspaceTransitionRef = useRef(false);
  const [isWorkspaceTransitioning, setIsWorkspaceTransitioning] = useState(false);
  const activeCompanyIdRef = useRef<string | null>(activeCompanyId);
  const workspaceLoadGeneration = useRef(0);
  const scoreRefreshGeneration = useRef(0);
  const dashboardPublishInFlight = useRef(new Set<string>());
  const postRefreshGeneration = useRef(0);
  const quickReviewInFlight = useRef(new Set<string>());
  const [postActionError, setPostActionError] = useState<string | null>(null);

  useEffect(() => {
    activeCompanyIdRef.current = activeCompanyId;
  }, [activeCompanyId]);

  // Scoped localStorage key helper
  const getCompanyStorageKey = useCallback((companyId: string | null) => {
    return companyId ? `localpulse_app_state_${companyId}` : 'localpulse_app_state_guest';
  }, []);

  // A cached profile is not proof of an authenticated session.
  useEffect(() => {
    let cancelled = false;
    checkAuthSession().then((verifiedUser) => {
      if (cancelled) return;
      setUser(verifiedUser);
      if (verifiedUser?.role) setUserRole(verifiedUser.role);
    }).catch(() => {
      if (!cancelled) setUser(null);
    }).finally(() => {
      if (!cancelled) setIsVerifyingSession(false);
    });
    return () => { cancelled = true; };
  }, []);

  // Fetch companies when user is logged in
  useEffect(() => {
    if (isVerifyingSession) return;
    if (!user) {
      setIsLoadingCompanyData(false);
      return;
    }
    let cancelled = false;
    setLoadingCompanies(true);
    fetchUserCompanies()
      .then((userCompanies) => {
        if (cancelled) return;
        setCompanies(userCompanies);
        if (userCompanies.length > 0) {
          const storedId = getStoredActiveCompanyId();
          const targetCompany = userCompanies.find((c) => c.id === storedId) || userCompanies[0];
          setActiveCompanyId(targetCompany.id);
          setStoredActiveCompanyId(targetCompany.id);
          setIsLiveMode(true);
          loadCompanyData(targetCompany);
        } else {
          workspaceLoadGeneration.current++;
          activeCompanyIdRef.current = null;
          setActiveCompanyId(null);
          setWorkspaceLoadError(null);
          setIsLoadingCompanyData(false);
          // When no companies exist yet, initialize with a clean slate in live mode and prompt company creation
          setBusiness(freshBlankBusiness);
          setGrowthScore(freshBlankGrowthScore);
          setAuditItems([]);
          setReviews([]);
          setKeywords([]);
          setCompetitors([]);
          setContentPosts([]);
          setCampaigns([]);
          setLeads([]);
          setActions([]);
          setIsLiveMode(true);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        console.error('Failed to fetch user companies:', err);
        setWorkspaceLoadError('Company list could not be loaded. Sign in again to retry.');
        setIsLoadingCompanyData(false);
      })
      .finally(() => { if (!cancelled) setLoadingCompanies(false); });
    return () => { cancelled = true; };
  }, [user, isVerifyingSession]);

  // A workspace is writable only after its current server load is confirmed.
  const loadCompanyData = async (comp: CompanyRecord) => {
    const generation = ++workspaceLoadGeneration.current;
    activeCompanyIdRef.current = comp.id;
    const isCurrent = () => generation === workspaceLoadGeneration.current && activeCompanyIdRef.current === comp.id;
    setWorkspaceLoadError(null);
    setPostActionError(null);
    setIsLoadingCompanyData(true);
    isInitialLoadRef.current = true;
    settingsBaselineRef.current = null;
    setGrowthScore(freshBlankGrowthScore);
    setAuditItems([]);
    setReviews([]);
    setKeywords([]);
    setCompetitors([]);
    setContentPosts([]);
    setCampaigns([]);
    setLeads([]);
    setActions([]);
    setKnowledgeDocs([]);
    setKnowledgeFaqs([]);
    setApprovalSettings({
      googlePosts: 'approval', reviewReplies: 'approval', socialPosts: 'auto',
      promotionalOffers: 'approval', profileEdits: 'approval', analyticsReports: 'auto',
    });
    setIsHolidayPaused(false);
    setIsAutopilotOn(false);

    // Clear any pending debounced auto-save from previous company
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    setSaveStatus('idle');

    setBusiness({
      ...freshBlankBusiness,
      id: comp.id,
      name: comp.name,
      category: comp.category,
      city: comp.city,
      phone: comp.phone || '',
      website: comp.website || '',
    });

    const scopedStorageKey = getCompanyStorageKey(comp.id);

    try {
      // Wait for an already-dispatched save before reloading the same company.
      await pendingCompanySaves.current.get(comp.id)?.catch(() => {});
      if (!isCurrent()) return;
      // Prioritize live network request
      const [payload, companyReviews, companyPosts, companyLeads, companyActions, autonomousStatus, loadedGrowthScore] = await Promise.all([
        fetchCompanyData(comp.id),
        fetchCompanyReviews(comp.id),
        fetchCompanyPosts(comp.id),
        fetchCompanyLeads(comp.id),
        apiRequest<{ success: boolean; actions: AutonomousAction[] }>(`/api/autonomous/actions?companyId=${encodeURIComponent(comp.id)}`),
        apiRequest<{ success: boolean; companyId: string; autopilotEnabled: boolean; globalEmergencyStop: boolean; holidayPaused: boolean }>(`/api/autonomous/status?companyId=${encodeURIComponent(comp.id)}`),
        fetchConfirmedGrowthScore(comp.id, apiRequest),
      ]);

      if (!isCurrent()) return;
      const loadedAuditItems = validateAuditSnapshot(payload?.audit_items, comp.id) ? payload.audit_items : [];
      const loadedKeywords = Array.isArray(payload?.keywords) ? payload.keywords : [];
      const loadedCompetitors = Array.isArray(payload?.competitors) ? payload.competitors : [];
      const loadedCampaigns = Array.isArray(payload?.campaigns) ? payload.campaigns : [];
      if (!companyActions.success || !Array.isArray(companyActions.actions)) {
        throw new Error('Autonomous action records were not confirmed.');
      }
      const loadedActions = companyActions.actions;

      const finalReviews = companyReviews;
      const finalPosts = companyPosts;
      const finalLeads = companyLeads; // A confirmed empty list is authoritative.

      if (payload?.business) {
        setBusiness((prev) => ({
          ...freshBlankBusiness,
          ...payload.business,
          id: comp.id,
          name: comp.name,
          category: comp.category,
          city: comp.city,
          phone: comp.phone || payload.business.phone || '',
          website: comp.website || payload.business.website || '',
          brandKit: {
            ...freshBlankBusiness.brandKit,
            ...(payload.business.brandKit || {}),
          },
        }));
      }

      setGrowthScore(loadedGrowthScore);
      setAuditItems(loadedAuditItems);
      setKeywords(loadedKeywords);
      setCompetitors(loadedCompetitors);
      setCampaigns(loadedCampaigns);
      setActions(loadedActions);
      setReviews(finalReviews);
      setContentPosts(finalPosts);
      setLeads(finalLeads);

      if (Array.isArray(payload?.knowledge_base?.documents)) {
        setKnowledgeDocs(payload.knowledge_base.documents);
      }
      if (Array.isArray(payload?.knowledge_base?.faqs)) {
        setKnowledgeFaqs(payload.knowledge_base.faqs);
      }
      if (payload?.engine_settings?.approvalSettings) {
        setApprovalSettings(payload.engine_settings.approvalSettings);
      }
      if (!autonomousStatus.success || autonomousStatus.companyId !== comp.id || typeof autonomousStatus.autopilotEnabled !== 'boolean' || typeof autonomousStatus.globalEmergencyStop !== 'boolean' || typeof autonomousStatus.holidayPaused !== 'boolean') {
        throw new Error('Autonomous safety status could not be verified.');
      }
      setIsAutopilotOn(autonomousStatus.autopilotEnabled);
      setIsEmergencyPaused(autonomousStatus.globalEmergencyStop);
      setIsHolidayPaused(autonomousStatus.holidayPaused);

      // Cache live server data into company-scoped localStorage
      try {
        localStorage.setItem(
          scopedStorageKey,
          JSON.stringify({
            business: {
              ...comp,
            },
            growthScore: loadedGrowthScore,
            auditItems: loadedAuditItems,
            keywords: loadedKeywords,
            competitors: loadedCompetitors,
            campaigns: loadedCampaigns,
            actions: loadedActions,
            reviews: finalReviews,
            contentPosts: finalPosts,
            leads: finalLeads,
            savedAt: Date.now(),
          })
        );
      } catch (storageErr) {
        console.warn('Failed to cache server data to company-scoped localStorage:', storageErr);
      }
    } catch (networkErr) {
      if (!isCurrent()) return;
      console.warn('Workspace load failed:', networkErr);
      setWorkspaceLoadError('Workspace data could not be verified. Retry before making changes.');
    } finally {
      if (isCurrent()) {
        setIsLoadingCompanyData(false);
      }
    }
  };

  // Switch company handler - save dirty settings before leaving the current workspace.
  const flushWorkspaceSettings = async (): Promise<boolean> => {
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    // New edits during a save replace the dirty snapshot. Drain until the latest is confirmed.
    while (dirtySettingsRef.current) {
      const snapshot = dirtySettingsRef.current;
      if (snapshot.companyId !== activeCompanyIdRef.current ||
          snapshot.generation !== workspaceLoadGeneration.current) return false;
      if (!snapshot.inFlight) {
        let confirmed = false;
        const work = queueCompanySettingsSave(pendingCompanySaves.current, snapshot.companyId, async () => {
          if (dirtySettingsRef.current !== snapshot) return;
          if (snapshot.companyId !== activeCompanyIdRef.current ||
              snapshot.generation !== workspaceLoadGeneration.current) return;
          confirmed = await saveCompanyData(snapshot.companyId, snapshot.payload);
        });
        snapshot.inFlight = work.then(() => confirmed, () => false).finally(() => {
          snapshot.inFlight = undefined;
        });
      }
      const saved = await snapshot.inFlight;
      if (dirtySettingsRef.current !== snapshot) continue;
      if (!saved) {
        setSaveStatus('error');
        return false;
      }
      dirtySettingsRef.current = null;
      setSaveStatus('saved');
      void refreshWorkspaceGrowthScore(snapshot.companyId, snapshot.generation, activeCompanyIdRef,
        workspaceLoadGeneration, scoreRefreshGeneration, apiRequest, setGrowthScore);
    }
    return true;
  };

  const runWorkspaceTransition = async (transition: () => void | Promise<void>, allowDiscard = false) => {
    if (workspaceTransitionRef.current) return;
    workspaceTransitionRef.current = true;
    setIsWorkspaceTransitioning(true);
    try {
      if (!await flushWorkspaceSettings()) {
        setPostActionError('Unsaved settings could not be saved. Retry before leaving this workspace.');
        if (!allowDiscard || !window.confirm('Settings could not be saved. Sign out and discard unsaved changes?')) return;
        dirtySettingsRef.current = null;
      }
      await transition();
      return true;
    } finally {
      workspaceTransitionRef.current = false;
      setIsWorkspaceTransitioning(false);
    }
  };

  const handleSelectCompany = (companyId: string) => {
    const comp = companies.find(c => c.id === companyId);
    if (!comp) return;
    void runWorkspaceTransition(async () => {
      setReadOnlyPreview(null);
      setActiveCompanyId(companyId);
      setStoredActiveCompanyId(companyId);
      setIsLiveMode(true);
      await loadCompanyData(comp);
    });
  };

  const handleCompanyCreated = (newComp: CompanyRecord) => {
    // The new record already exists on the server even if the old workspace cannot be saved.
    setCompanies(prev => [...prev.filter(c => c.id !== newComp.id), newComp]);
    setIsCreateCompanyOpen(false);
    void runWorkspaceTransition(async () => {
      setReadOnlyPreview(null);
      setActiveCompanyId(newComp.id);
      setStoredActiveCompanyId(newComp.id);
      setIsLiveMode(true);
      await loadCompanyData(newComp);
    });
  };

  // User Logout
  const handleLogout = () => {
    void runWorkspaceTransition(async () => {
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    workspaceLoadGeneration.current++;
    activeCompanyIdRef.current = null;
    setWorkspaceLoadError(null);
    setPostActionError(null);
    dirtySettingsRef.current = null;
    settingsBaselineRef.current = null;
    clearStoredSession();
    setReadOnlyPreview(null);
    setIsLiveMode(true);
    setUser(null);
    setCompanies([]);
    setActiveCompanyId(null);
    setIsLoadingCompanyData(false);
    isInitialLoadRef.current = true;
    setBusiness(freshBlankBusiness);
    setGrowthScore(freshBlankGrowthScore);
    setAuditItems([]);
    setReviews([]);
    setKeywords([]);
    setCompetitors([]);
    setContentPosts([]);
    setCampaigns([]);
    setLeads([]);
    setActions([]);
    }, true);
  };

  // Debounced auto-save: retain the latest dirty snapshot until server confirmation.
  useEffect(() => {
    if (!activeCompanyId || isLoadingCompanyData || workspaceLoadError || !isLiveMode) return;
    const payload = {
      business,
      campaigns,
      engine_settings: { approvalSettings },
    };
    const fingerprint = JSON.stringify(payload);
    if (isInitialLoadRef.current) {
      isInitialLoadRef.current = false;
      settingsBaselineRef.current = fingerprint;
      return;
    }
    if (settingsBaselineRef.current === fingerprint) return;
    settingsBaselineRef.current = fingerprint;
    dirtySettingsRef.current = {
      companyId: activeCompanyId,
      generation: workspaceLoadGeneration.current,
      payload: JSON.parse(fingerprint),
    };
    setSaveStatus('saving');
    const timer = setTimeout(() => {
      if (autoSaveTimerRef.current === timer) autoSaveTimerRef.current = null;
      void flushWorkspaceSettings();
    }, 1500);
    autoSaveTimerRef.current = timer;
    return () => {
      clearTimeout(timer);
      if (autoSaveTimerRef.current === timer) autoSaveTimerRef.current = null;
    };
  }, [
    campaigns, activeCompanyId, isLoadingCompanyData, workspaceLoadError,
    isLiveMode, business, approvalSettings,
  ]);

  // Browser exits cannot guarantee an asynchronous write. Warn while a dirty
  // snapshot exists and attempt a normal authenticated flush when the tab hides.
  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!dirtySettingsRef.current) return;
      event.preventDefault();
      event.returnValue = '';
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden' && dirtySettingsRef.current) {
        void flushWorkspaceSettings();
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  // Returning to live mode always reloads server data; never persist a blank/demo snapshot.
  const handleFactoryReset = () => {
    const comp = companies.find(c => c.id === activeCompanyId);
    if (comp) handleSelectCompany(comp.id);
    else {
      setReadOnlyPreview(null);
      setIsLiveMode(true);
      setIsCreateCompanyOpen(true);
    }
  };

  // Demo and imported backups are read-only previews, completely separate from live data.
  const openReadOnlyPreview = async (label: string, input: any): Promise<boolean> => {
    if (!input || typeof input !== 'object' || Array.isArray(input) ||
        !input.business || typeof input.business !== 'object' || Array.isArray(input.business) ||
        typeof input.business.name !== 'string' || !input.business.name.trim()) return false;
    const collections = [input.reviews, input.leads, input.posts, input.contentPosts, input.campaigns];
    if (collections.some(value => value !== undefined && !Array.isArray(value))) return false;
    const preview = {
      label,
      businessName: input.business.name,
      reviews: input.reviews?.length || 0,
      leads: input.leads?.length || 0,
      posts: (input.posts ?? input.contentPosts)?.length || 0,
      campaigns: input.campaigns?.length || 0,
    };
    return (await runWorkspaceTransition(() => {
      setIsOnboardingOpen(false);
      setIsAskAiOpen(false);
      setIsResetModalOpen(false);
      setReadOnlyPreview(preview);
      setIsLiveMode(false);
    })) === true;
  };

  const handleLoadDemoData = () => openReadOnlyPreview('Demo scenario', {
    business: initialBusiness, reviews: initialReviews, leads: initialLeads,
    posts: initialPosts, campaigns: initialCampaigns,
  });

  const handleImportData = (imported: any) => openReadOnlyPreview('Imported backup', imported);

  // Handlers for state updates
  const auditCallbackGeneration = workspaceLoadGeneration.current;
  const refreshGrowthScore = () => {
    if (!activeCompanyId) return;
    void refreshWorkspaceGrowthScore(activeCompanyId, auditCallbackGeneration, activeCompanyIdRef,
      workspaceLoadGeneration, scoreRefreshGeneration, apiRequest, setGrowthScore);
  };
  const handleRescanAudit = (items: AuditItem[]) => {
    if (!activeCompanyId || activeCompanyIdRef.current !== activeCompanyId ||
        workspaceLoadGeneration.current !== auditCallbackGeneration || !validateAuditSnapshot(items, activeCompanyId)) return;
    setAuditItems(items);
    refreshGrowthScore();
  };

  // Review and post creation callbacks receive records already confirmed by the server.
  const reviewCallbackGeneration = workspaceLoadGeneration.current;
  const isCurrentReviewWorkspace = () =>
    !!activeCompanyId && activeCompanyIdRef.current === activeCompanyId &&
    workspaceLoadGeneration.current === reviewCallbackGeneration;

  // A fresh Places fetch can ingest reviews even when it was initiated by GET.
  const handleGoogleEvidenceChanged = async (): Promise<boolean> => {
    const companyId = activeCompanyId;
    if (!companyId || !isCurrentReviewWorkspace()) return false;
    const requestGeneration = ++reviewRefreshGeneration.current;
    const revision = reviewsRevision.current;
    refreshGrowthScore();
    try {
      const confirmed = await fetchCompanyReviews(companyId);
      if (!isCurrentReviewWorkspace() || reviewRefreshGeneration.current !== requestGeneration ||
          reviewsRevision.current !== revision) return false;
      setReviews(confirmed);
      return true;
    } catch {
      if (isCurrentReviewWorkspace() && reviewRefreshGeneration.current === requestGeneration)
        setPostActionError('Google Places changed, but current workspace reviews could not be reloaded. Reopen the workspace to retry.');
      return false;
    }
  };

  const handleAddReviewReply = (review: ReviewItem) => {
    if (!isCurrentReviewWorkspace() || !['LOCAL_ONLY', 'GOOGLE_PUBLISHED'].includes(review.replyStatus || '')) return;
    setReviews(prev => prev.map(r => r.id === review.id ? review : r));
    refreshGrowthScore();
  };

  const handleQuickApproveReviews = async () => {
    const companyId = activeCompanyId;
    if (!companyId || !isCurrentReviewWorkspace()) return;
    const key = JSON.stringify([companyId, reviewCallbackGeneration]);
    if (quickReviewInFlight.current.has(key)) return;
    quickReviewInFlight.current.add(key);
    setPostActionError(null);
    const defaultReply = `Thank you for choosing ${business.name || 'our business'}! We appreciate your support and feedback.`;
    let failed = 0;
    try {
      for (const review of scopedReviewEvidence(reviews, companyId, true).filter(r => reviewEvidenceState(r).mayCreateReply)) {
        if (!isCurrentReviewWorkspace()) return;
        try {
          const confirmed = await replyToReviewApi(review.id, defaultReply, companyId);
          if (!isCurrentReviewWorkspace()) return;
          if (confirmed) handleAddReviewReply(confirmed);
          else failed++;
        } catch {
          if (!isCurrentReviewWorkspace()) return;
          failed++;
        }
      }
      if (failed && isCurrentReviewWorkspace()) {
        setPostActionError(`${failed} review repl${failed === 1 ? 'y was' : 'ies were'} not confirmed. Unconfirmed reviews remain unanswered.`);
      }
    } finally {
      quickReviewInFlight.current.delete(key);
    }
  };

  const handleAddNewReview = (review: Partial<ReviewItem>) => {
    if (!isCurrentReviewWorkspace() || !review.id) return;
    setReviews(prev => [review as ReviewItem, ...prev.filter(r => r.id !== review.id)]);
    refreshGrowthScore();
  };

  const handleDeleteReview = (reviewId: string) => {
    if (!isCurrentReviewWorkspace()) return;
    setReviews(prev => prev.filter(r => r.id !== reviewId));
    refreshGrowthScore();
  };

  const handleAddNewPost = (post: ContentPost) => {
    if (!isCurrentReviewWorkspace() || !post.id || (post.companyId || post.company_id) !== activeCompanyId) return;
    setContentPosts(prev => [post, ...prev.filter(p => p.id !== post.id)]);
    refreshGrowthScore();
  };

  // Child views already execute provider operations. Their callbacks only synchronize
  // confirmed results into the parent; issuing another request here would duplicate them.
  const postCallbackGeneration = workspaceLoadGeneration.current;
  const isCurrentPostWorkspace = () =>
    !!activeCompanyId && activeCompanyIdRef.current === activeCompanyId &&
    workspaceLoadGeneration.current === postCallbackGeneration;

  const handleConfirmedPostPublished = (postId: string, status: ContentPost['status'] = 'published') => {
    if (!isCurrentPostWorkspace()) return;
    setContentPosts(prev => prev.map(p => p.id === postId ? { ...p, status } : p));
    refreshGrowthScore();
  };

  const handleConfirmedPostDeleted = (postId: string) => {
    if (!isCurrentPostWorkspace()) return;
    setContentPosts(prev => prev.filter(p => p.id !== postId));
    refreshGrowthScore();
  };

  // Dashboard and campaign verification share one authoritative request path.
  const handlePublishPost = async (postId: string, verifyOnly = false) => {
    const companyId = activeCompanyId;
    const post = contentPosts.find(p => p.id === postId);
    if (!companyId || !isCurrentPostWorkspace() || !post) return;
    const reconcile = post.status === 'unknown';
    if (verifyOnly && !reconcile) return;
    if (!reconcile && post.status !== 'scheduled') return;
    const key = JSON.stringify([companyId, postId]);
    if (dashboardPublishInFlight.current.has(key)) return;
    dashboardPublishInFlight.current.add(key);
    setPostActionError(null);
    try {
      const response = reconcile
        ? await reconcileContentPostApi(postId, companyId)
        : await publishContentPostApi(postId, companyId);
      if (!isCurrentPostWorkspace()) return;
      if ((response.success && response.result?.overallStatus === 'PUBLISHED') ||
          (response.result?.overallStatus === 'SKIPPED_ALREADY_PUBLISHED' && response.result?.finalPostStatus === 'published')) {
        handleConfirmedPostPublished(postId);
      } else {
        if (response.result?.overallStatus === 'UNKNOWN') {
          handleConfirmedPostPublished(postId, 'unknown');
        } else if (response.result?.overallStatus === 'FAILED') {
          handleConfirmedPostPublished(postId, 'failed');
        } else if (!reconcile && !response.result) {
          handleConfirmedPostPublished(postId, 'unknown');
        }
        setPostActionError(response.result?.message || response.error || 'Publishing was not confirmed by the provider.');
      }
    } catch (err) {
      if (isCurrentPostWorkspace()) {
        setPostActionError(err instanceof Error ? err.message : 'Publishing request failed.');
      }
    } finally {
      dashboardPublishInFlight.current.delete(key);
    }
  };

  // Reload persisted scheduler/provider outcomes without overwriting newer local mutations.
  const handleRefreshContentPosts = async (): Promise<boolean> => {
    const companyId = activeCompanyId;
    if (!companyId || !isCurrentPostWorkspace()) return false;
    const generation = ++postRefreshGeneration.current;
    const revision = contentPostsRevision.current;
    try {
      const confirmed = await fetchCompanyPosts(companyId);
      if (!isCurrentPostWorkspace() || generation !== postRefreshGeneration.current ||
          revision !== contentPostsRevision.current) return false;
      setContentPosts(confirmed);
      refreshGrowthScore();
      return true;
    } catch {
      return false;
    }
  };

  const leadCallbackGeneration = workspaceLoadGeneration.current;
  const isCurrentLeadWorkspace = () => !!activeCompanyId && isLiveMode &&
    activeCompanyIdRef.current === activeCompanyId &&
    workspaceLoadGeneration.current === leadCallbackGeneration;

  const handleUpdateLeadStage = async (leadId: string, stage: LeadItem['stage']) => {
    const companyId = activeCompanyId;
    if (!companyId || !isCurrentLeadWorkspace() || !leads.some(l => l.id === leadId)) {
      throw new Error('Select a lead in the current workspace first.');
    }
    const res = await updateLeadStageApi(leadId, stage, companyId);
    if (res.lead?.id !== leadId || res.lead?.stage !== stage || res.lead?.company_id !== companyId) throw new Error('Lead update belongs to another workspace.');
    if (!isCurrentLeadWorkspace()) throw new Error('Workspace changed during lead update.');
    setLeads(prev => prev.map(l => l.id === leadId ? { ...l, stage } : l));
    refreshGrowthScore();
  };

  const handleAddKeyword = async (newKwText: string): Promise<string> => {
    const targetKw = newKwText.trim();
    const companyId = activeCompanyId;
    if (!companyId || !targetKw) throw new Error('Select a company and enter a keyword.');
    const res = await scanKeywordRankApi(companyId, targetKw, business.city);
    if (!res.success || !res.keyword) throw new Error(res.error || 'Rank scan was not saved.');
    if (activeCompanyIdRef.current !== companyId || workspaceLoadGeneration.current !== auditCallbackGeneration) throw new Error('Workspace changed during scan.');
    if (Array.isArray(res.keywords)) setKeywords(res.keywords);
    else setKeywords((prev) => {
      const index = prev.findIndex((k) => k.keyword.trim().toLowerCase() === targetKw.toLowerCase());
      return index < 0 ? [res.keyword, ...prev] : prev.map((k, i) => i === index ? res.keyword : k);
    });
    refreshGrowthScore();
    return res.recommendation || `Scan recorded for "${targetKw}" (${res.keyword.dataClassification || 'UNAVAILABLE'}).`;
  };

  const handleRefreshAllKeywords = async (): Promise<string> => {
    const companyId = activeCompanyId;
    if (!companyId) throw new Error('Select a company first.');
    const res = await refreshAllKeywordRanksApi(companyId);
    if (!res.success || !Array.isArray(res.keywords)) throw new Error(res.error || 'Rank refresh was not saved.');
    if (activeCompanyIdRef.current !== companyId || workspaceLoadGeneration.current !== auditCallbackGeneration) throw new Error('Workspace changed during refresh.');
    setKeywords(res.keywords);
    refreshGrowthScore();
    return res.message || 'Refresh response received; inspect individual scan statuses.';
  };

  const handleScanSingleKeyword = (kwText: string) => handleAddKeyword(kwText);

  const handleAddCompetitorFromSerp = async (comp: { name: string }) => {
    const companyId = activeCompanyId;
    if (!companyId) throw new Error('Select a company first.');
    if (competitors.some((c) => c.name.trim().toLowerCase() === comp.name.trim().toLowerCase())) {
      throw new Error('This competitor name is already tracked.');
    }
    // Search listings are evidence, not verified tracked identities.
    const res = await apiRequest<{ success: boolean; competitors: CompetitorData[]; error?: string }>(
      `/api/companies/${encodeURIComponent(companyId)}/competitors`,
      { method: 'POST', body: JSON.stringify({ name: comp.name, refreshNow: false }) }
    );
    if (!res.success || !Array.isArray(res.competitors)) throw new Error(res.error || 'Competitor was not saved.');
    if (activeCompanyIdRef.current !== companyId) throw new Error('Workspace changed during request.');
    setCompetitors(res.competitors);
  };

  const handleDeleteKeyword = async (kwId: string): Promise<void> => {
    const companyId = activeCompanyId;
    if (!companyId) throw new Error('Select a company first.');
    const res = await apiRequest<{ success: boolean; keywords: KeywordRank[]; error?: string }>(
      `/api/companies/${encodeURIComponent(companyId)}/keywords/${encodeURIComponent(kwId)}`,
      { method: 'DELETE' }
    );
    if (!res.success || !Array.isArray(res.keywords)) throw new Error(res.error || 'Keyword deletion was not confirmed.');
    if (activeCompanyIdRef.current !== companyId || workspaceLoadGeneration.current !== auditCallbackGeneration) throw new Error('Workspace changed during deletion.');
    setKeywords(res.keywords);
    refreshGrowthScore();
  };

  // Execution is authoritative on the server. Never infer a review or post outcome
  // from an action title or update an unrelated record by array position.
  const safetySwitchInFlight = useRef(false);
  const autonomousCallbackGeneration = workspaceLoadGeneration.current;
  const isCurrentAutonomousWorkspace = () =>
    !!activeCompanyId && activeCompanyIdRef.current === activeCompanyId &&
    workspaceLoadGeneration.current === autonomousCallbackGeneration;

  const handleApproveAction = async (_actionId: string) => {
    const companyId = activeCompanyId;
    if (!companyId || !isCurrentAutonomousWorkspace()) return;
    try {
      const [confirmedReviews, confirmedPosts, result] = await Promise.all([
        fetchCompanyReviews(companyId),
        fetchCompanyPosts(companyId),
        apiRequest<{ success: boolean; actions: AutonomousAction[] }>(
          `/api/autonomous/actions?companyId=${encodeURIComponent(companyId)}`
        ),
      ]);
      if (!isCurrentAutonomousWorkspace()) return;
      if (!result.success || !Array.isArray(result.actions)) {
        throw new Error('Action records could not be confirmed.');
      }
      setReviews(confirmedReviews);
      setContentPosts(confirmedPosts);
      setActions(result.actions);
    } catch {
      if (isCurrentAutonomousWorkspace()) {
        setPostActionError('Execution was reported by the server, but related records could not be refreshed. Reload the workspace to verify.');
      }
    } finally {
      if (isCurrentAutonomousWorkspace()) refreshGrowthScore();
    }
  };

  // Switch to Telegram view if ViewMode is set to telegram
  const handleSafetySwitch = async (kind: 'autopilot' | 'emergency', value: boolean) => {
    if (!isCurrentAutonomousWorkspace() || safetySwitchInFlight.current) return;
    const companyId = activeCompanyId;
    if (!companyId) return;
    safetySwitchInFlight.current = true;
    setPostActionError(null);
    try {
      const data = await apiRequest<{ success: boolean; autopilotEnabled?: boolean; globalEmergencyStop?: boolean; error?: string }>(
        '/api/autonomous/kill-switch',
        { method: 'POST', body: JSON.stringify(kind === 'autopilot' ? { companyId, autopilotEnabled: value } : { emergencyStop: value }) }
      );
      if (!isCurrentAutonomousWorkspace()) return;
      const confirmed = kind === 'autopilot' ? data.autopilotEnabled : data.globalEmergencyStop;
      if (!data.success || confirmed !== value) throw new Error(data.error || 'Safety switch change was not confirmed.');
      if (kind === 'autopilot') setIsAutopilotOn(confirmed);
      else setIsEmergencyPaused(confirmed);
    } catch (err: any) {
      if (isCurrentAutonomousWorkspace()) setPostActionError(err?.message || 'Safety switch update failed.');
    } finally {
      safetySwitchInFlight.current = false;
    }
  };

  const handleHolidayPause = async (value: boolean) => {
    if (!isCurrentAutonomousWorkspace() || safetySwitchInFlight.current || !activeCompanyId) return;
    const companyId = activeCompanyId;
    safetySwitchInFlight.current = true;
    setPostActionError(null);
    try {
      const result = await apiRequest<{ success: boolean; companyId: string; holidayPaused: boolean }>('/api/autonomous/holiday-pause', {
        method: 'POST', body: JSON.stringify({ companyId, holidayPaused: value }),
      });
      if (!isCurrentAutonomousWorkspace()) return;
      if (result.success !== true || result.companyId !== companyId || result.holidayPaused !== value) throw new Error('Holiday pause was not confirmed.');
      setIsHolidayPaused(value);
    } catch (err: any) {
      if (isCurrentAutonomousWorkspace()) setPostActionError(err?.message || 'Holiday pause could not be confirmed.');
    } finally { safetySwitchInFlight.current = false; }
  };

  const renderedTab = viewMode === 'telegram' ? 'telegram' : activeTab;

  // Check if URL indicates an active password reset flow
  const isResetPasswordUrl = typeof window !== 'undefined' && (
    window.location.pathname.includes('reset-password') ||
    new URLSearchParams(window.location.search).has('token')
  );

  // Never render workspace controls until the server has verified the session.
  if (isVerifyingSession) {
    return (
      <div role="status" aria-live="polite" className="min-h-screen flex items-center justify-center bg-slate-50 text-slate-700">
        Verifying session…
      </div>
    );
  }
  if (!user || isResetPasswordUrl) {
    return <AuthScreen onAuthenticated={(u) => { setUser(u); setUserRole(u.role || 'owner'); }} />;
  }

  // No API-capable views, header toggles or live modals are mounted in preview mode.
  if (readOnlyPreview) {
    return (
      <main className="min-h-screen bg-slate-50 p-6">
        <section className="mx-auto max-w-2xl space-y-5 rounded-3xl border border-slate-200 bg-white p-6">
          <div role="status" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
            Read-only preview. These records are not connected to live providers or saved to the workspace.
          </div>
          <h1 className="text-xl font-bold">{readOnlyPreview.label}: {readOnlyPreview.businessName}</h1>
          <dl className="grid grid-cols-2 gap-3">
            {(['reviews', 'leads', 'posts', 'campaigns'] as const).map(key => (
              <div key={key} className="rounded-xl border p-3">
                <dt className="capitalize text-sm text-slate-500">{key}</dt>
                <dd className="text-2xl font-bold">{readOnlyPreview[key]}</dd>
              </div>
            ))}
          </dl>
          <button type="button" disabled={isWorkspaceTransitioning} onClick={handleFactoryReset} className="rounded-xl bg-indigo-600 px-4 py-2 text-white">
            {isWorkspaceTransitioning ? 'Loading…' : 'Return to live workspace'}
          </button>
          <button type="button" disabled={isWorkspaceTransitioning} onClick={handleLogout} className="ml-3 text-sm font-semibold">Sign out</button>
          {postActionError && <p role="alert" className="text-sm text-rose-700">{postActionError}</p>}
        </section>
      </main>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col font-sans selection:bg-indigo-600 selection:text-white">
      {/* Top Header Navigation */}
      <Header
        business={business}
        activeRole={userRole}
        setActiveRole={setUserRole}
        viewMode={viewMode}
        setViewMode={setViewMode}
        isAutopilotOn={isAutopilotOn}
        setIsAutopilotOn={(value) => { void handleSafetySwitch('autopilot', value); }}
        notificationsCount={notificationsCount}
        onClearNotifications={() => setNotificationsCount(0)}
        isEmergencyPaused={isEmergencyPaused}
        setIsEmergencyPaused={(value) => { void handleSafetySwitch('emergency', value); }}
        onOpenOnboarding={() => setIsOnboardingOpen(true)}
        isLiveMode={isLiveMode}
        onOpenResetModal={() => setIsResetModalOpen(true)}
        saveStatus={saveStatus}
        user={user}
        companies={companies}
        activeCompanyId={activeCompanyId || undefined}
        onSelectCompany={handleSelectCompany}
        onOpenCreateCompany={() => setIsCreateCompanyOpen(true)}
        onLogout={handleLogout}
      />


      {isWorkspaceTransitioning && (
        <div role="status" className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/30">
          <div className="rounded-xl bg-white p-4 text-sm font-semibold shadow-lg">Saving settings and switching workspace…</div>
        </div>
      )}

      {/* Main View Shell with Bento Spacing */}
      <div className="flex-1 flex max-w-7xl w-full mx-auto px-3 sm:px-6 py-6 gap-6 items-start">
        {/* Left Navigation Sidebar */}
        <Sidebar
          currentTab={renderedTab as any}
          setCurrentTab={(tab) => {
            setActiveTab(tab as any);
            if (viewMode === 'telegram' && tab !== 'telegram') {
              setViewMode('web');
            }
          }}
          unansweredReviewsCount={scopedReviewEvidence(reviews || [], activeCompanyId || undefined, true).filter(r => !reviewEvidenceState(r).confirmed).length}
          criticalIssuesCount={(auditItems || []).filter((a) => a.severity === 'critical' && !a.resolved).length}
          newLeadsCount={(leads || []).filter((l) => l.stage === 'new').length}
          isAutopilotOn={isAutopilotOn}
        />

        {/* Content Area */}
        <main className="flex-1 min-w-0">
          {/* Emergency Alert Banner if activated */}
          {isEmergencyPaused && (
            <div className="mb-6 bg-rose-50 border border-rose-200 rounded-3xl p-5 flex items-center justify-between shadow-xs">
              <div className="flex items-center gap-3">
                <span className="text-2xl">🛑</span>
                <div>
                  <div className="font-bold text-rose-900 text-sm">Automations Paused via Emergency Stop</div>
                  <div className="text-xs text-rose-700">Scheduled social posts, review replies & WhatsApp broadcasts are temporarily halted.</div>
                </div>
              </div>
              <button
                onClick={() => { void handleSafetySwitch('emergency', false); }}
                className="bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold px-4 py-2 rounded-2xl transition shadow-xs"
              >
                Resume All
              </button>
            </div>
          )}

          {/* Sample Data Demo Banner */}
          {!isLiveMode && (
            <div className="mb-6 bg-amber-50 border border-amber-200 rounded-3xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xs">
              <div className="flex items-start sm:items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <div className="font-bold text-amber-900 text-sm">Sample Data Active</div>
                  <div className="text-xs text-amber-700">
                    Sample data — not yet your real business. All shown metrics and reviews are demonstration fixtures.
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  onClick={() => setIsCreateCompanyOpen(true)}
                  className="bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold px-4 py-2 rounded-xl transition shadow-xs flex items-center gap-1.5"
                >
                  <Building2 className="w-4 h-4" />
                  <span>Set Up Real Business</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* Loading Skeleton during real company data fetch */}
          {isLoadingCompanyData ? (
            <div className="bg-white border border-slate-200 rounded-3xl p-16 text-center space-y-4 shadow-sm">
              <div className="w-12 h-12 rounded-2xl bg-indigo-50 border border-indigo-100 text-indigo-600 flex items-center justify-center mx-auto">
                <Loader2 className="w-6 h-6 animate-spin" />
              </div>
              <div>
                <h3 className="text-base font-black text-slate-900">Loading Company Workspace</h3>
                <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
                  Fetching live metrics, audit checklists, keywords, and CRM leads securely from server...
                </p>
              </div>
            </div>
          ) : workspaceLoadError ? (
            <div role="alert" className="bg-white border border-rose-200 rounded-2xl p-6 space-y-3">
              <p className="text-sm font-semibold text-rose-700">{workspaceLoadError}</p>
              <button className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-sm" onClick={() => {
                const comp = companies.find(c => c.id === activeCompanyId);
                if (comp) handleSelectCompany(comp.id);
                else handleLogout();
              }}>{activeCompanyId && companies.some(c => c.id === activeCompanyId) ? 'Retry workspace load' : 'Sign in again'}</button>
            </div>
          ) : (
            <>
              {postActionError && (
                <div role="alert" className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-white p-3 text-sm text-rose-700">
                  <span>{postActionError}</span>
                  <button type="button" className="font-semibold" onClick={() => setPostActionError(null)}>Dismiss</button>
                </div>
              )}
              {saveStatus === 'error' && (
                <div role="alert" className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-white p-3 text-sm text-rose-700">
                  <span>Settings have not been saved.</span>
                  <button type="button" disabled={isWorkspaceTransitioning} onClick={() => { void flushWorkspaceSettings(); }} className="font-semibold">Retry save</button>
                </div>
              )}
              {/* Active View Router */}
              {viewMode === 'mobile' ? (
                <MobileAppView
                  business={business}
                  growthScore={growthScore}
                  auditItems={auditItems}
                  reviews={reviews}
                  posts={contentPosts}
                  leads={leads}
                  onOpenTelegram={() => setViewMode('telegram')}
                  onNavigateToTab={(tab) => {
                    setActiveTab(tab);
                    setViewMode('web');
                  }}
                  isAutopilotOn={isAutopilotOn}
                />
              ) : (
                <>
                  {renderedTab === 'dashboard' && (
                    <DashboardView
                      key={`dashboard:${activeCompanyId}:${workspaceLoadGeneration.current}`}
                      companyId={activeCompanyId || undefined}
                      business={business}
                      growthScore={growthScore}
                      auditItems={auditItems}
                      reviews={reviews}
                      posts={contentPosts}
                      leads={leads}
                      onNavigate={setActiveTab}
                      onQuickApproveReviews={handleQuickApproveReviews}
                      onPublishPost={handlePublishPost}
                      unansweredReviews={scopedReviewEvidence(reviews || [], activeCompanyId || undefined, true).filter(r => !reviewEvidenceState(r).confirmed).length}
                      newLeadsCount={(leads || []).filter((l) => l.stage === 'new').length}
                    />
                  )}

                  {renderedTab === 'audit' && (
                    <AuditView
                      key={'audit:' + JSON.stringify([activeCompanyId, workspaceLoadGeneration.current])}
                      auditItems={auditItems}
                      growthScore={growthScore}
                      business={business}
                      companyId={activeCompanyId || undefined}
                      onRescanAudit={handleRescanAudit}
                      onNavigate={setActiveTab}
                    />
                  )}

                  {(renderedTab === 'google_profile' || renderedTab === 'google') && (
                    <GoogleProfileView
                      key={'google:' + JSON.stringify([activeCompanyId, workspaceLoadGeneration.current])}
                      onEvidenceChanged={handleGoogleEvidenceChanged}
                      business={business}
                      companyId={activeCompanyId || undefined}
                      onUpdateBusiness={setBusiness}
                      onNavigate={setActiveTab}
                    />
                  )}

                  {(renderedTab === 'local_seo' || renderedTab === 'seo') && (
                    <LocalSeoView
                      keywords={keywords}
                      onAddKeyword={handleAddKeyword}
                      onDeleteKeyword={handleDeleteKeyword}
                      onRefreshAll={handleRefreshAllKeywords}
                      onScanSingle={handleScanSingleKeyword}
                      onAddCompetitor={handleAddCompetitorFromSerp}
                      city={business.city}
                      category={business.category}
                    />
                  )}

                  {renderedTab === 'competitors' && (
                    <CompetitorsView
                      competitors={competitors}
                      companyId={activeCompanyId || undefined}
                      onNavigate={setActiveTab}
                      onUpdateCompetitors={setCompetitors}
                    />
                  )}

                  {renderedTab === 'reviews' && (
                    <ReviewsView
                      key={JSON.stringify([activeCompanyId, workspaceLoadGeneration.current])}
                      reviews={reviews}
                      business={business}
                      companyId={activeCompanyId || undefined}
                      onAddReply={handleAddReviewReply}
                      onAddNewReview={handleAddNewReview}
                      onDeleteReview={handleDeleteReview}
                      onRefreshReviews={() => {
                        const comp = companies.find((c) => c.id === activeCompanyId);
                        if (comp) handleSelectCompany(comp.id);
                      }}
                    />
                  )}

                  {renderedTab === 'content' && (
                    <ContentStudioView
                      key={JSON.stringify([activeCompanyId, workspaceLoadGeneration.current])}
                      business={business}
                      posts={contentPosts}
                      companyId={activeCompanyId || undefined}
                      onAddNewPost={handleAddNewPost}
                      onRefreshPosts={handleRefreshContentPosts}
                      onPublishPost={handleConfirmedPostPublished}
                      onDeletePost={handleConfirmedPostDeleted}
                      onNavigate={setActiveTab}
                      onUpdateBusiness={setBusiness}
                    />
                  )}

                  {renderedTab === 'calendar' && (
                    <CalendarView
                      key={JSON.stringify([activeCompanyId, workspaceLoadGeneration.current])}
                      posts={contentPosts}
                      companyId={activeCompanyId || undefined}
                      onNavigate={setActiveTab}
                      onUpdatePostStatus={handleConfirmedPostPublished}
                      onDeletePost={handleConfirmedPostDeleted}
                      onAddNewPost={handleAddNewPost}
                      onRefreshPosts={handleRefreshContentPosts}
                    />
                  )}

                  {renderedTab === 'campaigns' && (
                    <CampaignsView
                      key={`campaigns:${activeCompanyId}:${workspaceLoadGeneration.current}`}
                      campaigns={campaigns}
                      posts={contentPosts}
                      companyId={activeCompanyId || undefined}
                      onUpdateCampaigns={setCampaigns}
                      onEvidenceChanged={refreshGrowthScore}
                      onAddNewPost={handleAddNewPost}
                      onRefreshPosts={handleRefreshContentPosts}
                      onVerifyPost={(postId) => handlePublishPost(postId, true)}
                      onDeletePost={handleConfirmedPostDeleted}
                    />
                  )}

              {renderedTab === 'leads' && (
                <LeadsCrmView
                  key={`leads:${activeCompanyId}:${workspaceLoadGeneration.current}`}
                  leads={leads}
                  companyId={activeCompanyId || undefined}
                  onLeadAdded={(newLead) => {
                    if (isCurrentLeadWorkspace()) {
                      setLeads(prev => [newLead, ...prev.filter(l => l.id !== newLead.id)]);
                      refreshGrowthScore();
                    }
                  }}
                  onUpdateLeadStage={handleUpdateLeadStage}
                />
              )}

              {renderedTab === 'website' && (
                <WebsiteBuilderView
                  key={`website:${activeCompanyId}:${workspaceLoadGeneration.current}`}
                  business={business}
                  onEvidenceChanged={refreshGrowthScore}
                />
              )}

              {renderedTab === 'telegram' && (
                <TelegramBotView
                  key={JSON.stringify([activeCompanyId, workspaceLoadGeneration.current])}
                  companyId={activeCompanyId || undefined}
                  business={business}
                  onNavigate={setActiveTab}
                />
              )}

              {renderedTab === 'autonomous' && (
                <AutonomousEngineView
                  key={`autonomous:${activeCompanyId}:${workspaceLoadGeneration.current}`}
                  companyId={activeCompanyId || undefined}
                  actions={actions}
                  isHolidayPaused={isHolidayPaused}
                  setIsHolidayPaused={setIsHolidayPaused}
                  isAutopilotOn={isAutopilotOn}
                  setIsAutopilotOn={(value) => { if (isCurrentAutonomousWorkspace()) setIsAutopilotOn(value); }}
                  isEmergencyPaused={isEmergencyPaused}
                  setIsEmergencyPaused={(value) => { if (isCurrentAutonomousWorkspace()) setIsEmergencyPaused(value); }}
                  onApproveAction={handleApproveAction}
                  approvalSettings={approvalSettings}
                  onUpdateApprovalSettings={(value) => { if (isCurrentAutonomousWorkspace()) setApprovalSettings(value); }}
                />
              )}

              {(renderedTab === 'safety' || renderedTab === 'ai_control') && (
                <TrustSafetyView
                  isEmergencyPaused={isEmergencyPaused}
                  setIsEmergencyPaused={(value) => { void handleSafetySwitch('emergency', value); }}
                  isHolidayPaused={isHolidayPaused}
                  setIsHolidayPaused={handleHolidayPause}
                  isAutopilotOn={isAutopilotOn}
                  setIsAutopilotOn={(value) => handleSafetySwitch('autopilot', value)}
                />
              )}

              {renderedTab === 'agency' && (
                <AgencyView
                  business={business}
                  onNavigate={setActiveTab}
                  companies={companies}
                  activeCompanyId={activeCompanyId || undefined}
                  onSelectCompany={handleSelectCompany}
                  onOpenCreateCompany={() => setIsCreateCompanyOpen(true)}
                />
              )}

              {renderedTab === 'integrations' && (
                <IntegrationsView
                  key={`integrations:${activeCompanyId}:${workspaceLoadGeneration.current}`}
                  onEvidenceChanged={refreshGrowthScore}
                  business={business}
                  companyId={activeCompanyId || undefined}
                  onUpdateBusiness={setBusiness}
                />
              )}

              {renderedTab === 'billing' && (
                <BillingAdminView
                  business={business}
                />
              )}

              {renderedTab === 'knowledge' && (
                <KnowledgeBaseView
                  key={JSON.stringify([activeCompanyId, workspaceLoadGeneration.current])}
                  companyId={activeCompanyId || undefined}
                  business={business}
                  documents={knowledgeDocs}
                  faqs={knowledgeFaqs}
                  onUpdateDocuments={(docs) => { if (isCurrentAutonomousWorkspace()) setKnowledgeDocs(docs); }}
                  onUpdateFaqs={(faqs) => { if (isCurrentAutonomousWorkspace()) setKnowledgeFaqs(faqs); }}
                />
              )}
            </>
          )}
            </>
          )}
        </main>
      </div>

      {/* Accessible Footer with Links & Machine-Readable Contact Details */}
      <footer className="max-w-7xl mx-auto px-4 sm:px-6 py-8 border-t border-slate-200 mt-12 text-xs text-slate-500">
        <div className="flex flex-col md:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <span className="font-bold text-slate-800">Aaditech BGA</span>
            <span>•</span>
            <span>Autonomous Business Growth Accelerator</span>
          </div>
          <nav className="flex flex-wrap items-center gap-4 text-xs font-semibold text-slate-600">
            <a href="/about" onClick={(e) => { e.preventDefault(); setInfoModalTab('about'); }} className="hover:text-indigo-600 transition">About</a>
            <a href="/services" onClick={(e) => { e.preventDefault(); setInfoModalTab('services'); }} className="hover:text-indigo-600 transition">Services</a>
            <a href="/pricing" onClick={(e) => { e.preventDefault(); setInfoModalTab('pricing'); }} className="hover:text-indigo-600 transition">Pricing</a>
            <a href="/contact" onClick={(e) => { e.preventDefault(); setInfoModalTab('contact'); }} className="hover:text-indigo-600 transition">Contact</a>
            <a href="/terms" onClick={(e) => { e.preventDefault(); setInfoModalTab('terms'); }} className="hover:text-indigo-600 transition">Terms</a>
            <a href="/privacy" onClick={(e) => { e.preventDefault(); setInfoModalTab('privacy'); }} className="hover:text-indigo-600 transition">Privacy</a>
            <a href="/llms.txt" target="_blank" rel="noopener noreferrer" className="hover:text-indigo-600 transition font-mono text-[11px]">llms.txt</a>
            <a href="/sitemap.xml" target="_blank" rel="noopener noreferrer" className="hover:text-indigo-600 transition font-mono text-[11px]">sitemap.xml</a>
            <a href="/robots.txt" target="_blank" rel="noopener noreferrer" className="hover:text-indigo-600 transition font-mono text-[11px]">robots.txt</a>
            <a href="/.well-known/mcp/server-card.json" target="_blank" rel="noopener noreferrer" className="hover:text-indigo-600 transition font-mono text-[11px]">MCP Card</a>
          </nav>
        </div>
        <div className="mt-4 pt-4 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-3 text-[11px] text-slate-400">
          <div className="flex flex-wrap items-center gap-3">
            <span>Official Support:</span>
            <a href="mailto:contact@aaditechs.in" className="text-indigo-600 hover:underline">contact@aaditechs.in</a>
            <span>•</span>
            <a href="tel:+918898278453" className="text-indigo-600 hover:underline">+91 88982 78453</a>
          </div>
          <div>
            <span>bga.aaditechs.in © {new Date().getFullYear()} Aaditech Solutions Private Limited</span>
          </div>
        </div>
      </footer>

      {/* Public Information Modal (About, Contact, Services, Pricing, Terms, Privacy) */}
      <PublicInfoModal
        isOpen={infoModalTab !== null}
        activeTab={infoModalTab || 'about'}
        onClose={() => setInfoModalTab(null)}
        onSelectTab={setInfoModalTab}
      />

      {/* 5-Minute Onboarding & Setup Wizard (Section 3 & 72) */}
      <OnboardingModal
        isOpen={isOnboardingOpen}
        onClose={() => setIsOnboardingOpen(false)}
        business={business}
        onComplete={(updated) => setBusiness(updated)}
      />

      {/* Floating 24/7 Ask AI Copilot (Section 24 & 66) */}
      <aside aria-label="Ask AI Copilot Floating Action" className="fixed bottom-6 right-6 z-40">
        <button
          onClick={() => setIsAskAiOpen(true)}
          className="group flex items-center gap-2.5 bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-3 rounded-full shadow-xl hover:shadow-2xl transition-all duration-200 transform hover:scale-105 border border-indigo-400/30"
        >
          <div className="w-6 h-6 rounded-full bg-white/20 flex items-center justify-center">
            <Sparkles className="w-3.5 h-3.5 text-white animate-pulse" />
          </div>
          <span className="font-bold text-xs sm:text-sm tracking-wide">Ask AI Copilot</span>
          <span className="hidden sm:inline-block bg-indigo-800/80 text-[10px] font-mono px-2 py-0.5 rounded-full text-indigo-200 border border-indigo-700">
            24/7
          </span>
        </button>
      </aside>

      <AskAiModal
        key={JSON.stringify([activeCompanyId, workspaceLoadGeneration.current])}
        companyId={activeCompanyId || undefined}
        isOpen={isAskAiOpen}
        onClose={() => setIsAskAiOpen(false)}
        business={business}
      />

      {/* First Company Setup Wizard if zero companies exist */}
      <CreateCompanyModal
        isOpen={companies.length === 0 && !loadingCompanies}
        isFirstCompany={true}
        onCompanyCreated={handleCompanyCreated}
      />

      {/* Add New Company Modal triggered from Header dropdown */}
      <CreateCompanyModal
        isOpen={isCreateCompanyOpen}
        isFirstCompany={false}
        onClose={() => setIsCreateCompanyOpen(false)}
        onCompanyCreated={handleCompanyCreated}
      />

      {/* Complete System Reset & Mode Controller (Section 83) */}
      <ResetSystemModal
        isOpen={isResetModalOpen}
        onClose={() => setIsResetModalOpen(false)}
        isLiveMode={isLiveMode}
        onFactoryReset={handleFactoryReset}
        onLoadDemoData={handleLoadDemoData}
        onImportData={handleImportData}
        currentState={{
          business,
          reviews,
          leads,
          posts: contentPosts,
          campaigns,
          actions,
          auditItems,
          growthScore,
        }}
      />
    </div>
  );
}
