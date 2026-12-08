import type {Pool,PoolConnection} from 'mysql2/promise';
import {agencyClientAccess} from './agencyPolicy';
import {agencyAudit} from './agencyRoutes';
import {exitProspectEmailEvidenceReviews} from './salesWorkflowLifecycle';
import {contactAddress} from '../shared/salesWorkspace';
import {contactHash,leadCandidates,readSalesPolicy,withSalesLock} from './salesWorkspace';
import {hasCurrentBooking} from './bookingEvidence';
import {qualificationHandoffHistory} from '../shared/qualificationAssist';
import {sequenceReviewReason,sequenceReviewFingerprint,sequenceBindingReason,type ProspectSequenceReviewBinding,type ProspectSequenceFacts} from './salesProspectSequencePolicy';
import {hasSalesEmailSuppression} from './salesEmailReceipts';
import {isGlobalEmergencyStopActive} from './executionStop';
import {withReadOnlySqlDeadline,type ReadOnlySql} from './readOnlySqlDeadline';
import {DiscoveryError} from './jsonFeedDiscoveryPolicy';
import {readDiscoveryCompanyReviewSql} from './jsonFeedDiscoveryStore';
import {ProspectEvidenceError,EVIDENCE_LIMITS,PURPOSE,prospectEvidenceEnabled,evidenceHash,validId,validKey,safeTime,parseCompanyReview,parseConsent,parseEvidenceRevocation,parseChallenge,parseChallengeConfirmation,newMailboxToken,mailboxChallengeLine,mailboxTokenHash,mailboxReplyProof,evidenceState,type MailboxChallenge} from './salesProspectEvidencePolicy';

