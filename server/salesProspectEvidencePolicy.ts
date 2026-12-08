import {createHash,randomBytes,timingSafeEqual} from 'node:crypto';
export class ProspectEvidenceError extends Error{constructor(public status:number,public code:string){super(code);}}
export const EVIDENCE_LIMITS={retained:1000,challenges:1000,challengeMs:24*60*60_000,mailboxMs:30*86400000,reviewMs:90*86400000,consentMs:90*86400000} as const;
export const prospectEvidenceEnabled=()=>process.env.ENABLE_SALES_PROSPECT_EVIDENCE==='true';
export const PURPOSE='MARKETING_FOLLOWUP' as const;
const fail=(code='PROSPECT_EVIDENCE_INVALID',status=400):never=>{throw new ProspectEvidenceError(status,code);};
export const evidenceHash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const validKey=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export const validId=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(v);
const object=(v:unknown,keys:string[])=>{if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).length!==keys.length||keys.some(k=>!Object.hasOwn(v,k)))return fail();return v as Record<string,unknown>;};
const text=(v:unknown,max=500)=>{if(typeof v!=='string'||v.trim()!==v||v.length<3||v.length>max||/[\u0000-\u001f\u007f]/.test(v))return fail();return v;};
const revision=(v:unknown)=>{if(typeof v!=='string'||!/^(0|[1-9][0-9]{0,14})$/.test(v)||BigInt(v)>=999999999999999n)return fail();return v;};
export function safeTime(v:unknown){if(typeof v!=='number'||!Number.isSafeInteger(v)||v<=0||v>8640000000000000-366*86400000)return fail('PROSPECT_EVIDENCE_TIME_INVALID');return v;}
function window(observed:unknown,expires:unknown,now:number,max:number){safeTime(now);const observedAtMs=safeTime(observed),expiresAtMs=safeTime(expires);if(observedAtMs>now||expiresAtMs<=now||expiresAtMs-observedAtMs>max)return fail('PROSPECT_EVIDENCE_TIME_INVALID');return{observedAtMs,expiresAtMs};}
export function parseCompanyReview(body:unknown,now:number){const b=object(body,['expectedRevision','requestKey','leadId','method','reference','observedAtMs','expiresAtMs']);if(!validKey(b.requestKey)||!validId(b.leadId)||b.method!=='REGISTRY_RECORD_REVIEWED'&&b.method!=='CLIENT_CONFIRMATION_REVIEWED')return fail();return{expectedRevision:revision(b.expectedRevision),requestKey:b.requestKey,leadId:b.leadId,method:b.method,reference:text(b.reference),...window(b.observedAtMs,b.expiresAtMs,now,EVIDENCE_LIMITS.reviewMs)};}
export function parseConsent(body:unknown,now:number){const b=object(body,['expectedRevision','requestKey','permissionVersion','purpose','reference','observedAtMs','expiresAtMs']);if(!validKey(b.requestKey)||b.purpose!==PURPOSE)return fail();const permissionVersion=revision(b.permissionVersion);if(permissionVersion==='0')return fail();return{expectedRevision:revision(b.expectedRevision),requestKey:b.requestKey,permissionVersion,purpose:PURPOSE,reference:text(b.reference),...window(b.observedAtMs,b.expiresAtMs,now,EVIDENCE_LIMITS.consentMs)};}
export function parseChallenge(body:unknown){const b=object(body,['requestKey','purpose','permissionVersion']);if(!validKey(b.requestKey)||b.purpose!==PURPOSE)return fail();const permissionVersion=revision(b.permissionVersion);if(permissionVersion==='0')return fail();return{requestKey:b.requestKey,purpose:PURPOSE,permissionVersion};}
export function parseChallengeConfirmation(body:unknown){const b=object(body,['replyMessageId']);if(!validKey(b.replyMessageId))return fail();return{replyMessageId:b.replyMessageId};}
export function parseEvidenceRevocation(body:unknown){const b=object(body,['requestKey','expectedRevision','reason']);if(!validKey(b.requestKey))return fail();return{requestKey:b.requestKey,expectedRevision:revision(b.expectedRevision),reason:text(b.reason)};}
export function newMailboxToken(){return randomBytes(32).toString('hex');}
const marker='ABGM1-VERIFY ';
export function mailboxChallengeLine(token:string){if(!validKey(token))return fail();return marker+token;}
export function mailboxTokenHash(company:string,lead:string,contactHash:string,challenge:string,token:string){if(!validId(company)||!validId(lead)||![contactHash,challenge,token].every(validKey))return fail();return evidenceHash(['mailbox-confirmation-v1',company,lead,contactHash,PURPOSE,challenge,token]);}
function tokenEqual(a:string,b:string){return validKey(a)&&validKey(b)&&timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));}
export type MailboxChallenge={companyId:string;leadId:string;contactHash:string;id:string;purpose:typeof PURPOSE;permissionVersion:string;issuedAtMs:number;expiresAtMs:number;tokenHash:string;consumedAtMs:number|null};
export function mailboxReplyProof(challenge:MailboxChallenge,reply:{companyId:string;leadId:string;contactHash:string;verifiedReply:boolean;optOut:boolean;textAvailable:boolean;truncated:boolean;occurredAtMs:number;body:string;outboundBody:string;outboundAtMs:number;accepted:boolean},current:{now:number;permissionVersion:string;allowed:boolean;suppressed:boolean}){
 const now=safeTime(current.now);safeTime(challenge.issuedAtMs);safeTime(challenge.expiresAtMs);
 if(challenge.purpose!==PURPOSE||challenge.expiresAtMs-challenge.issuedAtMs!==EVIDENCE_LIMITS.challengeMs||challenge.consumedAtMs!==null||now>=challenge.expiresAtMs||now<challenge.issuedAtMs||!current.allowed||current.suppressed||current.permissionVersion!==challenge.permissionVersion)return false;
 if(reply.companyId!==challenge.companyId||reply.leadId!==challenge.leadId||reply.contactHash!==challenge.contactHash||!reply.verifiedReply||reply.optOut||!reply.textAvailable||reply.truncated||!reply.accepted||!Number.isSafeInteger(reply.occurredAtMs)||!Number.isSafeInteger(reply.outboundAtMs)||reply.outboundAtMs<challenge.issuedAtMs||reply.occurredAtMs<reply.outboundAtMs||reply.occurredAtMs>now||reply.occurredAtMs>=challenge.expiresAtMs||typeof reply.body!=='string'||typeof reply.outboundBody!=='string'||reply.body.length>8000||reply.outboundBody.length>16000)return false;
 const match=/^ABGM1-VERIFY ([a-f0-9]{64})$/.exec(reply.body.trim());if(!match||!reply.outboundBody.split(/\r?\n/).some(line=>line.trim()===mailboxChallengeLine(match[1])))return false;
 return tokenEqual(mailboxTokenHash(challenge.companyId,challenge.leadId,challenge.contactHash,challenge.id,match[1]),challenge.tokenHash);
}
export function evidenceState(value:{expiresAtMs:number;revoked:boolean;bindingCurrent:boolean}|null,now:number){safeTime(now);if(!value)return'MISSING';if(value.revoked)return'REVOKED';if(!value.bindingCurrent)return'CHANGED';return safeTime(value.expiresAtMs)<=now?'EXPIRED':'CURRENT';}
