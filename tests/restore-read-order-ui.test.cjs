const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert=require('node:assert/strict');
const {randomUUID,createHash}=require('node:crypto');
const fs=require('node:fs'),http=require('node:http'),path=require('node:path');
async function poll(page,fn,arg){const end=Date.now()+7000;while(Date.now()<end){if(await page.evaluate(fn,arg))return;await new Promise(resolve=>setTimeout(resolve,20))}throw Error('Explicit state poll timed out')}
(async()=>{
 const root=path.resolve(__dirname,'..');
 const server=http.createServer((req,res)=>{
  const pathname=new URL(req.url,'http://localhost').pathname,file=path.resolve(root,pathname==='/'?'index.html':pathname.slice(1));
  if(!file.startsWith(root+path.sep)){res.writeHead(403);res.end();return;}
  fs.readFile(file,(err,data)=>{res.writeHead(err?404:200,{'Content-Type':file.endsWith('.js')?'application/javascript':file.endsWith('.css')?'text/css':file.endsWith('.html')?'text/html':'application/octet-stream'});res.end(err?'Not found':data)});
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 let browser;
 try{
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']});
  const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});await context.route('https://fonts.**',route=>route.abort());
  await context.addInitScript(()=>{
   window.pendingFileReads={};window.activeFixtureDigests=0;window.holdNextFixtureDigest=false;window.fixtureDigestGate=null;
   const text=File.prototype.text;
   File.prototype.text=function(){const raw=text.call(this);if(!this.name.startsWith('delayed-'))return raw;return new Promise((resolve,reject)=>{window.pendingFileReads[this.name]={async release(){try{resolve(await raw)}catch(error){reject(error)}},fail(){reject(Error('Synthetic cancelled read failure'))}}})};
   const digest=SubtleCrypto.prototype.digest;
   SubtleCrypto.prototype.digest=function(...args){window.activeFixtureDigests++;const held=window.holdNextFixtureDigest;window.holdNextFixtureDigest=false;const gate=held?new Promise(resolve=>window.fixtureDigestGate=()=>{window.fixtureDigestGate=null;resolve()}):Promise.resolve();return gate.then(()=>digest.apply(this,args)).finally(()=>window.activeFixtureDigests--)};
  });
  const page=await context.newPage();let confirmations=0,cancelErase=false;page.on('dialog',dialog=>{confirmations++;if(cancelErase)return dialog.dismiss();dialog.type()==='prompt'?dialog.accept('ERASE'):dialog.accept()});
  await page.goto('http://127.0.0.1:'+server.address().port+'/');await page.locator('[data-nav="settings"]').first().click();
  const photo='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1kAAAAASUVORK5CYII=';
  function native(name){const id=randomUUID(),receiptId=randomUUID();return {entries:[{id,name,company:'Synthetic producer',photo,rating:4,createdAt:'2026-12-08T00:00:00.000Z'}],notebook:name+' notebook',assistantReceipts:[{id:receiptId,path:'inbox/'+receiptId+'.json',sha:'a'.repeat(40),acceptedAt:1}]}}
  function automatic(value){const data={entries:value.entries,receipts:value.assistantReceipts,notebook:value.notebook};return {format:'local-auto-backup',version:1,app:'matcha-journal',folderToken:'synthetic',savedAt:'2026-12-08T00:00:00.000Z',seq:1,data,digest:createHash('sha256').update(JSON.stringify(data)).digest('hex')}}
  const file=(name,value)=>({name,mimeType:'application/json',buffer:Buffer.from(JSON.stringify(value))});
  const pick=(name,value)=>page.locator('#import-file').setInputFiles(file(name,value));
  const snapshot=()=>page.evaluate(()=>({journal:JournalInbox.readCollection(localStorage),notebook:localStorage.getItem('matcha:notebook:v1')}));
  const settle=async target=>{await target.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));await poll(target,()=>window.activeFixtureDigests===0)};
  const release=async(name,target=page)=>{await target.evaluate(async name=>{await window.pendingFileReads[name].release()},name);await settle(target)};
  const done=()=>poll(page,()=>document.querySelector('#import-status').textContent.startsWith('Imported'));
  const seed=native('Seed'),older=native('Older read'),latest=native('Latest read');
  await pick('seed.json',seed);await done();await page.locator('#import-merge').uncheck();
  await pick('delayed-native.json',older);await poll(page,()=>!!window.pendingFileReads['delayed-native.json']);
  await pick('latest.json',latest);await done();const latestState=await snapshot(),latestConfirms=confirmations;
  await release('delayed-native.json');assert.deepEqual(await snapshot(),latestState);assert.equal(confirmations,latestConfirms);
  // Clearing/cancelling a later chooser invalidates the earlier pending read.
  await pick('delayed-cleared.json',older);await poll(page,()=>!!window.pendingFileReads['delayed-cleared.json']);await page.locator('#import-file').setInputFiles([]);await release('delayed-cleared.json');assert.deepEqual(await snapshot(),latestState);
  await pick('delayed-cancel.json',older);await poll(page,()=>!!window.pendingFileReads['delayed-cancel.json']);await page.locator('#import-file').dispatchEvent('cancel');await page.evaluate(()=>window.pendingFileReads['delayed-cancel.json'].fail());await settle(page);assert.deepEqual(await snapshot(),latestState);assert.equal(await page.locator('#import-status').textContent(),'Cancelled.');
  const open=async()=>{await page.locator('#auto-backup-btn').click();await page.getByRole('button',{name:'Restore Auto Backup file',exact:true}).waitFor()};
  const autoPick=(name,value)=>page.locator('dialog input[type="file"]').setInputFiles(file(name,automatic(value)));
  await open();await autoPick('delayed-closed.json',older);await poll(page,()=>!!window.pendingFileReads['delayed-closed.json']);const beforeClose=confirmations;await page.keyboard.press('Escape');await page.getByRole('dialog',{name:'Auto Backup',exact:true}).waitFor({state:'hidden'});await release('delayed-closed.json');assert.deepEqual(await snapshot(),latestState);assert.equal(confirmations,beforeClose);
  await open();await autoPick('delayed-auto-old.json',older);await poll(page,()=>!!window.pendingFileReads['delayed-auto-old.json']);const autoLatest=native('Latest automatic read');await autoPick('auto-latest.json',autoLatest);await poll(page,()=>localStorage.getItem('matcha:notebook:v1')==='Latest automatic read notebook');await settle(page);const autoState=await snapshot(),autoConfirms=confirmations;await release('delayed-auto-old.json');assert.deepEqual(await snapshot(),autoState);assert.equal(confirmations,autoConfirms);
  await autoPick('delayed-auto-cancel.json',older);await poll(page,()=>!!window.pendingFileReads['delayed-auto-cancel.json']);await page.locator('dialog input[type="file"]').dispatchEvent('cancel');await page.evaluate(()=>window.pendingFileReads['delayed-auto-cancel.json'].fail());await settle(page);assert.deepEqual(await snapshot(),autoState);assert.equal(confirmations,autoConfirms);
  await autoPick('delayed-auto-cleared.json',older);await poll(page,()=>!!window.pendingFileReads['delayed-auto-cleared.json']);await page.locator('dialog input[type="file"]').setInputFiles([]);await release('delayed-auto-cleared.json');assert.deepEqual(await snapshot(),autoState);assert.equal(confirmations,autoConfirms);
  // Closing after read but during verification must also stop the restore.
  await page.evaluate(()=>window.holdNextFixtureDigest=true);await autoPick('verification-pending.json',older);await poll(page,()=>!!window.fixtureDigestGate);const beforeVerifyClose=confirmations;await page.keyboard.press('Escape');await page.evaluate(()=>window.fixtureDigestGate());await settle(page);assert.deepEqual(await snapshot(),autoState);assert.equal(confirmations,beforeVerifyClose);
  // Actual separate tabs: a later merge reads the current successful automatic restore.
  const other=await context.newPage();other.on('dialog',dialog=>dialog.accept());await other.goto('http://127.0.0.1:'+server.address().port+'/');await other.locator('[data-nav="settings"]').first().click();
  await page.locator('#import-merge').check();const tabA=native('Concurrent native tab'),tabB=native('Concurrent automatic tab');await pick('delayed-tab-a.json',tabA);await poll(page,()=>!!window.pendingFileReads['delayed-tab-a.json']);
  await other.locator('#auto-backup-btn').click();await other.getByRole('button',{name:'Restore Auto Backup file',exact:true}).waitFor();await other.locator('dialog input[type="file"]').setInputFiles(file('tab-b-auto.json',automatic(tabB)));await poll(other,()=>localStorage.getItem('matcha:notebook:v1')==='Concurrent automatic tab notebook');await settle(other);
  await release('delayed-tab-a.json');await done();const shared=await snapshot();assert.deepEqual(shared.journal.data.map(entry=>entry.name).sort(),['Concurrent automatic tab','Concurrent native tab']);assert.equal(shared.notebook,'Concurrent automatic tab notebook');assert.equal(shared.journal.data.every(entry=>entry.photo===photo),true);assert.equal(shared.journal.receipts.some(row=>row.id===tabA.assistantReceipts[0].id),true);assert.equal(shared.journal.receipts.some(row=>row.id===tabB.assistantReceipts[0].id),true);assert.deepEqual(shared.journal.receipts.map(row=>row.id).sort(),[...autoState.journal.receipts.map(row=>row.id),tabA.assistantReceipts[0].id,tabB.assistantReceipts[0].id].sort());
  // Cancelling erase must keep an already-selected native import alive.
  const beforeCancelErase=await snapshot();await pick('delayed-cancelled-erase.json',older);await poll(page,()=>!!window.pendingFileReads['delayed-cancelled-erase.json']);cancelErase=true;await page.locator('#wipe-btn').click();cancelErase=false;assert.deepEqual(await snapshot(),beforeCancelErase);await release('delayed-cancelled-erase.json');await done();const afterCancelErase=await snapshot();assert.equal(afterCancelErase.journal.data.some(entry=>entry.name==='Older read'),true);assert.equal(afterCancelErase.notebook,beforeCancelErase.notebook);for(const receipt of beforeCancelErase.journal.receipts)assert.equal(afterCancelErase.journal.receipts.some(row=>row.id===receipt.id),true);
  await pick('delayed-before-erase.json',older);await poll(page,()=>!!window.pendingFileReads['delayed-before-erase.json']);await page.locator('#wipe-btn').click();const erased=await snapshot();assert.deepEqual(erased.journal.data,[]);assert.equal(erased.notebook,null);await release('delayed-before-erase.json');assert.deepEqual(await snapshot(),erased);
  await context.close();
  console.log('Matcha390x844 ordered restore: latest native/automatic selection wins, cleared/cancelled/rejected reads ignored, closed dialog/read-or-verification stops before confirmation/apply, same-page erase invalidates pending import; two actual tabs preserve merge notebook/photo/receipt intent.');
 }finally{await browser?.close();await new Promise(resolve=>server.close(resolve))}
})().catch(error=>{console.error(error);process.exitCode=1});
