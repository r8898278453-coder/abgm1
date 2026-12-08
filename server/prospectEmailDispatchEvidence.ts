import {createHash} from 'node:crypto';
import {canonicalJson} from '../shared/canonicalJson';
import type {decodeApprovalRecord} from './prospectEmailApprovalRecord';
type Approval=ReturnType<typeof decodeApprovalRecord>;
const sha=(value:string)=>createHash('sha256').update(value).digest('hex');
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
/** Exactly the existing tenant-email dispatch identity. This is not a claim or a permit. */
export function prospectDispatchIdentity(p:Approval){
 const {companyId,leadId,actorId}=p.scope;
 const input={kind:'tenant-sales-email',lead:leadId,actor:actorId,...p.draft};
 const key=sha('tenant-sales-email:'+companyId+':'+p.draft.requestKey);
 return {key,inputHash:sha(canonicalJson(input)),inboxId:sha('tenant-sales-email:'+companyId+':'+key),contactHash:sha('EMAIL:'+p.draft.recipient)};
}
export type ApprovalDispatchState='NO_INTENT'|'IN_PROGRESS'|'UNKNOWN'|'API_ACCEPTED'|'PAUSED'|'REJECTED'|'CONFLICT';
/** A match is ledger evidence only; it does not prove the approval caused the dispatch or that delivery occurred. */
export function approvalDispatchEvidence(p:Approval,intents:any[],messages:any[]):ApprovalDispatchState{
 const id=prospectDispatchIdentity(p),s=p.scope;
 if(intents.length===0)return messages.length===0?'NO_INTENT':'CONFLICT';
 if(intents.length!==1||messages.length>1)return 'CONFLICT';
 const r=intents[0];
 if(!r||r.company_id!==s.companyId||r.request_key!==id.key||r.input_hash!==id.inputHash||r.actor_id!==s.actorId||r.sender_id!==null)return 'CONFLICT';
 if(messages.length===1){const m=messages[0];
  if(!m||m.id!==id.inboxId||m.company_id!==s.companyId||m.lead_id!==s.leadId||m.channel!=='EMAIL'||m.direction!=='OUTBOUND'||m.dispatch_key!==id.key||m.provider_ref!==id.key||m.contact_hash!==id.contactHash||m.body!==p.draft.text)return 'CONFLICT';
  let meta:any;try{meta=typeof m.metadata_json==='string'?JSON.parse(m.metadata_json):m.metadata_json;}catch{return 'CONFLICT';}
  if(meta?.subject!==p.draft.subject)return 'CONFLICT';
 }
 if(r.status==='API_ACCEPTED')return messages.length===1&&typeof r.provider_id==='string'&&uuid.test(r.provider_id)?'API_ACCEPTED':'CONFLICT';
 if(r.provider_id!==null)return 'CONFLICT';
 if(r.status==='IN_PROGRESS'||r.status==='UNKNOWN'||r.status==='PAUSED'||r.status==='REJECTED')return r.status;
 return 'CONFLICT';
}
export function approvalDispatchReason(state:ApprovalDispatchState):string|null{
 if(state==='NO_INTENT')return null;
 return state==='CONFLICT'?'PROSPECT_APPROVAL_DISPATCH_CONFLICT':state==='API_ACCEPTED'?'PROSPECT_APPROVAL_DISPATCH_ALREADY_ACCEPTED':'PROSPECT_APPROVAL_DISPATCH_RECONCILIATION_REQUIRED';
}
