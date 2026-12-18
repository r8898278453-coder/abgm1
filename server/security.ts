import crypto from 'crypto';
import { Request, Response, NextFunction } from 'express';
import cors from 'cors';

// ====================================================================
// 1. CORS Configuration (Tenant & Production Safe)
// ====================================================================

// Allowed origins whitelist for production and development
const ALLOWED_ORIGIN_PATTERNS: (string | RegExp)[] = [
  'https://bga.aaditechs.in',
  'https://aaditechs.in',
  'https://localhost', // Capacitor Android WebView (androidScheme: 'https')
  'capacitor://localhost', // Capacitor iOS WebView
  'http://localhost:3000',
  'http://localhost:5173',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:5173',
  /^https:\/\/[a-z0-9-]+\.aaditechs\.in$/, // HTTPS aaditechs.in subdomains only
];

/**
 * Checks whether an origin is allowed by whitelist patterns or environment configuration.
 */
export function isOriginAllowed(origin?: string | null): boolean {
  if (!origin) return true;

  // Environment-configured extra allowed origins (e.g. specific preview host)
  const envOrigins = (process.env.ALLOWED_ORIGINS || process.env.ALLOWED_ORIGIN || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  if (envOrigins.includes(origin)) return true;

  // Allow the exact configured APP_URL origin
  const appUrl = process.env.APP_URL?.trim();
  if (appUrl) {
    try {
      const parsed = new URL(appUrl);
      if ((parsed.protocol === 'https:' || parsed.protocol === 'http:') && parsed.origin === origin) {
        return true;
      }
    } catch {
      // Ignore malformed APP_URL
    }
  }

  return ALLOWED_ORIGIN_PATTERNS.some((pattern) => {
    if (typeof pattern === 'string') {
      return pattern === origin;
    }
    return pattern.test(origin);
  });
}

const authenticatedCors = cors({
  origin: (origin, callback) => {
    // Allow server-to-server, same-origin, or non-browser requests (e.g. mobile apps, curl, cron)
    if (!origin) {
      callback(null, true);
      return;
    }

    if (isOriginAllowed(origin) || process.env.NODE_ENV !== 'production') {
      callback(null, true);
    } else {
      // Reject cross-origin request cleanly without throwing an unhandled Error into the Express pipeline
      callback(null, false);
    }
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: [
    'Content-Type',
    'Authorization',
    'X-Requested-With',
    'Accept',
    'Origin',
    'Cache-Control',
    'x-cron-secret',
    'X-Cron-Secret',
  ],
  exposedHeaders: ['X-RateLimit-Limit', 'X-RateLimit-Remaining', 'X-RateLimit-Reset'],
  maxAge: 86400, // 24 hours preflight cache
});

// Only the public, token-authorized lead ingestion endpoint accepts external
// storefront origins. It never accepts browser credentials via CORS.
const publicLeadCors = cors({
  origin: '*',
  credentials: false,
  methods: ['POST', 'OPTIONS'],
  allowedHeaders: ['Content-Type'],
  maxAge: 600,
});

export function corsMiddleware(req: Request, res: Response, next: NextFunction): void {
  const publicLeadPath = /^\/api\/public\/leads?\/?$/i.test(req.path);
  if (publicLeadPath && (req.method === 'POST' || req.method === 'OPTIONS')) {
    publicLeadCors(req, res, next);
    return;
  }
  authenticatedCors(req, res, next);
}

// ====================================================================
// 2. Enterprise Security Headers Middleware
// ====================================================================

export function securityHeadersMiddleware(req: Request, res: Response, next: NextFunction): void {
  // Prevent MIME-sniffing
  res.setHeader('X-Content-Type-Options', 'nosniff');

  // Enable XSS filter in legacy browsers
  res.setHeader('X-XSS-Protection', '1; mode=block');

  // Referrer Policy: Send full URL for same-origin, domain-only for cross-origin HTTPS
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

  // Prevent browser from caching sensitive API responses
  if (req.path.startsWith('/api/auth') || req.path.startsWith('/api/integrations')) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
  }

  // Restrict sensitive hardware APIs
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

  // Prevent clickjacking while allowing Google AI Studio preview & authorized production domain.
  // In development, the AI Studio reverse proxy (Nginx) manages frame-ancestors; in production, Express enforces it.
  if (process.env.NODE_ENV === 'production') {
    res.setHeader(
      'Content-Security-Policy',
      "frame-ancestors 'self' https://*.google.com https://*.run.app https://ai.studio https://bga.aaditechs.in https://*.aaditechs.in https://*.hostingersite.com;"
    );
  }

  next();
}

// ====================================================================
// 3. Request Logging & Audit Monitoring
// ====================================================================

interface AuditLogEntry {
  timestamp: string;
  method: string;
  url: string;
  statusCode: number;
  durationMs: number;
  clientIp: string;
  userAgent?: string;
  authHeaderPresent: boolean;
}

export function requestAuditLogger(req: Request, res: Response, next: NextFunction): void {
  // Skip high-frequency static asset logging
  if (
    req.path.startsWith('/@fs') ||
    req.path.startsWith('/@vite') ||
    req.path.startsWith('/node_modules') ||
    req.path.endsWith('.js') ||
    req.path.endsWith('.css') ||
    req.path.endsWith('.svg') ||
    req.path.endsWith('.png')
  ) {
    next();
    return;
  }

  const startTime = Date.now();
  const clientIp = req.ip || req.socket.remoteAddress || 'unknown';

  res.on('finish', () => {
    const durationMs = Date.now() - startTime;
    const statusCode = res.statusCode;
    const isApi = req.path.startsWith('/api/');

    if (isApi) {
      const rawUrl = req.originalUrl || req.url;
      const sanitizedUrl = rawUrl.replace(
        /([?&](?:secret|token|code|state|api_?key|key|access_token|refresh_token|password|auth)=)[^&#]*/gi,
        '$1[REDACTED]'
      );
      const logEntry: AuditLogEntry = {
        timestamp: new Date().toISOString(),
        method: req.method,
        url: sanitizedUrl,
        statusCode,
        durationMs,
        clientIp,
        userAgent: req.headers['user-agent'],
        authHeaderPresent: Boolean(req.headers.authorization),
      };

      // Colorized console output for dev & structured JSON for production monitoring
      if (statusCode >= 500) {
        console.error(`[AUDIT-ERROR] ${logEntry.method} ${logEntry.url} ${statusCode} - ${durationMs}ms - IP: ${clientIp}`);
      } else if (statusCode >= 400) {
        console.warn(`[AUDIT-WARN] ${logEntry.method} ${logEntry.url} ${statusCode} - ${durationMs}ms - IP: ${clientIp}`);
      } else {
        console.log(`[AUDIT-OK] ${logEntry.method} ${logEntry.url} ${statusCode} - ${durationMs}ms`);
      }
    }
  });

  next();
}

// ====================================================================
// 4. Mandatory Scheduler Authorization (All Environments)
// ====================================================================

export interface SchedulerAuthInput {
  headerSecret?: string | null;
  expectedSecret?: string | null;
  isPlatformAdmin?: boolean;
}

export interface SchedulerAuthResult {
  authorized: boolean;
  reason: 'CRON_SECRET' | 'PLATFORM_ADMIN' | 'UNAUTHORIZED';
  status: 200 | 403;
  error?: string;
}

/**
 * Evaluates scheduler tick authorization unconditionally in every environment.
 * Grants access only to a matching non-empty CRON_SECRET header (constant-time digest compare)
 * or an authenticated platform administrator.
 */
export function evaluateSchedulerAuthorization(input: SchedulerAuthInput): SchedulerAuthResult {
  const headerSecret = typeof input.headerSecret === 'string' ? input.headerSecret.trim() : '';
  const expectedSecret = typeof input.expectedSecret === 'string' ? input.expectedSecret.trim() : '';

  if (expectedSecret && headerSecret) {
    const a = crypto.createHash('sha256').update(headerSecret, 'utf8').digest();
    const b = crypto.createHash('sha256').update(expectedSecret, 'utf8').digest();
    if (crypto.timingSafeEqual(a, b)) {
      return { authorized: true, reason: 'CRON_SECRET', status: 200 };
    }
  }

  if (input.isPlatformAdmin === true) {
    return { authorized: true, reason: 'PLATFORM_ADMIN', status: 200 };
  }

  return {
    authorized: false,
    reason: 'UNAUTHORIZED',
    status: 403,
    error: 'Unauthorized: Valid x-cron-secret header (CRON_SECRET) or platform_admin authorization required',
  };
}
