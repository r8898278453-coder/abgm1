import {DISCOVERY_LIMITS,DiscoveryError,discoverySchedulingEnabled,discoveryScheduleKey,validDiscoverySourceId} from './jsonFeedDiscoveryPolicy';
export type DiscoveryDue={companyId:string;sourceId:string;actorId:string;revision:number;dueAtMs:number};
export type DiscoveryScheduleCursor=Pick<DiscoveryDue,'companyId'|'sourceId'|'dueAtMs'>;
export type DiscoveryScheduleSummary={admitted:number;reused:number;blocked:number;failed:number;examined:number;enabled:boolean};
export function discoveryDueRow(row:any):DiscoveryDue{
 const companyId=row?.company_id,sourceId=row?.source_id,actorId=row?.actor_id,revision=Number(row?.revision),dueAtMs=Number(row?.next_allowed_at_ms);
 if(typeof companyId!=='string'||!companyId||companyId.length>64||!validDiscoverySourceId(sourceId)||typeof actorId!=='string'||!actorId||actorId.length>64||row.revision==null||row.next_allowed_at_ms==null||!Number.isSafeInteger(revision)||revision<1||!Number.isSafeInteger(dueAtMs)||dueAtMs<0)throw new DiscoveryError(503,'DISCOVERY_DUE_ROW_INVALID');
 return{companyId,sourceId,actorId,revision,dueAtMs};
}
// No external I/O in the scheduler contract: list due rows and call the existing queue admission owner.
export async function runDiscoverySchedule(deps:{list:(cursor?:DiscoveryScheduleCursor)=>Promise<DiscoveryDue[]>;admit:(row:DiscoveryDue,request:{expectedRevision:number;requestKey:string})=>Promise<{reused:boolean}>;canStart:()=>boolean;enabled?:()=>boolean},cursor?:DiscoveryScheduleCursor){
 const enabled=deps.enabled??discoverySchedulingEnabled;
 const summary:DiscoveryScheduleSummary={admitted:0,reused:0,blocked:0,failed:0,examined:0,enabled:enabled()};
 if(!summary.enabled||!deps.canStart())return{summary,nextCursor:cursor};
 const rows=await deps.list(cursor);if(rows.length>DISCOVERY_LIMITS.scheduleScan)throw new DiscoveryError(503,'DISCOVERY_SCHEDULE_SCAN_LIMIT');
 const attempted=new Set<string>();let last=cursor;
 for(const row of rows){
  if(!enabled()||!deps.canStart()||summary.admitted+summary.reused>=DISCOVERY_LIMITS.scheduleBatch||attempted.size>=DISCOVERY_LIMITS.scheduleAttempts)break;
  summary.examined++;last={companyId:row.companyId,sourceId:row.sourceId,dueAtMs:row.dueAtMs};
  // One candidate per client per tick; the SQL admission lock also prevents cross-worker duplicate active jobs.
  if(attempted.has(row.companyId))continue;attempted.add(row.companyId);
  try{const result=await deps.admit(row,{expectedRevision:row.revision,requestKey:discoveryScheduleKey(row.companyId,row.sourceId,row.revision,row.dueAtMs)});if(result.reused===true)summary.reused++;else if(result.reused===false)summary.admitted++;else throw new Error('DISCOVERY_ADMISSION_UNCONFIRMED');}
  catch(error){if(error instanceof DiscoveryError&&error.status<500)summary.blocked++;else summary.failed++;}
 }
 const exhausted=summary.examined===rows.length&&rows.length<DISCOVERY_LIMITS.scheduleScan;
 return{summary,nextCursor:exhausted?undefined:last};
}
