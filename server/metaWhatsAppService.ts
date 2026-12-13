import crypto from 'crypto';
import {
  getCompanyIntegration,
  getDefaultCompanyId,
  getCompanyById,
  getUserCompanies,
  DbCompany,
} from './db';

export interface WhatsAppCredentials {
  phoneNumberId: string;
  accessToken: string;
  wabaId: string;
  appSecret: string;
  webhookSecret: string;
  configured: boolean;
}

export interface MetaSocialCredentials {
  accessToken: string;
  pageId: string;
  instagramId: string;
  appSecret: string;
  configured: boolean;
}

export interface WhatsAppSendOptions {
  to: string;
  message?: string;
  templateName?: string;
  languageCode?: string;
  components?: any[];
  templateParams?: string[];
  mediaType?: 'image' | 'video' | 'document' | 'audio';
  mediaUrl?: string;
  caption?: string;
  companyId?: string;
}

export interface WhatsAppSendResult {
  success: boolean;
  status: 'DELIVERED' | 'FAILED' | 'NOT_CONFIGURED';
  method: 'meta_cloud_api' | 'not_configured';
  messageId?: string;
  recipient?: string;
  message?: string;
  waLink?: string;
  error?: string;
  fallbackNotice?: string;
}

export interface FacebookPublishOptions {
  pageId: string;
  accessToken: string;
  message: string;
  imageUrl?: string;
}

export interface InstagramPublishOptions {
  instagramId: string;
  accessToken: string;
  caption: string;
  imageUrl?: string;
  videoUrl?: string;
  canPublish?: () => Promise<boolean>;
}

/**
 * Resolves WhatsApp Cloud API credentials strictly for a specific company tenant.
 * Does NOT leak server environment variables to unintegrated tenants.
 */
