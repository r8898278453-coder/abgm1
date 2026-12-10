import type {Express,Request} from 'express';
import type {DbUser} from './db';
export function registerContentMutationRoutes(app:Express,deps:{auth:(req:Request)=>Promise<DbUser|null>;company:(id:string)=>Promise<string|null>;access:(user:DbUser,company:string,operation:AgencyOperation)=>Promise<{authorized:boolean;status:number}>;remove:(id:string,company:string)=>Promise<boolean>}){
 app.delete(['/api/content-posts/:id','/api/posts/:id'],async(req,res)=>{
  try{
   const user=await deps.auth(req);if(!user){res.status(401).json({success:false,error:'Authentication required'});return;}
   if(Object.keys(req.query).some(key=>key!=='companyId')||(req.query.companyId!==undefined&&(typeof req.query.companyId!=='string'||!req.query.companyId||req.query.companyId.length>64))){res.status(400).json({success:false,error:'Invalid workspace query'});return;}
   const company=await deps.company(req.params.id);if(!company){res.status(404).json({success:false,error:'Post not found'});return;}
   if(req.query.companyId!==undefined&&req.query.companyId!==company){res.status(403).json({success:false,error:'Post workspace mismatch'});return;}
   const access=await deps.access(user,company,'manage');if(!access.authorized){res.status(access.status).json({success:false,error:'Post access denied'});return;}
   if(!await deps.remove(req.params.id,company)){res.status(409).json({success:false,error:'Post deletion not confirmed. Reload; published, uncertain or referenced records must be retained.'});return;}
   res.json({success:true,postId:req.params.id,providerDeletion:'NOT_PERFORMED'});
  }catch{res.status(503).json({success:false,error:'Post deletion unavailable. Reload; publishing history may require retention.'});}
 });
}

import type {AgencyOperation} from '../shared/agency';
import {validateBody,createPostSchema} from './validation';
import {publishingSourceVersion} from './publishingSource';
export function registerContentCollectionRoutes(app:Express,deps:{getAuthUserFromRequest:(req:Request)=>Promise<DbUser|null>;resolveUserCompanyId:(user:DbUser,requestedCompanyId?:string,operation?:AgencyOperation)=>Promise<{companyId?:string;error?:string;status:number}>;getCompanyPosts:typeof import('./db').getCompanyPosts;createContentPost:typeof import('./db').createContentPost;}){
const {getAuthUserFromRequest,resolveUserCompanyId,getCompanyPosts,createContentPost}=deps;
// List all content posts for a company
app.get(['/api/content-posts', '/api/posts'], async (req, res) => {
  try {
    const user = await getAuthUserFromRequest(req);
    if (!user) {
      res.status(401).json({ success: false, error: 'Authentication required' });
      return;
    }

    const ids=[req.query.companyId,req.query.company_id].filter(id=>id!==undefined);
    if(ids.some(id=>typeof id!=='string'||!id.trim()||id.length>64)||new Set(ids).size>1){res.status(400).json({success:false,error:'Invalid post workspace'});return;}
    const resolved = await resolveUserCompanyId(user, ids[0] as string|undefined,'read');
    if (!resolved.companyId) {
      res.status(resolved.status).json({ success: false, error: resolved.error });
      return;
    }

    const posts = await getCompanyPosts(resolved.companyId);
    res.json({ success: true, companyId: resolved.companyId, posts:posts.map(post=>({...post,sourceVersion:publishingSourceVersion(post)})) });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message });
  }
});

// Create new content post in MySQL
app.post(['/api/content-posts', '/api/posts'], validateBody(createPostSchema), async (req, res) => {
  try {
    const user = await getAuthUserFromRequest(req);
    if (!user) {
      res.status(401).json({ success: false, error: 'Authentication required to schedule posts' });
      return;
    }

    const {
      title,
      type,
      platforms,
      channel,
      headline,
      caption,
      cta,
      imageUrl,
      image_url,
      videoUrl,
      video_url,
      status,
      scheduledDate,
      scheduled_date,
      scheduledTime,
      scheduled_time,
      timeSlot,
      time_slot,
      hashtags,
      reelScript,
      reel_script,
    } = req.body;

    const ids=[req.body.companyId,req.body.company_id,req.query.companyId,req.query.company_id].filter(id=>id!==undefined);
    if(ids.some(id=>typeof id!=='string'||!id.trim()||id.length>64)||new Set(ids).size>1){res.status(400).json({success:false,error:'Invalid post workspace'});return;}
    const resolved = await resolveUserCompanyId(user, ids[0] as string|undefined,'manage');
    if (!resolved.companyId) {
      res.status(resolved.status).json({ success: false, error: resolved.error });
      return;
    }

    const newPost = await createContentPost({
      company_id: resolved.companyId,
      campaign_id: req.body.campaign_id || req.body.campaignId || null,
      title: title || 'New Campaign Post',
      type: type || 'offer',
      platforms: Array.isArray(platforms) ? platforms : [channel || 'google'],
      channel: (Array.isArray(platforms) && platforms[0]) || channel || 'google',
      headline: headline || '',
      caption,
      cta: cta || '',
      image_url: image_url || imageUrl || undefined,
      video_url: video_url || videoUrl || undefined,
      status: status || 'scheduled',
      scheduled_date: scheduled_date || scheduledDate || undefined,
      scheduled_time: scheduled_time || scheduledTime || undefined,
      time_slot: time_slot || timeSlot || undefined,
      hashtags: Array.isArray(hashtags) ? hashtags : [],
      reel_script: reel_script || reelScript || undefined,
    });

    if(!newPost?.id){res.status(503).json({success:false,error:'Post creation not confirmed'});return;}
    res.status(201).json({ success: true, post: {...newPost,sourceVersion:publishingSourceVersion(newPost)} });
  } catch (err: any) {
    res.status(503).json({ success: false, error: 'Post creation unavailable' });
  }
});

}
export function registerContentHistoryRoutes(app:Express,deps:{getAuthUserFromRequest:(req:Request)=>Promise<DbUser|null>;verifyCompanyWorkspaceAccess:(user:DbUser,companyId:string,operation?:AgencyOperation)=>Promise<{authorized:boolean;error?:string;status:number}>;getContentPostCompanyId:typeof import('./db').getContentPostCompanyId;getPublishingRecordsByPostId:typeof import('./db').getPublishingRecordsByPostId;}){
const {getAuthUserFromRequest,verifyCompanyWorkspaceAccess,getContentPostCompanyId,getPublishingRecordsByPostId}=deps;
// Get immutable publishing audit records and idempotency status for a post
app.get(['/api/content-posts/:id/publishing-history', '/api/posts/:id/publishing-history'], async (req, res) => {
  try {
    const user = await getAuthUserFromRequest(req);
    if (!user) {
      res.status(401).json({ success: false, error: 'Authentication required' });
      return;
    }

    const { id } = req.params;
    const realCompanyId = await getContentPostCompanyId(id);
    if (!realCompanyId) {
      res.status(404).json({ success: false, error: 'Content post not found' });
      return;
    }

    const access = await verifyCompanyWorkspaceAccess(user, realCompanyId, 'read');
    if (!access.authorized) {
      res.status(access.status).json({ success: false, error: access.error });
      return;
    }
    res.set('Cache-Control', 'no-store');

    const records = await getPublishingRecordsByPostId(id,realCompanyId);
    res.json({ success: true, records });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message });
  }
});

}
