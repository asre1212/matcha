const {test}=require('node:test');
const assert=require('node:assert/strict');
const {webcrypto,createHash}=require('node:crypto');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../auto-backup.js'),'utf8');
const ID='matcha-journal';
const payload=notebook=>({entries:[],receipts:[],notebook});
const turn=()=>new Promise(setImmediate);
async function until(predicate){for(let i=0;i<30;i++){if(predicate())return;await turn()}throw Error('Fixture did not settle')}
function locks(){const tails=new Map();return {request(name,work){const result=(tails.get(name)||Promise.resolve()).then(work);tails.set(name,result.catch(()=>{}));return result}}}
function folder(name='Synthetic external folder'){
 const files=new Map([['unrelated.txt','Keep unrelated external file']]);
 const state={files,name,permission:'granted',requestResult:'granted',permissionRequests:0,writes:[],active:0,maxActive:0,failClose:false};
 const handle={name,async queryPermission(){return state.permission},async requestPermission(){state.permissionRequests++;state.permission=state.requestResult;return state.permission},async isSameEntry(other){return handle===other},async getFileHandle(filename,{create=false}={}){
  if(!files.has(filename)){if(!create)throw Object.assign(Error('Not found'),{name:'NotFoundError'});files.set(filename,'')}
  return {async getFile(){const text=files.get(filename);return {size:Buffer.byteLength(text),async text(){return text}}},async createWritable(options){
   assert.equal(options.mode,'exclusive');if(state.active)throw Error('External destination is already being written');state.active++;state.maxActive=Math.max(state.maxActive,state.active);
   let text='',closed=false;const finish=()=>{if(!closed){closed=true;state.active--}};
   return {async write(value){text=value;await turn()},async close(){finish();if(state.failClose){state.failClose=false;throw Error('Synthetic external write failed')}files.set(filename,text);state.writes.push({filename,text})},async abort(){finish()}};
  }};
 }};
 return Object.assign(state,{handle});
}
function fixture({settings=new Map(),destination=folder(),lockManager=locks(),withLocks=true,withPicker=true}={}){
 let readCount=0,current=payload('Initial synthetic notebook'),pickerCalls=0;
 const document={body:{children:[],append(node){this.children.push(node)}},createElement(tag){return {tagName:tag,children:[],style:{},open:false,textContent:'',setAttribute(){},append(...nodes){this.children.push(...nodes)},replaceChildren(...nodes){this.children=nodes},showModal(){this.open=true},close(){this.open=false}}}};
 const indexedDB={open(name){assert.equal(name,'journal-external-folder-v1');const request={result:{close(){},transaction(store,mode){assert.equal(store,'folders');const tx={objectStore(){return {get(key){return {result:settings.get(key)}},put(value,key){assert.equal(mode,'readwrite');settings.set(key,value);return {result:key}},delete(key){settings.delete(key);return {result:undefined}}}}};queueMicrotask(()=>tx.oncomplete?.());return tx}}};queueMicrotask(()=>request.onsuccess?.());return request}};
 const window={indexedDB,crypto:webcrypto,navigator:withLocks?{locks:lockManager}:{},async showDirectoryPicker(options){assert.equal(options.mode,'readwrite');pickerCalls++;return destination.handle}};
 if(!withPicker)delete window.showDirectoryPicker;
 vm.runInNewContext(source,{window,document,TextEncoder,Uint8Array,Blob,Date,Promise,Error,Array,Number,JSON,RegExp});
 const backup=window.AutoBackup.create({id:ID,name:'Matcha Journal',read(){readCount++;return current},validate(data){assert.ok(Array.isArray(data.entries));assert.ok(Array.isArray(data.receipts));assert.equal(typeof data.notebook,'string');return data},apply(){return true}});
 const panel=()=>document.body.children[0];
 async function button(label){backup.open();await until(()=>panel()?.children.some(node=>node.textContent===label));return panel().children.find(node=>node.textContent===label)}
 return {backup,settings,destination,panel,button,setCurrent(value){current=value},reads:()=>readCount,picks:()=>pickerCalls};
}
function copies(destination){return [...destination.files].filter(([name])=>name.endsWith('.json')).map(([filename,text])=>({filename,item:JSON.parse(text)})).sort((a,b)=>a.item.seq-b.item.seq)}
function verify(destination){for(const {item} of copies(destination)){assert.equal(item.format,'local-auto-backup');assert.equal(item.version,1);assert.equal(item.app,ID);assert.equal(item.digest,createHash('sha256').update(JSON.stringify(item.data)).digest('hex'))}}
test('no configured external destination means no notebook read or backup copy',async()=>{
 const f=fixture();assert.equal(await f.backup.capture(),false);assert.equal(f.reads(),0);assert.equal(f.destination.writes.length,0);assert.equal(f.settings.size,0);
});
test('unsupported folder picking keeps automatic copies off and manual recovery available',async()=>{
 const f=fixture({withPicker:false});assert.equal(await f.backup.capture(),false);assert.equal(f.reads(),0);assert.equal(f.destination.writes.length,0);
 await f.button('Restore Auto Backup file');assert.ok(f.panel().children.some(node=>node.textContent.includes('cannot automatically write')));assert.equal(f.settings.size,0);
});
test('chosen memory-only folder receives two newest distinct verified slots; metadata contains no journal',async()=>{
 const f=fixture();await (await f.button('Choose backup folder')).onclick();assert.equal(f.picks(),1);assert.equal(copies(f.destination).length,1);
 assert.equal(await f.backup.capture(payload('Version A')),true);assert.equal(await f.backup.capture(payload('Version A')),false);
 assert.equal(await f.backup.capture(payload('Version B')),true);assert.equal(await f.backup.capture(payload('Version C')),true);
 const saved=copies(f.destination);assert.deepEqual(saved.map(x=>x.item.seq),[3,4]);assert.deepEqual(saved.map(x=>x.item.data.notebook),['Version B','Version C']);verify(f.destination);
 assert.equal(f.destination.files.get('unrelated.txt'),'Keep unrelated external file');
 const config=f.settings.get(ID);assert.deepEqual(Object.keys(config).sort(),['enabled','handle','token']);assert.equal(config.handle,f.destination.handle);assert.equal(f.settings.size,1);
});
test('pause and denied permission do not read journal or write; explicit reconnect resumes',async()=>{
 const f=fixture();await (await f.button('Choose backup folder')).onclick();
 await (await f.button('Pause Auto Backup')).onclick();const writes=f.destination.writes.length,reads=f.reads();
 f.setCurrent(payload('Paused change'));assert.equal(await f.backup.capture(),false);assert.equal(f.reads(),reads);assert.equal(f.destination.writes.length,writes);
 f.destination.permission='denied';f.destination.requestResult='denied';await (await f.button('Reconnect or resume folder')).onclick();assert.equal(f.destination.writes.length,writes);assert.equal(f.destination.permissionRequests,1);
 f.destination.requestResult='granted';await (await f.button('Reconnect or resume folder')).onclick();assert.equal(f.destination.permissionRequests,2);assert.equal(copies(f.destination).at(-1).item.data.notebook,'Paused change');
 f.destination.permission='denied';const afterReconnectReads=f.reads(),afterReconnectWrites=f.destination.writes.length;
 f.setCurrent(payload('Permission revoked'));assert.equal(await f.backup.capture(),false);assert.equal(f.reads(),afterReconnectReads);assert.equal(f.destination.writes.length,afterReconnectWrites);assert.equal(f.destination.permissionRequests,2);
});
test('two tab-like instances serialize writes with shared Web Locks and retain both versions',async()=>{
 const destination=folder(),settings=new Map([[ID,{handle:destination.handle,token:'synthetic-token',enabled:true}]]),lockManager=locks();
 const a=fixture({destination,settings,lockManager}),b=fixture({destination,settings,lockManager});
 assert.deepEqual(await Promise.all([a.backup.capture(payload('Tab A')),b.backup.capture(payload('Tab B'))]),[true,true]);
 assert.deepEqual(copies(destination).map(x=>x.item.seq),[1,2]);assert.deepEqual(copies(destination).map(x=>x.item.data.notebook),['Tab A','Tab B']);assert.equal(destination.maxActive,1);verify(destination);
});
test('single-instance queue preserves serialization when Web Locks is unavailable',async()=>{
 const destination=folder(),settings=new Map([[ID,{handle:destination.handle,token:'synthetic-token',enabled:true}]]),f=fixture({destination,settings,withLocks:false});
 assert.deepEqual(await Promise.all([f.backup.capture(payload('First')),f.backup.capture(payload('Second')),f.backup.capture(payload('Third'))]),[true,true,true]);
 assert.deepEqual(copies(destination).map(x=>x.item.data.notebook),['Second','Third']);assert.equal(destination.maxActive,1);verify(destination);
});
test('a folder changed by another tab prevents queued writes to the former destination',async()=>{
 const destination=folder('First folder'),settings=new Map([[ID,{handle:destination.handle,token:'old-token',enabled:true}]]),lockManager=locks(),f=fixture({destination,settings,lockManager});
 let release,entered;const started=new Promise(resolve=>entered=resolve),hold=new Promise(resolve=>release=resolve);
 const holding=lockManager.request('journal-external-backup:'+ID,async()=>{entered();await hold});await started;
 const pending=f.backup.capture(payload('Queued before folder change'));await turn();
 const next=folder('Second folder');settings.set(ID,{handle:next.handle,token:'new-token',enabled:true});release();await holding;
 assert.equal(await pending,false);assert.equal(destination.writes.length,0);assert.equal(next.writes.length,0);
});
test('failed writable close aborts without losing either existing verified slot',async()=>{
 const destination=folder(),settings=new Map([[ID,{handle:destination.handle,token:'synthetic-token',enabled:true}]]),f=fixture({destination,settings});
 await f.backup.capture(payload('First'));await f.backup.capture(payload('Second'));const before=[...destination.files];destination.failClose=true;
 assert.equal(await f.backup.capture(payload('Interrupted write')),false);assert.deepEqual([...destination.files],before);assert.equal(destination.active,0);
 assert.equal(await f.backup.capture(payload('Retry')),true);assert.deepEqual(copies(destination).map(x=>x.item.data.notebook),['Second','Retry']);verify(destination);
});
test('an ordinarily damaged slot is left untouched and prevents automatic replacement',async()=>{
 const destination=folder(),settings=new Map([[ID,{handle:destination.handle,token:'synthetic-token',enabled:true}]]),f=fixture({destination,settings});
 await f.backup.capture(payload('First'));const saved=copies(destination)[0];destination.files.set(saved.filename,JSON.stringify({...saved.item,data:payload('Accidentally edited file')}));const before=[...destination.files];
 assert.equal(await f.backup.capture(payload('Next change')),false);assert.deepEqual([...destination.files],before);assert.equal(destination.writes.length,1);
});
