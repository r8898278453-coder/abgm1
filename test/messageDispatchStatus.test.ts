import {isConfirmedMessageAcceptance} from '../shared/whatsAppOutcomes';
import assert from 'node:assert/strict';
import express from 'express';
import {registerMessageDispatchStatus} from '../server/messageDispatchStatus';
import {messageRequestKey} from '../src/services/messageRequestKeys';
assert.equal(isConfirmedMessageAcceptance({success:true,status:'API_ACCEPTED',requestKey:'a'.repeat(64),messageId:'id'},'a'.repeat(64)),true);assert.equal(isConfirmedMessageAcceptance({success:true,status:'API_ACCEPTED',requestKey:'b'.repeat(64),messageId:'id'},'a'.repeat(64)),false);assert.equal(isConfirmedMessageAcceptance({success:true,requestKey:'a'.repeat(64),messageId:'id'},'a'.repeat(64)),false);
const previous=Object.getOwnPropertyDescriptor(globalThis,'sessionStorage');const values=new Map<string,string>();Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:{getItem:(key:string)=>values.get(key)||null,setItem:(key:string,value:string)=>values.set(key,value),removeItem:(key:string)=>values.delete(key)}});
try{
 const ordered=await messageRequestKey('actor:order',{z:1,a:{b:2,a:3}});assert.equal((await messageRequestKey('actor:order',{a:{a:3,b:2},z:1})).key,ordered.key);
 const first=await messageRequestKey('actor:A',{message:'private-message'}),repeat=await messageRequestKey('actor:A',{message:'private-message'}),other=await messageRequestKey('actor:B',{message:'private-message'});assert.equal(first.key,repeat.key);assert.notEqual(first.key,other.key);assert.match(first.key,/^[a-f0-9]{64}$/);assert.ok(!JSON.stringify([...values]).includes('private-message'));first.clear();assert.notEqual((await messageRequestKey('actor:A',{message:'private-message'})).key,first.key);
 Object.defineProperty(globalThis,'sessionStorage',{configurable:true,get:()=>{throw new Error('denied');}});await assert.rejects(messageRequestKey('actor:C',{}),/storage unavailable/);
}finally{if(previous)Object.defineProperty(globalThis,'sessionStorage',previous);else delete (globalThis as any).sessionStorage;}
const app=express();let reads=0,fail=false;
registerMessageDispatchStatus(app,{auth:async req=>req.headers.authorization?{id:'actor'} as any:null,access:async(_,company)=>({authorized:company==='A',status:403}),timeline:async()=>({readOnly:true,receipts:[]}),read:async(_,key)=>{reads++;if(fail)throw new Error('private-sql-detail');return key==='b'.repeat(64)?null:{status:'UNKNOWN',providerId:null,needsReview:true};}});
const server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));
try{
 const port=(server.address() as any).port;async function get(company:string,key:string,status:number,auth=true){const response=await fetch(`http://127.0.0.1:${port}/api/companies/${company}/message-dispatch/${key}`,{headers:auth?{Authorization:'fixture'}:{}});assert.equal(response.status,status);return {cache:response.headers.get('cache-control'),body:await response.json()};}
 await get('A','a'.repeat(64),401,false);await get('B','a'.repeat(64),403);await get('A','bad',400);await get('A','a'.repeat(64)+'?actor=x',400);assert.equal(reads,0);
 await get('A','a'.repeat(64)+'/receipts',401,false);await get('B','a'.repeat(64)+'/receipts',403);const timeline=await get('A','a'.repeat(64)+'/receipts',200);assert.equal(timeline.cache,'no-store');assert.equal(timeline.body.receiptEvidence.readOnly,true);
 const found=await get('A','a'.repeat(64),200);assert.equal(found.cache,'no-store');assert.equal(found.body.dispatch.status,'UNKNOWN');await get('A','b'.repeat(64),404);fail=true;assert.ok(!JSON.stringify((await get('A','a'.repeat(64),503)).body).includes('private-sql'));
 console.log('Message status: scoped retry keys/private payload exclusion, auth/owner/strict lookup, no-store UNKNOWN metadata, missing rows and redacted failure passed.');
}finally{await new Promise<void>(resolve=>server.close(()=>resolve()));}

