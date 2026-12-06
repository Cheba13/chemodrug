import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {memoryPool} from './helpers.js';
import {migrate} from '../server/db.js';
import {makeAuth} from '../server/auth.js';
import {createApp} from '../server/app.js';
import {secretKeyFrom,encryptSecret,decryptSecret,isProviderAddress,readNotification,paymentConfirms,
 robokassaPaymentUrl,readRobokassaNotification,robokassaSignatureValid,readRobokassaState,robokassaAck} from '../server/payments.js';
const md5=value=>createHash('md5').update(value,'utf8').digest('hex');

const KEY=randomBytes(32).toString('hex');

test('ключи касс шифруются, адреса и уведомления проверяются',()=>{
 const key=secretKeyFrom({PAYMENTS_KEY:KEY});
 const blob=encryptSecret('live_test-secret',key);
 assert.notEqual(blob,'live_test-secret');
 assert.equal(decryptSecret(blob,key),'live_test-secret');
 // Чужим ключом расшифровать нельзя.
 assert.throws(()=>decryptSecret(blob,secretKeyFrom({PAYMENTS_KEY:randomBytes(32).toString('hex')})));
 assert.equal(secretKeyFrom({PAYMENTS_KEY:''}),null);
 assert.throws(()=>secretKeyFrom({PAYMENTS_KEY:'коротко'}));

 for(const ip of ['185.71.76.1','185.71.77.30','77.75.153.5','77.75.156.11','77.75.154.200','::ffff:185.71.76.9','2a02:5180::1'])assert.ok(isProviderAddress(ip),ip);
 for(const ip of ['185.71.76.33','77.75.156.12','8.8.8.8','','не ip','2a03:5180::1'])assert.ok(!isProviderAddress(ip),ip);

 assert.equal(readNotification({type:'event'}),null);
 assert.equal(readNotification({type:'notification',event:'payment.succeeded'}),null);
 assert.deepEqual(readNotification({type:'notification',event:'payment.succeeded',object:{id:'pay-1',metadata:{order_id:'order-1'}}}),
  {event:'payment.succeeded',paymentId:'pay-1',orderId:'order-1'});

 const good={currency:'RUB',status:'succeeded',paid:true,amount:250,orderId:'order-1',paymentId:'pay-1'};
 assert.ok(paymentConfirms(good,{orderId:'order-1',price:250,paymentId:'pay-1'}));
 assert.ok(!paymentConfirms({...good,status:'pending'},{orderId:'order-1',price:250,paymentId:'pay-1'}));
 assert.ok(!paymentConfirms({...good,paid:false},{orderId:'order-1',price:250,paymentId:'pay-1'}));
 assert.ok(!paymentConfirms({...good,amount:10},{orderId:'order-1',price:250,paymentId:'pay-1'}));
 assert.ok(!paymentConfirms({...good,orderId:'order-2'},{orderId:'order-1',price:250,paymentId:'pay-1'}));
 for(const patch of [{currency:'USD'},{orderId:''},{paymentId:''}])assert.ok(!paymentConfirms({...good,...patch},{orderId:'order-1',price:250,paymentId:'pay-1'}));
 assert.ok(!paymentConfirms(null,{orderId:'order-1',price:250,paymentId:'pay-1'}));
});

