const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert=require('node:assert/strict');
const {createHash,randomUUID}=require('node:crypto');
const fs=require('node:fs'),http=require('node:http'),path=require('node:path');
async function bounded(promise){let timer;try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Synthetic backup did not start within10 seconds')),10000)})])}finally{clearTimeout(timer)}}
(async()=>{
 const root=path.resolve(__dirname,'..'),files=new Map([['unrelated.txt','Unrelated synthetic file']]);
 let config=null,permission='granted',permissionResult='granted',writes=0,active=0,maxActive=0,nextLease=0,holdCommit,commitStarted;
 const leases=new Set();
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
  await context.exposeBinding('externalMemoryFixture',async(_,arg)=>{
   switch(arg.op){
    case 'configGet':return config;
    case 'configPut':config=arg.value;return 'matcha-journal';
    case 'configDelete':config=null;return null;
    case 'queryPermission':return permission;
    case 'requestPermission':permission=permissionResult;return permission;
    case 'fileHandle':if(!files.has(arg.name)&&arg.create)files.set(arg.name,'');return files.has(arg.name);
    case 'fileText':return files.get(arg.name);
    case 'begin':assert.equal(active,0,'Native Web Locks must prevent overlapping external writers');active++;maxActive=Math.max(maxActive,active);{const lease=++nextLease;leases.add(lease);return lease}
    case 'commit':if(commitStarted)commitStarted();if(holdCommit)await holdCommit;assert.ok(leases.delete(arg.lease));files.set(arg.name,arg.text);active--;writes++;return true;
    case 'abort':if(leases.delete(arg.lease))active--;return true;
    default:throw Error('Unknown synthetic external operation');
   }
  });
  await context.addInitScript(()=>{
   const external=arg=>window.externalMemoryFixture(arg);
   const handle={name:'Memory-only synthetic folder',fixtureId:'memory-only-folder',queryPermission:()=>external({op:'queryPermission'}),requestPermission:()=>external({op:'requestPermission'}),async isSameEntry(other){return other.fixtureId===this.fixtureId},async getFileHandle(name,{create=false}={}){
    if(!await external({op:'fileHandle',name,create}))throw new DOMException('No such file','NotFoundError');
    return {async getFile(){return new File([await external({op:'fileText',name})],name,{type:'application/json'})},async createWritable(options){if(options.mode!=='exclusive')throw Error('Expected exclusive writes');const lease=await external({op:'begin'});let text='';return {async write(value){text=value},close:()=>external({op:'commit',name,text,lease}),abort:()=>external({op:'abort',lease})}}};
   }};
   window.showDirectoryPicker=async()=>handle;
   // Only folder metadata is doubled; other app IndexedDB databases remain native.
   const originalOpen=IDBFactory.prototype.open;
   IDBFactory.prototype.open=function(name,...args){
    if(name!=='journal-external-folder-v1')return originalOpen.call(this,name,...args);
    const request={result:{close(){},transaction(){const tx={objectStore(){const operation=promise=>{const r={};promise.then(value=>{r.result=value;queueMicrotask(()=>tx.oncomplete?.())},error=>{tx.error=error;tx.onabort?.()});return r};return {get(){return operation(external({op:'configGet'}).then(value=>value?{...value,handle}:null))},put(value){return operation(external({op:'configPut',value:{token:value.token,enabled:value.enabled,fixtureId:value.handle.fixtureId}}))},delete(){return operation(external({op:'configDelete'}))}}}};return tx}}};queueMicrotask(()=>request.onsuccess?.());return request;
   };
   // Observe the real browser Web Locks promise rather than replacing locking.
   window.completedBackupLocks=0;
   const originalRequest=LockManager.prototype.request;
   LockManager.prototype.request=function(name,...args){const result=originalRequest.call(this,name,...args);if(name==='journal-external-backup:matcha-journal')result.then(()=>window.completedBackupLocks++,()=>window.completedBackupLocks++);return result};
  });
  const a=await context.newPage(),b=await context.newPage(),url='http://127.0.0.1:'+server.address().port+'/';
  await a.goto(url);await b.goto(url);
  const seedId=randomUUID(),seedReceiptId=randomUUID(),seedPhoto='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1kAAAAASUVORK5CYII=';
  const seeded={entries:[{id:seedId,name:'Synthetic automatic-writer entry',company:'Synthetic producer',photo:seedPhoto,rating:4,notes:'Keep writer notes',createdAt:'2026-12-08T00:00:00.000Z'}],assistantReceipts:[{id:seedReceiptId,path:'inbox/'+seedReceiptId+'.json',sha:'a'.repeat(40),acceptedAt:1}],notebook:'Seed writer notebook'};
  await a.locator('[data-nav="settings"]').first().click();await a.locator('#import-file').setInputFiles({name:'writer-seed.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(seeded))});
  const seedDeadline=Date.now()+7000;while(Date.now()<seedDeadline&&!await a.evaluate(()=>document.querySelector('#import-status').textContent.startsWith('Imported')))await new Promise(resolve=>setTimeout(resolve,20));assert.equal(await a.evaluate(()=>JournalInbox.readCollection(localStorage).data.length),1);
  const openPanel=async page=>{await page.locator('[data-nav="settings"]').first().click();await page.locator('#auto-backup-btn').click();await page.getByRole('dialog',{name:'Auto Backup',exact:true}).waitFor({state:'visible'})};
  const closePanel=page=>page.getByRole('button',{name:'Close',exact:true}).click();
  const note=async(page,text,wait=true)=>{const before=await page.evaluate(()=>window.completedBackupLocks);await page.locator('[data-nav="list"]').first().click();await page.locator('[data-nav="notebook"]').click();await page.locator('#notebook-text').fill(text);await page.locator('[data-nav="settings"]').first().click();if(wait)await page.waitForFunction(before=>window.completedBackupLocks>before,before)};
  await note(a,'Before external folder selection',false);assert.equal(writes,0);assert.equal(config,null);
  await openPanel(a);await a.getByRole('button',{name:'Choose backup folder',exact:true}).click();await a.waitForFunction(()=>document.querySelector('dialog [role="status"]').textContent==='Backup saved to the selected folder.');await closePanel(a);
  await note(a,'External version two');await note(a,'External version three');
  let saved=[...files].filter(([name])=>name.endsWith('.json')).map(([,text])=>JSON.parse(text)).sort((x,y)=>x.seq-y.seq);
  assert.deepEqual(saved.map(x=>x.seq),[2,3]);assert.deepEqual(saved.map(x=>x.data.notebook),['External version two','External version three']);
  for(const item of saved)assert.equal(item.digest,createHash('sha256').update(JSON.stringify(item.data)).digest('hex'));
  assert.deepEqual(Object.keys(config).sort(),['enabled','fixtureId','token']);assert.equal(files.get('unrelated.txt'),'Unrelated synthetic file');
  let beforeDuplicate=writes;await note(a,'External version three');assert.equal(writes,beforeDuplicate);
  await openPanel(a);a.once('dialog',dialog=>dialog.accept());await a.getByRole('button',{name:'Restore previous',exact:true}).click();
  const restoreDeadline=Date.now()+7000;let restored=false;
  while(Date.now()<restoreDeadline){if(await a.evaluate(()=>document.querySelector('dialog [role="status"]').textContent.startsWith('Backup restored.'))){restored=true;break}await new Promise(resolve=>setTimeout(resolve,20))}
  assert.equal(restored,true);assert.equal(await a.evaluate(()=>localStorage.getItem('matcha:notebook:v1')),'External version two');await closePanel(a);beforeDuplicate=writes;
  await openPanel(a);await a.getByRole('button',{name:'Pause Auto Backup',exact:true}).click();await a.waitForFunction(()=>document.querySelector('dialog [role="status"]').textContent.includes('Paused'));await closePanel(a);
  await note(a,'Paused notebook change',false);assert.equal(writes,beforeDuplicate);
  permission='denied';permissionResult='denied';await openPanel(a);await a.getByRole('button',{name:'Reconnect or resume folder',exact:true}).click();await a.waitForFunction(()=>document.querySelector('dialog [role="status"]').textContent.includes('not granted'));assert.equal(writes,beforeDuplicate);
  permissionResult='granted';await a.getByRole('button',{name:'Reconnect or resume folder',exact:true}).click();await a.waitForFunction(()=>document.querySelector('dialog [role="status"]').textContent==='Backup saved to the selected folder.');await closePanel(a);
  // Load the same metadata in tab B, then exercise the native cross-tab lock.
  await openPanel(b);await b.getByRole('button',{name:'Restore most recent',exact:true}).waitFor();await closePanel(b);
  let release;holdCommit=new Promise(resolve=>release=resolve);const started=new Promise(resolve=>commitStarted=resolve);
  await note(a,'Concurrent tab A',false);await bounded(started);
  const beforeB=await b.evaluate(()=>window.completedBackupLocks);await note(b,'Concurrent tab B',false);
  release();holdCommit=null;commitStarted=null;
  await b.waitForFunction(before=>window.completedBackupLocks>before,beforeB);
  saved=[...files].filter(([name])=>name.endsWith('.json')).map(([,text])=>JSON.parse(text)).sort((x,y)=>x.seq-y.seq);
  assert.deepEqual(saved.map(x=>x.data.notebook),['Concurrent tab A','Concurrent tab B']);assert.equal(maxActive,1);assert.equal(active,0);assert.equal(files.size,3);
  assert.equal(await a.evaluate(()=>Object.keys(localStorage).some(key=>key.includes('auto-backup'))),false);
  if(process.env.QA_AUTO_ENVELOPE){const latest=[...files].filter(([name])=>name.endsWith('.json')).map(([,text])=>({text,item:JSON.parse(text)})).sort((x,y)=>y.item.seq-x.item.seq)[0];assert.equal(latest.item.data.entries[0].id,seedId);assert.equal(latest.item.data.receipts[0].id,seedReceiptId);fs.writeFileSync(process.env.QA_AUTO_ENVELOPE,latest.text)}
  await context.close();
  console.log('Matcha390x844 actual app with memory-only external/metadata doubles: selection, verified two-slot rotation/dedup/previous-slot restore, pause/denied reconnect/resume, no local backup copies, native Web Locks across two tabs and unrelated-file preservation passed.');
 }finally{await browser?.close();await new Promise(resolve=>server.close(resolve))}
})().catch(e=>{console.error(e);process.exitCode=1});