export async function resolveWhatsAppCredentials(companyId?: string): Promise<WhatsAppCredentials> {
  if (companyId) {
    try {
      const integration = await getCompanyIntegration(companyId, 'whatsapp_cloud');
      if (integration && integration.credentials && (integration.status === 'connected' || integration.status === 'verified' || integration.status === 'saved')) {
        const phoneNumberId = String(integration.credentials.phoneNumberId || '').trim();
        const accessToken = String(integration.credentials.accessToken || '').trim();
        const wabaId = String(integration.credentials.wabaId || '').trim();
        const appSecret = String(integration.credentials.appSecret || '').trim();
        const webhookSecret = String(integration.credentials.webhookSecret || '').trim();

        return {
          phoneNumberId,
          accessToken,
          wabaId,
          appSecret,
          webhookSecret,
          configured: Boolean(phoneNumberId && accessToken),
        };
      }
    } catch {}

    // Strict tenant isolation: Tenant without integration gets NOT_CONFIGURED
    return {
      phoneNumberId: '',
      accessToken: '',
      wabaId: '',
      appSecret: '',
      webhookSecret: '',
      configured: false,
    };
  }

  // System/Platform Level Operations ONLY (when companyId is explicitly undefined)
  const envPhoneId = (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
  const envAccessToken = (process.env.WHATSAPP_ACCESS_TOKEN || process.env.META_ACCESS_TOKEN || '').trim();
  const envWabaId = (process.env.WHATSAPP_WABA_ID || process.env.WHATSAPP_BUSINESS_ACCOUNT_ID || '').trim();
  const envAppSecret = (process.env.WHATSAPP_APP_SECRET || process.env.META_APP_SECRET || '').trim();
  const envWebhookSecret = (process.env.WHATSAPP_WEBHOOK_SECRET || process.env.WHATSAPP_VERIFY_TOKEN || '').trim();

  return {
    phoneNumberId: envPhoneId,
    accessToken: envAccessToken,
    wabaId: envWabaId,
    appSecret: envAppSecret,
    webhookSecret: envWebhookSecret,
    configured: Boolean(envPhoneId && envAccessToken),
  };
}

/**
 * Resolves Meta Social (Facebook Page & Instagram Business) credentials strictly for a company.
 * Does NOT leak server environment variables to unintegrated tenants.
 */
export async function resolveMetaSocialCredentials(companyId?: string): Promise<MetaSocialCredentials> {
  if (companyId) {
    try {
      const integration = await getCompanyIntegration(companyId, 'meta_social');
      if (integration && integration.credentials && (integration.status === 'connected' || integration.status === 'verified' || integration.status === 'saved')) {
        const accessToken = String(integration.credentials.accessToken || '').trim();
        const pageId = String(integration.credentials.pageId || '').trim();
        const instagramId = String(integration.credentials.instagramId || '').trim();
        const appSecret = String(integration.credentials.appSecret || '').trim();

        return {
          accessToken,
          pageId,
          instagramId,
          appSecret,
          configured: Boolean(accessToken && (pageId || instagramId)),
        };
      }
    } catch {}

    return {
      accessToken: '',
      pageId: '',
      instagramId: '',
      appSecret: '',
      configured: false,
    };
  }

  // System/Platform Level Operations ONLY
  const envAccessToken = (process.env.META_ACCESS_TOKEN || process.env.FACEBOOK_ACCESS_TOKEN || '').trim();
  const envPageId = (process.env.META_PAGE_ID || process.env.FACEBOOK_PAGE_ID || '').trim();
  const envInstagramId = (process.env.META_INSTAGRAM_ID || process.env.INSTAGRAM_ACCOUNT_ID || '').trim();
  const envAppSecret = (process.env.META_APP_SECRET || '').trim();

  return {
    accessToken: envAccessToken,
    pageId: envPageId,
    instagramId: envInstagramId,
    appSecret: envAppSecret,
    configured: Boolean(envAccessToken && (envPageId || envInstagramId)),
  };
}

/**
 * Maps inbound WhatsApp webhook identifiers (phone_number_id, waba_id, display_phone_number)
 * strictly to the owning company tenant.
 *
 * CRITICAL MULTI-TENANT RULE:
 * Never routes to a generic/default company. Returns null if unmapped.
 */
export async function findCompanyByWhatsAppIdentifier(identifiers: {
  phoneNumberId?: string;
  wabaId?: string;
  displayPhoneNumber?: string;
}): Promise<string | null> {
  const { phoneNumberId, wabaId, displayPhoneNumber } = identifiers;
  // A WABA may have multiple sending numbers. Never route by WABA alone.
  if (typeof phoneNumberId !== 'string' || !/^[0-9]+$/.test(phoneNumberId)) return null;
  const { getCompanyIntegrationsByProvider } = await import('./db');
  const integrations = await getCompanyIntegrationsByProvider('whatsapp_cloud');
  const matches = integrations.filter(integ => {
    const creds = integ.credentials || {};
    return ['saved', 'connected', 'verified'].includes(integ.status) &&
      String(creds.phoneNumberId || '').trim() === phoneNumberId;
  });
  if (matches.length !== 1) return null;
  const match = matches[0];
  const creds = match.credentials || {};
  if (wabaId && creds.wabaId && String(creds.wabaId).trim() !== wabaId) return null;
  if (displayPhoneNumber && creds.displayPhoneNumber &&
      String(creds.displayPhoneNumber).replace(/[^0-9]/g, '') !== displayPhoneNumber.replace(/[^0-9]/g, '')) return null;
  return match.company_id || null;
}

/**
 * Validates Meta WhatsApp Webhook HMAC-SHA256 signature from 'x-hub-signature-256' header.
 * In production mode, webhook signature verification is strictly mandatory.
 */
export function verifyWhatsAppWebhookSignature(options: {
  rawBody: string | Buffer;
  signature?: string;
  appSecret?: string;
  isProduction?: boolean;
}): { isValid: boolean; error?: string } {
  const { rawBody, signature, appSecret } = options;
  const isProd = options.isProduction ?? (process.env.NODE_ENV === 'production' || (process.env.IS_PRODUCTION === 'true' && process.env.NODE_ENV !== 'development'));

  if (!appSecret) {
    if (isProd) {
      return { isValid: false, error: 'WHATSAPP_APP_SECRET is not configured in production mode. Refusing unverified webhook.' };
    }
    // In non-production sandbox without appSecret, return valid only if non-production
    return { isValid: true };
  }

  if (!signature) {
    return { isValid: false, error: 'Missing x-hub-signature-256 header' };
  }

  if (!signature.startsWith('sha256=')) {
    return { isValid: false, error: 'Invalid signature algorithm prefix (expected sha256=)' };
  }

  try {
    const rawBuffer = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody, 'utf-8');
    const expectedHash = 'sha256=' + crypto.createHmac('sha256', appSecret).update(rawBuffer).digest('hex');

    const sigBuffer = Buffer.from(signature, 'utf-8');
    const expBuffer = Buffer.from(expectedHash, 'utf-8');

    if (sigBuffer.length !== expBuffer.length || !crypto.timingSafeEqual(sigBuffer, expBuffer)) {
      return { isValid: false, error: 'Signature mismatch' };
    }

    return { isValid: true };
  } catch (err: any) {
    return { isValid: false, error: err?.message || 'Signature calculation failed' };
  }
}

