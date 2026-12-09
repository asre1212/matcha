const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const http=require('node:http');
const path=require('node:path');
(async()=>{
 let failNavigation=false;const root=path.resolve(__dirname,'..');
 const server=http.createServer((req,res)=>{
  const url=new URL(req.url,'http://localhost');
  if(failNavigation&&(url.pathname==='/'||url.pathname==='/index.html')){res.writeHead(503,{'Content-Type':'text/html'});res.end('<h1>Maintenance fixture</h1>');return;}
  const file=path.join(root,url.pathname==='/'?'index.html':url.pathname);
  if(!file.startsWith(root+path.sep)){res.writeHead(403);res.end();return;}
  fs.readFile(file,(err,data)=>{res.writeHead(err?404:200,{'Content-Type':file.endsWith('.js')?'application/javascript':file.endsWith('.css')?'text/css':file.endsWith('.html')?'text/html':'application/octet-stream'});res.end(err?'Not found':data)});
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 let browser;
 try{
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']});
  const context=await browser.newContext({viewport:{width:390,height:844}});
  await context.route('https://fonts.**',route=>route.abort());
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  const url='http://127.0.0.1:'+server.address().port+'/index.html';
  await page.goto(url);
  await page.evaluate(async()=>{await navigator.serviceWorker.ready;if(!navigator.serviceWorker.controller)await new Promise(resolve=>navigator.serviceWorker.addEventListener('controllerchange',resolve,{once:true}))});
  await page.evaluate(()=>localStorage.setItem('matcha:journal:v1',JSON.stringify([{id:'offline-fixture',name:'Synthetic offline matcha',company:'Fixture',rating:4,notes:'Synthetic note'}])));
  await page.reload();await page.getByText('Synthetic offline matcha',{exact:true}).waitFor();
  failNavigation=true;
  const failure=await page.reload();assert.equal(failure.status(),200);
  await page.getByText('Synthetic offline matcha',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  const check=await page.evaluate(async()=>({status:(await fetch('/index.html?_check=fixture')).status,keys:await caches.keys()}));
  assert.equal(check.status,503);assert.equal(check.keys.filter(k=>k.startsWith('matcha-shell-v')).length,1);
  await context.setOffline(true);await page.reload();await page.getByText('Synthetic offline matcha',{exact:true}).waitFor();
  assert.equal(await page.locator('body').innerText().then(t=>t.includes('Maintenance fixture')),false);
  assert.deepEqual(errors,[]);
  await context.setOffline(false);
  await page.evaluate(async()=>{for(const key of await caches.keys())if(key.startsWith('matcha-shell-v'))await caches.delete(key)});
  const noCache=await page.reload();assert.equal(noCache.status(),503);await page.getByText('Maintenance fixture').waitFor();
  await context.setOffline(true);await assert.rejects(page.reload());
  await context.close();
  console.log('Matcha 390x844: real worker activation, synthetic entry retention, HTTP503 healthy fallback, _check bypass, true offline reopen, empty-cache503 then offline failure passed.');
 }finally{await browser?.close();await new Promise(resolve=>server.close(resolve))}
})().catch(e=>{console.error(e);process.exitCode=1});
