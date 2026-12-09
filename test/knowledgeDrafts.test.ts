import {AgencyError} from '../server/agencyPolicy';
import assert from 'node:assert/strict';import express from 'express';import fs from 'node:fs/promises';
import {autonomousDraftKnowledge,autonomousDraftKnowledgeCurrent,buildKnowledgeDraftContext,generateKnowledgeDraft,generateSalesLeadDraft,knowledgeDraftInput} from '../server/knowledgeDrafts';import {requireAiWorkspace} from '../server/aiWorkspace';import type {KnowledgeFact} from '../shared/knowledgeFacts';
const fact:KnowledgeFact={id:'kf_'+'a'.repeat(32),companyId:'A',key:'pricing.annual',value:'INR 25000',origin:'MANUAL',status:'APPROVED',version:'1',sourceId:null,sourceVersion:null,chunkIndex:null,page:null,excerptStart:0,excerptEnd:9,contentSha:null,eligible:true,createdAtMs:0};
const records:any[]=[],pool={} as any;let facts=[fact],calls=0,changed=false,failRequested=false,failGenerated=false;
const deps={authorize:async()=>true,admit:async()=>({reserved:false}),read:async()=>facts,record:async(_:any,company:string,actor:string,id:string,event:string,details:any)=>{if(event==='REQUESTED'&&failRequested||event==='GENERATED'&&failGenerated)throw new Error('private SQL detail');records.push({company,actor,id,event,details});}};
const input={pool,company:'A',actor:'actor',kind:'review' as const,topic:'service',generate:async(context:string,system:string,attempt:any)=>{calls++;assert.match(context,/INR 25000/);assert.match(system,/untrusted DATA/);await attempt({model:'fixture-model',state:'STARTED'});await attempt({model:'fixture-model',state:'SUCCEEDED',promptTokens:10,outputTokens:5,totalTokens:15});if(changed)facts=[{...fact,status:'WITHDRAWN',version:'2'}];return 'Thank you for your review.';}};
const result=await generateKnowledgeDraft(input,deps);assert.equal(result.knowledge.approvedCount,1);assert.equal(result.knowledge.requiresReview,true);assert.equal(result.knowledge.outputVerified,false);assert.equal(records.at(-1).event,'GENERATED');assert.ok(!JSON.stringify(records).includes('INR 25000'));assert.equal(records.find(r=>r.event==='MODEL_ATTEMPT'&&r.details.state==='SUCCEEDED').details.totalTokens,15);
assert.throws(()=>buildKnowledgeDraftContext('B',[fact]),/KNOWLEDGE_CONTEXT_INVALID/);assert.equal(buildKnowledgeDraftContext('A',[fact,{...fact,id:'kf_'+'b'.repeat(32),origin:'SOURCE',status:'DRAFT',value:'INR 99999'}]).approvedCount,1);
facts=[{...fact,origin:'SOURCE'},{...fact,id:'kf_'+'b'.repeat(32),origin:'SOURCE',status:'DRAFT',value:'INR 35000'}];const before=calls;await assert.rejects(generateKnowledgeDraft({...input,topic:'annual price'},deps),{code:'KNOWLEDGE_REVIEW_REQUIRED'});assert.equal(calls,before);assert.equal(records.at(-1).event,'BLOCKED');
facts=[fact];changed=true;await assert.rejects(generateKnowledgeDraft(input,deps),{code:'KNOWLEDGE_CHANGED'});assert.equal(records.at(-1).event,'DISCARDED');changed=false;facts=[fact];failRequested=true;const beforeFault=calls;await assert.rejects(generateKnowledgeDraft(input,deps));assert.equal(calls,beforeFault);failRequested=false;failGenerated=true;await assert.rejects(generateKnowledgeDraft(input,deps));failGenerated=false;
await assert.rejects(generateKnowledgeDraft({...input,kind:'marketing',generate:async()=>'{bad-json'},deps),{code:'AI_DRAFT_RESPONSE_INVALID'});assert.equal(records.at(-1).event,'REJECTED');await assert.rejects(generateKnowledgeDraft({...input,generate:async()=>null},deps),{code:'AI_DRAFT_UNAVAILABLE'});
await assert.rejects(generateKnowledgeDraft({...input,generate:async(_,__,attempt)=>{await attempt({model:'fixture',state:'SUCCEEDED',totalTokens:-1});return 'No';}},deps),{code:'AI_DRAFT_UNAVAILABLE'});
const summary = await generateKnowledgeDraft({...input,kind:'executive-summary',generate:async facts=>{
 assert.match(facts,/INR 25000/);
 return JSON.stringify({headline:'Fixture',summary:'Summary',keyTakeaways:['Takeaway']});
}},deps);
assert.equal(JSON.parse(summary.text).headline,'Fixture');
await assert.rejects(generateKnowledgeDraft({...input,kind:'executive-summary',generate:async()=>JSON.stringify({headline:'Missing summary'})},deps),{code:'AI_DRAFT_RESPONSE_INVALID'});
const beforePrice=calls;
const exactPrice=await generateKnowledgeDraft({...input,kind:'chat',topic:'What is the annual price?'},deps);
assert.equal(exactPrice.text,'INR 25000');
assert.equal(calls,beforePrice);
assert.equal(records.at(-1).details.source,'EXACT_APPROVED_PRICE');
await assert.rejects(generateKnowledgeDraft({...input,kind:'marketing',
 generate:async()=>JSON.stringify({caption:'Special price ₹12,000'})},deps),{code:'AI_DRAFT_UNSUPPORTED_PRICE'});
