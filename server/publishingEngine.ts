import crypto from 'crypto';
import {
  DbContentPost,
  DbPublishingRecord,
  createPublishingRecord,
  updatePublishingRecord,
  getLatestPublishingRecord,
  isPostAlreadyPublished,
  getPostById,
  updateContentPostStatus,
  getCompanyById,
  getCompanyIntegration,
  getInternalCampaigns,
} from './db';
import {
  resolveMetaSocialCredentials,
  resolveWhatsAppCredentials,
  publishToFacebookPage,
  publishToInstagram,
  sendWhatsAppCloudMessage,
} from './metaWhatsAppService';

export { isPostAlreadyPublished };

// In-flight publishing locks to prevent concurrent executions for the same post (Idempotency Mutex)
const activePublishingLocks = new Set<string>();

export type ProviderStatus = 'PUBLISHED' | 'FAILED' | 'UNKNOWN' | 'NOT_CONFIGURED' | 'SKIPPED_NOT_ELIGIBLE';
export type ErrorCategory = 'PERMANENT' | 'RETRYABLE' | 'TIMEOUT_UNKNOWN';

export interface ProviderDispatchResult {
  platform: string;
  success: boolean;
  status: ProviderStatus;
  providerPostId?: string | null;
  errorType?: ErrorCategory;
  errorMessage?: string | null;
  attemptsMade: number;
}

export interface PublishingJobResult {
  postId: string;
  companyId: string;
  status: 'PUBLISHED' | 'FAILED' | 'UNKNOWN' | 'SKIPPED_ALREADY_PUBLISHED' | 'SKIPPED_NOT_ELIGIBLE' | 'IN_PROGRESS';
  overallStatus: 'PUBLISHED' | 'FAILED' | 'UNKNOWN' | 'SKIPPED_ALREADY_PUBLISHED' | 'SKIPPED_NOT_ELIGIBLE' | 'IN_PROGRESS';
  finalPostStatus: DbContentPost['status'];
  platformResults: ProviderDispatchResult[];
  message: string;
  executedAt: string;
}

const MAX_DEFAULT_RETRIES = 2; // 1 initial attempt + up to 2 retries for retryable errors = 3 total

/**
 * Classifies an error into PERMANENT, RETRYABLE, or TIMEOUT_UNKNOWN.
 * Permanent errors (4xx, missing credentials, invalid format) MUST NEVER be retried indefinitely.
 * Retryable errors may be retried, except uncertain delivery outcomes which require reconciliation.
 */
export function classifyProviderError(
  errOrMsg: any,
  httpStatus?: number
): { errorType: ErrorCategory; isRetryable: boolean; message: string } {
  const message = typeof errOrMsg === 'string'
    ? errOrMsg
    : errOrMsg?.message || 'Unknown provider error';
  const lower = message.toLowerCase();

  // 1. Missing credentials / configuration -> PERMANENT
  if (
    lower.includes('not_configured') ||
    lower.includes('missing') ||
    lower.includes('unconfigured') ||
    lower.includes('not configured') ||
    lower.includes('no credentials')
  ) {
    return { errorType: 'PERMANENT', isRetryable: false, message };
  }

  // 2. HTTP Status Code Checks
  if (httpStatus) {
    if (httpStatus === 429) {
      return { errorType: 'RETRYABLE', isRetryable: true, message: `Rate limited (HTTP 429): ${message}` };
    }
    if (httpStatus >= 500 && httpStatus <= 599) {
      return { errorType: 'RETRYABLE', isRetryable: true, message: `Server error (HTTP ${httpStatus}): ${message}` };
    }
    if (httpStatus >= 400 && httpStatus < 500) {
      return { errorType: 'PERMANENT', isRetryable: false, message: `Client/Auth error (HTTP ${httpStatus}): ${message}` };
    }
  }

  // 3. Timeout / Abort errors -> Provider state unknown
  if (
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('time out') ||
    lower.includes('etimedout') ||
    lower.includes('esockettimedout') ||
    lower.includes('aborted') ||
    lower.includes('aborterror') ||
    lower.includes('econnreset') ||
    lower.includes('socket hang up')
  ) {
    return { errorType: 'TIMEOUT_UNKNOWN', isRetryable: true, message: `Network timeout / unconfirmed response: ${message}` };
  }

  // 4. Authentication / OAuth / Permission errors -> PERMANENT
  if (
    lower.includes('token') ||
    lower.includes('permission') ||
    lower.includes('oauth') ||
    lower.includes('unauthorized') ||
    lower.includes('forbidden') ||
    lower.includes('invalid parameter') ||
    lower.includes('cannot parse')
  ) {
    return { errorType: 'PERMANENT', isRetryable: false, message };
  }

  // 5. Default fallback to permanent to prevent infinite retry loops
  return { errorType: 'PERMANENT', isRetryable: false, message };
}

