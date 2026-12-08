import type {Express,Request} from 'express';
import type {Pool} from 'mysql2/promise';
import {ProspectEvidenceError} from './salesProspectEvidencePolicy';
import {DiscoveryError} from './jsonFeedDiscoveryPolicy';
import {SalesError} from './salesWorkspace';
import {readProspectConversionReport} from './prospectConversionReport';
import {readProspectEmailDraftReview,recordProspectEmailDraftApproval,readProspectEmailApprovalStatus,revokeProspectEmailApproval,admitProspectEmailPreparation,readProspectEmailPreparation,admitProspectEmailSingleSend,readProspectEmailSingleSend} from './tenantSalesEmail';
import {saveCompanyReview,readCompanyEvidence,revokeCompanyEvidence,saveMarketingEvidence,revokeMarketingEvidence,readProspectEmailEvidence,issueMailboxChallenge,confirmMailboxChallenge,revokeMailboxEvidence,readProspectSequenceReview} from './salesProspectEvidenceStore';
export function registerProspectEvidenceRoutes(app:Express,deps:{auth:(req:Request)=>Promise<any>;pool:()=>Promise<Pool|null>}){
 const observation='/api/companies/:companyId/sales/discovery/sources/:sourceId/observations/:observationKey/company-evidence';
 const lead='/api/companies/:companyId/sales/leads/:leadId/prospect-evidence';
 const route=(method:'get'|'post',path:string,work:(req:Request,pool:Pool,user:string)=>Promise<any>)=>app[method](path,async(req,res)=>{
  res.set('Cache-Control','no-store');try{
   const user=await deps.auth(req);if(!user?.id){res.status(401).json({success:false,error:'AUTH_REQUIRED'});return;}
   if(Object.keys(req.query).some(k=>!path.endsWith('/conversion-report')||k!=='date')||path.endsWith('/conversion-report')&&typeof req.query.date!=='string')throw new ProspectEvidenceError(400,'PROSPECT_QUERY_INVALID');
   const pool=await deps.pool();if(!pool)throw new ProspectEvidenceError(503,'PROSPECT_STORAGE_UNAVAILABLE');
   const result=await work(req,pool,user.id);res.json({success:true,companyId:req.params.companyId,...result});
  }catch(e){const known=e instanceof ProspectEvidenceError||e instanceof DiscoveryError||e instanceof SalesError;res.status(known?e.status:503).json({success:false,error:known?e.code:'PROSPECT_EVIDENCE_UNCONFIRMED'});}
 });
 route('get','/api/companies/:companyId/sales/discovery/conversion-report',(r,p,u)=>readProspectConversionReport(p,r.params.companyId,u,r.query.date as string));
 route('get',observation,(r,p,u)=>readCompanyEvidence(p,r.params.companyId,r.params.sourceId,r.params.observationKey,u));
 route('post',observation,(r,p,u)=>saveCompanyReview(p,r.params.companyId,r.params.sourceId,r.params.observationKey,u,r.body));
 route('post',observation+'/revoke',(r,p,u)=>revokeCompanyEvidence(p,r.params.companyId,r.params.sourceId,r.params.observationKey,u,r.body));
 route('get',observation+'/leads/:leadId/sequence-review',(r,p,u)=>readProspectSequenceReview(p,r.params.companyId,r.params.leadId,r.params.sourceId,r.params.observationKey,u));
 route('post','/api/companies/:companyId/sales/discovery/workflow-tasks/:taskId/email-draft-review',(r,p,u)=>readProspectEmailDraftReview(p,{id:u},r.params.companyId,r.params.taskId,r.body));
 route('post','/api/companies/:companyId/sales/discovery/workflow-tasks/:taskId/email-approval-record',(r,p,u)=>recordProspectEmailDraftApproval(p,{id:u},r.params.companyId,r.params.taskId,r.body));
 route('get','/api/companies/:companyId/sales/discovery/workflow-tasks/:taskId/email-approval-record',(r,p,u)=>readProspectEmailApprovalStatus(p,{id:u},r.params.companyId,r.params.taskId));
 route('get','/api/companies/:companyId/sales/discovery/workflow-tasks/:taskId/email-approval-record/prepare',(r,p,u)=>readProspectEmailPreparation(p,{id:u},r.params.companyId,r.params.taskId));
 route('post','/api/companies/:companyId/sales/discovery/workflow-tasks/:taskId/email-approval-record/prepare',(r,p,u)=>admitProspectEmailPreparation(p,{id:u},r.params.companyId,r.params.taskId,r.body));
 route('get','/api/companies/:companyId/sales/discovery/workflow-tasks/:taskId/email-approval-record/send',(r,p,u)=>readProspectEmailSingleSend(p,{id:u},r.params.companyId,r.params.taskId));
 route('post','/api/companies/:companyId/sales/discovery/workflow-tasks/:taskId/email-approval-record/send',(r,p,u)=>admitProspectEmailSingleSend(p,{id:u},r.params.companyId,r.params.taskId,r.body));
 route('post','/api/companies/:companyId/sales/discovery/workflow-tasks/:taskId/email-approval-record/revoke',(r,p,u)=>revokeProspectEmailApproval(p,{id:u},r.params.companyId,r.params.taskId,r.body));
 route('get',lead,(r,p,u)=>readProspectEmailEvidence(p,r.params.companyId,r.params.leadId,u));
 route('post',lead+'/marketing-consent',(r,p,u)=>saveMarketingEvidence(p,r.params.companyId,r.params.leadId,u,r.body));
 route('post',lead+'/marketing-consent/revoke',(r,p,u)=>revokeMarketingEvidence(p,r.params.companyId,r.params.leadId,u,r.body));
 route('post',lead+'/mailbox-proof/revoke',(r,p,u)=>revokeMailboxEvidence(p,r.params.companyId,r.params.leadId,u,r.body));
 route('post',lead+'/mailbox-challenges',(r,p,u)=>issueMailboxChallenge(p,r.params.companyId,r.params.leadId,u,r.body));
 route('post',lead+'/mailbox-challenges/:challengeId/confirm',(r,p,u)=>confirmMailboxChallenge(p,r.params.companyId,r.params.leadId,r.params.challengeId,u,r.body));
}
