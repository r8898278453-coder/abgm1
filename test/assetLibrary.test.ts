import assert from 'node:assert/strict';
import {validateAssetLibrary,assetLibraryCsv} from '../shared/assetLibrary';
import {assetReviewInput} from '../server/renderAssets';
const a:any={id:'one',label:'=PRIVATE_LABEL',assetType:'photo',url:'/uploads/A/a.png',revision:'18446744073709551615',reviewStatus:'APPROVED',licenseNote:'PRIVATE_RIGHTS_NOTE',fileState:'MATCHES_REVIEWED_FILE',observedHash:'a'.repeat(64),checkedAtMs:1000,duplicateIds:['two'],recordedDuplicateIds:['two']},b={...a,id:'two',duplicateIds:['one'],recordedDuplicateIds:['one']},report={model:1,companyId:'A',catalogVersion:'b'.repeat(64),catalogSize:2,checkedAtMs:1000,assets:[a,b],nextCursor:null};assert.equal(validateAssetLibrary(report,'A'),report);assert.throws(()=>validateAssetLibrary(report,'B'));for(const bad of [{...a,fileState:'REVOKED'},{...a,observedHash:null},{...a,duplicateIds:['foreign']},{...a,revision:'18446744073709551616'}])assert.throws(()=>validateAssetLibrary({...report,assets:[bad,b]},'A'));
assert.equal(validateAssetLibrary({...report,assets:[{...a,fileState:'FILE_UNAVAILABLE',observedHash:null,duplicateIds:[]},{...b,duplicateIds:[]}]},'A').assets.length,2);const csv=assetLibraryCsv(report,'A');assert.ok(csv.includes("'=PRIVATE_LABEL"));assert.equal(csv.includes('PRIVATE_RIGHTS_NOTE'),false);assert.equal(csv.includes('/uploads/'),false);assert.match(csv,/Asia\/Kolkata/);assert.match(csv,/recorded approval matches may be stale/);
for(const revision of ['0','18446744073709551614','18446744073709551615'])assert.equal(assetReviewInput.safeParse({expectedRevision:revision,decision:'REVOKED',licenseNote:'Reason'}).success,true);for(const revision of ['01','-1','18446744073709551616',1])assert.equal(assetReviewInput.safeParse({expectedRevision:revision,decision:'REVOKED',licenseNote:'Reason'}).success,false);
console.log('Asset library: strict current-file/review/hash/page-match/client contracts, exact uint64 review revisions, private CSV and recorded-vs-observed distinction passed.');
const approval = {expectedRevision:'1',decision:'APPROVED',licenseNote:'Client provided a rights declaration'};
for (const licenseThrough of ['2028-02-29', null, undefined]) {
 assert.ok(assetReviewInput.safeParse({...approval,licenseThrough}).success);
}
for (const licenseThrough of ['2027-02-29', '2026-11-21T18:30:00Z', '21/11/2026', 20261121]) {
 assert.equal(assetReviewInput.safeParse({...approval,licenseThrough}).success,false);
}

assert.ok(assetReviewInput.safeParse({...approval,licenseSource:'THIRD_PARTY_LICENSE'}).success);
assert.equal(assetReviewInput.safeParse({...approval,licenseSource:'UNKNOWN'}).success,false);

import express from 'express';
import {registerBrandAssetRoutes} from '../server/brandAssetRoutes';
const assetApp=express();let uploads=0,creates=0,removes=0,reads=0,withFile=true,canManage=true;
registerBrandAssetRoutes(assetApp,{
 getAuthUserFromRequest:async req=>req.headers.authorization?{id:'actor'} as any:null,
 verifyCompanyWorkspaceAccess:async(_,company,operation)=>({authorized:company==='A'&&(operation==='read'||canManage),status:403,error:'Denied'}),
 runAssetUpload:async(req)=>{uploads++;req.body={asset_type:'logo',label:'Fixture'};if(withFile)req.file={filename:'fixture.png',originalname:'original.png'} as any;},
 createCompanyAsset:async(company,type,url,label)=>{creates++;assert.deepEqual([company,type,url,label],['A','logo','/uploads/A/fixture.png','Fixture']);return {id:'asset',company_id:company,url} as any;},
 getCompanyAssets:async company=>{assert.equal(company,'A');reads++;return [] as any;},
 getCompanyAssetById:async id=>id==='missing'?null:{id,company_id:id==='foreign'?'B':'A',url:id==='foreign-file'?'/uploads/B/fixture.png':id==='traversal'?'/uploads/A/../B/fixture.png':'https://example.invalid/fixture.png'} as any,
 deleteCompanyAsset:async (id,company)=>{assert.equal(company,'A');assert.ok(['asset','uncertain'].includes(id));removes++;return id!=='uncertain';}
});
const assetServer=assetApp.listen(0,'127.0.0.1');await new Promise<void>(r=>assetServer.once('listening',r));
try{
 const base='http://127.0.0.1:'+(assetServer.address() as any).port+'/api/companies/';
 const call=async(method:string,company:string,suffix:string,status:number,auth=true)=>{const response=await fetch(base+company+'/assets'+suffix,{method,headers:auth?{Authorization:'fixture'}:{}});assert.equal(response.status,status);return response.json();};
 await call('POST','A','',401,false);await call('POST','B','',403);assert.equal(uploads,0);
 canManage=false;await call('POST','A','',403);assert.deepEqual((await call('GET','A','',200)).assets,[]);canManage=true;
 withFile=false;await call('POST','A','',400);assert.equal(creates,0);withFile=true;assert.equal((await call('POST','A','',201)).asset.id,'asset');
 await call('GET','B','',403);await call('DELETE','A','/foreign',404);await call('DELETE','A','/missing',404);assert.equal(removes,0);
 await call('DELETE','A','/foreign-file',409);await call('DELETE','A','/traversal',409);assert.equal(removes,0);
 await call('DELETE','A','/uncertain',409);await call('DELETE','A','/asset',200);assert.deepEqual([uploads,creates,reads,removes],[2,1,1,2]);
}finally{await new Promise<void>(r=>assetServer.close(()=>r()));}
console.log('Brand asset HTTP: upload authorization before file parsing, scoped listing, foreign deletion refusal and existing response contracts passed.');
