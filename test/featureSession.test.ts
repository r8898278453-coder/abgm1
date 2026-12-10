import assert from 'node:assert/strict';
import {createWorkspaceRequestScope} from '../src/services/workspaceRequestScope';
import {captureFeatureSession,featureSessionRevision,notifyFeatureSessionChanged,subscribeFeatureSession,USER_SESSION_KEY,ACTIVE_COMPANY_STORAGE_KEY,FEATURE_SESSION_EVENT} from '../src/services/featureSession';
const original={window:(globalThis as any).window,localStorage:(globalThis as any).localStorage};const values=new Map<string,string>(),storage={getItem:(k:string)=>values.get(k)??null,setItem:(k:string,v:string)=>values.set(k,v),removeItem:(k:string)=>values.delete(k)},target=new EventTarget();(globalThis as any).window=target;(globalThis as any).localStorage=storage;
try{const initial=featureSessionRevision();assert.equal(featureSessionRevision(),initial);let notices=0;const unsubscribe=subscribeFeatureSession(()=>notices++);let eventPayload:any;target.addEventListener(FEATURE_SESSION_EVENT,(e:any)=>eventPayload=e.detail);
 for(const [key,value]of [['abga_auth_token','PRIVATE_TOKEN'],[USER_SESSION_KEY,JSON.stringify({id:'A'})]]){const before=featureSessionRevision();storage.setItem(key,value);notifyFeatureSessionChanged();assert.ok(featureSessionRevision()>before);assert.equal(featureSessionRevision(),featureSessionRevision());}assert.equal(notices,2);const clientIndependent=featureSessionRevision();storage.setItem(ACTIVE_COMPANY_STORAGE_KEY,'other-tab-client');assert.equal(featureSessionRevision(),clientIndependent);assert.equal(eventPayload,undefined);assert.equal(typeof featureSessionRevision(),'number');
 const unchanged=featureSessionRevision();storage.setItem('unrelated','value');const send=(key:string|null)=>{const e=new Event('storage');Object.defineProperties(e,{storageArea:{value:storage},key:{value:key}});target.dispatchEvent(e);};send('unrelated');assert.equal(notices,2);assert.equal(featureSessionRevision(),unchanged);send('abga_auth_token');assert.equal(notices,3);send(null);assert.equal(notices,4);
 storage.setItem('abga_auth_token','rotated');notifyFeatureSessionChanged();assert.ok(featureSessionRevision()>unchanged);unsubscribe();notifyFeatureSessionChanged();assert.equal(notices,5);storage.setItem(USER_SESSION_KEY,'invalid-json');assert.doesNotThrow(()=>featureSessionRevision());
 storage.setItem(USER_SESSION_KEY,JSON.stringify({id:'A'}));notifyFeatureSessionChanged();
 const first=createWorkspaceRequestScope('company-a');assert.equal(first.isCurrent(),true);storage.setItem(ACTIVE_COMPANY_STORAGE_KEY,'other-tab');notifyFeatureSessionChanged();assert.equal(first.isCurrent(),true);
 first.cancel();assert.equal(first.signal.aborted,true);assert.equal(first.isCurrent(),false);
 const next=createWorkspaceRequestScope('company-b');storage.setItem(USER_SESSION_KEY,JSON.stringify({id:'B'}));notifyFeatureSessionChanged();assert.equal(next.signal.aborted,true);assert.equal(next.isCurrent(),false);
 const last=createWorkspaceRequestScope('company-b');storage.setItem('abga_auth_token','new-session');notifyFeatureSessionChanged();assert.equal(last.signal.aborted,true);assert.equal(last.isCurrent(),false);
 const abort=new AbortController(),captured=captureFeatureSession(abort.signal);captured.assertCurrent();abort.abort();assert.throws(()=>captured.assertCurrent(),/cancelled/);
 const actorFence=captureFeatureSession();storage.setItem(USER_SESSION_KEY,JSON.stringify({id:'C'}));assert.throws(()=>actorFence.assertCurrent(),/Session changed/);
 console.log('Feature session: stable numeric scope, token/actor rotations and independent client tabs, same-tab and filtered cross-tab events, no credential event payload, subscription cleanup and corrupt storage tolerance passed.');
}finally{for(const [key,value]of Object.entries(original))if(value===undefined)delete(globalThis as any)[key];else(globalThis as any)[key]=value;}

// AST inventory reports transport and workspace-save owners without treating public forms or billing as authenticated feature clients.
import {readdirSync,readFileSync} from 'node:fs';
import ts from 'typescript';
function frontendFiles(root:string):string[]{return readdirSync(root,{withFileTypes:true}).flatMap(entry=>entry.isDirectory()?frontendFiles(root+'/'+entry.name):(entry.name.endsWith('.ts')||entry.name.endsWith('.tsx'))?[root+'/'+entry.name]:[]);}
const transportOwners:{path:string;fetch:number;save:number;storageWrites:number;token:number}[]=[];
const inspectedFrontendFiles=frontendFiles('src').sort();
assert.ok(inspectedFrontendFiles.length>50,'Frontend ownership audit must inspect the application source tree');
for(const path of inspectedFrontendFiles){const ast=ts.createSourceFile(path,readFileSync(path,'utf8'),ts.ScriptTarget.Latest,true);const row={path,fetch:0,save:0,storageWrites:0,token:0};const visit=(n:ts.Node)=>{if(ts.isCallExpression(n)){const e=n.expression;if(ts.isIdentifier(e)){if(e.text==='fetch')row.fetch++;if(e.text==='saveCompanyData')row.save++;if(e.text==='getStoredToken')row.token++;}else if(ts.isPropertyAccessExpression(e)){if(e.name.text==='fetch')row.fetch++;if(e.name.text==='setItem'&&ts.isIdentifier(e.expression)&&e.expression.text==='localStorage')row.storageWrites++;}}ts.forEachChild(n,visit);};visit(ast);if(row.fetch||row.save||row.storageWrites||row.token)transportOwners.push(row);}
console.log('FRONTEND_TRANSPORT_OWNERS '+JSON.stringify(transportOwners));

assert.ok(transportOwners.some(row=>row.path==='src/services/sessionRequest.ts'&&row.fetch===1),'Canonical transport must be present');
assert.ok(transportOwners.some(row=>row.path==='src/services/workspaceClient.ts'&&row.save===1),'Canonical workspace save owner must be present');
assert.deepEqual(transportOwners.filter(row=>row.save).map(row=>row.path),['src/services/workspaceClient.ts'],'No duplicate workspace save owners');

// Public token-based report intentionally does not carry an authenticated session.
assert.deepEqual(transportOwners.filter(row=>row.fetch).map(row=>row.path),['src/components/ClientReportPage.tsx','src/services/sessionRequest.ts']);