type Sql=ReadOnlySql|PoolConnection;
type Kind='COMPANY_REVIEW'|'MARKETING_CONSENT'|'MAILBOX_PROOF';
const fail=(code:string,status=409):never=>{throw new ProspectEvidenceError(status,code);};
const scope=(company:string,lead?:string)=>{if(!validId(company)||lead!==undefined&&!validId(lead))fail('PROSPECT_SCOPE_INVALID',400);};
const needEnabled=()=>{if(!prospectEvidenceEnabled())fail('PROSPECT_EVIDENCE_DISABLED');};
const decode=(v:any)=>typeof v==='string'?JSON.parse(v):v;
const key=(kind:Kind,...parts:string[])=>evidenceHash([kind,...parts]);
async function clock(sql:Sql){const [[r]]:any=await sql.query('SELECT UNIX_TIMESTAMP(NOW(3))*1000 now_ms');return safeTime(Number(r?.now_ms));}
async function freshActor(sql:Sql,company:string,userId:string,op:'read'|'manage'){
 const [[r]]:any=await sql.query('SELECT id,is_platform_admin FROM users WHERE id=?',[userId]);if(r?.id!==userId)return fail('PROSPECT_ACTOR_REVOKED',403);
 const user={id:r.id,is_platform_admin:Number(r.is_platform_admin)===1};const a=await agencyClientAccess(sql,user,company,op);if(!a.authorized)fail('PROSPECT_ACCESS_DENIED',a.status);return user;
}
async function mutate<T>(pool:Pool,company:string,userId:string,work:(sql:PoolConnection,now:number)=>Promise<T>){scope(company);needEnabled();const user=await withReadOnlySqlDeadline(pool,sql=>freshActor(sql,company,userId,'manage'));return withSalesLock(pool,user,company,'manage',async(sql,canonical)=>{if(canonical!==company)fail('PROSPECT_SCOPE_INVALID',404);await freshActor(sql,company,userId,'manage');needEnabled();return work(sql,await clock(sql));});}
async function contact(sql:Sql,company:string,lead:string){scope(company,lead);const [[r]]:any=await sql.query('SELECT id,company_id,email FROM leads WHERE company_id=? AND id=?',[company,lead]);if(r?.id!==lead||r.company_id!==company)return fail('PROSPECT_LEAD_NOT_FOUND',404);
 let address:string;try{address=contactAddress('EMAIL',r.email);}catch{return fail('PROSPECT_EMAIL_INVALID');}
 const candidates=await leadCandidates(sql,company,'',address);if(candidates.length!==1||candidates[0].id!==lead)return fail('PROSPECT_IDENTITY_REVIEW_REQUIRED');
 // Check canonical target address as well as the candidate group; an alias cannot confer proof on a different address.
 const [[alias]]:any=await sql.query("SELECT target_lead_id FROM crm_identity_links WHERE company_id=? AND alias_lead_id=? AND state='ACTIVE'",[company,lead]);if(alias)return fail('PROSPECT_IDENTITY_REVIEW_REQUIRED');
 const hash=contactHash('EMAIL',address),[[permission]]:any=await sql.query("SELECT state,CAST(revision AS CHAR) version FROM sales_contact_permissions WHERE company_id=? AND channel='EMAIL' AND contact_hash=?",[company,hash]);
 const {policy,version:policyVersion}=await readSalesPolicy(sql,company),domain=address.slice(address.lastIndexOf('@')+1);
 return{hash,policyVersion,permissionVersion:String(permission?.version??'0'),allowed:permission?.state==='ALLOWED',suppressed:await hasSalesEmailSuppression(sql,company,hash),excluded:policy.excludedDomains.some(d=>domain===d||domain.endsWith('.'+d)),paused:policy.paused};
}
function usable(c:Awaited<ReturnType<typeof contact>>,version:string){return c.allowed&&!c.suppressed&&!c.excluded&&c.permissionVersion===version;}
const columns='id,company_id,scope_key,CAST(revision AS CHAR) revision,kind,request_key,actor_id,created_at_ms,payload_hash,CASE WHEN OCTET_LENGTH(payload_json)<=8192 THEN payload_json ELSE NULL END payload_json';
type RecordRow={id:string;revision:string;kind:Kind;requestKey:string;actorId:string;createdAtMs:number;payload:any};
function stored(row:any,company:string,scopeKey:string,kind:Kind):RecordRow{
 if(row.company_id!==company||row.scope_key!==scopeKey||row.kind!==kind||!validKey(row.id)||!validKey(row.request_key)||!validId(row.actor_id)||typeof row.revision!=='string'||!/^[1-9][0-9]{0,14}$/.test(row.revision)||typeof row.payload_json!=='string'||evidenceHash([kind,scopeKey,row.revision,row.payload_json])!==row.payload_hash)return fail('PROSPECT_EVIDENCE_INTEGRITY',503);
 const payload=decode(row.payload_json);if(!payload||typeof payload!=='object'||typeof payload.revoked!=='boolean'||!validKey(payload.commandHash))return fail('PROSPECT_EVIDENCE_INTEGRITY',503);
 return{id:row.id,revision:row.revision,kind,requestKey:row.request_key,actorId:row.actor_id,createdAtMs:safeTime(Number(row.created_at_ms)),payload};
}
async function latest(sql:Sql,company:string,scopeKey:string,kind:Kind){const [[r]]:any=await sql.query(`SELECT ${columns} FROM sales_prospect_evidence WHERE company_id=? AND scope_key=? AND kind=? ORDER BY revision DESC LIMIT 1`,[company,scopeKey,kind]);return r?stored(r,company,scopeKey,kind):null;}
async function append(sql:PoolConnection,company:string,actorId:string,kind:Kind,scopeKey:string,expected:string,requestKey:string,command:unknown,payload:Record<string,unknown>,now:number){
 const commandHash=evidenceHash(command),recordId=evidenceHash([scopeKey,requestKey]);const [[old]]:any=await sql.query(`SELECT ${columns} FROM sales_prospect_evidence WHERE company_id=? AND id=?`,[company,recordId]);
 if(old){const r=stored(old,company,scopeKey,kind);if(r.actorId!==actorId||r.payload.commandHash!==commandHash)fail('PROSPECT_REQUEST_CONFLICT');return{record:r,reused:true};}
 const current=await latest(sql,company,scopeKey,kind);if((current?.revision??'0')!==expected)fail('PROSPECT_EVIDENCE_CHANGED');
 const [[count]]:any=await sql.query('SELECT COUNT(*) n FROM sales_prospect_evidence WHERE company_id=?',[company]);if(!Number.isSafeInteger(Number(count.n))||Number(count.n)<0)fail('PROSPECT_EVIDENCE_INTEGRITY',503);
 // Preserve the ability to revoke an existing current record even at the normal retention cap.
 if(payload.revoked===true){if(!current||current.payload.revoked)fail('PROSPECT_EVIDENCE_CHANGED');if(Number(count.n)>=2*EVIDENCE_LIMITS.retained)fail('PROSPECT_EVIDENCE_CAPACITY',429);}
 else if(Number(count.n)>=EVIDENCE_LIMITS.retained)fail('PROSPECT_EVIDENCE_CAPACITY',429);
 const revision=String(BigInt(expected)+1n);if(revision.length>15)fail('PROSPECT_EVIDENCE_CAPACITY',429);
 const encoded=JSON.stringify({...payload,commandHash});if(Buffer.byteLength(encoded)>8192)fail('PROSPECT_EVIDENCE_CAPACITY',429);
 await sql.query('INSERT INTO sales_prospect_evidence(company_id,id,scope_key,revision,kind,request_key,actor_id,created_at_ms,payload_hash,payload_json) VALUES (?,?,?,?,?,?,?,?,?,?)',[company,recordId,scopeKey,revision,kind,requestKey,actorId,now,evidenceHash([kind,scopeKey,revision,encoded]),encoded]);
 // New evidence invalidates old review bindings atomically; exact request replays return above.
 if(current)await exitProspectEmailEvidenceReviews(sql,company,kind,current.payload,payload.revoked===true,actorId);
 await agencyAudit(sql,company,actorId,'PROSPECT_EVIDENCE_RECORDED',{recordId,kind,revision,revoked:payload.revoked});
 return{record:{id:recordId,revision,kind,requestKey,actorId,createdAtMs:now,payload:{...payload,commandHash}} satisfies RecordRow,reused:false};
}
const publicRecord=(r:RecordRow|null,state:string)=>r?{id:r.id,revision:r.revision,kind:r.kind,recordedAtMs:r.createdAtMs,state,observedAtMs:r.payload.observedAtMs??null,expiresAtMs:r.payload.expiresAtMs??null,method:r.payload.method??null,purpose:r.payload.purpose??null,leadId:r.payload.leadId??null}:null;
const companyScope=(source:string,observation:string)=>key('COMPANY_REVIEW',source,observation);
export async function saveCompanyReview(pool:Pool,company:string,source:string,observation:string,user:string,body:unknown){
 return mutate(pool,company,user,async(sql,now)=>{const p=parseCompanyReview(body,now),match=await readDiscoveryCompanyReviewSql(sql,company,source,observation,p.reference);
  if(match.freshness!=='FRESH'||!match.groups.some(g=>g.canonicalLeadId===p.leadId))fail('PROSPECT_COMPANY_MATCH_CHANGED');
  const [[lead]]:any=await sql.query('SELECT id,company FROM leads WHERE company_id=? AND id=?',[company,p.leadId]);if(lead?.id!==p.leadId||typeof lead.company!=='string'||lead.company.trim().toLowerCase()!==match.companyName.trim().toLowerCase())fail('PROSPECT_COMPANY_MATCH_CHANGED');
  const {record,reused}=await append(sql,company,user,'COMPANY_REVIEW',companyScope(source,observation),p.expectedRevision,p.requestKey,p,{leadId:p.leadId,method:p.method,reference:p.reference,companyName:match.companyName,sourceRevision:match.sourceRevision,sourceGrantHash:match.sourceGrantHash,observedAtMs:p.observedAtMs,expiresAtMs:p.expiresAtMs,revoked:false},now);
  return{record:publicRecord(record,'OPERATOR_REVIEW_RECORDED'),reused,externallyVerified:false,marketingConsent:false,outreachEligible:false};
 });
}
async function companyEvidenceState(sql:Sql,company:string,source:string,observation:string,now:number){
 const match=await readDiscoveryCompanyReviewSql(sql,company,source,observation),r=await latest(sql,company,companyScope(source,observation),'COMPANY_REVIEW');
 const [[lead]]:any=r&&!r.payload.revoked?await sql.query('SELECT id,company FROM leads WHERE company_id=? AND id=?',[company,r.payload.leadId]):[[]];
 const bindingCurrent=!!r&&lead?.id===r.payload.leadId&&typeof lead.company==='string'&&lead.company.trim().toLowerCase()===match.companyName.trim().toLowerCase()&&match.freshness==='FRESH'&&match.groups.some(g=>g.canonicalLeadId===r.payload.leadId)&&r.payload.sourceRevision===match.sourceRevision&&r.payload.sourceGrantHash===match.sourceGrantHash&&r.payload.companyName===match.companyName;
 const state=evidenceState(r?{expiresAtMs:r.payload.expiresAtMs,revoked:r.payload.revoked,bindingCurrent}:null,now);
 return{r,state,match};
}
export async function readCompanyEvidence(pool:Pool,company:string,source:string,observation:string,user:string){
 scope(company);return withReadOnlySqlDeadline(pool,async sql=>{await freshActor(sql,company,user,'read');const {r,state}=await companyEvidenceState(sql,company,source,observation,await clock(sql));
 return{record:publicRecord(r,state),companyReviewCurrent:state==='CURRENT',externallyVerified:false,marketingConsent:false,outreachEligible:false};});
}
export async function revokeCompanyEvidence(pool:Pool,company:string,source:string,observation:string,user:string,body:unknown){return mutate(pool,company,user,async(sql,now)=>{if(!validId(source)||!validKey(observation))fail('PROSPECT_SCOPE_INVALID',400);const p=parseEvidenceRevocation(body),k=companyScope(source,observation),r=await latest(sql,company,k,'COMPANY_REVIEW');if(!r) return fail('PROSPECT_EVIDENCE_NOT_FOUND',404);const result=await append(sql,company,user,'COMPANY_REVIEW',k,p.expectedRevision,p.requestKey,p,{...r.payload,revoked:true,reason:p.reason},now);return{record:publicRecord(result.record,'REVOKED'),reused:result.reused};});}
const consentScope=(lead:string)=>key('MARKETING_CONSENT',lead,PURPOSE),mailboxScope=(lead:string)=>key('MAILBOX_PROOF',lead,PURPOSE);
async function consentState(sql:Sql,company:string,lead:string,c:Awaited<ReturnType<typeof contact>>,now:number){const r=await latest(sql,company,consentScope(lead),'MARKETING_CONSENT');return{r,state:evidenceState(r?{expiresAtMs:r.payload.expiresAtMs,revoked:r.payload.revoked,bindingCurrent:r.payload.contactHash===c.hash&&usable(c,r.payload.permissionVersion)&&r.payload.purpose===PURPOSE}:null,now)};}
export async function saveMarketingEvidence(pool:Pool,company:string,lead:string,user:string,body:unknown){return mutate(pool,company,user,async(sql,now)=>{const p=parseConsent(body,now),c=await contact(sql,company,lead);if(!usable(c,p.permissionVersion))fail('PROSPECT_PERMISSION_REQUIRED');const result=await append(sql,company,user,'MARKETING_CONSENT',consentScope(lead),p.expectedRevision,p.requestKey,p,{contactHash:c.hash,purpose:PURPOSE,permissionVersion:p.permissionVersion,method:'OPERATOR_ATTESTATION',reference:p.reference,observedAtMs:p.observedAtMs,expiresAtMs:p.expiresAtMs,revoked:false},now);return{record:publicRecord(result.record,'OPERATOR_ATTESTATION_RECORDED'),reused:result.reused,mailboxVerified:false,outreachEligible:false};});}
export async function revokeMarketingEvidence(pool:Pool,company:string,lead:string,user:string,body:unknown){return mutate(pool,company,user,async(sql,now)=>{scope(company,lead);const p=parseEvidenceRevocation(body),k=consentScope(lead),r=await latest(sql,company,k,'MARKETING_CONSENT');if(!r)return fail('PROSPECT_EVIDENCE_NOT_FOUND',404);const result=await append(sql,company,user,'MARKETING_CONSENT',k,p.expectedRevision,p.requestKey,p,{...r.payload,revoked:true,reason:p.reason},now);return{record:publicRecord(result.record,'REVOKED'),reused:result.reused,permissionChanged:false};});}
export async function readProspectEmailEvidence(pool:Pool,company:string,lead:string,user:string){scope(company,lead);return withReadOnlySqlDeadline(pool,async sql=>{await freshActor(sql,company,user,'read');const now=await clock(sql),c=await contact(sql,company,lead),consent=await consentState(sql,company,lead,c,now),mailbox=await latest(sql,company,mailboxScope(lead),'MAILBOX_PROOF');
 const state=evidenceState(mailbox?{expiresAtMs:mailbox.payload.expiresAtMs,revoked:mailbox.payload.revoked,bindingCurrent:mailbox.payload.contactHash===c.hash&&mailbox.payload.purpose===PURPOSE&&usable(c,mailbox.payload.permissionVersion)}:null,now);
 return{purpose:PURPOSE,checkedAtMs:now,permissionState:c.allowed?'ALLOWED':'NOT_ALLOWED',suppressed:c.suppressed,excluded:c.excluded,consent:publicRecord(consent.r,consent.state),mailbox:publicRecord(mailbox,state),marketingConsentEvidenceCurrent:consent.state==='CURRENT',mailboxControlEvidenceCurrent:state==='CURRENT',outreachEligible:false};});}
