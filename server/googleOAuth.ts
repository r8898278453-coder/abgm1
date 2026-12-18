import crypto from 'crypto';
import type { Request, Response } from 'express';
import { getCompanyIntegration, saveCompanyIntegration, type DbIntegration } from './db';

const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const GBP_OAUTH_SCOPE = 'https://www.googleapis.com/auth/business.manage';
export const GBP_OAUTH_CALLBACK_PATH = '/api/google/oauth/callback';
const OAUTH_NONCE_COOKIE = 'abga_gbp_oauth_nonce';
const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_STATES = 500;
const REFRESH_SKEW_MS = 2 * 60 * 1000;

interface PendingOAuthState {
  companyId: string;
  userId: string;
  nonceHash: string;
  createdAt: number;
}

declare global {
  // eslint-disable-next-line no-var
  var __abga_gbp_oauth_states: Map<string, PendingOAuthState> | undefined;
}

function getStateStore(): Map<string, PendingOAuthState> {
  if (!global.__abga_gbp_oauth_states) {
    global.__abga_gbp_oauth_states = new Map<string, PendingOAuthState>();
  }
  return global.__abga_gbp_oauth_states;
}

function pruneExpiredStates(store: Map<string, PendingOAuthState>): void {
  const now = Date.now();
  for (const [key, value] of store.entries()) {
    if (now - value.createdAt > STATE_TTL_MS) {
      store.delete(key);
    }
  }
  while (store.size >= MAX_PENDING_STATES) {
    const oldest = store.keys().next().value;
    if (!oldest) break;
    store.delete(oldest);
  }
}

export function getGoogleOAuthClientConfig(): { clientId: string; clientSecret: string } | null {
  const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID?.trim() || '';
  const clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET?.trim() || '';
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret };
}

