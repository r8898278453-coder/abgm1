import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {DISCOVERY_LIMITS,DiscoveryError,discoverySchedulingEnabled,parseDiscoverySource,parseDiscoveryRun,parseDiscoveryJobPayload,sourceContractHash,discoveryScheduleKey,assertDiscoverySchedule,discoverySuccessDue,type SavedDiscoverySource} from '../server/jsonFeedDiscoveryPolicy';
import {discoveryDueRow,runDiscoverySchedule,type DiscoveryDue} from '../server/jsonFeedDiscoverySchedule';
import {companyNameCandidates,companyMatchState} from '../server/jsonFeedCompanyReview';
const now=Date.parse('2026-12-06T00:00:00Z'),sourceId='fds_'+'a'.repeat(32),key='b'.repeat(64);
const body={expectedRevision:0,url:'https://example.com/feed',authorizationRef:'Fixture',authorizedUntilMs:now+86400000,revoked:false,freshnessMs:3600000,eventTypes:{referral:'DECLARED_INTEREST'}};
const old=parseDiscoverySource(body,'A',sourceId,now).contract;
const legacyHash=createHash('sha256').update(JSON.stringify([old.companyId,old.sourceId,old.url,old.authorizationRef,old.authorizedUntilMs,old.revoked,old.freshnessMs,Object.entries(old.eventTypes)])).digest('hex');
assert.equal(sourceContractHash(old),legacyHash);assert.equal(sourceContractHash(parseDiscoverySource({...body,scheduleIntervalMs:null},'A',sourceId,now).contract),legacyHash);
const interval=3600000,contract=parseDiscoverySource({...body,scheduleIntervalMs:interval},'A',sourceId,now).contract;
assert.notEqual(sourceContractHash(contract),legacyHash);assert.notEqual(sourceContractHash({...contract,scheduleIntervalMs:interval*2}),sourceContractHash(contract));
for(const scheduleIntervalMs of [0,DISCOVERY_LIMITS.minIntervalMs-1,DISCOVERY_LIMITS.maxScheduleIntervalMs+1,'3600000',NaN])assert.throws(()=>parseDiscoverySource({...body,scheduleIntervalMs},'A',sourceId,now));
const source:SavedDiscoverySource={contract,revision:1,actorId:'op',nextAllowedAtMs:now};
assert.equal(discoverySuccessDue(source,now),now+interval);assert.equal(discoverySuccessDue({...source,contract:old},now),now+DISCOVERY_LIMITS.minIntervalMs);
const slot=discoveryScheduleKey('A',sourceId,1,now);assert.equal(slot,discoveryScheduleKey('A',sourceId,1,now));assert.notEqual(slot,discoveryScheduleKey('B',sourceId,1,now));assert.notEqual(slot,discoveryScheduleKey('A',sourceId,2,now));assert.notEqual(slot,discoveryScheduleKey('A',sourceId,1,now+1));
assert.throws(()=>parseDiscoveryRun({expectedRevision:1,requestKey:key,scheduleDueAtMs:now}));
const payload={sourceId,sourceRevision:1,actorId:'op',requestKey:slot,scheduleDueAtMs:now};assert.deepEqual(parseDiscoveryJobPayload(payload),payload);assert.throws(()=>parseDiscoveryJobPayload({...payload,scheduleDueAtMs:-1}));
const oldPayload={sourceId,sourceRevision:1,actorId:'op',requestKey:key};assert.deepEqual(parseDiscoveryJobPayload(oldPayload),oldPayload);
const flags=['ENABLE_CLIENT_JSON_FEED_DISCOVERY','ENABLE_CLIENT_JSON_FEED_SCHEDULE'],saved=flags.map(k=>process.env[k]);
try{for(const k of flags)delete process.env[k];assert.equal(discoverySchedulingEnabled(),false);process.env[flags[1]]='true';assert.equal(discoverySchedulingEnabled(),false);assert.throws(()=>assertDiscoverySchedule(source,'op',now,now),/DISABLED/);process.env[flags[0]]='true';assert.equal(discoverySchedulingEnabled(),true);assert.doesNotThrow(()=>assertDiscoverySchedule(source,'op',now,now));for(const [candidate,actor,due,clock] of [[source,'foreign',now,now],[source,'op',now-1,now],[source,'op',now,now-1],[{...source,contract:old},'op',now,now]] as const)assert.throws(()=>assertDiscoverySchedule(candidate,actor,due,clock),/CHANGED/);}
finally{flags.forEach((k,i)=>{if(saved[i]===undefined)delete process.env[k];else process.env[k]=saved[i];});}
const row=(companyId:string,sourceIdValue=sourceId):DiscoveryDue=>({companyId,sourceId:sourceIdValue,actorId:'op',revision:1,dueAtMs:now});
assert.deepEqual(discoveryDueRow({company_id:'A',source_id:sourceId,actor_id:'op',revision:'1',next_allowed_at_ms:String(now)}),row('A'));assert.throws(()=>discoveryDueRow({company_id:'A',source_id:sourceId,actor_id:'op',revision:1,next_allowed_at_ms:null}));
async function main(){
 let queried=0,calls:string[]=[];const due=[row('A'),row('A','fds_'+'b'.repeat(32)),row('B'),row('C'),row('D'),row('E'),row('F')];
 const deps={enabled:()=>true,canStart:()=>true,list:async()=>{queried++;return due;},admit:async(r:DiscoveryDue,request:{expectedRevision:number;requestKey:string})=>{calls.push(r.companyId);assert.equal(request.requestKey,discoveryScheduleKey(r.companyId,r.sourceId,r.revision,r.dueAtMs));if(r.companyId==='A')throw new DiscoveryError(403,'DISCOVERY_ACCESS_DENIED');if(r.companyId==='B')throw new Error('fixture storage failure');return{reused:r.companyId==='C'};}};
 const result=await runDiscoverySchedule(deps);assert.deepEqual(calls,['A','B','C','D','E']);assert.deepEqual(result.summary,{admitted:2,reused:1,blocked:1,failed:1,examined:6,enabled:true});assert.equal(result.nextCursor?.companyId,'E');
 calls=[];queried=0;assert.equal((await runDiscoverySchedule({...deps,enabled:()=>false})).summary.enabled,false);assert.equal(queried,0);assert.deepEqual(calls,[]);
 assert.equal((await runDiscoverySchedule({...deps,canStart:()=>false})).summary.examined,0);assert.equal(queried,0);
 let start=true;const stopped=await runDiscoverySchedule({...deps,canStart:()=>start,admit:async()=>{start=false;return{reused:false};}});assert.equal(stopped.summary.admitted,1);assert.equal(stopped.summary.examined,1);
 assert.equal((await runDiscoverySchedule({...deps,list:async()=>[]} ,result.nextCursor)).nextCursor,undefined);
 await assert.rejects(runDiscoverySchedule({...deps,list:async()=>Array(21).fill(row('A'))}),/SCAN_LIMIT/);
 const candidates=companyNameCandidates('A',' Acme Pvt Ltd ',[{id:'1',company_id:'A',company:'ACME Pvt Ltd'},{id:'2',company_id:'A',company:'Acme Pvt Ltd '},{id:'3',company_id:'A',company:'Acme Ltd'},{id:'4',company_id:'A',company:'Acmé Pvt Ltd'},{id:'5',company_id:'A',company:null}]);
 assert.deepEqual(candidates.candidates.map(r=>r.id),['1','2']);assert.throws(()=>companyNameCandidates('A','Acme',[{id:'1',company_id:'B',company:'Acme'}]),/SCOPE/);
 const matched=companyMatchState(candidates.candidates,[{id:'canonical',matchedLeadIds:['2','1']}]);assert.equal(matched.state,'SINGLE_NAME_CANDIDATE');assert.deepEqual(matched.groups,[{canonicalLeadId:'canonical',matchedLeadIds:['1','2']}]);assert.equal(matched.companyVerified,false);assert.equal(matched.marketingConsent,false);assert.equal(matched.outreachEligible,false);
 assert.equal(companyMatchState(candidates.candidates,[{id:'1',matchedLeadIds:['1']},{id:'2',matchedLeadIds:['2']}]).state,'AMBIGUOUS_NAME_CANDIDATES');assert.equal(companyMatchState([],[]).state,'NO_NAME_CANDIDATE');assert.throws(()=>companyMatchState(candidates.candidates,[{id:'1',matchedLeadIds:['1']}]),/GROUP_INVALID/);
 const over=companyNameCandidates('A','Acme',Array.from({length:51},(_,i)=>({id:String(i),company_id:'A',company:'Acme'})));assert.equal(companyMatchState(over.candidates,[],over.limited).state,'CANDIDATE_LIMIT');
 console.log('Discovery schedule and company review: legacy grant/payload compatibility, dual opt-in, due-key isolation, bounded admission, stop, cursor, name-only candidate grouping and tenant rejection passed (no SQL or network).');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
