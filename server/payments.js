// Этап 1 оплаты: деньги по-прежнему идут напрямую носильщику-самозанятому.
// Сервис не держит чужих денег — он только создаёт платёж в кассе самого исполнителя
// и слушает уведомление о зачислении. Ключи исполнителя лежат в базе в зашифрованном виде.
import {randomUUID,createCipheriv,createDecipheriv,createHash,randomBytes,timingSafeEqual} from 'node:crypto';
import {AppError} from './domain.js';

const API='https://api.yookassa.ru/v3/payments';
export const PROVIDERS=['yookassa','robokassa'];

// ---------- шифрование секретного ключа кассы ----------
export function secretKeyFrom(env){
 const raw=(env.PAYMENTS_KEY||'').trim();
 if(!raw)return null;
 const key=Buffer.from(raw,'hex');
 if(!/^[a-fA-F0-9]{64}$/.test(raw)||key.length!==32)throw new Error('PAYMENTS_KEY должен быть 32 байтами в hex (64 символа)');
 return key;
}
export function encryptSecret(plain,key){
 const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);
 const data=Buffer.concat([cipher.update(plain,'utf8'),cipher.final()]);
 return [iv.toString('base64'),cipher.getAuthTag().toString('base64'),data.toString('base64')].join('.');
}
export function decryptSecret(blob,key){
 const [iv,tag,data]=String(blob).split('.');
 if(!iv||!tag||!data)throw new AppError(500,'Платёжный ключ повреждён');
 const decipher=createDecipheriv('aes-256-gcm',key,Buffer.from(iv,'base64'));
 decipher.setAuthTag(Buffer.from(tag,'base64'));
 return Buffer.concat([decipher.update(Buffer.from(data,'base64')),decipher.final()]).toString('utf8');
}

// У разных касс разный набор реквизитов (ЮKassa — один ключ, Robokassa — два пароля),
// поэтому в базе лежит зашифрованный JSON, а не одна строка.
export function packCreds(creds){return JSON.stringify(creds);}
export function unpackCreds(blob,key){
 const plain=decryptSecret(blob,key);
 if(!plain.startsWith('{'))return {secretKey:plain};  // ключи, сохранённые до появления второго провайдера
 try{return JSON.parse(plain);}catch{throw new AppError(500,'Платёжные реквизиты повреждены');}
}

// ---------- проверка источника уведомления ----------
// Опубликованные адреса ЮKassa. Это первый фильтр, а не доказательство:
// оплату подтверждает только повторный запрос статуса платежа в кассе.
const RANGES=[['185.71.76.0',27],['185.71.77.0',27],['77.75.153.0',25],['77.75.156.11',32],['77.75.156.35',32],['77.75.154.128',25]];
const toLong=ip=>ip.split('.').reduce((sum,part)=>sum*256+Number(part),0);
export function isProviderAddress(address){
 const ip=String(address||'').replace(/^::ffff:/,'').trim();
 if(/^2a02:5180:/i.test(ip))return true;
 if(!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip))return false;
 const value=toLong(ip);
 return RANGES.some(([base,bits])=>{
  const mask=bits===32?-1:~((1<<(32-bits))-1);
  return (value&mask)>>>0===(toLong(base)&mask)>>>0;
 });
}

// ---------- разбор уведомления ----------
export function readNotification(body){
 if(!body||body.type!=='notification'||typeof body.event!=='string')return null;
 const object=body.object;
 if(!object||typeof object.id!=='string')return null;
 const orderId=object.metadata&&typeof object.metadata.order_id==='string'?object.metadata.order_id:'';
 return {event:body.event,paymentId:object.id,orderId};
}