/**
 * Sends a Telegram notification push if configured.
 */
async function sendTelegramAlert(message: string): Promise<{ success: boolean; messageId?: string; error?: string }> {
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_CHAT_ID?.trim();
  if (!botToken || !chatId) {
    return { success: false, error: 'Telegram bot token or chat ID not configured' };
  }

  try {
    const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: message,
        parse_mode: 'HTML',
        disable_web_page_preview: false,
      }),
      signal: AbortSignal.timeout(8000),
    });

    const data = await res.json();
    if (res.ok && data.ok && data.result?.message_id) {
      return { success: true, messageId: String(data.result.message_id) };
    }
    return { success: false, error: data.description || `Telegram API error (HTTP ${res.status})` };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Telegram network timeout' };
  }
}

/**
 * Executes a single platform dispatch with strict idempotency and retry handling.
 */
async function dispatchPlatformWithRetry(
  platform: string,
  post: DbContentPost,
  companyId: string,
  idempotencyKey: string,
  canDispatch: () => Promise<boolean>
): Promise<ProviderDispatchResult> {
  // Never replay a dispatch with an uncertain outcome, including after a process restart.
  const existingRec = await getLatestPublishingRecord(post.id, platform);
  const alreadyPublished = await isPostAlreadyPublished(post.id, platform);
  if (alreadyPublished || (existingRec && (
    existingRec.company_id !== companyId || existingRec.status === 'UNKNOWN' ||
    existingRec.status === 'RETRYING' || existingRec.status === 'PUBLISHED'
  ))) {
    if (existingRec?.company_id === companyId && existingRec.status === 'PUBLISHED' &&
        typeof existingRec.provider_post_id === 'string' && existingRec.provider_post_id.trim()) {
      return {
        platform, success: true, status: 'PUBLISHED',
        providerPostId: existingRec.provider_post_id,
        attemptsMade: existingRec.attempt_count,
      };
    }
    return {
      platform, success: false, status: 'UNKNOWN',
      errorType: 'TIMEOUT_UNKNOWN',
      errorMessage: 'Prior publishing outcome requires reconciliation; no new provider dispatch attempted.',
      attemptsMade: 0,
    };
  }

  // Create or retrieve in-progress publishing record
  const record = await createPublishingRecord({
    post_id: post.id,
    company_id: companyId,
    platform,
    status: 'RETRYING',
    attempt_count: 1,
    max_attempts: MAX_DEFAULT_RETRIES + 1,
    idempotency_key: idempotencyKey,
  });

  // An unconfirmed ledger write is never a verified provider result.
  const ledgerUnknown = (attemptsMade: number): ProviderDispatchResult => ({
    platform, success: false, status: 'UNKNOWN', errorType: 'TIMEOUT_UNKNOWN',
    errorMessage: 'Publishing record update could not be confirmed; reconciliation required.',
    attemptsMade,
  });
  const persistRecord = async (updates: Partial<DbPublishingRecord>): Promise<boolean> => {
    try {
      return await updatePublishingRecord(record.id, updates);
    } catch {
      return false;
    }
  };

  let currentAttempt = 0;
  let lastErrorType: ErrorCategory = 'PERMANENT';
  let lastErrorMessage = '';
  let providerPostId: string | null = null;
  let providerSuccess = false;
  let paused = false;

  while (currentAttempt <= MAX_DEFAULT_RETRIES) {
    currentAttempt++;
    if (!await persistRecord({ attempt_count: currentAttempt })) return ledgerUnknown(currentAttempt - 1);

    try {
      if (platform === 'facebook') {
        const metaCreds = await resolveMetaSocialCredentials(companyId);
        if (!metaCreds.configured || !metaCreds.pageId) {
          lastErrorType = 'PERMANENT';
          lastErrorMessage = 'Facebook Page ID or Meta Access Token is not configured.';
          break; // Do not retry permanent missing configuration
        }

        if (!await canDispatch()) {
          paused = true;
          lastErrorMessage = 'Publishing eligibility changed before provider dispatch.';
          break;
        }
        const fbRes = await publishToFacebookPage({
          pageId: metaCreds.pageId,
          accessToken: metaCreds.accessToken,
          message: `${post.headline ? post.headline + '\n\n' : ''}${post.caption}\n\n${(post.hashtags || []).join(' ')}`.trim(),
          imageUrl: post.image_url,
        });

        if (fbRes.success && typeof fbRes.id === 'string' && fbRes.id.trim()) {
          providerSuccess = true;
          providerPostId = fbRes.id.trim();
          break;
        } else if (fbRes.success) {
          lastErrorType = 'TIMEOUT_UNKNOWN';
          lastErrorMessage = 'Provider accepted the request without a valid confirmation ID.';
          break;
        } else if (fbRes.status === 'UNKNOWN') {
          lastErrorType = 'TIMEOUT_UNKNOWN';
          lastErrorMessage = 'Facebook publishing failed: provider outcome unconfirmed; reconciliation required.';
          break;
        } else {
          const classified = classifyProviderError(fbRes.error || 'Facebook publishing failed');
          lastErrorType = classified.errorType;
          lastErrorMessage = classified.message;
          if (!classified.isRetryable || classified.errorType === 'TIMEOUT_UNKNOWN') break;
        }
      } else if (platform === 'instagram') {
        const metaCreds = await resolveMetaSocialCredentials(companyId);
        if (!metaCreds.configured || !metaCreds.instagramId) {
          lastErrorType = 'PERMANENT';
          lastErrorMessage = 'Instagram Business Account ID or Meta Access Token is not configured.';
          break;
        }

        if (!await canDispatch()) {
          paused = true;
          lastErrorMessage = 'Publishing eligibility changed before provider dispatch.';
          break;
        }
        const igRes = await publishToInstagram({
          instagramId: metaCreds.instagramId,
          accessToken: metaCreds.accessToken,
          caption: `${post.headline ? post.headline + '\n\n' : ''}${post.caption}\n\n${(post.hashtags || []).join(' ')}`.trim(),
          imageUrl: post.image_url,
          videoUrl: post.video_url,
          canPublish: canDispatch,
        });

        if (igRes.success && typeof igRes.id === 'string' && igRes.id.trim()) {
          providerSuccess = true;
          providerPostId = igRes.id.trim();
          break;
        } else if (igRes.success) {
          lastErrorType = 'TIMEOUT_UNKNOWN';
          lastErrorMessage = 'Provider accepted the request without a valid confirmation ID.';
          break;
        } else if (igRes.status === 'SKIPPED_NOT_ELIGIBLE') {
          paused = true;
          lastErrorMessage = 'Instagram publication paused before final media dispatch.';
          break;
        } else if (igRes.status === 'UNKNOWN') {
          lastErrorType = 'TIMEOUT_UNKNOWN';
          lastErrorMessage = 'Instagram publishing failed: provider outcome unconfirmed; reconciliation required.';
          break;
        } else {
          const classified = classifyProviderError(igRes.error || 'Instagram publishing failed');
          lastErrorType = classified.errorType;
          lastErrorMessage = classified.message;
          if (!classified.isRetryable || classified.errorType === 'TIMEOUT_UNKNOWN') break;
        }
      } else if (platform === 'whatsapp') {
        const waCreds = await resolveWhatsAppCredentials(companyId);
        if (!waCreds.configured) {
          lastErrorType = 'PERMANENT';
          lastErrorMessage = 'WhatsApp Cloud API Phone Number ID or Access Token is not configured.';
          break;
        }

        // Broadcast to admin or verified company phone
        const company = await getCompanyById(companyId);
        const recipientPhone = company?.phone || process.env.WHATSAPP_ADMIN_PHONE || '';
        if (!recipientPhone) {
          lastErrorType = 'PERMANENT';
          lastErrorMessage = 'No valid recipient phone number configured for WhatsApp broadcast.';
          break;
        }

        if (!await canDispatch()) {
          paused = true;
          lastErrorMessage = 'Publishing eligibility changed before provider dispatch.';
          break;
        }
        const waRes = await sendWhatsAppCloudMessage(waCreds, {
          to: recipientPhone,
          message: `📢 *${post.title}*\n\n${post.headline ? '*' + post.headline + '*\n\n' : ''}${post.caption}\n\n${post.cta ? '👉 ' + post.cta : ''}`,
          mediaUrl: post.image_url,
          mediaType: post.image_url ? 'image' : undefined,
        });

        if (waRes.success && typeof waRes.messageId === 'string' && waRes.messageId.trim()) {
          providerSuccess = true;
          providerPostId = waRes.messageId.trim();
          break;
        } else if (waRes.success) {
          lastErrorType = 'TIMEOUT_UNKNOWN';
          lastErrorMessage = 'Provider accepted the request without a valid confirmation ID.';
          break;
        } else if (waRes.status === 'UNKNOWN') {
          lastErrorType = 'TIMEOUT_UNKNOWN';
          lastErrorMessage = 'WhatsApp delivery failed: provider outcome unconfirmed; reconciliation required.';
          break;
        } else {
          const classified = classifyProviderError(waRes.error || 'WhatsApp delivery failed');
          lastErrorType = classified.errorType;
          lastErrorMessage = classified.message;
          if (!classified.isRetryable || classified.errorType === 'TIMEOUT_UNKNOWN') break;
        }
      } else if (platform === 'telegram') {
        const text = `🚀 <b>[AUTONOMOUS PUBLISHED POST]</b>\n\n<b>Title:</b> ${post.title}\n${post.headline ? '<b>Headline:</b> ' + post.headline + '\n' : ''}\n<b>Caption:</b>\n${post.caption}\n\n<b>Channels:</b> ${(post.platforms || []).join(', ')}`;
        if (!await canDispatch()) {
          paused = true;
          lastErrorMessage = 'Publishing eligibility changed before provider dispatch.';
          break;
        }
        const tgRes = await sendTelegramAlert(text);
        if (tgRes.success && typeof tgRes.messageId === 'string' && tgRes.messageId.trim()) {
          providerSuccess = true;
          providerPostId = tgRes.messageId.trim();
          break;
        } else if (tgRes.success) {
          lastErrorType = 'TIMEOUT_UNKNOWN';
          lastErrorMessage = 'Provider accepted the request without a valid confirmation ID.';
          break;
        } else {
          const classified = classifyProviderError(tgRes.error || 'Telegram alert failed');
          lastErrorType = classified.errorType;
          lastErrorMessage = classified.message;
          if (!classified.isRetryable || classified.errorType === 'TIMEOUT_UNKNOWN') break;
        }
      } else if (platform === 'google') {
        // Places API credentials are read-only; publishing requires the tenant's GBP OAuth integration.
        const integration = await getCompanyIntegration(companyId, 'google_gmb_oauth');
        const credentials = integration?.credentials;
        const accountId = String(credentials?.accountId || '').trim().replace(/^accounts\//, '');
        const locationId = String(credentials?.locationId || '').trim().replace(/^locations\//, '');
        const token = String(credentials?.oauthToken || '').trim();
        if (!integration || !['connected', 'verified', 'saved'].includes(integration.status) ||
            !/^\d+$/.test(accountId) || !/^\d+$/.test(locationId) || !token) {
          lastErrorType = 'PERMANENT';
          lastErrorMessage = 'Google Business Profile OAuth account, location or access token is not configured.';
          break;
        }
        const summary = [post.headline, post.caption].filter(Boolean).join('\n\n').trim();
        if (!summary || summary.length > 1500) {
          lastErrorType = 'PERMANENT';
          lastErrorMessage = 'Google local post summary must contain 1–1500 characters.';
          break;
        }
        if (!await canDispatch()) {
          paused = true;
          lastErrorMessage = 'Publishing eligibility changed before Google dispatch.';
          break;
        }
        const parent = `accounts/${accountId}/locations/${locationId}`;
        try {
          const response = await fetch(`https://mybusiness.googleapis.com/v4/${parent}/localPosts`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ languageCode: 'en', summary, topicType: 'STANDARD' }),
            signal: AbortSignal.timeout(15000),
          });
          const data = await response.json();
          const name = typeof data?.name === 'string' ? data.name : '';
          const validReceipt = name.startsWith(parent + '/localPosts/') &&
            /^[A-Za-z0-9_-]+$/.test(name.slice((parent + '/localPosts/').length));
          if (response.ok && !data.error && validReceipt) {
            providerPostId = name;
            if (data.state === 'LIVE') {
              providerSuccess = true;
            } else if (data.state === 'REJECTED') {
              lastErrorType = 'PERMANENT';
              lastErrorMessage = 'Google rejected the local post.';
            } else {
              lastErrorType = 'TIMEOUT_UNKNOWN';
              lastErrorMessage = 'Google created the local post but live publication is not confirmed.';
            }
          } else {
            lastErrorType = response.ok || response.status >= 500 || response.status === 408
              ? 'TIMEOUT_UNKNOWN' : 'PERMANENT';
            lastErrorMessage = `Google local post request not confirmed (HTTP ${response.status}).`;
          }
        } catch {
          lastErrorType = 'TIMEOUT_UNKNOWN';
          lastErrorMessage = 'Google local post response could not be confirmed.';
        }
        break;
      } else {
        lastErrorType = 'PERMANENT';
        lastErrorMessage = `Unsupported social platform: ${platform}`;
        break;
      }
    } catch (dispatchErr: any) {
      const classified = classifyProviderError(dispatchErr);
      lastErrorType = classified.errorType;
      lastErrorMessage = classified.message;
      if (!classified.isRetryable || classified.errorType === 'TIMEOUT_UNKNOWN') break;
    }

    // Delay before retry if retryable
    if (currentAttempt <= MAX_DEFAULT_RETRIES) {
      await new Promise((resolve) => setTimeout(resolve, 1000 * currentAttempt));
    }
  }

  // Update publishing record with final provider outcome
  if (providerSuccess && providerPostId) {
    if (!await persistRecord({
      status: 'PUBLISHED',
      provider_post_id: providerPostId,
      published_at: new Date().toISOString(),
      error_message: null,
      error_type: null,
    })) return ledgerUnknown(currentAttempt);

    return {
      platform,
      success: true,
      status: 'PUBLISHED',
      providerPostId,
      attemptsMade: currentAttempt,
    };
  }

  const finalStatus: ProviderStatus = lastErrorType === 'TIMEOUT_UNKNOWN' ? 'UNKNOWN' : 'FAILED';
  if (!await persistRecord({
    status: finalStatus,
    ...(providerPostId ? { provider_post_id: providerPostId } : {}),
    error_type: lastErrorType,
    error_message: lastErrorMessage,
  })) return ledgerUnknown(currentAttempt);

  return {
    platform,
    success: false,
    status: paused ? 'SKIPPED_NOT_ELIGIBLE' : finalStatus,
    providerPostId,
    errorType: lastErrorType,
    errorMessage: lastErrorMessage,
    attemptsMade: currentAttempt,
  };
}

