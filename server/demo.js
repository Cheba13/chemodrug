import {put,get,list,BlobPreconditionFailedError} from '@vercel/blob';
import {z} from 'zod';
import {baggageSchema,baggageOf,canTransition,AppError} from './domain.js';
const names={kirill:'Чеботарь Кирилл',anton:'Антон Никитин',mikhail:'Михаил Мишуков',timofey:'Тимофей Франчук'};
export const porterIdentity=id=>Object.hasOwn(names,id)?names[id]:null;
export function customerDemo(order){const {offer_to,porter_id,...visible}=order;return visible;}
const actionSchema=z.object({expected:z.enum(['new','accepted','arrived','carrying']),version:z.number().int().positive()}).strict();
export function createDemoService(storage={put,get,list}){
 const path=id=>'demo/orders/'+id+'.json';
 async function readVersion(id){z.uuid().parse(id);const r=await storage.get(path(id),{access:'private',useCache:false});return r?{order:await new Response(r.stream).json(),etag:r.blob.etag}:null;}
 async function readDemo(id){return (await readVersion(id))?.order||null;}
 async function changeDemo(id,change){
  const saved=await readVersion(id);if(!saved)throw new AppError(404,'Тестовый заказ не найден');
  const {order,etag}=saved;change(order);order.version++;
  if(!etag)throw new AppError(503,'Хранилище пока недоступно');
  try{await storage.put(path(id),JSON.stringify(order),{access:'private',addRandomSuffix:false,contentType:'application/json',allowOverwrite:true,ifMatch:etag});}
  catch(e){if(e instanceof BlobPreconditionFailedError)throw new AppError(409,'Заказ уже изменился. Обновите список.');throw e;}
  return order;
 }
 async function createDemo(body){
  // Only synthetic data goes into the temporary demo store. Real ticket/contact fields are rejected.
  const b=z.object({id:z.uuid()}).extend(baggageSchema.shape).strict().parse(body);
  const baggage=baggageOf(b);
  const existing=await readDemo(b.id);if(existing)return existing;
  const day=new Date(Date.now()+86400e3).toLocaleDateString('sv-SE',{timeZone:'Europe/Moscow'});
  const o={id:b.id,demo:true,customer_name:'Тестовый пассажир',contact:'Демонстрация без телефона',station:'len',train:'740',car:9,seat:109,departure:new Date(day+'T14:30:00+03:00').toISOString(),direction:'out',bags:baggage.places,size:baggage.size,items:baggage.items,heavy:baggage.heavy,price:baggage.price,note:'Демонстрационный заказ. Реальная услуга не оформляется.',meeting_point:'entrance',destination_point:'car',meeting_details:'Внутри вокзала у главного входа',offer_to:'kirill',status:'new',
   payment_status:'unpaid',payment_link:'',paid_at:null,version:1,created_at:new Date().toISOString()};
  try{await storage.put(path(o.id),JSON.stringify(o),{access:'private',addRandomSuffix:false,contentType:'application/json',allowOverwrite:false});}
  catch(e){const duplicate=await readDemo(b.id);if(duplicate)return duplicate;throw e;}
  return o;
 }
 async function listDemo(){const r=await storage.list({prefix:'demo/orders/',limit:100});const orders=await Promise.all(r.blobs.map(b=>readDemo(b.pathname.split('/').pop().replace('.json',''))));return orders.filter(Boolean).sort((a,b)=>b.created_at.localeCompare(a.created_at)).slice(0,30);}
 async function porterFeed(username){
  if(!porterIdentity(username))throw new AppError(403,'Доступ к заказам не выдан');
  const orders=await listDemo();
  return orders.filter(o=>!['completed','cancelled'].includes(o.status)||o.porter_id===username).map(o=>({id:o.id,status:o.status,version:o.version,station:o.station,train:o.train,car:o.car,departure:o.departure,bags:o.bags,size:o.size,direction:o.direction,price:o.price,payment_status:o.payment_status||'unpaid',mine:o.porter_id===username,offered:o.status==='new'&&o.offer_to===username,available:o.status==='new'&&(!o.offer_to||o.offer_to===username),...(o.porter_id===username?{meeting_details:o.meeting_details,meeting_point:o.meeting_point,destination_point:o.destination_point,rating:o.rating}:{})}));
 }
 async function porterAction(id,username,verb,body){
  if(!porterIdentity(username))throw new AppError(403,'Доступ к заказам не выдан');
  z.enum(['claim','pass','advance','paid']).parse(verb);const b=actionSchema.parse(body);
  return changeDemo(id,o=>{
   if(o.version!==b.version||o.status!==b.expected)throw new AppError(409,'Заказ уже изменился. Обновите список.');
   if(verb==='paid'){
    // Деньги идут напрямую носильщику, сервис только фиксирует зачисление.
    if(o.porter_id!==username)throw new AppError(403,'Заказ закреплён за другим носильщиком');
    if(o.payment_status==='paid')throw new AppError(409,'Оплата уже отмечена');
    o.payment_status='paid';o.paid_at=new Date().toISOString();return;
   }
   if(verb==='advance'){
    if(o.porter_id!==username)throw new AppError(403,'Заказ закреплён за другим носильщиком');
    const next={accepted:'arrived',arrived:'carrying',carrying:'completed'}[o.status];
    if(!next)throw new AppError(409,'Этот этап уже завершён');
    if(next==='completed'&&o.payment_status!=='paid')throw new AppError(409,'Сначала отметьте оплату по СБП');
    o.status=next;return;
   }
   if(o.status!=='new'||(o.offer_to&&o.offer_to!==username))throw new AppError(409,'Заказ уже занят или предложен коллеге');
   if(verb==='pass'){if(o.offer_to!==username)throw new AppError(409,'Предложение уже изменилось');o.offer_to=null;return;}
   o.status='accepted';o.porter_id=username;o.porter=porterIdentity(username);o.offer_to=null;
  });
 }
 async function updateDemo(id,body){
  const b=z.object({status:z.enum(['accepted','arrived','carrying','completed','cancelled']),version:z.number().int().positive(),porter:z.string().max(100).optional()}).strict().parse(body);
  return changeDemo(id,o=>{if(o.version!==b.version||!canTransition(o.status,b.status))throw new AppError(409,'Обновите заказ');o.status=b.status;if(b.status==='accepted'){const username=Object.keys(names).find(id=>b.porter===id||b.porter===names[id]);o.porter=username?names[username]:'Демонстрационный исполнитель';o.porter_id=username||null;o.offer_to=null;}});
 }
 async function rateDemo(id,body){const {rating}=z.object({rating:z.number().int().min(1).max(5)}).strict().parse(body);return changeDemo(id,o=>{if(o.status!=='completed'||o.rating)throw new AppError(409,'Оценка доступна один раз после выполнения');o.rating=rating;});}
 return {readDemo,createDemo,listDemo,updateDemo,porterFeed,porterAction,rateDemo};
}
export const {readDemo,createDemo,listDemo,updateDemo,porterFeed,porterAction,rateDemo}=createDemoService();
