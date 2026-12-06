import {createServiceControl} from '../server/service-control.js';
import {test} from 'node:test';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
import {memoryPool} from './helpers.js';import {migrate} from '../server/db.js';import {makeAuth} from '../server/auth.js';import {createApp} from '../server/app.js';
test('real auth, isolated orders, admin lifecycle, deletion and revoked session',async()=>{
 const pool=await memoryPool();const env={NODE_ENV:'test',BETTER_AUTH_URL:'http://127.0.0.1:39131',BETTER_AUTH_SECRET:'test-only-secret-which-is-long-and-unpredictable-93765319',SERVICE_ENABLED:'true'};await migrate(pool,env);
 const auth=makeAuth(pool,env);const control=createServiceControl({initial:{mode:'available',message:'',version:0}});let app=createApp({pool,env,auth,control});let server=app.listen(39131,'127.0.0.1');
 const request=async(path,method='GET',cookie='',body)=>{const r=await fetch(env.BETTER_AUTH_URL+path,{method,headers:{Connection:'close',Origin:env.BETTER_AUTH_URL,'Content-Type':'application/json',Cookie:cookie},body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,data:await r.json(),cookie:r.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ')};};
 try{
  assert.equal((await request('/api/orders')).status,401);
  let a=await request('/api/auth/sign-up/email','POST','',{email:'first@example.test',password:'Test-only-password-12345',name:'Первый'});assert.equal(a.status,200,JSON.stringify(a.data));const alice=a.cookie;
  let b=await request('/api/auth/sign-up/email','POST','',{email:'second@example.test',password:'Test-only-password-67890',name:'Второй'});assert.equal(b.status,200,JSON.stringify(b.data));const bob=b.cookie;
  const payload={idempotencyKey:randomUUID(),station:'kaz',train:'740',car:9,seat:109,departure:new Date(Date.now()+86400e3).toISOString(),direction:'out',bags:2,size:'medium',contact:'+79001234567',consent:true,termsVersion:'2026-11-25'};
  let order=await request('/api/orders','POST',alice,payload);assert.equal(order.status,201,JSON.stringify(order.data));const id=order.data.order.id;assert.equal(order.data.order.price,390)  // чемодан 280 + следующее место 110;
  assert.equal((await request('/api/orders','POST',alice,payload)).data.order.id,id);
  assert.equal((await request('/api/orders','GET',bob)).data.orders.length,0);
  assert.equal((await request('/api/orders/'+id+'/cancel','POST',bob,{})).status,409);
  assert.equal((await request('/api/admin/orders','GET',alice)).status,403);
  assert.equal((await request('/api/orders','POST',bob,{...payload,idempotencyKey:randomUUID(),price:1})).status,400);
  assert.equal((await request('/api/orders','POST',bob,{...payload,idempotencyKey:randomUUID(),departure:'2026-09-11T06:30:00+03:00'})).status,400);
  assert.equal((await request('/api/support','POST',alice,{message:'Нужна помощь'})).status,201);
  assert.equal((await request('/api/support','GET',bob)).data.messages.length,0);
  await new Promise(resolve=>server.close(resolve));env.ADMIN_USER_IDS=a.data.user.id;app=createApp({pool,env,auth,control});server=app.listen(39131,'127.0.0.1');
  assert.equal((await request('/api/admin/orders','GET',alice)).status,200);
  assert.equal((await request('/api/admin/support','GET',alice)).data.messages.length,1);
  assert.equal((await request('/api/admin/support/'+a.data.user.id,'POST',alice,{message:'Поможем'})).status,201);
  assert.equal((await request('/api/support','GET',alice)).data.messages.length,2);
  await control.update({mode:'paused',message:'Команда не работает',version:0});
  assert.equal((await request('/api/orders','POST',bob,{...payload,idempotencyKey:randomUUID()})).status,503);
  let version=1;for(const status of ['accepted','arrived','carrying','completed']){
   const r=await request('/api/admin/orders/'+id,'PATCH',alice,{status,version,...(status==='accepted'?{porter:'Чеботарь Кирилл'}:{})});assert.equal(r.status,200,JSON.stringify(r.data));version=r.data.order.version;
   if(status==='accepted')assert.equal((await request('/api/account','DELETE',alice,{confirm:'DELETE'})).status,409);
  }
  assert.equal((await request('/api/orders/'+id+'/rating','POST',alice,{rating:5})).status,200);
  const r=await fetch(env.BETTER_AUTH_URL+'/api/account',{method:'DELETE',headers:{Origin:'https://evil.example','Content-Type':'application/json',Cookie:alice},body:JSON.stringify({confirm:'DELETE'})});assert.equal(r.status,403);
  assert.equal((await request('/api/account','DELETE',alice,{confirm:'DELETE'})).status,200);
  assert.equal((await request('/api/me','GET',alice)).status,401);
  assert.equal((await pool.query('SELECT count(*) FROM support_messages')).rows[0].count,0);
  assert.equal((await pool.query('SELECT count(*) FROM service_orders')).rows[0].count,0);
  assert.equal((await pool.query('SELECT count(*) FROM session WHERE "userId"=$1',[a.data.user.id])).rows[0].count,0);
 }finally{await new Promise(resolve=>server.close(resolve));await pool.end();}
});
test('СБП: ссылка носильщика попадает в заказ, оплата отмечается один раз и держит завершение',async()=>{
 const pool=await memoryPool();const env={NODE_ENV:'test',BETTER_AUTH_URL:'http://127.0.0.1:39133',BETTER_AUTH_SECRET:'test-only-secret-which-is-long-and-unpredictable-24680135',SERVICE_ENABLED:'true',LOCAL_ACCOUNTS:'true',PORTER_INVITE:'test-only-invite'};
 await migrate(pool,env);const auth=makeAuth(pool,env);const server=createApp({pool,env,auth}).listen(39133,'127.0.0.1');
 const request=async(path,method='GET',cookie='',body)=>{const r=await fetch(env.BETTER_AUTH_URL+path,{method,headers:{Connection:'close',Origin:env.BETTER_AUTH_URL,'Content-Type':'application/json',Cookie:cookie},body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,data:await r.json()};};
 const signUp=async(email,name)=>{const r=await fetch(env.BETTER_AUTH_URL+'/api/auth/sign-up/email',{method:'POST',headers:{Connection:'close',Origin:env.BETTER_AUTH_URL,'Content-Type':'application/json'},body:JSON.stringify({email,password:'Test-only-password-13579',name})});return {cookie:r.headers.getSetCookie().map(c=>c.split(';')[0]).join('; '),user:(await r.json()).user};};
 try{
  const client=await signUp('passenger@example.test','Пассажир');
  const porter=await signUp('porter@example.test','Носильщик');
  assert.equal((await request('/api/porter/join','POST',porter.cookie,{invite:'test-only-invite'})).status,200);
  // Ссылку принимаем только по https: это платёжная ссылка самого носильщика.
  assert.equal((await request('/api/porter/payment-link','POST',porter.cookie,{paymentLink:'http://pay.example/нет'})).status,400);
  const link='https://pay.example.test/porter-1';
  assert.equal((await request('/api/porter/payment-link','POST',porter.cookie,{paymentLink:link})).status,200);

  const order=await request('/api/orders','POST',client.cookie,{idempotencyKey:randomUUID(),station:'len',train:'740',car:9,departure:new Date(Date.now()+86400e3).toISOString(),direction:'out',bags:1,size:'medium',contact:'+79001234567',consent:true,termsVersion:'2026-11-25'});
  assert.equal(order.status,201,JSON.stringify(order.data));const id=order.data.order.id;
  assert.equal(order.data.order.payment_status,'unpaid');
  assert.equal((await request('/api/porter/orders/'+id+'/claim','POST',porter.cookie,{})).status,200);
  // После взятия заказа клиент видит ссылку именно этого носильщика.
  assert.equal((await request('/api/orders','GET',client.cookie)).data.orders[0].payment_link,link);
  for(const expected of ['accepted','arrived'])assert.equal((await request('/api/porter/orders/'+id+'/advance','POST',porter.cookie,{expected})).status,200);

  // Неоплаченный заказ не закрывается.
  const early=await request('/api/porter/orders/'+id+'/advance','POST',porter.cookie,{expected:'carrying'});
  assert.equal(early.status,409);assert.match(early.data.error,/оплату/i);
  assert.equal((await request('/api/porter/orders/'+id+'/paid','POST',porter.cookie,{})).status,200);
  assert.equal((await request('/api/porter/orders/'+id+'/paid','POST',porter.cookie,{})).status,409);
  assert.equal((await request('/api/porter/orders/'+id+'/advance','POST',porter.cookie,{expected:'carrying'})).status,200);
  const done=(await request('/api/orders','GET',client.cookie)).data.orders[0];
  assert.equal(done.status,'completed');assert.equal(done.payment_status,'paid');assert.ok(done.paid_at);

  // Чужой заказ отметить оплаченным нельзя.
  const outsider=await signUp('outsider@example.test','Другой');
  assert.equal((await request('/api/porter/join','POST',outsider.cookie,{invite:'test-only-invite'})).status,200);
  assert.equal((await request('/api/porter/orders/'+id+'/paid','POST',outsider.cookie,{})).status,409);
 }finally{await new Promise(resolve=>server.close(resolve));await pool.end();}
});
test('admin UI has a separate password gate and does not expose static files',async()=>{
 const {scryptSync}=await import('node:crypto');const salt='test-only-salt',password='test-only-strong-password';const env={ADMIN_PREVIEW_CREDENTIALS:JSON.stringify({timofey:salt+':'+scryptSync(password,salt,32).toString('hex')})};
 const app=createApp({env}),server=app.listen(39132,'127.0.0.1');try{
 const a=await fetch('http://127.0.0.1:39132/admin');assert.equal(a.status,401);
 const b=await fetch('http://127.0.0.1:39132/admin',{headers:{Authorization:'Basic '+Buffer.from('timofey:'+password).toString('base64')}});assert.equal(b.status,200);assert.match(await b.text(),/Чемодруг/);
 assert.equal((await fetch('http://127.0.0.1:39132/admin.html')).status,404);
 assert.equal((await fetch('http://127.0.0.1:39132/admin.js')).status,404);
 assert.equal((await fetch('http://127.0.0.1:39132/api/admin/orders',{headers:{Authorization:'Basic '+Buffer.from('timofey:'+password).toString('base64')}})).status,503);
 }finally{await new Promise(resolve=>server.close(resolve));}
});