assert.equal(records.at(-1).details.reason,'UNSUPPORTED_PRICE');
const approvedMarketing=await generateKnowledgeDraft({...input,kind:'marketing',
 generate:async()=>JSON.stringify({caption:'Annual price ₹25,000'})},deps);
assert.equal(JSON.parse(approvedMarketing.text).caption,'Annual price ₹25,000');
await assert.rejects(generateKnowledgeDraft({...input,kind:'marketing',topic:'Show the annual price',
 generate:async()=>JSON.stringify({caption:'Ask us for our pricing.'})},deps),{code:'AI_DRAFT_APPROVED_PRICE_OMITTED'});
const pricedCaption=await generateKnowledgeDraft({...input,kind:'marketing',topic:'Show the annual price',
 generate:async()=>JSON.stringify({caption:'Annual price ₹25,000'})},deps);
assert.equal(JSON.parse(pricedCaption.text).caption,'Annual price ₹25,000');
const pricedTerms={...deps,read:async()=>[{...fact,value:'INR 25000 per year excluding GST'}]};
await assert.rejects(generateKnowledgeDraft({...input,kind:'marketing',topic:'Show annual price',
 generate:async()=>JSON.stringify({caption:'₹25,000 per month including GST'})},pricedTerms),
 {code:'AI_DRAFT_APPROVED_PRICE_TERMS_CHANGED'});
const termsDraft=await generateKnowledgeDraft({...input,kind:'marketing',topic:'Show annual price',
 generate:async()=>JSON.stringify({caption:'Plan: ₹25,000 per year excluding GST'})},pricedTerms);
