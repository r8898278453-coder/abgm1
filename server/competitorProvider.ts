import crypto from 'crypto';

export interface NormalizedCompetitorObservation {
  id: string;
  companyId: string;
  competitorId: string;
  name: string;
  placeId: string | null;
  address: string | null;
  rating: number | null;
  reviewsCount: number | null;
  photosCount: number | null;
  postsPerWeek: number | null;
  rankPosition: number | null;
  provider: string;
  source: string;
  candidate: boolean;
  identityConfidence: number; // 0.0 to 1.0
  retrieved_at: string;
  timestamp: string;
  dataClassification: 'LIVE' | 'VERIFIED' | 'USER_ENTERED' | 'UNAVAILABLE' | 'ESTIMATED';
  rawPayload?: any;
}

export interface CompetitorFetchContext {
  companyId: string;
  competitorId: string;
  name: string;
  city?: string;
  placeId?: string | null;
  keyword?: string | null;
  latitude?: number | null;
  longitude?: number | null;
}

export interface ICompetitorProvider {
  readonly providerName: string;
  fetchCompetitorObservation(
    context: CompetitorFetchContext,
    credentials?: any
  ): Promise<NormalizedCompetitorObservation>;
}

/**
 * Calculates identity confidence score (0.0 to 1.0) between target competitor and provider candidate
 */
export function calculateIdentityConfidence(
  targetName: string,
  candidateName: string,
  targetPlaceId?: string | null,
  candidatePlaceId?: string | null
): { confidence: number; verified: boolean; isCandidateOnly: boolean } {
  const expectedId = typeof targetPlaceId === 'string' ? targetPlaceId.trim() : '';
  const observedId = typeof candidatePlaceId === 'string' ? candidatePlaceId.trim() : '';
  if (expectedId) {
    if (observedId && expectedId === observedId) {
      return { confidence: 1.0, verified: true, isCandidateOnly: false };
    }
    return { confidence: 0.0, verified: false, isCandidateOnly: true };
  }

  const cleanTarget = targetName.toLowerCase().replace(/[^a-z0-9]/g, '');
  const cleanCand = candidateName.toLowerCase().replace(/[^a-z0-9]/g, '');

  if (!cleanTarget || !cleanCand) {
    return { confidence: 0.0, verified: false, isCandidateOnly: true };
  }

  if (cleanTarget === cleanCand) {
    return { confidence: 0.95, verified: true, isCandidateOnly: false };
  }

  if (
    (cleanTarget.length >= 4 && cleanCand.includes(cleanTarget)) ||
    (cleanCand.length >= 4 && cleanTarget.includes(cleanCand))
  ) {
    return { confidence: 0.75, verified: false, isCandidateOnly: true };
  }

  return { confidence: 0.35, verified: false, isCandidateOnly: true };
}

export class GooglePlacesCompetitorProvider implements ICompetitorProvider {
  readonly providerName = 'google_places';

  constructor(private apiKey: string) {}

