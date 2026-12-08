import React,{useEffect,useRef,useState} from 'react';
import {apiRequest,ApiRequestError,getStoredToken,getStoredUser} from '../services/authService';
import {messageRequestKey} from '../services/messageRequestKeys';
import {salesEmailReadiness,salesEmailCommand} from '../../shared/tenantSalesEmail';
import {formatPlatformDateTime} from '../../shared/platformTime';

type Props={companyId:string;leadId:string;taskId:string;enrollmentId:string;taskVersion:string;enrollmentVersion:string;pending:boolean;disabled:boolean;onChanged:()=>void};
type Review={taskVersion:string;enrollmentVersion:string;draft:ReturnType<typeof salesEmailCommand.parse>;reviewFingerprint:string};
type Approval={reviewFingerprint:string;state:string;reason:string|null;dispatchState:string;expiresAtMs:number};
type Job={status:string;jobId:string;dispatchState?:string;boundaryPendingSettlement?:boolean};
const hex=/^[a-f0-9]{64}$/;
const jobStates=['QUEUED','RUNNING','RETRY_WAIT','SUCCEEDED','FAILED','CANCELLED'];
const reasonLabel=(reason:unknown)=>typeof reason==='string'&&/^[A-Z][A-Z0-9_]{0,79}$/.test(reason)?reason.replaceAll('_',' ').toLowerCase():'context unavailable';
const missing=(e:unknown,code:string)=>e instanceof ApiRequestError&&e.status===404&&e.message===code;