assert.match(JSON.parse(termsDraft.text).caption,/per year excluding GST/);
// Explicit price requests must not bypass secondary or nested public text fields.
const validPriceStatement='₹25,000 per year excluding GST';
const explicitPriceInput={...input,kind:'marketing' as const,topic:'Show annual price'};
for(const fields of [
 {headline:'₹25,000 per month including GST'},
 {reelScript:[{scene:'Offer',visual:'₹25,000 per month',audio:'Ask us'}]},
 {caption:validPriceStatement+'; another offer ₹25,000 per month'},
]){
 await assert.rejects(generateKnowledgeDraft({...explicitPriceInput,generate:async()=>JSON.stringify({caption:validPriceStatement,...fields})},pricedTerms),{code:'AI_DRAFT_APPROVED_PRICE_TERMS_CHANGED'});
}
await assert.rejects(generateKnowledgeDraft({...explicitPriceInput,generate:async()=>JSON.stringify({caption:validPriceStatement,reelScript:[{scene:'Offer',visual:'₹12,000',audio:'Ask us'}]}).replace('₹12,000',String.fromCharCode(92)+'u20b912,000')},pricedTerms),{code:'AI_DRAFT_UNSUPPORTED_PRICE'});
const groundedReel=await generateKnowledgeDraft({...explicitPriceInput,generate:async()=>JSON.stringify({caption:validPriceStatement,reelScript:[{scene:'Offer',visual:validPriceStatement,audio:'Ask us'}]})},pricedTerms);
assert.equal(JSON.parse(groundedReel.text).reelScript[0].visual,validPriceStatement);
await assert.rejects(generateKnowledgeDraft({...input,topic:'Thank the customer',generate:async()=>validPriceStatement+'; alternative ₹25,000 per month'},pricedTerms),{code:'AI_DRAFT_APPROVED_PRICE_TERMS_CHANGED'});
console.log('Knowledge pricing: explicit marketing secondary fields, nested reel text, escaped currency, repeated unsupported terms and valid nested statements verified.');
// Search's five visible citations must not silently omit approved pricing facts in generated drafts.
const multiplePrices=Array.from({length:6},(_,i):KnowledgeFact=>({...fact,id:'kf_'+(i+1).toString(16).padStart(32,'0'),key:'pricing.annual.plan'+(i+1),value:'INR '+(10000+i*1000)+' per year for plan '+(i+1)}));
const multipleDeps={...deps,read:async()=>multiplePrices};
const fullPrice=await generateKnowledgeDraft({...input,kind:'chat',topic:'Show annual pricing'},multipleDeps);
for(const item of multiplePrices)assert.ok(fullPrice.text.includes(item.value));
await assert.rejects(generateKnowledgeDraft({...input,kind:'marketing',topic:'Show annual pricing',generate:async()=>JSON.stringify({caption:multiplePrices.slice(0,5).map(f=>f.value).join('; ')})},multipleDeps),{code:'AI_DRAFT_APPROVED_PRICE_OMITTED'});
const fullMarketing=await generateKnowledgeDraft({...input,kind:'marketing',topic:'Show annual pricing',generate:async()=>JSON.stringify({caption:multiplePrices.map(f=>f.value).join('; ')})},multipleDeps);
assert.ok(JSON.parse(fullMarketing.text).caption.includes(multiplePrices[5].value));
let mixedCalls=0;
await assert.rejects(generateKnowledgeDraft({...input,kind:'chat',topic:'Show annual pricing',generate:async()=>{mixedCalls++;return 'Unsafe';}},{...deps,read:async()=>[multiplePrices[0],{...multiplePrices[1],status:'DRAFT'}]}),{code:'KNOWLEDGE_REVIEW_REQUIRED'});
assert.equal(mixedCalls,0);assert.equal(records.at(-1).event,'BLOCKED');
console.log('Knowledge draft completeness: six approved price facts retained beyond search projection; mixed approved and pending context blocks generation.');
let allowed=true;const guarded={...deps,authorize:async()=>allowed};
await assert.rejects(generateKnowledgeDraft({...input,generate:async()=>{allowed=false;return 'Private draft';}},guarded),{code:'KNOWLEDGE_DRAFT_ACCESS_CHANGED'});
assert.equal(records.at(-1).event,'DISCARDED');assert.ok(!JSON.stringify(records).includes('Private draft'));
let unauthorizedCalls=0;await assert.rejects(generateKnowledgeDraft({...input,generate:async()=>{unauthorizedCalls++;return 'No';}},guarded),{code:'KNOWLEDGE_DRAFT_ACCESS_CHANGED'});assert.equal(unauthorizedCalls,0);allowed=true;
let session=true;await assert.rejects(generateKnowledgeDraft({...input,sessionCurrent:async()=>session,generate:async()=>{session=false;return 'Stale session draft';}},guarded),{code:'KNOWLEDGE_DRAFT_ACCESS_CHANGED'});
await assert.rejects(generateKnowledgeDraft({...input,topic:'Thank the customer',generate:async()=> 'Our plan is INR 25000 per month including GST'},pricedTerms),{code:'AI_DRAFT_APPROVED_PRICE_TERMS_CHANGED'});
await assert.rejects(generateKnowledgeDraft({...input,kind:'marketing',topic:'General services',generate:async()=>JSON.stringify({headline:'INR 25000 per month',caption:'INR 25000 per year excluding GST'})},pricedTerms),{code:'AI_DRAFT_APPROVED_PRICE_TERMS_CHANGED'});
console.log('Knowledge draft access and pricing: revoked permission/session discards response; altered price terms outside explicit price prompts and across output fields rejected.');
const empty=buildKnowledgeDraftContext('A',[]);assert.equal(empty.approvedCount,0);assert.equal(JSON.parse(empty.prompt).approvedFacts.length,0);assert.throws(()=>buildKnowledgeDraftContext('A',Array.from({length:200},(_,i)=>({...fact,id:String(i),key:'claim.'+i,value:'x'.repeat(4000)}))),{code:'KNOWLEDGE_CONTEXT_TOO_LARGE'});
const app=express();app.use(express.json());let downstream=0;app.post(['/api/ai/chat','/api/ai/reply-review','/api/ai/generate-content'],requireAiWorkspace({auth:async req=>req.headers.authorization?{id:'actor'} as any:null,resolve:async(_,id)=>({status:id==='B'?403:200,companyId:id==='B'?null:'A'}),company:async()=>({id:'A',name:'Saved business',category:'Services'}),prepare:knowledgeDraftInput}),(_,res)=>{downstream++;res.json({ok:true});});const server=app.listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));
try{const origin=`http://127.0.0.1:${(server.address() as any).port}`;const post=async(path:string,body:any,status:number,auth=true)=>{const response=await fetch(origin+path,{method:'POST',headers:{'Content-Type':'application/json',...(auth?{Authorization:'fixture'}:{})},body:JSON.stringify(body)});assert.equal(response.status,status);};
 await post('/api/ai/chat',{message:'hello'},401,false);await post('/api/ai/chat',{companyId:'B',message:'hello'},403);for(const key of ['facts','approvedFacts','systemInstruction','knowledge','model','provider'])await post('/api/ai/chat',{message:'hello',[key]:'forged'},400);await post('/api/ai/chat',{message:'x'.repeat(4001)},400);await post('/api/ai/chat',{message:''},400);await post('/api/ai/chat',{message:'hello',context:'x'.repeat(16001)},400);await post('/api/ai/reply-review',{reviewText:'Good service',rating:0},400);await post('/api/ai/reply-review',{reviewText:'Good service'},400);await post('/api/ai/chat',{mode:'sales-reply',leadId:'lead-fixture',context:{price:'forged'}},400);await post('/api/ai/chat',{mode:'sales-reply'},400);await post('/api/ai/chat',{mode:'sales-reply',leadId:'lead-fixture',message:'fake price'},400);assert.equal(downstream,0);await post('/api/ai/chat',{mode:'sales-reply',leadId:'lead-fixture'},200);await post('/api/ai/chat',{message:'hello'},200);await post('/api/ai/reply-review',{reviewText:'Good service',rating:5},200);await post('/api/ai/reply-review',{reviewText:'Good service',rating:null},200);
 const source=await fs.readFile('server.ts','utf8'),draftRoutes=await fs.readFile('server/aiDraftRoutes.ts','utf8');
 for(const kind of ['chat','review','marketing'])assert.ok(draftRoutes.includes("generateWorkspaceDraft(req,res,'"+kind+"'"));
 assert.ok(source.includes('registerAiConversationRoutes(app,')&&source.includes('registerAiMarketingRoutes(app,'));
 assert.ok(source.includes('systemInstruction:system'));assert.ok(draftRoutes.includes('systemInstruction:system'));
 for(const file of [source,draftRoutes]){assert.ok(!file.includes('JSON.stringify(res.locals.aiCompany)'));assert.ok(!file.includes('reinforce reliability, warranty'));}
 console.log('Knowledge consumers: authorized three-route admission, approved/manual scope, strict body bounds, private provenance/model token journal, conflict refusal, stale-result discard, audit failure boundaries and malformed provider-response refusal passed with zero real provider calls.');
}finally{await new Promise<void>(r=>server.close(()=>r()));}