  async fetchCompetitorObservation(
    context: CompetitorFetchContext,
    credentials?: any
  ): Promise<NormalizedCompetitorObservation> {
    const key = (this.apiKey || credentials?.apiKey || '').trim();
    if (!key) {
      return new UnconfiguredCompetitorProvider().fetchCompetitorObservation(context);
    }

    const timestamp = new Date().toISOString();
    const retrieved_at = timestamp;
    const obsId = `cobs_${crypto.randomUUID().replace(/-/g, '')}`;

    try {
      let resolvedPlaceId = context.placeId;

      // If placeId not provided, search for competitor place by name & city
      if (!resolvedPlaceId) {
        const query = `${context.name} ${context.city || ''}`.trim();
        const searchUrl = new URL('https://maps.googleapis.com/maps/api/place/findplacefromtext/json');
        searchUrl.searchParams.set('input', query);
        searchUrl.searchParams.set('inputtype', 'textquery');
        searchUrl.searchParams.set('fields', 'place_id,name,formatted_address');
        searchUrl.searchParams.set('key', key);

        const searchRes = await fetch(searchUrl.toString(), { signal: AbortSignal.timeout(8000) });
        if (!searchRes.ok) throw new Error('Google Places search failed');
        const searchData = await searchRes.json();
        if (searchData.status === 'OK' && searchData.candidates && searchData.candidates.length > 0) {
          resolvedPlaceId = searchData.candidates[0].place_id;
        }
      }

      if (!resolvedPlaceId) {
        return {
          id: obsId,
          companyId: context.companyId,
          competitorId: context.competitorId,
          name: context.name,
          placeId: null,
          address: null,
          rating: null,
          reviewsCount: null,
          photosCount: null,
          postsPerWeek: null,
          rankPosition: null,
          provider: this.providerName,
          source: 'google_places_api',
          candidate: true,
          identityConfidence: 0.0,
          retrieved_at,
          timestamp,
          dataClassification: 'UNAVAILABLE',
        };
      }

      const detailsUrl = new URL('https://maps.googleapis.com/maps/api/place/details/json');
      detailsUrl.searchParams.set('place_id', resolvedPlaceId);
      detailsUrl.searchParams.set('fields', 'place_id,name,rating,user_ratings_total,photos,formatted_address');
      detailsUrl.searchParams.set('key', key);

      const detailsRes = await fetch(detailsUrl.toString(), { signal: AbortSignal.timeout(8000) });
      if (!detailsRes.ok) throw new Error('Google Places details failed');
      const detailsData = await detailsRes.json();

      if (detailsData.status === 'OK' && detailsData.result) {
        const res = detailsData.result;
        const candName = typeof res.name === 'string' ? res.name : '';
        const returnedPlaceId = typeof res.place_id === 'string' ? res.place_id.trim() : '';
        const identity = calculateIdentityConfidence(context.name, candName, context.placeId, returnedPlaceId);
        const verified = identity.verified && Boolean(returnedPlaceId) && returnedPlaceId === resolvedPlaceId.trim();

        return {
          id: obsId,
          companyId: context.companyId,
          competitorId: context.competitorId,
          name: verified ? candName || context.name : context.name,
          placeId: verified ? returnedPlaceId : context.placeId || null,
          address: verified ? res.formatted_address || null : null,
          rating: verified && typeof res.rating === 'number' ? Number(res.rating.toFixed(1)) : null,
          reviewsCount: verified && typeof res.user_ratings_total === 'number' ? res.user_ratings_total : null,
          photosCount: verified && Array.isArray(res.photos) ? res.photos.length : null,
          postsPerWeek: null, // Google Places API does not provide post frequency, strictly null
          rankPosition: null, // SERP position is separate from Places API, strictly null
          provider: this.providerName,
          source: 'google_places_details',
          candidate: !verified,
          identityConfidence: verified ? identity.confidence : Math.min(identity.confidence, 0.75),
          retrieved_at,
          timestamp,
          dataClassification: verified ? 'LIVE' : 'UNAVAILABLE',
          rawPayload: res,
        };
      }
    } catch (err: any) {
      console.warn('[GooglePlacesCompetitorProvider] Error:', err?.message);
    }

    return {
      id: obsId,
      companyId: context.companyId,
      competitorId: context.competitorId,
      name: context.name,
      placeId: context.placeId || null,
      address: null,
      rating: null,
      reviewsCount: null,
      photosCount: null,
      postsPerWeek: null,
      rankPosition: null,
      provider: this.providerName,
      source: 'google_places_api',
      candidate: true,
      identityConfidence: 0.0,
      retrieved_at,
      timestamp,
      dataClassification: 'UNAVAILABLE',
    };
  }
}

export class SerpApiCompetitorProvider implements ICompetitorProvider {
  readonly providerName = 'serpapi';

  constructor(private apiKey: string) {}

  async fetchCompetitorObservation(
    context: CompetitorFetchContext,
    credentials?: any
  ): Promise<NormalizedCompetitorObservation> {
    const key = (this.apiKey || credentials?.apiKey || '').trim();
    const timestamp = new Date().toISOString();
    const retrieved_at = timestamp;
    const obsId = `cobs_${crypto.randomUUID().replace(/-/g, '')}`;

    if (!key) {
      return new UnconfiguredCompetitorProvider().fetchCompetitorObservation(context);
    }

    try {
      const url = new URL('https://serpapi.com/search.json');
      url.searchParams.set('engine', 'google_maps');
      url.searchParams.set('api_key', key);

      // Strict Rule: If tracked keyword is specified, measure competitor rank on that keyword at specific coordinates.
      if (context.keyword) {
        url.searchParams.set('q', context.keyword);
        if (typeof context.latitude === 'number' && typeof context.longitude === 'number') {
          url.searchParams.set('ll', `@${context.latitude},${context.longitude},14z`);
        }
      } else {
        url.searchParams.set('q', `${context.name} ${context.city || ''}`.trim());
      }

      const res = await fetch(url.toString(), { signal: AbortSignal.timeout(10000) });
      if (!res.ok) throw new Error('SerpAPI request failed');
      const data = await res.json();

      if (!data.error && Array.isArray(data.local_results) && data.local_results.length > 0) {
        let targetItem = data.local_results[0];
        let observedRank: number | null = null;
        let highestConfidence = 0.0;

        // Find competitor in search results with identity confidence scoring
        data.local_results.forEach((item: any, idx: number) => {
          const itemTitle = item.title || '';
          const conf = calculateIdentityConfidence(context.name, itemTitle, context.placeId, item.place_id);
          if (conf.confidence > highestConfidence) {
            highestConfidence = conf.confidence;
            targetItem = item;
            if (context.keyword && conf.verified) {
              observedRank = idx + 1;
            }
          }
        });

        const identity = calculateIdentityConfidence(
          context.name,
          targetItem.title || '',
          context.placeId,
          targetItem.place_id
        );

        const verified = identity.verified && typeof targetItem.place_id === 'string' && Boolean(targetItem.place_id.trim());
        return {
          id: obsId,
          companyId: context.companyId,
          competitorId: context.competitorId,
          name: verified ? targetItem.title || context.name : context.name,
          placeId: verified ? targetItem.place_id : context.placeId || null,
          address: verified ? targetItem.address || null : null,
          rating: verified && typeof targetItem.rating === 'number' ? Number(targetItem.rating.toFixed(1)) : null,
          reviewsCount: verified && typeof targetItem.reviews === 'number' ? targetItem.reviews : null,
          photosCount: verified && typeof targetItem.photos_count === 'number' ? targetItem.photos_count : null,
          postsPerWeek: null, // Never fabricate
          rankPosition: verified ? observedRank : null,
          provider: this.providerName,
          source: 'serpapi_google_maps',
          candidate: !verified,
          identityConfidence: verified ? identity.confidence : Math.min(identity.confidence, 0.75),
          retrieved_at,
          timestamp,
          dataClassification: verified ? 'LIVE' : 'UNAVAILABLE',
          rawPayload: targetItem,
        };
      }
    } catch (err: any) {
      console.warn('[SerpApiCompetitorProvider] Error:', err?.message);
    }

    return {
      id: obsId,
      companyId: context.companyId,
      competitorId: context.competitorId,
      name: context.name,
      placeId: context.placeId || null,
      address: null,
      rating: null,
      reviewsCount: null,
      photosCount: null,
      postsPerWeek: null,
      rankPosition: null,
      provider: this.providerName,
      source: 'serpapi_google_maps',
      candidate: true,
      identityConfidence: 0.0,
      retrieved_at,
      timestamp,
      dataClassification: 'UNAVAILABLE',
    };
  }
}