import {registerWhatsAppSendRoutes,registerWhatsAppBroadcastRoutes,registerMetaStatusRoutes} from '../server/channelDispatchRoutes';
import {runWhatsAppBroadcast} from '../server/whatsAppBroadcast';
import {verifyMetaWebhookHandshake} from '../server/metaWhatsAppService';
const channelApp=express();channelApp.use(express.json());
let configured=false,dispatches=0,providerCalls=0,permit=true;
const sender={phoneNumberId:'12345678901',accessToken:'fixture-private-token',wabaId:'12345678902',appSecret:'',webhookSecret:''};
const channelDeps:Parameters<typeof registerWhatsAppSendRoutes>[1]={
 getAuthUserFromRequest:async req=>req.headers.authorization?{id:'actor'} as any:null,
 resolveUserCompanyId:async(_,company)=>company==='A'?{status:200,companyId:'A'}:{status:403,error:'Denied'},
 getDbPool:async()=>({} as any),agencyClientAccess:async()=>({authorized:permit} as any),
 resolveWhatsAppCredentials:async()=>({...sender,configured}),
 dispatchMessageIntent:async(_pool,company,key,input,send,actor)=>{dispatches++;assert.equal(company,'A');assert.equal(actor,'actor');return {...await send({opaqueCallbackData:'fixture'}),requestKey:key,reused:false};},
 sendWhatsAppCloudMessage:async(_credentials,options,deps)=>{assert.equal(options.companyId,'A');if(!await deps?.canSend?.())return {success:false,status:'PAUSED',error:'Paused'} as any;providerCalls++;return {success:true,messageId:'fixture-message'} as any;}
};
registerWhatsAppSendRoutes(channelApp,channelDeps);
registerWhatsAppBroadcastRoutes(channelApp,{...channelDeps,runWhatsAppBroadcast,verifyMetaWebhookHandshake:input=>verifyMetaWebhookHandshake({...input,expectedToken:'fixture-verify'})});
registerMetaStatusRoutes(channelApp,{...channelDeps,resolveMetaSocialCredentials:async()=>({configured,pageId:'12345678903',instagramId:'12345678904',accessToken:sender.accessToken,appSecret:''})});
const channelServer=channelApp.listen(0,'127.0.0.1');await new Promise<void>(r=>channelServer.once('listening',r));
try{
 const base='http://127.0.0.1:'+(channelServer.address() as any).port+'/api/';
 const call=async(path:string,status:number,body?:any,auth=true)=>{const response=await fetch(base+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',...(auth?{Authorization:'fixture'}:{})},...(body?{body:JSON.stringify(body)}:{})});assert.equal(response.status,status);const data=await response.json();assert.ok(!JSON.stringify(data).includes(sender.accessToken));return data;};
 const input={companyId:'A',requestKey:'a'.repeat(64),to:'9999999999',message:'Fixture'};
 await call('whatsapp/status?companyId=A',401,undefined,false);await call('meta/status?companyId=B',403);assert.equal((await call('whatsapp/status?companyId=A',200)).status,'NOT_CONFIGURED');
 await call('whatsapp/send',403,{...input,companyId:'B'});assert.equal((await call('whatsapp/send',400,input)).status,'NOT_CONFIGURED');assert.equal(dispatches,0);
 configured=true;assert.equal((await call('meta/status?companyId=A',200)).status,'CONFIGURED');permit=false;assert.equal((await call('whatsapp/send',423,input)).status,'PAUSED');assert.equal(providerCalls,0);
 permit=true;const sent=await call('whatsapp/send',200,input);assert.equal(sent.status,'API_ACCEPTED');assert.equal(sent.requestKey,input.requestKey);assert.equal(sent.messageId,'fixture-message');
 await call('whatsapp/broadcast',200,{companyId:'A',requestKey:'b'.repeat(64),recipients:['9999999999'],message:'Fixture'});assert.deepEqual([dispatches,providerCalls],[3,2]);
 const ok=await fetch(base+'whatsapp/webhook?hub.mode=subscribe&hub.verify_token=fixture-verify&hub.challenge=challenge');assert.equal(ok.status,200);assert.equal(await ok.text(),'challenge');
 assert.equal((await fetch(base+'whatsapp/webhook?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=challenge')).status,403);
}finally{await new Promise<void>(r=>channelServer.close(()=>r()));}
console.log('Channel HTTP: existing scoped status/send/broadcast, dispatch gate and webhook handshake exercised with fake transport.');