facts=[fact];const beforeLimit=calls;await assert.rejects(generateKnowledgeDraft(input,{...deps,admit:async()=>{throw new AgencyError(429,'CLIENT_DAILY_LIMIT');}}),{status:429,code:'CLIENT_DAILY_LIMIT'});assert.equal(calls,beforeLimit);assert.equal(records.at(-1).event,'BLOCKED');

const autonomousContext=autonomousDraftKnowledge('A',[fact],'annual price');
assert.equal(autonomousContext.requiresReview,true);
assert.equal(autonomousContext.reviewFacts[0].value,'INR 25000');
assert.equal(autonomousContext.outputVerified,false);
const unrelatedContext=autonomousDraftKnowledge('A',[fact],'customer feedback');
assert.equal(unrelatedContext.requiresReview,false);
assert.deepEqual(unrelatedContext.reviewFacts,[]);
const pendingContext=autonomousDraftKnowledge('A',[{...fact,status:'DRAFT'}],'annual price');
assert.equal(pendingContext.relatedBlocked,1);
assert.equal(pendingContext.requiresReview,true);
assert.deepEqual(pendingContext.reviewFacts,[]);
assert.throws(()=>autonomousDraftKnowledge('B',[fact],'annual price'),{code:'KNOWLEDGE_CONTEXT_INVALID'});
assert.equal(await autonomousDraftKnowledgeCurrent('A',autonomousContext,null),false);
assert.equal(await autonomousDraftKnowledgeCurrent('A',null,null),false);
assert.equal(await autonomousDraftKnowledgeCurrent('A',undefined,null),true);
console.log('Autonomous draft grounding: matched exact approved values, pending review, cross-workspace refusal and missing SQL fences.');

