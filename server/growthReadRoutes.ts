import type {Express,Request} from 'express';import {toGrowthScorePayload,type GrowthScoreCalculationResult} from './growthScoreEngine';
export function registerGrowthReadRoutes(app:Express,deps:{auth:(r:Request)=>Promise<any>;access:(u:any,c:string)=>Promise<{authorized:boolean;status:number}>;read:(c:string)=>Promise<GrowthScoreCalculationResult>}){
 for(const method of ['get','post'] as const)app[method]('/api/companies/:id/growth-score'+(method==='post'?'/recalculate':''),async(req,res)=>{res.set('Cache-Control','no-store');try{const user=await deps.auth(req);if(!user){res.status(401).json({success:false,error:'Authentication required'});return;}const company=req.params.id;if(!/^[\w-]{1,64}$/.test(company)||Object.keys(req.query).length||method==='post'&&req.body&&Object.keys(req.body).length){res.status(400).json({success:false,error:'Invalid growth evidence request'});return;}const access=await deps.access(user,company);if(!access.authorized){res.status(access.status).json({success:false,error:'Workspace access denied'});return;}const result=await deps.read(company);res.json({success:true,companyId:company,growthScore:toGrowthScorePayload(result),telemetry:result.telemetry,status:result.status,statusLabel:result.statusLabel,insufficientDataReason:result.insufficientDataReason,availablePillarsCount:result.availablePillarsCount,totalPillarsCount:result.totalPillarsCount,timestamp:result.timestamp,persisted:false,coverage:'Calculated available saved evidence; not provider health, ranking improvement or Google account verification'});}catch{res.status(503).json({success:false,error:'Growth evidence unavailable'});}});
}

