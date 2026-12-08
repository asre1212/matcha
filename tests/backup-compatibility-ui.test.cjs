const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert=require('node:assert/strict');
const {createHash,randomUUID}=require('node:crypto');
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
  const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block',acceptDownloads:true});
  await context.route('https://fonts.**',route=>route.abort());
  await context.addInitScript(()=>{window.folderPickerCalls=0;window.showDirectoryPicker=async()=>{window.folderPickerCalls++;throw Error('No external folder should be required for manual restore')}});
  const page=await context.newPage();await page.goto('http://127.0.0.1:'+server.address().port+'/');
  await page.locator('[data-nav="settings"]').first().click();
  await page.locator('#auto-backup-btn').click();
  await page.getByRole('button',{name:'Restore Auto Backup file',exact:true}).waitFor();
  const receiptId=randomUUID(),receipt={id:receiptId,path:'inbox/'+receiptId+'.json',sha:'a'.repeat(40),acceptedAt:1};
  const photo='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1kAAAAASUVORK5CYII=';
  // Extra receipt metadata is valid writer input but omitted by the adapter.
  // Its original bytes must still be included in verification.
  const payload={entries:[{id:randomUUID(),company:'Synthetic producer',name:'Synthetic recovery matcha',rating:4,notes:'Keep notes',photo}],receipts:[{...receipt,fixtureMetadata:'writer payload field'}],notebook:'Synthetic recovery notebook'};
  const envelope={format:'local-auto-backup',version:1,app:'matcha-journal',folderToken:'fixture-folder',savedAt:'2026-12-08T22:00:00.000Z',seq:1,digest:createHash('sha256').update(JSON.stringify(payload)).digest('hex'),data:payload};
  const pick=object=>page.locator('dialog input[type="file"]').setInputFiles({name:'synthetic-recovery.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(object))});
  let confirmations=0;const accept=dialog=>{confirmations++;dialog.accept()};page.on('dialog',accept);
  await pick(envelope);
  await page.waitForFunction(()=>document.querySelector('dialog [role="status"]').textContent==='Backup restored.');
  assert.equal(confirmations,1);
  const snapshot=()=>page.evaluate(()=>({collection:JournalInbox.readCollection(localStorage),notebook:localStorage.getItem('matcha:notebook:v1'),all:Object.fromEntries(Object.entries(localStorage))}));
  const restored=await snapshot();assert.deepEqual(restored.collection.receipts,[receipt]);assert.equal(restored.collection.data[0].photo,photo);assert.equal(restored.notebook,payload.notebook);
  await page.evaluate(()=>{
   window.restoreWriteCount=0;
   for(const name of ['setItem','removeItem','clear']){
    const original=Storage.prototype[name];
    Storage.prototype[name]=function(...args){if(this===localStorage)window.restoreWriteCount++;return original.apply(this,args)};
   }
  });
  for(const damaged of [{...envelope,data:{...payload,notebook:'Ordinary accidental edit'}},{...envelope,digest:'not-a-digest'},{...envelope,digest:undefined}]){
   await pick(damaged);
   await page.waitForFunction(()=>document.querySelector('dialog [role="status"]').textContent.includes('failed verification'));
   assert.deepEqual(await snapshot(),restored);assert.equal(confirmations,1);assert.equal(await page.evaluate(()=>window.restoreWriteCount),0);
  }
  page.off('dialog',accept);page.once('dialog',dialog=>dialog.dismiss());
  await pick(envelope);
  await page.getByRole('button',{name:'Restore Auto Backup file',exact:true}).waitFor();
  assert.deepEqual(await snapshot(),restored);
  assert.equal(await page.evaluate(()=>window.restoreWriteCount),0);
  assert.equal(await page.evaluate(()=>window.folderPickerCalls),0);
  await page.getByRole('button',{name:'Close',exact:true}).click();
  // Native manual exports and supported legacy imports still use their own flow.
  async function downloaded(button){const event=page.waitForEvent('download');await page.locator(button).click();const download=await event,stream=await download.createReadStream();const chunks=[];for await(const chunk of stream)chunks.push(chunk);return Buffer.concat(chunks)}
  const native=JSON.parse(await downloaded('#export-btn'));
  assert.equal(native.format,'core');assert.equal(native.entries[0].hasPhoto,true);assert.equal(native.entries[0].photo,undefined);assert.deepEqual(native.assistantReceipts,[receipt]);assert.equal(native.notebook,payload.notebook);
  const photos=JSON.parse(await downloaded('#export-photos-btn'));assert.equal(photos.photos[payload.entries[0].id],photo);
  const xlsx=await downloaded('#export-xlsx-btn');assert.equal(xlsx.readUInt32LE(0),0x04034b50);assert.ok(xlsx.includes(Buffer.from('Synthetic recovery matcha')));
  if(process.env.QA_XLSX)fs.writeFileSync(process.env.QA_XLSX,xlsx);
  const importFile=object=>page.locator('#import-file').setInputFiles({name:'synthetic-native.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(object))});
  await importFile(native);await page.waitForFunction(()=>document.querySelector('#import-status').textContent.startsWith('Imported'));
  await importFile(photos);await page.waitForFunction(()=>document.querySelector('#import-status').textContent.startsWith('Attached'));
  const legacyId=randomUUID();await importFile([{id:legacyId,name:'Synthetic legacy matcha',company:'Legacy fixture',photo}]);
  await page.waitForFunction(()=>document.querySelector('#import-status').textContent.startsWith('Imported'));
  const legacy=await snapshot();assert.equal(legacy.collection.data.length,2);assert.equal(legacy.collection.data.find(e=>e.id===legacyId).photo,photo);assert.deepEqual(legacy.collection.receipts,[receipt]);assert.equal(legacy.notebook,payload.notebook);
  assert.equal(await page.evaluate(()=>window.folderPickerCalls),0);
  await context.close();
  console.log('Matcha390x844 app backup controls: valid exact-payload digest restore without folder reconnection, ordinary damaged/missing/malformed digest leaves journal unchanged, cancellation, photos/notebook/receipts, native JSON/photos/XLSX export and native/legacy import compatibility passed.');
 }finally{await browser?.close();await new Promise(resolve=>server.close(resolve))}
})().catch(e=>{console.error(e);process.exitCode=1});