export async function issueMailboxChallenge(pool:Pool,company:string,lead:string,user:string,body:unknown){return mutate(pool,company,user,async(sql,now)=>{scope(company,lead);if(isGlobalEmergencyStopActive())fail('PROSPECT_GLOBAL_STOP');const p=parseChallenge(body),c=await contact(sql,company,lead);if(c.paused||!usable(c,p.permissionVersion)||(await consentState(sql,company,lead,c,now)).state!=='CURRENT')fail('PROSPECT_PERMISSION_REQUIRED');
 const id=evidenceHash(['mailbox-challenge',company,lead,p.requestKey]),requestHash=evidenceHash([user,p,c.hash]);const [[known]]:any=await sql.query('SELECT request_hash,issued_at_ms,expires_at_ms,consumed_at_ms FROM sales_mailbox_challenges WHERE company_id=? AND id=?',[company,id]);if(known){if(known.request_hash!==requestHash)fail('PROSPECT_REQUEST_CONFLICT');return{id,issuedAtMs:Number(known.issued_at_ms),expiresAtMs:Number(known.expires_at_ms),consumed:known.consumed_at_ms!==null,reused:true,challengeLine:null,emailSent:false};}
 const [[active]]:any=await sql.query('SELECT id FROM sales_mailbox_challenges WHERE company_id=? AND contact_hash=? AND expires_at_ms>? AND consumed_at_ms IS NULL LIMIT 1',[company,c.hash,now]);if(active)fail('PROSPECT_CHALLENGE_ACTIVE');const [[count]]:any=await sql.query('SELECT COUNT(*) n FROM sales_mailbox_challenges WHERE company_id=?',[company]);if(Number(count.n)>=EVIDENCE_LIMITS.challenges)fail('PROSPECT_CHALLENGE_CAPACITY',429);
 const token=newMailboxToken(),expiresAtMs=now+EVIDENCE_LIMITS.challengeMs;
 await sql.query('INSERT INTO sales_mailbox_challenges(company_id,id,lead_id,contact_hash,actor_id,request_hash,permission_version,token_hash,issued_at_ms,expires_at_ms) VALUES (?,?,?,?,?,?,?,?,?,?)',[company,id,lead,c.hash,user,requestHash,p.permissionVersion,mailboxTokenHash(company,lead,c.hash,id,token),now,expiresAtMs]);await agencyAudit(sql,company,user,'PROSPECT_MAILBOX_CHALLENGE_ISSUED',{challengeId:id,leadId:lead,expiresAtMs});return{id,issuedAtMs:now,expiresAtMs,consumed:false,reused:false,challengeLine:mailboxChallengeLine(token),emailSent:false};});}
