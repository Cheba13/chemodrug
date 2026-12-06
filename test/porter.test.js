import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,scryptSync} from 'node:crypto';
import {BlobPreconditionFailedError} from '@vercel/blob';
import {createDemoService,customerDemo} from '../server/demo.js';
import {createApp} from '../server/app.js';
function memoryBlob(){const records=new Map();let etag=0;return {async get(path){const r=records.get(path);return r?{stream:new Response(r.data).body,blob:{etag:r.etag}}:null;},async put(path,data,options){const current=records.get(path);if(options.ifMatch&&current?.etag!==options.ifMatch)throw new BlobPreconditionFailedError();if(current&&!options.allowOverwrite)throw new BlobPreconditionFailedError();records.set(path,{data,etag:String(++etag)});},async list(){return {blobs:[...records.keys()].map(pathname=>({pathname}))};}};}
test('porter claim race, ownership, ratings and admin compatibility',async()=>{
 const demo=createDemoService(memoryBlob());let o=await demo.createDemo({id:randomUUID(),size:'medium',bags:1});
 assert.equal((await demo.porterFeed('anton'))[0].available,false);
 await assert.rejects(demo.porterAction(o.id,'anton','claim',{expected:'new',version:1}),e=>e.status===409);
 await demo.porterAction(o.id,'kirill','pass',{expected:'new',version:1});
 const race=await Promise.allSettled(['kirill','anton'].map(u=>demo.porterAction(o.id,u,'claim',{expected:'new',version:2})));
 assert.equal(race.filter(x=>x.status==='fulfilled').length,1);
 assert.equal(race.filter(x=>x.status==='rejected'&&x.reason.status===409).length,1);
 o=await demo.readDemo(o.id);const owner=o.porter_id,other=owner==='kirill'?'anton':'kirill';
 await assert.rejects(demo.porterAction(o.id,other,'advance',{expected:'accepted',version:o.version}),e=>e.status===403);
 for(const expected of ['accepted','arrived']){o=await demo.porterAction(o.id,owner,'advance',{expected,version:o.version});}
 // Заказ не закрывается, пока оплата по СБП не отмечена.
 await assert.rejects(demo.porterAction(o.id,owner,'advance',{expected:'carrying',version:o.version}),e=>e.status===409&&/оплату/i.test(e.message));
 o=await demo.porterAction(o.id,owner,'paid',{expected:'carrying',version:o.version});
 assert.equal(o.payment_status,'paid');assert.ok(o.paid_at);
 await assert.rejects(demo.porterAction(o.id,owner,'paid',{expected:'carrying',version:o.version}),e=>e.status===409);
 o=await demo.porterAction(o.id,owner,'advance',{expected:'carrying',version:o.version});
 assert.equal(o.status,'completed');o=await demo.rateDemo(o.id,{rating:5});assert.equal(o.rating,5);
 await assert.rejects(demo.rateDemo(o.id,{rating:1}),e=>e.status===409);
 const visible=customerDemo(o);assert.ok(!('porter_id' in visible));assert.ok(!('offer_to' in visible));
 await assert.rejects(demo.createDemo({id:randomUUID(),size:'medium',bags:1,contact:'+79001234567'}));
 let admin=await demo.createDemo({id:randomUUID(),size:'small',bags:2});admin=await demo.updateDemo(admin.id,{status:'accepted',version:1,porter:'kirill'});assert.equal(admin.porter_id,'kirill');
});
test('porter routes are private, check identity and reject cross-origin mutations',async()=>{
 const salt='test-salt',pass='test-password',hash=salt+':'+scryptSync(pass,salt,32).toString('hex');const demo=createDemoService(memoryBlob());const env={BETTER_AUTH_URL:'http://127.0.0.1:39134',ADMIN_PREVIEW_CREDENTIALS:JSON.stringify({kirill:hash,outsider:hash})};const server=createApp({demo,env}).listen(39134,'127.0.0.1');
 const auth=user=>'Basic '+Buffer.from(user+':'+pass).toString('base64');
 try{
  for(const path of ['/admin/porter','/admin/porter/app.js','/admin/porter/orders'])assert.equal((await fetch(env.BETTER_AUTH_URL+path)).status,401);
  assert.equal((await fetch(env.BETTER_AUTH_URL+'/porter.html')).status,404);
  assert.equal((await fetch(env.BETTER_AUTH_URL+'/porter.js')).status,404);
  assert.equal((await fetch(env.BETTER_AUTH_URL+'/admin/porter',{headers:{Authorization:auth('outsider')}})).status,403);
  assert.equal((await fetch(env.BETTER_AUTH_URL+'/admin/porter',{headers:{Authorization:auth('kirill')}})).status,200);
  const o=await demo.createDemo({id:randomUUID(),size:'small',bags:1});
  const request=origin=>fetch(env.BETTER_AUTH_URL+'/admin/porter/orders/'+o.id+'/claim',{method:'POST',headers:{Authorization:auth('kirill'),Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({expected:'new',version:1})});
  assert.equal((await request('https://evil.example')).status,403);assert.equal((await request(env.BETTER_AUTH_URL)).status,200);
 }finally{await new Promise(resolve=>server.close(resolve));}
});
