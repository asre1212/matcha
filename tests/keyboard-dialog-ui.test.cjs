const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs'),http=require('node:http'),path=require('node:path');
(async()=>{
 const root=path.resolve(__dirname,'..'),width=Number(process.env.VIEWPORT_WIDTH||390),textScale=Number(process.env.TEXT_SCALE||1);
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
  const context=await browser.newContext({viewport:{width,height:844},serviceWorkers:'block'});
  await context.route('https://fonts.**',route=>route.abort());
  const page=await context.newPage();await page.goto('http://127.0.0.1:'+server.address().port+'/');
  // Controlled author-font fixture; root/viewport/box sizes remain unchanged. Not browser zoom or OS text sizing.
  const scaleText=async()=>{if(textScale!==1)await page.evaluate(scale=>{window.scaledFontRules||=new WeakSet();const visit=rules=>{for(const rule of rules){if(rule.cssRules)visit(rule.cssRules);if(rule.style?.fontSize&&!window.scaledFontRules.has(rule)){const size=rule.style.fontSize;rule.style.setProperty('font-size',`calc(${size} * ${scale})`,rule.style.getPropertyPriority('font-size'));window.scaledFontRules.add(rule)}}};for(const sheet of document.styleSheets){if(sheet.href&&new URL(sheet.href).origin!==location.origin)continue;visit(sheet.cssRules)}for(const el of document.querySelectorAll('[style]')){if(el.style.fontSize&&!/inherit|initial|unset|revert/.test(el.style.fontSize)&&!window.scaledFontRules.has(el)){el.style.fontSize=`calc(${el.style.fontSize} * ${scale})`;window.scaledFontRules.add(el)}}},textScale)};
  const baselineFont=await page.locator('.masthead__nav .linkbtn').first().evaluate(e=>parseFloat(getComputedStyle(e).fontSize));await scaleText();assert.equal(await page.locator('.masthead__nav .linkbtn').first().evaluate(e=>parseFloat(getComputedStyle(e).fontSize)),baselineFont*textScale);
  await page.locator('[data-nav="form"]').first().click();
  const radio=value=>page.getByRole('radio',{name:value+' whisk'+(value===1?'':'s'),exact:true});
  await radio(1).focus();await page.keyboard.press('Space');
  assert.equal(await page.locator('#rating-number').inputValue(),'1');
  assert.equal(await radio(1).getAttribute('aria-checked'),'true');
  assert.equal(await page.locator('#rating-input [tabindex="0"]').count(),1);
  await page.keyboard.press('ArrowRight');assert.equal(await page.locator('#rating-number').inputValue(),'2');
  assert.equal(await radio(2).getAttribute('aria-checked'),'true');assert.equal(await radio(2).evaluate(e=>e===document.activeElement),true);
  await page.keyboard.press('Shift+ArrowRight');assert.equal(await page.locator('#rating-number').inputValue(),'2.25');
  await page.keyboard.press('Tab');assert.equal(await page.locator('#rating-number').evaluate(e=>e===document.activeElement),true);
  await page.locator('#rating-number').fill('3.75');
  assert.equal(await radio(4).getAttribute('aria-checked'),'true');
  await page.keyboard.press('Shift+Tab');assert.equal(await radio(4).evaluate(e=>e===document.activeElement),true);
  await page.keyboard.press('Space');assert.equal(await page.locator('#rating-number').inputValue(),'4');
  await page.locator('#cancel-btn').click();
  await page.locator('[data-nav="settings"]').first().click();
  await page.locator('#auto-backup-btn').focus();await page.keyboard.press('Enter');
  const dialog=page.getByRole('dialog',{name:'Auto Backup',exact:true});await dialog.waitFor({state:'visible'});
  await dialog.getByRole('button',{name:'Restore Auto Backup file',exact:true}).waitFor();
  await scaleText();assert.equal(await dialog.evaluate(e=>parseFloat(getComputedStyle(e).fontSize)),16*textScale);
  assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll('body *')].filter(e=>{const r=e.getBoundingClientRect();return r.width&&r.right>innerWidth+1}).map(e=>({id:e.id,cls:e.className,tag:e.tagName,right:e.getBoundingClientRect().right}))),[],'dialog viewport overflow');
  assert.deepEqual(await dialog.evaluate(e=>({overflow:e.scrollWidth>e.clientWidth+1})),{overflow:false},'dialog content overflow');
  await page.keyboard.press('Tab');assert.equal(await page.evaluate(()=>!!document.activeElement.closest('dialog')),true);
  await dialog.getByRole('button',{name:'Close',exact:true}).focus();await page.keyboard.press('Tab');
  const boundary=await page.evaluate(()=>({inside:!!document.activeElement.closest('dialog'),documentFocused:document.hasFocus()}));
  assert.ok(boundary.inside||!boundary.documentFocused); // Native Tab may visit browser chrome.
  if(!boundary.inside)await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(()=>!!document.activeElement.closest('dialog')),true);
  await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});
  assert.equal(await page.locator('#auto-backup-btn').evaluate(e=>e===document.activeElement),true);
  await page.keyboard.press('Enter');await dialog.waitFor({state:'visible'});
  await dialog.getByRole('button',{name:'Close',exact:true}).focus();await page.keyboard.press('Enter');await dialog.waitFor({state:'hidden'});
  assert.equal(await page.locator('#auto-backup-btn').evaluate(e=>e===document.activeElement),true);
  await page.locator('[data-nav="list"]').first().click();await page.locator('#filters-toggle').focus();await page.keyboard.press('Enter');
  await page.locator('#filters-menu').waitFor({state:'visible'});await page.keyboard.press('Escape');await page.locator('#filters-menu').waitFor({state:'hidden'});
  assert.equal(await page.locator('#filters-toggle').evaluate(e=>e===document.activeElement),true);
  await context.close();
  console.log('Matcha'+width+'x844 textScale='+textScale+' keyboard: rating Space/arrows/fractional steps/checked state/single tab stop; backup dialog keyboard open, focus containment, Escape/Close focus return; filter Escape passed.');
 }finally{await browser?.close();await new Promise(resolve=>server.close(resolve))}
})().catch(e=>{console.error(e);process.exitCode=1});
