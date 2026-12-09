const {test}=require('node:test');
const assert=require('node:assert/strict');
const {webcrypto,randomUUID}=require('node:crypto');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {spawnSync}=require('node:child_process');
const core=require('../assistant-inbox-core.js')('matcha');
globalThis.crypto ||= webcrypto;
async function fixture(t){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'matcha-cli-fixture-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const pair=await webcrypto.subtle.generateKey({name:'RSA-OAEP',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},false,['encrypt','decrypt']);
 const publicKey=await webcrypto.subtle.exportKey('jwk',pair.publicKey),key={type:'matcha-assistant-public-key',version:1,publicKey,keyId:await core.keyId(publicKey)};
 const payload={app:'matcha',version:1,id:randomUUID(),entries:[{id:randomUUID(),name:'Synthetic CLI matcha',company:'Fixture producer',notes:'Synthetic notes'}]};
 const keyPath=path.join(dir,'public-fixture.json'),inputPath=path.join(dir,'synthetic-plaintext.json'),outputPath=path.join(dir,payload.id+'.json');
 await fs.writeFile(keyPath,JSON.stringify(key));await fs.writeFile(inputPath,JSON.stringify(payload));
 const run=(output=outputPath)=>spawnSync(process.execPath,[path.join(__dirname,'../scripts/create-delivery.mjs'),keyPath,inputPath,output],{encoding:'utf8',timeout:10000});
 return {dir,key,pair,payload,keyPath,inputPath,outputPath,run};
}
test('documented CLI creates a real decryptable synthetic envelope with private output mode',async t=>{
 const f=await fixture(t),result=f.run();assert.equal(result.status,0,result.stderr);const text=await fs.readFile(f.outputPath,'utf8');assert.equal(text.includes('Synthetic CLI matcha'),false);
 const clear=await core.decryptDelivery(JSON.parse(text),{...f.key,privateKey:f.pair.privateKey});assert.equal(clear.entries[0].name,'Synthetic CLI matcha');assert.equal(clear.entries[0].rating,null);if(process.platform!=='win32')assert.equal((await fs.stat(f.outputPath)).mode&0o777,0o600);
});
test('documented CLI refuses to overwrite an already prepared delivery',async t=>{
 const f=await fixture(t);assert.equal(f.run().status,0);const original=await fs.readFile(f.outputPath,'utf8');const retry=f.run();assert.equal(retry.status,1);assert.match(retry.stderr,/exist/i);assert.equal(await fs.readFile(f.outputPath,'utf8'),original);
});
test('CLI validates output identity and ordinary invalid ratings before creating a packet',async t=>{
 const f=await fixture(t),wrong=path.join(f.dir,'wrong-name.json');assert.equal(f.run(wrong).status,1);await assert.rejects(fs.stat(wrong),{code:'ENOENT'});
 await fs.writeFile(f.inputPath,JSON.stringify({...f.payload,entries:[{...f.payload.entries[0],rating:6}]}));const bad=f.run();assert.equal(bad.status,1);assert.match(bad.stderr,/rating/i);await assert.rejects(fs.stat(f.outputPath),{code:'ENOENT'});
});
