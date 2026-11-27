import assert from 'node:assert/strict';import {chromium} from 'playwright-core';import {createServer} from 'vite';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
const cacheDir=await fs.mkdtemp(path.join(os.tmpdir(),'abgm1-session-vite-')),vite=await createServer({cacheDir,server:{host:'127.0.0.1',port:0},logLevel:'error'});await vite.listen();let browser:any,release:(()=>void)|undefined;
try{const origin=`http://127.0.0.1:${(vite.httpServer!.address() as any).port}`;browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,args:['--no-sandbox']});const context=await browser.newContext({serviceWorkers:'block'});await context.addCookies([{name:'fixture_cookie',value:'private-cookie-fixture',url:origin,httpOnly:true,sameSite:'Strict'}]);let heldSignal:(()=>void)|undefined;const heldStarted=new Promise<void>(r=>{heldSignal=r;});const headers:any[]=[];await context.route('**/*',async route=>{const url=new URL(route.request().url());if(url.origin!==origin){await route.abort();return;}if(url.pathname==='/'){await route.fulfill({contentType:'text/html',body:'<h1>Session fixture</h1>'});return;}if(url.pathname.startsWith('/api/')){headers.push(await route.request().allHeaders());if(url.pathname.endsWith('/held')){heldSignal?.();await new Promise<void>(r=>{release=r;});}await route.fulfill({contentType:'application/json',body:'{"success":true}'});return;}await route.continue();});const page=await context.newPage();await page.goto(origin);await page.evaluate(async()=>{const auth=await import(/* @vite-ignore */ String('/src/services/authService.ts'));auth.setStoredSession('cookie-session:first',{id:'cookie-user'} as any);localStorage.setItem('abga_session_csrf','fixture-csrf');await auth.apiRequest('/api/transport',{method:'POST',body:'{}'});});assert.equal(headers[0].authorization,undefined);assert.equal(headers[0]['x-csrf-token'],'fixture-csrf');assert.match(headers[0].cookie,/fixture_cookie/);assert.equal(await page.evaluate(()=>document.cookie),'');const pending=page.evaluate(async()=>{const auth=await import(/* @vite-ignore */ String('/src/services/authService.ts'));return auth.apiRequest('/api/held').then(()=>false,()=>true);});await heldStarted;await page.evaluate(async()=>{const auth=await import(/* @vite-ignore */ String('/src/services/authService.ts'));auth.setStoredSession('cookie-session:next',{id:'next-user'} as any);});release?.();release=undefined;assert.equal(await pending,true);await page.evaluate(async()=>{const auth=await import(/* @vite-ignore */ String('/src/services/authService.ts'));auth.clearStoredSession();await auth.apiRequest('/api/after-logout');});const last=headers.at(-1);assert.equal(last.authorization,undefined);assert.equal(last.cookie,undefined);assert.equal(last['x-csrf-token'],undefined);await page.evaluate(async()=>{
 const auth=await import(/* @vite-ignore */ String('/src/services/authService.ts'));
 auth.setStoredSession('cookie-session:upload',{id:'upload-user'} as any);
 localStorage.setItem('abga_session_csrf','upload-csrf');
 await auth.uploadCompanyAssetApi('fixture',new File(['fixture'],'photo.png',{type:'image/png'}),'photo');
});
const uploadHeaders=headers.at(-1);
assert.match(uploadHeaders['content-type'],/^multipart\/form-data; boundary=/);
assert.equal(uploadHeaders['x-csrf-token'],'upload-csrf');
assert.match(uploadHeaders.cookie,/fixture_cookie/);
const requestCount=headers.length;
const refused=await page.evaluate(async()=>{
 const {sessionRequest}=await import(/* @vite-ignore */ String('/src/services/sessionRequest.ts'));
 return sessionRequest('//example.invalid/api').then(()=>false,()=>true);
});
assert.equal(refused,true);
assert.equal(headers.length,requestCount);
console.log('Browser session transport: cookie/CSRF without local bearer, HttpOnly cookie unreadable, late actor rejection and logged-out requests omit cookies passed.');
}finally{release?.();await browser?.close();await vite.close();await fs.rm(cacheDir,{recursive:true,force:true});}
