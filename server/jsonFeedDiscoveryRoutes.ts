import type {Express,Request} from 'express';
import type {Pool} from 'mysql2/promise';
import {registerProspectEvidenceRoutes} from './salesProspectEvidenceRoutes';
import {DiscoveryError} from './jsonFeedDiscoveryPolicy';
import {WebsiteImportError} from './websiteImportPolicy';
import {saveDiscoverySource,readDiscoverySources,admitDiscoveryRun,readDiscoveryHistory,readDiscoveryCompanyReview} from './jsonFeedDiscoveryStore';
export function registerDiscoveryRoutes(app:Express,deps:{auth:(req:Request)=>Promise<any>;pool:()=>Promise<Pool|null>}){
 registerProspectEvidenceRoutes(app,deps);
 const base='/api/companies/:companyId/sales/discovery/sources';
 const route=(method:'get'|'post',path:string,work:(req:Request,pool:Pool,userId:string)=>Promise<any>,query=false,admission=false)=>app[method](path,async(req,res)=>{
  res.set('Cache-Control','no-store');try{const user=await deps.auth(req);if(!user?.id){res.status(401).json({success:false,error:'AUTH_REQUIRED'});return;}
   if(Object.keys(req.query).some(k=>!query||k!=='before')||Object.values(req.query).some(v=>typeof v!=='string'))throw new DiscoveryError(400,'DISCOVERY_QUERY_INVALID');
   const pool=await deps.pool();if(!pool)throw new DiscoveryError(503,'DISCOVERY_STORAGE_UNAVAILABLE');
   const result=await work(req,pool,user.id);res.status(admission?202:200).json({success:true,companyId:req.params.companyId,...result});
  }catch(e){res.status(e instanceof DiscoveryError?e.status:e instanceof WebsiteImportError?400:503).json({success:false,error:e instanceof DiscoveryError||e instanceof WebsiteImportError?e.code:'DISCOVERY_UNCONFIRMED'});}
 });
 route('get',base,async(req,pool,user)=>({sources:await readDiscoverySources(pool,req.params.companyId,user)}));
 route('post',base+'/:sourceId',async(req,pool,user)=>({source:await saveDiscoverySource(pool,req.params.companyId,req.params.sourceId,user,req.body)}));
 route('post',base+'/:sourceId/run',async(req,pool,user)=>({run:await admitDiscoveryRun(pool,req.params.companyId,req.params.sourceId,user,req.body)}),false,true);
 route('get',base+'/:sourceId/observations',(req,pool,user)=>readDiscoveryHistory(pool,req.params.companyId,req.params.sourceId,user,req.query.before as string|undefined),true);
 route('get',base+'/:sourceId/observations/:observationKey/company-review',(req,pool,user)=>readDiscoveryCompanyReview(pool,req.params.companyId,req.params.sourceId,req.params.observationKey,user));
}
