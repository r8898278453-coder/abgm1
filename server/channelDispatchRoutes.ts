import type express from 'express';
import type {DbUser} from './db';
import type {AgencyOperation} from '../shared/agency';
import {validateBody,whatsappSendSchema,whatsappBroadcastSchema} from './validation';
import {DispatchIntentError} from './messageDispatchIntents';
import {createHash} from 'node:crypto';

type DispatchDependencies={getAuthUserFromRequest:(req:express.Request)=>Promise<DbUser|null>;resolveUserCompanyId:(user:DbUser,requestedCompanyId?:string,operation?:AgencyOperation)=>Promise<{companyId?:string;error?:string;status:number}>;getDbPool:typeof import('./db').getDbPool;agencyClientAccess:typeof import('./agencyPolicy').agencyClientAccess;resolveWhatsAppCredentials:typeof import('./metaWhatsAppService').resolveWhatsAppCredentials;dispatchMessageIntent:typeof import('./messageDispatchIntents').dispatchMessageIntent;sendWhatsAppCloudMessage:typeof import('./metaWhatsAppService').sendWhatsAppCloudMessage;};
function maskSecret(val: string): string {
  if (!val || typeof val !== 'string') return '';
  if (val.length <= 6) return '••••••';
  return val.slice(0, 4) + '••••' + val.slice(-4);
}


async function currentWhatsAppDispatchAccess(
  deps:DispatchDependencies,
  req: express.Request,
  pool: NonNullable<Awaited<ReturnType<DispatchDependencies['getDbPool']>>>,
  actorId: string,
  companyId: string,
  sender: Awaited<ReturnType<DispatchDependencies['resolveWhatsAppCredentials']>>,
) {
  const {getAuthUserFromRequest,agencyClientAccess,resolveWhatsAppCredentials}=deps;
  const actor = await getAuthUserFromRequest(req);
  if (actor?.id !== actorId || !(await agencyClientAccess(pool,actor,companyId,'execute')).authorized) return false;
  const current = await resolveWhatsAppCredentials(companyId);
  return current.configured && current.phoneNumberId === sender.phoneNumberId && current.accessToken === sender.accessToken;
}