const savedLead={id:'lead-fixture',service:'Annual price',notes:'Please quote the annual fee',stage:'new'};
let leadContext={...savedLead},modelCalls=0;
const salesInput={pool,company:'A',actor:'actor',leadId:savedLead.id,sessionCurrent:async()=>true,generate:async()=>{modelCalls++;return 'Not expected for exact pricing';}};
const salesDeps={readLead:async(_pool:any,company:string,id:string)=>{assert.equal(company,'A');assert.equal(id,savedLead.id);return {...leadContext};},draftDeps:{...deps,read:async()=>[fact]}};
const exactSales=await generateSalesLeadDraft(salesInput,salesDeps);
assert.equal(exactSales.text,fact.value);assert.equal(exactSales.companyId,'A');assert.equal(exactSales.leadId,savedLead.id);assert.equal(modelCalls,0);
leadContext={...savedLead,service:'Consultation',notes:'Please provide information'};
const generatedSales=await generateSalesLeadDraft({...salesInput,generate:async(prompt,facts)=>{assert.match(prompt,/Consultation/);assert.match(facts,/INR 25000/);return 'Thank you for your inquiry. How can we assist?';}},salesDeps);
assert.match(generatedSales.text,/Thank you/);
await assert.rejects(generateSalesLeadDraft({...salesInput,generate:async()=>{leadContext={...leadContext,stage:'contacted'};return 'Stale lead draft';}},salesDeps),{code:'KNOWLEDGE_DRAFT_ACCESS_CHANGED'});
await assert.rejects(generateSalesLeadDraft({...salesInput,generate:async()=> 'x'.repeat(4097)},salesDeps),{code:'AI_DRAFT_RESPONSE_INVALID'});
await assert.rejects(generateSalesLeadDraft({...salesInput,sessionCurrent:async()=>false},salesDeps),{code:'KNOWLEDGE_DRAFT_ACCESS_CHANGED'});
console.log('Sales reply: saved lead scope, exact approved quote, no invented contact authority, stale lead and oversized output fences.');

 // Pricing retrieval and omission checks must agree in all supported user languages.
 for(const topic of ['Annual fee','Annual keemat','Kitna daam','वार्षिक शुल्क कितना है?','कीमत क्या है?']){
  const quote=await generateKnowledgeDraft({...input,kind:'chat',topic,generate:async()=>{throw Error('Exact quote must bypass provider');}},pricedTerms);
  assert.equal(quote.text,'INR 25000 per year excluding GST');
 }
 const hindiSales=await generateKnowledgeDraft({...input,kind:'sales',topic:'दाम कितना है?',generate:async()=>{throw Error('Exact quote must bypass provider');}},pricedTerms);
 assert.equal(hindiSales.text,'INR 25000 per year excluding GST');
 for(const caption of ['Annual fee 90000','वार्षिक शुल्क ९००००','90000/-','90,000 रुपये','९०००० रु.','90000 INR','90,000 rupees']){
  await assert.rejects(generateKnowledgeDraft({...input,kind:'marketing',topic:'General update',generate:async()=>JSON.stringify({caption})},pricedTerms),{code:'AI_DRAFT_UNSUPPORTED_PRICE'});
 }
 const plainQuoteDeps={...deps,read:async()=>[{...fact,value:'25000 per year excluding GST'}]};
 await assert.rejects(generateKnowledgeDraft({...input,kind:'marketing',topic:'Annual keemat',generate:async()=>JSON.stringify({caption:'Ask for a quote'})},plainQuoteDeps),{code:'AI_DRAFT_APPROVED_PRICE_TERMS_CHANGED'});
 const exactPlain=await generateKnowledgeDraft({...input,kind:'marketing',topic:'Annual keemat',generate:async()=>JSON.stringify({caption:'25000 per year excluding GST'})},plainQuoteDeps);
 assert.equal(JSON.parse(exactPlain.text).caption,'25000 per year excluding GST');
 await assert.rejects(generateKnowledgeDraft({...input,kind:'chat',topic:'दाम कितना है?'},{...deps,read:async()=>[{...fact,status:'DRAFT'}]}),{code:'KNOWLEDGE_REVIEW_REQUIRED'});
 console.log('Pricing language and brochure notation: Hindi/Hinglish exact quotes, unmarked approved terms, numeric suffixes and pending facts verified.');
