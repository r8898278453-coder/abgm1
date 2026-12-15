import { AuthUser, CompanyRecord, LeadItem, ReviewItem, ContentPost, CompanyAsset, SocialTemplate, InternalCampaign, ExternalAdCampaign } from '../types';
import { API_BASE_URL } from '../config/apiConfig';

const TOKEN_KEY = 'abga_auth_token';
const USER_KEY = 'abga_user_profile';
const ACTIVE_COMPANY_KEY = 'abga_active_company_id';

export function getStoredToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setStoredSession(token: string, user: AuthUser) {
  try {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(USER_KEY, JSON.stringify(user));
  } catch (err) {
    console.warn('Failed to save session to localStorage:', err);
  }
}

export function getStoredUser(): AuthUser | null {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function clearStoredSession() {
  try {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    localStorage.removeItem(ACTIVE_COMPANY_KEY);
  } catch (err) {
    console.warn('Failed to clear session:', err);
  }
}

export function getStoredActiveCompanyId(): string | null {
  try {
    return localStorage.getItem(ACTIVE_COMPANY_KEY);
  } catch {
    return null;
  }
}

export function setStoredActiveCompanyId(companyId: string) {
  try {
    localStorage.setItem(ACTIVE_COMPANY_KEY, companyId);
  } catch (err) {
    console.warn('Failed to save active company ID:', err);
  }
}

// Fetch helper with Authorization Bearer header
export async function apiRequest<T>(url: string, options: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string>),
  };

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const resolvedUrl = url.startsWith('/') ? `${API_BASE_URL}${url}` : url;

  const response = await fetch(resolvedUrl, {
    ...options,
    headers,
  });

  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error || `Request failed with status ${response.status}`);
  }
  return data;
}

// ---------------- AUTH APIS ---------------- //

export async function loginUser(credentials: { email: string; password: string }): Promise<{ user: AuthUser; token: string }> {
  const res = await apiRequest<{ success: boolean; user: AuthUser; token: string }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify(credentials),
  });
  setStoredSession(res.token, res.user);
  return { user: res.user, token: res.token };
}

export async function registerUser(data: {
  email: string;
  password: string;
  full_name: string;
  role?: 'owner' | 'manager' | 'agency';
}): Promise<{ user: AuthUser; token: string }> {
  const res = await apiRequest<{ success: boolean; user: AuthUser; token: string }>('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify(data),
  });
  setStoredSession(res.token, res.user);
  return { user: res.user, token: res.token };
}

export async function checkAuthSession(): Promise<AuthUser | null> {
  const token = getStoredToken();
  if (!token) {
    clearStoredSession();
    return null;
  }

  try {
    const res = await apiRequest<{ success: boolean; user: AuthUser }>('/api/auth/me');
    // Do not let a late response restore or clear a different login.
    if (getStoredToken() !== token) return null;
    if (res.success === true && res.user && typeof res.user.id === 'string' && res.user.id.trim()) {
      localStorage.setItem(USER_KEY, JSON.stringify(res.user));
      return res.user;
    }
  } catch {
    // An unverified session must not unlock the workspace.
  }
  if (getStoredToken() === token) clearStoredSession();
  return null;
}

export async function requestPasswordResetApi(email: string): Promise<{ success: boolean; message: string }> {
  return await apiRequest<{ success: boolean; message: string }>('/api/auth/forgot-password', {
    method: 'POST',
    body: JSON.stringify({ email }),
  });
}

export async function resetPasswordApi(token: string, newPassword: string): Promise<{ success: boolean; message: string }> {
  return await apiRequest<{ success: boolean; message: string }>('/api/auth/reset-password', {
    method: 'POST',
    body: JSON.stringify({ token, newPassword }),
  });
}

// ---------------- COMPANY MANAGEMENT APIS ---------------- //

export async function fetchUserCompanies(): Promise<CompanyRecord[]> {
  const res = await apiRequest<{ success: boolean; companies: CompanyRecord[] }>('/api/companies');
  if (res.success !== true || !Array.isArray(res.companies) ||
      res.companies.some(c => !c || typeof c.id !== 'string' || !c.id)) {
    throw new Error('Company list was not confirmed');
  }
  return res.companies;
}

export async function createCompanyApi(data: {
  name: string;
  legal_name?: string;
  category: string;
  city: string;
  phone?: string;
  website?: string;
  google_place_id?: string;
}): Promise<CompanyRecord> {
  const res = await apiRequest<{ success: boolean; company: CompanyRecord }>('/api/companies', {
    method: 'POST',
    body: JSON.stringify(data),
  });
  return res.company;
}

export async function fetchCompanyData(companyId: string): Promise<any | null> {
  const res = await apiRequest<{ success: boolean; company: CompanyRecord; data: any }>(
    `/api/companies/${encodeURIComponent(companyId)}/data`);
  if (res.success !== true || res.company?.id !== companyId ||
      (res.data !== null && (!res.data || typeof res.data !== 'object' || Array.isArray(res.data) ||
        (res.data.company_id !== undefined && res.data.company_id !== companyId)))) {
    throw new Error('Company workspace response was not confirmed');
  }
  return res.data;
}

export async function saveCompanyData(companyId: string, payload: any): Promise<boolean> {
  try {
    const res = await apiRequest<{ success: boolean }>(`/api/companies/${encodeURIComponent(companyId)}/data`, {
      method: 'PUT',
      body: JSON.stringify({ data: payload }),
    });
    return res.success === true;
  } catch (err) {
    console.warn('Failed to save company data:', err);
    return false;
  }
}

export async function fetchCompanyLeads(companyId?: string): Promise<LeadItem[]> {
  const url = companyId ? `/api/leads?companyId=${encodeURIComponent(companyId)}` : '/api/leads';
  const res = await apiRequest<{ success: boolean; leads: any[] }>(url);
  if (res.success !== true || !Array.isArray(res.leads) ||
      res.leads.some(l => !l || typeof l.id !== 'string' || !l.id ||
        (companyId !== undefined && l.company_id !== companyId))) {
    throw new Error('Company lead list was not confirmed');
  }
  return res.leads.map(l => ({
    id: l.id,
    name: l.name,
    phone: l.phone,
    email: l.email ?? null,
    serviceRequested: l.service ?? null,
    date: l.created_at && Number.isFinite(Date.parse(l.created_at))
      ? new Date(l.created_at).toLocaleDateString('en-IN', { month: 'short', day: 'numeric' }) : null,
    source: typeof l.source === 'string' && l.source.trim() ? l.source : 'Unknown',
    intentScore: typeof l.intent_score === 'number' && Number.isFinite(l.intent_score) && l.intent_score >= 0 && l.intent_score <= 100 ? l.intent_score : null,
    stage: l.stage || 'new',
    notes: [l.company, l.budget, l.notes].filter(Boolean).join(' • '),
    aiSuggestedReply: l.ai_suggested_reply || '',
  }));
}