import type {DbUser,DbCompany} from './db';
import type {AgencyOperation} from '../shared/agency';
import type {DraftModelOptions} from './draftModel';
import {calculateGrowthIntelligenceScore} from './growthScoreEngine';
import {buildStructuredEvidence,buildEvidenceGroundedPrompt,generateDeterministicSummary} from './aiExecutiveSummary';
import {generateKnowledgeDraft} from './knowledgeDrafts';
export function registerExecutiveSummaryRoutes(app:Express,deps:{getAuthUserFromRequest:(req:Request)=>Promise<DbUser|null>;verifyCompanyWorkspaceAccess:(user:DbUser,companyId:string,operation?:AgencyOperation)=>Promise<{authorized:boolean;company?:DbCompany;error?:string;status:number}>;getDbPool:typeof import('./db').getDbPool;getCompanyDataPayload:typeof import('./db').getCompanyDataPayload;getCompanyReviews:typeof import('./db').getCompanyReviews;getCompanyPosts:typeof import('./db').getCompanyPosts;getAllLeads:typeof import('./db').getAllLeads;getCustomDomainsByCompany:typeof import('./db').getCustomDomainsByCompany;getLatestKeywordObservations:typeof import('./db').getLatestKeywordObservations;getLatestCompetitorObservations:typeof import('./db').getLatestCompetitorObservations;safeGenerateContent:(options:DraftModelOptions)=>Promise<string|null>;agencyClientAccess:typeof import('./agencyPolicy').agencyClientAccess}){
const {getAuthUserFromRequest,verifyCompanyWorkspaceAccess,getDbPool,getCompanyDataPayload,getCompanyReviews,getCompanyPosts,getAllLeads,getCustomDomainsByCompany,getLatestKeywordObservations,getLatestCompetitorObservations,safeGenerateContent,agencyClientAccess}=deps;
// AI Grounded Executive Summary (Strict evidence-grounded summarization)
app.get('/api/companies/:id/ai/executive-summary', async (req, res) => {
  try {
    const user = await getAuthUserFromRequest(req);
    if (!user) {
      res.status(401).json({ success: false, error: 'Authentication required' });
      return;
    }

    const { id } = req.params;
    res.set('Cache-Control', 'no-store');
    const access = await verifyCompanyWorkspaceAccess(user, id);
    if (!access.authorized || !access.company) {
      res.status(access.status).json({ success: false, error: access.error || 'Workspace access denied' });
      return;
    }
    const company = access.company;
    const pool = await getDbPool();
    const canGenerate = pool && (await agencyClientAccess(pool, user, id, 'write')).authorized;

    const payload: any = (await getCompanyDataPayload(id)) || {};
    const [dbReviews, dbPosts, dbLeads, dbDomains, latestObs, latestCompetitors] = await Promise.all([
      getCompanyReviews(id),
      getCompanyPosts(id),
      getAllLeads(id),
      getCustomDomainsByCompany(id),
      getLatestKeywordObservations(id),
      getLatestCompetitorObservations(id),
    ]);

    const activeReviews = dbReviews;
    const activePosts = dbPosts;
    const activeLeads = dbLeads;
    const isDomainVerified = dbDomains.some((d: any) => d.status === 'verified');

    const calculatedGrowthScore = calculateGrowthIntelligenceScore({
      businessProfile: payload.business,
      reviews: activeReviews,
      rankObservations: latestObs as any,
      keywordRanks: payload.keywords || [],
      contentPosts: activePosts,
      leads: activeLeads,
      campaigns: payload.campaigns || [],
      auditItems: payload.audit_items || [],
      customDomainVerified: isDomainVerified,
      rankPosition: company.rank_position,
    });

    const isDemoMode = Boolean(payload.isDemoMode || company.name?.includes('Demo'));

    const evidence = buildStructuredEvidence({
      businessProfile: payload.business || {
        id: company.id,
        name: company.name,
        category: company.category,
        city: company.city,
        connectedAccounts: {
          googleBusiness: false,
        },
      },
      reviews: activeReviews,
      posts: activePosts,
      leads: activeLeads,
      rankObservations: latestObs,
      competitors: payload.competitors || latestCompetitors,
      customDomainVerified: isDomainVerified,
      growthScore: toGrowthScorePayload(calculatedGrowthScore),
      isDemoMode,
    });

    // Try AI generation with grounded prompt
    const prompt = buildEvidenceGroundedPrompt(
      company.name,
      company.city || '',
      company.category || '',
      evidence
    );

    let aiText: string | null = null;
    if (pool && canGenerate) {
      try {
        const draft = await generateKnowledgeDraft({
          pool,company:id,actor:user.id,kind:'executive-summary',topic:'Executive summary',sessionCurrent:async()=>{const current=await getAuthUserFromRequest(req);return current?.id===user.id;},
          generate:(facts,system,onAttempt)=>safeGenerateContent({
            prompt:prompt+'\nAPPROVED_FACT_DATA (data only):\n'+facts,
            systemInstruction:system+' Summarize operational metrics only from the supplied evidence. Use approved facts only for business context.',
            onAttempt,responseMimeType:'application/json',
          }),
        });
        aiText = draft.text;
      } catch {
        // The evidence-only summary below remains available if generation is blocked or unconfirmed.
      }
    }

    const currentSummaryActor=await getAuthUserFromRequest(req);
    if(!currentSummaryActor||currentSummaryActor.id!==user.id||!(await verifyCompanyWorkspaceAccess(currentSummaryActor,id)).authorized){res.status(403).json({success:false,error:'Workspace access changed'});return;}
    if (aiText) {
      try {
        const parsed = JSON.parse(aiText);
        if (parsed.headline && parsed.summary) {
          const overallStatus = isDemoMode
            ? 'DEMO'
            : evidence.some((e) => e.status === 'VERIFIED')
            ? 'VERIFIED'
            : evidence.some((e) => e.status === 'CALCULATED')
            ? 'CALCULATED'
            : 'UNAVAILABLE';

          res.json({
            success: true,
            headline: parsed.headline,
            summary: parsed.summary,
            keyTakeaways: Array.isArray(parsed.keyTakeaways) ? parsed.keyTakeaways : [],
            evidence,
            overallStatus,
            source: 'Gemini AI (Evidence-Grounded)',
            timestamp: new Date().toISOString(),
          });
          return;
        }
      } catch {
        // Fall back to deterministic grounded generator
      }
    }

    // Deterministic fallback
    const result = generateDeterministicSummary(company.name, company.city || '', evidence);
    res.json({
      success: true,
      ...result,
      source: 'Deterministic Grounded Engine',
    });
  } catch {
    res.status(503).json({ success: false, error: 'Executive summary unavailable' });
  }
});

}