export async function confirmMailboxChallenge(pool:Pool,company:string,lead:string,id:string,user:string,body:unknown){return mutate(pool,company,user,async(sql,now)=>{scope(company,lead);if(!validKey(id))fail('PROSPECT_CHALLENGE_INVALID',400);const p=parseChallengeConfirmation(body),c=await contact(sql,company,lead);
 const [[r]]:any=await sql.query('SELECT * FROM sales_mailbox_challenges WHERE company_id=? AND id=? AND lead_id=? FOR UPDATE',[company,id,lead]);if(!r||r.company_id!==company||r.lead_id!==lead||r.contact_hash!==c.hash)return fail('PROSPECT_CHALLENGE_NOT_FOUND',404);
 if(r.consumed_at_ms!==null){if(r.reply_id!==p.replyMessageId)fail('PROSPECT_CHALLENGE_CONSUMED');return{id,confirmedAtMs:Number(r.consumed_at_ms),reused:true,marketingConsentGranted:false};}
 if(!usable(c,r.permission_version)||(await consentState(sql,company,lead,c,now)).state!=='CURRENT')fail('PROSPECT_PERMISSION_REQUIRED');
 const challenge:MailboxChallenge={companyId:company,leadId:lead,contactHash:c.hash,id,purpose:PURPOSE,permissionVersion:r.permission_version,issuedAtMs:Number(r.issued_at_ms),expiresAtMs:Number(r.expires_at_ms),tokenHash:r.token_hash,consumedAtMs:null};
 const [[reply]]:any=await sql.query(`SELECT m.company_id,m.lead_id,m.contact_hash,CASE WHEN OCTET_LENGTH(m.body)<=32768 THEN m.body ELSE NULL END body,CASE WHEN OCTET_LENGTH(m.metadata_json)<=16384 THEN m.metadata_json ELSE NULL END metadata_json,CASE WHEN OCTET_LENGTH(o.body)<=65536 THEN o.body ELSE NULL END outboundBody,UNIX_TIMESTAMP(o.created_at)*1000 outboundAtMs,i.status,i.provider_id
 FROM sales_inbox_messages m JOIN sales_inbox_messages o ON o.company_id=m.company_id AND o.id=JSON_UNQUOTE(JSON_EXTRACT(m.metadata_json,'$.replyToMessageId')) AND o.lead_id=m.lead_id AND o.contact_hash=m.contact_hash AND BINARY o.channel='EMAIL' AND BINARY o.direction='OUTBOUND'
 JOIN message_dispatch_intents i ON i.company_id=o.company_id AND i.request_key=o.dispatch_key AND i.sender_id IS NULL
 WHERE m.company_id=? AND m.lead_id=? AND m.id=? AND BINARY m.channel='EMAIL' AND BINARY m.direction='INBOUND'`,[company,lead,p.replyMessageId]);
 const meta=reply?.metadata_json?decode(reply.metadata_json):null;
 if(!reply||!meta||!mailboxReplyProof(challenge,{companyId:reply.company_id,leadId:reply.lead_id,contactHash:reply.contact_hash,verifiedReply:meta.verifiedEmailReply===true,optOut:meta.emailOptOut!==false,textAvailable:meta.textAvailable===true,truncated:meta.truncated!==false,occurredAtMs:meta.emailOccurredAtMs,body:reply.body,outboundBody:reply.outboundBody,outboundAtMs:Number(reply.outboundAtMs),accepted:reply.status==='API_ACCEPTED'&&typeof reply.provider_id==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(reply.provider_id)},{now,permissionVersion:c.permissionVersion,allowed:c.allowed,suppressed:c.suppressed||c.excluded}))fail('PROSPECT_MAILBOX_PROOF_INVALID');
 const k=mailboxScope(lead),previous=await latest(sql,company,k,'MAILBOX_PROOF'),observedAtMs=meta.emailOccurredAtMs;
 if(previous&&previous.createdAtMs>=challenge.issuedAtMs)fail('PROSPECT_MAILBOX_PROOF_SUPERSEDED');
 await append(sql,company,user,'MAILBOX_PROOF',k,previous?.revision??'0',id,{challengeId:id,replyMessageId:p.replyMessageId},{contactHash:c.hash,purpose:PURPOSE,permissionVersion:c.permissionVersion,method:'LINKED_REPLY_TOKEN_POSSESSION',challengeId:id,replyMessageId:p.replyMessageId,observedAtMs,expiresAtMs:observedAtMs+EVIDENCE_LIMITS.mailboxMs,revoked:false},now);
 const [updated]:any=await sql.query('UPDATE sales_mailbox_challenges SET consumed_at_ms=?,reply_id=? WHERE company_id=? AND id=? AND consumed_at_ms IS NULL',[now,p.replyMessageId,company,id]);if(updated.affectedRows!==1)fail('PROSPECT_CHALLENGE_CONSUMED');
 return{id,confirmedAtMs:now,reused:false,marketingConsentGranted:false};});}

