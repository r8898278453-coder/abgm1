import assert from 'node:assert/strict';import express from 'express';import {registerGrowthReadRoutes} from '../server/growthReadRoutes';import {registerRankRadarRoutes} from '../server/rankRadarRoutes';import {calculateGrowthIntelligenceScore} from '../server/growthScoreEngine';import {ObservationError} from '../server/observationStore';
const app=express();app.use(express.json());let fail=false,scans=0,commits=0,version='0',targets:any[]=[],conflict=false,providerStatus:string|null='PARTIAL';
const auth=async(req:any)=>req.headers.authorization?{id:'user'}:null,access=async(_:any,c:string)=>({authorized:c==='A',status:403});
registerGrowthReadRoutes(app,{auth,access,read:async()=>{if(fail)throw Error('private secret');return calculateGrowthIntelligenceScore({businessProfile:{name:'Acme'}});}});
registerRankRadarRoutes(app,{auth,access,company:async c=>({id:c,name:'Acme',city:'Pune'}),snapshot:async()=>({version,data:{keywords:targets}}),scan:async(_,keyword)=>{scans++;if(fail)throw Error('private secret');return providerStatus===null?null:{keyword,dataClassification:providerStatus,observations:[]};},commit:async(_,c,v,source,scan)=>{commits++;if(conflict)throw new ObservationError('RANK_WORKSPACE_CHANGED',409);assert.equal(v,version);version=String(BigInt(version)+1n);return{version,keyword:scan};}});
const server=app.listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));try{const origin='http://127.0.0.1:'+(server.address() as any).port;
async function call(path:string,status:number,method='POST',body:any={},signed=true){const r=await fetch(origin+'/api/companies/'+path,{method,headers:{'Content-Type':'application/json',...(signed?{Authorization:'fixture'}:{})},...(method==='GET'?{}:{body:JSON.stringify(body)})});assert.equal(r.status,status);assert.equal(r.headers.get('cache-control'),'no-store');const data=await r.json();assert.ok(!JSON.stringify(data).includes('private secret'));return data;}
await call('A/growth-score',401,'GET',{},false);await call('B/growth-score',403,'GET');await call('A/growth-score?x=1',400,'GET');const a=await call('A/growth-score',200,'GET');const b=await call('A/growth-score/recalculate',200);assert.deepEqual(a.growthScore.breakdown,b.growthScore.breakdown);assert.equal(b.persisted,false);await call('A/growth-score/recalculate',400,'POST',{score:100});fail=true;await call('A/growth-score',503,'GET');fail=false;
await call('A/rank-radar/scan',401,'POST',{keyword:'Dentist'},false);await call('B/rank-radar/scan',403,'POST',{keyword:'Dentist'});await call('A/rank-radar/scan',400,'POST',{keyword:'Dentist',provider:'fake'});assert.equal(scans,0);const saved=await call('A/rank-radar/scan',200,'POST',{keyword:'Dentist'});assert.equal(saved.partial,true);assert.equal(saved.revisionDelta,1);targets=['One','Two','Three','Four'].map(keyword=>({keyword}));const batch=await call('A/rank-radar/refresh-all',200);assert.equal(batch.results.filter((r:any)=>r.status==='SAVED').length,3);assert.equal(batch.results[3].status,'NOT_ATTEMPTED');assert.equal(batch.revisionDelta,3);assert.equal(batch.nextOffset,3);const continuation=await call('A/rank-radar/refresh-all',200,'POST',{offset:batch.nextOffset});assert.equal(continuation.results.length,1);assert.equal(continuation.results[0].keyword,'Four');assert.equal(continuation.nextOffset,null);conflict=true;const stale=await call('A/rank-radar/refresh-all',200);assert.equal(stale.results[0].status,'CONFLICT');assert.equal(stale.results[1].status,'NOT_ATTEMPTED');assert.equal(stale.revisionDelta,0);conflict=false;fail=true;await call('A/rank-radar/scan',503,'POST',{keyword:'Dentist'});assert.equal(commits,6);fail=false;for(const state of ['UNAVAILABLE','FAILED',null]){
 providerStatus=state;
 assert.equal((await call('A/rank-radar/scan',503,'POST',{keyword:'Dentist'})).error,'RANK_PROVIDER_RESULT_UNAVAILABLE');
}
assert.equal(commits,6);
targets=Array.from({length:25},(_,i)=>({keyword:'Tracked '+i}));const previousScans=scans;await call('A/rank-radar/scan',409,'POST',{keyword:'New keyword'});assert.equal(scans,previousScans);console.log('Local marketing HTTP: canonical scope, strict inputs, safe unavailable errors, read-only growth parity, bounded three-keyword refresh, per-item partial outcomes, version delta and conflict stop passed.');
}finally{await new Promise<void>(r=>server.close(()=>r()));}