/** Only explicit operator actions admit work. All receipts remain historical, not delivery confirmation. */
export const ProspectEmailReviewPanel:React.FC<Props>=(p)=>{
 const {companyId,leadId,taskId,enrollmentId,taskVersion,enrollmentVersion}=p;
 const base='/api/companies/'+encodeURIComponent(companyId)+'/sales',path=base+'/discovery/workflow-tasks/'+encodeURIComponent(taskId),record=path+'/email-approval-record';
 const [ready,setReady]=useState<ReturnType<typeof salesEmailReadiness.parse>|null>(null);
 const [subject,setSubject]=useState(''),[text,setText]=useState(''),[review,setReview]=useState<Review|null>(null);
 const [approval,setApproval]=useState<Approval|null>(null),[prep,setPrep]=useState<Job|null>(null),[send,setSend]=useState<Job|null>(null);
 const [busy,setBusy]=useState(false),[loaded,setLoaded]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [confirm,setConfirm]=useState(false);
 const active=useRef(true),lock=useRef(false),controller=useRef<AbortController|null>(null);
 useEffect(()=>{active.current=true;return()=>{active.current=false;controller.current?.abort();};},[]);
 const token=getStoredToken(),actor=getStoredUser()?.id;
 const current=()=>active.current&&token===getStoredToken()&&actor===getStoredUser()?.id;
 const scope=(r:any)=>{if(!r||r.success!==true||r.companyId!==companyId||r.taskId!==taskId||r.enrollmentId!==enrollmentId)throw Error('Unconfirmed scope');return r;};
 const request=async(url:string,signal:AbortSignal,body?:unknown)=>scope(await apiRequest<any>(url,{signal,...(body===undefined?{}:{method:'POST',body:JSON.stringify(body)})}));
 const readApproval=(r:any):Approval=>{
  if(!hex.test(r.reviewFingerprint)||!['CHANGED','REVOKED','EXPIRED','PENDING_REVALIDATION','REVIEW_CURRENT','BLOCKED'].includes(r.state)||!['NO_INTENT','IN_PROGRESS','UNKNOWN','API_ACCEPTED','PAUSED','REJECTED','CONFLICT'].includes(r.dispatchState)||!Number.isSafeInteger(r.expiresAtMs)||r.reviewOnly!==true||r.sendAuthorized!==false)throw Error('Approval state unconfirmed');
  return {reviewFingerprint:r.reviewFingerprint,state:r.state,reason:r.reason,dispatchState:r.dispatchState,expiresAtMs:r.expiresAtMs};
 };
 const readJob=(r:any,kind:'prepare'|'send'):Job=>{
  if(!new RegExp('^'+(kind==='prepare'?'pep_':'pes_')+'[a-f0-9]{32}$').test(r.jobId)||!jobStates.includes(r.status)||r.queueAdmitted!==true||kind==='prepare'&&(r.reviewOnly!==true||r.sendAuthorized!==false||r.quotaReserved!==false)||kind==='send'&&r.deliveryConfirmed!==false)throw Error('Job state unconfirmed');
  return{jobId:r.jobId,status:r.status,dispatchState:r.dispatchState,boundaryPendingSettlement:r.boundaryPendingSettlement===true};
 };
 const optional=async<T,>(work:()=>Promise<T>,code:string)=>{try{return await work();}catch(e){if(missing(e,code))return null;throw e;}};
 const refresh=async(signal:AbortSignal)=>{
  const saved=await optional(async()=>readApproval(await request(record,signal)),'PROSPECT_APPROVAL_NOT_FOUND');
  const prepared=saved?await optional(async()=>readJob(await request(record+'/prepare',signal),'prepare'),'PROSPECT_PREPARATION_NOT_FOUND'):null;
  const sent=saved?await optional(async()=>readJob(await request(record+'/send',signal),'send'),'PROSPECT_SEND_NOT_FOUND'):null;
  const r=await apiRequest<any>(base+'/leads/'+encodeURIComponent(leadId)+'/email-readiness',{signal});
  if(r?.success!==true||r.companyId!==companyId)throw Error('Readiness scope unconfirmed');
  const readiness=salesEmailReadiness.parse(r.email);
  if(!current()||signal.aborted)return;
  setApproval(saved);setPrep(prepared);setSend(sent);setReady(readiness);setLoaded(true);
  setConfirm(false);
 };
 const run=async(work:(signal:AbortSignal)=>Promise<void>,requiresLoaded=true)=>{
  if(lock.current||!current()||!actor||!token||requiresLoaded&&(!loaded||p.disabled))return;
  lock.current=true;setBusy(true);setError('');setNotice('');const c=new AbortController();controller.current=c;
  try{await work(c.signal);}catch(e){if(current()&&!c.signal.aborted){setLoaded(false);setConfirm(false);setError(e instanceof ApiRequestError?'Request not confirmed: '+reasonLabel(e.message)+'. Reload saved state before retrying.':'Request unconfirmed. Reload saved state before retrying.');}}
  finally{lock.current=false;if(current()&&!c.signal.aborted)setBusy(false);}
 };
 const editable=loaded&&!busy&&!p.disabled&&p.pending&&!send&&ready?.enabled===true&&ready.blocked===null&&!!ready.sender&&!!ready.recipient;
 const invalidate=()=>{setReview(null);setConfirm(false);};
 const draftReview=()=>void run(async signal=>{
  if(!editable||!ready?.sender||!ready.recipient)return;
  const draft={recipient:ready.recipient,senderCheckedAtMs:ready.sender.checkedAtMs,subject:subject.trim(),text:text.trim()};
  const identity=await messageRequestKey('prospect-email:'+actor+':'+companyId+':'+taskId,{taskVersion,enrollmentVersion,...draft});
  if(!current()||signal.aborted)return;
  const input={taskVersion,enrollmentVersion,draft:salesEmailCommand.parse({...draft,requestKey:identity.key})};
  const r=await request(path+'/email-draft-review',signal,input);
  if(r.taskVersion!==taskVersion||r.enrollmentVersion!==enrollmentVersion||!hex.test(r.reviewFingerprint)||r.reviewOnly!==true||r.approvalRecorded!==false||r.sendAuthorized!==false||r.quotaReserved!==false)throw Error('Review unconfirmed');
  if(!current()||signal.aborted)return;
  setReview({...input,reviewFingerprint:r.reviewFingerprint});setConfirm(false);setNotice('Exact draft reviewed. No message sent.');
 });
 const exact=!!review&&review.taskVersion===taskVersion&&review.enrollmentVersion===enrollmentVersion&&review.draft.subject===subject.trim()&&review.draft.text===text.trim()&&review.draft.recipient===ready?.recipient&&review.draft.senderCheckedAtMs===ready?.sender?.checkedAtMs;
 const bound=exact&&approval?.state==='REVIEW_CURRENT'&&approval.dispatchState==='NO_INTENT'&&approval.reviewFingerprint===review?.reviewFingerprint;
 const save=()=>void run(async signal=>{
  if(!editable||!exact||!review||approval)return;
  const r=await request(record,signal,review);
  if(r.reviewFingerprint!==review.reviewFingerprint||r.taskVersion!==taskVersion||r.enrollmentVersion!==enrollmentVersion||r.approvalRecorded!==true||r.sendAuthorized!==false||r.queueAdmitted!==false||r.quotaReserved!==false)throw Error('Approval unconfirmed');
  await refresh(signal);if(current()&&!signal.aborted)setNotice('Approval recorded. No message sent.');
 });
 const prepare=()=>void run(async signal=>{
  if(!editable||!bound||!approval||prep)return;
  readJob(await request(record+'/prepare',signal,{reviewFingerprint:approval.reviewFingerprint}),'prepare');
  await refresh(signal);if(current()&&!signal.aborted)setNotice('Preparation admitted. No message sent.');
 });
 const admit=()=>void run(async signal=>{
  if(!editable||!bound||!approval||prep?.status!=='SUCCEEDED'||send||!confirm)return;
  readJob(await request(record+'/send',signal,{reviewFingerprint:approval.reviewFingerprint}),'send');
  await refresh(signal);if(current()&&!signal.aborted){setNotice('Single-send job admitted. Delivery is not confirmed.');p.onChanged();}
 });
 const revoke=()=>void run(async signal=>{
  if(!approval||!p.pending||!['REVIEW_CURRENT','BLOCKED','EXPIRED','PENDING_REVALIDATION'].includes(approval.state))return;
  const r=await request(record+'/revoke',signal,{reviewFingerprint:approval.reviewFingerprint});
  if(r.state!=='REVOKED'||r.reviewFingerprint!==approval.reviewFingerprint)throw Error('Revocation unconfirmed');
  if(current()&&!signal.aborted){setApproval(readApproval(r));setReview(null);setConfirm(false);setNotice('Approval revoked. An already-started attempt still requires reconciliation.');p.onChanged();}
 });
 return <section className="border rounded-lg p-3 space-y-2 min-w-0 break-words" aria-label="Prospect email approval">
  <h4 className="font-semibold">Prospect email review</h4>
  <p className="text-xs">Review exact content, record approval, prepare and separately admit one send. No automatic next message. Provider acceptance is not delivery.</p>
  {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
  <button type="button" disabled={busy} onClick={()=>void run(refresh,false)}>Load saved email status</button>
  {loaded&&<><p>Recipient: {ready?.recipient||'Unavailable'}</p><p>Sender domain: {ready?.sender?.domain||'Not currently verified'}</p>
  {ready?.blocked&&<p>Blocked: {reasonLabel(ready.blocked)}</p>}
  {approval&&<p>Approval: {reasonLabel(approval.state)}; expires {formatPlatformDateTime(approval.expiresAtMs)}. Dispatch: {reasonLabel(approval.dispatchState)}.{approval.reason?' '+reasonLabel(approval.reason):''}</p>}
  {prep&&<p>Preparation: {reasonLabel(prep.status)}</p>}{send&&<p>Single-send job: {reasonLabel(send.status)}. {send.dispatchState?'Dispatch: '+reasonLabel(send.dispatchState)+'. ':''}{send.boundaryPendingSettlement?'Attempt boundary recorded; reconcile saved outcome. ':''}Delivery not confirmed.</p>}
  {p.pending&&!send&&<><label className="block">Exact email subject<input className="block w-full" maxLength={160} value={subject} disabled={!editable} onChange={e=>{setSubject(e.target.value);invalidate();}}/></label>
  <label className="block">Exact email text<textarea className="block w-full" maxLength={4000} value={text} disabled={!editable} onChange={e=>{setText(e.target.value);invalidate();}}/></label>
  <button type="button" disabled={!editable||!subject.trim()||!text.trim()} onClick={draftReview}>Review exact email draft</button>
  {exact&&<p role="status">Current draft reviewed{bound?' and matches saved approval':''}.</p>}
  {approval&&!bound&&<p className="text-xs">To continue a saved approval, re-enter the exact approved draft and review it again. A different draft cannot reuse this approval.</p>}
  <button type="button" disabled={!editable||!exact||!!approval} onClick={save}>Record email approval</button>
  <button type="button" disabled={!editable||!bound||!!prep} onClick={prepare}>Queue preparation</button>
  {prep?.status==='SUCCEEDED'&&<label className="block"><input type="checkbox" checked={confirm} disabled={!editable||!bound} onChange={e=>setConfirm(e.target.checked)}/> Confirm one send of this exact approved email</label>}
  <button type="button" disabled={!editable||!bound||prep?.status!=='SUCCEEDED'||!confirm} onClick={admit}>Admit single email send</button></>}
  {approval&&p.pending&&['REVIEW_CURRENT','BLOCKED','EXPIRED','PENDING_REVALIDATION'].includes(approval.state)&&<button type="button" disabled={busy||p.disabled} onClick={revoke}>Revoke saved email approval</button>}</>}
 </section>;
}
