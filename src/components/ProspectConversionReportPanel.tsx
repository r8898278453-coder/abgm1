import React,{useEffect,useRef,useState} from 'react';
import {apiRequest,getStoredToken} from '../services/authService';
import {CONVERSION_ACTIVITY_LABELS,CONVERSION_REVIEW_LABELS,validateProspectConversionView,prospectConversionCsv,type ProspectConversionView} from '../../shared/prospectConversionReportView';
import {formatPlatformDateTime} from '../../shared/platformTime';
export const ProspectConversionReportPanel:React.FC<{companyId:string;date:string}>=p=><ReportPanel key={JSON.stringify([p.companyId,p.date])} {...p}/>;
const ReportPanel:React.FC<{companyId:string;date:string}>=({companyId,date})=>{
 const [report,setReport]=useState<ProspectConversionView|null>(null),[loading,setLoading]=useState(false),[error,setError]=useState('');
 const request=useRef<AbortController|null>(null),session=useRef<ReturnType<typeof getStoredToken>|undefined>(undefined);
 useEffect(()=>()=>request.current?.abort(),[]);
 async function load(){
  request.current?.abort();setReport(null);setError('');session.current=undefined;if(!date)return;
  const controller=new AbortController(),token=getStoredToken();request.current=controller;setLoading(true);
  try{
   const raw=await apiRequest<unknown>(`/api/companies/${encodeURIComponent(companyId)}/sales/discovery/conversion-report?date=${encodeURIComponent(date)}`,{signal:controller.signal});
   if(controller.signal.aborted||request.current!==controller)return;
   if(token!==getStoredToken())throw Error('Session changed');
   const view=validateProspectConversionView(raw,companyId,date);session.current=token;setReport(view);
  }catch{if(!controller.signal.aborted&&request.current===controller)setError('Conversion report unavailable. Refresh after the connection recovers.');}
  finally{if(!controller.signal.aborted&&request.current===controller)setLoading(false);}
 }
 function download(){if(!report||session.current!==getStoredToken()){setReport(null);setError('Session changed. Reload the conversion report.');return;}
  const url=URL.createObjectURL(new Blob([prospectConversionCsv(report)],{type:'text/csv;charset=utf-8'}));
  try{const link=document.createElement('a');link.href=url;link.download=`prospect-conversion-${date}-IST.csv`;link.click();}finally{setTimeout(()=>URL.revokeObjectURL(url),1000);}
 }
 const current=report&&session.current===getStoredToken()?report:null;
 const reasonList=(rows:{reason:string;count:number}[])=>rows.length?<dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">{rows.map(r=><div key={r.reason}><dt className="break-all">{r.reason.replaceAll('_',' ')}</dt><dd className="font-semibold">{r.count}</dd></div>)}</dl>:<p className="text-sm text-slate-500">No recorded reasons in this scope.</p>;
 return <section aria-label="Discovery and conversion report" className="rounded border p-3 space-y-3 min-w-0 break-words">
  <h3 className="font-semibold">Discovery and conversion report</h3>
  <p className="text-sm text-slate-500">Selected date: {date||'Not selected'} (IST). This companion report is not a frozen snapshot or a conversion funnel.</p>
  <button className="text-indigo-600 text-sm" disabled={loading||!date} onClick={()=>void load()}>Load conversion report</button>
  {loading&&<p role="status">Loading conversion report…</p>}{error&&<p role="alert">{error}</p>}
  {current&&<>
   <p className="text-sm">{current.dayComplete?'Closed IST day':'Current IST day is incomplete'}. Observed at {formatPlatformDateTime(current.checkedAtMs)}.</p>
   <button className="text-indigo-600 text-sm" onClick={download}>Download conversion CSV</button>
   <h4 className="font-semibold">Recorded activity for {date}</h4>
   <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">{Object.entries(CONVERSION_ACTIVITY_LABELS).map(([k,label])=><div key={k}><dt>{label}</dt><dd className="font-bold">{current.activity[k as keyof typeof CONVERSION_ACTIVITY_LABELS]}</dd></div>)}</dl>
   <p className="text-sm text-slate-500">Company names are source declarations. Replies, booking revisions and won records are client-wide, not attributed to discovery. Job transitions may overlap; won records do not establish revenue.</p>
   <h4 className="font-semibold">Recorded stop and block reasons for {date}</h4>{reasonList(current.activity.recordedStopAndBlockReasons)}
   <h4 className="font-semibold">Current review readiness (all dates)</h4>
   {current.currentReview.status==='AVAILABLE'?<><dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">{Object.entries(CONVERSION_REVIEW_LABELS).map(([k,label])=><div key={k}><dt>{label}</dt><dd className="font-bold">{current.currentReview.status==='AVAILABLE'?current.currentReview[k as keyof typeof CONVERSION_REVIEW_LABELS]:null}</dd></div>)}</dl>{reasonList(current.currentReview.reasons)}</>:<p role="status">Current review readiness unavailable: review capacity exceeded.</p>}
   <h4 className="font-semibold">Current discovery failure reasons (all dates)</h4>{reasonList(current.currentDiscoveryFailureReasons)}
   <p className="text-sm text-slate-500">Actual outreach-eligible contacts, source-attributed conversions and verified revenue: unavailable. Review readiness does not authorize a send.</p>
  </>}
 </section>;
};
