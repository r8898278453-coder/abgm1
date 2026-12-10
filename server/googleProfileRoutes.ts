import {fixedProviderRequest} from './core/safeProviderRequest';
import type {Express,Request} from 'express';
import type {DbUser} from './db';
import type {AgencyOperation} from '../shared/agency';

/** Existing Places read/cache and explicit sync contracts; provider transport is injectable. */
export function registerGoogleProfileRoutes(app:Express,deps:{
 getAuthUserFromRequest:(req:Request)=>Promise<DbUser|null>;
 verifyCompanyWorkspaceAccess:(user:DbUser,companyId:string,operation?:AgencyOperation)=>Promise<{authorized:boolean;error?:string;status:number}>;
 getCompanyIntegration:typeof import('./db').getCompanyIntegration;
 getGoogleProfileCache:typeof import('./db').getGoogleProfileCache;
 saveGoogleProfileCache:typeof import('./db').saveGoogleProfileCache;
 syncGoogleReviewsToDatabase:typeof import('./db').syncGoogleReviewsToDatabase;
 syncGoogleOwnerReviews?:typeof import('./db').syncGoogleOwnerReviews;
 fetch:typeof fetch;
}){
const {getAuthUserFromRequest,verifyCompanyWorkspaceAccess,getCompanyIntegration,getGoogleProfileCache,saveGoogleProfileCache,syncGoogleReviewsToDatabase,fetch}=deps;
// Real Google Business Profile & Places API data sync with 6-hour caching
app.get('/api/companies/:id/google-profile', async (req, res) => {
  try {
    const user = await getAuthUserFromRequest(req);
    if (!user) {
      res.status(401).json({ success: false, error: 'Authentication required' });
      return;
    }

    const { id } = req.params;
    const access = await verifyCompanyWorkspaceAccess(user, id, 'read');
    if (!access.authorized) {
      res.status(access.status).json({ success: false, error: access.error });
      return;
    }

    const integration = await getCompanyIntegration(id, 'google_business');
    const placeId = (integration?.credentials?.placeId || '').trim();
    const apiKey = (integration?.credentials?.apiKey || '').trim();

    if (!placeId || !apiKey) {
      res.json({
        success: true,
        configured: false,
        status: 'PROVIDER_NOT_CONFIGURED',
        hasPlaceId: Boolean(placeId),
        hasApiKey: Boolean(apiKey),
        message: 'Google Places API integration not configured for this tenant. Provide Place ID and API key in Integrations tab.',
      });
      return;
    }

    const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
    const forceRefresh = req.query.refresh === 'true' || req.query.force === 'true';
    const cached = await getGoogleProfileCache(id);

    if (!forceRefresh && cached && cached.place_id === placeId) {
      const cacheAge = Date.now() - new Date(cached.cached_at).getTime();
      if (cacheAge < CACHE_TTL_MS) {
        res.json({
          success: true,
          configured: true,
          cached: true,
          cachedAt: cached.cached_at,
          data: cached.data,
        });
        return;
      }
    }

    const refreshAccess = await verifyCompanyWorkspaceAccess(user, id, 'manage');
    if (!refreshAccess.authorized) {
      res.status(refreshAccess.status).json({ success: false, error: refreshAccess.error });
      return;
    }

    // Call Google Places Details API
    const gUrl = new URL('https://maps.googleapis.com/maps/api/place/details/json');
    gUrl.searchParams.set('place_id', placeId);
    gUrl.searchParams.set('key', apiKey);
    gUrl.searchParams.set(
      'fields',
      'name,rating,user_ratings_total,opening_hours,formatted_phone_number,international_phone_number,formatted_address,website,url,reviews,photos,business_status'
    );

    try {
      const gRes = await fixedProviderRequest('googlePlaces',gUrl.toString(), { signal: AbortSignal.timeout(9000) },fetch);
      const gData = await gRes.json();

      if (gData.status === 'OK' && gData.result) {
        const result = gData.result;
        const profileData = {
          place_id: placeId,
          name: result.name,
          rating: typeof result.rating === 'number' ? result.rating : null,
          user_ratings_total: typeof result.user_ratings_total === 'number' ? result.user_ratings_total : 0,
          formatted_phone_number: result.formatted_phone_number || result.international_phone_number || null,
          formatted_address: result.formatted_address || null,
          website: result.website || null,
          url: result.url || null,
          opening_hours: result.opening_hours
            ? {
                open_now: result.opening_hours.open_now,
                weekday_text: result.opening_hours.weekday_text || [],
                periods: result.opening_hours.periods || [],
              }
            : null,
          business_status: result.business_status || 'OPERATIONAL',
          photos_count: Array.isArray(result.photos) ? result.photos.length : 0,
          photos: Array.isArray(result.photos)
            ? result.photos.slice(0, 10).map((p: any) => ({
                photo_reference: p.photo_reference,
                width: p.width,
                height: p.height,
              }))
            : [],
          reviews: Array.isArray(result.reviews)
            ? result.reviews.slice(0, 10).map((r: any) => ({
                author_name: r.author_name,
                author_url: r.author_url,
                profile_photo_url: r.profile_photo_url,
                rating: r.rating,
                text: r.text,
                relative_time_description: r.relative_time_description,
                time: r.time,
              }))
            : [],
        };

        await saveGoogleProfileCache(id, placeId, profileData);

        // Ingest any real reviews into tenant's reviews table
        let newReviewsSynced: number | null = 0;
        if (profileData.reviews && profileData.reviews.length > 0) {
          try {
            newReviewsSynced = await syncGoogleReviewsToDatabase(id, result.reviews.slice(0, 10));
          } catch {
            newReviewsSynced = null;
            console.warn('[google-profile] Review sync unconfirmed');
          }
        }

        res.json({
          success: true,
          configured: true,
          cached: false,
          cachedAt: new Date().toISOString(),
          newReviewsSynced,
          ...(newReviewsSynced === null ? { warning: 'Profile refreshed. Review import was not confirmed.' } : {}),
          data: profileData,
        });
        return;
      }

      // If Google returned an error status but we have a cached copy
      if (cached && cached.place_id === placeId) {
        res.json({
          success: true,
          configured: true,
          cached: true,
          cachedAt: cached.cached_at,
          warning: `Google Places API returned ${gData.status}. Serving previously cached data.`,
          data: cached.data,
        });
        return;
      }

      res.status(400).json({
        success: false,
        configured: true,
        error: `Google Places API error (${gData.status}): ${gData.error_message || 'Please check Place ID and API key permissions'}`,
      });
    } catch (apiErr: any) {
      if (cached && cached.place_id === placeId) {
        res.json({
          success: true,
          configured: true,
          cached: true,
          cachedAt: cached.cached_at,
          warning: `Google Places API request timed out. Serving previously cached data.`,
          data: cached.data,
        });
        return;
      }
      res.status(502).json({
        success: false,
        configured: true,
        error: `Failed to reach Google Places API: ${apiErr?.message || 'Network timeout'}`,
      });
    }
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message });
  }
});

