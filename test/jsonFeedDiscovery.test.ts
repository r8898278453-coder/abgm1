import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {Readable} from 'node:stream';
import {fetchWebsitePage,fetchJsonFeedPage,JsonFeedRateLimitError} from '../server/websiteImportFetch';
import {normalizeJsonFeedPage,readAuthorizedJsonFeed,type JsonFeedSourceContract} from '../server/jsonFeedDiscovery';
const now=Date.parse('2026-12-06T00:00:00Z'),day=86400000;
const source:JsonFeedSourceContract={companyId:'A',sourceId:'referrals',url:'https://example.com/feed',authorizationRef:'grant-1',authorizedUntilMs:now+day,revoked:false,freshnessMs:day,eventTypes:{referral:'DECLARED_INTEREST',registration:'COMPANY_CONTEXT'}};
const item=(id='one',event_at:unknown='2026-12-05T23:00:00Z',event_type='referral')=>({id,date_published:'2026-12-05T23:59:00Z',_abgm1:{company_name:'Example Ltd',event_type,event_at,email:'not-authorized@example.com',marketingConsent:true}});
const body=(items:unknown[],other={})=>Buffer.from(JSON.stringify({version:'https://jsonfeed.org/version/1.1',title:'Fixture',items,...other}));
const parse=(items:unknown[],s=source,tenant='A',time=now)=>normalizeJsonFeedPage(body(items),s,tenant,time);
async function main(){
 const [one]=parse([item(),item()]);assert.equal(parse([item(),item()]).length,1);
 assert.equal(one.freshness,'FRESH');assert.equal(one.eventAtMs,now-3600000);assert.equal(one.signal,'DECLARED_INTEREST');assert.equal(one.mailboxVerified,false);assert.equal(one.marketingConsent,false);assert.equal(one.outreachEligible,false);assert.ok(!JSON.stringify(one).includes('@'));
 assert.equal(parse([item()],source,'A',now+1)[0].observationKey,one.observationKey);
 assert.notEqual(parse([item()],{...source,companyId:'B'},'B')[0].itemKey,one.itemKey);
 assert.notEqual(parse([item()],{...source,sourceId:'other'})[0].itemKey,one.itemKey);
 const updated=parse([item('one','2026-12-05T22:00:00Z')])[0];assert.equal(updated.itemKey,one.itemKey);assert.notEqual(updated.observationKey,one.observationKey);
 assert.throws(()=>parse([item(),item('one','2026-12-05T22:00:00Z')]),/CONFLICTING_ITEM/);
 assert.equal(parse([item('old','2026-12-01T00:00:00Z')])[0].freshness,'STALE');
 const unknown=parse([item('unknown',null,'registration')])[0];assert.equal(unknown.eventAtMs,null);assert.equal(unknown.freshness,'UNKNOWN');assert.equal(unknown.signal,'COMPANY_CONTEXT');
 for(const date of ['2026-12-06T00:00:01Z','2026-11-31T00:00:00Z','2026-12-05','2026-12-05T24:00:00Z','2026-12-05T00:00:00'])assert.throws(()=>parse([item('x',date)]),/EVENT_TIME_INVALID/);
 assert.throws(()=>parse([item('x',null,'toString')]),/NOT_AUTHORIZED/);
 assert.throws(()=>parse([item('x',null,'unknown')]),/NOT_AUTHORIZED/);
 assert.throws(()=>parse([item()],source,'B'),/SOURCE_NOT_AUTHORIZED/);
 assert.throws(()=>parse([item()],{...source,revoked:true}),/SOURCE_NOT_AUTHORIZED/);
 assert.throws(()=>parse([item()],{...source,authorizedUntilMs:now}),/SOURCE_NOT_AUTHORIZED/);
 assert.throws(()=>parse(Array.from({length:101},(_,i)=>item(String(i)))),/ITEM_LIMIT/);
 assert.throws(()=>normalizeJsonFeedPage(body([],{next_url:'https://example.com/page2'}),source,'A',now),/PAGINATION/);
 assert.throws(()=>normalizeJsonFeedPage(Buffer.alloc(262145),source,'A',now),/BYTE_LIMIT/);
 assert.throws(()=>normalizeJsonFeedPage(Buffer.from([0xff]),source,'A',now),/INVALID_JSON/);
 const resolve=async()=>[{address:'8.8.8.8',family:4}];
 function transport(responses:Array<{status?:number;headers?:Record<string,string|undefined>;bytes?:Buffer}>,accept:string){let calls=0;const request=((url:any,options:any,callback:any)=>{calls++;assert.equal(url.origin,'https://example.com');assert.equal(options.agent,false);assert.equal(options.rejectUnauthorized,true);assert.equal(options.autoSelectFamily,false);assert.equal(options.headers.Accept,accept);assert.equal(options.headers.Authorization,undefined);options.lookup('ignored',{},(error:any,address:string)=>{assert.equal(error,null);assert.equal(address,'8.8.8.8');});const req=new EventEmitter() as any;req.destroy=()=>req.emit('close');req.end=()=>{const next=responses.shift();assert.ok(next);const response=Readable.from([next.bytes||Buffer.alloc(0)]) as any;response.statusCode=next.status||200;response.headers=next.headers||{'content-type':'application/feed+json'};response.once('end',()=>req.emit('close'));response.once('close',()=>req.emit('close'));queueMicrotask(()=>callback(response));};return req;}) as any;return{request,calls:()=>calls};}
 const accept='application/feed+json,application/json;q=0.5';
 const ok=transport([{status:302,headers:{location:'/next'}},{bytes:body([item()])}],accept);
 assert.equal((await readAuthorizedJsonFeed(source,'A',{resolve,request:ok.request},()=>now))[0].observationKey,one.observationKey);assert.equal(ok.calls(),2);
 const revoked=transport([],accept);await assert.rejects(readAuthorizedJsonFeed({...source,revoked:true},'A',{resolve,request:revoked.request},()=>now),/SOURCE_NOT_AUTHORIZED/);assert.equal(revoked.calls(),0);
 const expiry=transport([{bytes:body([item()])}],accept);let times=0;await assert.rejects(readAuthorizedJsonFeed(source,'A',{resolve,request:expiry.request},()=>times++?now+day:now),/SOURCE_NOT_AUTHORIZED/);
 const throttled=transport([{status:429,headers:{'retry-after':'60'}}],accept);await assert.rejects(fetchJsonFeedPage(source.url,{resolve,request:throttled.request}),e=>e instanceof JsonFeedRateLimitError&&e.retryAfterMs===60000);
 const blocked=transport([],accept);await assert.rejects(fetchJsonFeedPage(source.url,{resolve:async()=>[...await resolve(),{address:'127.0.0.1',family:4}],request:blocked.request}),/ADDRESS_REFUSED/);assert.equal(blocked.calls(),0);
 const cross=transport([{status:302,headers:{location:'https://other.example/'}}],accept);await assert.rejects(fetchJsonFeedPage(source.url,{resolve,request:cross.request}),/ORIGIN_CHANGED/);assert.equal(cross.calls(),1);
 for(const headers of [{'content-type':'text/html'},{'content-type':'application/feed+json','content-encoding':'gzip'},{'content-type':'application/feed+json','content-length':'262145'}]){const t=transport([{headers}],accept);await assert.rejects(fetchJsonFeedPage(source.url,{resolve,request:t.request}));}
 const oversized=transport([{bytes:Buffer.alloc(262145)}],accept);await assert.rejects(fetchJsonFeedPage(source.url,{resolve,request:oversized.request}),/BYTE_LIMIT/);
 const website=transport([{headers:{'content-type':'text/html'},bytes:Buffer.from('<h1>Site</h1>')}],'text/html,text/plain;q=0.5');assert.equal((await fetchWebsitePage(source.url,{resolve,request:website.request})).bytes.toString(),'<h1>Site</h1>');
 const wrong=transport([{bytes:body([])}],'text/html,text/plain;q=0.5');await assert.rejects(fetchWebsitePage(source.url,{resolve,request:wrong.request}),/RESPONSE_UNSUPPORTED/);
 console.log('JSON Feed adapter: scoped evidence, replay keys, authorization, freshness, bounds, pinned transport, 429, and website media compatibility passed.');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
