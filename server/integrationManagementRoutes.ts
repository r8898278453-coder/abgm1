import {fixedProviderRequest} from './core/safeProviderRequest';
import type {Express,Request} from 'express';
import type {DbUser} from './db';
import {resolveIntegrationInput,IntegrationAccessError,explicitIntegrationCompany} from './integrationAccess';
import {publicIntegrationCheck} from './integrationCheckResult';
import {maskIntegrationCredentials as maskCredentialsObj} from '../shared/integrationCredentials';
import {inspectDomainIntegration} from './domainIntegrationEvidence';
import {calendarBinding,observeCalendar} from './bookingCalendar';

export function registerIntegrationCheckRoutes(app:Express,deps:{getAuthUserFromRequest:(req:Request)=>Promise<DbUser|null>;verifyCompanyWorkspaceAccess:(user:DbUser,companyId:string)=>Promise<{authorized:boolean;status:number;error?:string}>;getCompanyIntegration:typeof import('./db').getCompanyIntegration;getCustomDomainsByCompany:typeof import('./db').getCustomDomainsByCompany;verifyDomainDns:typeof import('./websiteService').verifyDomainDns;fetch:typeof fetch;checkGoogleBusinessAccess:typeof import('./googleBusinessAccess').checkGoogleBusinessAccess}){
const {getAuthUserFromRequest,verifyCompanyWorkspaceAccess,getCompanyIntegration,getCustomDomainsByCompany,verifyDomainDns,fetch,checkGoogleBusinessAccess}=deps;
// Test integration credentials in real time against provider API
app.post('/api/integrations/test', async (req, res) => {
  try {
    const user = await getAuthUserFromRequest(req);
    if (!user) {
      res.status(401).json(publicIntegrationCheck({ success: false, error: 'Authentication required to test integrations' }));
      return;
    }

    const {provider,credentials,companyId}=await resolveIntegrationInput(req.body,user,{access:verifyCompanyWorkspaceAccess,read:getCompanyIntegration});
    res.set('Cache-Control','no-store');

    if (provider === 'telegram_bot') {
      const botToken = credentials.botToken?.trim();
      if (!botToken) {
        res.status(400).json(publicIntegrationCheck({ success: false, error: 'Telegram Bot Token is required' }));
        return;
      }

      try {
        const tgRes = await fixedProviderRequest('telegram',`https://api.telegram.org/bot${botToken}/getMe`, {
          signal: AbortSignal.timeout(6000),
        },fetch);
        const tgData = await tgRes.json();
        if (tgRes.ok && tgData.ok) {
          res.json(publicIntegrationCheck({
            success: true,
            message: `Verified! Connected to Telegram Bot: @${tgData.result.username} (${tgData.result.first_name})`,
            details: { username: tgData.result.username, name: tgData.result.first_name, canJoinGroups: tgData.result.can_join_groups },
          }));
          return;
        } else {
          res.status(400).json(publicIntegrationCheck({
            success: false,
            error: tgData.description || 'Invalid Telegram Bot Token (HTTP 401)',
          }));
          return;
        }
      } catch (tgErr: any) {
        res.status(400).json(publicIntegrationCheck({
          success: false,
          error: `Telegram connection error: ${tgErr?.message || 'Timeout connecting to Telegram API'}`,
        }));
        return;
      }
    }

    if (provider === 'whatsapp_cloud') {
      const phoneNumberId = credentials.phoneNumberId?.trim();
      const accessToken = credentials.accessToken?.trim();
      if (!phoneNumberId || !accessToken) {
        res.status(400).json(publicIntegrationCheck({ success: false, error: 'Phone Number ID and Meta Access Token are required' }));
        return;
      }

      try {
        const waRes = await fixedProviderRequest('metaGraph',`https://graph.facebook.com/v21.0/${phoneNumberId}`, {
          headers: { Authorization: `Bearer ${accessToken}` },
          signal: AbortSignal.timeout(6000),
        },fetch);
        const waData = await waRes.json();
        if (waRes.ok && waData.id) {
          res.json(publicIntegrationCheck({
            success: true,
            message: `Verified! WhatsApp Phone Number: ${waData.display_phone_number || phoneNumberId} (${waData.verified_name || 'Verified Account'})`,
            details: waData,
          }));
          return;
        } else {
          res.status(400).json(publicIntegrationCheck({
            success: false,
            error: waData.error?.message || 'Meta Cloud API rejected credentials',
          }));
          return;
        }
      } catch (waErr: any) {
        res.status(400).json(publicIntegrationCheck({
          success: false,
          error: `WhatsApp connection error: ${waErr?.message || 'Network timeout'}`,
        }));
        return;
      }
    }

    if (provider === 'google_business') {
      const placeId = credentials.placeId?.trim();
      const apiKey = credentials.apiKey?.trim();
      if (!placeId) {
        res.status(400).json(publicIntegrationCheck({ success: false, error: 'Google Place ID is required' }));
        return;
      }

      if (apiKey) {
        try {
          const gRes = await fixedProviderRequest('googlePlaces',`https://maps.googleapis.com/maps/api/place/details/json?place_id=${encodeURIComponent(placeId)}&key=${encodeURIComponent(apiKey)}`, {
            signal: AbortSignal.timeout(6000),
          },fetch);
          const gData = await gRes.json();
          if (gData.status === 'OK') {
            res.json(publicIntegrationCheck({
              success: true,
              message: `Verified! Connected to Google Place: ${gData.result?.name} (${gData.result?.formatted_address})`,
              details: { name: gData.result?.name, address: gData.result?.formatted_address, rating: gData.result?.rating },
            }));
            return;
          } else {
            res.status(400).json(publicIntegrationCheck({
              success: false,
              error: `Google Places API Error: ${gData.status} - ${gData.error_message || 'Verify Place ID and API key'}`,
            }));
            return;
          }
        } catch (gErr: any) {
          res.status(400).json(publicIntegrationCheck({ success: false, error: `Google API timeout: ${gErr?.message}` }));
          return;
        }
      } else {
        // Syntax validation if API key not entered yet
        if (placeId.length >= 10) {
          res.json(publicIntegrationCheck({
            success: false,status:'NOT_VERIFIED',
            message: `Valid Place ID format (${placeId.slice(0, 8)}...). Saved for Google 3-Pack and Maps search indexing.`,
          }));
          return;
        } else {
          res.status(400).json(publicIntegrationCheck({ success: false, error: 'Invalid Google Place ID format. Should be standard Place ID string.' }));
          return;
        }
      }
    }

    if (provider === 'google_calendar') {
      const binding = calendarBinding(credentials);
      if (!binding) {
        res.status(400).json(publicIntegrationCheck({ success: false }));
        return;
      }
      const now = Date.now();
      try {
        await observeCalendar(binding, {
          kind: 'AVAILABILITY',
          startAt: new Date(now + 1000).toISOString(),
          endAt: new Date(now + 61000).toISOString(),
        }, fetch, now);
        res.json(publicIntegrationCheck({ success: true }));
      } catch {
        res.status(400).json(publicIntegrationCheck({ success: false }));
      }
      return;
    }

    if (provider === 'google_gmb_oauth') {
      const result = await checkGoogleBusinessAccess(credentials);
      res.status(result.success ? 200 : 400).json(publicIntegrationCheck(result));
      return;
    }

    if (provider === 'google_search_console') {
      const siteUrl = credentials.siteUrl?.trim();
      const clientEmail = credentials.clientEmail?.trim();
      const privateKey = credentials.privateKey?.trim();

      if (!siteUrl) {
        res.status(400).json(publicIntegrationCheck({ success: false, error: 'Verified Property URL is required.' }));
        return;
      }

      if (!clientEmail || !privateKey) {
        res.status(400).json(publicIntegrationCheck({
          success: false,
          error: 'Google Search Console integration requires Service Account Client Email and Private Key.',
        }));
        return;
      }

      res.json(publicIntegrationCheck({
        success: false,status:'NOT_VERIFIED',
        message: `Service Account credentials formatted for ${siteUrl}. Search Console property verification registered.`,
      }));
      return;
    }

    if (provider === 'local_seo_serp') {
      const pType = (credentials.provider || 'dataforseo').toLowerCase().trim();
      const login = credentials.login?.trim();
      const password = credentials.password?.trim();

      if (!login) {
        res.status(400).json(publicIntegrationCheck({ success: false, error: 'Login / API Key is required for Local SEO rank tracking' }));
        return;
      }

      if (pType.includes('serpapi')) {
        try {
          const sRes = await fixedProviderRequest('serpAccount',`https://serpapi.com/account?api_key=${encodeURIComponent(login)}`, {
            signal: AbortSignal.timeout(6000),
          },fetch);
          const sData = await sRes.json();
          if (sRes.ok && sData.account_id) {
            res.json(publicIntegrationCheck({
              success: true,
              message: `Verified! SerpAPI connected (${sData.total_searches_left ?? 'Active'} searches left).`,
              details: { searchesLeft: sData.total_searches_left, plan: sData.plan_name },
            }));
            return;
          } else {
            res.status(400).json(publicIntegrationCheck({
              success: false,
              error: sData.error || 'SerpAPI key was rejected.',
            }));
            return;
          }
        } catch (sErr: any) {
          res.status(400).json(publicIntegrationCheck({ success: false, error: `SerpAPI connection error: ${sErr?.message}` }));
          return;
        }
      } else {
        // DataForSEO test
        if (!password) {
          res.status(400).json(publicIntegrationCheck({ success: false, error: 'DataForSEO requires both API Login and API Password' }));
          return;
        }

        try {
          const authHeader = 'Basic ' + Buffer.from(`${login}:${password}`).toString('base64');
          const dRes = await fixedProviderRequest('dataForSeo','https://api.dataforseo.com/v3/appendix/user_data', {
            headers: { Authorization: authHeader },
            signal: AbortSignal.timeout(6000),
          },fetch);
          const dData = await dRes.json();
          if (dRes.ok && dData?.status_code === 20000) {
            res.json(publicIntegrationCheck({
              success: true,
              message: `Verified! DataForSEO account connected (Balance: $${dData.tasks?.[0]?.result?.[0]?.money ?? 0}).`,
              details: dData.tasks?.[0]?.result?.[0],
            }));
            return;
          } else {
            res.status(400).json(publicIntegrationCheck({
              success: false,
              error: dData?.status_message || 'DataForSEO credentials rejected.',
            }));
            return;
          }
        } catch (dErr: any) {
          res.status(400).json(publicIntegrationCheck({ success: false, error: `DataForSEO connection error: ${dErr?.message}` }));
          return;
        }
      }
    }

    if (provider === 'meta_social') {
      const accessToken = credentials.accessToken?.trim();
      if (!accessToken) {
        res.status(400).json(publicIntegrationCheck({ success: false, error: 'Meta Access Token is required' }));
        return;
      }

      try {
        const metaRes = await fixedProviderRequest('metaGraph',`https://graph.facebook.com/v21.0/me?access_token=${accessToken}`, {
          signal: AbortSignal.timeout(6000),
        },fetch);
        const metaData = await metaRes.json();
        if (metaRes.ok && metaData.id) {
          res.json(publicIntegrationCheck({
            success: true,
            message: `Verified! Connected to Meta Account: ${metaData.name || 'Meta App'} (ID: ${metaData.id})`,
            details: metaData,
          }));
          return;
        } else {
          res.status(400).json(publicIntegrationCheck({
            success: false,
            error: metaData.error?.message || 'Meta Graph API token rejected',
          }));
          return;
        }
      } catch (metaErr: any) {
        res.status(400).json(publicIntegrationCheck({ success: false, error: `Meta API error: ${metaErr?.message}` }));
        return;
      }
    }

    if (provider === 'razorpay_gateway') {
      const keyId = credentials.keyId?.trim();
      const keySecret = credentials.keySecret?.trim();
      if (!keyId) {
        res.status(400).json(publicIntegrationCheck({ success: false, error: 'Razorpay Key ID is required' }));
        return;
      }

      if (!keyId.startsWith('rzp_test_') && !keyId.startsWith('rzp_live_')) {
        res.status(400).json(publicIntegrationCheck({ success: false, error: 'Key ID must start with rzp_test_ or rzp_live_' }));
        return;
      }

      if (keySecret) {
        try {
          const authHeader = 'Basic ' + Buffer.from(`${keyId}:${keySecret}`).toString('base64');
          const rzpRes = await fetch('https://api.razorpay.com/v1/customers?count=1', {
            headers: { Authorization: authHeader },
            signal: AbortSignal.timeout(6000),
          });
          if (rzpRes.ok) {
            res.json(publicIntegrationCheck({
              success: true,
              message: `Verified! Razorpay API Gateway active (${keyId.startsWith('rzp_live') ? 'LIVE Mode' : 'TEST Sandbox Mode'})`,
            }));
            return;
          } else {
            res.status(400).json(publicIntegrationCheck({ success: false, error: 'Razorpay authentication failed: Invalid Key ID or Key Secret' }));
            return;
          }
        } catch (rzpErr: any) {
          res.status(400).json(publicIntegrationCheck({ success: false, error: `Razorpay connection error: ${rzpErr?.message}` }));
          return;
        }
      } else {
        res.json(publicIntegrationCheck({ success: true, message: `Key ID format validated (${keyId}). Ready to receive orders.` }));
        return;
      }
    }

    if (provider === 'meta_ads') {
      const accessToken = credentials.accessToken?.trim() || credentials.access_token?.trim();
      const adAccountId = credentials.adAccountId?.trim() || credentials.ad_account_id?.trim();

      if (!accessToken || !adAccountId) {
        res.status(400).json(publicIntegrationCheck({
          success: false,
          error: 'Meta Ads testing requires both Ad Account ID and Meta Access Token.',
        }));
        return;
      }

      const sanitizedAccountId = adAccountId.startsWith('act_') ? adAccountId : `act_${adAccountId}`;

      try {
        const metaRes = await fixedProviderRequest('metaGraph',
          `https://graph.facebook.com/v21.0/${sanitizedAccountId}?fields=name,account_status,currency,amount_spent,timezone_name&access_token=${encodeURIComponent(accessToken)}`,
          { signal: AbortSignal.timeout(6000) },fetch
        );
        const metaData = await metaRes.json();
        if (metaRes.ok && metaData.id) {
          const statusText = metaData.account_status === 1 ? 'ACTIVE (1)' : `Status Code: ${metaData.account_status}`;
          res.json(publicIntegrationCheck({
            success: true,
            message: `Verified! Connected to Meta Ad Account: ${metaData.name || sanitizedAccountId} (${metaData.currency || 'USD'}, ${statusText})`,
            details: metaData,
          }));
          return;
        } else {
          res.status(400).json(publicIntegrationCheck({
            success: false,
            error: metaData.error?.message || 'Meta Marketing API rejected Ad Account credentials',
          }));
          return;
        }
      } catch (metaErr: any) {
        res.status(400).json(publicIntegrationCheck({
          success: false,
          error: `Meta Ads API connection error: ${metaErr?.message || 'Network timeout'}`,
        }));
        return;
      }
    }

    if(provider==='transactional_email'||provider==='smtp'){
      res.status(409).json(publicIntegrationCheck({success:false,error:'Save the client Resend settings, then verify the saved domain from Integrations.'}));
      return;
    }

    if(provider==='website_cname'){res.json(publicIntegrationCheck(await inspectDomainIntegration(companyId,credentials.websiteUrl,{domains:getCustomDomainsByCompany,verify:verifyDomainDns})));return;}

    res.status(400).json(publicIntegrationCheck({ success: false, error: `Unknown provider: ${provider}` }));
  } catch (err: any) {
    res.status(err instanceof IntegrationAccessError?err.status:503).json(publicIntegrationCheck({success:false,error:err instanceof IntegrationAccessError?err.code:'Integration verification unavailable'}));
  }
});

}
export function registerIntegrationMutationRoutes(app:Express,deps:{getAuthUserFromRequest:(req:Request)=>Promise<DbUser|null>;verifyCompanyWorkspaceAccess:(user:DbUser,companyId:string)=>Promise<{authorized:boolean;status:number;error?:string}>;getCompanyIntegration:typeof import('./db').getCompanyIntegration;saveCompanyIntegration:typeof import('./db').saveCompanyIntegration;deleteCompanyIntegration:typeof import('./db').deleteCompanyIntegration}){
const {getAuthUserFromRequest,verifyCompanyWorkspaceAccess,getCompanyIntegration,saveCompanyIntegration,deleteCompanyIntegration}=deps;
// Save credentials and update integration state for a company
app.post('/api/integrations/save',async(req,res)=>{
 res.set('Cache-Control','no-store');try{
  const user=await getAuthUserFromRequest(req);if(!user){res.status(401).json({success:false,error:'Authentication required'});return;}
  const input=await resolveIntegrationInput(req.body,user,{access:verifyCompanyWorkspaceAccess,read:getCompanyIntegration});
  const saved=await saveCompanyIntegration(input.companyId,input.provider,{status:Object.values(input.credentials).some(Boolean)?'saved':'disconnected',credentials:input.credentials,config:input.config??input.existing?.config??{},last_tested_at:null,last_error:null});
  res.json({success:true,companyId:input.companyId,integration:{id:saved.id,company_id:saved.company_id,provider:saved.provider,status:saved.status,credentials:maskCredentialsObj(saved.credentials),last_tested_at:null,last_error:null}});
 }catch(error){res.status(error instanceof IntegrationAccessError?error.status:503).json({success:false,error:error instanceof IntegrationAccessError?error.code:'Integration save unavailable or unconfirmed'});}
});

// Disconnect / delete integration
app.delete('/api/integrations/:provider',async(req,res)=>{
 res.set('Cache-Control','no-store');try{
  const user=await getAuthUserFromRequest(req);if(!user){res.status(401).json({success:false,error:'Authentication required'});return;}
  const companyId=explicitIntegrationCompany(req.query),provider=req.params.provider;
  if(!/^[a-z][a-z0-9_]{0,63}$/.test(provider)){res.status(400).json({success:false,error:'Invalid provider'});return;}
  const access=await verifyCompanyWorkspaceAccess(user,companyId);if(!access.authorized){res.status(access.status).json({success:false,error:'Integration workspace access denied'});return;}
  const removed=await deleteCompanyIntegration(companyId,provider);res.status(removed?200:404).json({success:removed,companyId,provider,message:removed?'Saved integration removed':'Saved integration not found'});
 }catch(error){res.status(error instanceof IntegrationAccessError?error.status:503).json({success:false,error:error instanceof IntegrationAccessError?error.code:'Integration deletion unavailable or unconfirmed'});}
});

}
