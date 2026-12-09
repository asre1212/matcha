const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const http=require('node:http');
const path=require('node:path');
(async()=>{
 const root=path.resolve(__dirname,'..');
 let workerRevision=0,failWorker=false,failCheck=false,failInstall=false;
 const workerRequests={matcha:0,sibling:0};
 const siblingHtml='<h1>Sibling journal fixture</h1><script>navigator.serviceWorker.register("./worker.js")</script>';
 const siblingWorker=`self.addEventListener('install',e=>e.waitUntil(caches.open('sibling-fixture-v1').then(c=>c.addAll(['./index.html']))));self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));self.addEventListener('fetch',e=>{if(e.request.mode==='navigate')e.respondWith(fetch(e.request).catch(()=>caches.open('sibling-fixture-v1').then(c=>c.match('./index.html'))))});`;
 const server=http.createServer((req,res)=>{
  const url=new URL(req.url,'http://localhost');
  if(url.pathname==='/sibling/worker.js'){workerRequests.sibling++;res.writeHead(200,{'Content-Type':'application/javascript'});res.end(siblingWorker);return;}
  if(url.pathname.startsWith('/sibling/')){res.writeHead(200,{'Content-Type':'text/html'});res.end(siblingHtml);return;}
  if(!url.pathname.startsWith('/matcha/')){res.writeHead(404);res.end();return;}
  if(url.pathname==='/matcha/service-worker.js'){
   workerRequests.matcha++;
   res.writeHead(failWorker?503:200,{'Content-Type':'application/javascript','Cache-Control':'no-store'});
   res.end(failWorker?'Unavailable':fs.readFileSync(path.join(root,'service-worker.js'),'utf8')+'\n// local update fixture '+workerRevision);return;
  }
  if(failInstall&&url.pathname==='/matcha/icon-512.png'){res.writeHead(503);res.end('Unavailable');return;}
  if(failCheck&&url.searchParams.has('_check')){res.writeHead(503);res.end('Unavailable');return;}
  const relative=url.pathname.slice('/matcha/'.length)||'index.html';
  const file=path.resolve(root,relative);
  if(!file.startsWith(root+path.sep)){res.writeHead(403);res.end();return;}
  fs.readFile(file,(err,data)=>{res.writeHead(err?404:200,{'Content-Type':file.endsWith('.js')?'application/javascript':file.endsWith('.css')?'text/css':file.endsWith('.html')?'text/html':'application/octet-stream'});res.end(err?'Not found':data)});
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 let browser;
 try{
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']});
  const context=await browser.newContext({viewport:{width:390,height:844}});
  await context.route('https://fonts.**',route=>route.abort());
  // Observe explicit page calls separately from browser-initiated worker checks.
  await context.addInitScript(()=>{
   const update=ServiceWorkerRegistration.prototype.update;
   ServiceWorkerRegistration.prototype.update=function(...args){
    const scopes=JSON.parse(sessionStorage.getItem('fixture-manual-update-scopes')||'[]');
    sessionStorage.setItem('fixture-manual-update-scopes',JSON.stringify([...scopes,this.scope]));
    return update.apply(this,args);
   };
  });
  const app=await context.newPage(),sibling=await context.newPage();
  const origin='http://127.0.0.1:'+server.address().port;
  async function controlled(page,url){await page.goto(url);await page.evaluate(async()=>{await navigator.serviceWorker.ready;if(!navigator.serviceWorker.controller)await new Promise(resolve=>navigator.serviceWorker.addEventListener('controllerchange',resolve,{once:true}))})}
  await controlled(app,origin+'/matcha/index.html');
  await controlled(sibling,origin+'/sibling/index.html');
  // Enter ordinary synthetic data through the app's controls.
  await app.locator('[data-nav="form"]').first().click();
  await app.locator('#f-company').fill('Synthetic producer');
  await app.locator('#f-name').fill('Synthetic update matcha');
  await app.locator('#f-notes').fill('Keep this journal note');
  await app.getByRole('button',{name:'Save Entry',exact:true}).click();
  await app.locator('[data-nav="list"]').first().click();
  await app.locator('[data-nav="notebook"]').click();
  await app.locator('#notebook-text').fill('Keep this notebook');
  await app.locator('[data-nav="settings"]').first().click();
  async function snapshot(){return app.evaluate(async()=>({keys:(await caches.keys()).filter(key=>key!=="matcha-fonts-v1").sort(),regs:(await navigator.serviceWorker.getRegistrations()).map(r=>({scope:r.scope,script:r.active?.scriptURL,state:r.active?.state})).sort((a,b)=>a.scope.localeCompare(b.scope)),journal:localStorage.getItem('matcha:journal:v1'),notebook:localStorage.getItem('matcha:notebook:v1')}))}
  const before=await snapshot();assert.equal(before.regs.length,2);
  await context.setOffline(true);
  await app.reload();await sibling.reload();
  await app.locator('[data-nav="list"]').first().click();
  await app.getByText('Synthetic update matcha',{exact:true}).waitFor();
  await sibling.getByRole('heading',{name:'Sibling journal fixture'}).waitFor();
  await app.locator('[data-nav="settings"]').first().click();
  const offlineUrl=app.url();await app.locator('#force-update-btn').click();
  await app.waitForFunction(()=>document.querySelector('#update-status').textContent.includes("Couldn't reach GitHub"));
  assert.equal(app.url(),offlineUrl);assert.deepEqual(await snapshot(),before);
  await context.setOffline(false);
  // A failed worker refresh also keeps both apps and their offline shells.
  failWorker=true;app.once('dialog',dialog=>dialog.accept());
  await app.locator('#force-update-btn').click();
  await app.waitForFunction(()=>document.querySelector('#update-status').textContent.includes('offline copy is kept'));
  assert.equal(app.url(),offlineUrl);assert.deepEqual(await snapshot(),before);
  failWorker=false;failCheck=true;
  await app.locator('#force-update-btn').click();
  await app.waitForFunction(()=>document.querySelector('#update-status').textContent.includes("Couldn't reach GitHub"));
  assert.equal(app.url(),offlineUrl);assert.deepEqual(await snapshot(),before);
  failCheck=false;failInstall=true;workerRevision++;
  app.once('dialog',dialog=>dialog.accept());
  await app.locator('#force-update-btn').click();
  await app.waitForFunction(()=>document.querySelector('#update-status').textContent.includes('offline copy is kept'));
  assert.equal(app.url(),offlineUrl);assert.deepEqual(await snapshot(),before);
  await context.setOffline(true);await app.reload();await sibling.reload();
  await app.locator('[data-nav="list"]').first().click();
  await app.getByText('Synthetic update matcha',{exact:true}).waitFor();
  await sibling.getByRole('heading',{name:'Sibling journal fixture'}).waitFor();
  await context.setOffline(false);failInstall=false;workerRevision++;
  await app.locator('[data-nav="settings"]').first().click();
  const ownRequestsBefore=workerRequests.matcha;
  app.once('dialog',dialog=>dialog.accept());
  await app.locator('#force-update-btn').click();
  await app.waitForURL(url=>url.searchParams.has('_v'));
  await app.getByText('Synthetic update matcha',{exact:true}).waitFor();
  assert.ok(workerRequests.matcha>ownRequestsBefore);
  assert.deepEqual(await app.evaluate(()=>JSON.parse(sessionStorage.getItem('fixture-manual-update-scopes'))),Array(3).fill(origin+'/matcha/'));
  assert.deepEqual(await snapshot(),before);
  await context.setOffline(true);await app.reload();await sibling.reload();
  await app.getByText('Synthetic update matcha',{exact:true}).waitFor();
  await sibling.getByRole('heading',{name:'Sibling journal fixture'}).waitFor();
  assert.deepEqual(await snapshot(),before);
  assert.equal(await app.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await context.close();
  console.log('Matcha390x844 manual updater: two apps offline before/after, exact own worker refresh, sibling cache/registration untouched, failed checks/worker refresh/install retain healthy shell, journal/notebook preserved.');
 }finally{await browser?.close();await new Promise(resolve=>server.close(resolve))}
})().catch(e=>{console.error(e);process.exitCode=1});
