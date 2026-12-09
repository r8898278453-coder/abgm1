import assert from 'node:assert/strict';
import express from 'express';
import {registerAiConversationRoutes,registerAiMarketingRoutes} from '../server/aiDraftRoutes';
import {requireAiWorkspace} from '../server/aiWorkspace';
import {generateAiContentSchema} from '../server/validation';
assert.equal(generateAiContentSchema.parse({companyId:'B',businessName:'B name',category:'Services'}).companyId,'B');
const app=express();app.use(express.json());let downstream=0,reads=0,fail=false;
app.post('/ai',requireAiWorkspace({auth:async req=>req.headers.authorization?{id:'actor'} as any:null,resolve:async(_,id)=>id==='foreign'?{status:403,companyId:null}:{status:200,companyId:id||'A'},company:async id=>{reads++;if(fail)throw new Error('private-config-value');return id==='missing'?null:{id,name:`${id} authoritative`,category:'Service',city:'Pune'};}}),(req,res)=>{downstream++;res.json({companyId:req.body.companyId,name:req.body.businessName,city:req.body.city});});
let draftCalls:string[]=[],badMarketing=false;
const auth=async(req:any)=>req.headers.authorization?{id:'actor'} as any:null;
app.post(['/api/ai/chat','/api/ai/reply-review','/api/ai/generate-content'],requireAiWorkspace({auth,resolve:async(_,id)=>id==='foreign'?{status:403,companyId:null}:{status:200,companyId:id||'A'},company:async id=>({id,name:'Saved business',category:'Service'})}));
const generateWorkspaceDraft:Parameters<typeof registerAiMarketingRoutes>[1]['generateWorkspaceDraft']=async(req,res,kind,prompt,topic,mime)=>{
 assert.equal(res.locals.aiCompany.id,'B');assert.match(prompt,/Saved business/);draftCalls.push(kind);
 if(kind==='marketing')assert.equal(mime,'application/json');
 return {text:kind==='marketing'?(badMarketing?'invalid JSON':JSON.stringify({caption:'Fixture caption'})):'Fixture reply',knowledge:{fixture:true}} as any;
};
registerAiConversationRoutes(app,{getDbPool:async()=>null,getAuthUserFromRequest:auth,safeGenerateContent:async()=>{throw Error('unexpected model call');},generateWorkspaceDraft});
registerAiMarketingRoutes(app,{generateWorkspaceDraft});
const server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));
try{
 const port=(server.address() as any).port;
 async function post(body:any,status:number,auth=true){const res=await fetch(`http://127.0.0.1:${port}/ai`,{method:'POST',headers:{'Content-Type':'application/json',...(auth?{Authorization:'fixture'}:{})},body:JSON.stringify(body)});assert.equal(res.status,status);return res.json();}
 await post({companyId:'B'},401,false);await post({companyId:'foreign'},403);await post({companyId:'A',company_id:'B'},400);await post({companyId:[]},400);assert.equal(reads,0);assert.equal(downstream,0);
 assert.deepEqual(await post({companyId:'B',businessName:'Wrong A name',city:'Wrong city'},200),{companyId:'B',name:'B authoritative',city:'Pune'});
 assert.equal((await post({},200)).companyId,'A');await post({companyId:'missing'},404);fail=true;assert.ok(!JSON.stringify(await post({companyId:'B'},503)).includes('private-config-value'));assert.equal(downstream,2);
 const call=async(route:string,body:any,status:number,authenticated=true)=>{const response=await fetch('http://127.0.0.1:'+port+'/api/ai/'+route,{method:'POST',headers:{'Content-Type':'application/json',...(authenticated?{Authorization:'fixture'}:{})},body:JSON.stringify(body)});assert.equal(response.status,status);return response.json();};
 for(const route of ['chat','reply-review','generate-content']){await call(route,{companyId:'B'},401,false);await call(route,{companyId:'foreign'},403);}
 assert.deepEqual(draftCalls,[]);
 assert.equal((await call('chat',{companyId:'B',message:'Hello',businessName:'Wrong'},200)).reply,'Fixture reply');
 assert.equal((await call('reply-review',{companyId:'B',reviewText:'Good',rating:5},200)).replyText,'Fixture reply');
 assert.equal((await call('generate-content',{companyId:'B',offer:'Theme'},200)).caption,'Fixture caption');
 badMarketing=true;await call('generate-content',{companyId:'B'},502);
 await call('chat',{companyId:'B',mode:'sales-reply',leadId:'lead'},503);
 assert.deepEqual(draftCalls,['chat','review','marketing','marketing']);
 console.log('AI workspace: selected B remains B, authoritative identity replaces browser branding, unauthorized/invalid scope blocks provider work, legacy default and redacted errors passed.');
}finally{await new Promise<void>(resolve=>server.close(()=>resolve()));}
