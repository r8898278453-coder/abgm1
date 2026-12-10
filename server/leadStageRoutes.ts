import type {Express,Request,RequestHandler} from 'express';
import type {DbUser} from './db';
import type {LeadStage} from '../shared/leadStages';
export function registerLeadStageRoutes(app:Express,deps:{validate:RequestHandler;auth:(req:Request)=>Promise<DbUser|null>;lead:(id:string)=>Promise<{id:string;company_id?:string|null;stage:LeadStage}|null>;access:(user:DbUser,company:string,operation:AgencyOperation)=>Promise<{authorized:boolean;status:number}>;update:(id:string,stage:LeadStage,company:string,expected?:LeadStage)=>Promise<boolean>}){
 app.patch('/api/leads/:id/stage',deps.validate,async(req,res)=>{
  try{
   const user=await deps.auth(req);if(!user){res.status(401).json({success:false,error:'Authentication required'});return;}
   const lead=await deps.lead(req.params.id);if(!lead){res.status(404).json({success:false,error:'Lead not found'});return;}
   if(!lead.company_id){res.status(409).json({success:false,error:'Lead needs an assigned workspace'});return;}
   if(req.body.companyId!==undefined&&req.body.companyId!==lead.company_id){res.status(403).json({success:false,error:'Lead workspace mismatch'});return;}
   const access=await deps.access(user,lead.company_id,'manage');if(!access.authorized){res.status(access.status).json({success:false,error:'Lead access denied'});return;}
   if(req.body.expectedStage!==undefined&&req.body.expectedStage!==lead.stage){res.status(409).json({success:false,error:'Lead stage changed. Refresh before updating.'});return;}
   if(['won','lost'].includes(req.body.stage)||['won','lost'].includes(lead.stage)){res.status(409).json({success:false,error:'Use the primary opportunity form for close/reopen reasons and recorded outcomes.'});return;}
   if(!await deps.update(lead.id,req.body.stage,lead.company_id,req.body.expectedStage)){res.status(409).json({success:false,error:'Lead update unconfirmed or opportunity is tracked. Refresh and use the primary opportunity form.'});return;}
   res.json({success:true,lead:{id:lead.id,company_id:lead.company_id,stage:req.body.stage}});
  }catch{res.status(503).json({success:false,error:'Lead stage update unavailable'});}
 });
}

import type {AgencyOperation} from '../shared/agency';
export function registerLeadCollectionRoutes(app:Express,deps:{getAuthUserFromRequest:(req:Request)=>Promise<DbUser|null>;verifyCompanyWorkspaceAccess:(user:DbUser,companyId:string,operation?:AgencyOperation)=>Promise<{authorized:boolean;error?:string;status:number}>;getAllLeads:typeof import('./db').getAllLeads;getUserCompanies:typeof import('./db').getUserCompanies;}){
const {getAuthUserFromRequest,verifyCompanyWorkspaceAccess,getAllLeads,getUserCompanies}=deps;
// Production Lead Capture API (bga.aaditechs.in) - Protected with Authentication & IDOR filtering
app.get('/api/leads', async (req, res) => {
  try {
    const user = await getAuthUserFromRequest(req);
    if (!user) {
      res.status(401).json({ success: false, error: 'Authentication required' });
      return;
    }

    const {companyId, company_id: legacyCompanyId} = req.query;
    if ([companyId,legacyCompanyId].some(id => id !== undefined &&
        (typeof id !== 'string' || !id.trim() || id.length > 64)) ||
        (companyId !== undefined && legacyCompanyId !== undefined && companyId !== legacyCompanyId)) {
      res.status(400).json({ success: false, error: 'Invalid lead workspace' });
      return;
    }
    res.set('Cache-Control', 'no-store');
    const requestedCompanyId = companyId ?? legacyCompanyId;
    if (typeof requestedCompanyId === 'string') {
      const access = await verifyCompanyWorkspaceAccess(user, requestedCompanyId, 'read');
      if (!access.authorized) {
        res.status(access.status).json({ success: false, error: access.error });
        return;
      }
      const leads = await getAllLeads(requestedCompanyId);
      res.json({ success: true, companyId:requestedCompanyId, leads });
      return;
    }

    // If no companyId specified:
    // Only platform_admin can access all leads across all tenants
    if (user.is_platform_admin) {
      const leads = await getAllLeads();
      res.json({ success: true, leads });
      return;
    }

    // Tenant owners / managers can only see leads belonging to their owned companies
    const userCompanies = await getUserCompanies(user.id);
    if (!userCompanies || userCompanies.length === 0) {
      res.json({ success: true, leads: [] });
      return;
    }

    const scopedLeads: Awaited<ReturnType<typeof getAllLeads>>[] = [];
    for (const {id} of userCompanies) {
      const access = await verifyCompanyWorkspaceAccess(user,id,'read');
      if (access.authorized) scopedLeads.push(await getAllLeads(id));
    }
    const leads = scopedLeads.flat().sort((a,b) =>
      (new Date(b.created_at ?? '').getTime() || 0) - (new Date(a.created_at ?? '').getTime() || 0));
    res.json({ success: true, leads });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error?.message });
  }
});

}

