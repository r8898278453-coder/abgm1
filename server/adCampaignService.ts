import {
  getCompanyIntegration,
  getCurrentExternalAdCampaigns,
  commitExternalAdCampaignSnapshot,
  DbExternalAdCampaign,
} from './db.js';

export interface AdProviderSyncResult {
  provider: string;
  status: 'SUCCESS' | 'NOT_CONFIGURED' | 'PROVIDER_ERROR';
  campaignsCount: number;
  message: string;
  fetchedAt: string;
  campaigns: DbExternalAdCampaign[];
}

export interface AdProviderAdapter {
  providerId: string;
  providerName: string;
  syncCampaigns(companyId: string): Promise<AdProviderSyncResult>;
}

// Keep only metric evidence, never raw paging URLs or arbitrary response fields.
export function sanitizeAdMetricEvidence(raw: unknown): string | null {
  try {
    const evidence = typeof raw === 'string' ? JSON.parse(raw) : raw as any;
    if (!evidence || !Array.isArray(evidence.data)) return null;
    const data = evidence.data.map((row: any) => {
      const clean: Record<string, unknown> = {};
      for (const key of ['account_currency', 'date_start', 'date_stop', 'spend', 'impressions', 'clicks']) {
        if (typeof row?.[key] === 'string' || typeof row?.[key] === 'number') clean[key] = row[key];
      }
      for (const key of ['actions', 'action_values']) {
        if (Array.isArray(row?.[key])) clean[key] = row[key]
          .filter((item: any) => typeof item?.action_type === 'string' &&
            (typeof item.value === 'string' || typeof item.value === 'number'))
          .map((item: any) => ({ action_type: item.action_type, value: item.value }));
      }
      return clean;
    });
    return JSON.stringify({ data, ...(evidence.paging?.next ? { paging: { next: true } } : {}) });
  } catch {
    return null;
  }
}

// Reject malformed provider numbers rather than accepting partial parseFloat values.
export function readAdMetric(value: unknown, integer = false): number | null {
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+(?:\.\d+)?$/.test(value))) return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 && (!integer || Number.isSafeInteger(n)) ? n : null;
}

/**
 * Meta (Facebook/Instagram) Ads Adapter
 * Interacts with the Meta Marketing API (/v19.0/act_{ad_account_id}/campaigns and /insights)
 * ONLY stores metrics explicitly returned by the Meta Graph API.
 * Never fabricates reach, clicks, conversions, revenue, ROI, or ROAS.
 */
export class MetaAdsAdapter implements AdProviderAdapter {
  providerId = 'meta_ads';
  providerName = 'Meta Ads (Facebook & Instagram)';

  private readonly activeCompanies = new Set<string>();

  async syncCampaigns(companyId: string): Promise<AdProviderSyncResult> {
    if (this.activeCompanies.has(companyId)) return {
      provider: this.providerId, status: 'PROVIDER_ERROR', campaignsCount: 0,
      message: 'A campaign synchronization is already in progress for this company.',
      fetchedAt: new Date().toISOString(), campaigns: [],
    };
    this.activeCompanies.add(companyId);
    try {
      return await this.performSync(companyId);
    } finally {
      this.activeCompanies.delete(companyId);
    }
  }