export async function updateLeadStageApi(
  leadId: string,
  stage: LeadItem['stage'],
  companyId?: string
): Promise<{ success: boolean; lead: any }> {
  const res = await apiRequest<{ success: boolean; lead: any }>(`/api/leads/${encodeURIComponent(leadId)}/stage${companyId ? `?companyId=${encodeURIComponent(companyId)}` : ''}`, {
    method: 'PATCH',
    body: JSON.stringify({ stage }),
  });
  if (res.success !== true || res.lead?.id !== leadId || res.lead?.stage !== stage || (companyId !== undefined && res.lead?.company_id !== companyId)) throw new Error('Lead stage update was not confirmed');
  return res;
}

// ---------------- REVIEWS API CLIENT (MYSQL-BACKED) ---------------- //

export function mapPersistedReview(r: any): ReviewItem {
  const numeric = typeof r.rating === 'number' || (typeof r.rating === 'string' && r.rating.trim()) ? Number(r.rating) : null;
  const rating = numeric !== null && Number.isInteger(numeric) && numeric >= 1 && numeric <= 5 ? numeric : null;
  const provenance = ['USER_ENTERED', 'GOOGLE_VERIFIED', 'FACEBOOK_VERIFIED', 'OTHER_PROVIDER_VERIFIED'].includes(r.provenance_status) ? r.provenance_status : 'UNKNOWN';
  const replyStatus = ['LOCAL_ONLY', 'GOOGLE_PUBLISHED', 'GOOGLE_VERIFIED', 'FAILED', 'DISPATCH_RESERVED'].includes(r.reply_status) ? r.reply_status : null;
  return { id: r.id, author: r.author || 'Anonymous Customer', rating, date: r.date || null,
    relativeTime: r.relative_time || null, content: r.content || '', sentiment: r.sentiment || null,
    topic: r.topic || 'General', isOperationalIssue: Boolean(r.is_operational_issue),
    replied: r.replied === true || r.replied === 1, replyText: r.reply_text || null,
    replyDate: r.reply_date || null, replyStatus, source: r.source || 'unknown',
    provenanceStatus: provenance, externalReviewId: r.external_review_id || null, retrievedAt: r.retrieved_at || null };
}
export function isConfirmedLocalReviewReply(res: any, companyId: string, reviewId: string, text: string): boolean {
  const row = res?.review;
  return !!companyId && res?.success === true && res.companyId === companyId && res.reviewId === reviewId &&
    row?.id === reviewId && row.company_id === companyId && row.reply_status === 'LOCAL_ONLY' &&
    (row.replied === true || row.replied === 1) && row.reply_text === text;
}

export async function fetchCompanyReviews(companyId?: string): Promise<ReviewItem[]> {
    const url = companyId ? `/api/reviews?companyId=${encodeURIComponent(companyId)}` : '/api/reviews';
    const res = await apiRequest<{ success: boolean; companyId: string; reviews: any[] }>(url);
    if (res.success !== true || !Array.isArray(res.reviews) || (companyId !== undefined && res.companyId !== companyId) ||
        res.reviews.some(row => !row || typeof row.id !== 'string' || (companyId !== undefined && row.company_id !== companyId))) {
      throw new Error('Company reviews response was not confirmed');
    }
    return res.reviews.map(mapPersistedReview);
}
export async function createReviewApi(review: Partial<ReviewItem> & { companyId?: string }): Promise<ReviewItem | null> {
  try {
    const res = await apiRequest<{ success: boolean; review: any }>('/api/reviews', {
      method: 'POST',
      body: JSON.stringify({
        companyId: review.companyId,
        author: review.author,
        rating: typeof review.rating === 'number' ? review.rating : (review.rating ? Number(review.rating) : null),
        content: review.content,
        date: review.date || null,
        relative_time: review.relativeTime,
        sentiment: review.sentiment,
        topic: review.topic,
        is_operational_issue: review.isOperationalIssue,
        source: review.source || 'manual',
      }),
    });
    if (res.success === true && review.companyId && res.review?.company_id === review.companyId &&
        typeof res.review.id === 'string' && res.review.id && res.review.provenance_status === 'USER_ENTERED') {
      return mapPersistedReview(res.review);
    }
    return null;
  } catch (err) {
    console.warn('Failed to create review in MySQL:', err);
    return null;
  }
}

export async function replyToReviewApi(reviewId: string, replyText: string, companyId?: string): Promise<ReviewItem | null> {
  try {
    if (!companyId) return null;
    const res = await apiRequest<{ success: boolean; review: any }>(`/api/reviews/${encodeURIComponent(reviewId)}/reply`, {
      method: 'POST',
      body: JSON.stringify({ replyText, companyId }),
    });
    return isConfirmedLocalReviewReply(res, companyId, reviewId, replyText.trim()) ? mapPersistedReview(res.review) : null;
  } catch (err) {
    console.warn('Failed to save review reply to MySQL:', err);
    return null;
  }
}

export async function reconcileReviewReplyApi(reviewId: string, companyId: string): Promise<ReviewItem> {
  const result = await apiRequest<any>(`/api/reviews/${encodeURIComponent(reviewId)}/reconcile`, {
    method: 'POST', body: JSON.stringify({ companyId }),
  });
  const row = result?.review;
  if (result?.success !== true || result.code !== 'CONFIRMED' || result.companyId !== companyId ||
      result.reviewId !== reviewId || row?.id !== reviewId || row.company_id !== companyId ||
      row.reply_status !== 'GOOGLE_PUBLISHED' || row.replied !== true ||
      typeof row.reply_text !== 'string' || !row.reply_text.trim())
    throw new Error('Review readback persistence not confirmed. Do not resend.');
  return mapPersistedReview(row);
}

export async function deleteReviewApi(reviewId: string, companyId?: string): Promise<boolean> {
  try {
    const url = companyId
      ? `/api/reviews/${encodeURIComponent(reviewId)}?companyId=${encodeURIComponent(companyId)}`
      : `/api/reviews/${encodeURIComponent(reviewId)}`;
    if (!companyId) return false;
    const res = await apiRequest<{ success: boolean; companyId: string; reviewId: string }>(url, { method: 'DELETE' });
    return res.success === true && res.companyId === companyId && res.reviewId === reviewId;
  } catch (err) {
    console.warn('Failed to delete review from MySQL:', err);
    return false;
  }
}

// ---------------- CONTENT POSTS API CLIENT (MYSQL-BACKED) ---------------- //

