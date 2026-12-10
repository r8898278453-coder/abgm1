import type {Express,Request,RequestHandler} from 'express';
import type {DbUser} from './db';
export function registerReviewReplyRoutes(app:Express,deps:{validate:RequestHandler;auth:(req:Request)=>Promise<DbUser|null>;companyForReview:(id:string)=>Promise<string|null>;access:(user:DbUser,company:string,operation:AgencyOperation)=>Promise<{authorized:boolean;status:number}>;remove:(id:string,company:string)=>Promise<boolean>;save:(id:string,text:string,company:string)=>Promise<boolean>}){
 app.post(['/api/reviews/:id/reply','/api/reviews/:id/replyText'],deps.validate,async(req,res)=>{
  res.set('Cache-Control','no-store');
  try{
   const user=await deps.auth(req);if(!user){res.status(401).json({success:false,error:'Authentication required'});return;}
   const company=await deps.companyForReview(req.params.id);if(!company){res.status(404).json({success:false,error:'Review not found'});return;}
   if(req.body.companyId!==undefined&&req.body.companyId!==company){res.status(403).json({success:false,error:'Review workspace mismatch'});return;}
   const access=await deps.access(user,company,'write');if(!access.authorized){res.status(access.status).json({success:false,error:'Review access denied'});return;}
   if(!await deps.save(req.params.id,req.body.replyText.trim(),company)){res.status(404).json({success:false,error:'Review save not confirmed'});return;}
   res.json({success:true,reviewId:req.params.id,storage:'workspace',providerPublication:'NOT_VERIFIED'});
  }catch{res.status(503).json({success:false,error:'Review save unavailable'});}
 });
 app.delete('/api/reviews/:id',async(req,res)=>{
  res.set('Cache-Control','no-store');
  try{
   const user=await deps.auth(req);if(!user){res.status(401).json({success:false,error:'Authentication required'});return;}
   if(Object.keys(req.query).some(key=>key!=='companyId')||(req.query.companyId!==undefined&&(typeof req.query.companyId!=='string'||!req.query.companyId||req.query.companyId.length>64))){res.status(400).json({success:false,error:'Invalid workspace query'});return;}
   const company=await deps.companyForReview(req.params.id);if(!company){res.status(404).json({success:false,error:'Review not found'});return;}
   if(req.query.companyId!==undefined&&req.query.companyId!==company){res.status(403).json({success:false,error:'Review workspace mismatch'});return;}
   const access=await deps.access(user,company,'manage');if(!access.authorized){res.status(access.status).json({success:false,error:'Review access denied'});return;}
   if(!await deps.remove(req.params.id,company)){res.status(404).json({success:false,error:'Review deletion not confirmed'});return;}
   res.json({success:true,reviewId:req.params.id,storage:'workspace',providerDeletion:'NOT_PERFORMED'});
  }catch{res.status(503).json({success:false,error:'Review deletion unavailable'});}
 });

}

import type {AgencyOperation} from '../shared/agency';
import {validateBody,createReviewSchema} from './validation';
export function registerReviewCollectionRoutes(app:Express,deps:{getAuthUserFromRequest:(req:Request)=>Promise<DbUser|null>;resolveUserCompanyId:(user:DbUser,requestedCompanyId?:string,operation?:AgencyOperation)=>Promise<{companyId?:string;error?:string;status:number}>;getCompanyReviews:typeof import('./db').getCompanyReviews;createReview:typeof import('./db').createReview;}){
const {getAuthUserFromRequest,resolveUserCompanyId,getCompanyReviews,createReview}=deps;
// List all reviews for a company
app.get('/api/reviews', async (req, res) => {
  res.set('Cache-Control','no-store');
  try {
    const user = await getAuthUserFromRequest(req);
    if (!user) {
      res.status(401).json({ success: false, error: 'Authentication required' });
      return;
    }

    const ids=[req.query.companyId,req.query.company_id].filter(value=>value!==undefined);
    if(ids.some(value=>typeof value!=='string'||!value.trim()||value.length>64)||new Set(ids).size>1){res.status(400).json({success:false,error:'Invalid review workspace'});return;}
    const resolved = await resolveUserCompanyId(user, ids[0] as string|undefined,'read');
    if (!resolved.companyId) {
      res.status(resolved.status).json({ success: false, error: resolved.error });
      return;
    }

    const reviews = await getCompanyReviews(resolved.companyId);
    res.json({ success: true, companyId: resolved.companyId, reviews });
  } catch (err: any) {
    res.status(503).json({ success: false, error: 'Review collection unavailable' });
  }
});

// Create new review (from webhook, sync, or manual client feedback)
app.post('/api/reviews', validateBody(createReviewSchema), async (req, res) => {
  res.set('Cache-Control','no-store');
  try {
    const { author, rating, content, date, relative_time, sentiment, topic, is_operational_issue, source } = req.body;

    const user = await getAuthUserFromRequest(req);
    if (!user) {
      res.status(401).json({ success: false, error: 'Authentication required' });
      return;
    }

    const ids=[req.body.companyId,req.body.company_id,req.query.companyId,req.query.company_id].filter(value=>value!==undefined);
    if(ids.some(value=>typeof value!=='string'||!value.trim()||value.length>64)||new Set(ids).size>1){res.status(400).json({success:false,error:'Invalid review workspace'});return;}
    const resolved = await resolveUserCompanyId(user, ids[0] as string|undefined,'write');
    if (!resolved.companyId) {
      res.status(resolved.status).json({ success: false, error: resolved.error });
      return;
    }

    const ratingNum = rating !== undefined && rating !== null ? Number(rating) : null;
    const review = await createReview({
      company_id: resolved.companyId,
      author,
      rating: ratingNum !== null && !isNaN(ratingNum) ? Math.min(5, Math.max(1, ratingNum)) : (null as any),
      content,
      date: date || null,
      relative_time: relative_time || null,
      sentiment: sentiment || (ratingNum !== null ? (ratingNum >= 4 ? 'positive' : ratingNum === 3 ? 'neutral' : 'negative') : 'neutral'),
      topic: topic || 'Customer Service',
      is_operational_issue: Boolean(is_operational_issue),
      replied: false,
      source: source || 'manual',
      provenance_status:'USER_ENTERED',
    });

    if(!review?.id){res.status(503).json({success:false,error:'Review creation not confirmed'});return;}
    res.status(201).json({ success: true, review });
  } catch (err: any) {
    res.status(503).json({ success: false, error: 'Review creation unavailable' });
  }
});

}
