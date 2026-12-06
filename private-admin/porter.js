const go = id => document.getElementById(id);
const status = {new:'Свободен',accepted:'Носильщик назначен',arrived:'На месте',carrying:'Несём багаж',completed:'Завершён',cancelled:'Отменён'};
const next = {accepted:'Я на месте',arrived:'Багаж забрал',carrying:'Доставил багаж'};
const names = {kaz:'Казанский',len:'Ленинградский',yar:'Ярославский'};
const baggage = {small:'ручная кладь',medium:'чемодан',large:'крупный багаж'};
const points = {entrance:'Главный вход',waiting:'Зал ожидания',storage:'Камера хранения',other:'Другая точка',platform_exit:'Выход с платформы',car:'Вагон'};
let code='';
const teamLogin=document.body.dataset.teamLogin==='true';
const feedPath=teamLogin?'/admin/porter/orders':'/api/local/porter/orders';
let list=[];
let busy=false;
let revision=0;
const skipped=new Set();
function node(tag,text,css){const e=document.createElement(tag);e.textContent=text;if(css)e.className=css;return e;}
async function call(path,options={}){
 const res=await fetch(feedPath+path,{...options,headers:{...(teamLogin?{}:{Authorization:'Bearer '+code}),'Content-Type':'application/json'}});
 const data=await res.json().catch(()=>({error:'Войдите под логином команды, затем обновите страницу'}));
 if(!res.ok)throw Object.assign(new Error(data.error),{status:res.status});
 return data;
}
function render(){
 const orders=go('orders');
 orders.replaceChildren();
 const visible=list.filter(o=>o.status!=='new'||!skipped.has(o.id)||go('showSkipped').checked);
 if(!visible.length)orders.append(node('p','Заказов пока нет. Список обновляется автоматически.','muted'));
 const priority=o=>o.mine&&next[o.status]?3:o.offered?2:o.available?1:0;
 visible.sort((a,b)=>priority(b)-priority(a));
 for(const o of visible){
  const card=node('article','',o.mine||o.offered?'mine':'');
  const heading=node('h2','№ '+o.id.slice(0,8)+' · '+names[o.station]);
  card.append(heading,node('span',o.mine?'Мой заказ · '+status[o.status]:o.offered?'Новый заказ для вас':o.available?'Свободен':o.status==='new'?'Предложен коллеге':'Занят другим носильщиком','badge'));
  card.append(node('p',(o.direction==='in'?'От поезда':'До поезда')+' '+o.train+' · вагон '+o.car));
  card.append(node('p',new Date(o.departure).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})+' МСК · '+o.bags+' '+(o.bags===1?'место':o.bags<5?'места':'мест')+' · '+baggage[o.size]));
  if(o.mine&&o.meeting_point)card.append(node('p','Маршрут: '+points[o.meeting_point]+' → '+points[o.destination_point]+(o.meeting_details?' · '+o.meeting_details:'')));
  if(o.mine&&o.rating)card.append(node('p','Оценка пассажира: '+o.rating+' из 5'));
  if(o.mine||o.offered)card.insertAdjacentHTML('beforeend',window.ChemodrugFlow.timeline(o.status,'worker'));
  card.append(node('p','Цена для клиента · '+o.price+' ₽'+(o.mine?' · '+(o.payment_status==='paid'?'оплачено':'оплата не отмечена'):''),'muted'));
  // Оплата приходит носильщику напрямую по СБП; заказ не закрывается, пока деньги не пришли.
  if(o.mine&&o.payment_status!=='paid'&&['accepted','arrived','carrying'].includes(o.status)){
   const paid=node('button','Оплата получена');
   paid.onclick=()=>transition(o,'paid',paid);
   card.append(paid);
  }
  if(o.available){
   const take=node('button','Взять заказ');
   take.onclick=()=>transition(o,'claim',take);
   const skip=node('button','Пропустить','secondary');
   skip.onclick=()=>{skipped.add(o.id);if(o.offered)transition(o,'pass',skip);else render();};
   card.append(take,skip);
  } else if(o.mine&&next[o.status]){
   const blocked=o.status==='carrying'&&o.payment_status!=='paid';
   const button=node('button',next[o.status]);
   button.disabled=blocked;
   button.onclick=()=>transition(o,'advance',button);
   card.append(button);
   if(blocked)card.append(node('p','Сначала отметьте оплату по СБП, потом завершайте заказ.','muted'));
  }
  orders.append(card);
 }
}
async function refresh(force=false){
 if((!teamLogin&&!code)||(busy&&!force))return;
 const ticket=++revision;
 try{
  const result=await call('');
  if(ticket!==revision)return;
  go('error').textContent='';go('login').hidden=true;go('board').hidden=false;
  go('worker').textContent=result.worker+' · рабочий экран';go('refresh').textContent='Обновить · '+new Date().toLocaleTimeString('ru-RU');
  if(JSON.stringify(result.orders)!==JSON.stringify(list)||force){list=result.orders;render();}
 }catch(error){
  if(ticket!==revision)return;
  go('error').textContent=error.message;
  if(error.status===401&&!teamLogin)logout();
 }
}
async function transition(o,action,button){
 if(busy)return;
 busy=true;
 button.disabled=true;go('error').textContent='';
 try{await call('/'+o.id+'/'+action,{method:'POST',body:JSON.stringify({expected:o.status,version:o.version})});}
 catch(error){go('error').textContent=error.message;}
 finally{busy=false;await refresh(true);}
}
function logout(){
 revision++;code='';list=[];skipped.clear();
 sessionStorage.removeItem('porter-code');
 go('code').value='';go('orders').replaceChildren();go('login').hidden=false;go('board').hidden=true;
 go('worker').textContent='Локальный кабинет';
}
go('login').onsubmit=e=>{e.preventDefault();go('error').textContent='';code=go('code').value.trim();sessionStorage.setItem('porter-code',code);refresh(true);};
go('logout').onclick=()=>{go('error').textContent='';logout();};
go('showSkipped').onchange=render;
go('refresh').onclick=()=>refresh(true);
if(teamLogin){go('login').hidden=true;go('logout').hidden=true;}
refresh(true);
setInterval(()=>{if(!document.hidden)refresh();},15000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh(true);});
