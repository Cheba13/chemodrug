import test from 'node:test';
import {createServiceControl} from '../server/service-control.js';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {memoryPool} from './helpers.js';
import {migrate} from '../server/db.js';
import {makeAuth} from '../server/auth.js';
import {createApp} from '../server/app.js';
import {priceForItems} from '../server/pricing.js';

test('заказ на месте: носильщик описывает багаж, цена и QR появляются сами',async()=>{
 const pool=await memoryPool();
 const env={NODE_ENV:'test',BETTER_AUTH_URL:'http://127.0.0.1:39137',BETTER_AUTH_SECRET:'test-only-secret-which-is-long-and-unpredictable-357911',
  SERVICE_ENABLED:'true',LOCAL_ACCOUNTS:'true',PORTER_INVITE:'test-only-invite'};
 await migrate(pool,env);
 const auth=makeAuth(pool,env);
 const control=createServiceControl({pool,initial:{mode:'available',message:'',version:0}});
 const server=createApp({pool,env,auth,control}).listen(39137,'127.0.0.1');
 const call=async(path,method='GET',cookie='',body)=>{
  const r=await fetch(env.BETTER_AUTH_URL+path,{method,headers:{Connection:'close',Origin:env.BETTER_AUTH_URL,'Content-Type':'application/json',Cookie:cookie},
   body:body===undefined?undefined:JSON.stringify(body)});
  const type=r.headers.get('content-type')||'';
  return {status:r.status,type,data:type.includes('json')?await r.json():await r.text()};
 };
 const signUp=async(email,name)=>{const r=await fetch(env.BETTER_AUTH_URL+'/api/auth/sign-up/email',{method:'POST',
  headers:{Connection:'close',Origin:env.BETTER_AUTH_URL,'Content-Type':'application/json'},
  body:JSON.stringify({email,password:'Test-only-password-97531',name})});
  return r.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');};
 try{
  const porter=await signUp('onsite@example.test','Носильщик на месте');
  const other=await signUp('other@example.test','Другой носильщик');
  const guest=await signUp('guest@example.test','Пассажир');
  const order={idempotencyKey:randomUUID(),station:'len',direction:'out',train:'740',car:9,items:{case:2,bag:1},heavy:true};

  // Без статуса носильщика оформлять нельзя.
  assert.equal((await call('/api/porter/orders','POST',guest,order)).status,403);
  for(const cookie of [porter,other])
   assert.equal((await call('/api/porter/join','POST',cookie,{invite:'test-only-invite'})).status,200);
  // Запасная ссылка на оплату носильщика попадёт в заказ и станет QR-кодом.
  assert.equal((await call('/api/porter/payment-link','POST',porter,{paymentLink:'https://bank.example.test/pay/onsite'})).status,200);

  await control.update({mode:'paused',message:'Команда ушла',version:0});
  assert.equal((await call('/api/porter/orders','POST',porter,order)).status,503);
  await control.update({mode:'available',message:'Команда на месте',version:1});
  const created=await call('/api/porter/orders','POST',porter,order);
  assert.equal(created.status,201);
  const made=created.data.order;
  // Цена — по той же сетке, что и в приложении клиента.
  assert.equal(made.price,priceForItems({case:2,bag:1},true));
  assert.equal(made.bags,3);
  assert.equal(made.size,'medium');
  assert.deepEqual(made.items,{case:2,bag:1,big:0,oversize:0});
  assert.equal(made.heavy,true);
  // Встреча уже состоялась, аккаунта у клиента нет, расписания у такого заказа тоже нет.
  assert.equal(made.status,'arrived');
  assert.equal(made.walk_in,true);
  assert.equal(made.user_id,null);
  assert.equal(made.departure,null);
  assert.equal(made.payment_status,'unpaid');
  assert.equal(made.payment_link,'https://bank.example.test/pay/onsite');

  // Повтор с тем же ключом не создаёт второй заказ, а новый ключ упирается в активный.
  const again=await call('/api/porter/orders','POST',porter,order);
  assert.equal(again.data.order.id,made.id);
  const second=await call('/api/porter/orders','POST',porter,{...order,idempotencyKey:randomUUID()});
  assert.equal(second.status,409);
  // Пустой состав и чужой тип места не проходят.
  assert.equal((await call('/api/porter/orders','POST',other,{...order,idempotencyKey:randomUUID(),items:{}})).status,400);
  assert.equal((await call('/api/porter/orders','POST',other,{...order,idempotencyKey:randomUUID(),items:{suitcase:1}})).status,400);

  // QR отдаётся только своему заказу.
  const qr=await call('/api/porter/orders/'+made.id+'/qr.svg','GET',porter);
  assert.equal(qr.status,200);
  assert.match(qr.type,/image\/svg\+xml/);
  assert.match(qr.data,/^<svg /);
  assert.equal((await call('/api/porter/orders/'+made.id+'/qr.svg','GET',other)).status,404);

  // В своей ленте носильщик видит заказ и его ссылку, в чужой — ссылки нет.
  const mine=(await call('/api/porter/orders','GET',porter)).data.orders.find(o=>o.id===made.id);
  assert.equal(mine.mine,true);
  assert.equal(mine.available,false);
  assert.equal(mine.payment_link,'https://bank.example.test/pay/onsite');
  const seen=(await call('/api/porter/orders','GET',other)).data.orders.find(o=>o.id===made.id);
  assert.equal(seen.mine,false);
  assert.equal(seen.available,false);
  assert.equal(seen.payment_link,null);
  // Клиенту с аккаунтом чужой заказ «на месте» не виден.
  assert.deepEqual((await call('/api/orders','GET',guest)).data.orders,[]);

  // Заказ не закрывается, пока оплата не отмечена.
  assert.equal((await call('/api/porter/orders/'+made.id+'/advance','POST',porter,{expected:'arrived'})).status,200);
  assert.equal((await call('/api/porter/orders/'+made.id+'/advance','POST',porter,{expected:'carrying'})).status,409);
  assert.equal((await call('/api/porter/orders/'+made.id+'/paid','POST',porter,{})).status,200);
  assert.equal((await call('/api/porter/orders/'+made.id+'/advance','POST',porter,{expected:'carrying'})).status,200);
  // Завершённый заказ освобождает место для следующего.
  assert.equal((await call('/api/porter/orders','POST',porter,{...order,idempotencyKey:randomUUID()})).status,201);
 }finally{await new Promise(resolve=>server.close(resolve));await pool.end();}
});
