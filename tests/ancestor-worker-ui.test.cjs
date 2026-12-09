const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs'),http=require('node:http'),path=require('node:path');
(async()=>{
 const root=path.resolve(__dirname,'..');
 const ancestorHtml='<h1>Ancestor app fixture</h1><script>navigator.serviceWorker.register("/ancestor-worker.js",{scope:"/"})</script>';
 const ancestorWorker=`self.addEventListener('install',e=>e.waitUntil(caches.open('ancestor-app-fixture').then(c=>c.addAll(['/ancestor-host.html']))));self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));self.addEventListener('fetch',e=>{if(e.request.method!=='GET'||new URL(e.request.url).origin!==location.origin)return;e.respondWith((async()=>{const cache=await caches.open('ancestor-app-fixture');try{const response=await fetch(e.request);if(response.ok)await cache.put(e.request,response.clone());return response}catch{return (await cache.match(e.request))||Response.error()}})())});`;
 const server=http.createServer((req,res)=>{
  const url=new URL(req.url,'http://localhost');
  if(url.pathname==='/ancestor-host.html'){res.writeHead(200,{'Content-Type':'text/html'});res.end(ancestorHtml);return;}
  if(url.pathname==='/ancestor-worker.js'){res.writeHead(200,{'Content-Type':'application/javascript'});res.end(ancestorWorker);return;}
  if(url.pathname==='/matcha/service-worker.js'){res.writeHead(503,{'Content-Type':'application/javascript'});res.end('Ordinary worker registration unavailable');return;}
  if(!url.pathname.startsWith('/matcha/')){res.writeHead(404);res.end();return;}
  const file=path.resolve(root,url.pathname.slice('/matcha/'.length)||'index.html');
  if(!file.startsWith(root+path.sep)){res.writeHead(403);res.end();return;}
  fs.readFile(file,(err,data)=>{res.writeHead(err?404:200,{'Content-Type':file.endsWith('.js')?'application/javascript':file.endsWith('.css')?'text/css':file.endsWith('.html')?'text/html':'application/octet-stream'});res.end(err?'Not found':data)});
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 let browser;
 try{
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']});
  const context=await browser.newContext({viewport:{width:390,height:844}});
  await context.route('https://fonts.**',route=>route.abort());
  await context.addInitScript(()=>{
   const update=ServiceWorkerRegistration.prototype.update;
   ServiceWorkerRegistration.prototype.update=function(...args){const scopes=JSON.parse(sessionStorage.getItem('fixture-updates')||'[]');sessionStorage.setItem('fixture-updates',JSON.stringify([...scopes,this.scope]));return update.apply(this,args)};
  });
  const origin='http://127.0.0.1:'+server.address().port,ancestor=await context.newPage(),app=await context.newPage();
  await ancestor.goto(origin+'/ancestor-host.html');
  await ancestor.evaluate(async()=>{await navigator.serviceWorker.ready;if(!navigator.serviceWorker.controller)await new Promise(resolve=>navigator.serviceWorker.addEventListener('controllerchange',resolve,{once:true}))});
  await app.goto(origin+'/matcha/index.html');
  assert.equal(await app.evaluate(async()=>(await navigator.serviceWorker.getRegistration(new URL('./',location.href))).scope),origin+'/');
  await app.locator('[data-nav="form"]').first().click();await app.locator('#f-company').fill('Synthetic producer');await app.locator('#f-name').fill('Synthetic ancestor-scope matcha');await app.getByRole('button',{name:'Save Entry',exact:true}).click();
  await app.locator('[data-nav="list"]').first().click();
  async function registrations(){return app.evaluate(async()=>(await navigator.serviceWorker.getRegistrations()).map(r=>({scope:r.scope,script:r.active?.scriptURL,state:r.active?.state})))}
  const before=await registrations();assert.equal(before.length,1);
  await context.setOffline(true);await app.reload();await app.getByText('Synthetic ancestor-scope matcha',{exact:true}).waitFor();await ancestor.reload();await ancestor.getByRole('heading',{name:'Ancestor app fixture'}).waitFor();
  await context.setOffline(false);await app.locator('[data-nav="settings"]').first().click();app.once('dialog',dialog=>dialog.accept());await app.locator('#force-update-btn').click();await app.waitForURL(url=>url.searchParams.has('_v'));await app.getByText('Synthetic ancestor-scope matcha',{exact:true}).waitFor();
  assert.deepEqual(await app.evaluate(()=>JSON.parse(sessionStorage.getItem('fixture-updates')||'[]')),[]);
  assert.deepEqual(await registrations(),before);assert.deepEqual(await app.evaluate(()=>caches.keys()),['ancestor-app-fixture']);
  await context.setOffline(true);await app.reload();await app.getByText('Synthetic ancestor-scope matcha',{exact:true}).waitFor();await ancestor.reload();await ancestor.getByRole('heading',{name:'Ancestor app fixture'}).waitFor();
  assert.deepEqual(await registrations(),before);
  await context.close();
  console.log('Matcha390x844 ancestor registration: ordinary own-worker registration503 leaves broader controlling worker intact; manual update skips ancestor scope, both local apps remain offline-capable and synthetic entry persists.');
 }finally{await browser?.close();await new Promise(resolve=>server.close(resolve))}
})().catch(e=>{console.error(e);process.exitCode=1});
