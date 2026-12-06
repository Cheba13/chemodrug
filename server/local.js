import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';
import {readFile, writeFile, rename} from 'node:fs/promises';
import {extname, resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
// Тарифы берём из общего модуля, чтобы локальный стенд считал цену так же, как сервер.
import {TARIFF,KINDS,placesOf,priceForItems,sizeOf,itemsFromSize} from './pricing.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const statePath = process.env.LOCAL_ORDERS_FILE || resolve(root, '.local-orders.json');
const port = Number(process.env.PORT || 3000);
const origin = 'http://127.0.0.1:' + port;
const workers = new Map([
  [process.env.PORTER_CODE_1 || 'local-porter-1', {id:'1', name:'Чеботарь Кирилл'}],
  [process.env.PORTER_CODE_2 || 'local-porter-2', {id:'2', name:'Носильщик 2'}],
]);
const steps = {accepted:'arrived', arrived:'carrying', carrying:'completed'};
const terminal = new Set(['completed','cancelled']);
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const types = {'.html':'text/html','.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.webp':'image/webp','.png':'image/png','.svg':'image/svg+xml','.wasm':'application/wasm'};
let orders = {};
try { orders = JSON.parse(await readFile(statePath,'utf8')); }
catch (error) { if (error.code !== 'ENOENT') throw error; }
let queue = Promise.resolve();

function fail(status, message) { throw Object.assign(new Error(message),{status}); }
function mutate(action) {
  const task = queue.then(async () => {
    const draft = structuredClone(orders);
    const order = action(draft);
    await writeFile(statePath+'.tmp',JSON.stringify(draft),{mode:0o600});
    await rename(statePath+'.tmp',statePath);
    orders = draft;
    return order;
  });
  queue = task.catch(() => {});
  return task;
}
async function json(req) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 8192) fail(413,'Слишком большой запрос');
  }
  try { return JSON.parse(raw); } catch { fail(400,'Проверьте данные запроса'); }
}
function orderAt(store,id) { return store[id] || fail(404,'Заказ не найден'); }
function change(order,status) { order.status=status; order.version++; return order; }
function publicOrder(order) {
  const {porter_id, offer_to, ...visible}=order;
  return visible;
}
const server = createServer(async (req,res) => {
  const send=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(data));};
  try {
    if (req.headers.host !== new URL(origin).host) fail(403,'Откройте локальный адрес 127.0.0.1');
    const {pathname:p}=new URL(req.url,origin);
    const method=req.method;
    const page=(type,body)=>{res.writeHead(200,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(method==='HEAD'?undefined:body);};
    if (!['GET','HEAD'].includes(method) && req.headers.origin !== origin) fail(403,'Недопустимый источник');
    if (p==='/api/config') return send(200,{authReady:false,enabled:false,providers:{},localPorters:true,demoPorters:true,tariff:TARIFF});
    if(p==='/api/demo/orders' && method==='POST') {
      // Same contract as the published demo store in server/demo.js: the client sends
      // only synthetic fields and the ticket is generated here, never taken from the body.
      const b=await json(req);
      if(!uuid.test(b.id)) fail(400,'Проверьте данные багажа');
      // Принимаем и состав багажа, и старую пару «размер + число мест».
      let items=null;
      if(b.items&&typeof b.items==='object'&&!Array.isArray(b.items)){
        if(Object.keys(b.items).some(key=>!KINDS.includes(key))) fail(400,'Проверьте данные багажа');
        if(Object.values(b.items).some(n=>!Number.isInteger(n)||n<0||n>TARIFF.maxPlaces)) fail(400,'Проверьте данные багажа');
        items=b.items;
      } else if(['small','medium','large'].includes(b.size)&&Number.isInteger(b.bags)&&b.bags>=1&&b.bags<=TARIFF.maxPlaces){
        items=itemsFromSize(b.size,b.bags);
      }
      const places=items?placesOf(items):0;
      if(!places||places>TARIFF.maxPlaces) fail(400,'Проверьте данные багажа');
      const heavy=b.heavy===true;
      const order=await mutate(store=>{
        if(store[b.id]) return store[b.id];
        if(Object.keys(store).length>=5000)fail(409,'Локальное хранилище заполнено');
        const day=new Date(Date.now()+86400e3).toLocaleDateString('sv-SE',{timeZone:'Europe/Moscow'});
        const order={id:b.id,demo:true,station:'len',train:'740',car:9,seat:109,
          departure:new Date(day+'T14:30:00+03:00').toISOString(),direction:'out',
          bags:places,size:sizeOf(items),items,heavy,price:priceForItems(items,heavy),
          note:'Демонстрационный заказ. Реальная услуга не оформляется.',
          meeting_point:'entrance',destination_point:'car',
          meeting_details:'Внутри вокзала у главного входа',offer_to:'1',status:'new',
          payment_status:'unpaid',payment_link:'',paid_at:null,version:1,
          created_at:new Date().toISOString()};
        store[b.id]=order;
        return order;
      });
      return send(201,{order:publicOrder(order)});
    }
    const customer=p.match(/^\/api\/demo\/orders\/([^/]+)(\/rating)?$/);
    if(customer && uuid.test(customer[1])){
      const [,id,ratingPath]=customer;
      if(method==='GET'&&!ratingPath)return send(200,{order:publicOrder(orderAt(orders,id))});
      if(method==='POST'&&ratingPath){
        const {rating}=await json(req);
        if(!Number.isInteger(rating)||rating<1||rating>5)fail(400,'Выберите от 1 до 5 звёзд');
        const order=await mutate(store=>{
          const order=orderAt(store,id);
          if(order.status!=='completed'||order.rating)fail(409,'Оценка доступна один раз после выполнения');
          order.rating=rating;order.version++;return order;
        });
        return send(200,{order:publicOrder(order)});
      }
    }
    if(p.startsWith('/api/local/porter/')){
      const worker=workers.get((req.headers.authorization||'').replace(/^Bearer /,''));
      if(!worker)fail(401,'Введите код носильщика');
      if(p==='/api/local/porter/orders'&&method==='GET'){
        const visible=Object.values(orders).filter(o=>!terminal.has(o.status)||o.porter_id===worker.id)
          .sort((a,b)=>b.created_at.localeCompare(a.created_at)).slice(0,100)
          .map(o=>({id:o.id,status:o.status,station:o.station,train:o.train,car:o.car,departure:o.departure,bags:o.bags,
            size:o.size,direction:o.direction,price:o.price,payment_status:o.payment_status||'unpaid',mine:o.porter_id===worker.id,
            offered:o.status==='new'&&o.offer_to===worker.id,available:o.status==='new'&&(!o.offer_to||o.offer_to===worker.id),
            ...(o.porter_id===worker.id?{meeting_details:o.meeting_details,meeting_point:o.meeting_point,destination_point:o.destination_point,rating:o.rating}:{})}));
        return send(200,{worker:worker.name,orders:visible});
      }
      const action=p.match(/^\/api\/local\/porter\/orders\/([^/]+)\/(claim|pass|advance|paid)$/);
      if(action&&method==='POST'&&uuid.test(action[1])){
        const [,id,verb]=action;
        const body=await json(req);
        const order=await mutate(store=>{
          const o=orderAt(store,id);
          if(verb==='pass'){
            if(o.status!=='new'||o.offer_to!==worker.id)fail(409,'Предложение уже изменилось');
            o.offer_to=null;return change(o,'new');
          }
          if(verb==='claim'){
            if(o.status!=='new') fail(409,'Этот заказ уже занят');
            if(o.offer_to&&o.offer_to!==worker.id)fail(409,'Заказ предложен другому носильщику');
            o.porter_id=worker.id;o.porter=worker.name;return change(o,'accepted');
          }
          if(o.porter_id!==worker.id)fail(403,'Заказ закреплён за другим носильщиком');
          if(verb==='paid'){
            // Деньги идут напрямую носильщику, сервис только фиксирует зачисление.
            if(o.payment_status==='paid')fail(409,'Оплата уже отмечена');
            o.payment_status='paid';o.paid_at=new Date().toISOString();o.version++;return o;
          }
          if(!steps[o.status]||o.status!==body.expected)fail(409,'Статус уже изменился');
          if(steps[o.status]==='completed'&&o.payment_status!=='paid')fail(409,'Сначала отметьте оплату по СБП');
          return change(o,steps[o.status]);
        });
        return send(200,{order:publicOrder(order)});
      }
    }
    if(p.startsWith('/api/')||!['GET','HEAD'].includes(method))fail(404,'Раздел не найден');
    // The porter cabinet lives in private-admin/ and signs in with a local Bearer code,
    // so it is served here instead of the team login used by the published server.
    if(['/admin','/admin/porter','/porter'].includes(p)) {
      const html=await readFile(resolve(root,'private-admin','porter.html'),'utf8');
      return page('text/html; charset=utf-8',html.replace('data-team-login="true"','data-team-login="false"'));
    }
    if(p==='/admin/porter/app.js')
      return page('application/javascript; charset=utf-8',await readFile(resolve(root,'private-admin','porter.js'),'utf8'));
    const aliases={'/':'index.html'};
    const folder=resolve(root,'public');
    const path=resolve(folder,aliases[p]||'.'+decodeURIComponent(p));
    if(!path.startsWith(folder+sep)||!types[extname(path)])fail(404,'Страница не найдена');
    const bytes=await readFile(path).catch(()=>fail(404,'Страница не найдена'));
    res.writeHead(200,{'Content-Type':types[extname(path)]+(['.html','.js','.css'].includes(extname(path))?'; charset=utf-8':''),'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
    res.end(method==='HEAD'?undefined:bytes);
  } catch(error) {
    send(error.status||500,{error:error.status?error.message:'Ошибка локального сервера'});
  }
});
server.listen(port,'127.0.0.1',()=>console.log('Чемодруг: '+origin));