test('вебхук отмечает оплату только после подтверждения кассой',async()=>{
 const pool=await memoryPool();
 const env={NODE_ENV:'test',BETTER_AUTH_URL:'http://127.0.0.1:39134',BETTER_AUTH_SECRET:'test-only-secret-which-is-long-and-unpredictable-864209',
  SERVICE_ENABLED:'true',LOCAL_ACCOUNTS:'true',PORTER_INVITE:'test-only-invite',PAYMENTS_KEY:KEY,PAYMENTS_TRUST_IPS:'false'};
 await migrate(pool,env);
 // Поддельная касса: заводит платёж и отдаёт его статус. Сеть не используется.
 const kassa={payments:new Map(),calls:[],status:'pending'};
 const paymentsFetch=async(url,options={})=>{
  kassa.calls.push({url,auth:options.headers?.Authorization||''});
  if(options.method==='POST'){
   const body=JSON.parse(options.body);
   const id='pay-'+(kassa.payments.size+1);
   kassa.payments.set(id,{id,status:'pending',paid:false,amount:body.amount,metadata:body.metadata});
   return new Response(JSON.stringify({id,status:'pending',confirmation:{confirmation_url:'https://yoomoney.test/checkout/'+id}}),{status:200});
  }
  const id=decodeURIComponent(url.split('/').pop());
  const payment=kassa.payments.get(id);
  if(!payment)return new Response(JSON.stringify({description:'Платёж не найден'}),{status:404});
  return new Response(JSON.stringify({...payment,status:kassa.status,paid:kassa.status==='succeeded'}),{status:200});
 };
 const auth=makeAuth(pool,env);
 const server=createApp({pool,env,auth,paymentsFetch}).listen(39134,'127.0.0.1');
 const request=async(path,method='GET',cookie='',body)=>{const r=await fetch(env.BETTER_AUTH_URL+path,{method,headers:{Connection:'close',Origin:env.BETTER_AUTH_URL,'Content-Type':'application/json',Cookie:cookie},body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,data:await r.json()};};
 const signUp=async(email,name)=>{const r=await fetch(env.BETTER_AUTH_URL+'/api/auth/sign-up/email',{method:'POST',headers:{Connection:'close',Origin:env.BETTER_AUTH_URL,'Content-Type':'application/json'},body:JSON.stringify({email,password:'Test-only-password-97531',name})});return r.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');};
 const webhook=(paymentId,orderId,event='payment.succeeded')=>fetch(env.BETTER_AUTH_URL+'/api/payments/webhook',{method:'POST',headers:{Connection:'close','Content-Type':'application/json'},body:JSON.stringify({type:'notification',event,object:{id:paymentId,status:'succeeded',metadata:{order_id:orderId}}})});
 try{
  assert.equal((await request('/api/config')).data.payments.mode,'auto');
  const client=await signUp('rider@example.test','Пассажир');
  const porter=await signUp('worker@example.test','Носильщик');
  assert.equal((await request('/api/porter/join','POST',porter,{invite:'test-only-invite'})).status,200);
  assert.equal((await request('/api/porter/payment-account','POST',porter,{provider:'yookassa',shopId:'нечисло',secretKey:'live_test-secret-key'})).status,400);
  assert.equal((await request('/api/porter/payment-account','POST',porter,{provider:'yookassa',shopId:'123456',secretKey:'live_test-secret-key'})).status,200);
  // Секретный ключ кассы не возвращается наружу и лежит в базе зашифрованным.
  const feed=await request('/api/porter/orders','GET',porter);
  assert.deepEqual(feed.data.payments,{available:true,providers:['yookassa','robokassa'],provider:'yookassa',shopId:'123456',connected:true});
  assert.ok(!JSON.stringify(feed.data).includes('live_test-secret-key'));
  const stored=(await pool.query('SELECT payment_secret FROM service_porters')).rows[0].payment_secret;
  assert.ok(stored&&!stored.includes('live_test-secret-key'));

  const created=await request('/api/orders','POST',client,{idempotencyKey:randomUUID(),station:'len',train:'740',car:9,departure:new Date(Date.now()+86400e3).toISOString(),direction:'out',bags:1,size:'medium',contact:'+79001234567',consent:true,termsVersion:'2026-11-25'});
  const id=created.data.order.id;
  assert.equal((await request('/api/porter/orders/'+id+'/claim','POST',porter,{})).status,200);
  const afterClaim=(await request('/api/orders','GET',client)).data.orders[0];
  assert.equal(afterClaim.payment_mode,'auto');
  assert.match(afterClaim.payment_link,/^https:\/\/yoomoney\.test\/checkout\//);
  assert.equal(afterClaim.payment_id,'pay-1');

  // Касса ещё держит платёж в pending — уведомление не засчитывается.
  assert.equal((await webhook('pay-1',id)).status,200);
  assert.equal((await request('/api/orders','GET',client)).data.orders[0].payment_status,'unpaid');
  // Чужой платёж, которого в кассе нет, тоже не отмечает заказ.
  kassa.status='succeeded';
  assert.equal((await webhook('pay-подделка',id)).status,500);
  assert.equal((await request('/api/orders','GET',client)).data.orders[0].payment_status,'unpaid');
  // Настоящее уведомление: касса подтверждает статус и сумму.
  assert.equal((await webhook('pay-1',id)).status,200);
  const paid=(await request('/api/orders','GET',client)).data.orders[0];
  assert.equal(paid.payment_status,'paid');assert.ok(paid.paid_at);
  // Повтор уведомления ничего не меняет и не плодит записей в журнале.
  assert.equal((await webhook('pay-1',id)).status,200);
  assert.equal((await pool.query("SELECT count(*) FROM order_events WHERE status='paid'")).rows[0].count,1);
  assert.equal((await request('/api/porter/orders/'+id+'/advance','POST',porter,{expected:'accepted'})).status,200);

  // Непонятное тело и чужое событие обрабатываются без ошибок.
  assert.equal((await fetch(env.BETTER_AUTH_URL+'/api/payments/webhook',{method:'POST',headers:{Connection:'close','Content-Type':'application/json'},body:'{"type":"event"}'})).status,400);
  assert.equal((await webhook('pay-1',id,'payment.canceled')).status,200);
 }finally{await new Promise(resolve=>server.close(resolve));await pool.end();}
});

test('без ключа PAYMENTS_KEY остаётся ручной режим',async()=>{
 const pool=await memoryPool();
 const env={NODE_ENV:'test',BETTER_AUTH_URL:'http://127.0.0.1:39135',BETTER_AUTH_SECRET:'test-only-secret-which-is-long-and-unpredictable-135790',
  SERVICE_ENABLED:'true',LOCAL_ACCOUNTS:'true',PORTER_INVITE:'test-only-invite'};
 await migrate(pool,env);
 const auth=makeAuth(pool,env);
 const server=createApp({pool,env,auth,paymentsFetch:async()=>{throw new Error('касса не должна вызываться');}}).listen(39135,'127.0.0.1');
 const request=async(path,method='GET',cookie='',body)=>{const r=await fetch(env.BETTER_AUTH_URL+path,{method,headers:{Connection:'close',Origin:env.BETTER_AUTH_URL,'Content-Type':'application/json',Cookie:cookie},body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,data:await r.json()};};
 try{
  assert.equal((await request('/api/config')).data.payments.mode,'manual');
  const r=await fetch(env.BETTER_AUTH_URL+'/api/auth/sign-up/email',{method:'POST',headers:{Connection:'close',Origin:env.BETTER_AUTH_URL,'Content-Type':'application/json'},body:JSON.stringify({email:'solo@example.test',password:'Test-only-password-24680',name:'Носильщик'})});
  const porter=r.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');
  assert.equal((await request('/api/porter/join','POST',porter,{invite:'test-only-invite'})).status,200);
  assert.equal((await request('/api/porter/payment-account','POST',porter,{provider:'yookassa',shopId:'123456',secretKey:'live_test-secret-key'})).status,503);
  assert.equal((await request('/api/porter/orders','GET',porter)).data.payments.available,false);
 }finally{await new Promise(resolve=>server.close(resolve));await pool.end();}
});

test('Robokassa: ссылка подписывается нами, уведомление — паролем №2',()=>{
 const url=new URL(robokassaPaymentUrl({login:'chemodrug',password1:'pass1',amount:250,invoice:1001,orderId:'order-1',description:'Чемодруг · заказ'}));
 assert.equal(url.origin+url.pathname,'https://auth.robokassa.ru/Merchant/Index.aspx');
 assert.equal(url.searchParams.get('IncCurrLabel'),'SBP');
 assert.equal(url.searchParams.get('OutSum'),'250.00');
 assert.equal(url.searchParams.get('Shp_order'),'order-1');
 // Формула старта: MerchantLogin:OutSum:InvId:Пароль#1:Shp_* по алфавиту.
 assert.equal(url.searchParams.get('SignatureValue'),md5('chemodrug:250.00:1001:pass1:Shp_order=order-1'));
 // Другой алгоритм подписи берётся из настроек магазина носильщика.
 const sha=new URL(robokassaPaymentUrl({login:'chemodrug',password1:'pass1',algo:'sha256',amount:250,invoice:1001,orderId:'order-1',description:'х'}));
 assert.equal(sha.searchParams.get('SignatureValue'),createHash('sha256').update('chemodrug:250.00:1001:pass1:Shp_order=order-1').digest('hex'));

 assert.equal(readRobokassaNotification({OutSum:'250.00'}),null);
 assert.equal(readRobokassaNotification({OutSum:'250.00',InvId:'нечисло',SignatureValue:md5('x')}),null);
 const note=readRobokassaNotification({OutSum:'250.00',InvId:'1001',SignatureValue:md5('250.00:1001:pass2:Shp_order=order-1').toUpperCase(),Shp_order:'order-1'});
 assert.deepEqual(note,{invoice:'1001',outSum:'250.00',signature:md5('250.00:1001:pass2:Shp_order=order-1').toUpperCase(),orderId:'order-1',shp:{Shp_order:'order-1'}});
 // Формула уведомления: OutSum:InvId:Пароль#2:Shp_*. Регистр подписи не важен, пароль — важен.
 assert.ok(robokassaSignatureValid(note,{password2:'pass2'}));
 assert.ok(!robokassaSignatureValid(note,{password2:'pass1'}));
 assert.ok(!robokassaSignatureValid({...note,outSum:'10.00'},{password2:'pass2'}));
 assert.ok(!robokassaSignatureValid({...note,shp:{}},{password2:'pass2'}));
 assert.equal(robokassaAck('1001'),'OK1001');

 const xml=state=>'<OperationStateResponse xmlns="http://merchant.roboxchange.com/WebService/"><Result><Code>0</Code></Result>'+
  '<State><Code>'+state+'</Code><StateDate>2026-11-26T10:00:00+03:00</StateDate></State>'+
  '<Info><IncCurrLabel>SBP</IncCurrLabel><PaymentMethod><Code>SBP</Code></PaymentMethod><OutSum>250.00</OutSum></Info>'+
  '<UserFields><Field><Name>Shp_order</Name><Value>order-1</Value></Field></UserFields></OperationStateResponse>';
 // <Code> есть и в Result, и в State, и в PaymentMethod — разбор не должен их путать.
 assert.deepEqual(readRobokassaState(xml(100)),{resultCode:0,resultText:'',stateCode:100,outSum:'250.00',fields:{Shp_order:'order-1'}});
 assert.equal(readRobokassaState(xml(10)).stateCode,10);
 assert.deepEqual(readRobokassaState('<OperationStateResponse><Result><Code>3</Code><Description>Не удалось найти операцию</Description></Result></OperationStateResponse>'),
  {resultCode:3,resultText:'Не удалось найти операцию',stateCode:NaN,outSum:'',fields:{}});
});

test('Robokassa: оплата отмечается только после подтверждения счёта кассой',async()=>{
 const pool=await memoryPool();
 const env={NODE_ENV:'test',BETTER_AUTH_URL:'http://127.0.0.1:39136',BETTER_AUTH_SECRET:'test-only-secret-which-is-long-and-unpredictable-246801',
  SERVICE_ENABLED:'true',LOCAL_ACCOUNTS:'true',PORTER_INVITE:'test-only-invite',PAYMENTS_KEY:KEY};
 await migrate(pool,env);
 // Поддельная касса Robokassa: отдаёт XML состояния счёта. Сеть не используется.
 const kassa={state:10,calls:[]};
 const paymentsFetch=async url=>{
  const query=new URL(url).searchParams;
  kassa.calls.push({invoice:query.get('InvoiceID'),signature:query.get('Signature')});
  return new Response('<OperationStateResponse xmlns="http://merchant.roboxchange.com/WebService/">'+
   '<Result><Code>0</Code></Result><State><Code>'+kassa.state+'</Code></State>'+
   '<Info><OutSum>'+kassa.sum+'</OutSum></Info>'+
   '<UserFields><Field><Name>Shp_order</Name><Value>'+kassa.order+'</Value></Field></UserFields></OperationStateResponse>',
   {status:200,headers:{'Content-Type':'text/xml'}});
 };
 const auth=makeAuth(pool,env);
 const server=createApp({pool,env,auth,paymentsFetch}).listen(39136,'127.0.0.1');
 const request=async(path,method='GET',cookie='',body)=>{const r=await fetch(env.BETTER_AUTH_URL+path,{method,headers:{Connection:'close',Origin:env.BETTER_AUTH_URL,'Content-Type':'application/json',Cookie:cookie},body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,data:await r.json()};};
 const signUp=async(email,name)=>{const r=await fetch(env.BETTER_AUTH_URL+'/api/auth/sign-up/email',{method:'POST',headers:{Connection:'close',Origin:env.BETTER_AUTH_URL,'Content-Type':'application/json'},body:JSON.stringify({email,password:'Test-only-password-97531',name})});return r.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');};
 // Уведомление приходит формой, а не JSON, и в ответ ждёт строку OK<номер счёта>.
 const hook=async(form,method='POST')=>{
  const body=new URLSearchParams(form);
  const r=method==='GET'
   ? await fetch(env.BETTER_AUTH_URL+'/api/payments/webhook?'+body.toString(),{headers:{Connection:'close'}})
   : await fetch(env.BETTER_AUTH_URL+'/api/payments/webhook',{method:'POST',headers:{Connection:'close','Content-Type':'application/x-www-form-urlencoded'},body});
  return {status:r.status,text:(await r.text()).trim()};
 };
 try{
  const client=await signUp('rider2@example.test','Пассажир');
  const porter=await signUp('worker2@example.test','Носильщик');
  assert.equal((await request('/api/porter/join','POST',porter,{invite:'test-only-invite'})).status,200);
  assert.deepEqual((await request('/api/porter/orders','GET',porter)).data.payments.providers,['yookassa','robokassa']);
  // Логин магазина — не число, а два пароля обязательны и должны различаться.
  assert.equal((await request('/api/porter/payment-account','POST',porter,{provider:'robokassa',shopId:'плохой логин',secretKey:'pass1',secretKey2:'pass2'})).status,400);
  assert.equal((await request('/api/porter/payment-account','POST',porter,{provider:'robokassa',shopId:'chemodrug',secretKey:'pass1'})).status,400);
  assert.equal((await request('/api/porter/payment-account','POST',porter,{provider:'robokassa',shopId:'chemodrug',secretKey:'pass1',secretKey2:'pass1'})).status,400);
  assert.equal((await request('/api/porter/payment-account','POST',porter,{provider:'robokassa',shopId:'chemodrug',secretKey:'pass1',secretKey2:'pass2',algo:'md5'})).status,200);
  const feed=await request('/api/porter/orders','GET',porter);
  assert.equal(feed.data.payments.provider,'robokassa');
  assert.ok(!JSON.stringify(feed.data).includes('pass2'));
  // Оба пароля лежат в базе зашифрованными.
  const stored=(await pool.query('SELECT payment_secret FROM service_porters')).rows[0].payment_secret;
  assert.ok(stored&&!stored.includes('pass1')&&!stored.includes('pass2'));

  const created=await request('/api/orders','POST',client,{idempotencyKey:randomUUID(),station:'len',train:'740',car:9,departure:new Date(Date.now()+86400e3).toISOString(),direction:'out',bags:2,size:'large',contact:'+79001234567',consent:true,termsVersion:'2026-11-25'});
  const id=created.data.order.id,price=created.data.order.price;
  assert.equal((await request('/api/porter/orders/'+id+'/claim','POST',porter,{})).status,200);
  const mine=(await request('/api/orders','GET',client)).data.orders[0];
  assert.equal(mine.payment_mode,'auto');
  const link=new URL(mine.payment_link);
  assert.equal(link.origin,'https://auth.robokassa.ru');
  assert.equal(link.searchParams.get('Shp_order'),id);
  assert.equal(link.searchParams.get('OutSum'),price.toFixed(2));
  const invoice=link.searchParams.get('InvId');
  assert.match(invoice,/^\d+$/);
  assert.equal(link.searchParams.get('SignatureValue'),md5('chemodrug:'+price.toFixed(2)+':'+invoice+':pass1:Shp_order='+id));
  kassa.sum=price.toFixed(2);kassa.order=id;
  const sign=(outSum,inv,order)=>md5(outSum+':'+inv+':pass2'+(order===null?'':':Shp_order='+order));
  const paidStatus=async()=>(await request('/api/orders','GET',client)).data.orders[0].payment_status;

  // Чужая подпись не отмечает оплату и даже не доходит до кассы.
  assert.deepEqual(await hook({OutSum:kassa.sum,InvId:invoice,SignatureValue:md5('подделка'),Shp_order:id}),{status:403,text:'bad sign'});
  assert.equal(kassa.calls.length,0);
  // Неизвестный счёт — не наш платёж.
  assert.deepEqual(await hook({OutSum:kassa.sum,InvId:'999999',SignatureValue:sign(kassa.sum,'999999',id),Shp_order:id}),{status:404,text:'unknown invoice'});
  // Подпись верна, но касса ещё не подтвердила счёт.
  assert.deepEqual(await hook({OutSum:kassa.sum,InvId:invoice,SignatureValue:sign(kassa.sum,invoice,id),Shp_order:id}),{status:409,text:'not confirmed'});
  assert.equal(await paidStatus(),'unpaid');
  assert.equal(kassa.calls[0].invoice,invoice);
  assert.equal(kassa.calls[0].signature,md5('chemodrug:'+invoice+':pass2'));
  // Касса называет другую сумму — тоже не засчитываем.
  kassa.state=100;kassa.sum='1.00';
  assert.equal((await hook({OutSum:price.toFixed(2),InvId:invoice,SignatureValue:sign(price.toFixed(2),invoice,id),Shp_order:id})).status,409);
  assert.equal(await paidStatus(),'unpaid');
  // Настоящее уведомление: подпись сошлась и касса подтвердила счёт.
  kassa.sum=price.toFixed(2);
  assert.deepEqual(await hook({OutSum:kassa.sum,InvId:invoice,SignatureValue:sign(kassa.sum,invoice,id),Shp_order:id}),{status:200,text:'OK'+invoice});
  assert.equal(await paidStatus(),'paid');
  // Повтор идемпотентен: тот же ответ, одна запись в журнале, кассу больше не спрашиваем.
  const asked=kassa.calls.length;
  assert.deepEqual(await hook({OutSum:kassa.sum,InvId:invoice,SignatureValue:sign(kassa.sum,invoice,id),Shp_order:id},'GET'),{status:200,text:'OK'+invoice});
  assert.equal(kassa.calls.length,asked);
  assert.equal((await pool.query("SELECT count(*) FROM order_events WHERE status='paid'")).rows[0].count,1);
  assert.equal((await request('/api/porter/orders/'+id+'/advance','POST',porter,{expected:'accepted'})).status,200);
 }finally{await new Promise(resolve=>server.close(resolve));await pool.end();}
});