import {registerGoogleProfileRoutes} from '../server/googleProfileRoutes';
const profileApp=express();profileApp.use(express.json());
let manage=false,configured=true,cache:any=null,providerCalls=0,cacheWrites=0,imports=0,profileProviderStatus='OK',importFails=false,networkFails=false;
registerGoogleProfileRoutes(profileApp,{
 getAuthUserFromRequest:async req=>req.headers.authorization?{id:'actor'} as any:null,
 verifyCompanyWorkspaceAccess:async(_,company,operation)=>({authorized:company==='A'&&(operation==='read'||manage),status:403,error:'Denied'}),
 getCompanyIntegration:async(company,provider)=>{assert.equal(company,'A');assert.equal(provider,'google_business');return configured?{credentials:{placeId:'fixture-place',apiKey:'fixture-key'}} as any:null;},
 getGoogleProfileCache:async company=>{assert.equal(company,'A');return cache;},
 saveGoogleProfileCache:async(company,place,data)=>{assert.equal(company,'A');assert.equal(place,'fixture-place');cacheWrites++;cache={place_id:place,cached_at:new Date().toISOString(),data};return undefined as any;},
 syncGoogleReviewsToDatabase:async(company,reviews)=>{assert.equal(company,'A');assert.equal(reviews.length,10);imports++;if(importFails)throw Error('fixture import failed');return 2;},
 fetch:async(url,options)=>{providerCalls++;const parsed=new URL(String(url));assert.equal(parsed.hostname,'maps.googleapis.com');assert.equal(parsed.searchParams.get('place_id'),'fixture-place');assert.equal(parsed.searchParams.get('key'),'fixture-key');assert.ok(options?.signal);if(networkFails)throw Error('fixture network failure');return new Response(JSON.stringify({status:profileProviderStatus,result:profileProviderStatus==='OK'?{name:'Fixture business',rating:4.5,reviews:Array.from({length:12},(_,i)=>({author_name:'Fixture '+i,rating:5,text:'Review',time:100+i}))}:undefined}));}
});
const profileServer=profileApp.listen(0,'127.0.0.1');await new Promise<void>(r=>profileServer.once('listening',r));
try{
 const base='http://127.0.0.1:'+(profileServer.address() as any).port+'/api/companies/';
 const call=async(company:string,suffix:string,status:number,method='GET',signed=true)=>{const response=await fetch(base+company+'/google-profile'+suffix,{method,headers:signed?{Authorization:'fixture'}:{}});assert.equal(response.status,status);const data=await response.json();assert.ok(!JSON.stringify(data).includes('fixture-key'));return data;};
 await call('A','',401,'GET',false);await call('B','',403);await call('A','/sync',403,'POST');assert.equal(providerCalls,0);
 configured=false;assert.equal((await call('A','',200)).status,'PROVIDER_NOT_CONFIGURED');configured=true;
 await call('A','',403);assert.equal(providerCalls,0);manage=true;
 const fresh=await call('A','',200);assert.equal(fresh.cached,false);assert.equal(fresh.newReviewsSynced,2);assert.equal(fresh.data.reviews.length,10);
 manage=false;assert.equal((await call('A','',200)).cached,true);await call('A','?force=true',403);assert.equal(providerCalls,1);
 manage=true;importFails=true;const synced=await call('A','/sync',200,'POST');assert.equal(synced.syncedReviewsCount,null);assert.ok(synced.warning);
 profileProviderStatus='REQUEST_DENIED';assert.equal((await call('A','?refresh=true',200)).cached,true);await call('A','/sync',400,'POST');
 networkFails=true;assert.equal((await call('A','?refresh=true',200)).cached,true);cache=null;await call('A','?refresh=true',502);
 assert.deepEqual([providerCalls,cacheWrites,imports],[6,2,2]);
}finally{await new Promise<void>(r=>profileServer.close(()=>r()));}
console.log('Google profile HTTP: authorization before provider access, matching cache reuse, refresh role gate, bounded review import, unconfirmed import and stale-cache fallback verified.');
