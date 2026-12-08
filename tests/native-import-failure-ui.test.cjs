const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert=require('node:assert/strict');
const {randomUUID,createHash}=require('node:crypto');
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
  await context.addInitScript(()=>{
   window.storageFault=null;window.storageAttempts=[];window.folderPickerCalls=0;
   window.showDirectoryPicker=async()=>{window.folderPickerCalls++;throw Error('No real folder used by import fixtures')};
   const set=Storage.prototype.setItem,get=Storage.prototype.getItem;
   Storage.prototype.setItem=function(key,value){
    if(this===localStorage)window.storageAttempts.push(key);
    const fault=window.storageFault;
    if(this===localStorage&&fault?.key===key&&fault.rejectRollback){fault.rejectRollback=false;throw new DOMException('Synthetic recovery write unavailable','QuotaExceededError')}
    if(this===localStorage&&fault?.key===key&&fault.remaining>0){
     if(fault.mode==='quota'){fault.remaining--;throw new DOMException('Synthetic storage full','QuotaExceededError')}
     set.call(this,key,value);fault.pending=true;return;
    }
    return set.call(this,key,value);
   };
   Storage.prototype.getItem=function(key){const fault=window.storageFault;if(this===localStorage&&fault?.key===key&&fault.pending){fault.pending=false;fault.remaining--;if(fault.mode==='rollback-denied')fault.rejectRollback=true;return 'Synthetic readback mismatch'}return get.call(this,key)};
  });
  const page=await context.newPage();await page.goto('http://127.0.0.1:'+server.address().port+'/');await page.locator('[data-nav="settings"]').first().click();
  const photo='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1kAAAAASUVORK5CYII=';
  const makeEntry=name=>({id:randomUUID(),name,company:'Synthetic producer',photo,notes:'Keep synthetic notes',rating:3.75,createdAt:'2026-12-08T00:00:00.000Z'});
  const makeReceipt=letter=>{const id=randomUUID();return {id,path:'inbox/'+id+'.json',sha:letter.repeat(40),acceptedAt:1}};
  const originalEntry=makeEntry('Original synthetic matcha'),replacementEntry=makeEntry('Replacement synthetic matcha'),receiptA=makeReceipt('a'),receiptB=makeReceipt('b');
  const initial={app:'matcha-journal',version:'legacy',entries:[originalEntry],notebook:'Original notebook',assistantReceipts:[receiptA]};
  const replacement={app:'matcha-journal',version:'current',format:'core',entries:[{...replacementEntry,photo:undefined,hasPhoto:true}],notebook:'Imported notebook',assistantReceipts:[receiptB]};
  const pick=object=>page.locator('#import-file').setInputFiles({name:'synthetic-journal.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(object))});
  const success=()=>page.waitForFunction(()=>document.querySelector('#import-status').textContent.startsWith('Imported'));
  const failure=()=>page.waitForFunction(()=>document.querySelector('#import-status').classList.contains('is-err'));
  const snapshot=()=>page.evaluate(()=>({raw:localStorage.getItem('matcha:journal:v1'),notebook:localStorage.getItem('matcha:notebook:v1'),collection:JournalInbox.readCollection(localStorage)}));
  const arm=(key,mode='quota')=>page.evaluate(({key,mode})=>{window.storageAttempts=[];window.storageFault={key,mode,remaining:1,pending:false}},{key,mode});
  const clear=()=>page.evaluate(()=>window.storageFault=null);
  await pick(initial);await success();const original=await snapshot();
  await page.locator('#import-merge').uncheck();
  await arm('matcha:notebook:v1');page.once('dialog',dialog=>dialog.accept());await pick(replacement);await failure();
  assert.deepEqual(await snapshot(),original);
  assert.equal(await page.locator('#import-status').textContent(),'Storage could not save this import. Your previous journal is unchanged.');
  assert.deepEqual(await page.evaluate(()=>window.storageAttempts),['matcha:notebook:v1']);
  await clear();page.once('dialog',dialog=>dialog.accept());await pick(replacement);await success();
  let current=await snapshot();assert.equal(current.collection.data.length,1);assert.equal(current.collection.data[0].id,replacementEntry.id);assert.equal(current.collection.data[0].photo,'');assert.equal(current.notebook,'Imported notebook');assert.deepEqual(current.collection.receipts,[receiptA,receiptB]);
  assert.match(await page.locator('#import-status').textContent(),/awaits photos/);
  const photos={app:'matcha-journal-photos',photos:{[replacementEntry.id]:photo}};
  await pick(photos);await page.waitForFunction(()=>document.querySelector('#import-status').textContent.startsWith('Attached'));current=await snapshot();assert.equal(current.collection.data[0].photo,photo);
  await page.locator('#import-merge').check();
  const coreMerge={...replacement,entries:[{...replacement.entries[0],notes:'Merged note'}],notebook:'Do not overwrite an existing notebook'};
  await pick(coreMerge);await success();current=await snapshot();assert.equal(current.collection.data[0].photo,photo);assert.equal(current.notebook,'Imported notebook');assert.equal(current.collection.data[0].notes,'Merged note');
  // A failed collection write must roll the notebook back as well.
  await page.locator('[data-nav="list"]').first().click();await page.locator('[data-nav="notebook"]').click();await page.locator('#notebook-text').fill('');await page.locator('[data-nav="settings"]').first().click();
  const beforeFailure=await snapshot();await page.locator('#import-merge').uncheck();
  await arm('matcha:journal:v1');page.once('dialog',dialog=>dialog.accept());await pick(replacement);await failure();assert.deepEqual(await snapshot(),beforeFailure);
  assert.deepEqual(await page.evaluate(()=>window.storageAttempts),['matcha:notebook:v1','matcha:journal:v1','matcha:notebook:v1']);
  await clear();await arm('matcha:journal:v1','verify');page.once('dialog',dialog=>dialog.accept());await pick(replacement);await failure();assert.deepEqual(await snapshot(),beforeFailure);
  await clear();await arm('matcha:notebook:v1','verify');page.once('dialog',dialog=>dialog.accept());await pick(replacement);await failure();assert.deepEqual(await snapshot(),beforeFailure);
  await clear();page.once('dialog',dialog=>dialog.dismiss());await pick(replacement);await page.waitForFunction(()=>document.querySelector('#import-status').textContent==='Cancelled.');assert.deepEqual(await snapshot(),beforeFailure);
  // If storage also rejects rollback, report the limitation rather than claim safety.
  await arm('matcha:journal:v1','rollback-denied');page.once('dialog',dialog=>dialog.accept());await pick(replacement);await failure();
  assert.match(await page.locator('#import-status').textContent(),/^Storage recovery could not complete/);
  assert.notEqual((await snapshot()).raw,beforeFailure.raw);await clear();
  const recovery={entries:beforeFailure.collection.data,notebook:beforeFailure.notebook,assistantReceipts:beforeFailure.collection.receipts};
  page.once('dialog',dialog=>dialog.accept());await pick(recovery);await success();assert.deepEqual(await snapshot(),beforeFailure);
  // Photo package save failures do not alter entries, notebook or receipts.
  await arm('matcha:journal:v1');await pick(photos);await failure();assert.deepEqual(await snapshot(),beforeFailure);await clear();
  const alternatePhoto=await page.evaluate(()=>{const canvas=document.createElement('canvas');canvas.width=canvas.height=2;const context=canvas.getContext('2d');context.fillStyle='#567a45';context.fillRect(0,0,2,2);return canvas.toDataURL('image/png')});
  await arm('matcha:journal:v1','verify');await pick({photos:{[replacementEntry.id]:alternatePhoto}});await failure();assert.deepEqual(await snapshot(),beforeFailure);await clear();
  // An orphan photo package is reported and is not silently kept as a hidden backup.
  const orphan=makeEntry('Not imported yet');await pick({photos:{[orphan.id]:photo}});await failure();assert.deepEqual(await snapshot(),beforeFailure);
  assert.match(await page.locator('#import-status').textContent(),/import the journal file first/);
  assert.equal(await page.evaluate(()=>window.folderPickerCalls),0);
  const autoData={entries:[replacementEntry],receipts:[receiptB],notebook:'Automatic recovery notebook'};
  const automatic={format:'local-auto-backup',version:1,app:'matcha-journal',folderToken:'synthetic-token',seq:1,savedAt:'2026-12-08T00:00:00.000Z',data:autoData,digest:createHash('sha256').update(JSON.stringify(autoData)).digest('hex')};
  await page.locator('#auto-backup-btn').click();await page.getByRole('button',{name:'Restore Auto Backup file',exact:true}).waitFor();
  const pickAutomatic=()=>page.locator('dialog input[type="file"]').setInputFiles({name:'synthetic-auto.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(automatic))});
  for(const [key,mode] of [['matcha:notebook:v1','quota'],['matcha:journal:v1','quota'],['matcha:journal:v1','verify']]){
   await arm(key,mode);page.once('dialog',dialog=>dialog.accept());await pickAutomatic();
   await page.waitForFunction(()=>window.storageFault?.remaining===0&&document.querySelector('dialog [role="status"]').textContent.includes('previous journal is unchanged'));
   assert.deepEqual(await snapshot(),beforeFailure);await clear();
  }
  page.once('dialog',dialog=>dialog.accept());await pickAutomatic();await page.waitForFunction(()=>document.querySelector('dialog [role="status"]').textContent==='Backup restored.');
  assert.equal((await snapshot()).notebook,'Automatic recovery notebook');assert.deepEqual((await snapshot()).collection.receipts,[receiptA,receiptB]);
  await page.getByRole('button',{name:'Close',exact:true}).click();
  page.once('dialog',dialog=>dialog.accept());await pick({entries:[replacementEntry],notebook:''});await success();assert.equal((await snapshot()).notebook,'');
  await page.locator('#import-merge').check();await pick({entries:[replacementEntry],notebook:'Merge into an empty notebook'});await success();assert.equal((await snapshot()).notebook,'Merge into an empty notebook');
  await page.locator('#import-merge').uncheck();page.once('dialog',dialog=>dialog.accept());await pick([replacementEntry]);await success();assert.equal((await snapshot()).notebook,'Merge into an empty notebook');assert.deepEqual((await snapshot()).collection.receipts,[receiptA,receiptB]);
  await context.close();
  // Metadata IDB errors must not prevent a native manual journal import.
  const broken=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});await broken.route('https://fonts.**',route=>route.abort());
  await broken.addInitScript(()=>{
   window.showDirectoryPicker=async()=>{throw Error('No real folder selected')};const open=IDBFactory.prototype.open;
   IDBFactory.prototype.open=function(name,...args){if(name!=='journal-external-folder-v1')return open.call(this,name,...args);const request={error:new DOMException('Synthetic folder metadata unavailable','UnknownError')};queueMicrotask(()=>request.onerror?.());return request};
  });
  const second=await broken.newPage();await second.goto('http://127.0.0.1:'+server.address().port+'/');await second.locator('[data-nav="settings"]').first().click();await second.locator('#import-file').setInputFiles({name:'synthetic-legacy.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(initial))});await second.waitForFunction(()=>document.querySelector('#import-status').textContent.startsWith('Imported'));
  assert.equal(await second.evaluate(()=>JournalInbox.readCollection(localStorage).data[0].name),'Original synthetic matcha');
  await second.locator('#auto-backup-btn').click();await second.getByText('Synthetic folder metadata unavailable',{exact:true}).first().waitFor();await second.getByRole('button',{name:'Restore Auto Backup file',exact:true}).waitFor();
  second.once('dialog',dialog=>dialog.accept());await second.locator('dialog input[type="file"]').setInputFiles({name:'synthetic-auto.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(automatic))});
  await second.waitForFunction(()=>localStorage.getItem('matcha:notebook:v1')==='Automatic recovery notebook');
  await second.waitForFunction(()=>document.querySelector('dialog [role="status"]').textContent.startsWith('Backup restored.')&&document.querySelector('dialog [role="status"]').textContent.includes('Synthetic folder metadata unavailable'));
  assert.match(await second.locator('dialog [role="status"]').textContent(),/^Backup restored\./);
  await broken.close();
  const fresh=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});await fresh.route('https://fonts.**',route=>route.abort());
  await fresh.addInitScript(()=>{
   const set=Storage.prototype.setItem,get=Storage.prototype.getItem;let fail=true,pending=false;
   Storage.prototype.setItem=function(key,value){const result=set.call(this,key,value);if(this===localStorage&&key==='matcha:journal:v1'&&fail)pending=true;return result};
   Storage.prototype.getItem=function(key){if(this===localStorage&&key==='matcha:journal:v1'&&pending){pending=false;fail=false;return 'Synthetic first-import verification mismatch'}return get.call(this,key)};
  });
  const first=await fresh.newPage();await first.goto('http://127.0.0.1:'+server.address().port+'/');await first.locator('[data-nav="settings"]').first().click();
  const firstPick=()=>first.locator('#import-file').setInputFiles({name:'synthetic-first.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(initial))});
  await firstPick();await first.waitForFunction(()=>document.querySelector('#import-status').classList.contains('is-err'));
  assert.deepEqual(await first.evaluate(()=>[localStorage.getItem('matcha:journal:v1'),localStorage.getItem('matcha:notebook:v1')]),[null,null]);
  await firstPick();await first.waitForFunction(()=>document.querySelector('#import-status').textContent.startsWith('Imported'));assert.equal(await first.evaluate(()=>JournalInbox.readCollection(localStorage).data[0].name),'Original synthetic matcha');await fresh.close();
  console.log('Matcha390x844 native imports: notebook/collection quota and verification failures roll back the local pair, retry/cancel, merge/replace photo/notebook/receipt intent, photo failure/orphan reporting first-import cleanup/retry and unavailable backup metadata isolation passed.');
 }finally{await browser?.close();await new Promise(resolve=>server.close(resolve))}
})().catch(e=>{console.error(e);process.exitCode=1});