// ---------- запросы в кассу исполнителя ----------
const auth=(shopId,secretKey)=>'Basic '+Buffer.from(shopId+':'+secretKey).toString('base64');
async function request(fetchImpl,url,options){
 const response=await fetchImpl(url,options);
 const text=await response.text();
 let data={};try{data=text?JSON.parse(text):{};}catch{}
 if(!response.ok)throw new AppError(502,'Касса исполнителя отклонила запрос: '+(data.description||response.status));
 return data;
}
export async function createPayment({fetchImpl=globalThis.fetch,shopId,secretKey,amount,description,orderId,returnUrl}){
 const data=await request(fetchImpl,API,{
  method:'POST',
  headers:{Authorization:auth(shopId,secretKey),'Idempotence-Key':randomUUID(),'Content-Type':'application/json'},
  body:JSON.stringify({
   amount:{value:Number(amount).toFixed(2),currency:'RUB'},
   payment_method_data:{type:'sbp'},
   confirmation:{type:'redirect',return_url:returnUrl},
   capture:true,
   description,
   metadata:{order_id:orderId}
  })
 });
 const url=data.confirmation&&data.confirmation.confirmation_url;
 if(typeof data.id!=='string'||typeof url!=='string')throw new AppError(502,'Касса исполнителя не вернула ссылку на оплату');
 return {paymentId:data.id,confirmationUrl:url,status:data.status||'pending'};
}
export async function readPayment({fetchImpl=globalThis.fetch,shopId,secretKey,paymentId}){
 const data=await request(fetchImpl,API+'/'+encodeURIComponent(paymentId),{headers:{Authorization:auth(shopId,secretKey)}});
 return {
  paymentId:typeof data.id==='string'?data.id:'',
  status:data.status||'',
  paid:data.paid===true,
  amount:data.amount&&data.amount.value?Number(data.amount.value):NaN,currency:data.amount?.currency||'',
  orderId:data.metadata&&typeof data.metadata.order_id==='string'?data.metadata.order_id:''
 };
}

// Платёж засчитывается, только если касса сама подтвердила его: статус, сумма и номер заказа.
export function paymentConfirms(payment,{orderId,price,paymentId}){
 if(!payment||payment.status!=='succeeded'||!payment.paid||payment.currency!=='RUB')return false;
 if(paymentId&&(!payment.paymentId||!equal(payment.paymentId,paymentId)))return false;
 if(!payment.orderId||!equal(payment.orderId,orderId))return false;
 return Math.round(payment.amount*100)===Math.round(Number(price)*100);
}
function equal(a,b){
 const left=Buffer.from(String(a)),right=Buffer.from(String(b));
 return left.length===right.length&&timingSafeEqual(left,right);
}

// ---------------------------------------------------------------------------
// Robokassa
// ---------------------------------------------------------------------------
// Отличия от ЮKassa, из-за которых нужен отдельный адаптер:
// 1. Ссылка на оплату собирается на нашей стороне и подписывается Паролем#1 —
//    запрос в кассу при взятии заказа не нужен вовсе.
// 2. Платёж опознаётся целым номером счёта (InvId), а не UUID.
// 3. Уведомление приходит как form-urlencoded и подписано Паролем#2, поэтому
//    подпись здесь — настоящее доказательство источника, а не фильтр по IP
//    (своих диапазонов Robokassa не публикует).
// 4. Ответить нужно строкой OK<номер счёта>, иначе уведомление повторится.
const RK_PAY='https://auth.robokassa.ru/Merchant/Index.aspx';
const RK_STATE='https://auth.robokassa.ru/Merchant/WebService/Service.asmx/OpStateExt';
export const RK_ALGOS=['md5','sha1','sha256','sha384','sha512'];
const digest=(algo,value)=>createHash(RK_ALGOS.includes(algo)?algo:'md5').update(value,'utf8').digest('hex');
// Собственные параметры Shp_* входят в подпись после пароля и строго по алфавиту.
const shpTail=shp=>Object.keys(shp).sort().map(name=>':'+name+'='+shp[name]).join('');
const sum=value=>Number(value).toFixed(2);

