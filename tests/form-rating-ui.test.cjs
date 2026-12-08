const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs'),http=require('node:http'),path=require('node:path');
(async()=>{
 const root=path.resolve(__dirname,'..');
 const server=http.createServer((req,res)=>{
  const pathname=new URL(req.url,'http://localhost').pathname;
  const file=path.resolve(root,pathname==='/'?'index.html':pathname.slice(1));
  if(!file.startsWith(root+path.sep)){res.writeHead(403);res.end();return;}
  fs.readFile(file,(err,data)=>{res.writeHead(err?404:200,{'Content-Type':file.endsWith('.js')?'application/javascript':file.endsWith('.css')?'text/css':file.endsWith('.html')?'text/html':'application/octet-stream'});res.end(err?'Not found':data)});
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 let browser;
 try{
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']});
  const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
  await context.route('https://fonts.**',route=>route.abort());
  const page=await context.newPage();await page.goto('http://127.0.0.1:'+server.address().port+'/');
  const newEntry=()=>page.locator('[data-nav="form"]').first().click();
  const one=()=>page.getByRole('radio',{name:'1 whisk',exact:true}).click();
  await newEntry();await one();assert.equal(await page.locator('#rating-number').inputValue(),'1');
  await page.locator('#cancel-btn').click();
  await newEntry();await one();assert.equal(await page.locator('#rating-number').inputValue(),'1');
  await one();assert.equal(await page.locator('#rating-number').inputValue(),'');
  await page.getByRole('radio',{name:'1 whisk',exact:true}).focus();await page.keyboard.press('ArrowRight');
  assert.equal(await page.locator('#rating-number').inputValue(),'1');
  await page.locator('#f-company').fill('Synthetic producer');await page.locator('#f-name').fill('Synthetic form matcha');
  await page.getByRole('button',{name:'Save Entry',exact:true}).click();
  await page.getByRole('img',{name:'1 out of 5 whisks',exact:true}).waitFor({state:'visible'});
  await page.locator('#edit-btn').click();await page.locator('#rating-number').fill('2.25');await page.locator('#f-company').click();
  assert.equal(await page.locator('#rating-number').inputValue(),'2.25');
  await page.getByRole('button',{name:'Save Entry',exact:true}).click();
  await page.getByRole('img',{name:'2.25 out of 5 whisks',exact:true}).waitFor({state:'visible'});
  await page.locator('#edit-btn').click();await one();assert.equal(await page.locator('#rating-number').inputValue(),'1');
  await page.locator('#cancel-btn').click();await page.reload();
  await page.getByText('Synthetic form matcha',{exact:true}).waitFor();
  await page.getByRole('img',{name:'2.25 out of 5 whisks',exact:true}).waitFor({state:'visible'});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await context.close();
  console.log('Matcha390x844 form revisit: one-whisk click/toggle, keyboard single step, decimal edit/save, cancel preserves stored rating, reload and mobile layout passed.');
 }finally{await browser?.close();await new Promise(resolve=>server.close(resolve))}
})().catch(e=>{console.error(e);process.exitCode=1});
