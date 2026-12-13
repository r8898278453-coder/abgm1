import React, { useState, useEffect } from 'react';
import {
  Calendar as CalendarIcon,
  Sparkles,
  CheckCircle2,
  Clock,
  Filter,
  Plus,
  RefreshCw,
  Send,
  Database,
  Trash2,
  Check,
  AlertTriangle,
  X,
  Loader2,
  Eye,
  Download,
  Image as ImageIcon,
  Film,
} from 'lucide-react';
import { ContentPost } from '../types';
import {
  createContentPostApi,
  updatePostStatusApi,
  updateContentDraftApi,
  type ContentDraftFields,
  deleteContentPostApi,
  publishContentPostApi,
  reconcileContentPostApi,
} from '../services/authService';

interface CalendarViewProps {
  posts: ContentPost[];
  companyId?: string;
  onRefreshPosts?: () => Promise<boolean>;
  onNavigate: (tab: any) => void;
  onUpdatePostStatus?: (postId: string, status?: ContentPost['status']) => void;
  onDeletePost?: (postId: string) => void;
  onAddNewPost?: (post: ContentPost) => void;
}

// Templates are proposals, not generated AI content or provider-confirmed publications.
export function buildCalendarDrafts(now = new Date()): Array<Partial<ContentPost>> {
  const dateAfter = (days: number) => {
    const date = new Date(now);
    date.setDate(date.getDate() + days);
    return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
  };
  return [
    { title: 'Business introduction', type: 'announcement', platforms: ['google'], caption: 'Introduce your business and explain how customers can contact you.', scheduledDate: dateAfter(2), timeSlot: '10:00 AM', status: 'draft' },
    { title: 'Frequently asked question', type: 'educational', platforms: ['instagram'], caption: 'Answer a common customer question with a helpful tip and an approved image.', scheduledDate: dateAfter(9), timeSlot: '05:00 PM', status: 'draft' },
    { title: 'Service spotlight', type: 'service', platforms: ['google'], caption: 'Describe a service you offer, using accurate details and an approved call to action.', scheduledDate: dateAfter(16), timeSlot: '11:30 AM', status: 'draft' },
  ];
}

// Normalize existing local clock labels for an HTML time input.
export function draftEditorTime(slot: string): string {
  const match = slot?.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
  if (!match) return '';
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  if (minute > 59 || (match[3] ? hour < 1 || hour > 12 : hour > 23)) return '';
  if (match[3]) hour = hour % 12 + (match[3].toUpperCase() === 'PM' ? 12 : 0);
  return String(hour).padStart(2, '0') + ':' + match[2];
}