export function robokassaPaymentUrl({login,password1,algo='md5',amount,invoice,orderId,description}){
 const shp={Shp_order:String(orderId)};
 const signature=digest(algo,[login,sum(amount),String(invoice),password1].join(':')+shpTail(shp));
 const query=new URLSearchParams({MerchantLogin:login,OutSum:sum(amount),InvId:String(invoice),
  Description:description,IncCurrLabel:'SBP',Culture:'ru',Encoding:'UTF-8',SignatureValue:signature,...shp});
 return RK_PAY+'?'+query.toString();
}

// Из уведомления берём только номер счёта, сумму, подпись и наши же Shp_*.
export function readRobokassaNotification(body){
 if(!body||typeof body!=='object')return null;
 const invoice=String(body.InvId??'').trim(),outSum=String(body.OutSum??'').trim();
 const signature=String(body.SignatureValue??'').trim();
 if(!/^\d{1,19}$/.test(invoice)||!/^\d+([.,]\d+)?$/.test(outSum)||!/^[0-9A-Fa-f]{32,128}$/.test(signature))return null;
 const shp={};
 for(const [name,value] of Object.entries(body))if(/^shp_/i.test(name))shp[name]=String(value);
 return {invoice,outSum,signature,orderId:shp.Shp_order||shp.shp_order||'',shp};
}
export function robokassaSignatureValid(note,{password2,algo='md5'}){
 const expected=digest(algo,[note.outSum,note.invoice,password2].join(':')+shpTail(note.shp));
 return equal(expected.toLowerCase(),note.signature.toLowerCase());
}
export const robokassaAck=invoice=>'OK'+invoice;

// Разбор XML-ответа OpStateExt без внешних зависимостей: сначала выделяем
// разделы, потом берём нужный тег внутри — иначе <Code> из разных разделов путаются.
const number=value=>value===''?NaN:Number(value);
const section=(xml,name)=>{
 const match=new RegExp('<'+name+'\\b[^>]*>([\\s\\S]*?)</'+name+'>').exec(xml);
 return match?match[1]:'';
};
const tag=(xml,name)=>{
 const match=new RegExp('<'+name+'\\b[^>]*>([\\s\\S]*?)</'+name+'>').exec(xml);
 return match?match[1].trim():'';
};
export function readRobokassaState(xml){
 const result=section(xml,'Result'),state=section(xml,'State'),info=section(xml,'Info');
 const fields={};
 for(const field of section(xml,'UserFields').match(/<Field\b[^>]*>[\s\S]*?<\/Field>/g)||[])
  fields[tag(field,'Name')]=tag(field,'Value');
 return {resultCode:number(tag(result,'Code')),resultText:tag(result,'Description'),
  stateCode:number(tag(state,'Code')),outSum:tag(info,'OutSum'),fields};
}
// Приводим ответ Robokassa к той же форме, которую проверяет paymentConfirms.
export async function readRobokassaPayment({fetchImpl=globalThis.fetch,login,password2,algo='md5',invoice}){
 const query=new URLSearchParams({MerchantLogin:login,InvoiceID:String(invoice),
  Signature:digest(algo,[login,String(invoice),password2].join(':'))});
 const response=await fetchImpl(RK_STATE+'?'+query.toString(),{headers:{Accept:'text/xml'}});
 const xml=await response.text();
 if(!response.ok)throw new AppError(502,'Касса исполнителя не ответила о статусе счёта: '+response.status);
 const state=readRobokassaState(xml);
 if(state.resultCode!==0)throw new AppError(502,'Касса исполнителя не нашла счёт: '+(state.resultText||state.resultCode));
 return {paymentId:'',status:state.stateCode===100?'succeeded':'pending',paid:state.stateCode===100,
  amount:state.outSum?Number(state.outSum):NaN,currency:'RUB',orderId:state.fields.Shp_order||state.fields.shp_order||''};
}