export function verifyMetaWebhookSignature(
  rawBody: string | Buffer,
  signature?: string,
  appSecret?: string
): boolean {
  const res = verifyWhatsAppWebhookSignature({ rawBody, signature, appSecret });
  return res.isValid;
}

export { isWebhookEventProcessed, markWebhookEventProcessed } from './billingService';

/**
 * Validates Meta Webhook handshake (GET challenge request).
 */
export function verifyMetaWebhookHandshake(options: {
  mode?: string;
  token?: string;
  challenge?: string;
  expectedToken?: string;
}): { verified: boolean; challenge?: string; error?: string } {
  const { mode, token, challenge, expectedToken } = options;
  const effectiveExpected =
    expectedToken ||
    process.env.WHATSAPP_VERIFY_TOKEN ||
    process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN ||
    'aaditech_bga_whatsapp_verify_token';

  if (mode === 'subscribe' && token && token === effectiveExpected) {
    return { verified: true, challenge };
  }

  return { verified: false, error: 'Verification token mismatch or mode not subscribe' };
}

/**
 * Publishes a post to a Facebook Page via Graph API v21.0.
 * Confirms provider response and returns provider post ID.
 */
export async function publishToFacebookPage(options: FacebookPublishOptions): Promise<{
  success: boolean;
  status?: string;
  id?: string;
  error?: string;
}> {
  const { pageId, accessToken, message, imageUrl } = options;

  if (!pageId || !accessToken) {
    return { success: false, status: 'NOT_CONFIGURED', error: 'Facebook Page ID or Access Token is missing' };
  }

  try {
    let endpoint = `https://graph.facebook.com/v21.0/${pageId}/feed`;
    let payload: any = {
      message,
      access_token: accessToken,
    };

    if (imageUrl) {
      endpoint = `https://graph.facebook.com/v21.0/${pageId}/photos`;
      payload = {
        url: imageUrl,
        caption: message,
        access_token: accessToken,
      };
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15000),
    });

    const data = await res.json();
    const fbId = data.post_id || data.id;
    if (res.ok && !data.error && typeof fbId === 'string' && fbId.trim()) {
      return { success: true, id: fbId.trim() };
    }

    return {
      success: false,
      status: res.ok || res.status >= 500 || res.status === 408 ? 'UNKNOWN' : 'FAILED',
      error: data.error?.message || `Facebook Graph API response unconfirmed (status ${res.status})`,
    };
  } catch (err: any) {
    return {
      success: false,
      status: 'UNKNOWN',
      error: 'Facebook publishing response could not be confirmed.',
    };
  }
}

/**
 * Publishes an image or video to an Instagram Business Account via Graph API v21.0.
 * Executes the required 2-step Container Creation -> Container Publish flow.
 * Confirms provider response and returns provider media ID.
 */