export async function fetchCompanyPosts(companyId?: string): Promise<ContentPost[]> {
    const url = companyId ? `/api/content-posts?companyId=${encodeURIComponent(companyId)}` : '/api/content-posts';
    const res = await apiRequest<{ success: boolean; companyId: string; posts: any[] }>(url);
    if (res.success !== true || !Array.isArray(res.posts) || (companyId !== undefined && res.companyId !== companyId) ||
        res.posts.some(row => !row || typeof row.id !== 'string' || (companyId !== undefined && row.company_id !== companyId))) {
      throw new Error('Company posts response was not confirmed');
    }
      return res.posts.map((p) => ({
        id: p.id,
        company_id: p.company_id,
        companyId: p.company_id,
        campaign_id: p.campaign_id ?? null,
        campaignId: p.campaign_id ?? null,
        title: p.title || 'Campaign Post',
        type: p.type || 'offer',
        platforms: Array.isArray(p.platforms) ? p.platforms : [p.channel || 'google'],
        headline: p.headline || '',
        caption: p.caption,
        cta: p.cta || '',
        hashtags: Array.isArray(p.hashtags) ? p.hashtags : [],
        imageUrl: p.image_url || '',
        videoUrl: p.video_url || undefined,
        status: p.status || 'scheduled',
        scheduledDate: p.scheduled_date || (p.scheduled_time ? p.scheduled_time.split(' ')[0] : 'Scheduled'),
        timeSlot: p.time_slot || '10:00 AM',
        reelScript: p.reel_script || undefined,
      }));
}
// Retain the same key for an unconfirmed save of identical content in this app session.
const pendingContentSaveKeys = new Map<string, string>();

export async function createContentPostApi(post: Partial<ContentPost> & { companyId?: string }): Promise<ContentPost | null> {
  if (!(post.companyId || post.company_id)) return null;
  try {
    const payload = {
        companyId: post.companyId || post.company_id,
        campaignId: post.campaignId || post.campaign_id || undefined,
        title: post.title,
        type: post.type,
        platforms: post.platforms,
        headline: post.headline,
        caption: post.caption,
        cta: post.cta,
        image_url: post.imageUrl,
        video_url: post.videoUrl,
        status: post.status,
        scheduled_date: post.scheduledDate,
        time_slot: post.timeSlot,
        hashtags: post.hashtags,
        reel_script: post.reelScript,
    };
    const fingerprint = JSON.stringify(payload);
    let requestKey = pendingContentSaveKeys.get(fingerprint);
    if (!requestKey) {
      requestKey = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('');
      pendingContentSaveKeys.set(fingerprint, requestKey);
    }
    const res = await apiRequest<{ success: boolean; post: any }>('/api/content-posts', {
      method: 'POST',
      body: JSON.stringify({ ...payload, requestKey }),
    });
    if (res.success && res.post) {
      const p = res.post;
      if (typeof p.id !== 'string' || !p.id || p.company_id !== (post.companyId || post.company_id) ||
          (p.campaign_id ?? null) !== (post.campaignId || post.campaign_id || null)) return null;
      if (pendingContentSaveKeys.get(fingerprint) === requestKey) pendingContentSaveKeys.delete(fingerprint);
      return {
        id: p.id,
        company_id: p.company_id,
        companyId: p.company_id,
        campaign_id: p.campaign_id ?? null,
        campaignId: p.campaign_id ?? null,
        title: p.title || 'Campaign Post',
        type: p.type || 'offer',
        platforms: Array.isArray(p.platforms) ? p.platforms : [p.channel || 'google'],
        headline: p.headline || '',
        caption: p.caption,
        cta: p.cta || '',
        hashtags: Array.isArray(p.hashtags) ? p.hashtags : [],
        imageUrl: p.image_url || '',
        videoUrl: p.video_url || undefined,
        status: p.status,
        scheduledDate: p.scheduled_date,
        timeSlot: p.time_slot,
        reelScript: p.reel_script,
      };
    }
    return null;
  } catch (err) {
    console.warn('Failed to create content post in MySQL:', err);
    return null;
  }
}

export type ContentDraftFields = Pick<ContentPost, 'title' | 'caption' | 'scheduledDate' | 'timeSlot'>;

export async function updateContentDraftApi(
  postId: string, companyId: string, expectedStatus: 'draft' | 'pending_approval', fields: ContentDraftFields
): Promise<ContentDraftFields | null> {
  if (!companyId) return null;
  try {
    const res = await apiRequest<ContentDraftFields & { success: boolean; postId: string; companyId: string; status: string }>(
      `/api/content-posts/${encodeURIComponent(postId)}/draft`, {
        method: 'PATCH', body: JSON.stringify({ ...fields, companyId, expectedStatus }),
      }
    );
    if (res.success !== true || res.postId !== postId || res.companyId !== companyId || res.status !== expectedStatus ||
        typeof res.title !== 'string' || typeof res.caption !== 'string' ||
        res.scheduledDate !== fields.scheduledDate || res.timeSlot !== fields.timeSlot) return null;
    return { title: res.title, caption: res.caption, scheduledDate: res.scheduledDate, timeSlot: res.timeSlot };
  } catch { return null; }
}

