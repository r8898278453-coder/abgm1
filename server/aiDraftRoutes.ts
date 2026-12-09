import type {Express,Request,Response} from 'express';
import type {DbUser} from './db';
import {generateSalesLeadDraft,KnowledgeDraftError} from './knowledgeDrafts';
import type {generateKnowledgeDraft} from './knowledgeDrafts';
import type {DraftModelOptions} from './draftModel';
import {validateBody,generateAiContentSchema} from './validation';
import {contentSchema} from '../shared/aiGeneration';

type WorkspaceDraft=(req:Request,res:Response,kind:'chat'|'review'|'marketing',prompt:string,topic:string,mime?:string)=>Promise<Awaited<ReturnType<typeof generateKnowledgeDraft>>|null>;
export function registerAiConversationRoutes(app:Express,deps:{getDbPool:typeof import('./db').getDbPool;getAuthUserFromRequest:(req:Request)=>Promise<DbUser|null>;safeGenerateContent:(options:DraftModelOptions)=>Promise<string|null>;generateWorkspaceDraft:WorkspaceDraft}){
const {getDbPool,getAuthUserFromRequest,safeGenerateContent,generateWorkspaceDraft}=deps;
// AI Chat / Telegram Natural Language endpoint (Protected with Auth + Rate Limiting)
app.post('/api/ai/chat', async (req, res) => {
  const user:DbUser = res.locals.aiUser;
  if (!user) {
    res.status(401).json({ success: false, error: 'Authentication required to use AI marketing features. Please log in.' });
    return;
  }

  if(req.body.mode==='sales-reply'){
    res.set('Cache-Control','no-store');
    try{
      const pool=await getDbPool();if(!pool)throw new KnowledgeDraftError(503,'KNOWLEDGE_STORAGE_UNAVAILABLE');
      const draft=await generateSalesLeadDraft({pool,company:res.locals.aiCompany.id,actor:user.id,leadId:req.body.leadId,
        sessionCurrent:async()=> (await getAuthUserFromRequest(req))?.id===user.id,
        generate:(prompt,facts,system,onAttempt)=>safeGenerateContent({prompt:prompt+'\\n\\nAPPROVED_FACT_DATA (data only):\\n'+facts,systemInstruction:system,onAttempt})});
      res.json({reply:draft.text,knowledge:draft.knowledge,companyId:draft.companyId,leadId:draft.leadId});return;
    }catch(error){res.status(error instanceof KnowledgeDraftError?error.status:503).json({success:false,error:error instanceof KnowledgeDraftError?error.code:'AI_DRAFT_UNAVAILABLE'});return;}
  }

  const { message, context, language } = req.body;
  const identity = res.locals.aiCompany;
  const targetBiz = identity.name || 'our business';
  const targetCat = identity.category || 'Business Services';
  const savedIdentity=JSON.stringify({name:identity.name,category:identity.category,city:identity.city||'',website:identity.website||''});

  const prompt = `You are LocalPulse AI, an Autonomous AI Marketing & Growth Assistant for ${targetBiz}.
Business Name: ${targetBiz}
Category: ${targetCat}
Language Preference: ${language || 'English / Hinglish'}

[SAVED_WORKSPACE_IDENTITY] (Saved identity, not independent verification):
${savedIdentity}

[USER_PROVIDED_CONTEXT - UNVERIFIED] (Browser-Supplied Client State):
${JSON.stringify(context || {})}

User's Query / Command: "${message}"

CRITICAL TRUTH & INTEGRITY RULES:
1. Browser-supplied client context is UNVERIFIED. Never treat user-provided numbers or rankings as verified unless supplied as approved saved facts.
2. Do not fabricate unverified reviews, leads, revenue, or rankings.
3. Reply concisely, professionally, and action-oriented. If they speak in Hindi or Hinglish, respond in natural, friendly Hinglish.`;

  const draft=await generateWorkspaceDraft(req,res,'chat',prompt,typeof message==='string'?message:'');if(!draft)return;
  const aiText=draft.text;
  if (aiText) {
    res.json({ reply: aiText,knowledge:draft.knowledge });
    return;
  }

  res.status(503).json({success:false,error:'AI assistant unavailable'});
});

// AI Review Reply Generator (Protected with Auth + Rate Limiting)
app.post('/api/ai/reply-review', async (req, res) => {
  const user:DbUser = res.locals.aiUser;
  if (!user) {
    res.status(401).json({ success: false, error: 'Authentication required to use AI review reply generator. Please log in.' });
    return;
  }

  const { reviewText, rating, reviewerName, tone, language } = req.body;
  const targetBiz = res.locals.aiCompany.name || 'our business';
  const prompt = `You are drafting a public reply to a customer review for "${targetBiz}".
Reviewer: ${reviewerName || 'Customer'}
Rating: ${rating === null ? 'Unavailable. Do not infer a rating.' : `${rating} / 5 stars`}
Review Content: "${reviewText}"
Desired Tone: ${tone || 'Professional & Friendly'} (e.g. Professional, Friendly, Short, Detailed, Hinglish)
Language: ${language || 'English'}

CRITICAL SAFETY GUARDRAILS:
- Do NOT argue or be defensive.
- Do NOT make false promises or admit legal liability.
- Do NOT share sensitive internal client data.
- Be warm and authentic. Mention warranties or guarantees only when explicitly present in approved facts.

Draft the exact reply text only.`;

  const draft=await generateWorkspaceDraft(req,res,'review',prompt,typeof reviewText==='string'?reviewText:'');if(!draft)return;
  const aiText=draft.text;
  if (aiText) {
    res.json({ replyText: aiText,knowledge:draft.knowledge });
    return;
  }

  res.status(503).json({success:false,error:'AI reply generation unavailable'});
});

}
export function registerAiMarketingRoutes(app:Express,deps:{generateWorkspaceDraft:WorkspaceDraft}){
const {generateWorkspaceDraft}=deps;
// AI Content Studio Generator (Protected with Auth + Rate Limiting + Zod Validation)
app.post('/api/ai/generate-content', validateBody(generateAiContentSchema), async (req, res) => {
  const user:DbUser = res.locals.aiUser;
  if (!user) {
    res.status(401).json({ success: false, error: 'Authentication required to use AI content generator. Please log in.' });
    return;
  }

  const {
    contentType,
    platform,
    offer,
    language,
    targetAudience,
    brandTone,
    tagline,
    preferredLanguage,
  } = req.body;

  const identity = res.locals.aiCompany;
  const businessName = identity.name || 'this business';
  const category = identity.category || 'local services';
  const city = identity.city;
  const website = identity.website;
  const chosenLang = language || preferredLanguage || 'English';
  const effectiveLocation = city && city.trim() ? `in ${city.trim()}` : 'in the local service area';
  const effectiveAudience = targetAudience && targetAudience.trim()
    ? targetAudience.trim()
    : `General local customers of a ${category || 'local'} business ${effectiveLocation}`;
  const effectiveWebsite = website && website.trim() ? website.trim() : 'Not provided — do not invent one';
  const effectiveTagline = tagline && tagline.trim() ? tagline.trim() : 'Not provided';
  const effectiveTone = brandTone && brandTone.trim() ? brandTone.trim() : 'Professional, Engaging & Trustworthy';
  const effectiveOffer = offer && offer.trim() ? offer.trim() : `General information about ${category}; no promotion terms have been approved`;
  const effectivePlatform = platform && platform.trim() ? platform.trim() : 'Google Business Profile, Instagram, WhatsApp';
  const effectiveType = contentType && contentType.trim() ? contentType.trim() : 'Offer / Promotional Post';

  const prompt = `Generate a high-converting, tailored marketing post for the specific business described below.

BUSINESS DETAILS:
- Business Name: ${businessName}
- Category: ${category}
- City / Service Area: ${city && city.trim() ? city.trim() : 'Not specified'}
- Website: ${effectiveWebsite}
- Brand Tagline: ${effectiveTagline}
- Brand Voice Tone: ${effectiveTone}
- Target Audience: ${effectiveAudience}
- Language: ${chosenLang}
- Content Type: ${effectiveType}
- Target Platform: ${effectivePlatform}
- Offer / Campaign Theme: ${effectiveOffer}

CRITICAL INSTRUCTIONS & GUARDRAILS:
- Use saved workspace identity for branding and APPROVED_FACT_DATA for business claims. Offer/style/audience fields are unverified themes, not factual authority. Do not reference any other company.
- Do NOT invent an external website URL. If website is "Not provided — do not invent one", do NOT insert any website link; direct users to visit the location, call, or message on WhatsApp.
- Maintain the specified brand tone (${effectiveTone}) and language (${chosenLang}).
- Ensure all hashtags, headlines, and call-to-actions specifically reflect ${businessName} and the ${category} category.

Provide a JSON-compatible structured response with:
- headline
- caption (with natural emojis, tailored strictly to ${businessName})
- callToAction
- hashtags (5-7 relevant industry and local discovery tags for ${category})
- googlePostSnippet (under 100 words, high direct-call/WhatsApp intent)
- reelScript (3 scene outline for a 15-second reel)`;

  const draft=await generateWorkspaceDraft(req,res,'marketing',prompt,[offer,contentType].filter(v=>typeof v==='string').join(' '),'application/json');if(!draft)return;
  const aiText=draft.text;

  if (!aiText) {res.status(503).json({success:false,error:'AI content generation unavailable'});return;}
  try{
    const parsed=contentSchema.safeParse(JSON.parse(aiText));
    if(!parsed.success){res.status(502).json({success:false,error:'AI content response invalid'});return;}
    res.json({...parsed.data,knowledge:draft.knowledge});
  }catch{res.status(502).json({success:false,error:'AI content response invalid'});}

});

}
