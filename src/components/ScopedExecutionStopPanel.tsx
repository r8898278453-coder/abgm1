import React,{useEffect,useRef,useState} from 'react';
import {apiRequest,getStoredToken} from '../services/authService';
import {EXECUTION_CHANNELS,executionStopState,type ExecutionStopState,type ExecutionChannel} from '../../shared/scopedExecutionStop';
export const ScopedExecutionStopPanel:React.FC<{agencyId:string;companyId:string}>=({agencyId,companyId})=>{
 const [scope,setScope]=useState<'agency'|'client'>('agency'),[saved,setSaved]=useState<ExecutionStopState|null>(null),[paused,setPaused]=useState(false),[channels,setChannels]=useState<ExecutionChannel[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const epoch=useRef(0),locked=useRef(false),controller=useRef<AbortController|null>(null);
 const id=scope==='agency'?agencyId:companyId,path=(scope==='agency'?'/api/agencies/':'/api/companies/')+encodeURIComponent(id)+'/execution-stop';
 useEffect(()=>{epoch.current++;setSaved(null);setError('');setNotice('');setBusy(false);locked.current=false;return()=>{epoch.current++;controller.current?.abort();};},[agencyId,companyId,scope]);
 const run=async(write:boolean)=>{
  if(locked.current||write&&!saved)return;locked.current=true;setBusy(true);setError('');setNotice('');
  const seq=epoch.current,token=getStoredToken(),c=new AbortController();controller.current=c;
  const current=()=>seq===epoch.current&&token===getStoredToken()&&!c.signal.aborted;
  try{
   const r=await apiRequest<any>(path,{signal:c.signal,...(write?{method:'PUT',body:JSON.stringify({expectedVersion:saved!.version,paused,channels})}:{})});
   if(r?.success!==true||r[scope==='agency'?'agencyId':'companyId']!==id)throw Error('Scope unconfirmed');
   const result=executionStopState.parse(r.stop);
   if(write&&(result.version!==String(BigInt(saved!.version)+1n)||result.paused!==paused||JSON.stringify([...result.channels].sort())!==JSON.stringify([...channels].sort())))throw Error('Save unconfirmed');
   if(current()){setSaved(result);setPaused(result.paused);setChannels(result.channels);if(write)setNotice('Saved stop controls confirmed. Existing in-flight provider attempts may still settle.');}
  }catch{if(current()){setSaved(null);setError('Execution controls unavailable or changed. Reload saved controls before retrying.');}}
  finally{if(current()){locked.current=false;setBusy(false);}}
 };
 return <section className="border rounded-lg p-3 space-y-2" aria-label="Scoped execution stops">
  <h3 className="font-bold">Agency and client execution stops</h3><p className="text-xs">Pause new sends and publishing at the selected scope. Channel pauses combine with agency, client, global and existing publication controls. Resuming a scope does not override another stop or retry uncertain deliveries.</p>
  <label>Stop scope<select value={scope} disabled={busy} onChange={e=>{setSaved(null);setScope(e.target.value==='agency'?'agency':'client');}}><option value="agency">Entire agency</option><option value="client">Selected client</option></select></label>
  <button type="button" disabled={busy} onClick={()=>void run(false)}>Load execution stops</button>
  {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
  {saved&&<><label className="block"><input type="checkbox" checked={paused} disabled={busy} onChange={e=>setPaused(e.target.checked)}/> Pause all new sends and publishing at this scope</label>
  {EXECUTION_CHANNELS.map(channel=><label key={channel} className="block"><input type="checkbox" checked={channels.includes(channel)} disabled={busy} onChange={e=>setChannels(previous=>e.target.checked?[...previous,channel]:previous.filter(c=>c!==channel))}/> Pause {channel}</label>)}
  <button type="button" disabled={busy} onClick={()=>void run(true)}>Save execution stops</button></>}
 </section>;
};