// Force sync and refresh Google Profile + auto-ingest reviews into reviews table
app.post('/api/companies/:id/google-profile/sync', async (req, res) => {
  try {
    const user = await getAuthUserFromRequest(req);
    if (!user) {
      res.status(401).json({ success: false, error: 'Authentication required' });
      return;
    }

    const { id } = req.params;
    const access = await verifyCompanyWorkspaceAccess(user, id, 'manage');
    if (!access.authorized) {
      res.status(access.status).json({ success: false, error: access.error });
      return;
    }

    const integration = await getCompanyIntegration(id, 'google_business');
    const placeId = (integration?.credentials?.placeId || '').trim();
    const apiKey = (integration?.credentials?.apiKey || '').trim();

    if (!placeId || !apiKey) {
      res.status(400).json({
        success: false,
        configured: false,
        status: 'PROVIDER_NOT_CONFIGURED',
        error: 'Google Places credentials not configured for this tenant. Please add Place ID and API Key in Integrations.',
      });
      return;
    }

    const gUrl = new URL('https://maps.googleapis.com/maps/api/place/details/json');
    gUrl.searchParams.set('place_id', placeId);
    gUrl.searchParams.set('key', apiKey);
    gUrl.searchParams.set(
      'fields',
      'name,rating,user_ratings_total,opening_hours,formatted_phone_number,international_phone_number,formatted_address,website,url,reviews,photos,business_status'
    );

    const gRes = await fixedProviderRequest('googlePlaces',gUrl.toString(), { signal: AbortSignal.timeout(10000) },fetch);
    const gData = await gRes.json();

    if (gData.status !== 'OK' || !gData.result) {
      res.status(400).json({
        success: false,
        error: `Google Places API returned ${gData.status}: ${gData.error_message || 'Verification failed'}`,
      });
      return;
    }

    const result = gData.result;
    const profileData = {
      place_id: placeId,
      name: result.name,
      rating: typeof result.rating === 'number' ? result.rating : null,
      user_ratings_total: typeof result.user_ratings_total === 'number' ? result.user_ratings_total : 0,
      formatted_phone_number: result.formatted_phone_number || result.international_phone_number || null,
      formatted_address: result.formatted_address || null,
      website: result.website || null,
      url: result.url || null,
      opening_hours: result.opening_hours
        ? {
            open_now: result.opening_hours.open_now,
            weekday_text: result.opening_hours.weekday_text || [],
            periods: result.opening_hours.periods || [],
          }
        : null,
      business_status: result.business_status || 'OPERATIONAL',
      photos_count: Array.isArray(result.photos) ? result.photos.length : 0,
      photos: Array.isArray(result.photos)
        ? result.photos.slice(0, 10).map((p: any) => ({
            photo_reference: p.photo_reference,
            width: p.width,
            height: p.height,
          }))
        : [],
      reviews: Array.isArray(result.reviews)
        ? result.reviews.slice(0, 10).map((r: any) => ({
            author_name: r.author_name,
            author_url: r.author_url,
            profile_photo_url: r.profile_photo_url,
            rating: r.rating,
            text: r.text,
            relative_time_description: r.relative_time_description,
            time: r.time,
          }))
        : [],
    };

    await saveGoogleProfileCache(id, placeId, profileData);

    let syncedReviewsCount: number | null = 0;
    if (profileData.reviews && profileData.reviews.length > 0) {
      try {
        syncedReviewsCount = await syncGoogleReviewsToDatabase(id, result.reviews.slice(0, 10));
      } catch {
        syncedReviewsCount = null;
        console.warn('[google-profile-sync] Review sync unconfirmed');
      }
    }

    let ownerReviews:{status:'NOT_CONFIGURED'|'SYNCED'|'UNCONFIRMED';inserted:number|null}={status:'NOT_CONFIGURED',inserted:0};
    if(deps.syncGoogleOwnerReviews){try{ownerReviews=await deps.syncGoogleOwnerReviews(id,user,fetch);}catch{ownerReviews={status:'UNCONFIRMED',inserted:null};}}
    res.json({
      success: true,
      ownerReviews,
      message: syncedReviewsCount === null
        ? 'Profile refreshed.'
        : `Google Places profile refreshed. ${syncedReviewsCount} new reviews saved.`,
      ...(syncedReviewsCount === null || ownerReviews.status==='UNCONFIRMED' ? { warning: ownerReviews.status==='UNCONFIRMED'?'Owner review sync was not confirmed; Places data is separate.':'Review import was not confirmed.' } : {}),
      syncedReviewsCount,
      data: profileData,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Sync failed' });
  }
});

}