export function getGoogleOAuthRedirectUri(): string {
  const configured = process.env.APP_URL?.trim();
  if (configured) {
    try {
      const parsed = new URL(configured);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return `${parsed.origin}${GBP_OAUTH_CALLBACK_PATH}`;
      }
    } catch {
      // Fall through to localhost default
    }
  }
  const port = process.env.PORT || '3000';
  return `http://localhost:${port}${GBP_OAUTH_CALLBACK_PATH}`;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function constantTimeEqualHex(a: string, b: string): boolean {
  try {
    const bufA = Buffer.from(a, 'hex');
    const bufB = Buffer.from(b, 'hex');
    if (bufA.length === 0 || bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
  } catch {
    return false;
  }
}

function parseCookieHeader(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return out;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

function isSecureCookieContext(req: Request, redirectUri: string): boolean {
  if (redirectUri.startsWith('https://')) return true;
  if (req.secure) return true;
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return proto === 'https';
}

function appendSetCookie(res: Response, cookieValue: string): void {
  const existing = res.getHeader('Set-Cookie');
  if (!existing) {
    res.setHeader('Set-Cookie', [cookieValue]);
  } else if (Array.isArray(existing)) {
    res.setHeader('Set-Cookie', [...existing.map(String), cookieValue]);
  } else {
    res.setHeader('Set-Cookie', [String(existing), cookieValue]);
  }
}

export function createGoogleOAuthAuthorizationUrl(
  req: Request,
  res: Response,
  params: { companyId: string; userId: string }
): { url: string; redirectUri: string } | null {
  const client = getGoogleOAuthClientConfig();
  if (!client) return null;

  const redirectUri = getGoogleOAuthRedirectUri();
  const state = crypto.randomBytes(24).toString('base64url');
  const nonce = crypto.randomBytes(24).toString('base64url');

  const store = getStateStore();
  pruneExpiredStates(store);
  store.set(state, {
    companyId: params.companyId,
    userId: params.userId,
    nonceHash: sha256Hex(nonce),
    createdAt: Date.now(),
  });

  const secure = isSecureCookieContext(req, redirectUri);
  // Cross-site iframe/popup compatibility requires SameSite=None; Secure without Partitioned.
  const cookieAttrs = [
    `${OAUTH_NONCE_COOKIE}=${encodeURIComponent(nonce)}`,
    'HttpOnly',
    `Path=${GBP_OAUTH_CALLBACK_PATH}`,
    `Max-Age=${Math.floor(STATE_TTL_MS / 1000)}`,
    secure ? 'SameSite=None' : 'SameSite=Lax',
    ...(secure ? ['Secure'] : []),
  ];
  appendSetCookie(res, cookieAttrs.join('; '));

  const authUrl = new URL(GOOGLE_AUTH_ENDPOINT);
  authUrl.searchParams.set('client_id', client.clientId);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', GBP_OAUTH_SCOPE);
  authUrl.searchParams.set('access_type', 'offline');
  authUrl.searchParams.set('prompt', 'consent');
  authUrl.searchParams.set('include_granted_scopes', 'true');
  authUrl.searchParams.set('state', state);

  return { url: authUrl.toString(), redirectUri };
}

export function consumeGoogleOAuthState(
  req: Request,
  res: Response,
  state: string
): { companyId: string; userId: string } | null {
  const redirectUri = getGoogleOAuthRedirectUri();
  const secure = isSecureCookieContext(req, redirectUri);
  const clearAttrs = [
    `${OAUTH_NONCE_COOKIE}=`,
    'HttpOnly',
    `Path=${GBP_OAUTH_CALLBACK_PATH}`,
    'Max-Age=0',
    secure ? 'SameSite=None' : 'SameSite=Lax',
    ...(secure ? ['Secure'] : []),
  ];
  appendSetCookie(res, clearAttrs.join('; '));

  if (!state || typeof state !== 'string') return null;
  const store = getStateStore();
  const entry = store.get(state);
  store.delete(state);
  if (!entry) return null;
  if (Date.now() - entry.createdAt > STATE_TTL_MS) return null;

  const cookies = parseCookieHeader(req.headers.cookie);
  const nonce = cookies[OAUTH_NONCE_COOKIE];
  if (!nonce || !constantTimeEqualHex(sha256Hex(nonce), entry.nonceHash)) {
    return null;
  }

  return { companyId: entry.companyId, userId: entry.userId };
}

export async function exchangeGoogleOAuthCode(
  code: string,
  redirectUri: string,
  request: typeof fetch = fetch
): Promise<
  | { ok: true; accessToken: string; refreshToken?: string; expiresAt?: string; scope?: string }
  | { ok: false; error: string }
> {
  const client = getGoogleOAuthClientConfig();
  if (!client) return { ok: false, error: 'Google OAuth client credentials are not configured on the server.' };

  const body = new URLSearchParams({
    code,
    client_id: client.clientId,
    client_secret: client.clientSecret,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code',
  });

  try {
    const response = await request(GOOGLE_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(10000),
    });
    const data: any = await response.json().catch(() => null);
    if (!response.ok || !data || typeof data.access_token !== 'string' || !data.access_token.trim()) {
      return { ok: false, error: data?.error_description || data?.error || 'Google token exchange failed.' };
    }
    const expiresIn = typeof data.expires_in === 'number' && Number.isFinite(data.expires_in) ? data.expires_in : null;
    return {
      ok: true,
      accessToken: data.access_token.trim(),
      refreshToken: typeof data.refresh_token === 'string' && data.refresh_token.trim() ? data.refresh_token.trim() : undefined,
      expiresAt: expiresIn ? new Date(Date.now() + expiresIn * 1000).toISOString() : undefined,
      scope: typeof data.scope === 'string' ? data.scope : undefined,
    };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Unable to reach Google token endpoint.' };
  }
}

export function renderOAuthCallbackHtml(payload: { success: boolean; error?: string; companyId?: string }): string {
  const redirectUri = getGoogleOAuthRedirectUri();
  let targetOrigin = '';
  try {
    targetOrigin = new URL(redirectUri).origin;
  } catch {
    targetOrigin = '';
  }

  const message = payload.success
    ? { type: 'OAUTH_AUTH_SUCCESS', provider: 'google_gmb_oauth', companyId: payload.companyId || null }
    : { type: 'OAUTH_AUTH_ERROR', provider: 'google_gmb_oauth', error: String(payload.error || 'Authorization failed').slice(0, 240) };

  const safeMsgJson = JSON.stringify(message).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
  const safeOriginJson = JSON.stringify(targetOrigin).replace(/</g, '\\u003c');
  const statusText = payload.success
    ? 'Google Business Profile connected. This window will close automatically.'
    : 'Google Business Profile authorization could not be completed. You can close this window and retry.';

  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8" /><title>Google Authorization</title></head>
<body style="font-family:sans-serif;padding:24px;color:#0f172a;">
  <p>${statusText}</p>
  <script>
    (function() {
      var msg = ${safeMsgJson};
      var origin = ${safeOriginJson};
      try {
        if (window.opener && origin) {
          window.opener.postMessage(msg, origin);
        }
      } catch (e) {}
      setTimeout(function() { window.close(); }, 250);
    })();
  </script>
</body>
</html>`;
}

export function normalizeGoogleResourceSegment(value: unknown, prefix: string): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  const raw = trimmed.startsWith(`${prefix}/`) ? trimmed.slice(prefix.length + 1) : trimmed;
  return /^[A-Za-z0-9_-]+$/.test(raw) && raw.length <= 200 ? raw : null;
}

export async function resolveValidGoogleOAuthIntegration(
  companyId: string,
  request: typeof fetch = fetch
): Promise<DbIntegration | null> {
  const integration = await getCompanyIntegration(companyId, 'google_gmb_oauth');
  if (!integration || integration.company_id !== companyId) return null;

  const creds = integration.credentials || {};
  const accessToken = typeof creds.oauthToken === 'string' ? creds.oauthToken.trim() : '';
  const refreshToken = typeof creds.refreshToken === 'string' ? creds.refreshToken.trim() : '';
  const expiresAtRaw = typeof creds.expiresAt === 'string' ? creds.expiresAt : '';
  const expiresAtMs = expiresAtRaw ? Date.parse(expiresAtRaw) : NaN;

  const needsRefresh = Boolean(refreshToken) && (
    !accessToken ||
    (Number.isFinite(expiresAtMs) && Date.now() >= expiresAtMs - REFRESH_SKEW_MS)
  );

  if (!needsRefresh) return integration;

  const client = getGoogleOAuthClientConfig();
  if (!client) return integration;

  const body = new URLSearchParams({
    client_id: client.clientId,
    client_secret: client.clientSecret,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  });

  try {
    const response = await request(GOOGLE_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(10000),
    });
    const data: any = await response.json().catch(() => null);
    if (!response.ok || !data || typeof data.access_token !== 'string' || !data.access_token.trim()) {
      return integration;
    }
    const expiresIn = typeof data.expires_in === 'number' && Number.isFinite(data.expires_in) ? data.expires_in : 3600;
    const nextCreds = {
      ...creds,
      oauthToken: data.access_token.trim(),
      refreshToken: typeof data.refresh_token === 'string' && data.refresh_token.trim() ? data.refresh_token.trim() : refreshToken,
      expiresAt: new Date(Date.now() + expiresIn * 1000).toISOString(),
    };
    const saved = await saveCompanyIntegration(companyId, 'google_gmb_oauth', {
      status: integration.status === 'disconnected' ? 'connected' : integration.status,
      credentials: nextCreds,
      config: integration.config || {},
      last_tested_at: new Date().toISOString(),
      last_error: null,
    });
    return saved;
  } catch {
    return integration;
  }
}

const STAR_RATING_MAP: Record<string, number> = {
  ONE: 1,
  TWO: 2,
  THREE: 3,
  FOUR: 4,
  FIVE: 5,
};

export async function fetchGbpLocationReviews(
  integration: DbIntegration | null,
  companyId: string,
  request: typeof fetch = fetch
): Promise<{ ok: true; reviews: any[]; totalReviewCount?: number; averageRating?: number } | { ok: false; status: number; error: string }> {
  if (!integration || integration.company_id !== companyId || integration.provider !== 'google_gmb_oauth') {
    return { ok: false, status: 400, error: 'Google Business Profile OAuth integration is not configured.' };
  }
  const creds = integration.credentials || {};
  const account = normalizeGoogleResourceSegment(creds.accountId, 'accounts');
  const location = normalizeGoogleResourceSegment(creds.locationId, 'locations');
  const token = typeof creds.oauthToken === 'string' ? creds.oauthToken.trim() : '';
  if (!account || !location || !token || /[\r\n]/.test(token)) {
    return { ok: false, status: 400, error: 'Valid Account ID, Location ID, and OAuth token are required to sync Google Business Profile reviews.' };
  }

  const url = `https://mybusiness.googleapis.com/v4/accounts/${account}/locations/${location}/reviews?pageSize=50`;
  try {
    const response = await request(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
    const body: any = await response.json().catch(() => null);
    if (!response.ok || !body || body.error) {
      return {
        ok: false,
        status: response.status >= 400 && response.status < 500 ? response.status : 502,
        error: body?.error?.message || `Google Business Profile reviews.list returned HTTP ${response.status}`,
      };
    }
    const rawReviews = Array.isArray(body.reviews) ? body.reviews : [];
    const mapped = rawReviews
      .filter((r: any) => r && typeof r === 'object')
      .map((r: any) => {
        const star = typeof r.starRating === 'string' ? STAR_RATING_MAP[r.starRating.toUpperCase()] ?? null : null;
        const createdMs = typeof r.createTime === 'string' ? Date.parse(r.createTime) : NaN;
        const reviewId = typeof r.reviewId === 'string' && r.reviewId.trim()
          ? r.reviewId.trim()
          : (typeof r.name === 'string' ? r.name.split('/').pop() || null : null);
        return {
          review_id: reviewId,
          name: typeof r.name === 'string' ? r.name : undefined,
          author_name: r.reviewer?.isAnonymous ? 'Google User' : (r.reviewer?.displayName || 'Google User'),
          rating: star,
          text: typeof r.comment === 'string' ? r.comment : '',
          time: Number.isFinite(createdMs) ? Math.floor(createdMs / 1000) : undefined,
          relative_time_description: null,
        };
      });
    return {
      ok: true,
      reviews: mapped,
      totalReviewCount: typeof body.totalReviewCount === 'number' ? body.totalReviewCount : undefined,
      averageRating: typeof body.averageRating === 'number' ? body.averageRating : undefined,
    };
  } catch (err: any) {
    return { ok: false, status: 502, error: err?.message || 'Failed to fetch Google Business Profile reviews.' };
  }
}