export class UnconfiguredCompetitorProvider implements ICompetitorProvider {
  readonly providerName = 'unconfigured';

  async fetchCompetitorObservation(context: CompetitorFetchContext): Promise<NormalizedCompetitorObservation> {
    const timestamp = new Date().toISOString();
    return {
      id: `cobs_${crypto.randomUUID().replace(/-/g, '')}`,
      companyId: context.companyId,
      competitorId: context.competitorId,
      name: context.name,
      placeId: context.placeId || null,
      address: null,
      rating: null,
      reviewsCount: null,
      photosCount: null,
      postsPerWeek: null,
      rankPosition: null,
      provider: 'none',
      source: 'unconfigured',
      candidate: true,
      identityConfidence: 0.0,
      retrieved_at: timestamp,
      timestamp,
      dataClassification: 'UNAVAILABLE',
    };
  }
}

export function resolveCompetitorProvider(
  placesCreds?: any,
  serpCreds?: any
): ICompetitorProvider {
  const placesApiKey = (placesCreds?.apiKey || placesCreds?.api_key || '').trim();
  if (placesApiKey && placesApiKey.length > 5) {
    return new GooglePlacesCompetitorProvider(placesApiKey);
  }

  const serpApiKey = (serpCreds?.apiKey || serpCreds?.api_key || '').trim();
  if (serpApiKey && serpApiKey.length > 5) {
    return new SerpApiCompetitorProvider(serpApiKey);
  }

  return new UnconfiguredCompetitorProvider();
}

/**
 * Calculates genuine historical changes between observations.
 * Strict Constraint: Only calculates change when historical baseline observations exist.
 */
export function calculateCompetitorChanges(
  currentObs: { rating: number | null; reviewsCount: number | null; rankPosition: number | null },
  previousObs: { rating: number | null; reviewsCount: number | null; rankPosition: number | null } | null
): {
  reviewGrowthThisMonth: number | null;
  ratingDiff: number | null;
  rankDiff: number | null;
  hasHistoricalBaseline: boolean;
} {
  if (!previousObs) {
    return {
      reviewGrowthThisMonth: null,
      ratingDiff: null,
      rankDiff: null,
      hasHistoricalBaseline: false,
    };
  }

  const reviewGrowth =
    typeof currentObs.reviewsCount === 'number' && typeof previousObs.reviewsCount === 'number'
      ? currentObs.reviewsCount - previousObs.reviewsCount
      : null;

  const ratingDiff =
    typeof currentObs.rating === 'number' && typeof previousObs.rating === 'number'
      ? Number((currentObs.rating - previousObs.rating).toFixed(2))
      : null;

  const rankDiff =
    typeof currentObs.rankPosition === 'number' && typeof previousObs.rankPosition === 'number'
      ? previousObs.rankPosition - currentObs.rankPosition
      : null;

  return {
    reviewGrowthThisMonth: reviewGrowth,
    ratingDiff,
    rankDiff,
    hasHistoricalBaseline: true,
  };
}
