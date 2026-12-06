import express from 'express';
import {createServiceControl,serviceAvailability} from './service-control.js';
import * as defaultDemo from './demo.js';
import {porterIdentity,customerDemo} from './demo.js';
import {fileURLToPath} from 'node:url';
import {randomUUID,createHash,scryptSync,timingSafeEqual} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {fromNodeHeaders,toNodeHandler} from 'better-auth/node';
import {z} from 'zod';
import {orderSchema,baggageSchema,baggageOf,paymentLinkSchema,priceFor,canTransition,AppError} from './domain.js';
import {TARIFF,describeItems} from './pricing.js';
import {qrSvg} from './qr.js';
import {PROVIDERS,RK_ALGOS,secretKeyFrom,encryptSecret,packCreds,unpackCreds,isProviderAddress,readNotification,createPayment,readPayment,paymentConfirms,
 robokassaPaymentUrl,readRobokassaNotification,robokassaSignatureValid,readRobokassaPayment,robokassaAck} from './payments.js';
import {makeAuth} from './auth.js';
import {cloudflareSettings,accessGuard} from './cloudflare.js';

const terminal=new Set(['completed','cancelled']);
export function createApp({pool,env=process.env,demo=defaultDemo,control=null,auth=pool?makeAuth(pool,env):null,paymentsFetch=globalThis.fetch,accessKeys,staticDir=fileURLToPath(new URL('../public/',import.meta.url))}={}){
 const {createDemo,readDemo,listDemo,updateDemo,porterFeed,porterAction,rateDemo}=demo;
 const app=express();app.disable('x-powered-by');
 const adminHTML=readFileSync(new URL('../private-admin/admin.html',import.meta.url),'utf8');
 const adminJS=readFileSync(new URL('../private-admin/admin.js',import.meta.url),'utf8');
 const origin=env.BETTER_AUTH_URL||'https://chemodrug.vercel.app';
 const enabled=!!pool&&env.SERVICE_ENABLED==='true';
 const localAccounts=!!pool&&env.LOCAL_ACCOUNTS==='true'&&/^http:\/\/127\.0\.0\.1(?::\d+)?$/.test(origin);
 const cloudflare=cloudflareSettings(env);
 const accountOperations=!!(pool&&auth);
 const previewMode=localAccounts||env.NODE_ENV==='test';
 const controls=control||createServiceControl({pool,persistent:!!env.BLOB_READ_WRITE_TOKEN,initial:previewMode?{mode:'available',message:'',version:0,updatedAt:null}:undefined});
 const availability=async()=>serviceAvailability(await controls.current(),{configured:enabled,legalReady:env.LEGAL_DOCUMENTS_READY==='true'&&env.RU_DATA_READY==='true',localPreview:previewMode});
 const adminIds=new Set((env.ADMIN_USER_IDS||'').split(',').map(s=>s.trim()).filter(Boolean));
 const paymentsKey=secretKeyFrom(env);
 app.use((req,res,next)=>{res.set({'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','Permissions-Policy':'geolocation=(self), microphone=()','Cache-Control':req.path.startsWith('/api/')?'no-store':'no-cache'});next();});
 if(cloudflare){
  if(!pool||!auth)throw new Error('Cloudflare production mode requires PostgreSQL and authentication');
  if((env.BETTER_AUTH_SECRET||'').length<32)throw new Error('Set a random BETTER_AUTH_SECRET for the public site');
  app.use((req,res,next)=>{
   if(req.get('Host')!==cloudflare.host)return res.status(421).end();
   res.set({'Strict-Transport-Security':'max-age=31536000','Content-Security-Policy':"frame-ancestors 'none'; object-src 'none'; base-uri 'self'"});
   next();
  });
  app.use(['/admin','/api/admin'],accessGuard(cloudflare,accessKeys));
  app.use('/api/demo',(req,res)=>res.status(404).json({error:'Демонстрационные заказы отключены'}));
 }
 // Temporary, separate credentials guard the admin interface while account login is unavailable.
 // The live admin API still requires an authenticated user and ADMIN_USER_IDS.
 const previewGuard=(req,res,next)=>{
  if(cloudflare)return res.status(404).end();
  let credentials={};try{credentials=JSON.parse(env.ADMIN_PREVIEW_CREDENTIALS||'{}')}catch{}
  if(!Object.keys(credentials).length)return res.status(503).type('text').send('Доступ команды ещё не настроен');
  const raw=req.headers.authorization||'';let username='',password='';try{if(raw.startsWith('Basic ')&&raw.length<1024){const decoded=Buffer.from(raw.slice(6),'base64').toString();const colon=decoded.indexOf(':');username=decoded.slice(0,colon);password=decoded.slice(colon+1);}}catch{}
  const record=credentials[username];let valid=false;if(record&&password.length<=128){const [salt,hash]=record.split(':');const actual=scryptSync(password,salt,32),expected=Buffer.from(hash,'hex');valid=expected.length===actual.length&&timingSafeEqual(actual,expected);}
  if(!valid)return res.status(401).set({'WWW-Authenticate':'Basic realm="Chemodrug team", charset="UTF-8"','Cache-Control':'no-store'}).type('text').send('Нужен личный логин и пароль участника команды');
  req.teamUsername=username;res.set('Cache-Control','no-store');next();
 };
 app.get('/admin/service-control',previewGuard,async(req,res,next)=>{try{res.json({state:await controls.current(),availability:await availability()});}catch(e){next(e);}});
 app.patch('/admin/service-control',previewGuard,express.json({limit:'2kb'}),async(req,res,next)=>{try{if(req.headers.origin!==origin)throw new AppError(403,'Недопустимый источник');const state=await controls.update(req.body);res.json({state,availability:await availability()});}catch(e){next(e);}});
 const adminViewGuard=cloudflare?async(req,res,next)=>{
  try{
   const session=await auth.api.getSession({headers:fromNodeHeaders(req.headers)});
   if(!session||!adminIds.has(session.user.id))return res.status(403).type('text').send('Войдите в аккаунт администратора на странице /admin');
   next();
  }catch(e){next(e);}
 }:previewGuard;
 if(accountOperations){
  const operationsPage=readFileSync(new URL('../private-admin/operations.html',import.meta.url),'utf8');
  const operationsJS=readFileSync(new URL('../private-admin/operations.js',import.meta.url),'utf8');
  const renderOperations=(space,res)=>res.set('Cache-Control','private, no-store').type('html').send(
   operationsPage.replace('data-space=""','data-space="'+space+'" data-local-accounts="'+localAccounts+'"'));
  app.get('/porter',(req,res)=>renderOperations('porter',res));
  app.get('/admin',(req,res)=>renderOperations('admin',res));
  app.get('/operations.js',(req,res)=>res.type('application/javascript').send(operationsJS));
  if(cloudflare)app.get('/admin/porter',(req,res)=>res.redirect('/porter'));
 }else app.get('/porter',(req,res)=>res.redirect('/admin/porter'));
 const porterHTML=readFileSync(new URL('../private-admin/porter.html',import.meta.url),'utf8');
 const porterJS=readFileSync(new URL('../private-admin/porter.js',import.meta.url),'utf8');
 const porterGuard=(req,res,next)=>previewGuard(req,res,()=>porterIdentity(req.teamUsername)?next():res.status(403).json({error:'Доступ к заказам не выдан'}));
 app.get('/admin/porter',porterGuard,(req,res)=>res.type('html').send(porterHTML));
 app.get('/admin/porter/app.js',porterGuard,(req,res)=>res.type('application/javascript').send(porterJS));
 app.get('/admin/porter/orders',porterGuard,async(req,res,next)=>{try{res.json({worker:porterIdentity(req.teamUsername),orders:await porterFeed(req.teamUsername)});}catch(e){next(e);}});
 app.post('/admin/porter/orders/:id/:verb',porterGuard,express.json({limit:'2kb'}),async(req,res,next)=>{try{if(req.headers.origin!==origin)throw new AppError(403,'Недопустимый источник');await porterAction(req.params.id,req.teamUsername,req.params.verb,req.body);res.json({ok:true});}catch(e){next(e);}});
 app.post('/api/demo/orders/:id/rating',express.json({limit:'2kb'}),async(req,res,next)=>{try{if(req.headers.origin!==origin)throw new AppError(403,'Недопустимый источник');res.json({order:customerDemo(await rateDemo(req.params.id,req.body))});}catch(e){next(e);}});
 app.get('/admin',previewGuard,(req,res)=>res.type('html').send(adminHTML));
 for(const [route,file,type] of [['/admin/flow-preview','flow-preview.html','text/html'],['/admin/economics','economics.html','text/html'],['/admin/economics.js','economics.js','application/javascript'],['/admin/economics-model.js','economics-model.js','application/javascript']]){const content=readFileSync(new URL('../private-admin/'+file,import.meta.url),'utf8');app.get(route,adminViewGuard,(req,res)=>res.type(type).send(content));}
 app.get('/admin/app.js',previewGuard,(req,res)=>res.type('application/javascript').send(adminJS));
 app.get('/admin/demo/orders',previewGuard,async(req,res,next)=>{try{res.json({orders:await listDemo()});}catch(e){next(e);}});
 app.patch('/admin/demo/orders/:id',previewGuard,express.json({limit:'2kb'}),async(req,res,next)=>{try{if(req.headers.origin!==origin)throw new AppError(403,'Недопустимый источник');res.json({order:await updateDemo(req.params.id,req.body)});}catch(e){next(e);}});
 app.post('/api/demo/orders',express.json({limit:'2kb'}),async(req,res,next)=>{try{if(req.headers.origin!==origin)throw new AppError(403,'Недопустимый источник');res.status(201).json({order:customerDemo(await createDemo(req.body))});}catch(e){next(e);}});
 app.get('/api/demo/orders/:id',async(req,res,next)=>{try{const order=await readDemo(req.params.id);if(!order)return res.status(404).json({error:'Тестовый заказ не найден'});res.json({order:customerDemo(order)});}catch(e){next(e);}});
 app.get('/api/config',async(req,res,next)=>{try{const service=await availability();res.json({enabled:service.enabled,service,authReady:!!auth,localAccounts,accountOperations,demoPorters:!cloudflare,providers:{yandex:!!(pool&&env.YANDEX_CLIENT_ID&&env.YANDEX_CLIENT_SECRET),vk:!!(pool&&env.VK_CLIENT_ID)},payments:{method:'sbp',mode:paymentsKey?'auto':'manual'},tariff:TARIFF});}catch(e){next(e);}});
 app.get('/api/health',async(req,res)=>{if(!pool)return res.status(503).json({status:'setup_required'});try{await pool.query('SELECT 1 FROM service_porters LIMIT 1');res.json({status:'ready'});}catch{res.status(503).json({status:'storage_unavailable'});}});
 // Уведомление об оплате. Тело запроса — подсказка, а не доказательство:
 // оплату засчитываем только после повторного запроса статуса в кассе исполнителя.
 // Отметка оплаты идемпотентна: повторное уведомление не меняет заказ и не плодит записей.
 async function markPaid(orderId,paymentId){
  const paid=await pool.query(`WITH changed AS (
    UPDATE service_orders SET payment_status='paid',paid_at=now(),payment_id=COALESCE(NULLIF($2,''),payment_id),version=version+1,updated_at=now()
    WHERE id=$1 AND payment_status='unpaid' RETURNING id
  ) INSERT INTO order_events(id,order_id,actor_id,status)
    SELECT $3,id,NULL,'paid' FROM changed RETURNING order_id`,[orderId,paymentId||'',randomUUID()]);
  return !!paid.rows.length;
 }
 const porterShop=`SELECT o.id,o.price,o.payment_status,o.payment_id,p.payment_provider,p.payment_shop_id,p.payment_secret
   FROM service_orders o JOIN service_porters p ON p.user_id=o.porter_id`;
 // ЮKassa не подписывает уведомления, поэтому источник сначала отсеивается по
 // опубликованным адресам, а оплату подтверждает повторный запрос в кассу.
 async function yookassaHook(req,res){
  const address=String(req.headers['x-forwarded-for']||'').split(',')[0].trim()||req.socket.remoteAddress||'';
  if(env.PAYMENTS_TRUST_IPS!=='false'&&!isProviderAddress(address))return res.status(403).json({error:'Недопустимый источник уведомления'});
  const note=readNotification(req.body);
  if(!note)return res.status(400).json({error:'Непонятное уведомление'});
  if(note.event!=='payment.succeeded'||!pool||!paymentsKey)return res.json({ok:true});
  const found=await pool.query(porterShop+` WHERE o.payment_id=$1 OR ($2<>'' AND o.id::text=$2) LIMIT 1`,[note.paymentId,note.orderId]);
  const order=found.rows[0];
  if(!order||order.payment_status==='paid'||!order.payment_secret||order.payment_provider!=='yookassa')return res.json({ok:true});
  const creds=unpackCreds(order.payment_secret,paymentsKey);
  const payment=await readPayment({fetchImpl:paymentsFetch,shopId:order.payment_shop_id,secretKey:creds.secretKey,paymentId:note.paymentId});
  if(!paymentConfirms(payment,{orderId:order.id,price:order.price,paymentId:order.payment_id||note.paymentId}))return res.json({ok:true,ignored:true});
  res.json({ok:true,paid:await markPaid(order.id,note.paymentId)});
 }
 // Robokassa подписывает уведомление Паролем#2, поэтому подпись здесь — доказательство
 // источника. Сумму и номер заказа всё равно подтверждает запрос состояния счёта.
 async function robokassaHook(body,res){
  const note=readRobokassaNotification(body);
  if(!note)return res.status(400).type('text/plain').send('bad request');
  if(!pool||!paymentsKey)return res.status(503).type('text/plain').send('not configured');
  const found=await pool.query(porterShop+` WHERE o.payment_invoice=$1 LIMIT 1`,[note.invoice]);
  const order=found.rows[0];
  if(!order||order.payment_provider!=='robokassa'||!order.payment_secret)
   return res.status(404).type('text/plain').send('unknown invoice');
  const creds=unpackCreds(order.payment_secret,paymentsKey);
  if(!robokassaSignatureValid(note,{password2:creds.password2,algo:creds.algo}))
   return res.status(403).type('text/plain').send('bad sign');
  if(order.payment_status==='paid')return res.type('text/plain').send(robokassaAck(note.invoice));
  const payment=await readRobokassaPayment({fetchImpl:paymentsFetch,login:order.payment_shop_id,
   password2:creds.password2,algo:creds.algo,invoice:note.invoice});
  // Номер заказа обязателен: он связывает счёт кассы с нашим заказом.
  if(!payment.orderId||!paymentConfirms(payment,{orderId:order.id,price:order.price,paymentId:''}))
   return res.status(409).type('text/plain').send('not confirmed');
  await markPaid(order.id,'');
  res.type('text/plain').send(robokassaAck(note.invoice));
 }
 const paymentsHook=async(req,res)=>{
  try{
   if(req.body&&req.body.type==='notification')return await yookassaHook(req,res);
   const form=req.method==='GET'?req.query:req.body;
   if(form&&(form.InvId!==undefined||form.SignatureValue!==undefined))return await robokassaHook(form,res);
   if(req.method==='GET')return res.status(400).type('text/plain').send('bad request');
   return await yookassaHook(req,res);
  }catch(error){
   // 500 — касса повторит уведомление, оплата не потеряется.
   res.status(error.status===400?400:500).json({error:'Не удалось обработать уведомление'});
  }
 };
 app.post('/api/payments/webhook',express.json({limit:'16kb'}),express.urlencoded({limit:'16kb',extended:false}),paymentsHook);
 // GET-вариант уведомления Robokassa включается в технических настройках магазина.
 app.get('/api/payments/webhook',paymentsHook);
 app.use('/api',(req,res,next)=>{if(!pool||!auth)return res.status(503).json({error:'Регистрация и заказы ещё не подключены. Настраиваем базу данных и вход.'});next();});
 if(auth)app.all('/api/auth/*splat',toNodeHandler(auth));
 app.use(express.json({limit:'16kb'}));
 app.use('/api',async(req,res,next)=>{
  try{
   if(!['GET','HEAD','OPTIONS'].includes(req.method)&&req.headers.origin!==origin)throw new AppError(403,'Недопустимый источник запроса');
   const session=await auth.api.getSession({headers:fromNodeHeaders(req.headers)});
   if(!session)throw new AppError(401,'Войдите в аккаунт');
   req.session=session;req.isAdmin=adminIds.has(session.user.id);
   if(!['GET','HEAD'].includes(req.method)){
    const key=createHash('sha256').update(session.user.id).digest('hex');
    await pool.query('DELETE FROM app_rate_limits WHERE expires_at < now()');
    const r=await pool.query("INSERT INTO app_rate_limits(key,hits,expires_at) VALUES($1,1,now()+interval '1 minute') ON CONFLICT(key) DO UPDATE SET hits=app_rate_limits.hits+1 RETURNING hits",[key]);
    if(r.rows[0].hits>30)throw new AppError(429,'Слишком много запросов. Попробуйте через минуту');
   }
   next();
  }catch(e){next(e);}
 });
 app.get('/api/me',(req,res)=>res.json({id:req.session.user.id,name:req.session.user.name,isAdmin:req.isAdmin}));
 app.get('/api/admin/service-control',async(req,res,next)=>{try{if(!req.isAdmin)throw new AppError(403,'Доступ только администратору');res.json({state:await controls.current(),availability:await availability()});}catch(e){next(e);}});
 app.patch('/api/admin/service-control',async(req,res,next)=>{try{if(!req.isAdmin)throw new AppError(403,'Доступ только администратору');const state=await controls.update(req.body);res.json({state,availability:await availability()});}catch(e){next(e);}});
 if(accountOperations){
  async function requirePorter(req,client=pool){
   const member=await client.query('SELECT user_id FROM service_porters WHERE user_id=$1',[req.session.user.id]);
   if(!member.rows.length)throw new AppError(403,localAccounts?'Введите приглашение для носильщиков':'Попросите администратора выдать доступ носильщика');
  }
  if(localAccounts)app.post('/api/porter/join',async(req,res,next)=>{try{
   const {invite}=z.object({invite:z.string().min(1).max(128)}).parse(req.body);
   if(!env.PORTER_INVITE)throw new AppError(503,'Приглашения пока не настроены');
   const hash=value=>createHash('sha256').update(value).digest();
   if(req.isAdmin||!timingSafeEqual(hash(invite),hash(env.PORTER_INVITE)))throw new AppError(403,'Приглашение не подходит');
   await pool.query('INSERT INTO service_porters(user_id) VALUES($1) ON CONFLICT DO NOTHING',[req.session.user.id]);
   res.json({ok:true});
  }catch(e){next(e);}});
  app.get('/api/porter/orders',async(req,res,next)=>{try{
   await requirePorter(req);
   const result=await pool.query(`SELECT id,station,train,car,departure,direction,bags,size,items,heavy,walk_in,price,status,rating,payment_status,payment_mode,
    COALESCE(porter_id=$1,false) AS mine,status='new' AS available,
    CASE WHEN porter_id=$1 THEN payment_link END AS payment_link,
    CASE WHEN porter_id=$1 THEN meeting_details END AS meeting_details,
    CASE WHEN porter_id=$1 THEN meeting_point END AS meeting_point,
    CASE WHEN porter_id=$1 THEN destination_point END AS destination_point
    FROM service_orders WHERE status NOT IN ('completed','cancelled') OR porter_id=$1
    ORDER BY created_at DESC LIMIT 100`,[req.session.user.id]);
   const profile=await pool.query('SELECT payment_link,payment_provider,payment_shop_id FROM service_porters WHERE user_id=$1',[req.session.user.id]);
   const row=profile.rows[0]||{};
   res.json({worker:req.session.user.name,paymentLink:row.payment_link||'',tariff:TARIFF,orders:result.rows,
    payments:{available:!!paymentsKey,providers:PROVIDERS,provider:row.payment_provider||'',shopId:row.payment_shop_id||'',connected:!!row.payment_provider}});
  }catch(e){next(e);}});
  app.post('/api/porter/payment-link',async(req,res,next)=>{try{
   await requirePorter(req);
   const {paymentLink}=paymentLinkSchema.parse(req.body);
   await pool.query('UPDATE service_porters SET payment_link=$1 WHERE user_id=$2',[paymentLink,req.session.user.id]);
   res.json({paymentLink});
  }catch(e){next(e);}});
  // Касса остаётся у носильщика: сервис хранит её ключ зашифрованным и только создаёт платежи.
  app.post('/api/porter/payment-account',async(req,res,next)=>{try{
   await requirePorter(req);
   const active=await pool.query("SELECT id FROM service_orders WHERE porter_id=$1 AND status NOT IN ('completed','cancelled') AND payment_mode='auto' LIMIT 1",[req.session.user.id]);if(active.rows.length)throw new AppError(409,'Сначала завершите заказы с подключённой кассой');
   const b=z.object({provider:z.enum(['',...PROVIDERS]),shopId:z.string().trim().max(64).default(''),
    secretKey:z.string().trim().max(256).default(''),secretKey2:z.string().trim().max(256).default(''),
    algo:z.enum(RK_ALGOS).default('md5')}).strict().parse(req.body);
   if(!b.provider){
    await pool.query("UPDATE service_porters SET payment_provider='',payment_shop_id='',payment_secret='' WHERE user_id=$1",[req.session.user.id]);
    return res.json({connected:false});
   }
   if(!paymentsKey)throw new AppError(503,'Автоматическое подтверждение не настроено: нет ключа PAYMENTS_KEY');
   let creds;
   if(b.provider==='yookassa'){
    if(!/^\d{4,12}$/.test(b.shopId))throw new AppError(400,'Идентификатор магазина ЮKassa — только цифры');
    if(b.secretKey.length<8)throw new AppError(400,'Вставьте секретный ключ кассы');
    creds={secretKey:b.secretKey};
   }else{
    // Robokassa: идентификатор магазина — логин, и нужны оба технических пароля.
    if(!/^[A-Za-z0-9_.-]{2,64}$/.test(b.shopId))throw new AppError(400,'Идентификатор магазина Robokassa — латиница, цифры, дефис и подчёркивание');
    if(b.secretKey.length<4||b.secretKey2.length<4)throw new AppError(400,'Вставьте пароль №1 и пароль №2 из технических настроек магазина');
    if(b.secretKey===b.secretKey2)throw new AppError(400,'Пароль №1 и пароль №2 должны различаться');
    creds={password1:b.secretKey,password2:b.secretKey2,algo:b.algo};
   }
   await pool.query('UPDATE service_porters SET payment_provider=$1,payment_shop_id=$2,payment_secret=$3 WHERE user_id=$4',
    [b.provider,b.shopId,encryptSecret(packCreds(creds),paymentsKey),req.session.user.id]);
   res.json({connected:true,provider:b.provider,shopId:b.shopId});
  }catch(e){next(e);}});
  // Платёж создаётся в кассе исполнителя сразу после взятия заказа.
  // Любая ошибка кассы не ломает заказ: остаётся ручной режим этапа 0.
  async function preparePayment(orderId,porterId){
   if(!paymentsKey)return;
   const r=await pool.query(`SELECT o.price,p.payment_provider,p.payment_shop_id,p.payment_secret
     FROM service_orders o JOIN service_porters p ON p.user_id=$2 WHERE o.id=$1`,[orderId,porterId]);
   const row=r.rows[0];
   if(!row||!PROVIDERS.includes(row.payment_provider)||!row.payment_secret)return;
   const creds=unpackCreds(row.payment_secret,paymentsKey);
   const description='Чемодруг · заказ '+String(orderId).slice(0,8);
   if(row.payment_provider==='robokassa'){
    // Robokassa опознаёт платёж целым номером счёта: выдаём его заказу один раз.
    const invoice=(await pool.query(`UPDATE service_orders SET payment_invoice=nextval('service_payment_invoice')
      WHERE id=$1 AND payment_invoice IS NULL RETURNING payment_invoice`,[orderId])).rows[0];
    if(!invoice)return;
    // Ссылка подписывается на нашей стороне, запрос в кассу не нужен.
    const link=robokassaPaymentUrl({login:row.payment_shop_id,password1:creds.password1,algo:creds.algo,
     amount:row.price,invoice:invoice.payment_invoice,orderId:String(orderId),description});
    await pool.query("UPDATE service_orders SET payment_link=$1,payment_mode='auto',updated_at=now() WHERE id=$2 AND payment_status='unpaid'",[link,orderId]);
    return;
   }
   const payment=await createPayment({fetchImpl:paymentsFetch,shopId:row.payment_shop_id,secretKey:creds.secretKey,
    amount:row.price,description,orderId:String(orderId),returnUrl:origin+'/'});
   await pool.query("UPDATE service_orders SET payment_id=$1,payment_link=$2,payment_mode='auto',updated_at=now() WHERE id=$3 AND payment_status='unpaid'",
    [payment.paymentId,payment.confirmationUrl,orderId]);
  }
  // Заказ «на месте»: у клиента нет приложения, носильщик сам описывает багаж,
  // цена считается по той же сетке, а оплату клиент делает по QR с экрана носильщика.
  app.post('/api/porter/orders',async(req,res,next)=>{try{
   if(!(await availability()).enabled)throw new AppError(503,'Приём новых заказов временно закрыт');
   await requirePorter(req);
   const b=z.object({idempotencyKey:z.uuid(),station:z.enum(['len','yar','kaz']),
    train:z.string().trim().regex(/^\d{1,4}[а-яa-z]?$/iu),car:z.number().int().min(1).max(99),
    direction:z.enum(['in','out']),contact:z.string().trim().regex(/^\+7\d{10}$/).or(z.literal('')).default(''),
    note:z.string().trim().max(500).default('')}).extend(baggageSchema.shape).strict().parse(req.body);
   const baggage=baggageOf(b);
   const c=await pool.connect();let released=false;
   try{
    await c.query('BEGIN');
    await c.query('SELECT id FROM "user" WHERE id=$1 FOR UPDATE',[req.session.user.id]);await requirePorter(req,c);
    const same=await c.query('SELECT * FROM service_orders WHERE user_id IS NULL AND porter_id=$1 AND idempotency_key=$2',[req.session.user.id,b.idempotencyKey]);
    if(same.rows.length){await c.query('COMMIT');return res.json({order:same.rows[0]});}
    const active=await c.query("SELECT id FROM service_orders WHERE porter_id=$1 AND walk_in AND status NOT IN ('completed','cancelled')",[req.session.user.id]);
    if(active.rows.length)throw new AppError(409,'Сначала завершите предыдущий заказ, оформленный на месте');
    // Встреча уже состоялась — заказ начинается со статуса «на месте».
    const r=await c.query(`INSERT INTO service_orders(id,user_id,idempotency_key,walk_in,status,porter_id,porter,
      station,train,car,departure,direction,bags,size,items,heavy,price,note,contact,meeting_point,destination_point,meeting_details,payment_link)
      VALUES($1,NULL,$2,true,'arrived',$3,$4,$5,$6,$7,NULL,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,'Оформлено носильщиком на месте',
       COALESCE((SELECT payment_link FROM service_porters WHERE user_id=$3),'')) RETURNING *`,
     [randomUUID(),b.idempotencyKey,req.session.user.id,req.session.user.name,b.station,b.train,b.car,b.direction,
      baggage.places,baggage.size,JSON.stringify(baggage.items),baggage.heavy,baggage.price,b.note,b.contact,
      b.direction==='in'?'platform_exit':'entrance',b.direction==='in'?'entrance':'car']);
    await c.query('INSERT INTO order_events(id,order_id,actor_id,status) VALUES($1,$2,$3,$4)',[randomUUID(),r.rows[0].id,req.session.user.id,'arrived']);
    await c.query('COMMIT');c.release();released=true;
    // Платёж готовится после коммита: сбой кассы не должен отменять оформленный заказ.
    try{await preparePayment(r.rows[0].id,req.session.user.id);}catch{}
    const fresh=await pool.query('SELECT * FROM service_orders WHERE id=$1',[r.rows[0].id]);
    res.status(201).json({order:fresh.rows[0]});
   }catch(e){if(!released)await c.query('ROLLBACK');throw e;}finally{if(!released)c.release();}
  }catch(e){next(e);}});
  // QR со ссылкой на оплату своего заказа: клиент наводит камеру телефона.
  app.get('/api/porter/orders/:id/qr.svg',async(req,res,next)=>{try{
   await requirePorter(req);
   const id=z.uuid().parse(req.params.id);
   const r=await pool.query('SELECT payment_link FROM service_orders WHERE id=$1 AND porter_id=$2',[id,req.session.user.id]);
   const link=r.rows[0]?.payment_link||'';
   if(!/^https:\/\//.test(link))throw new AppError(404,'У заказа ещё нет ссылки на оплату');
   res.type('image/svg+xml').set('Cache-Control','no-store').send(qrSvg(link));
  }catch(e){next(e);}});
  app.post('/api/porter/orders/:id/:verb',async(req,res,next)=>{try{
   const client=await pool.connect();let released=false;
   try{await client.query('BEGIN');await client.query('SELECT id FROM "user" WHERE id=$1 FOR UPDATE',[req.session.user.id]);await requirePorter(req,client);
   const id=z.uuid().parse(req.params.id), verb=z.enum(['claim','advance','paid']).parse(req.params.verb);
   // Отметка оплаты: деньги пришли носильщику напрямую, сервис только фиксирует факт.
   if(verb==='paid'){
    const paid=await client.query(`WITH changed AS (
      UPDATE service_orders SET payment_status='paid',paid_at=now(),version=version+1,updated_at=now()
      WHERE id=$1 AND porter_id=$2 AND payment_status='unpaid' AND status IN ('accepted','arrived','carrying')
      RETURNING id
    ) INSERT INTO order_events(id,order_id,actor_id,status)
      SELECT $3,id,$2,'paid' FROM changed RETURNING order_id`,[id,req.session.user.id,randomUUID()]);
    if(!paid.rows.length)throw new AppError(409,'Оплату можно отметить один раз и только по своему активному заказу');
    await client.query('COMMIT');return res.json({ok:true});
   }
   const from=verb==='claim'?'new':z.enum(['accepted','arrived','carrying']).parse(req.body.expected);
   const to={new:'accepted',accepted:'arrived',arrived:'carrying',carrying:'completed'}[from];
   // Заказ не закрывается, пока деньги не получены: иначе багаж донесён, а оплата потеряна.
   if(to==='completed'){
    const current=await client.query('SELECT payment_status FROM service_orders WHERE id=$1 AND porter_id=$2',[id,req.session.user.id]);
    if(current.rows[0]?.payment_status!=='paid')throw new AppError(409,'Сначала отметьте оплату по СБП');
   }
   const result=await client.query(`WITH changed AS (
     UPDATE service_orders SET status=$3,porter_id=$4,porter=$5,version=version+1,updated_at=now(),
       payment_link=CASE WHEN $2='new' THEN COALESCE((SELECT payment_link FROM service_porters WHERE user_id=$4),'') ELSE payment_link END
     WHERE id=$1 AND status=$2 AND (($2='new' AND porter_id IS NULL) OR porter_id=$4)
     RETURNING id
   ) INSERT INTO order_events(id,order_id,actor_id,status)
     SELECT $6,id,$4,$3 FROM changed RETURNING order_id`,[id,from,to,req.session.user.id,req.session.user.name,randomUUID()]);
   if(!result.rows.length)throw new AppError(409,'Заказ уже занят или статус изменился');
   await client.query('COMMIT');client.release();released=true;
   if(verb==='claim')try{await preparePayment(id,req.session.user.id);}catch{}
   res.json({ok:true});
   }catch(e){if(!released)await client.query('ROLLBACK');throw e;}finally{if(!released)client.release();}
  }catch(e){next(e);}});
  app.get('/api/admin/operations',async(req,res,next)=>{try{
   if(!req.isAdmin)throw new AppError(403,'Доступ только администратору');
   const users=await pool.query('SELECT u.id,u.name,u.email,u."createdAt",p.user_id IS NOT NULL AS porter FROM "user" u LEFT JOIN service_porters p ON p.user_id=u.id ORDER BY u."createdAt" DESC LIMIT 200');
   // LEFT JOIN: у заказа, оформленного носильщиком на месте, владельца-аккаунта нет.
   const orders=await pool.query(`SELECT o.id,o.status,o.station,o.train,o.car,o.price,o.porter,o.rating,o.bags,o.items,o.heavy,o.walk_in,
     o.payment_status,o.payment_mode,o.paid_at,COALESCE(u.name,'Клиент на месте') AS customer_name
     FROM service_orders o LEFT JOIN "user" u ON u.id=o.user_id ORDER BY o.created_at DESC LIMIT 200`);
   const events=await pool.query('SELECT e.order_id,e.status,e.created_at,u.name FROM order_events e LEFT JOIN "user" u ON u.id=e.actor_id ORDER BY e.created_at DESC LIMIT 200');
   res.json({users:users.rows.map(u=>({...u,role:adminIds.has(u.id)?'Администратор':u.porter?'Носильщик':'Клиент'})),orders:orders.rows,events:events.rows,serviceControl:{state:await controls.current(),availability:await availability()},support:(await pool.query('SELECT m.*,u.name AS customer_name FROM support_messages m JOIN "user" u ON u.id=m.user_id ORDER BY m.created_at DESC LIMIT 100')).rows});
  }catch(e){next(e);}});
  app.post('/api/admin/porters/:userId',async(req,res,next)=>{try{
   if(!req.isAdmin)throw new AppError(403,'Доступ только администратору');
   const userId=z.string().min(1).max(128).parse(req.params.userId);
   const {enabled}=z.object({enabled:z.boolean()}).strict().parse(req.body);
   if(adminIds.has(userId))throw new AppError(400,'Администратору не нужно выдавать роль носильщика');
   const client=await pool.connect();
   try{
    await client.query('BEGIN');
    const user=await client.query('SELECT id FROM "user" WHERE id=$1 FOR UPDATE',[userId]);
    if(!user.rows.length)throw new AppError(404,'Аккаунт не найден');
    if(enabled)await client.query('INSERT INTO service_porters(user_id) VALUES($1) ON CONFLICT DO NOTHING',[userId]);
    else{
     const active=await client.query("SELECT id FROM service_orders WHERE porter_id=$1 AND status IN ('accepted','arrived','carrying') LIMIT 1",[userId]);
     if(active.rows.length)throw new AppError(409,'Сначала завершите активный заказ носильщика');
     await client.query('DELETE FROM service_porters WHERE user_id=$1',[userId]);
    }
    await client.query('COMMIT');res.json({ok:true});
   }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
  }catch(e){next(e);}});
 }
 app.get('/api/orders',async(req,res,next)=>{try{const r=await pool.query('SELECT * FROM service_orders WHERE user_id=$1 ORDER BY created_at DESC LIMIT 100',[req.session.user.id]);res.json({orders:r.rows});}catch(e){next(e);}});
 app.post('/api/orders',async(req,res,next)=>{
  try{
   if(!(await availability()).enabled)throw new AppError(503,'Приём новых заказов временно закрыт. Уже принятые заказы остаются в работе.');
   const b=orderSchema.parse(req.body);const baggage=baggageOf(b);if((['waiting','storage','other'].includes(b.meetingPoint)||['waiting','storage','other'].includes(b.destinationPoint))&&!b.meetingDetails)throw new AppError(400,'Укажите ориентир для встречи');const time=new Date(b.departure).getTime();
   if(time<Date.now()+5*60e3||time>Date.now()+90*86400e3)throw new AppError(400,'Укажите отправление не раньше чем через 5 минут и не позже 90 дней');
   const c=await pool.connect();try{await c.query('BEGIN');await c.query('SELECT id FROM "user" WHERE id=$1 FOR UPDATE',[req.session.user.id]);
    const same=await c.query('SELECT * FROM service_orders WHERE user_id=$1 AND idempotency_key=$2',[req.session.user.id,b.idempotencyKey]);
    if(same.rows.length){await c.query('COMMIT');return res.json({order:same.rows[0]});}
    const active=await c.query("SELECT id FROM service_orders WHERE user_id=$1 AND status NOT IN ('completed','cancelled')",[req.session.user.id]);
    if(active.rows.length)throw new AppError(409,'У вас уже есть активный заказ');
    const r=await c.query(`INSERT INTO service_orders(id,user_id,idempotency_key,station,train,car,departure,direction,bags,size,items,heavy,price,note,contact,seat,meeting_point,destination_point,meeting_details,terms_version,terms_accepted_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,now()) RETURNING *`,
     [randomUUID(),req.session.user.id,b.idempotencyKey,b.station,b.train,b.car,b.departure,b.direction,
      baggage.places,baggage.size,JSON.stringify(baggage.items),baggage.heavy,baggage.price,
      b.note,b.contact,b.seat||null,b.meetingPoint,b.destinationPoint,b.meetingDetails,b.termsVersion]);
    await c.query('INSERT INTO order_events(id,order_id,actor_id,status) VALUES($1,$2,$3,$4)',[randomUUID(),r.rows[0].id,req.session.user.id,'new']);await c.query('COMMIT');res.status(201).json({order:r.rows[0]});
   }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
  }catch(e){next(e);}
 });
 app.post('/api/orders/:id/cancel',async(req,res,next)=>{try{
  z.uuid().parse(req.params.id);const r=await pool.query("UPDATE service_orders SET status='cancelled',version=version+1,updated_at=now() WHERE id=$1 AND user_id=$2 AND status IN ('new','accepted','arrived') RETURNING *",[req.params.id,req.session.user.id]);
  if(!r.rows.length)throw new AppError(409,'Заказ не найден или уже нельзя отменить');
  await pool.query('INSERT INTO order_events(id,order_id,actor_id,status) VALUES($1,$2,$3,$4)',[randomUUID(),req.params.id,req.session.user.id,'cancelled']);res.json({order:r.rows[0]});
 }catch(e){next(e);}});
 app.post('/api/orders/:id/rating',async(req,res,next)=>{try{z.uuid().parse(req.params.id);const {rating}=z.object({rating:z.number().int().min(1).max(5)}).strict().parse(req.body);const r=await pool.query("UPDATE service_orders SET rating=$1 WHERE id=$2 AND user_id=$3 AND status='completed' AND rating IS NULL RETURNING *",[rating,req.params.id,req.session.user.id]);if(!r.rows.length)throw new AppError(409,'Оценить можно только свой завершённый заказ один раз');res.json({order:r.rows[0]});}catch(e){next(e);}});
 app.delete('/api/account',async(req,res,next)=>{try{
  if(Date.now()-new Date(req.session.session.createdAt).getTime()>10*60e3)throw new AppError(403,'Перед удалением выйдите и войдите заново');
  if(req.body?.confirm!=='DELETE')throw new AppError(400,'Подтвердите удаление');
  const c=await pool.connect();try{await c.query('BEGIN');await c.query('SELECT id FROM "user" WHERE id=$1 FOR UPDATE',[req.session.user.id]);const active=await c.query("SELECT id FROM service_orders WHERE (user_id=$1 OR porter_id=$1) AND status IN ('accepted','arrived','carrying')",[req.session.user.id]);if(active.rows.length)throw new AppError(409,'Сначала завершите или отмените активный заказ');await c.query('DELETE FROM "user" WHERE id=$1',[req.session.user.id]);await c.query('COMMIT');}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
  res.json({deleted:true});
 }catch(e){next(e);}});
 app.get('/api/support',async(req,res,next)=>{try{const r=await pool.query('SELECT id,author_role,body,created_at FROM support_messages WHERE user_id=$1 ORDER BY created_at DESC LIMIT 100',[req.session.user.id]);res.json({messages:r.rows.reverse()});}catch(e){next(e);}});
 app.post('/api/support',async(req,res,next)=>{try{const b=z.object({message:z.string().trim().min(1).max(2000)}).strict().parse(req.body);const r=await pool.query("INSERT INTO support_messages(id,user_id,author_role,body) VALUES($1,$2,'customer',$3) RETURNING id,author_role,body,created_at",[randomUUID(),req.session.user.id,b.message]);res.status(201).json({message:r.rows[0]});}catch(e){next(e);}});
 app.use('/api/admin',(req,res,next)=>req.isAdmin?next():res.status(403).json({error:'Доступ только команде сервиса'}));
 app.get('/api/admin/support',async(req,res,next)=>{try{const r=await pool.query('SELECT m.*,u.name AS customer_name FROM support_messages m JOIN "user" u ON u.id=m.user_id ORDER BY m.created_at DESC LIMIT 300');res.json({messages:r.rows});}catch(e){next(e);}});
 app.post('/api/admin/support/:userId',async(req,res,next)=>{try{const b=z.object({message:z.string().trim().min(1).max(2000)}).strict().parse(req.body);const user=await pool.query('SELECT id FROM "user" WHERE id=$1',[req.params.userId]);if(!user.rows.length)throw new AppError(404,'Пользователь не найден');const r=await pool.query("INSERT INTO support_messages(id,user_id,author_role,body) VALUES($1,$2,'admin',$3) RETURNING id,author_role,body,created_at",[randomUUID(),req.params.userId,b.message]);res.status(201).json({message:r.rows[0]});}catch(e){next(e);}});
 app.get('/api/admin/orders',async(req,res,next)=>{try{const r=await pool.query('SELECT o.*,u.name AS customer_name FROM service_orders o JOIN "user" u ON u.id=o.user_id ORDER BY o.created_at DESC LIMIT 200');res.json({orders:r.rows});}catch(e){next(e);}});
 app.patch('/api/admin/orders/:id',async(req,res,next)=>{try{
  z.uuid().parse(req.params.id);const b=z.object({status:z.enum(['accepted','arrived','carrying','completed','cancelled']),porter:z.string().trim().min(2).max(100).optional(),version:z.number().int().positive()}).strict().parse(req.body);
  const c=await pool.connect();try{await c.query('BEGIN');const r=await c.query('SELECT * FROM service_orders WHERE id=$1 FOR UPDATE',[req.params.id]);const order=r.rows[0];if(!order)throw new AppError(404,'Заказ не найден');if(order.version!==b.version)throw new AppError(409,'Заказ уже изменён. Обновите список');if(!canTransition(order.status,b.status))throw new AppError(409,'Такой переход статуса недоступен');if(b.status==='accepted'&&!b.porter)throw new AppError(400,'Укажите реального исполнителя');
   const updated=await c.query('UPDATE service_orders SET status=$1,porter=COALESCE($2,porter),version=version+1,updated_at=now() WHERE id=$3 RETURNING *',[b.status,b.porter||null,order.id]);await c.query('INSERT INTO order_events(id,order_id,actor_id,status) VALUES($1,$2,$3,$4)',[randomUUID(),order.id,req.session.user.id,b.status]);await c.query('COMMIT');res.json({order:updated.rows[0]});
  }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
 }catch(e){next(e);}});
 app.use('/api',(req,res)=>res.status(404).json({error:'Раздел не найден'}));
 app.use(express.static(staticDir,{index:'index.html',dotfiles:'deny'}));

 app.use((err,req,res,next)=>{if(err instanceof z.ZodError)return res.status(400).json({error:'Проверьте поля формы'});if(err.type==='entity.too.large')return res.status(413).json({error:'Слишком большой запрос'});res.status(err.status||500).json({error:err instanceof AppError?err.message:'Не удалось обработать запрос. Попробуйте позже'});});
 return app;
}
