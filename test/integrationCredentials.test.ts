import assert from 'node:assert/strict';
import {resolveIntegrationInput,explicitIntegrationCompany} from '../server/integrationAccess';
import {inspectDomainIntegration} from '../server/domainIntegrationEvidence';
import {publicIntegrationCheck} from '../server/integrationCheckResult';
import {maskIntegrationCredentials} from '../shared/integrationCredentials';
let reads=0;const deps={access:async(_:any,company:string)=>({authorized:company==='A',status:403}),read:async(company:string,provider:string)=>{reads++;if(provider!=='smtp')return null;return {company_id:company,provider,credentials:{smtpPass:'private-smtp-password',apiKey:'private-key',provider:'smtp'}};}};
for(const query of [{},{companyId:'A',company_id:'B'},{companyId:['A']},{companyId:'A',unknown:'field'}])assert.throws(()=>explicitIntegrationCompany(query));assert.equal(explicitIntegrationCompany({company_id:'A'}),'A');
await assert.rejects(resolveIntegrationInput({provider:'smtp',credentials:{}},{},deps));assert.equal(reads,0);
await assert.rejects(resolveIntegrationInput({companyId:'B',provider:'smtp',credentials:{}},{},deps));assert.equal(reads,0);
for(const credentials of [{nested:{secret:'private'}},{apiKey:'enc:v1:fake'},{apiKey:'x'.repeat(16385)}])await assert.rejects(resolveIntegrationInput({companyId:'A',provider:'smtp',credentials},{},deps));
const resolved=await resolveIntegrationInput({companyId:'A',provider:'smtp',credentials:{smtpPass:'••••••••'}},{},deps);assert.equal(resolved.credentials.smtpPass,'private-smtp-password');assert.equal(resolved.credentials.apiKey,'private-key');
const masked=maskIntegrationCredentials({smtpPass:'1234567',apiKey:'short',login:'api-key-in-login',siteUrl:'https://public.example.invalid',nested:{token:'private'}});assert.equal(masked.smtpPass,'••••••••');assert.equal(masked.login,'••••••••');assert.equal(masked.nested,'');assert.ok(!JSON.stringify(masked).includes('1234567'));
const read=publicIntegrationCheck({success:true,message:'private-api-key',details:{accessToken:'private'}});assert.ok(!JSON.stringify(read).includes('private'));assert.equal(read.status,'CONNECTION_CHECK_PASSED');assert.equal(publicIntegrationCheck({success:false,error:'private-url'}).status,'CHECK_FAILED');assert.equal(publicIntegrationCheck({success:false,status:'NOT_VERIFIED'}).success,false);
let dnsCalls=0;const domainDeps={domains:async()=>[{company_id:'A',domain:'example.invalid',cname_target:'target.invalid',a_record_target:'1.2.3.4',dns_txt_record:'proof'}],verify:async()=>{dnsCalls++;return {verified:true,unavailable:false};}};
for(const value of ['http://example.invalid','https://127.0.0.1','https://[::1]','https://example.invalid/redirect','https://user:pass@example.invalid','https://example.invalid:8443','https://example.invalid/?url=http://metadata'])await assert.rejects(inspectDomainIntegration('A',value,domainDeps));assert.equal(dnsCalls,0);
const proof=await inspectDomainIntegration('A','https://example.invalid',domainDeps);assert.equal(proof.sslState,'UNVERIFIED');assert.equal(proof.status,'DNS_OBSERVED');await assert.rejects(inspectDomainIntegration('B','https://example.invalid',domainDeps));assert.equal(dnsCalls,1);
await assert.rejects(inspectDomainIntegration('A','https://example.invalid',{...domainDeps,verify:async()=>({unavailable:true})}));
console.log('Integration boundaries: mandatory tenant before reads, string/budget/ciphertext bounds, scoped masked-secret reuse, complete SMTP/login masking, provider DTO redaction, registered-domain-only DNS with no URL fetch or TLS claim passed.');

import express from 'express';
import {registerIntegrationCheckRoutes,registerIntegrationMutationRoutes} from '../server/integrationManagementRoutes';
const managementApp=express();managementApp.use(express.json());let stored:any=null,providerCalls=0,saves=0,removes=0,repoReads=0;
const sharedDeps={
 getAuthUserFromRequest:async(req:import('express').Request)=>req.headers.authorization?{id:'actor'} as any:null,
 verifyCompanyWorkspaceAccess:async(_:any,company:string)=>({authorized:company==='A',status:403,error:'Denied'}),
 getCompanyIntegration:async(company:string,provider:string)=>{assert.equal(company,'A');repoReads++;return stored?.provider===provider?stored:null;}
};
registerIntegrationCheckRoutes(managementApp,{...sharedDeps,getCustomDomainsByCompany:async()=>[],verifyDomainDns:async()=>{throw Error('unexpected DNS');},checkGoogleBusinessAccess:async()=>{throw Error('unexpected OAuth');},fetch:async(url)=>{providerCalls++;assert.match(String(url),/^https:\/\/api\.telegram\.org\/botfixture-token\/getMe$/);return new Response(JSON.stringify({ok:true,result:{username:'fixture-bot',first_name:'Fixture'}}));}});
registerIntegrationMutationRoutes(managementApp,{...sharedDeps,saveCompanyIntegration:async(company,provider,data)=>{saves++;stored={id:'saved',company_id:company,provider,...data};return stored;},deleteCompanyIntegration:async(company,provider)=>{assert.equal(company,'A');removes++;if(stored?.provider!==provider)return false;stored=null;return true;}});
const managementServer=managementApp.listen(0,'127.0.0.1');await new Promise<void>(r=>managementServer.once('listening',r));
try{
 const origin='http://127.0.0.1:'+(managementServer.address() as any).port+'/api/integrations';
 const call=async(method:string,path:string,status:number,body?:any,auth=true)=>{const response=await fetch(origin+path,{method,headers:{'Content-Type':'application/json',...(auth?{Authorization:'fixture'}:{})},...(body?{body:JSON.stringify(body)}:{})});assert.equal(response.status,status);const data=await response.json();assert.ok(!JSON.stringify(data).includes('fixture-token'));return data;};
 const valid={companyId:'A',provider:'telegram_bot',credentials:{botToken:'fixture-token'}};
 await call('POST','/test',401,valid,false);await call('POST','/test',403,{...valid,companyId:'B'});await call('POST','/save',403,{...valid,companyId:'B'});assert.deepEqual([repoReads,providerCalls,saves],[0,0,0]);
 const saved=await call('POST','/save',200,valid);assert.equal(saved.integration.status,'saved');assert.equal(saved.integration.credentials.botToken,'••••••••');
 assert.equal((await call('POST','/test',200,{...valid,credentials:{botToken:'••••••••'}})).status,'CONNECTION_CHECK_PASSED');assert.equal(providerCalls,1);
 await call('DELETE','/telegram_bot?companyId=B',403);await call('DELETE','/telegram_bot',400);assert.equal(removes,0);
 await call('DELETE','/telegram_bot?companyId=A',200);await call('DELETE','/telegram_bot?companyId=A',404);assert.deepEqual([saves,removes],[1,2]);
}finally{await new Promise<void>(r=>managementServer.close(()=>r()));}
console.log('Integration HTTP: authorization before storage/provider, masked saved credentials, scoped verification and deletion contracts covered.');