export async function updatePostStatusApi(postId: string, status: string, companyId?: string, expectedStatus?: ContentPost['status']): Promise<boolean> {
  if (!companyId) return false;
  try {
    const res = await apiRequest<{ success: boolean; postId: string; companyId: string; status: string }>(`/api/content-posts/${encodeURIComponent(postId)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status, companyId, expectedStatus }),
    });
    return res.success === true && res.postId === postId && res.companyId === companyId && res.status === status;
  } catch (err) {
    console.warn('Failed to update post status in MySQL:', err);
    return false;
  }
}

export async function publishContentPostApi(postId: string, companyId?: string, force?: boolean): Promise<{ success: boolean; result?: any; error?: string }> {
  try {
    const res = await apiRequest<{ success: boolean; result?: any; error?: string }>(`/api/content-posts/${encodeURIComponent(postId)}/publish`, {
      method: 'POST',
      body: JSON.stringify({ companyId, force }),
    });
    if (res.result?.postId !== postId || (companyId !== undefined && res.result?.companyId !== companyId)) {
      throw new Error('Publishing response identity could not be confirmed.');
    }
    return res;
  } catch (err: any) {
    return { success: false, error: err?.message || 'Publishing request failed' };
  }
}

export async function reconcileContentPostApi(postId: string, companyId: string): Promise<{ success: boolean; result?: any; error?: string }> {
  try {
    const response = await apiRequest<{ success: boolean; result?: any; error?: string }>(`/api/content-posts/${encodeURIComponent(postId)}/reconcile`, {
      method: 'POST',
      body: JSON.stringify({ companyId }),
    });
    if (response.result?.postId !== postId || response.result?.companyId !== companyId) {
      throw new Error('Reconciliation response identity could not be confirmed.');
    }
    return response;
  } catch (err: any) {
    return { success: false, error: err?.message || 'Publishing status verification failed' };
  }
}

export async function getPublishingHistoryApi(postId: string): Promise<{ success: boolean; records: any[] }> {
  try {
    const res = await apiRequest<{ success: boolean; records: any[] }>(`/api/content-posts/${encodeURIComponent(postId)}/publishing-history`);
    return { success: Boolean(res.success), records: res.records || [] };
  } catch {
    return { success: false, records: [] };
  }
}

export async function deleteContentPostApi(postId: string, companyId?: string): Promise<boolean> {
  try {
    const url = companyId
      ? `/api/content-posts/${encodeURIComponent(postId)}?companyId=${encodeURIComponent(companyId)}`
      : `/api/content-posts/${encodeURIComponent(postId)}`;
    const res = await apiRequest<{ success: boolean }>(url, { method: 'DELETE' });
    return Boolean(res.success);
  } catch (err) {
    console.warn('Failed to delete content post from MySQL:', err);
    return false;
  }
}

// ---------------- INTERNAL & EXTERNAL CAMPAIGN SERVICES ---------------- //

export async function getInternalCampaignsApi(companyId?: string): Promise<InternalCampaign[]> {
  if (!companyId) throw new Error('Select a company first.');
  const url = `/api/campaigns/internal?company_id=${encodeURIComponent(companyId)}`;
  {
    const res = await apiRequest<{ success: boolean; companyId: string; campaigns: any[] }>(url);
    if (res.success === true && res.companyId === companyId && Array.isArray(res.campaigns) && res.campaigns.every(c => c.company_id === companyId)) {
      return res.campaigns.map((c) => ({
        id: c.id,
        companyId: c.company_id,
        name: c.name,
        objective: c.objective,
        status: c.status,
        startDate: c.start_date,
        endDate: c.end_date,
        plannedBudget: Number(c.planned_budget) || 0,
        channels: Array.isArray(c.channels) ? c.channels : [],
        externalCampaignId: c.external_campaign_id || null,
        createdAt: c.created_at,
        updatedAt: c.updated_at,
      }));
    }
    throw new Error('Internal campaign scope not confirmed.');
  }
}

export async function createInternalCampaignApi(campaign: Partial<InternalCampaign> & { company_id?: string }): Promise<InternalCampaign | null> {
  if (!(campaign.companyId || campaign.company_id)) return null;
  try {
    const res = await apiRequest<{ success: boolean; campaign: any }>('/api/campaigns/internal', {
      method: 'POST',
      body: JSON.stringify({
        company_id: campaign.companyId || campaign.company_id,
        name: campaign.name,
        objective: campaign.objective,
        status: campaign.status || 'active',
        start_date: campaign.startDate,
        end_date: campaign.endDate,
        planned_budget: campaign.plannedBudget,
        channels: campaign.channels,
        external_campaign_id: campaign.externalCampaignId,
      }),
    });
    if (res.success === true && res.campaign?.id && res.campaign.company_id === (campaign.companyId || campaign.company_id)) {
      const c = res.campaign;
      return {
        id: c.id,
        companyId: c.company_id,
        name: c.name,
        objective: c.objective,
        status: c.status,
        startDate: c.start_date,
        endDate: c.end_date,
        plannedBudget: Number(c.planned_budget) || 0,
        channels: Array.isArray(c.channels) ? c.channels : [],
        externalCampaignId: c.external_campaign_id || null,
        createdAt: c.created_at,
        updatedAt: c.updated_at,
      };
    }
    return null;
  } catch (err) {
    console.warn('Failed to create internal campaign:', err);
    return null;
  }
}

export async function updateInternalCampaignApi(
  id: string,
  updates: Partial<InternalCampaign>,
  companyId?: string
): Promise<boolean> {
  if (!companyId) return false;
  try {
    const payload: any = { company_id: companyId };
    if (updates.name !== undefined) payload.name = updates.name;
    if (updates.objective !== undefined) payload.objective = updates.objective;
    if (updates.status !== undefined) payload.status = updates.status;
    if (updates.startDate !== undefined) payload.start_date = updates.startDate;
    if (updates.endDate !== undefined) payload.end_date = updates.endDate;
    if (updates.plannedBudget !== undefined) payload.planned_budget = updates.plannedBudget;
    if (updates.channels !== undefined) payload.channels = updates.channels;
    if (updates.externalCampaignId !== undefined) payload.external_campaign_id = updates.externalCampaignId;

    const res = await apiRequest<{ success: boolean; companyId: string; campaignId: string; externalCampaignId?: string | null }>(`/api/campaigns/internal/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
    return res.success === true && res.companyId === companyId && res.campaignId === id;
  } catch (err) {
    console.warn('Failed to update internal campaign:', err);
    return false;
  }
}

export async function deleteInternalCampaignApi(id: string, companyId?: string): Promise<boolean> {
  if (!companyId) return false;
  try {
    const url = companyId
      ? `/api/campaigns/internal/${encodeURIComponent(id)}?company_id=${encodeURIComponent(companyId)}`
      : `/api/campaigns/internal/${encodeURIComponent(id)}`;
    const res = await apiRequest<{ success: boolean; companyId: string; campaignId: string; externalCampaignId?: string | null }>(url, { method: 'DELETE' });
    return res.success === true && res.companyId === companyId && res.campaignId === id;
  } catch (err) {
    console.warn('Failed to delete internal campaign:', err);
    return false;
  }
}

export async function getExternalAdCampaignsApi(companyId?: string): Promise<ExternalAdCampaign[]> {
  if (!companyId) throw new Error('Select a company first.');
  const res = await apiRequest<{ success: boolean; companyId: string; campaigns: any[] }>(
    '/api/campaigns/external?company_id=' + encodeURIComponent(companyId));
  if (res.success !== true || res.companyId !== companyId || !Array.isArray(res.campaigns) ||
      res.campaigns.some(c => c.company_id !== companyId)) throw new Error('Ad telemetry scope not confirmed.');
  const metric = (v: unknown): number | 'UNAVAILABLE' =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 'UNAVAILABLE';
  return res.campaigns.map(c => {
    let evidence: any = null;
    try { evidence = typeof c.raw_metrics_json === 'string' ? JSON.parse(c.raw_metrics_json) : c.raw_metrics_json; } catch {}
    const row = Array.isArray(evidence?.data) && evidence.data.length === 1 && !evidence.paging?.next ? evidence.data[0] : null;
    const moneyConfirmed = c.provider === 'meta_ads' && row?.account_currency === 'INR' &&
      /^\d{4}-\d{2}-\d{2}$/.test(row.date_start || '') && /^\d{4}-\d{2}-\d{2}$/.test(row.date_stop || '') &&
      row.date_start <= row.date_stop && typeof c.spend === 'number' && Number(row.spend) === c.spend &&
      row.spend != null && row.spend !== '';
    const spend = moneyConfirmed ? metric(c.spend) : 'UNAVAILABLE';
    const revenue = moneyConfirmed && c.revenue_attribution_status === 'VERIFIED' ? metric(c.revenue) : 'UNAVAILABLE';
    return {
      id: c.id, companyId: c.company_id, internalCampaignId: c.internal_campaign_id || null,
      provider: c.provider, externalCampaignId: c.external_campaign_id, name: c.name, status: c.status,
      fetchedAt: c.fetched_at, spend, impressions: metric(c.impressions), clicks: metric(c.clicks),
      conversions: c.conversion_tracking_status === 'ACTIVE' ? metric(c.conversions) : 'UNAVAILABLE',
      conversionTrackingStatus: c.conversion_tracking_status || 'UNAVAILABLE',
      revenue, revenueAttributionStatus: revenue === 'UNAVAILABLE' ? 'UNAVAILABLE' : 'VERIFIED',
      roas: typeof spend === 'number' && spend > 0 && typeof revenue === 'number'
        ? Number((revenue / spend).toFixed(2)) : 'UNAVAILABLE',
      rawMetricsJson: c.raw_metrics_json,
    };
  });
}

export async function syncExternalAdCampaignsApi(
  companyId?: string,
  provider = 'meta_ads'
): Promise<{ success: boolean; syncResult?: any; error?: string }> {
  if (!companyId) return { success: false, error: 'Select a company first.' };
  try {
    const res = await apiRequest<{ success: boolean; companyId: string; provider: string; syncResult?: any; error?: string }>('/api/campaigns/external/sync', {
      method: 'POST',
      body: JSON.stringify({ company_id: companyId, provider }),
    });
    if (res.companyId !== companyId || res.provider !== provider) return { success: false, error: 'Provider sync response was not confirmed.' };
    return res;
  } catch (err: any) {
    return { success: false, error: err?.message || 'Sync request failed' };
  }
}

export async function linkInternalToExternalCampaignApi(
  internalId: string,
  externalCampaignId: string | null,
  companyId?: string
): Promise<boolean> {
  if (!companyId) return false;
  try {
    const res = await apiRequest<{ success: boolean; companyId: string; campaignId: string; externalCampaignId?: string | null }>(`/api/campaigns/internal/${encodeURIComponent(internalId)}/link-external`, {
      method: 'POST',
      body: JSON.stringify({ external_campaign_id: externalCampaignId, company_id: companyId }),
    });
    return res.success === true && res.companyId === companyId && res.campaignId === internalId && res.externalCampaignId === externalCampaignId;
  } catch (err) {
    console.warn('Failed to link internal to external campaign:', err);
    return false;
  }
}

// ---------------- WHATSAPP CLOUD & RAZORPAY INTEGRATION SERVICES ---------------- //

export interface WhatsAppSendResult {
  success: boolean;
  method?: 'meta_cloud_api' | 'wa_link';
  messageId?: string;
  recipient?: string;
  message?: string;
  waLink?: string;
  error?: string;
  fallbackNotice?: string;
}

export async function sendWhatsAppMessageApi(payload: {
  to: string;
  message?: string;
  templateName?: string;
  languageCode?: string;
  templateParams?: string[];
  components?: any[];
  mediaType?: 'image' | 'video' | 'document' | 'audio';
  mediaUrl?: string;
  caption?: string;
  companyId?: string;
}): Promise<WhatsAppSendResult> {
  try {
    const res = await apiRequest<WhatsAppSendResult>('/api/whatsapp/send', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return res;
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || 'Failed to dispatch WhatsApp message',
    };
  }
}

export interface WhatsAppBroadcastResult {
  success: boolean;
  campaignName?: string;
  totalRecipients?: number;
  successCount?: number;
  failCount?: number;
  configured?: boolean;
  results?: Array<{
    recipient: string;
    success: boolean;
    messageId?: string;
    waLink?: string;
    error?: string;
  }>;
  error?: string;
}

export async function broadcastWhatsAppApi(payload: {
  recipients: Array<string | { phone: string; name?: string }>;
  message?: string;
  templateName?: string;
  languageCode?: string;
  templateParams?: string[];
  mediaType?: 'image' | 'video' | 'document' | 'audio';
  mediaUrl?: string;
  campaignName?: string;
  companyId?: string;
}): Promise<WhatsAppBroadcastResult> {
  try {
    const res = await apiRequest<WhatsAppBroadcastResult>('/api/whatsapp/broadcast', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return res;
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || 'Failed to broadcast WhatsApp campaign',
    };
  }
}

export async function getWhatsAppStatusApi(companyId?: string): Promise<{
  configured: boolean;
  phoneNumberId?: string | null;
  wabaId?: string | null;
}> {
  try {
    const url = companyId ? `/api/whatsapp/status?companyId=${encodeURIComponent(companyId)}` : '/api/whatsapp/status';
    const res = await apiRequest<{ success: boolean; configured: boolean; phoneNumberId?: string; wabaId?: string }>(url);
    return {
      configured: Boolean(res.configured),
      phoneNumberId: res.phoneNumberId || null,
      wabaId: res.wabaId || null,
    };
  } catch {
    return { configured: false };
  }
}

// ---------------- META SOCIAL INTEGRATION SERVICES (FACEBOOK & INSTAGRAM) ---------------- //

export interface MetaSocialPublishResult {
  success: boolean;
  configured?: boolean;
  message?: string;
  results?: {
    facebook?: { success: boolean; id?: string; error?: string };
    instagram?: { success: boolean; id?: string; error?: string };
  };
  error?: string;
}

export async function publishToMetaSocialApi(payload: {
  content: string;
  caption?: string;
  imageUrl?: string;
  videoUrl?: string;
  platforms?: Array<'facebook' | 'instagram' | 'whatsapp' | 'google'>;
  companyId?: string;
  postId?: string;
}): Promise<MetaSocialPublishResult> {
  try {
    const res = await apiRequest<MetaSocialPublishResult>('/api/meta/publish-post', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return res;
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || 'Failed to publish to Meta Social channels',
    };
  }
}

export async function getMetaSocialStatusApi(companyId?: string): Promise<{
  configured: boolean;
  pageId?: string | null;
  instagramId?: string | null;
}> {
  try {
    const url = companyId ? `/api/meta/status?companyId=${encodeURIComponent(companyId)}` : '/api/meta/status';
    const res = await apiRequest<{ success: boolean; configured: boolean; pageId?: string; instagramId?: string }>(url);
    return {
      configured: Boolean(res.configured),
      pageId: res.pageId || null,
      instagramId: res.instagramId || null,
    };
  } catch {
    return { configured: false };
  }
}

export interface RazorpayOrderResult {
  success: boolean;
  order?: any;
  keyId?: string;
  mode?: string;
  error?: string;
}

export async function createRazorpayOrderApi(payload: {
  amount: number;
  currency?: string;
  receipt?: string;
  notes?: Record<string, any>;
  companyId?: string;
}): Promise<RazorpayOrderResult> {
  try {
    const res = await apiRequest<RazorpayOrderResult>('/api/razorpay/create-order', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return res;
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to create Razorpay order' };
  }
}

export async function verifyRazorpayPaymentApi(payload: {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature?: string;
  companyId?: string;
  leadId?: string;
  planName?: string;
  amount?: number;
}): Promise<{ success: boolean; verified: boolean; paymentId?: string; message?: string; error?: string }> {
  try {
    const res = await apiRequest<any>('/api/razorpay/verify-payment', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return res;
  } catch (err: any) {
    return { success: false, verified: false, error: err?.message || 'Verification failed' };
  }
}

export async function createPaymentLinkApi(payload: {
  amount: number;
  description: string;
  customerName?: string;
  customerPhone?: string;
  customerEmail?: string;
  companyId?: string;
  leadId?: string;
}): Promise<{
  success: boolean;
  shortUrl?: string;
  paymentLinkId?: string;
  companyId?: string;
  upiUri?: string;
  method?: string;
  amount?: number;
  error?: string;
}> {
  try {
    const res = await apiRequest<any>('/api/razorpay/create-payment-link', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return res;
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to create payment link' };
  }
}

export async function getRazorpayStatusApi(companyId?: string): Promise<{
  configured: boolean;
  isLive: boolean;
  keyId?: string | null;
  mode: string;
}> {
  try {
    const url = companyId ? `/api/razorpay/status?companyId=${encodeURIComponent(companyId)}` : '/api/razorpay/status';
    const res = await apiRequest<{ success: boolean; configured: boolean; isLive: boolean; keyId?: string; mode: string }>(url);
    return {
      configured: Boolean(res.configured),
      isLive: Boolean(res.isLive),
      keyId: res.keyId || null,
      mode: res.mode || 'UNCONFIGURED',
    };
  } catch {
    return { configured: false, isLive: false, mode: 'UNCONFIGURED' };
  }
}

export interface TelegramNotifyResult {
  success: boolean;
  error?: string;
  companyId?: string;
  code?: string;
  messageId?: number;
}

export async function sendTelegramNotifyApi(message: string, companyId: string): Promise<TelegramNotifyResult> {
  try {
    if (!companyId) return { success: false, error: 'Select a workspace first' };
    const res = await apiRequest<TelegramNotifyResult>('/api/telegram/notify', {
      method: 'POST',
      body: JSON.stringify({ message, companyId }),
    });
    return res.success === true && res.companyId === companyId && res.code === 'ACCEPTED' &&
      Number.isSafeInteger(res.messageId) && Number(res.messageId) > 0 ? res :
      { success: false, error: 'Telegram acceptance could not be confirmed; check the chat before retrying.' };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || 'Failed to dispatch Telegram alert',
    };
  }
}

export interface GoogleProfileData {
  place_id: string;
  name?: string;
  rating?: number | null;
  user_ratings_total?: number;
  formatted_phone_number?: string | null;
  formatted_address?: string | null;
  website?: string | null;
  url?: string | null;
  opening_hours?: {
    open_now?: boolean;
    weekday_text: string[];
    periods?: any[];
  } | null;
  business_status?: string;
  photos_count?: number;
  photos?: Array<{ photo_reference: string; width: number; height: number }>;
  reviews?: Array<{
    author_name: string;
    author_url?: string;
    profile_photo_url?: string;
    rating: number;
    text: string;
    relative_time_description?: string;
    time?: number;
  }>;
}

export interface GoogleProfileResponse {
  success: boolean;
  companyId?: string;
  reviewSyncStatus?: 'CONFIRMED' | 'FAILED';
  configured: boolean;
  cached?: boolean;
  cachedAt?: string;
  warning?: string;
  error?: string;
  message?: string;
  newReviewsSynced?: number | null;
  syncedReviewsCount?: number | null;
  data?: GoogleProfileData;
}

export async function getGoogleProfileApi(companyId: string, refresh = false): Promise<GoogleProfileResponse> {
  const query = refresh ? '?refresh=true' : '';
  return apiRequest<GoogleProfileResponse>(`/api/companies/${encodeURIComponent(companyId)}/google-profile${query}`);
}

export async function syncGoogleProfileApi(companyId: string): Promise<GoogleProfileResponse> {
  return apiRequest<GoogleProfileResponse>(`/api/companies/${encodeURIComponent(companyId)}/google-profile/sync`, {
    method: 'POST',
  });
}

// ---------------- LOCAL SEO & GOOGLE MAPS RANK RADAR APIS ---------------- //

export interface RankRadarScanResponse {
  success: boolean;
  keyword?: any;
  keywords?: any[];
  competitors?: any[];
  recommendation?: string;
  message?: string;
  error?: string;
}

export async function scanKeywordRankApi(
  companyId: string,
  keyword: string,
  city?: string
): Promise<RankRadarScanResponse> {
  return apiRequest<RankRadarScanResponse>(`/api/companies/${encodeURIComponent(companyId)}/rank-radar/scan`, {
    method: 'POST',
    body: JSON.stringify({ keyword, city }),
  });
}

export async function refreshAllKeywordRanksApi(companyId: string): Promise<RankRadarScanResponse> {
  return apiRequest<RankRadarScanResponse>(`/api/companies/${encodeURIComponent(companyId)}/rank-radar/refresh-all`, {
    method: 'POST',
  });
}

// ---------------- BRAND MEDIA ASSETS APIS ---------------- //

export async function uploadCompanyAssetApi(
  companyId: string,
  file: File,
  assetType: 'logo' | 'photo',
  label?: string
): Promise<{ success: boolean; asset: CompanyAsset; message?: string }> {
  const token = getStoredToken();
  const formData = new FormData();
  formData.append('file', file);
  formData.append('asset_type', assetType);
  if (label) {
    formData.append('label', label);
  }

  const headers: Record<string, string> = {};
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const resolvedUrl = `${API_BASE_URL}/api/companies/${encodeURIComponent(companyId)}/assets`;
  const response = await fetch(resolvedUrl, {
    method: 'POST',
    headers,
    body: formData,
  });

  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error || `Asset upload failed with status ${response.status}`);
  }
  return data;
}

export async function fetchCompanyAssetsApi(companyId: string): Promise<CompanyAsset[]> {
  const res = await apiRequest<{ success: boolean; assets: CompanyAsset[] }>(
    `/api/companies/${encodeURIComponent(companyId)}/assets`
  );
  return res.assets || [];
}

export async function deleteCompanyAssetApi(companyId: string, assetId: string): Promise<boolean> {
  const res = await apiRequest<{ success: boolean; message: string }>(
    `/api/companies/${encodeURIComponent(companyId)}/assets/${encodeURIComponent(assetId)}`,
    {
      method: 'DELETE',
    }
  );
  return res.success;
}

// ---------------- SOCIAL TEMPLATE & CREATIVE RENDERING ENGINE APIS ---------------- //

export interface RenderCreativePayload {
  templateId?: string;
  paletteId?: string;
  contentType?: string;
  headline: string;
  caption?: string;
  ctaText?: string;
  companyId?: string;
  companyName?: string;
  photoUrl?: string;
  logoUrl?: string;
  primaryColor?: string;
  secondaryColor?: string;
  tag?: string;
}

export interface RenderCreativeResponse {
  success: boolean;
  imageUrl: string;
  templateId: string;
  templateName: string;
  paletteId?: string;
  paletteName?: string;
  paletteCategory?: string;
  paletteColors?: {
    primary: string;
    secondary: string;
    accent: string;
    text: string;
  };
  companyId: string;
  filename: string;
  sizeBytes?: number;
  error?: string;
}

export async function fetchTemplatesApi(): Promise<SocialTemplate[]> {
  const res = await apiRequest<{ success: boolean; templates: SocialTemplate[] }>('/api/ai/templates');
  return res.templates || [];
}

export async function renderCreativeApi(payload: RenderCreativePayload): Promise<RenderCreativeResponse> {
  return apiRequest<RenderCreativeResponse>('/api/ai/render-creative', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export interface ReelRenderJobInfo {
  id: string;
  companyId: string;
  userId: string;
  status: 'pending' | 'rendering' | 'completed' | 'failed';
  progress: number;
  createdAt: number;
  updatedAt: number;
  videoUrl?: string;
  filename?: string;
  sizeBytes?: number;
  durationSeconds?: number;
  error?: string;
  scenesCount?: number;
}

export interface StartReelRenderResponse {
  success: boolean;
  jobId: string;
  status: 'pending' | 'rendering';
  message: string;
  checkStatusUrl: string;
  error?: string;
}

export interface GetReelStatusResponse {
  success: boolean;
  job: ReelRenderJobInfo;
  error?: string;
}

export async function startReelRenderApi(
  reelScript: any[],
  companyId?: string
): Promise<StartReelRenderResponse> {
  return apiRequest<StartReelRenderResponse>('/api/ai/render-reel', {
    method: 'POST',
    body: JSON.stringify({ reelScript, companyId }),
  });
}

export async function getReelRenderStatusApi(jobId: string): Promise<GetReelStatusResponse> {
  return apiRequest<GetReelStatusResponse>(`/api/ai/render-reel/${encodeURIComponent(jobId)}/status`);
}

// ---------------- BILLING, INVOICE LEDGER & SUBSCRIPTIONS API CLIENTS ---------------- //

export interface CompanyInvoiceRecord {
  id: string;
  company_id: string;
  date: string;
  plan: string;
  amount: number;
  gst_amount: number;
  total_amount: number;
  payment_method: string;
  payment_id?: string;
  order_id?: string;
  payment_link_id?: string;
  customer_name?: string;
  customer_email?: string;
  customer_phone?: string;
  status: 'Paid' | 'Pending' | 'Failed' | 'Refunded';
  hsn_code: string;
  pdf_url?: string;
  created_at?: string;
}

export interface CompanySubscriptionRecord {
  id: string;
  company_id: string;
  plan_id: string;
  plan_name: string;
  status: 'trial' | 'active' | 'past_due' | 'payment_failed' | 'cancelled' | 'expired' | 'trialing';
  amount: number;
  billing_cycle: 'monthly' | 'yearly';
  current_period_start: string;
  current_period_end: string;
  razorpay_subscription_id?: string;
  created_at: string;
  updated_at: string;
}

export async function fetchCompanyInvoicesApi(companyId: string): Promise<CompanyInvoiceRecord[]> {
  try {
    const res = await apiRequest<{ success: boolean; count: number; invoices: CompanyInvoiceRecord[] }>(
      `/api/companies/${encodeURIComponent(companyId)}/invoices`
    );
    return res.invoices || [];
  } catch (err) {
    console.warn('Failed to fetch invoices:', err);
    return [];
  }
}

export async function fetchCompanySubscriptionApi(companyId: string): Promise<CompanySubscriptionRecord | null> {
  try {
    const res = await apiRequest<{ success: boolean; subscription: CompanySubscriptionRecord }>(
      `/api/companies/${encodeURIComponent(companyId)}/subscription`
    );
    return res.subscription || null;
  } catch (err) {
    console.warn('Failed to fetch subscription:', err);
    return null;
  }
}

export async function upgradeSubscriptionApi(
  companyId: string,
  planId: 'starter' | 'growth' | 'pro' | 'agency',
  billingCycle = 'monthly',
  paymentId?: string,
  orderId?: string
): Promise<{ success: boolean; subscription: CompanySubscriptionRecord; invoice?: CompanyInvoiceRecord }> {
  return apiRequest<{ success: boolean; subscription: CompanySubscriptionRecord; invoice?: CompanyInvoiceRecord }>(
    `/api/companies/${encodeURIComponent(companyId)}/subscription/upgrade`,
    {
      method: 'POST',
      body: JSON.stringify({ planId, billingCycle, paymentId, orderId }),
    }
  );
}

export async function fetchInvoiceDetailsApi(invoiceId: string): Promise<any | null> {
  try {
    const res = await apiRequest<{ success: boolean; invoice: any }>(
      `/api/invoices/${encodeURIComponent(invoiceId)}/download`
    );
    return res.invoice || null;
  } catch (err) {
    console.warn('Failed to fetch invoice details:', err);
    return null;
  }
}

// ---------------- CUSTOM DOMAINS & WEBSITE BUILDER API CLIENTS ---------------- //

export interface CompanyDomainRecord {
  id: string;
  company_id: string;
  domain: string;
  status: 'active' | 'pending_verification' | 'failed';
  ssl_status: 'active' | 'provisioning' | 'expired';
  cname_target: string;
  a_record_target: string;
  dns_txt_record: string;
  verified_at?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface WebsiteConfigRecord {
  id?: string;
  company_id: string;
  subdomain?: string;
  primary_color: string;
  secondary_color: string;
  tagline?: string;
  hero_title?: string;
  hero_subtitle?: string;
  meta_description?: string;
  keywords?: string;
  google_analytics_id?: string;
  custom_header_html?: string;
  enable_whatsapp_cta: boolean;
  enable_direct_call_cta: boolean;
  enable_inquiry_form: boolean;
  pages_json?: string;
}

// Keep the wire contract aligned with the canonical server calculation.
export type RevenueAttributionResult = import('../../server/revenueAttribution').RevenueAttributionSummary;

export async function fetchRevenueAttributionApi(companyId?: string): Promise<RevenueAttributionResult | null> {
  try {
    const url = companyId
      ? `/api/companies/${encodeURIComponent(companyId)}/revenue-attribution`
      : '/api/revenue-attribution';
    const res = await apiRequest<{ success: boolean; attribution: RevenueAttributionResult }>(url);
    const data = res.attribution;
    if (res.success !== true || !data || typeof data.companyId !== 'string' || !data.companyId.trim() ||
        (companyId && data.companyId !== companyId) ||
        !Number.isFinite(data.totalRevenue) || data.totalRevenue < 0 ||
        !Number.isInteger(data.customers) || data.customers < 0 ||
        !Number.isInteger(data.totalLeads) || data.totalLeads < data.customers ||
        !Number.isFinite(data.conversionRate) || data.conversionRate < 0 || data.conversionRate > 100 ||
        !Number.isInteger(data.verifiedInvoicesCount) || data.verifiedInvoicesCount < 0 ||
        !['VERIFIED', 'CALCULATED', 'UNAVAILABLE'].includes(data.attributionStatus) ||
        !Array.isArray(data.sourcesList) || !data.revenueBySource ||
        !(typeof data.overallRoi === 'number' && Number.isFinite(data.overallRoi) ||
          data.overallRoi === 'UNAVAILABLE' || data.overallRoi === 'N/A (Zero Cost)') ||
        (data.totalSpend !== null && (!Number.isFinite(data.totalSpend) || data.totalSpend < 0))) {
      return null;
    }
    return data;
  } catch {
    return null;
  }
}

export async function fetchCompanyDomainsApi(companyId: string): Promise<CompanyDomainRecord[]> {
  const res = await apiRequest<{ success: boolean; count: number; domains: CompanyDomainRecord[] }>(
    `/api/companies/${encodeURIComponent(companyId)}/domains`
  );
  if (res.success !== true || !Array.isArray(res.domains) || res.domains.some(d => d.company_id !== companyId)) {
    throw new Error('Domain list was not confirmed');
  }
  return res.domains;
}

export async function addCompanyDomainApi(companyId: string, domain: string): Promise<CompanyDomainRecord> {
  const res = await apiRequest<{ success: boolean; domain: CompanyDomainRecord }>(
    `/api/companies/${encodeURIComponent(companyId)}/domains`,
    {
      method: 'POST',
      body: JSON.stringify({ domain }),
    }
  );
  if (res.success !== true || !res.domain?.id || res.domain.company_id !== companyId) throw new Error('Domain registration was not confirmed');
  return res.domain;
}

export async function verifyCompanyDomainApi(
  companyId: string,
  domainId: string
): Promise<{ success: boolean; domain: CompanyDomainRecord; verification: any }> {
  const res = await apiRequest<{ success: boolean; domain: CompanyDomainRecord; verification: any }>(
    `/api/companies/${encodeURIComponent(companyId)}/domains/${encodeURIComponent(domainId)}/verify`,
    {
      method: 'POST',
    }
  );
  if (res.success !== true || res.domain?.id !== domainId || res.domain.company_id !== companyId || typeof res.verification?.verified !== 'boolean') throw new Error('Domain verification was not confirmed');
  return res;
}

export async function deleteCompanyDomainApi(companyId: string, domainId: string): Promise<boolean> {
  const res = await apiRequest<{ success: boolean; companyId: string; domainId: string; message: string }>(
    `/api/companies/${encodeURIComponent(companyId)}/domains/${encodeURIComponent(domainId)}`,
    {
      method: 'DELETE',
    }
  );
  if (res.success !== true || res.companyId !== companyId || res.domainId !== domainId) throw new Error('Domain deletion was not confirmed');
  return true;
}

export async function fetchWebsiteConfigApi(companyId: string): Promise<WebsiteConfigRecord | null> {
  const res = await apiRequest<{ success: boolean; config: WebsiteConfigRecord | null }>(
    `/api/companies/${encodeURIComponent(companyId)}/website/config`
  );
  if (res.success !== true || (res.config !== null && (!res.config || res.config.company_id !== companyId))) throw new Error('Website configuration was not confirmed');
  return res.config;
}

export async function saveWebsiteConfigApi(
  companyId: string,
  config: Partial<WebsiteConfigRecord>
): Promise<WebsiteConfigRecord> {
  const res = await apiRequest<{ success: boolean; config: WebsiteConfigRecord }>(
    `/api/companies/${encodeURIComponent(companyId)}/website/config`,
    {
      method: 'PUT',
      body: JSON.stringify(config),
    }
  );
  if (res.success !== true || !res.config || res.config.company_id !== companyId) throw new Error('Website save was not confirmed');
  return res.config;
}

export async function downloadStaticWebsiteZip(companyId: string, domain = 'bga.aaditechs.in'): Promise<void> {
  const token = getStoredToken();
  const url = `${API_BASE_URL}/api/companies/${encodeURIComponent(companyId)}/website/export`;
  const response = await fetch(url, {
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });

  if (!response.ok) {
    throw new Error('Failed to download static website zip package');
  }

  const blob = await response.blob();
  const downloadUrl = window.URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = downloadUrl;
  link.download = `storefront-${domain.replace(/[^a-z0-9]/gi, '_')}.zip`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.URL.revokeObjectURL(downloadUrl);
}

// ---------------- AUTONOMOUS GOVERNANCE & KILL SWITCH APIS ---------------- //

export async function toggleAutonomousKillSwitchApi(params: {
  companyId?: string;
  emergencyStop?: boolean;
  autopilotEnabled?: boolean;
}): Promise<{
  success: boolean;
  globalEmergencyStop?: boolean;
  autopilotEnabled?: boolean;
  message?: string;
  error?: string;
}> {
  return apiRequest<{
    success: boolean;
    globalEmergencyStop?: boolean;
    autopilotEnabled?: boolean;
    message?: string;
    error?: string;
  }>('/api/autonomous/kill-switch', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function fetchAutonomousStatusApi(companyId?: string): Promise<{
  success: boolean;
  globalEmergencyStop: boolean;
  autopilotEnabled: boolean;
}> {
  const compParam = companyId ? `?companyId=${encodeURIComponent(companyId)}` : '';
  return apiRequest<{
    success: boolean;
    globalEmergencyStop: boolean;
    autopilotEnabled: boolean;
  }>(`/api/autonomous/status${compParam}`);
}








