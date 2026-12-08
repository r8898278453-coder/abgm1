import React,{useEffect,useRef,useState} from 'react';
import {apiRequest,ApiRequestError,getStoredToken,getStoredUser} from '../services/authService';
import {messageRequestKey} from '../services/messageRequestKeys';
import {enrollWorkflowInput} from '../../shared/salesWorkflows';

type Props={companyId:string;leadId:string;workflowId:string;workflowVersion:string;evidence:string;disabled:boolean;onChanged:()=>void};
type Source={sourceId:string;revoked:boolean;authorizedUntilMs:number};
type Observation={observationKey:string;companyName:string;freshness:string;expiresAtMs:number};
type Binding={sourceId:string;observationKey:string;reviewFingerprint:string};
const id=/^[A-Za-z0-9_-]{1,64}$/,hash=/^[a-f0-9]{64}$/;
const validId=(x:unknown):x is string=>typeof x==='string'&&id.test(x);
const validHash=(x:unknown):x is string=>typeof x==='string'&&hash.test(x);
const code=(x:unknown)=>typeof x==='string'&&/^[A-Z][A-Z0-9_]{0,79}$/.test(x)?x.toLowerCase().replaceAll('_',' '):'unconfirmed context';
export const ProspectEmailEnrollmentPanel:React.FC<Props>=(p)=>{
 const {companyId,leadId,workflowId,workflowVersion}=p;
 const base='/api/companies/'+encodeURIComponent(companyId)+'/sales',sourcesPath=base+'/discovery/sources';
 const [sources,setSources]=useState<Source[]>([]),[sourceId,setSourceId]=useState(''),[records,setRecords]=useState<Observation[]>([]),[observation,setObservation]=useState('');
 const [cursor,setCursor]=useState<string|null>(null),[binding,setBinding]=useState<Binding|null>(null),[blocked,setBlocked]=useState<string|null>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [confirmed,setConfirmed]=useState(false),[admitted,setAdmitted]=useState(false);
 const mounted=useRef(true),locked=useRef(false),controller=useRef<AbortController|null>(null);
 const actor=getStoredUser()?.id,token=getStoredToken();
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;controller.current?.abort();};},[]);
 const current=()=>mounted.current&&actor===getStoredUser()?.id&&token===getStoredToken();
 const scope=(r:any)=>{if(r?.success!==true||r.companyId!==companyId)throw Error('Scope unconfirmed');return r;};
 const invalidate=()=>{setBinding(null);setBlocked(null);setConfirmed(false);};
 const run=async(work:(signal:AbortSignal)=>Promise<void>)=>{
  if(locked.current||p.disabled||admitted||!current()||!actor||!token)return;
  locked.current=true;setBusy(true);setError('');setNotice('');const c=new AbortController();controller.current=c;
  try{await work(c.signal);}catch(e){if(current()&&!c.signal.aborted){invalidate();setError('Request unconfirmed: '+(e instanceof ApiRequestError?code(e.message):'reload saved state')+'. No send confirmed.');}}
  finally{locked.current=false;if(current()&&!c.signal.aborted)setBusy(false);}
 };
 const loadSources=()=>void run(async signal=>{
  invalidate();setSources([]);setSourceId('');setRecords([]);setObservation('');setCursor(null);
  const r=scope(await apiRequest<any>(sourcesPath,{signal}));
  if(!Array.isArray(r.sources)||r.sources.length>10||r.sources.some((s:any)=>s.companyId!==companyId||!validId(s.sourceId)||typeof s.revoked!=='boolean'||!Number.isSafeInteger(s.authorizedUntilMs)))throw Error('Invalid sources');
  if(current()&&!signal.aborted)setSources(r.sources.filter((s:Source)=>!s.revoked&&s.authorizedUntilMs>Date.now()).map((s:Source)=>({sourceId:s.sourceId,revoked:s.revoked,authorizedUntilMs:s.authorizedUntilMs})));
 });
 const loadRecords=(next=false)=>void run(async signal=>{
  invalidate();setObservation('');
  if(!validId(sourceId)||!sources.some(s=>s.sourceId===sourceId))return;
  if(!next){setRecords([]);setCursor(null);}
  const r=scope(await apiRequest<any>(sourcesPath+'/'+encodeURIComponent(sourceId)+'/observations'+(next&&cursor?'?before='+encodeURIComponent(cursor):''),{signal}));
  if(!Array.isArray(r.records)||r.records.length>25||r.records.some((o:any)=>!validHash(o.observationKey)||typeof o.companyName!=='string'||o.companyName.length>300||typeof o.freshness!=='string'||!Number.isSafeInteger(o.expiresAtMs)||o.outreachEligible!==false||o.marketingConsent!==false||o.mailboxVerified!==false)||r.nextBefore!==null&&!validHash(r.nextBefore))throw Error('Invalid observations');
  if(current()&&!signal.aborted){setRecords(r.records.map((o:Observation)=>({observationKey:o.observationKey,companyName:o.companyName,freshness:o.freshness,expiresAtMs:o.expiresAtMs})));setCursor(r.nextBefore);}
 });
 const selected=records.find(o=>o.observationKey===observation);
 const check=()=>void run(async signal=>{
  invalidate();if(!selected||selected.freshness!=='FRESH'||selected.expiresAtMs<=Date.now())return;
  const r=scope(await apiRequest<any>(sourcesPath+'/'+encodeURIComponent(sourceId)+'/observations/'+encodeURIComponent(observation)+'/company-evidence/leads/'+encodeURIComponent(leadId)+'/sequence-review',{signal}));
  if(r.leadId!==leadId||r.reviewOnly!==true||r.outreachEligible!==false||typeof r.readyForWorkflowReview!=='boolean'||!Number.isSafeInteger(r.checkedAtMs))throw Error('Review scope unconfirmed');
  if(!current()||signal.aborted)return;
  if(!r.readyForWorkflowReview){if(r.binding!==null)throw Error('Invalid blocked binding');setBlocked(code(r.blocked));return;}
  if(r.blocked!==null||r.binding?.sourceId!==sourceId||r.binding?.observationKey!==observation||!validHash(r.binding.reviewFingerprint))throw Error('Invalid review binding');
  setBinding({sourceId,observationKey:observation,reviewFingerprint:r.binding.reviewFingerprint});setNotice('Current evidence supports internal email review only. No send authorized.');
 });
 const exact=binding?.sourceId===sourceId&&binding?.observationKey===observation&&!!selected&&selected.expiresAtMs>Date.now();
 const enroll=()=>void run(async signal=>{
  if(!binding||!exact||!confirmed||p.evidence.trim().length<10)return;
  const input={workflowId,workflowVersion,leadId,evidence:p.evidence.trim(),prospectEmail:binding};
  const identity=await messageRequestKey('workflow-enroll:'+actor+':'+companyId,input);
  if(!current()||signal.aborted)return;
  const body=enrollWorkflowInput.parse({...input,requestKey:identity.key});
  const r=scope(await apiRequest<any>(base+'/workflow-enrollments',{method:'POST',signal,body:JSON.stringify(body)}));
  if(!/^swe_[a-f0-9]{32}$/.test(r.id)||!['ACTIVE','WAITING_REVIEW','WAITING_SEND','COMPLETED','EXITED'].includes(r.state)||typeof r.reused!=='boolean')throw Error('Enrollment acknowledgement unconfirmed');
  if(current()&&!signal.aborted){setAdmitted(true);setNotice('Saved email review enrollment confirmed. No email sent.');p.onChanged();}
 });
 const disabled=p.disabled||busy||admitted;
 return <section aria-label="Prospect email enrollment" className="border rounded-lg p-3 space-y-2 min-w-0">
 <h4 className="font-semibold">Enroll prospect for email review</h4><p className="text-xs">Choose a saved authorized source and observation. The server checks company evidence, marketing consent, mailbox proof, current permissions and exclusions. An observation alone never permits outreach.</p>
 {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
 <button type="button" disabled={disabled} onClick={loadSources}>Load authorized discovery sources</button>
 <label className="block">Discovery source<select className="block w-full" value={sourceId} disabled={disabled} onChange={e=>{setSourceId(e.target.value);setRecords([]);setObservation('');setCursor(null);invalidate();}}><option value="">Select source</option>{sources.map(s=><option key={s.sourceId} value={s.sourceId}>{s.sourceId}</option>)}</select></label>
 <button type="button" disabled={disabled||!sourceId} onClick={()=>loadRecords()}>Load saved observations</button>
 {cursor&&<button type="button" disabled={disabled} onClick={()=>loadRecords(true)}>Older observations</button>}
 <label className="block">Company observation<select className="block w-full" value={observation} disabled={disabled} onChange={e=>{setObservation(e.target.value);invalidate();}}><option value="">Select observation</option>{records.map(o=><option key={o.observationKey} value={o.observationKey} disabled={o.freshness!=='FRESH'||o.expiresAtMs<=Date.now()}>{o.companyName} — {o.freshness}</option>)}</select></label>
 <button type="button" disabled={disabled||!selected||selected.freshness!=='FRESH'} onClick={check}>Check current prospect evidence</button>
 {blocked&&<p role="status">Review blocked: {blocked}.</p>}
 {binding&&exact&&<label className="block"><input type="checkbox" checked={confirmed} disabled={disabled} onChange={e=>setConfirmed(e.target.checked)}/> Confirm internal email review enrollment only</label>}
 <button type="button" disabled={disabled||!exact||!confirmed||p.evidence.trim().length<10} onClick={enroll}>Enroll selected lead for email review</button>
 </section>;
};