/** Read-only provider reconciliation: never creates a new external post. */
async function reconcilePlatform(post: DbContentPost, platform: string): Promise<ProviderDispatchResult> {
  const unknown = (message: string, providerPostId?: string | null): ProviderDispatchResult => ({
    platform, success: false, status: 'UNKNOWN', errorType: 'TIMEOUT_UNKNOWN',
    errorMessage: message, providerPostId, attemptsMade: 0,
  });
  try {
    const record = await getLatestPublishingRecord(post.id, platform);
    if (!record || record.company_id !== post.company_id) return unknown('No matching tenant publishing record.');
    const receipt = record.provider_post_id;
    if (record.status === 'PUBLISHED' && receipt?.trim()) {
      return { platform, success: true, status: 'PUBLISHED', providerPostId: receipt, attemptsMade: 0 };
    }
    if (record.status === 'FAILED') {
      return { platform, success: false, status: 'FAILED', providerPostId: receipt,
        errorMessage: record.error_message, attemptsMade: 0 };
    }
    if (platform !== 'google' || record.status !== 'UNKNOWN' || !receipt) {
      return unknown('Provider outcome requires manual reconciliation.', receipt);
    }
    const integration = await getCompanyIntegration(post.company_id, 'google_gmb_oauth');
    const credentials = integration?.credentials;
    const accountId = String(credentials?.accountId || '').trim().replace(/^accounts\//, '');
    const locationId = String(credentials?.locationId || '').trim().replace(/^locations\//, '');
    const token = String(credentials?.oauthToken || '').trim();
    const prefix = `accounts/${accountId}/locations/${locationId}/localPosts/`;
    if (!integration || !['connected', 'verified', 'saved'].includes(integration.status) ||
        !/^\d+$/.test(accountId) || !/^\d+$/.test(locationId) || !token ||
        !receipt.startsWith(prefix) || !/^[A-Za-z0-9_-]+$/.test(receipt.slice(prefix.length))) {
      return unknown('Google OAuth credentials or saved resource identity do not match.', receipt);
    }
    const response = await fetch(`https://mybusiness.googleapis.com/v4/${receipt}`, {
      method: 'GET', headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15000),
    });
    const data = await response.json();
    if (!response.ok || data?.error || data?.name !== receipt) {
      return unknown('Google local post status could not be confirmed.', receipt);
    }
    if (data.state !== 'LIVE' && data.state !== 'REJECTED') {
      return unknown('Google local post is not yet confirmed live.', receipt);
    }
    const live = data.state === 'LIVE';
    const saved = await updatePublishingRecord(record.id, {
      status: live ? 'PUBLISHED' : 'FAILED',
      error_type: live ? null : 'PERMANENT',
      error_message: live ? null : 'Google rejected the local post.',
      ...(live ? { published_at: new Date().toISOString() } : {}),
    });
    if (!saved) return unknown('Reconciled provider status could not be persisted.', receipt);
    return { platform, success: live, status: live ? 'PUBLISHED' : 'FAILED', providerPostId: receipt,
      errorMessage: live ? null : 'Google rejected the local post.', attemptsMade: 0 };
  } catch {
    return unknown('Provider status reconciliation unavailable.');
  }
}

/**
 * Main Autonomous Publishing State Machine:
 * Content -> Publishing Job -> Provider Adapter -> Provider API -> Provider Success -> Publishing Record -> PUBLISHED.
 * 
 * Guarantees:
 * 1. Idempotency: A scheduled post will not publish twice.
 * 2. Strict State: Post is ONLY marked 'published' when provider confirmed success with real ID.
 * 3. Never returns fake success.
 * 4. Retries only for retryable errors.
 */
export async function executePublishingJob(
  postOrOptions: DbContentPost | { postId: string; companyId?: string; platform?: string; payload?: any; platforms?: string[] },
  options?: { force?: boolean; triggeredBy?: string; scheduledGuard?: (post: DbContentPost) => Promise<boolean>; dispatchGuard?: (post: DbContentPost) => Promise<boolean>; reconcileOnly?: boolean }
): Promise<PublishingJobResult> {
  const request = 'postId' in postOrOptions ? postOrOptions : null;
  const postId = 'postId' in postOrOptions ? postOrOptions.postId : postOrOptions.id;
  const requestedCompany = 'postId' in postOrOptions ? postOrOptions.companyId : postOrOptions.company_id;
  const existing = await getPostById(postId);
  if (!existing || !existing.company_id || !requestedCompany || existing.company_id !== requestedCompany) {
    return {
      postId, companyId: requestedCompany || '',
      status: 'FAILED', overallStatus: 'FAILED', finalPostStatus: 'failed',
      platformResults: [],
      message: 'Publishing job rejected: stored post and tenant binding could not be confirmed.',
      executedAt: new Date().toISOString(),
    };
  }
  const post: DbContentPost = {
    ...existing,
    platforms: options?.reconcileOnly ? existing.platforms : (request?.platform ? [request.platform] : (request?.platforms || existing.platforms)),
    caption: request?.payload?.caption || existing.caption,
    headline: request?.payload?.headline || existing.headline,
  };
  const companyId = post.company_id;

  const skippedScheduled = (): PublishingJobResult => ({
    postId: post.id, companyId,
    status: 'SKIPPED_NOT_ELIGIBLE', overallStatus: 'SKIPPED_NOT_ELIGIBLE',
    finalPostStatus: post.status, platformResults: [],
    message: 'Publishing is no longer eligible; no provider dispatch attempted.',
    executedAt: new Date().toISOString(),
  });
  const scheduledEligible = async (): Promise<boolean> => {
    // Reconciliation reads receipts and must remain available even when a campaign is paused.
    try {
      if (options?.scheduledGuard && (post.status !== 'scheduled' || !await options.scheduledGuard(post))) return false;
      if (options?.dispatchGuard && !await options.dispatchGuard(post)) return false;
      if (!options?.reconcileOnly && post.campaign_id && post.status !== 'published' && post.status !== 'unknown') {
        const campaigns = await getInternalCampaigns(companyId);
        if (!campaigns.some(c => c.id === post.campaign_id && c.company_id === companyId && c.status === 'active')) return false;
      }
      return true;
    } catch { return false; }
  };
  if (!await scheduledEligible()) return skippedScheduled();

  if (options?.reconcileOnly && post.status !== 'unknown') {
    return { ...skippedScheduled(), message: 'Only posts with unknown outcomes require reconciliation.' };
  }

  // Unknown outcomes may only be inspected by reconciliation, even when force is requested.
  // An absent ledger for one channel is not permission to dispatch it again.
  if (post.status === 'unknown' && !options?.reconcileOnly) {
    return {
      ...skippedScheduled(),
      status: 'UNKNOWN', overallStatus: 'UNKNOWN', finalPostStatus: 'unknown',
      message: 'Previous publishing outcome is unconfirmed. Verify status before any new dispatch.',
    };
  }

  const idempotencyKey = `pub_${post.id}`;

  // A published post is terminal; force never bypasses this guard.
  if (post.status === 'published') {
    return {
      postId: post.id,
      companyId,
      status: 'SKIPPED_ALREADY_PUBLISHED',
      overallStatus: 'SKIPPED_ALREADY_PUBLISHED',
      finalPostStatus: 'published',
      platformResults: [],
      message: `Post ${post.id} is already published. Idempotency check prevented duplicate publication.`,
      executedAt: new Date().toISOString(),
    };
  }

  // 2. In-flight mutex lock to prevent race conditions during cron intervals
  if (activePublishingLocks.has(post.id)) {
    return {
      postId: post.id,
      companyId,
      status: 'IN_PROGRESS',
      overallStatus: 'IN_PROGRESS',
      finalPostStatus: post.status,
      platformResults: [],
      message: `Publishing job for post ${post.id} is already currently executing in another worker/tick.`,
      executedAt: new Date().toISOString(),
    };
  }

  activePublishingLocks.add(post.id);

  try {
    // The database claim, not the process-local mutex, excludes competing workers.
    if (post.status === 'publishing' ||
        !await updateContentPostStatus(post.id, 'publishing', companyId, post.status)) {
      return {
        postId: post.id, companyId, status: 'IN_PROGRESS', overallStatus: 'IN_PROGRESS',
        finalPostStatus: post.status, platformResults: [],
        message: 'Publishing claim unavailable: post is already executing or its state changed.',
        executedAt: new Date().toISOString(),
      };
    }

    // Recheck scheduling and tenant policy after claiming, before any provider attempt.
    if (!await scheduledEligible()) {
      if (!await updateContentPostStatus(post.id, post.status, companyId, 'publishing')) {
        return {
          ...skippedScheduled(), status: 'UNKNOWN', overallStatus: 'UNKNOWN',
          finalPostStatus: 'unknown', message: 'Publishing claim release could not be confirmed.',
        };
      }
      return skippedScheduled();
    }

    // Determine target platforms
    const rawPlatforms = Array.isArray(post.platforms) && post.platforms.length > 0
      ? post.platforms
      : [post.channel || 'google'];

    // Map platforms to recognized provider adapters
    const targetPlatforms = Array.from(
      new Set(
        rawPlatforms.map((p) => String(p).toLowerCase().trim()).filter(Boolean)
      )
    );

    const platformResults: ProviderDispatchResult[] = [];

    // Revalidate before each channel; stop remaining dispatches when autopilot is paused.
    let pausedDuringDispatch = false;
    for (const platform of targetPlatforms) {
      if (pausedDuringDispatch || !await scheduledEligible()) {
        pausedDuringDispatch = true;
        platformResults.push({ platform, success: false, status: 'SKIPPED_NOT_ELIGIBLE',
          attemptsMade: 0, errorMessage: 'Publishing eligibility changed; channel not dispatched.' });
        continue;
      }
      const result = options?.reconcileOnly ? await reconcilePlatform(post, platform) : await dispatchPlatformWithRetry(
        platform,
        post,
        companyId,
        `${idempotencyKey}_${platform}`,
        scheduledEligible
      );
      platformResults.push(result);
      if (result.status === 'SKIPPED_NOT_ELIGIBLE') pausedDuringDispatch = true;
    }

    // Determine final state based on provider results
    const anySuccess = platformResults.some((r) => r.status === 'PUBLISHED');
    const allSucceeded = platformResults.length > 0 && platformResults.every((r) => r.status === 'PUBLISHED');
    const anyUnknown = platformResults.some((r) => r.status === 'UNKNOWN');
    const allFailed = platformResults.length > 0 && platformResults.every((r) => r.status === 'FAILED');

    let finalStatus: 'published' | 'failed' | 'unknown' = 'failed';
    let overallJobStatus: 'PUBLISHED' | 'FAILED' | 'UNKNOWN' = 'FAILED';

    if (anyUnknown || pausedDuringDispatch || (anySuccess && !allSucceeded)) {
      finalStatus = 'unknown';
      overallJobStatus = 'UNKNOWN';
    } else if (allSucceeded) {
      finalStatus = 'published';
      overallJobStatus = 'PUBLISHED';
    } else if (allFailed) {
      finalStatus = 'failed';
      overallJobStatus = 'FAILED';
    }

    // Persist final status to content_posts table
    if (!await updateContentPostStatus(post.id, finalStatus, companyId, 'publishing')) {
      return {
        postId: post.id, companyId, status: 'UNKNOWN', overallStatus: 'UNKNOWN',
        finalPostStatus: 'unknown', platformResults,
        message: 'Provider results obtained, but the final database state could not be confirmed.',
        executedAt: new Date().toISOString(),
      };
    }

    const successPlatforms = platformResults.filter((r) => r.status === 'PUBLISHED').map((r) => r.platform);
    const failedPlatforms = platformResults.filter((r) => r.status !== 'PUBLISHED').map((r) => `${r.platform}: ${r.errorMessage || r.status}`);

    const message = overallJobStatus === 'UNKNOWN'
      ? `Publishing not fully confirmed. Confirmed channels: ${successPlatforms.join(', ') || 'none'}. Pending or failed channels: ${failedPlatforms.join('; ')}. Reconciliation required.`
      : allSucceeded
      ? `Successfully published to: ${successPlatforms.join(', ')}.`
      : `Publishing failed for all requested channels: ${failedPlatforms.join('; ')}. Post status set to ${finalStatus.toUpperCase()}.`;

    return {
      postId: post.id,
      companyId,
      status: overallJobStatus,
      overallStatus: overallJobStatus,
      finalPostStatus: finalStatus,
      platformResults,
      message,
      executedAt: new Date().toISOString(),
    };
  } finally {
    activePublishingLocks.delete(post.id);
  }
}
