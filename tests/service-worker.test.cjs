const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const source=fs.readFileSync(require('node:path').join(__dirname,'../service-worker.js'),'utf8');
function worker({failWrite=false}={}){
 const origin='https://example.test',base=origin+'/matcha/';
 const stores=new Map(),handlers={};let network;
 const key=request=>new URL(typeof request==='string'?request:request.url,base).href;
 const caches={async open(name){if(!stores.has(name))stores.set(name,new Map());const map=stores.get(name);return {async match(req){return map.get(key(req))?.clone()},async put(req,res){if(failWrite)throw Error("cache full");map.set(key(req),res.clone())}}},async match(req){for(const map of stores.values()){const hit=map.get(key(req));if(hit)return hit.clone()}},async keys(){return [...stores.keys()]},async delete(name){return stores.delete(name)}};
 const self={location:new URL(base+'service-worker.js'),addEventListener:(type,handler)=>handlers[type]=handler};
 vm.runInNewContext(source,{self,location:self.location,caches,URL,Response,console:{warn(){}},fetch:()=>network()});
 return {caches,setNetwork(fn){network=fn},async seed(body){const cache=await caches.open(source.match(/const CACHE_NAME = "([^"]+)" \+ SW_VERSION/)[1]+source.match(/const SW_VERSION = "([^"]+)"/)[1]);await cache.put('./index.html',new Response(body))},async fetch(path='index.html',mode='navigate'){let response;handlers.fetch({request:{url:new URL(path,base).href,method:'GET',mode},respondWith(p){response=p}});return response}};
}
test('503 preserves a known good shell for the next truly offline navigation',async()=>{
 const sw=worker();await sw.seed('healthy shell');sw.setNetwork(async()=>new Response('maintenance',{status:503}));
 assert.equal(await (await sw.fetch()).text(),'healthy shell');
 sw.setNetwork(async()=>{throw Error('offline')});
 assert.equal(await (await sw.fetch()).text(),'healthy shell');
});
test('first-load HTTP failure is returned without caching the error page',async()=>{
 const sw=worker();sw.setNetwork(async()=>new Response('maintenance',{status:503}));
 const first=await sw.fetch();assert.equal(first.status,503);assert.equal(await first.text(),'maintenance');
 sw.setNetwork(async()=>{throw Error('offline')});
 assert.equal((await sw.fetch()).type,'error');
});
test('successful navigation refreshes only the app shell cache',async()=>{
 const sw=worker();await sw.seed('old');sw.setNetwork(async()=>new Response('new'));
 assert.equal(await (await sw.fetch()).text(),'new');
 sw.setNetwork(async()=>{throw Error('offline')});
 assert.equal(await (await sw.fetch()).text(),'new');
});
test('update checks, inbox and delivery keys bypass cache handling',async()=>{
 const sw=worker();sw.setNetwork(async()=>{throw Error('must not intercept')});
 for(const path of ['index.html?_check=1','inbox/test.json','delivery-key.json','https://other.test/index.html'])assert.equal(await sw.fetch(path),undefined,path);
});
test('offline fallback never borrows a sibling app shell',async()=>{
 const sw=worker();await (await sw.caches.open('sibling-shell')).put('./index.html',new Response('sibling'));
 sw.setNetwork(async()=>{throw Error('offline')});assert.equal((await sw.fetch()).type,'error');
});

test('a cache write failure still serves the successful network document',async()=>{
 const sw=worker({failWrite:true});sw.setNetwork(async()=>new Response('healthy network'));
 assert.equal(await (await sw.fetch()).text(),'healthy network');
});