import {validateBody,createLeadSchema} from './validation';
import {calculateMessageIntent} from './intentScoring';
export function registerLeadCreationRoutes(app:Express,deps:{
getAuthUserFromRequest:(req:Request)=>Promise<DbUser|null>;
resolveUserCompanyId:(user:DbUser,requestedCompanyId?:string,operation?:AgencyOperation)=>Promise<{companyId?:string;error?:string;status:number}>;
verifyCompanyWorkspaceAccess:(user:DbUser,companyId:string,operation?:AgencyOperation)=>Promise<{authorized:boolean;error?:string;status:number}>;
getCompanyById:typeof import('./db').getCompanyById;createLead:typeof import('./db').createLead;getDbPool:typeof import('./db').getDbPool;getCompanyIntegration:typeof import('./db').getCompanyIntegration;
dispatchTenantTelegramAlert:typeof import('./messageDispatchIntents').dispatchTenantTelegramAlert;
sendTenantTelegramAttempt:typeof import('./tenantNotifications').sendTenantTelegramAttempt;
leadsRateLimiter:RequestHandler;
}){
const {getAuthUserFromRequest,resolveUserCompanyId,verifyCompanyWorkspaceAccess,getCompanyById,createLead,getDbPool,getCompanyIntegration,dispatchTenantTelegramAlert,sendTenantTelegramAttempt,leadsRateLimiter}=deps;
// Authenticated Lead Ingestion & Internal CRM Lead Management
app.post('/api/leads', leadsRateLimiter, validateBody(createLeadSchema), async (req, res) => {
  try {
    const authUser = await getAuthUserFromRequest(req);
    if (!authUser) {
      res.status(401).json({
        success: false,
        error: 'Authentication required. For public inquiries, submit to POST /api/public/leads with a valid publicFormToken.',
      });
      return;
    }

    const { name, company, phone, email, service, budget, source, notes, stage } = req.body;
    const workspaceIds = [req.body.company_id, req.body.companyId, req.query.company_id, req.query.companyId]
      .filter(id => id !== undefined);
    if (workspaceIds.some(id => typeof id !== 'string' || !id.trim() || id.length > 64 || id !== workspaceIds[0])) {
      res.status(400).json({ success: false, error: 'Invalid or conflicting lead workspace' });
      return;
    }
    const resolved = await resolveUserCompanyId(authUser, workspaceIds[0], 'write');
    if (!resolved.companyId) {
      res.status(resolved.status).json({ success: false, error: resolved.error });
      return;
    }
    const targetCompanyId = resolved.companyId;
    const targetComp = await getCompanyById(targetCompanyId);
    const compName = targetComp?.name || company || 'Our Team';

    const intentAnalysis = calculateMessageIntent(notes || service || '', {
      service,
      budget,
      phone,
      email,
    });

    const newLead = await createLead({
      company_id: targetCompanyId,
      name,
      company: company || 'Direct Client',
      phone,
      email: email || '',
      service: service || 'Digital Growth Inquiry',
      budget: budget || 'Custom Proposal',
      stage: stage || 'new',
      intent_score: intentAnalysis.score ?? null,
      source: source || `${compName} Lead Form`,
      notes: notes || '',
      ai_suggested_reply: 'Namaste! Thank you for contacting us. Your inquiry has been received.',
    });

    // Auto-dispatch Telegram alert
    const alertMsg = `🔥 *NEW HOT LEAD RECEIVED!* (${newLead.source})\n\n🏢 *Target Business:* ${compName}\n👤 *Client:* ${newLead.name}\n🏢 *Client Org:* ${newLead.company}\n📞 *Phone:* \`${newLead.phone}\`\n💼 *Service:* ${newLead.service}\n💰 *Budget:* ${newLead.budget}\n🎯 *Intent Score:* ${newLead.intent_score !== null ? `${newLead.intent_score}%` : 'UNAVAILABLE'}\n\n📱 *Source:* ${newLead.source}`;
    let telegramAccepted = false;
    try {
      const notificationAccess = await verifyCompanyWorkspaceAccess(authUser,targetCompanyId,'execute');
      if (notificationAccess.authorized) {
        const notificationPool=await getDbPool();
        if(notificationPool)telegramAccepted=await dispatchTenantTelegramAlert(notificationPool,targetCompanyId,'manual-lead',newLead.id,alertMsg,authUser.id,()=>sendTenantTelegramAttempt(targetCompanyId,alertMsg,{getCompanyIntegration,fetch,canSend:async()=>Boolean((await verifyCompanyWorkspaceAccess(authUser,targetCompanyId,'execute')).authorized)}));
      }
    } catch {
      // A saved lead remains successful when notification authorization cannot be confirmed.
    }

    res.status(201).json({success:true,lead:newLead,notifications:{telegram:telegramAccepted?'ACCEPTED':'UNAVAILABLE'}});
  } catch (error: any) {
    res.status(500).json({ success: false, error: error?.message });
  }
});

}