export async function revokeMailboxEvidence(pool:Pool,company:string,lead:string,user:string,body:unknown){return mutate(pool,company,user,async(sql,now)=>{scope(company,lead);const p=parseEvidenceRevocation(body),k=mailboxScope(lead),r=await latest(sql,company,k,'MAILBOX_PROOF');if(!r)return fail('PROSPECT_EVIDENCE_NOT_FOUND',404);const result=await append(sql,company,user,'MAILBOX_PROOF',k,p.expectedRevision,p.requestKey,p,{...r.payload,revoked:true,reason:p.reason},now);return{record:publicRecord(result.record,'REVOKED'),reused:result.reused,marketingConsentGranted:false};});}

/** Caller owns a read-only snapshot or company transaction. No network, mutations or send authority. */
export async function captureProspectSequenceReviewSql(sql:ReadOnlySql,company:string,lead:string,source:string,observation:string):Promise<{reason:string|null;facts:ProspectSequenceFacts|null;checkedAtMs:number}>{
 scope(company,lead);if(!validId(source)||!validKey(observation))fail('PROSPECT_SCOPE_INVALID',400);
 const now=await clock(sql),blocked=(reason:string)=>({reason,facts:null,checkedAtMs:now});
 if(!prospectEvidenceEnabled())return blocked('PROSPECT_EVIDENCE_DISABLED');
 if(isGlobalEmergencyStopActive())return blocked('GLOBAL_EMERGENCY_STOP');
 const c=await contact(sql,company,lead);
 const [[target]]=await sql.query('SELECT id,stage FROM leads WHERE company_id=? AND id=?',[company,lead]);
 if(target?.id!==lead||!['new','contacted','qualified','opportunity','quotation','proposal','won','lost'].includes(target.stage))return blocked('LEAD_REMOVED');
 const [[status]]=await sql.query('SELECT status FROM client_operations WHERE company_id=?',[company]);
 if(status?.status!=='ACTIVE')return blocked('CLIENT_ARCHIVED_OR_UNAVAILABLE');
 const [quals]=await sql.query(`SELECT lead_id,CAST(revision AS CHAR) version,CASE WHEN OCTET_LENGTH(details_json)<=32768 THEN details_json ELSE NULL END details_json FROM sales_qualifications WHERE company_id=? AND (lead_id=? OR lead_id IN (SELECT alias_lead_id FROM crm_identity_links WHERE company_id=? AND target_lead_id=? AND state='ACTIVE')) ORDER BY lead_id LIMIT 51`,[company,lead,company,lead]);
 if(quals.length>50)return blocked('PROSPECT_SEQUENCE_REVIEW_LIMIT');
 let handoff=false;const revisions:unknown[]=[];
 for(const row of quals){if(!validId(row.lead_id)||typeof row.version!=='string'||typeof row.details_json!=='string')return blocked('PROSPECT_SEQUENCE_CONTEXT_UNCONFIRMED');const d=decode(row.details_json);if(!d||typeof d!=='object'||Array.isArray(d))return blocked('PROSPECT_SEQUENCE_CONTEXT_UNCONFIRMED');handoff||=Boolean(d.handoffReason)||qualificationHandoffHistory(d).some(h=>h.state==='OPEN'||h.state==='ACCEPTED');revisions.push([row.lead_id,row.version]);}
 const booked=await hasCurrentBooking(sql,company,lead,now);
 // Count every stored inbound message on this identity/contact; a new message invalidates reviewed work, regardless of content.
 const [[incoming]]=await sql.query(`SELECT CAST(COUNT(*) AS CHAR) n FROM sales_inbox_messages WHERE company_id=? AND direction='INBOUND' AND (contact_hash=? OR lead_id=? OR lead_id IN (SELECT alias_lead_id FROM crm_identity_links WHERE company_id=? AND target_lead_id=? AND state='ACTIVE'))`,[company,c.hash,lead,company,lead]);
 const [[uncertain]]=await sql.query(`SELECT 1 present FROM message_dispatch_intents i JOIN sales_inbox_messages m ON m.company_id=i.company_id AND m.dispatch_key=i.request_key WHERE i.company_id=? AND i.status IN ('IN_PROGRESS','UNKNOWN') AND m.direction='OUTBOUND' AND (m.contact_hash=? OR m.lead_id=? OR m.lead_id IN (SELECT alias_lead_id FROM crm_identity_links WHERE company_id=? AND target_lead_id=? AND state='ACTIVE')) LIMIT 1`,[company,c.hash,lead,company,lead]);
 const review=await companyEvidenceState(sql,company,source,observation,now),consent=await consentState(sql,company,lead,c,now),mailbox=await latest(sql,company,mailboxScope(lead),'MAILBOX_PROOF');
 const mailboxState=evidenceState(mailbox?{expiresAtMs:mailbox.payload.expiresAtMs,revoked:mailbox.payload.revoked,bindingCurrent:mailbox.payload.contactHash===c.hash&&mailbox.payload.purpose===PURPOSE&&usable(c,mailbox.payload.permissionVersion)}:null,now);
 const reason=sequenceReviewReason({enabled:true,globalStopped:false,paused:c.paused,terminal:['won','lost'].includes(target.stage),booked,handoff,allowed:c.allowed,suppressed:c.suppressed,excluded:c.excluded,companyCurrent:review.state==='CURRENT'&&review.match.groups.length===1&&review.r?.payload.leadId===lead,consentCurrent:consent.state==='CURRENT',mailboxCurrent:mailboxState==='CURRENT',uncertain:Boolean(uncertain)});
 if(reason)return blocked(reason);
 if(!review.r||!consent.r||!mailbox)return blocked('PROSPECT_SEQUENCE_CONTEXT_UNCONFIRMED');
 const facts={companyId:company,leadId:lead,sourceId:source,observationKey:observation,contactHash:c.hash,permissionVersion:c.permissionVersion,policyVersion:c.policyVersion,companyEvidenceId:review.r.id,consentEvidenceId:consent.r.id,mailboxEvidenceId:mailbox.id,leadStage:target.stage,inboundCount:incoming?.n,qualificationRevisionFingerprint:evidenceHash(revisions)} satisfies ProspectSequenceFacts;
 sequenceReviewFingerprint(facts);return{reason:null,facts,checkedAtMs:now};
}
export async function readProspectSequenceReview(pool:Pool,company:string,lead:string,source:string,observation:string,user:string){
 scope(company,lead);return withReadOnlySqlDeadline(pool,async sql=>{await freshActor(sql,company,user,'read');const result=await captureProspectSequenceReviewSql(sql,company,lead,source,observation);return{leadId:lead,checkedAtMs:result.checkedAtMs,blocked:result.reason,binding:result.facts?{sourceId:source,observationKey:observation,reviewFingerprint:sequenceReviewFingerprint(result.facts)}:null,readyForWorkflowReview:result.facts!==null,reviewOnly:true,outreachEligible:false};});
}
export async function checkProspectSequenceReviewSql(sql:ReadOnlySql,company:string,lead:string,binding:ProspectSequenceReviewBinding,baselineInbound?:string){
 let result:Awaited<ReturnType<typeof captureProspectSequenceReviewSql>>;
 try{result=await captureProspectSequenceReviewSql(sql,company,lead,binding.sourceId,binding.observationKey);}catch(error){if((error instanceof ProspectEvidenceError||error instanceof DiscoveryError)&&error.status>=400&&error.status<500)return{facts:null,reason:error.code};throw error;}
 return result.facts?{facts:result.facts,reason:sequenceBindingReason(binding,result.facts,baselineInbound)}:{facts:null,reason:result.reason??'PROSPECT_SEQUENCE_CONTEXT_UNCONFIRMED'};
}