export async function publishToInstagram(options: InstagramPublishOptions): Promise<{
  success: boolean;
  status?: string;
  id?: string;
  error?: string;
}> {
  const { instagramId, accessToken, caption, imageUrl, videoUrl } = options;

  if (!instagramId || !accessToken) {
    return { success: false, status: 'NOT_CONFIGURED', error: 'Instagram Business Account ID or Access Token is missing' };
  }

  if (!imageUrl && !videoUrl) {
    return { success: false, error: 'Instagram Business API requires an image or video asset URL to publish.' };
  }

  try {
    // Step 1: Create Media Container
    const containerPayload: any = {
      caption,
      access_token: accessToken,
    };

    if (videoUrl) {
      containerPayload.media_type = 'REELS';
      containerPayload.video_url = videoUrl;
    } else {
      containerPayload.image_url = imageUrl;
    }

    const containerRes = await fetch(`https://graph.facebook.com/v21.0/${instagramId}/media`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(containerPayload),
      signal: AbortSignal.timeout(15000),
    });

    const containerData = await containerRes.json();
    if (!containerRes.ok || containerData.error || typeof containerData.id !== 'string' || !containerData.id.trim()) {
      return {
        success: false,
        error: containerData.error?.message || 'Failed to initialize Instagram media container',
      };
    }

    const creationId = containerData.id.trim();

    // A container is not a published post. Revalidate before the final external write.
    if (options.canPublish) {
      let allowed = false;
      try { allowed = await options.canPublish(); } catch { /* fail closed */ }
      if (!allowed) return {
        success: false, status: 'SKIPPED_NOT_ELIGIBLE',
        error: 'Instagram publication paused before final media dispatch.',
      };
    }

    // Step 2: Publish Media Container
    const publishRes = await fetch(`https://graph.facebook.com/v21.0/${instagramId}/media_publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        creation_id: creationId,
        access_token: accessToken,
      }),
      signal: AbortSignal.timeout(15000),
    });

    const publishData = await publishRes.json();
    if (publishRes.ok && !publishData.error && typeof publishData.id === 'string' && publishData.id.trim()) {
      return { success: true, id: publishData.id.trim() };
    }

    return {
      success: false,
      status: publishRes.ok || publishRes.status >= 500 || publishRes.status === 408 ? 'UNKNOWN' : 'FAILED',
      error: publishData.error?.message || 'Failed to confirm Instagram media publication',
    };
  } catch (err: any) {
    return {
      success: false,
      status: 'UNKNOWN',
      error: 'Instagram publishing response could not be confirmed.',
    };
  }
}

/**
 * Sends a WhatsApp Cloud Message via Meta Graph API v21.0.
 * Enforces verified provider delivery and returns confirmed message ID.
 */
export async function sendWhatsAppCloudMessage(
  creds: WhatsAppCredentials,
  options: WhatsAppSendOptions
): Promise<{
  success: boolean;
  status?: string;
  messageId?: string;
  error?: string;
  rawResponse?: any;
}> {
  if (!creds || !creds.configured || !creds.phoneNumberId || !creds.accessToken) {
    return {
      success: false,
      status: 'NOT_CONFIGURED',
      error: 'WhatsApp Cloud API is not configured. Valid phone_number_id and access_token required.',
    };
  }

  const { to, message, templateName, languageCode, components, templateParams, mediaType, mediaUrl, caption } = options;

  let cleanTo = String(to).replace(/[^0-9]/g, '');
  if (cleanTo.length === 10) cleanTo = '91' + cleanTo;
  if (cleanTo.startsWith('0') && cleanTo.length === 11) cleanTo = '91' + cleanTo.substring(1);

  if (!cleanTo || cleanTo.length < 10) {
    return { success: false, error: 'Invalid recipient phone number format' };
  }

  const payload: any = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: cleanTo,
  };

  if (mediaType && mediaUrl) {
    payload.type = mediaType;
    payload[mediaType] = {
      link: mediaUrl,
      caption: caption || message || '',
    };
  } else if (templateName) {
    payload.type = 'template';
    const templateObj: any = {
      name: templateName,
      language: { code: languageCode || 'en_US' },
    };

    if (components && Array.isArray(components) && components.length > 0) {
      templateObj.components = components;
    } else if (templateParams && Array.isArray(templateParams) && templateParams.length > 0) {
      templateObj.components = [
        {
          type: 'body',
          parameters: templateParams.map((param) => ({
            type: 'text',
            text: String(param),
          })),
        },
      ];
    }
    payload.template = templateObj;
  } else {
    payload.type = 'text';
    payload.text = {
      preview_url: true,
      body: message || '',
    };
  }

  try {
    const waRes = await fetch(`https://graph.facebook.com/v21.0/${creds.phoneNumberId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${creds.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(12000),
    });

    const waData = await waRes.json();
    const messageId = waData.messages?.[0]?.id;
    if (waRes.ok && !waData.error && typeof messageId === 'string' && messageId.trim()) {
      return {
        success: true,
        messageId: messageId.trim(),
        rawResponse: waData,
      };
    }

    return {
      success: false,
      status: waRes.ok || waRes.status >= 500 || waRes.status === 408 ? 'UNKNOWN' : 'FAILED',
      error: waData.error?.message || `Meta Cloud API message response unconfirmed (status ${waRes.status})`,
      rawResponse: waData,
    };
  } catch (err: any) {
    return {
      success: false,
      status: 'UNKNOWN',
      error: 'WhatsApp message response could not be confirmed.',
    };
  }
}
