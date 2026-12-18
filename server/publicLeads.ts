import type { Request, Response } from 'express';
import {
  createLead,
  findCompanyByPublicFormToken,
  findCompanyByWebsiteSubdomain,
  findCustomDomainByHost,
  getSystemSetting,
  getWebsiteConfigByCompany,
  normalizeRoutingHostname,
  type DbCompany,
} from './db';
import { calculateMessageIntent } from './intentScoring';

const RESERVED_SUBDOMAINS = new Set([
  'www',
  'bga',
  'api',
  'admin',
  'app',
  'mail',
  'smtp',
  'imap',
  'ftp',
  'cname',
  'dns',
  'ns1',
  'ns2',
  'staging',
  'stage',
  'dev',
  'preview',
  'status',
  'support',
  'help',
  'docs',
]);

const PLATFORM_ROOT_HOSTS = new Set([
  'bga.aaditechs.in',
  'aaditechs.in',
  'www.aaditechs.in',
  'localhost',
  '127.0.0.1',
]);

export type TenantRoutingMethod = 'custom_domain' | 'subdomain' | 'public_form_token';

export type TenantHostResolution =
  | { status: 'matched'; company: DbCompany; method: 'custom_domain' | 'subdomain'; host: string }
  | { status: 'unverified_domain'; host: string; domainStatus: string }
  | { status: 'none'; host: string | null };

export type PublicLeadTenantResolution =
  | { ok: true; company: DbCompany; method: TenantRoutingMethod; inquiryEnabled: true }
  | { ok: false; status: 400 | 403; error: string; code: string };

async function getConfiguredSubdomainRoots(): Promise<string[]> {
  const roots = new Set<string>(['bga.aaditechs.in', 'aaditechs.in']);
  const envRoot = normalizeRoutingHostname(process.env.STOREFRONT_ROOT_DOMAIN);
  if (envRoot) roots.add(envRoot);
  try {
    const dbRoot = normalizeRoutingHostname(await getSystemSetting('app.subdomain_domain'));
    if (dbRoot) roots.add(dbRoot);
  } catch {
    // Do not fail routing on optional setting read; custom domains still checked strictly.
  }
  return Array.from(roots);
}

/**
 * Resolves a tenant strictly from a normalized trusted hostname using:
 * 1. Exact active (`status === 'active'`) custom_domains match
 * 2. Exact unique website_configs.subdomain match under configured root domains
 * Never returns a default tenant. Explicitly flags unverified/failed custom domains.
 */
export async function resolveTenantByHost(rawHost?: string | null): Promise<TenantHostResolution> {
  const host = normalizeRoutingHostname(rawHost);
  if (!host) return { status: 'none', host: null };

  // 1. Check custom_domains first so a registered unverified/failed domain is explicitly rejected.
  const customDomain = await findCustomDomainByHost(host);
  if (customDomain) {
    if (customDomain.status !== 'active') {
      return { status: 'unverified_domain', host, domainStatus: customDomain.status };
    }
    const { getCompanyById } = await import('./db');
    const company = await getCompanyById(customDomain.company_id);
    if (!company) {
      return { status: 'unverified_domain', host, domainStatus: 'missing_company' };
    }
    return { status: 'matched', company, method: 'custom_domain', host };
  }

  // Never treat primary platform hosts as tenant subdomains.
  if (PLATFORM_ROOT_HOSTS.has(host)) {
    return { status: 'none', host };
  }

  // 2. Check single-label tenant subdomain under configured root domain(s).
  const roots = await getConfiguredSubdomainRoots();
  for (const root of roots) {
    const suffix = `.${root}`;
    if (host.endsWith(suffix)) {
      const sublabel = host.slice(0, -suffix.length);
      // Allow only single-label non-reserved subdomains.
      if (!sublabel || sublabel.includes('.') || RESERVED_SUBDOMAINS.has(sublabel)) {
        return { status: 'none', host };
      }
      const company = await findCompanyByWebsiteSubdomain(sublabel);
      if (company) {
        return { status: 'matched', company, method: 'subdomain', host };
      }
    }
  }

  return { status: 'none', host };
}

/**
 * Resolves the authoritative target tenant for a public inquiry without default fallback.
 * Enforces revocation (website_configs.enable_inquiry_form !== false), unverified domain
 * rejection, invalid token rejection, and cross-tenant host/origin/token mismatch rejection.
 */
