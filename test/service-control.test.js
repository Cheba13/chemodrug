import test from 'node:test';
import assert from 'node:assert/strict';
import {scryptSync} from 'node:crypto';
import {createServiceControl,serviceAvailability} from '../server/service-control.js';
import {createApp} from '../server/app.js';
import {BlobPreconditionFailedError} from '@vercel/blob';
function store(){let record=null;return {async get(){return record?{stream:new Response(record.body).body,blob:{etag:record.etag}}:null;},async put(_,body,options){if(record&&(!options.allowOverwrite||options.ifMatch!==record.etag))throw new BlobPreconditionFailedError();record={body,etag:String(Number(record?.etag||0)+1)};}};}
test('service state persists and stale updates cannot reopen a newer pause',async()=>{
 const storage=store(),a=createServiceControl({storage,persistent:true}),b=createServiceControl({storage,persistent:true});
 assert.equal((await a.current()).mode,'development');await a.update({mode:'available',message:'Команда на месте',version:0});
 assert.equal((await b.current()).mode,'available');const r=await Promise.allSettled([a.update({mode:'paused',message:'Не работаем',version:1}),b.update({mode:'development',message:'Готовим',version:1})]);
 assert.equal(r.filter(x=>x.status==='fulfilled').length,1);assert.equal(r.filter(x=>x.status==='rejected'&&x.reason.status===409).length,1);
 const current=await a.current();assert.equal(current.version,2);assert.equal(serviceAvailability(current,{configured:true,legalReady:true}).enabled,false);
 assert.equal(serviceAvailability({mode:'available'}, {configured:true,legalReady:false}).enabled,false);
 const broken=createServiceControl({persistent:true,storage:{get:async()=>{throw Error('down')}}});assert.equal(serviceAvailability(await broken.current(),{configured:true,legalReady:true}).enabled,false);
});
test('service control requires team credentials and trusted origin',async()=>{
 const salt='test-salt',password='test-only-password',env={BETTER_AUTH_URL:'http://127.0.0.1:39135',ADMIN_PREVIEW_CREDENTIALS:JSON.stringify({timofey:salt+':'+scryptSync(password,salt,32).toString('hex')})};
 const control=createServiceControl();const server=createApp({env,control}).listen(39135,'127.0.0.1');const Authorization='Basic '+Buffer.from('timofey:'+password).toString('base64');
 try{
 assert.equal((await fetch(env.BETTER_AUTH_URL+'/admin/service-control')).status,401);
 const patch=origin=>fetch(env.BETTER_AUTH_URL+'/admin/service-control',{method:'PATCH',headers:{Authorization,Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({mode:'paused',message:'Команда не работает',version:0})});
 assert.equal((await patch('https://evil.example')).status,403);assert.equal((await patch(env.BETTER_AUTH_URL)).status,200);
 const config=await(await fetch(env.BETTER_AUTH_URL+'/api/config')).json();assert.equal(config.service.mode,'paused');assert.equal(config.enabled,false);
 assert.equal((await patch(env.BETTER_AUTH_URL)).status,409);
 }finally{await new Promise(resolve=>server.close(resolve));}
});


test('database service mode persists across controllers and competing updates',async()=>{
 const {memoryPool}=await import('./helpers.js');const pool=await memoryPool();
 try{await pool.query('CREATE TABLE service_control(id text PRIMARY KEY,state jsonb NOT NULL)');
 const a=createServiceControl({pool}),b=createServiceControl({pool});
 await a.update({mode:'available',message:'Готовы',version:0});assert.equal((await b.current()).mode,'available');
 const results=await Promise.allSettled([a.update({mode:'paused',message:'Пауза',version:1}),b.update({mode:'development',message:'Готовим',version:1})]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal((await b.current()).version,2);
 }finally{await pool.end();}
});
