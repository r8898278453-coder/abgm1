import type {AgencyOperation} from '../shared/agency';
import {readKnowledgeFacts,createKnowledgeFact,changeKnowledgeFact} from './knowledgeFacts';
import {enqueueKnowledgeExtraction} from './knowledgeIngestion';
import {readKnowledgeHistory} from './knowledgeHistory';
import {validWorkspaceRevision} from '../shared/workspaceRevision';
import {enqueueWebsiteImport,readWebsiteImports,cancelWebsiteImport,validWebsiteRunId} from './websiteImportJobs';
import {websiteImportUrl} from './websiteImportPolicy';
import type {Express,Request,RequestHandler} from 'express';
import type {Pool} from 'mysql2/promise';
import multer from 'multer';
import {SOURCE_MAX_BYTES,knowledgeQueryInput,sourceRevisionInput} from '../shared/knowledge';
import {KnowledgeError,listKnowledgeSources,storeKnowledgeSource,approveKnowledgeSource,withdrawKnowledgeApproval,deleteKnowledgeSource,downloadKnowledgeSource,previewKnowledgeSource,readKnowledgeExcerpts} from './knowledgeStore';
import {retrieveKnowledge} from './knowledgeRetrieval';
const multipart=multer({storage:multer.memoryStorage(),limits:{fileSize:SOURCE_MAX_BYTES,files:1,fields:0,parts:1}}).single('file');
export function registerKnowledgeRoutes(app:Express,deps:{auth:(req:Request)=>Promise<any>;access:(user:any,company:string,operation:AgencyOperation)=>Promise<any>;pool:()=>Promise<Pool|null>;profile:(company:string)=>Promise<{data:any;version:string}>;rateLimit:RequestHandler;registeredWebsite?:(company:string)=>Promise<string|null>;runExtraction?:typeof enqueueKnowledgeExtraction}){
 const run=deps.runExtraction||enqueueKnowledgeExtraction;
 const route=(method:'get'|'post'|'delete',path:string,operation:AgencyOperation,handler:(req:Request,res:any,company:string,pool:Pool,user:any)=>Promise<void>)=>app[method](path,deps.rateLimit,async(req,res)=>{
  res.set({'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});try{const user=await deps.auth(req);if(!user){res.status(401).json({success:false,error:'Authentication required'});return;}
   const params=req.params as Record<string,string>,company=params.id;if(!company||company.length>64||params.sourceId&&params.sourceId.length>64||(Object.keys(req.query).length&&!path.endsWith('/history')&&!path.endsWith('/website-imports')))throw new KnowledgeError(400,'KNOWLEDGE_SCOPE_INVALID');
   const access=await deps.access(user,company,operation);if(!access.authorized){res.status(access.status).json({success:false,error:'Knowledge workspace access denied'});return;}const pool=await deps.pool();if(!pool)throw new KnowledgeError(503,'KNOWLEDGE_STORAGE_UNAVAILABLE');await handler(req,res,company,pool,user);
  }catch(error){res.status(error instanceof KnowledgeError?error.status:503).json({success:false,error:error instanceof KnowledgeError?error.code:'Knowledge operation unavailable or unconfirmed'});}
 });
 route('get','/api/companies/:id/knowledge/facts','read',async(_,res,company,pool)=>res.json({success:true,companyId:company,facts:await readKnowledgeFacts(pool,company)}));
 route('post','/api/companies/:id/knowledge/facts','write',async(req,res,company,pool,user)=>{const created=await createKnowledgeFact(pool,company,req.body,user.id);res.status(created.reused?200:201).json({success:true,companyId:company,...created,facts:await readKnowledgeFacts(pool,company)});});
 for(const command of ['approve','withdraw','reject','delete'] as const)route('post',`/api/companies/:id/knowledge/facts/:factId/${command}`,command==='delete'?'write':'approve',async(req,res,company,pool,user)=>{await changeKnowledgeFact(pool,company,req.params.factId as string,command,req.body,user.id);res.json({success:true,companyId:company,facts:await readKnowledgeFacts(pool,company)});});
 route('post','/api/companies/:id/knowledge/import-website','write',async(req,res,company,pool,user)=>{
  if(!req.body||Array.isArray(req.body)||Object.keys(req.body).length)throw new KnowledgeError(400,'WEBSITE_IMPORT_BODY_INVALID');
  const registered=await deps.registeredWebsite?.(company);if(!registered)throw new KnowledgeError(409,'REGISTERED_WEBSITE_REQUIRED');
  try{websiteImportUrl(registered);}catch{throw new KnowledgeError(409,'REGISTERED_WEBSITE_UNSUPPORTED');}
  const result=await enqueueWebsiteImport(pool,company,registered,user.id);res.status(202).json({success:true,companyId:company,...result});
 });
 route('get','/api/companies/:id/knowledge/website-imports','read',async(req,res,company,pool)=>{const before=req.query.before;if(Object.keys(req.query).some(key=>key!=='before')||before!==undefined&&!validWebsiteRunId(before))throw new KnowledgeError(400,'WEBSITE_RUN_CURSOR_INVALID');res.json({success:true,companyId:company,...await readWebsiteImports(pool,company,before as string|undefined)});});
 route('post','/api/companies/:id/knowledge/website-imports/:runId/cancel','write',async(req,res,company,pool,user)=>{if(!req.body||Array.isArray(req.body)||Object.keys(req.body).length)throw new KnowledgeError(400,'WEBSITE_CANCEL_BODY_INVALID');await cancelWebsiteImport(pool,company,req.params.runId as string,user.id);res.json({success:true,companyId:company});});

 route('get','/api/companies/:id/knowledge/sources/:sourceId/history','read',async(req,res,company,pool)=>{const before=req.query.beforeVersion;if(Object.keys(req.query).some(key=>key!=='beforeVersion')||before!==undefined&&(typeof before!=='string'||!validWorkspaceRevision(before)))throw new KnowledgeError(400,'SOURCE_HISTORY_CURSOR_INVALID');res.json({success:true,companyId:company,sourceId:req.params.sourceId,...await readKnowledgeHistory(pool,company,req.params.sourceId as string,before as string|undefined)});});
 route('get','/api/companies/:id/knowledge/sources','read',async(_,res,company,pool)=>res.json({success:true,companyId:company,sources:await listKnowledgeSources(pool,company)}));
 route('post','/api/companies/:id/knowledge/sources','write',async(req,res,company,pool,user)=>{
  try{await new Promise<void>((resolve,reject)=>multipart(req,res,error=>error?reject(error):resolve()));}catch{throw new KnowledgeError(400,'SOURCE_UPLOAD_INVALID_OR_TOO_LARGE');}
  if(!req.file)throw new KnowledgeError(400,'SOURCE_FILE_REQUIRED');const stored=await storeKnowledgeSource(pool,company,req.file.originalname,req.file.buffer,undefined,user.id);if(!stored.reused)await run(company,stored.id,pool,undefined,user.id);res.status(stored.reused?200:201).json({success:true,companyId:company,sourceId:stored.id,reused:stored.reused,sources:await listKnowledgeSources(pool,company)});
 });
 route('post','/api/companies/:id/knowledge/sources/:sourceId/retry','write',async(req,res,company,pool,user)=>{const parsed=sourceRevisionInput.safeParse(req.body);if(!parsed.success)throw new KnowledgeError(400,'SOURCE_REVISION_REQUIRED');await run(company,req.params.sourceId as string,pool,parsed.data.expectedVersion,user.id);res.json({success:true,companyId:company,sources:await listKnowledgeSources(pool,company)});});
 route('post','/api/companies/:id/knowledge/sources/:sourceId/approve','approve',async(req,res,company,pool,user)=>{const parsed=sourceRevisionInput.safeParse(req.body);if(!parsed.success)throw new KnowledgeError(400,'SOURCE_REVISION_REQUIRED');await approveKnowledgeSource(pool,company,req.params.sourceId as string,user.id,parsed.data.expectedVersion);res.json({success:true,companyId:company,sources:await listKnowledgeSources(pool,company)});});
 route('post','/api/companies/:id/knowledge/sources/:sourceId/withdraw-approval','approve',async(req,res,company,pool,user)=>{const parsed=sourceRevisionInput.safeParse(req.body);if(!parsed.success)throw new KnowledgeError(400,'SOURCE_REVISION_REQUIRED');await withdrawKnowledgeApproval(pool,company,req.params.sourceId as string,parsed.data.expectedVersion,user.id);res.json({success:true,companyId:company,sources:await listKnowledgeSources(pool,company)});});
 route('delete','/api/companies/:id/knowledge/sources/:sourceId','write',async(req,res,company,pool,user)=>{const parsed=sourceRevisionInput.safeParse(req.body);if(!parsed.success)throw new KnowledgeError(400,'SOURCE_REVISION_REQUIRED');await deleteKnowledgeSource(pool,company,req.params.sourceId as string,parsed.data.expectedVersion,user.id);res.json({success:true,companyId:company,sources:await listKnowledgeSources(pool,company)});});
 route('get','/api/companies/:id/knowledge/sources/:sourceId/download','read',async(req,res,company,pool)=>{const source=await downloadKnowledgeSource(pool,company,req.params.sourceId as string);res.set({'Content-Type':'application/octet-stream','Content-Disposition':`attachment; filename="source"; filename*=UTF-8''${encodeURIComponent(source.filename).replace(/'/g,'%27')}`,'Content-Security-Policy':"default-src 'none'; sandbox"}).send(source.content_bytes);});
 route('get','/api/companies/:id/knowledge/sources/:sourceId/preview','read',async(req,res,company,pool)=>res.json({success:true,companyId:company,...await previewKnowledgeSource(pool,company,req.params.sourceId as string)}));
 app.post('/api/ai/knowledge/query',deps.rateLimit,async(req,res)=>{
  res.set('Cache-Control','no-store');try{const user=await deps.auth(req);if(!user){res.status(401).json({success:false,error:'Authentication required'});return;}const parsed=knowledgeQueryInput.safeParse(req.body);if(!parsed.success)throw new KnowledgeError(400,'KNOWLEDGE_QUERY_INVALID');const {companyId,query}=parsed.data,access=await deps.access(user,companyId,'read');if(!access.authorized){res.status(access.status).json({success:false,error:'Knowledge workspace access denied'});return;}const pool=await deps.pool();if(!pool)throw new KnowledgeError(503,'KNOWLEDGE_STORAGE_UNAVAILABLE');const profile=await deps.profile(companyId),sources=await readKnowledgeExcerpts(pool,companyId),facts=await readKnowledgeFacts(pool,companyId);res.json(retrieveKnowledge(companyId,query,profile.data,profile.version,sources,facts));}
  catch(error){res.status(error instanceof KnowledgeError?error.status:503).json({success:false,error:error instanceof KnowledgeError?error.code:'Saved knowledge unavailable'});}
 });
}