export const CalendarView: React.FC<CalendarViewProps> = ({
  posts,
  companyId,
  onNavigate,
  onUpdatePostStatus,
  onDeletePost,
  onAddNewPost,
  onRefreshPosts,
}) => {
  const [localPosts, setLocalPosts] = useState<ContentPost[]>(posts || []);
  const [selectedPlatform, setSelectedPlatform] = useState<'all' | 'google' | 'instagram' | 'whatsapp' | 'facebook'>('all');
  const [isPlanning, setIsPlanning] = useState(false);
  const [planSuccessToast, setPlanSuccessToast] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [isPublishingId, setIsPublishingId] = useState<string | null>(null);
  const [isDeletingId, setIsDeletingId] = useState<string | null>(null);
  const [selectedPreviewPost, setSelectedPreviewPost] = useState<ContentPost | null>(null);
  const [editingDraft, setEditingDraft] = useState<{ id: string; expectedStatus: 'draft' | 'pending_approval'; fields: ContentDraftFields } | null>(null);
  const [savingDraft, setSavingDraft] = useState(false);
  const draftEditInFlight = React.useRef(false);

  useEffect(() => {
    setLocalPosts(posts || []);
  }, [posts]);

  const schedulingInFlight = React.useRef(false);
  const [schedulingPostId, setSchedulingPostId] = useState<string | null>(null);

  const openDraftEditor = (post: ContentPost) => {
    if (!companyId || (post.status !== 'draft' && post.status !== 'pending_approval')) return;
    setEditingDraft({ id: post.id, expectedStatus: post.status,
      fields: { title: post.title, caption: post.caption, scheduledDate: post.scheduledDate, timeSlot: draftEditorTime(post.timeSlot) } });
    setActionError(null);
  };

  const handleSaveDraft = async () => {
    if (!companyId || !editingDraft || draftEditInFlight.current) return;
    const original = localPosts.find(p => p.id === editingDraft.id);
    if (!original || original.status !== editingDraft.expectedStatus) {
      setActionError('Draft state changed; refresh before editing.');
      return;
    }
    draftEditInFlight.current = true;
    setSavingDraft(true);
    setActionError(null);
    try {
      const fields = await updateContentDraftApi(original.id, companyId, editingDraft.expectedStatus, editingDraft.fields);
      if (!fields) {
        setActionError('Draft save not confirmed. Refresh before retrying.');
        return;
      }
      const updated = { ...original, ...fields };
      setLocalPosts(prev => prev.map(p => p.id === original.id ? updated : p));
      onAddNewPost?.(updated);
      setEditingDraft(null);
      setPlanSuccessToast('Draft corrections saved. Review and schedule when ready.');
    } catch {
      setActionError('Draft save could not be confirmed.');
    } finally {
      draftEditInFlight.current = false;
      setSavingDraft(false);
    }
  };

  const [refreshingPosts, setRefreshingPosts] = useState(false);
  const refreshPostsInFlight = React.useRef(false);
  const handleRefreshPosts = async () => {
    if (!companyId || !onRefreshPosts || refreshPostsInFlight.current || isPlanning || isPublishingId || isDeletingId || schedulingPostId || editingDraft || savingDraft) return;
    refreshPostsInFlight.current = true;
    setRefreshingPosts(true);
    try {
      const ok = await onRefreshPosts();
      setActionError(ok ? null : 'Post refresh not confirmed. Try again.');
      if (ok) setPlanSuccessToast('Saved post records refreshed.');
    } catch {
      setActionError('Post refresh could not be confirmed.');
    } finally {
      refreshPostsInFlight.current = false;
      setRefreshingPosts(false);
    }
  };

  const handleScheduleDraft = async (postId: string, target: 'scheduled' | 'draft') => {
    const post = localPosts.find(p => p.id === postId);
    if (!companyId || !post || schedulingInFlight.current || isPublishingId || isDeletingId) return;
    if (target === 'scheduled' ? !['draft', 'pending_approval'].includes(post.status) : post.status !== 'scheduled') return;
    schedulingInFlight.current = true;
    setSchedulingPostId(postId);
    setActionError(null);
    try {
      const confirmed = await updatePostStatusApi(postId, target, companyId, post.status);
      if (!confirmed) {
        setActionError('Schedule change not confirmed. Refresh the workspace before retrying.');
        return;
      }
      setLocalPosts(prev => prev.map(p => p.id === postId ? { ...p, status: target } : p));
      onUpdatePostStatus?.(postId, target);
      setPlanSuccessToast(target === 'scheduled' ? 'Post scheduled for its saved date and time.' : 'Post returned to draft.');
    } catch {
      setActionError('Schedule change could not be confirmed.');
    } finally {
      schedulingInFlight.current = false;
      setSchedulingPostId(null);
    }
  };

  const handlePublishPost = async (postId: string) => {
    const post = localPosts.find(p => p.id === postId);
    if (!companyId || !post || isPublishingId || schedulingInFlight.current || !['scheduled', 'failed', 'unknown'].includes(post.status)) return;
    const reconcile = post.status === 'unknown';
    setIsPublishingId(postId);
    setActionError(null);
    try {
      const resp = reconcile
        ? await reconcileContentPostApi(postId, companyId)
        : await publishContentPostApi(postId, companyId);
      const outcome = resp.result?.overallStatus;
      const status = (outcome === 'PUBLISHED' && resp.success) || (outcome === 'SKIPPED_ALREADY_PUBLISHED' && resp.result?.finalPostStatus === 'published') ? 'published'
        : outcome === 'FAILED' ? 'failed'
        : outcome === 'UNKNOWN' ? 'unknown' : null;
      if (status) {
        setLocalPosts(prev => prev.map(p => p.id === postId ? { ...p, status } : p));
        onUpdatePostStatus?.(postId, status);
      }
      if (status === 'published') {
        setPlanSuccessToast(resp.result?.message || 'Publication verified by provider.');
        setTimeout(() => setPlanSuccessToast(null), 4000);
      } else {
        setActionError(resp.result?.message || resp.error || 'Publication not confirmed. Check provider status before retrying.');
        if (!status && !reconcile && outcome !== 'IN_PROGRESS' && outcome !== 'SKIPPED_NOT_ELIGIBLE') {
          setLocalPosts(prev => prev.map(p => p.id === postId ? { ...p, status: 'unknown' as const } : p));
          onUpdatePostStatus?.(postId, 'unknown');
        }
      }
    } catch (err: any) {
      setActionError(err?.message || 'Publishing status could not be confirmed.');
      if (!reconcile) {
        setLocalPosts(prev => prev.map(p => p.id === postId ? { ...p, status: 'unknown' as const } : p));
        onUpdatePostStatus?.(postId, 'unknown');
      }
    } finally {
      setIsPublishingId(null);
    }
  };

  const handleDeletePost = async (postId: string, title: string) => {
    try {
      if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
        if (!window.confirm(`Delete post "${title}" from MySQL database?`)) return;
      }
    } catch {
      // In restricted iframe environments where confirm is disabled, proceed
    }

    const previous = [...localPosts];
    // Optimistic UI update
    setLocalPosts((prev) => prev.filter((p) => p.id !== postId));
    setIsDeletingId(postId);
    setActionError(null);

    try {
      const ok = await deleteContentPostApi(postId, companyId);
      if (!ok) throw new Error('Delete failed on server');
      setPlanSuccessToast('✓ Post deleted from MySQL database.');
      setTimeout(() => setPlanSuccessToast(null), 3000);
      onDeletePost?.(postId);
    } catch (err: any) {
      console.error('Failed to delete post in MySQL:', err);
      setLocalPosts(previous);
      setActionError(`Failed to delete post: ${err?.message || 'Server error'}. Post restored.`);
    } finally {
      setIsDeletingId(null);
    }
  };

  const planningInFlight = React.useRef(false);
  const handlePlanNextMonth = async () => {
    if (!companyId || planningInFlight.current) return;
    planningInFlight.current = true;
    setIsPlanning(true);
    setActionError(null);
    setPlanSuccessToast(null);
    const proposed = buildCalendarDrafts();
    let saved = 0;
    let failed = 0;
    let skipped = 0;
    try {
      for (const item of proposed) {
        if (localPosts.some(p => p.title === item.title && p.scheduledDate === item.scheduledDate)) {
          skipped++;
          continue;
        }
        try {
          const created = await createContentPostApi({ ...item, companyId, status: 'draft' });
          if (!created?.id || created.status !== 'draft') { failed++; continue; }
          saved++;
          setLocalPosts(prev => [created, ...prev.filter(p => p.id !== created.id)]);
          onAddNewPost?.(created);
        } catch { failed++; }
      }
      if (saved) setPlanSuccessToast(`${saved} template draft(s) saved for review; nothing automatically scheduled.`);
      if (failed) setActionError(`${failed} draft save(s) not confirmed. Refresh before retrying.`);
      else if (skipped === proposed.length) setPlanSuccessToast('Matching drafts already exist for these dates.');
    } finally {
      planningInFlight.current = false;
      setIsPlanning(false);
    }
  };

  const filteredPosts = localPosts.filter((post) => {
    if (selectedPlatform === 'all') return true;
    return post.platforms?.some((p) => p.toLowerCase().includes(selectedPlatform));
  });

  return (
    <div className="space-y-6 pb-12">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-black text-slate-900 flex items-center gap-2">
              <CalendarIcon className="w-7 h-7 text-indigo-600" />
              30-Day Content Calendar & Planner
            </h1>
            <span className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 shadow-2xs">
              <Database className="w-3 h-3 text-emerald-600" />
              Workspace posts
            </span>
          </div>
          <p className="text-slate-500 text-xs sm:text-sm mt-0.5">
            View saved content and create template drafts for the next 30 days. Review before publishing.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {onRefreshPosts && (
            <button type="button" onClick={() => { void handleRefreshPosts(); }}
              disabled={!companyId || refreshingPosts || Boolean(isPlanning || isPublishingId || isDeletingId || schedulingPostId || editingDraft || savingDraft)}
              className="flex items-center gap-1.5 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-700 disabled:opacity-50">
              <RefreshCw className={`w-4 h-4 ${refreshingPosts ? 'animate-spin' : ''}`} />
              {refreshingPosts ? 'Refreshing…' : 'Refresh Posts'}
            </button>
          )}
          <button
            onClick={() => onNavigate('content')}
            className="flex items-center gap-1.5 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-bold px-3.5 py-2.5 rounded-xl transition shadow-xs"
          >
            <Plus className="w-3.5 h-3.5 text-indigo-600" />
            <span>New Post Creative</span>
          </button>
          <button
            onClick={handlePlanNextMonth}
            disabled={isPlanning || !companyId}
            className="flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold px-4 py-2.5 rounded-xl transition shadow-xs w-fit disabled:opacity-50"
          >
            {isPlanning ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            <span>{isPlanning ? 'Saving to MySQL...' : 'Create 3 Template Drafts'}</span>
          </button>
        </div>
      </div>

      {/* Dynamic Generation Success Banner */}
      {planSuccessToast && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 px-4 py-3 rounded-2xl flex items-center justify-between text-xs font-bold animate-in fade-in shadow-xs">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
            <span>{planSuccessToast}</span>
          </div>
          <button
            onClick={() => setPlanSuccessToast(null)}
            className="text-emerald-700 hover:text-emerald-950 font-black px-2 py-0.5 rounded-md hover:bg-emerald-100"
          >
            ✕
          </button>
        </div>
      )}

      {/* Action Error Banner */}
      {actionError && (
        <div className="bg-rose-50 border border-rose-200 text-rose-900 px-4 py-3 rounded-2xl flex items-center justify-between text-xs font-bold animate-in fade-in shadow-xs">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 flex-shrink-0" />
            <span>{actionError}</span>
          </div>
          <button
            onClick={() => setActionError(null)}
            className="text-rose-700 hover:text-rose-950 font-black px-2 py-0.5 rounded-md hover:bg-rose-100"
          >
            ✕
          </button>
        </div>
      )}

      {/* Filter Bar Bento Card */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-2 text-xs">
          <span className="text-slate-500 font-bold">Filter Channel:</span>
          {(['all', 'google', 'instagram', 'whatsapp', 'facebook'] as const).map((plat) => (
            <button
              key={plat}
              onClick={() => setSelectedPlatform(plat)}
              className={`px-3 py-1.5 rounded-xl font-bold capitalize transition ${
                selectedPlatform === plat
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {plat}
            </button>
          ))}
        </div>

        <div className="text-xs text-slate-500 font-medium flex items-center gap-3">
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" /> Published
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-indigo-500" /> Scheduled
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-slate-400" /> Draft
          </span>
        </div>
      </div>

      {/* Active MySQL Content Posts Queue Section */}
      {filteredPosts.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-3xl p-6 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-bold text-slate-900 uppercase tracking-wider flex items-center gap-2">
                <Database className="w-4 h-4 text-emerald-600" />
                Live MySQL Scheduled & Published Queue ({filteredPosts.length})
              </h2>
            </div>
            <button
              onClick={() => onNavigate('content')}
              className="text-xs font-bold text-indigo-600 hover:text-indigo-700"
            >
              Manage in Content Studio →
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {filteredPosts.map((post) => (
              <div
                key={post.id}
                className="bg-indigo-50/40 border border-indigo-200/80 rounded-2xl p-4 text-xs flex flex-col justify-between space-y-3 hover:border-indigo-400 transition shadow-2xs"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-slate-900 text-sm">{post.scheduledDate}</span>
                    <span className="text-[10px] font-mono text-slate-400">ID: {post.id}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-slate-500 flex items-center gap-1 font-medium">
                      <Clock className="w-3 h-3 text-slate-400" /> {post.timeSlot}
                    </span>
                    <span
                      className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full uppercase tracking-wider ${
                        post.status === 'published'
                          ? 'bg-emerald-100 text-emerald-800'
                          : post.status === 'publishing'
                          ? 'bg-amber-100 text-amber-800 animate-pulse'
                          : post.status === 'failed'
                          ? 'bg-rose-100 text-rose-800'
                          : post.status === 'unknown'
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-indigo-100 text-indigo-800'
                      }`}
                    >
                      {post.status}
                    </span>
                    <button
                      onClick={() => handleDeletePost(post.id, post.title)}
                      disabled={isDeletingId === post.id}
                      className="text-slate-400 hover:text-rose-600 p-1 rounded-lg hover:bg-rose-50 transition ml-0.5 disabled:opacity-50"
                      title="Delete Post from MySQL"
                    >
                      <Trash2 className={`w-3.5 h-3.5 ${isDeletingId === post.id ? 'animate-pulse text-rose-500' : ''}`} />
                    </button>
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="text-sm font-bold text-slate-900">{post.title}</div>
                  {post.headline && (
                    <div className="text-xs text-indigo-900 font-medium">{post.headline}</div>
                  )}
                  <div className="text-xs text-slate-600 line-clamp-2 leading-relaxed">
                    {post.caption}
                  </div>
                </div>

                {/* Media Thumbnail Preview */}
                {post.imageUrl && (
                  <div className="flex items-center gap-3 bg-white/80 p-2 rounded-2xl border border-indigo-100">
                    <img
                      src={post.imageUrl}
                      alt={post.title}
                      className="w-14 h-14 object-cover rounded-xl border border-slate-200 shrink-0 bg-slate-100"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                        {post.imageUrl.includes('/generated/') ? (
                          <span className="text-indigo-600 font-black flex items-center gap-1">
                            <Sparkles className="w-3 h-3 text-amber-500" />
                            1080×1080 Branded Graphic
                          </span>
                        ) : (
                          <span>Post Media</span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedPreviewPost(post)}
                        className="mt-1 text-xs font-bold text-indigo-600 hover:text-indigo-800 flex items-center gap-1 transition"
                      >
                        <Eye className="w-3 h-3" />
                        <span>Preview Creative</span>
                      </button>
                    </div>
                  </div>
                )}

                <div className="pt-2.5 border-t border-indigo-100 flex items-center justify-between">
                  <div className="flex items-center gap-1">
                    {post.platforms?.map((plat) => (
                      <span
                        key={plat}
                        className="text-[10px] text-indigo-700 bg-white border border-indigo-200 px-2 py-0.5 rounded-full uppercase font-bold"
                      >
                        {plat}
                      </span>
                    ))}
                  </div>

                  <div className="flex items-center gap-2">
                    {(['draft', 'pending_approval', 'scheduled'].includes(post.status)) && (
                      <button type="button"
                        disabled={Boolean(schedulingPostId || isPublishingId || isDeletingId) || !companyId}
                        onClick={() => { void handleScheduleDraft(post.id, post.status === 'scheduled' ? 'draft' : 'scheduled'); }}
                        className="px-2.5 py-1 border border-indigo-200 text-indigo-700 rounded-lg text-xs font-bold disabled:opacity-50">
                        {schedulingPostId === post.id ? 'Saving…' : post.status === 'scheduled' ? 'Return to Draft' : 'Approve & Schedule'}
                      </button>
                    )}
                    {(['scheduled', 'failed', 'unknown'].includes(post.status)) && (
                      <button
                        onClick={() => handlePublishPost(post.id)}
                        disabled={Boolean(isPublishingId || schedulingPostId) || !companyId}
                        className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold transition shadow-2xs flex items-center gap-1 disabled:opacity-50"
                      >
                        <Check className="w-3 h-3" />
                        <span>{isPublishingId === post.id ? (post.status === 'unknown' ? 'Checking...' : 'Publishing...') : post.status === 'unknown' ? 'Verify Status' : post.status === 'failed' ? 'Retry Publish' : 'Publish Now'}</span>
                      </button>
                    )}
                    {(post.status === 'draft' || post.status === 'pending_approval') && (
                      <button type="button"
                        disabled={!companyId || Boolean(schedulingPostId || isPublishingId || isDeletingId || savingDraft)}
                        onClick={() => openDraftEditor(post)}
                        className="text-[11px] text-indigo-600 hover:text-indigo-800 font-bold disabled:opacity-50">
                        Edit Draft
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {filteredPosts.length === 0 && (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 text-sm text-slate-600">
          No saved posts match this channel. Create a creative or save template drafts for review.
        </div>
      )}

      {editingDraft && (
        <div role="dialog" aria-modal="true" aria-label="Edit saved draft" className="fixed inset-0 z-50 bg-slate-950/70 flex items-center justify-center p-4">
          <form className="bg-white rounded-2xl max-w-xl w-full p-5 space-y-4" onSubmit={e => { e.preventDefault(); void handleSaveDraft(); }}>
            <h2 className="font-bold text-slate-900">Edit saved draft</h2>
            <p className="text-xs text-slate-600">Times are India time (IST). Saving does not publish or approve this draft.</p>
            {actionError && <p role="alert" className="text-sm text-rose-700">{actionError}</p>}
            <label className="block text-sm font-semibold">Title
              <input required maxLength={255} disabled={savingDraft} value={editingDraft.fields.title}
                onChange={e => setEditingDraft(prev => prev && ({ ...prev, fields: { ...prev.fields, title: e.target.value } }))}
                className="block w-full border rounded-lg p-2 mt-1" />
            </label>
            <label className="block text-sm font-semibold">Caption
              <textarea required minLength={3} maxLength={5000} rows={4} disabled={savingDraft} value={editingDraft.fields.caption}
                onChange={e => setEditingDraft(prev => prev && ({ ...prev, fields: { ...prev.fields, caption: e.target.value } }))}
                className="block w-full border rounded-lg p-2 mt-1" />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-sm font-semibold">Date
                <input required type="date" disabled={savingDraft} value={editingDraft.fields.scheduledDate}
                  onChange={e => setEditingDraft(prev => prev && ({ ...prev, fields: { ...prev.fields, scheduledDate: e.target.value } }))}
                  className="block w-full border rounded-lg p-2 mt-1" />
              </label>
              <label className="block text-sm font-semibold">Time (IST)
                <input required type="time" disabled={savingDraft} value={editingDraft.fields.timeSlot}
                  onChange={e => setEditingDraft(prev => prev && ({ ...prev, fields: { ...prev.fields, timeSlot: e.target.value } }))}
                  className="block w-full border rounded-lg p-2 mt-1" />
              </label>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" disabled={savingDraft} onClick={() => setEditingDraft(null)} className="border rounded-lg px-4 py-2 text-sm">Cancel</button>
              <button type="submit" disabled={savingDraft} className="bg-indigo-600 text-white rounded-lg px-4 py-2 text-sm font-bold disabled:opacity-50">{savingDraft ? 'Saving…' : 'Save Draft'}</button>
            </div>
          </form>
        </div>
      )}

      {/* Full-Screen Creative Preview Modal */}
      {selectedPreviewPost && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 sm:p-6 animate-in fade-in duration-200">
          <div className="bg-white rounded-3xl max-w-2xl w-full shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[90vh]">
            <div className="p-4 sm:p-5 border-b border-slate-100 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-indigo-600" />
                <h3 className="font-bold text-sm text-slate-900">Creative Preview</h3>
                <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800">
                  {selectedPreviewPost.status}
                </span>
              </div>
              <button
                onClick={() => setSelectedPreviewPost(null)}
                className="text-slate-400 hover:text-slate-600 p-1.5 rounded-xl hover:bg-slate-200 transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-6">
              {/* Attached MP4 Reel Video if available */}
              {selectedPreviewPost.videoUrl && (
                <div className="bg-slate-950 rounded-2xl p-4 border border-slate-800 space-y-3 max-w-sm mx-auto">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-white flex items-center gap-1.5 uppercase tracking-wider">
                      <Film className="w-3.5 h-3.5 text-rose-500" />
                      15s Remotion MP4 Reel
                    </span>
                    <a
                      href={selectedPreviewPost.videoUrl}
                      download={`reel-${selectedPreviewPost.id}.mp4`}
                      target="_blank"
                      rel="noreferrer"
                      className="text-[11px] font-bold text-emerald-400 hover:text-emerald-300 flex items-center gap-1"
                    >
                      <Download className="w-3 h-3" />
                      Download MP4
                    </a>
                  </div>
                  <div className="relative w-[180px] aspect-[9/16] mx-auto rounded-xl overflow-hidden bg-black shadow-lg border border-slate-700">
                    <video
                      src={selectedPreviewPost.videoUrl}
                      controls
                      playsInline
                      loop
                      className="w-full h-full object-cover"
                    />
                  </div>
                </div>
              )}

              {/* Media Preview Box */}
              {selectedPreviewPost.imageUrl && (
                <div className="relative rounded-2xl overflow-hidden bg-slate-950 border border-slate-200 shadow-md aspect-square max-w-sm mx-auto flex items-center justify-center">
                  <img
                    src={selectedPreviewPost.imageUrl}
                    alt={selectedPreviewPost.title}
                    className="w-full h-full object-contain"
                  />
                  <div className="absolute top-3 right-3 flex items-center gap-2">
                    <a
                      href={selectedPreviewPost.imageUrl}
                      download={`creative-${selectedPreviewPost.id}.png`}
                      target="_blank"
                      rel="noreferrer"
                      className="bg-slate-900/80 hover:bg-slate-900 text-white p-2 rounded-xl backdrop-blur-sm shadow-md transition flex items-center gap-1 text-xs font-bold"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download PNG</span>
                    </a>
                  </div>
                </div>
              )}

              {/* Post Details */}
              <div className="space-y-3 bg-slate-50 p-4 rounded-2xl border border-slate-200">
                <div className="font-bold text-base text-slate-900">{selectedPreviewPost.title}</div>
                {selectedPreviewPost.headline && (
                  <div className="text-xs font-bold text-indigo-700 bg-indigo-50 px-2.5 py-1 rounded-lg inline-block">
                    Headline: {selectedPreviewPost.headline}
                  </div>
                )}
                <p className="text-xs text-slate-700 leading-relaxed whitespace-pre-line">
                  {selectedPreviewPost.caption}
                </p>

                {selectedPreviewPost.cta && (
                  <div className="pt-2 border-t border-slate-200 flex items-center justify-between text-xs">
                    <span className="font-bold text-slate-500 uppercase tracking-wider text-[10px]">Call To Action:</span>
                    <span className="font-bold text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-full border border-emerald-200">
                      {selectedPreviewPost.cta}
                    </span>
                  </div>
                )}

                {selectedPreviewPost.hashtags && selectedPreviewPost.hashtags.length > 0 && (
                  <div className="flex flex-wrap gap-1 pt-2">
                    {selectedPreviewPost.hashtags.map((tag, i) => (
                      <span key={i} className="text-[10px] text-indigo-600 bg-white border border-indigo-100 px-2 py-0.5 rounded-md font-medium">
                        {tag}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="p-4 border-t border-slate-100 bg-slate-50 flex items-center justify-between">
              <div className="text-xs text-slate-500 font-medium">
                Scheduled for {selectedPreviewPost.timeSlot}
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    setSelectedPreviewPost(null);
                    onNavigate('content');
                  }}
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold transition shadow-xs"
                >
                  Edit in Content Studio →
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