export async function resolvePublicLeadTenant(params: {
  hostname?: string | null;
  origin?: string | null;
  providedToken?: unknown;
}): Promise<PublicLeadTenantResolution> {
  const rawToken = params.providedToken;
  const hasTokenField = rawToken !== undefined && rawToken !== null && String(rawToken).trim() !== '';
  let trimmedToken = '';

  if (hasTokenField) {
    if (typeof rawToken !== 'string') {
      return { ok: false, status: 400, code: 'INVALID_FORM_TOKEN', error: 'Invalid public form routing identifier.' };
    }
    trimmedToken = rawToken.trim();
    if (trimmedToken.length > 64) {
      return { ok: false, status: 400, code: 'INVALID_FORM_TOKEN', error: 'Invalid public form routing identifier.' };
    }
  }

  let tokenCompany: DbCompany | null = null;
  if (hasTokenField) {
    tokenCompany = await findCompanyByPublicFormToken(trimmedToken);
    if (!tokenCompany) {
      return {
        ok: false,
        status: 400,
        code: 'UNKNOWN_OR_REVOKED_TOKEN',
        error: 'Invalid, unrecognized, or revoked publicFormToken.',
      };
    }
  }

  const hostResult = await resolveTenantByHost(params.hostname);
  if (hostResult.status === 'unverified_domain') {
    return {
      ok: false,
      status: 403,
      code: 'DOMAIN_NOT_VERIFIED',
      error: 'This domain is not verified for public lead routing.',
    };
  }

  const hostCompany = hostResult.status === 'matched' ? hostResult.company : null;

  // Reject conflicting token and host identifiers (prevents cross-tenant submission spoofing).
  if (tokenCompany && hostCompany && tokenCompany.id !== hostCompany.id) {
    return {
      ok: false,
      status: 403,
      code: 'TENANT_ROUTING_MISMATCH',
      error: 'Public form routing identifier does not match the active domain workspace.',
    };
  }

  const targetCompany = tokenCompany || hostCompany;
  const method: TenantRoutingMethod | null = tokenCompany
    ? 'public_form_token'
    : hostResult.status === 'matched'
      ? hostResult.method
      : null;

  if (!targetCompany || !method) {
    return {
      ok: false,
      status: 400,
      code: 'MISSING_TENANT_ROUTE',
      error: 'Unable to route this inquiry automatically. Submit from a verified business domain/storefront or provide a valid publicFormToken.',
    };
  }

  // Unified Origin-vs-target-tenant validation for BOTH host-routed and token-routed submissions:
  // - No Origin header (server-to-server/API/curl) is allowed when routing is otherwise valid.
  // - Platform root host Origin (e.g. bga.aaditechs.in) and unregistered external static-export
  //   storefront Origins are allowed when paired with a valid publicFormToken.
  // - An Origin belonging to a different active tenant is ALWAYS rejected (403).
  // - An Origin belonging to a registered unverified/failed custom domain is ALWAYS rejected (403).
  if (params.origin && typeof params.origin === 'string') {
    const rawOrigin = params.origin.trim();
    if (rawOrigin && rawOrigin.toLowerCase() !== 'null') {
      const originResult = await resolveTenantByHost(rawOrigin);
      if (originResult.status === 'unverified_domain') {
        return {
          ok: false,
          status: 403,
          code: 'ORIGIN_DOMAIN_NOT_VERIFIED',
          error: 'Request origin domain is not verified for public lead routing.',
        };
      }
      if (originResult.status === 'matched' && originResult.company.id !== targetCompany.id) {
        return {
          ok: false,
          status: 403,
          code: 'ORIGIN_TENANT_MISMATCH',
          error: 'Request origin does not match the target business workspace.',
        };
      }
    }
  }

  const websiteConfig = await getWebsiteConfigByCompany(targetCompany.id);
  if (websiteConfig && websiteConfig.enable_inquiry_form === false) {
    return {
      ok: false,
      status: 403,
      code: 'INQUIRY_FORM_DISABLED',
      error: 'Public inquiry submissions are currently disabled for this workspace.',
    };
  }

  return { ok: true, company: targetCompany, method, inquiryEnabled: true };
}

/**
 * Non-sensitive public context endpoint so forms can detect automatic host routing
 * without exposing company IDs, workspace tokens, or credentials.
 */
export async function handlePublicFormContext(req: Request, res: Response): Promise<void> {
  try {
    const resolution = await resolveTenantByHost(req.hostname);
    if (resolution.status === 'unverified_domain') {
      res.status(403).json({
        routed: false,
        inquiryEnabled: false,
        reason: 'DOMAIN_NOT_VERIFIED',
        formAction: '/api/public/leads',
      });
      return;
    }
    if (resolution.status !== 'matched') {
      res.status(200).json({
        routed: false,
        inquiryEnabled: false,
        formAction: '/api/public/leads',
      });
      return;
    }

    const websiteConfig = await getWebsiteConfigByCompany(resolution.company.id);
    const inquiryEnabled = websiteConfig ? websiteConfig.enable_inquiry_form !== false : true;
    res.status(200).json({
      routed: true,
      routingMethod: resolution.method,
      businessName: resolution.company.name,
      inquiryEnabled,
      formAction: '/api/public/leads',
    });
  } catch {
    res.status(503).json({
      routed: false,
      inquiryEnabled: false,
      error: 'Unable to determine public form routing context.',
    });
  }
}