  private async performSync(companyId: string): Promise<AdProviderSyncResult> {
    const fetchedAt = new Date().toISOString();

    // 1. Retrieve stored credentials from company_integrations
    const integration = await getCompanyIntegration(companyId, 'meta_ads');
    const creds = integration?.credentials || {};
    const config = integration?.config || {};

    const accessToken = creds.access_token || creds.accessToken;
    const adAccountId = creds.ad_account_id || creds.adAccountId || config.ad_account_id || config.adAccountId;

    if (typeof accessToken !== 'string' || !accessToken.trim() || typeof adAccountId !== 'string' || !/^(act_)?[0-9]+$/.test(adAccountId)) {
      // Integration not configured or active
      return {
        provider: this.providerId,
        status: 'NOT_CONFIGURED',
        campaignsCount: 0,
        message: 'Meta Ads integration is not configured with valid Access Token and Ad Account ID.',
        fetchedAt,
        campaigns: [],
      };
    }

    const sanitizedAccountId = adAccountId.startsWith('act_') ? adAccountId : `act_${adAccountId}`;

    try {
      // Follow opaque cursors only, never provider-supplied URLs (which may contain credentials).
      // Complete listing validation precedes all campaign writes.
      const campaignsUrl = `https://graph.facebook.com/v19.0/${sanitizedAccountId}/campaigns?fields=id,name,status,objective,start_time,stop_time&limit=100`;
      const headers = { Accept: 'application/json', Authorization: 'Bearer ' + accessToken.trim() };
      const metaCampaignList: any[] = [];
      const seenIds = new Set<string>();
      const seenCursors = new Set<string>();
      let after = '';
      let complete = false;
      for (let page = 0; page < 50; page++) {
        const response = await fetch(campaignsUrl + (after ? '&after=' + encodeURIComponent(after) : ''), {
          method: 'GET', headers, redirect: 'error', signal: AbortSignal.timeout(8000),
        });
        if (!response.ok) throw new Error('Campaign page request failed.');
        const data: any = await response.json();
        if (data?.error || !Array.isArray(data?.data)) throw new Error('Invalid campaign page.');
        for (const campaign of data.data) {
          if (typeof campaign?.id !== 'string' || !/^[0-9]+$/.test(campaign.id) ||
              seenIds.has(campaign.id) || metaCampaignList.length >= 1000) {
            throw new Error('Duplicate, invalid or excessive campaign listing.');
          }
          seenIds.add(campaign.id);
          metaCampaignList.push(campaign);
        }
        if (!data.paging?.next) { complete = true; break; }
        const cursor = data.paging?.cursors?.after;
        if (typeof cursor !== 'string' || !cursor.trim() || cursor.length > 4096 || seenCursors.has(cursor)) {
          throw new Error('Missing or repeated campaign pagination cursor.');
        }
        seenCursors.add(cursor);
        after = cursor;
      }
      if (!complete) throw new Error('Campaign pagination limit exceeded.');

      const stagedCampaigns: Omit<DbExternalAdCampaign, 'id' | 'created_at' | 'updated_at'>[] = [];
      let incomplete = false;

      // 3. For each campaign, fetch insights strictly from the API
      for (const mCamp of metaCampaignList) {
        const insightsUrl = `https://graph.facebook.com/v19.0/${mCamp.id}/insights?fields=account_currency,date_start,date_stop,spend,impressions,clicks,actions,action_values&date_preset=maximum`;
        
        let spend: number | null = null;
        let impressions: number | null = null;
        let clicks: number | null = null;
        let conversions: number | null = null;
        let conversionTrackingStatus: 'ACTIVE' | 'UNAVAILABLE' = 'UNAVAILABLE';
        let revenue: number | null = null;
        let revenueAttributionStatus: 'VERIFIED' | 'UNAVAILABLE' = 'UNAVAILABLE';
        let roas: number | null = null;
        let rawJsonPayload: string | null = null;

        try {
          const insResponse = await fetch(insightsUrl, {
            method: 'GET',
            headers, redirect: 'error', signal: AbortSignal.timeout(8000),
          });

          if (insResponse.ok) {
            const insData: any = await insResponse.json();
            // Paging links may contain bearer tokens. Retain only the actual metric rows and a completeness flag.
            rawJsonPayload = sanitizeAdMetricEvidence(insData);
            const insights = !insData.error && Array.isArray(insData.data) && insData.data.length === 1 && !insData.paging?.next ? insData.data[0] : null;
            if (!insights) incomplete = true;

            if (insights) {
              if (insights.spend !== undefined && insights.spend !== null) {
                spend = insights.account_currency === 'INR' && /^\d{4}-\d{2}-\d{2}$/.test(insights.date_start || '') && /^\d{4}-\d{2}-\d{2}$/.test(insights.date_stop || '') && insights.date_start <= insights.date_stop ? readAdMetric(insights.spend) : null;
              }
              if (insights.impressions !== undefined && insights.impressions !== null) {
                impressions = readAdMetric(insights.impressions, true);
              }
              if (insights.clicks !== undefined && insights.clicks !== null) {
                clicks = readAdMetric(insights.clicks, true);
              }

              // Conversions check: actions list from Meta pixel / CAPI
              if (Array.isArray(insights.actions)) {
                const purchaseAction = insights.actions.find((a: any) => 
                  a.action_type === 'purchase' || a.action_type === 'omni_purchase' || a.action_type === 'lead'
                );
                if (purchaseAction && purchaseAction.value !== undefined) {
                  conversions = readAdMetric(purchaseAction.value, true);
                  if (conversions !== null) conversionTrackingStatus = 'ACTIVE';
                }
              }

              // Revenue check: action_values from Meta
              if (Array.isArray(insights.action_values)) {
                const purchaseValue = insights.action_values.find((a: any) =>
                  a.action_type === 'purchase' || a.action_type === 'omni_purchase'
                );
                if (purchaseValue && purchaseValue.value !== undefined) {
                  revenue = spend !== null ? readAdMetric(purchaseValue.value) : null;
                  if (revenue !== null) revenueAttributionStatus = 'VERIFIED';
                }
              }

              // Calculate ROAS strictly if both revenue and spend are non-null and spend > 0
              if (revenue !== null && spend !== null && spend > 0) {
                roas = parseFloat((revenue / spend).toFixed(2));
              }
            }
          } else incomplete = true;
        } catch (insErr: any) {
          incomplete = true;
          console.warn('[MetaAdsAdapter] Campaign insights request failed.');
        }

        stagedCampaigns.push({
          company_id: companyId,
          provider: 'meta_ads',
          external_campaign_id: String(mCamp.id),
          name: mCamp.name || `Meta Campaign #${mCamp.id}`,
          status: mCamp.status === 'ACTIVE' ? 'ACTIVE' : mCamp.status === 'PAUSED' ? 'PAUSED' : 'ARCHIVED',
          fetched_at: fetchedAt,
          spend,
          impressions,
          clicks,
          conversions,
          conversion_tracking_status: conversionTrackingStatus,
          revenue,
          revenue_attribution_status: revenueAttributionStatus,
          roas,
          raw_metrics_json: rawJsonPayload,
        });

        if (incomplete) throw new Error('Incomplete campaign insights; previous snapshot retained.');
      }

      const syncedCampaigns = await commitExternalAdCampaignSnapshot(companyId, this.providerId, fetchedAt, stagedCampaigns);
      return {
        provider: this.providerId,
        status: 'SUCCESS',
        campaignsCount: syncedCampaigns.length,
        message: `Successfully synchronized ${syncedCampaigns.length} campaigns from Meta Ads API.`,
        fetchedAt,
        campaigns: syncedCampaigns,
      };
    } catch (err: any) {
      console.error('[MetaAdsAdapter] Campaign synchronization failed.');
      return {
        provider: this.providerId,
        status: 'PROVIDER_ERROR',
        campaignsCount: 0,
        message: 'Meta Ads synchronization could not be confirmed. Check credentials, account access and provider availability.',
        fetchedAt,
        campaigns: [],
      };
    }
  }
}

// Registry of supported ad provider adapters
const providerAdapters: Record<string, AdProviderAdapter> = {
  meta_ads: new MetaAdsAdapter(),
};

/**
 * Synchronize external ad campaigns from a specific ad provider
 */
export async function syncExternalAdCampaigns(
  companyId: string,
  provider: string
): Promise<AdProviderSyncResult> {
  const adapter = Object.prototype.hasOwnProperty.call(providerAdapters, provider) ? providerAdapters[provider] : undefined;
  if (!adapter) {
    return {
      provider,
      status: 'PROVIDER_ERROR',
      campaignsCount: 0,
      message: `Unsupported ad provider: '${provider}'. Currently verified provider is 'meta_ads'.`,
      fetchedAt: new Date().toISOString(),
      campaigns: [],
    };
  }

  return await adapter.syncCampaigns(companyId);
}

/**
 * Fetch all verified external ad campaigns for a company
 */
export async function getCompanyExternalAdCampaigns(
  companyId: string
): Promise<DbExternalAdCampaign[]> {
  const rows = await getCurrentExternalAdCampaigns(companyId, 'meta_ads');
  return rows.map(row => ({ ...row, raw_metrics_json: sanitizeAdMetricEvidence(row.raw_metrics_json) }));
}