export function registerWhatsAppSendRoutes(app:express.Express,deps:DispatchDependencies){
const {getAuthUserFromRequest,resolveUserCompanyId,getDbPool,agencyClientAccess,resolveWhatsAppCredentials,dispatchMessageIntent,sendWhatsAppCloudMessage}=deps;
// WhatsApp Status Endpoint
app.get('/api/whatsapp/status', async (req, res) => {
  try {
    const user = await getAuthUserFromRequest(req);
    if (!user) {
      res.status(401).json({ success: false, error: 'Authentication required' });
      return;
    }

    const companyIdQuery = (req.query.companyId || req.query.company_id) as string | undefined;
    const resolved = await resolveUserCompanyId(user, companyIdQuery);
    if (!resolved.companyId) {
      res.status(resolved.status).json({ success: false, error: resolved.error });
      return;
    }

    const creds = await resolveWhatsAppCredentials(resolved.companyId);
    res.json({
      success: true,
      companyId: resolved.companyId,
      configured: creds.configured,
      status: creds.configured ? 'CONFIGURED' : 'NOT_CONFIGURED',
      phoneNumberId: creds.phoneNumberId ? maskSecret(creds.phoneNumberId) : null,
      wabaId: creds.wabaId ? maskSecret(creds.wabaId) : null,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message });
  }
});

// Send WhatsApp Message via Meta Cloud API with fallback (Text, Template, Media)
app.post('/api/whatsapp/send', validateBody(whatsappSendSchema), async (req, res) => {
  try {
    const user = await getAuthUserFromRequest(req);
    if (!user) {
      res.status(401).json({ success: false, error: 'Authentication required' });
      return;
    }

    const { to, message, templateName, languageCode, components, templateParams, mediaType, mediaUrl, caption, companyId } = req.body;
    if (!to || (!message && !templateName && !mediaUrl)) {
      res.status(400).json({ success: false, error: 'Recipient phone number and message, templateName, or mediaUrl are required' });
      return;
    }

    const resolved = await resolveUserCompanyId(user, companyId);
    if (!resolved.companyId) {
      res.status(resolved.status).json({ success: false, error: resolved.error });
      return;
    }
    const effectiveCompanyId = resolved.companyId;

    let cleanTo = String(to).replace(/[^0-9]/g, '');
    if (cleanTo.length === 10) cleanTo = '91' + cleanTo;
    if (cleanTo.startsWith('0') && cleanTo.length === 11) cleanTo = '91' + cleanTo.substring(1);

    const creds = await resolveWhatsAppCredentials(effectiveCompanyId);

    if (!creds.configured) {
      const fallbackLink = `https://wa.me/${cleanTo}?text=${encodeURIComponent(message || caption || '')}`;
      res.status(400).json({
        success: false,
        status: 'NOT_CONFIGURED',
        configured: false,
        method: 'not_configured',
        error: 'WhatsApp Cloud API credentials are not configured. Please configure Phone Number ID and Access Token in Integrations settings.',
        waLink: fallbackLink,
        fallbackNotice: 'Direct wa.me link generated for manual client-side redirection only; this is NOT Meta Cloud API delivery.',
      });
      return;
    }

    // Call official Meta Graph API v21.0
    const dispatchPool=await getDbPool();if(!dispatchPool)throw new Error('Durable dispatch store unavailable');
    const dispatchInput={sender:creds.phoneNumberId,to:cleanTo,message,templateName,languageCode,components,templateParams,mediaType,mediaUrl,caption};
    const waRes = await dispatchMessageIntent(dispatchPool,effectiveCompanyId,req.body.requestKey,dispatchInput,(correlation)=>sendWhatsAppCloudMessage(creds, {
      opaqueCallbackData:correlation?.opaqueCallbackData,
      to: cleanTo,
      message,
      templateName,
      languageCode,
      components,
      templateParams,
      mediaType,
      mediaUrl,
      caption,
      companyId: effectiveCompanyId,
    },{canSend:()=>currentWhatsAppDispatchAccess(deps,req,dispatchPool,user.id,effectiveCompanyId,creds)}),user.id);

    if (waRes.success && waRes.messageId) {
      res.json({
        success: true,
        status: 'API_ACCEPTED',requestKey:req.body.requestKey,reused:waRes.reused,
        method: 'meta_cloud_api',
        messageId: waRes.messageId,
        recipient: cleanTo,
        message: `Message dispatched via official Meta WhatsApp Cloud API! (ID: ${waRes.messageId})`,
      });
      return;
    } else {
      const fallbackLink = `https://wa.me/${cleanTo}?text=${encodeURIComponent(message || caption || '')}`;
      res.status(waRes.status==='PAUSED'?423:waRes.status==='UNKNOWN'?502:400).json({
        success: false,
        status: waRes.status||'UNKNOWN',
        method: 'meta_cloud_api',
        error: waRes.error || 'Meta Cloud API error',
        fallbackNotice: 'Provider dispatch was not confirmed. Check provider history before another send.',
      });
      return;
    }
  } catch (err: any) {
    res.status(err instanceof DispatchIntentError?err.status:503).json({success:false,error:err instanceof DispatchIntentError?err.message:'Durable dispatch unavailable'});
  }
});

}
export function registerWhatsAppBroadcastRoutes(app:express.Express,deps:DispatchDependencies&{runWhatsAppBroadcast:typeof import('./whatsAppBroadcast').runWhatsAppBroadcast;verifyMetaWebhookHandshake:typeof import('./metaWhatsAppService').verifyMetaWebhookHandshake}){
const {getAuthUserFromRequest,resolveUserCompanyId,getDbPool,agencyClientAccess,resolveWhatsAppCredentials,dispatchMessageIntent,sendWhatsAppCloudMessage,runWhatsAppBroadcast,verifyMetaWebhookHandshake}=deps;
// Broadcast WhatsApp Campaign Endpoint
app.post('/api/whatsapp/broadcast', validateBody(whatsappBroadcastSchema), async (req, res) => {
  try {
    const user = await getAuthUserFromRequest(req);
    if (!user) {
      res.status(401).json({ success: false, error: 'Authentication required' });
      return;
    }

    const { recipients, message, templateName, languageCode, templateParams, mediaType, mediaUrl, campaignName, companyId } = req.body;

    const resolved = await resolveUserCompanyId(user, companyId);
    if (!resolved.companyId) {
      res.status(resolved.status).json({ success: false, error: resolved.error });
      return;
    }
    const effectiveCompanyId = resolved.companyId;

    const creds = await resolveWhatsAppCredentials(effectiveCompanyId);

    if (!creds.configured) {
      res.status(400).json({
        success: false,
        status: 'NOT_CONFIGURED',
        configured: false,
        error: 'WhatsApp Cloud API credentials not configured. Please configure Phone Number ID and Access Token in Integrations settings to perform broadcasts.',
        campaignName: campaignName || 'WhatsApp Blast Campaign',
        totalRecipients: recipients.length,
        successCount: 0,
        failCount: recipients.length,
      });
      return;
    }

    const dispatchPool=await getDbPool();if(!dispatchPool)throw new Error('Durable dispatch store unavailable');
    const outcome=await runWhatsAppBroadcast(recipients,(phone,recipientName)=>{
      const input={sender:creds.phoneNumberId,to:phone,message,templateName,languageCode,templateParams:templateParams||(recipientName?[recipientName]:undefined),mediaType,mediaUrl};
      const key=createHash('sha256').update(`wa-broadcast:${req.body.requestKey}:${phone}`).digest('hex');
      return dispatchMessageIntent(dispatchPool,effectiveCompanyId,key,input,(correlation)=>sendWhatsAppCloudMessage(creds,{...input,opaqueCallbackData:correlation?.opaqueCallbackData,companyId:effectiveCompanyId},{canSend:()=>currentWhatsAppDispatchAccess(deps,req,dispatchPool,user.id,effectiveCompanyId,creds)}),user.id);
    });
    res.json({...outcome,requestKey:req.body.requestKey,campaignName:campaignName||'WhatsApp campaign',configured:true});

  } catch (err: any) {
    res.status(503).json({success:false,error:'Durable broadcast unavailable'});
  }
});

// Meta Webhook Verification Handshake (GET /api/whatsapp/webhook)
app.get('/api/whatsapp/webhook', (req, res) => {
  const mode = req.query['hub.mode'] as string;
  const token = req.query['hub.verify_token'] as string;
  const challenge = req.query['hub.challenge'] as string;

  const handshake = verifyMetaWebhookHandshake({ mode, token, challenge });
  if (handshake.verified && handshake.challenge) {
    console.log('[WhatsApp Webhook] Verification challenge accepted by Meta Graph API');
    res.status(200).send(handshake.challenge);
  } else {
    console.warn('[WhatsApp Webhook] Verification token mismatch.');
    res.status(403).send('Verification token mismatch');
  }
});

}
export function registerMetaStatusRoutes(app:express.Express,deps:{getAuthUserFromRequest:(req:express.Request)=>Promise<DbUser|null>;resolveUserCompanyId:(user:DbUser,requestedCompanyId?:string,operation?:AgencyOperation)=>Promise<{companyId?:string;error?:string;status:number}>;resolveMetaSocialCredentials:typeof import('./metaWhatsAppService').resolveMetaSocialCredentials}){
const {getAuthUserFromRequest,resolveUserCompanyId,resolveMetaSocialCredentials}=deps;
// Meta Social Status Endpoint
app.get('/api/meta/status', async (req, res) => {
  try {
    const user = await getAuthUserFromRequest(req);
    if (!user) {
      res.status(401).json({ success: false, error: 'Authentication required' });
      return;
    }

    const companyIdQuery = (req.query.companyId || req.query.company_id) as string | undefined;
    const resolved = await resolveUserCompanyId(user, companyIdQuery);
    if (!resolved.companyId) {
      res.status(resolved.status).json({ success: false, error: resolved.error });
      return;
    }

    const creds = await resolveMetaSocialCredentials(resolved.companyId);
    res.json({
      success: true,
      companyId: resolved.companyId,
      configured: creds.configured,
      status: creds.configured ? 'CONFIGURED' : 'NOT_CONFIGURED',
      pageId: creds.pageId ? maskSecret(creds.pageId) : null,
      instagramId: creds.instagramId ? maskSecret(creds.instagramId) : null,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message });
  }
});

}