export function createPublicLeadHandler(options?: {
  notifyTenantTelegram?: (companyId: string, message: string) => Promise<void>;
}) {
  return async function handlePublicLeadSubmission(req: Request, res: Response): Promise<void> {
    try {
      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
        res.status(400).json({ success: false, error: 'Invalid inquiry payload' });
        return;
      }

      // 1. Honeypot check
      if (req.body._hp || req.body.website_url_hp || req.body._gotcha) {
        res.status(200).json({ success: true, message: 'Inquiry received' });
        return;
      }

      const {
        name,
        company,
        phone,
        email,
        service,
        budget,
        source,
        notes,
        form_token,
        formToken,
        publicFormToken,
        public_form_token,
        token,
      } = req.body;

      // Reject conflicting explicit token aliases in the same payload.
      const suppliedTokenAliases = [form_token, formToken, publicFormToken, public_form_token, token]
        .filter((v) => v !== undefined && v !== null && String(v).trim() !== '');
      const uniqueTokenValues = new Set(
        suppliedTokenAliases.map((v) => (typeof v === 'string' ? v.trim() : '__NON_STRING__'))
      );
      if (uniqueTokenValues.size > 1) {
        res.status(400).json({ success: false, error: 'Conflicting public form routing identifiers provided.' });
        return;
      }
      const providedToken = suppliedTokenAliases.length > 0 ? suppliedTokenAliases[0] : undefined;

      if (
        typeof name !== 'string' ||
        !name.trim() ||
        name.trim().length > 128 ||
        typeof phone !== 'string' ||
        !phone.trim() ||
        phone.trim().length > 64
      ) {
        res.status(400).json({ success: false, error: 'Name and phone number are required' });
        return;
      }

      const optionalFields: [unknown, number][] = [
        [company, 128],
        [email, 191],
        [service, 191],
        [budget, 64],
        [source, 64],
        [notes, 10000],
      ];
      if (
        optionalFields.some(
          ([value, limit]) => value != null && (typeof value !== 'string' || value.trim().length > limit)
        )
      ) {
        res.status(400).json({ success: false, error: 'Invalid inquiry fields' });
        return;
      }

      const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin : null;
      const tenant = await resolvePublicLeadTenant({
        hostname: req.hostname,
        origin: originHeader,
        providedToken,
      });
      if (tenant.ok === false) {
        const failed = tenant as { ok: false; status: 400 | 403; error: string; code: string };
        res.status(failed.status).json({ success: false, error: failed.error, code: failed.code });
        return;
      }

      const targetCompany = tenant.company;
      const intentAnalysis = calculateMessageIntent(notes || service || '', {
        service,
        budget,
        phone,
        email,
      });

      const compName = targetCompany.name || 'Our Team';
      const newLead = await createLead({
        company_id: targetCompany.id,
        name: name.trim(),
        company: company ? company.trim() : 'Direct Client',
        phone: phone.trim(),
        email: email ? email.trim() : '',
        service: service ? service.trim() : 'Inquiry',
        budget: budget ? budget.trim() : 'Custom Proposal',
        stage: 'new',
        intent_score: intentAnalysis.score ?? null,
        source: source ? source.trim() : `${targetCompany.name} Web Form`,
        notes: notes ? notes.trim() : '',
        ai_suggested_reply: `Namaste ${name.trim()}! Thank you for contacting ${compName}. We have received your inquiry for ${service ? service.trim() : 'our services'}. Our team will connect with you shortly.`,
      });

      if (!newLead?.id || newLead.company_id !== targetCompany.id) {
        throw new Error('LEAD_WRITE_NOT_CONFIRMED');
      }

      if (options?.notifyTenantTelegram) {
        const alertMsg = `NEW LEAD RECEIVED\n\nBusiness: ${compName}\nClient: ${newLead.name}\nOrg: ${newLead.company}\nPhone: ${newLead.phone}\nService: ${newLead.service}\nBudget: ${newLead.budget}\nIntent Score: ${newLead.intent_score !== null ? `${newLead.intent_score}%` : 'UNAVAILABLE'}\nSource: ${newLead.source}`;
        options.notifyTenantTelegram(targetCompany.id, alertMsg).catch(() => {});
      }

      res.status(201).json({
        success: true,
        lead: { id: newLead.id },
        routingMethod: tenant.method,
      });
    } catch {
      res.status(500).json({ success: false, error: 'Failed to submit lead' });
    }
  };
}
