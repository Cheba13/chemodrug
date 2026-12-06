const $=id=>document.getElementById(id);
const isAdmin=document.body.dataset.space==='admin';
const localAccounts=document.body.dataset.localAccounts==='true';
const status={new:'Новый',accepted:'Принят',arrived:'На месте',carrying:'Багаж в пути',completed:'Завершён',cancelled:'Отменён'};
const stations={kaz:'Казанский',len:'Ленинградский',yar:'Ярославский'};
const actions={accepted:'Я на месте',arrived:'Багаж забрал',carrying:'Доставил багаж'};
const points={entrance:'Главный вход',waiting:'Зал ожидания',storage:'Камера хранения',other:'Другая точка',platform_exit:'Выход с платформы',car:'Вагон'};
let me, signup=false, previous='', busy=false;
let adminData, porterData;
const sessionKey=isAdmin?'chemodrug-admin-session':'chemodrug-porter-session';
let token=localAccounts?sessionStorage.getItem(sessionKey)||'':'';
const skipped=new Set();
$('title').textContent=isAdmin?'Чемодруг · заказы':'Кабинет носильщика';
function element(tag,text,className){const x=document.createElement(tag);x.textContent=text;if(className)x.className=className;return x;}
async function api(path,body,method='POST'){
 const r=await fetch(path,{credentials:localAccounts?'omit':'same-origin',...(body===undefined?{}:{method,body:JSON.stringify(body)}),headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})}});
 const issued=r.headers.get('set-auth-token');
 if(issued){token=issued;sessionStorage.setItem(sessionKey,issued);}
 const data=await r.json();
 if(!r.ok)throw Object.assign(new Error(data.error||data.message||'Не удалось выполнить запрос'),{status:r.status});
 return data;
}
function pane(name){
 const p=element('section','','pane');
 p.append(element('h2',name));
 return p;
}
function orderHeading(o){return '№ '+o.id.slice(0,8)+' · '+(stations[o.station]||o.station);}
// Состав багажа и цена считаются по тарифу, который присылает сервер.
let tariff=null;
function kindName(id){return (tariff?.kinds||[]).find(kind=>kind.id===id)?.name||id;}
function baggageText(o){
 const items=o.items&&typeof o.items==='object'?o.items:{};
 const parts=Object.entries(items).filter(([,count])=>Number(count)>0).map(([id,count])=>kindName(id).toLowerCase()+' × '+Number(count));
 if(!parts.length)parts.push(Number(o.bags)+' мест');
 if(o.heavy)parts.push('есть тяжёлое место');
 return parts.join(', ');
}
function places(items){return Object.values(items).reduce((sum,n)=>sum+(Number(n)||0),0);}
function priceOf(items,heavy){
 if(!tariff)return null;
 const rates=tariff.kinds.flatMap(kind=>Array.from({length:Number(items[kind.id])||0},()=>kind.price)).sort((a,b)=>b-a);
 if(!rates.length)return 0;
 let total=rates[0]+rates.slice(1).reduce((sum,value)=>sum+Math.round(value*tariff.nextShare),0);
 if(heavy)total+=tariff.heavy;
 if(rates.length>tariff.crewFrom)total+=tariff.crew;
 return Math.round(total/tariff.step)*tariff.step;
}
// Счётчики по типам мест: тот же способ описать багаж, что и у клиента в приложении.
function baggageCounters(items,heavy,onChange){
 const box=document.createElement('div');
 const draw=()=>{
  const rows=[];
  for(const kind of tariff.kinds){
   const row=element('div','','counter');
   row.append(element('span',kind.name+' · '+kind.price+' ₽'));
   const minus=element('button','−','secondary'),plus=element('button','+','secondary');
   minus.type='button';plus.type='button';
   minus.disabled=!items[kind.id];
   plus.disabled=places(items)>=tariff.maxPlaces;
   minus.onclick=()=>{items[kind.id]=Math.max(0,(items[kind.id]||0)-1);draw();onChange();};
   plus.onclick=()=>{items[kind.id]=(items[kind.id]||0)+1;draw();onChange();};
   row.append(minus,element('b',String(items[kind.id]||0)),plus);
   rows.push(row);
  }
  const heavyLabel=element('label','','checkline');
  const check=document.createElement('input');
  check.type='checkbox';check.checked=heavy.on;
  check.onchange=()=>{heavy.on=check.checked;onChange();};
  heavyLabel.prepend(check);
  heavyLabel.append(' Есть тяжёлое место, больше '+tariff.heavyFrom+' кг');
  box.replaceChildren(...rows,heavyLabel);
 };
 draw();
 return box;
}
// Заказ «на месте»: у клиента нет приложения, носильщик сам описывает багаж,
// а клиент платит по QR с его экрана.
function walkInPane(){
 const box=pane('Оформить заказ на месте');
 if(!tariff){box.append(element('p','Тариф ещё не загрузился.','muted'));return box;}
 box.append(element('p','Для клиента без приложения: опишите багаж, назовите цену и покажите QR для оплаты. Деньги придут вам напрямую.','muted'));
 const form=document.createElement('form');
 const items={},heavy={on:false};
 for(const kind of tariff.kinds)items[kind.id]=0;
 const stationLabel=element('label','Вокзал');
 const station=document.createElement('select');
 for(const [id,name] of Object.entries(stations))station.append(new Option(name,id));
 stationLabel.append(station);
 const directionLabel=element('label','Направление');
 const direction=document.createElement('select');
 direction.append(new Option('К поезду','out'),new Option('От поезда','in'));
 directionLabel.append(direction);
 const trainLabel=element('label','Поезд');
 const train=document.createElement('input');
 train.required=true;train.maxLength=5;train.placeholder='740';
 trainLabel.append(train);
 const carLabel=element('label','Вагон');
 const car=document.createElement('input');
 car.type='number';car.min=1;car.max=99;car.required=true;car.placeholder='9';
 carLabel.append(car);
 const total=element('p','','total');
 const send=element('button','Оформить и показать QR');
 const update=()=>{
  const price=priceOf(items,heavy.on);
  total.textContent=places(items)?'Итого: '+price+' ₽':'Добавьте хотя бы одно место багажа';
  send.disabled=!places(items);
 };
 form.append(stationLabel,directionLabel,trainLabel,carLabel,baggageCounters(items,heavy,update),total,send);
 update();
 form.onsubmit=async e=>{
  e.preventDefault();send.disabled=true;
  try{
   const order=await api('/api/porter/orders',{idempotencyKey:crypto.randomUUID(),station:station.value,
    direction:direction.value,train:train.value.trim(),car:Number(car.value),items,heavy:heavy.on});
   $('notice').textContent='Заказ оформлен на '+order.order.price+' ₽. Покажите клиенту QR.';
   await refresh(true);
  }catch(error){$('notice').textContent=error.message;send.disabled=false;}
 };
 box.append(form);
 return box;
}
// QR ведёт на страницу оплаты кассы носильщика: клиент наводит камеру телефона.
// Картинку нельзя подставить в src: кабинет ходит в API с токеном, а не с cookie,
// поэтому забираем разметку запросом и вставляем её в карточку.
function paymentQr(order){
 const box=element('div','','qr');
 box.append(element('p','Готовим QR…','muted'));
 fetch('/api/porter/orders/'+order.id+'/qr.svg',{credentials:localAccounts?'omit':'same-origin',headers:token?{Authorization:'Bearer '+token}:{}})
  .then(async response=>{
   if(!response.ok)throw new Error('нет ссылки');
   const svg=new DOMParser().parseFromString(await response.text(),'image/svg+xml').documentElement;
   if(svg.nodeName!=='svg')throw new Error('не картинка');
   svg.setAttribute('aria-label','QR-код для оплаты заказа на '+order.price+' ₽');
   box.replaceChildren(svg,element('p','Клиент наводит камеру телефона на QR и платит '+order.price+' ₽.','muted'));
  })
  .catch(()=>box.replaceChildren(element('p','QR появится, когда касса выдаст ссылку на оплату.','muted')));
 return box;
}
// Касса остаётся у носильщика: сервис создаёт в ней платёж и ждёт уведомления об оплате.
function secretField(title,hint){
 const label=element('label',title);
 const input=document.createElement('input');
 input.type='password';input.maxLength=256;input.autocomplete='off';input.placeholder=hint;
 label.append(input);
 return {label,input};
}
function paymentAccountPane(payments){
 const box=pane('Автоматическое подтверждение оплаты');
 if(!payments.available){
  box.append(element('p','Пока выключено на сервере: нет ключа шифрования PAYMENTS_KEY. Работает ручной режим — ссылка ниже и кнопка «Оплата получена».','muted'));
  return box;
 }
 const names={yookassa:'ЮKassa',robokassa:'Robokassa'};
 const list=(payments.providers||[]).filter(name=>names[name]);
 if(!list.length)list.push('yookassa');
 box.append(element('p',payments.connected
  ? 'Касса подключена: '+(names[payments.provider]||payments.provider)+', магазин '+payments.shopId+'. Для каждого вашего заказа сервис создаёт платёж на нужную сумму, а оплата отмечается сама.'
  : 'Подключите свою кассу, и сумма заказа будет подставляться автоматически, а статус «оплачено» — приходить без ручной отметки. Деньги идут на ваш счёт, сервис их не получает.','muted'));
 const form=document.createElement('form');
 const kindLabel=element('label','Касса');
 const kind=document.createElement('select');
 for(const name of list)kind.append(new Option(names[name],name));
 kind.value=list.includes(payments.provider)?payments.provider:list[0];
 kindLabel.append(kind);
 const fields=document.createElement('div');
 const save=element('button',payments.connected?'Обновить кассу':'Подключить кассу');
 form.append(kindLabel,fields,save);
 // У ЮKassa один секретный ключ, у Robokassa — логин магазина и два технических пароля.
 let read=()=>({provider:kind.value});
 function fill(){
  const robokassa=kind.value==='robokassa';
  const same=payments.provider===kind.value;
  const shopLabel=element('label',robokassa?'Идентификатор магазина (логин)':'Идентификатор магазина');
  const shop=document.createElement('input');
  shop.value=same?(payments.shopId||''):'';
  if(robokassa){shop.maxLength=64;shop.placeholder='my-shop';}
  else{shop.maxLength=12;shop.inputMode='numeric';shop.placeholder='123456';}
  shopLabel.append(shop);
  const kept=payments.connected&&same?'Сохранён, введите новый для замены':'';
  const first=secretField(robokassa?'Пароль №1':'Секретный ключ кассы',kept||(robokassa?'из технических настроек магазина':'live_...'));
  fields.replaceChildren(shopLabel,first.label);
  if(!robokassa){
   read=()=>({provider:'yookassa',shopId:shop.value.trim(),secretKey:first.input.value.trim()});
   return;
  }
  const second=secretField('Пароль №2',kept||'из технических настроек магазина');
  const algoLabel=element('label','Алгоритм подписи — как в настройках магазина');
  const algo=document.createElement('select');
  for(const name of ['md5','sha1','sha256','sha384','sha512'])algo.append(new Option(name.toUpperCase(),name));
  algoLabel.append(algo);
  fields.append(second.label,algoLabel);
  read=()=>({provider:'robokassa',shopId:shop.value.trim(),secretKey:first.input.value.trim(),
   secretKey2:second.input.value.trim(),algo:algo.value});
 }
 kind.onchange=fill;
 fill();
 form.onsubmit=async e=>{
  e.preventDefault();save.disabled=true;
  try{await api('/api/porter/payment-account',read());$('notice').textContent='Касса подключена. Новые заказы будут с автоматическим подтверждением.';await refresh(true);}
  catch(error){$('notice').textContent=error.message;}
  finally{save.disabled=false;}
 };
 box.append(form);
 if(payments.connected){
  const off=element('button','Отключить кассу','secondary');
  off.onclick=async()=>{off.disabled=true;try{await api('/api/porter/payment-account',{provider:''});$('notice').textContent='Касса отключена, остался ручной режим.';await refresh(true);}catch(error){$('notice').textContent=error.message;}finally{off.disabled=false;}};
  box.append(off);
 }
 return box;
}
// Этап 0 оплаты: клиент платит носильщику напрямую по СБП, сервис деньги не держит.
function paymentPane(link){
 const box=pane('Моя ссылка на оплату');
 box.append(element('p','Запасной вариант, если касса не подключена: ссылка или QR из приложения банка. Её видит только клиент вашего заказа.','muted'));
 const form=document.createElement('form');
 const label=element('label','Ссылка на оплату (https://)');
 const input=document.createElement('input');
 input.name='paymentLink';input.type='url';input.placeholder='https://';input.maxLength=300;input.value=link||'';
 label.append(input);
 const save=element('button','Сохранить ссылку');
 form.append(label,save);
 form.onsubmit=async e=>{
  e.preventDefault();save.disabled=true;
  try{await api('/api/porter/payment-link',{paymentLink:input.value.trim()});$('notice').textContent='Ссылка сохранена. Новые заказы будут открываться с ней.';}
  catch(error){$('notice').textContent=error.message;}
  finally{save.disabled=false;}
 };
 box.append(form);
 return box;
}
function renderPorter(data){
 porterData=data;
 tariff=data.tariff||tariff;
 const orders=data.orders;
 const open=orders.filter(o=>!skipped.has(o.id)||o.mine);
 const mine=pane('Мои заказы'), available=pane('Лента заказов');
 for(const o of open){
  const card=element('article','',o.mine?'primary-order':'');
  card.append(element('strong',orderHeading(o)),element('p',(o.available?'Свободен':o.mine?status[o.status]:'Занят другим носильщиком')+' · '+o.price+' ₽'),
   element('p','Поезд '+o.train+' · вагон '+o.car+(o.walk_in?' · оформлен на месте':''),'muted'),
   element('p',baggageText(o),'muted'));
  if(o.mine){
   card.append(element('p',(points[o.meeting_point]||'Место встречи')+' → '+(points[o.destination_point]||'Назначение')+(o.meeting_details?' · '+o.meeting_details:'')));
   card.insertAdjacentHTML('beforeend',window.ChemodrugFlow.timeline(o.status,'worker'));
   if(o.rating)card.append(element('p','Оценка пассажира: '+o.rating+' из 5'));
  }
  if(o.mine){
   const paid=o.payment_status==='paid';
   card.append(element('p','Оплата по СБП: '+(paid?'получена':o.payment_mode==='auto'?'ждём подтверждения от кассы':'не отмечена')+' · '+o.price+' ₽',paid?'muted':''));
   if(!paid&&o.payment_link)card.append(paymentQr(o));
   if(!paid&&['accepted','arrived','carrying'].includes(o.status)){
    const mark=element('button','Оплата получена');
    mark.onclick=async()=>{mark.disabled=true;try{await api('/api/porter/orders/'+o.id+'/paid',{});await refresh(true);}catch(e){$('notice').textContent=e.message;await refresh(true);}finally{mark.disabled=false;}};
    card.append(mark);
   }
  }
  if(o.available||(o.mine&&actions[o.status])){
   const blocked=o.mine&&o.status==='carrying'&&o.payment_status!=='paid';
   const button=element('button',o.available?'Взять заказ':actions[o.status]);
   button.disabled=blocked;
   button.onclick=async()=>{button.disabled=true;try{await api('/api/porter/orders/'+o.id+'/'+(o.available?'claim':'advance'),{expected:o.status});await refresh(true);}catch(e){$('notice').textContent=e.message;await refresh(true);}finally{button.disabled=false;}};
   card.append(button);
   if(blocked)card.append(element('p','Заказ закроется только после отметки об оплате.','muted'));
   if(o.available){const skip=element('button','Пропустить','secondary');skip.onclick=()=>{skipped.add(o.id);renderPorter(porterData);};card.append(' ',skip);}
  }
  (o.mine?mine:available).append(card);
 }
 for(const p of [mine,available])if(p.children.length===1)p.append(element('p','Пока пусто.','muted'));
 $('content').replaceChildren(paymentAccountPane(data.payments||{}),paymentPane(data.paymentLink),walkInPane(),mine,available);
}
function detail(title,open){
 const box=element('details','');
 box.open=open;
 box.append(element('summary',title));
 return box;
}

function servicePane(control){
 const box=pane('Доступность сервиса');
 if(!control)return box;
 box.append(element('p',control.availability.enabled?'Принимаем новые заявки':'Новые реальные заявки закрыты','muted'));
 const row=element('div','','counter');
 for(const [mode,label,message] of [['available','Работаем','Команда на месте и готова принять новые заявки.'],['paused','Временно недоступны','Сейчас команда не работает на вокзале. Новые заявки временно не принимаем.'],['development','В разработке','Готовим сервис к запуску. Реальные заявки пока не принимаем.']]){
  const button=element('button',label,control.state.mode===mode?'':'secondary');button.type='button';button.setAttribute('aria-pressed',String(control.state.mode===mode));
  button.onclick=async()=>{button.disabled=true;try{await api('/api/admin/service-control',{mode,message,version:control.state.version},'PATCH');await refresh(true);}catch(e){$('notice').textContent=e.message;await refresh(true);}finally{button.disabled=false;}};row.append(button);
 }
 box.append(row,element('p','Уже принятые заказы остаются в работе. Кнопка не заменяет настройку базы и оформление запуска.','muted'));return box;
}
function supportPane(messages=[]){
 const box=detail('Поддержка · '+messages.length,false);
 for(const m of messages){
  const row=element('article');row.append(element('strong',m.customer_name||'Клиент'),element('p',(m.author_role==='admin'?'Команда: ':'Клиент: ')+m.body));
  if(m.author_role==='customer'){
   const text=document.createElement('textarea');text.maxLength=2000;text.placeholder='Ответ клиенту';text.setAttribute('aria-label','Ответ клиенту');const send=element('button','Отправить ответ');send.type='button';send.onclick=async()=>{if(!text.value.trim())return;send.disabled=true;try{await api('/api/admin/support/'+encodeURIComponent(m.user_id),{message:text.value.trim()});await refresh(true);}catch(e){$('notice').textContent=e.message;send.disabled=false;}};row.append(text,send);
  }box.append(row);
 }return box;
}

function renderAdmin(data){
 adminData=data;
 $('adminControls').hidden=false;
 const filter=$('adminFilter').value;
 const shown=data.orders.filter(o=>filter==='all'||(filter==='active'?!['completed','cancelled'].includes(o.status):o.status===filter));
 const orders=pane('Заказы · '+shown.length);
 const grid=element('div','','admin-order-grid');
 for(const o of shown){
  const card=element('article','');
  card.append(element('strong',orderHeading(o)),element('p',status[o.status]+' · '+o.price+' ₽ · клиент: '+o.customer_name),
   element('p','Носильщик: '+(o.porter||'ожидается')+(o.rating?' · '+o.rating+' ★':''),'muted'),
   element('p','Оплата по СБП: '+(o.payment_status==='paid'?'получена'+(o.paid_at?', '+new Date(o.paid_at).toLocaleString('ru-RU'):''):'не отмечена'),o.payment_status==='paid'?'muted':''));
  grid.append(card);
 }
 if(!shown.length)grid.append(element('p','Заказов по этому фильтру пока нет.','muted'));
 orders.append(grid);
 const users=detail('Аккаунты · '+data.users.length,document.getElementById('adminUsers')?.open??true);
 users.id='adminUsers';
 for(const u of data.users){
  const row=element('p',u.name+' · '+u.role+' · '+u.email);
  if(!localAccounts&&u.role!=='Администратор'){
   const grant=element('button',u.porter?'Снять роль носильщика':'Выдать роль носильщика','secondary');
   grant.type='button';
   grant.onclick=async()=>{
    grant.disabled=true;$('notice').textContent='';
    try{await api('/api/admin/porters/'+encodeURIComponent(u.id),{enabled:!u.porter});await refresh(true);}
    catch(error){$('notice').textContent=error.message;}
    finally{grant.disabled=false;}
   };
   row.append(' ',grant);
  }
  users.append(row);
 }
 const events=detail('Журнал операций',document.getElementById('adminEvents')?.open??false);
 events.id='adminEvents';
 for(const e of data.events)events.append(element('p',new Date(e.created_at).toLocaleString('ru-RU')+' · № '+e.order_id.slice(0,8)+' · '+status[e.status]+' · '+(e.name||'Система')));
 $('content').replaceChildren(servicePane(data.serviceControl),orders,supportPane(data.support),users,events);
}
async function refresh(force=false){
 if(!me||busy)return;
 const owner=me.id;
 busy=true;
 try{
  const result=await api(isAdmin?'/api/admin/operations':'/api/porter/orders');
  if(me?.id!==owner)return;
  $('join').hidden=true;
  const key=JSON.stringify(result);
  if(key!==previous||force){previous=key;if(isAdmin)renderAdmin(result);else renderPorter(result);}
 }catch(e){
  if(e.status===401){me=null;showSession();}
  else if(!isAdmin&&e.status===403){$('join').hidden=!localAccounts;$('content').replaceChildren();if(!localAccounts)$('notice').textContent=e.message;}
  else $('notice').textContent=e.message;
 }finally{busy=false;}
}
function showSession(){
 $('login').hidden=!!me||!localAccounts;$('logout').hidden=!me;
 $('economicsLink').hidden=localAccounts||!isAdmin||!me?.isAdmin;
 $('oauthLogin').hidden=!!me||localAccounts;
 $('toggleSignup').hidden=isAdmin;
 $('identity').textContent=me?me.name:localAccounts?'Войдите по почте и паролю.':'Войдите через свой аккаунт.';
 if(!me){$('content').replaceChildren();$('join').hidden=true;$('adminControls').hidden=true;adminData=null;previous='';skipped.clear();}
}
async function session(){try{me=await api('/api/me');}catch{me=null;}showSession();await refresh(true);}
$('toggleSignup').onclick=()=>{
 signup=!signup;
 $('nameField').hidden=!signup;$('signupInvite').hidden=!signup;
 $('login').elements.name.required=signup;$('login').elements.invite.required=signup;
 $('submit').textContent=signup?'Зарегистрироваться':'Войти';
 $('toggleSignup').textContent=signup?'Уже есть аккаунт':'Создать аккаунт';
};
$('login').onsubmit=async e=>{
 e.preventDefault();$('notice').textContent='';
 const {name,email,password,invite}=Object.fromEntries(new FormData(e.currentTarget));
 $('submit').disabled=true;
 try{
  await api('/api/auth/'+(signup?'sign-up':'sign-in')+'/email',{email,password,...(signup?{name}:{})});
  if(signup)await api('/api/porter/join',{invite});
 }catch(error){$('notice').textContent=error.message;}
 finally{$('submit').disabled=false;e.target.reset();await session();}
};
$('join').onsubmit=async e=>{e.preventDefault();try{await api('/api/porter/join',{invite:new FormData(e.currentTarget).get('invite')});$('notice').textContent='';e.target.reset();await refresh(true);}catch(error){$('notice').textContent=error.message;}};
$('logout').onclick=async()=>{try{await api('/api/auth/sign-out',{});token='';sessionStorage.removeItem(sessionKey);if(signup)$('toggleSignup').click();$('notice').textContent='';await session();}catch(e){$('notice').textContent=e.message;}};
$('adminFilter').onchange=()=>{if(adminData)renderAdmin(adminData);};
$('manualRefresh').onclick=()=>refresh(true);
if(!localAccounts){
 const {providers}=await api('/api/config').catch(()=>({providers:{}}));
 for(const [provider,label,hosts] of [
  ['yandex','Яндекс ID',['oauth.yandex.ru','oauth.yandex.com']],
  ['vk','VK ID',['id.vk.ru','id.vk.com']]
 ]){
  if(!providers[provider])continue;
  const button=element('button','Войти через '+label);
  button.type='button';
  button.onclick=async()=>{
   button.disabled=true;$('notice').textContent='';
   try{
    const {url}=await api('/api/auth/sign-in/social',{provider,callbackURL:location.pathname,disableRedirect:true});
    const target=new URL(url);
    if(target.protocol!=='https:'||!hosts.includes(target.hostname))throw new Error('Неожиданный адрес входа');
    location.assign(target.href);
   }catch(error){$('notice').textContent=error.message;button.disabled=false;}
  };
  $('oauthLogin').append(button);
 }
 if(!$('oauthLogin').children.length)$('oauthLogin').append(element('p','Вход через провайдера пока не настроен.','muted'));
}
await session();
setInterval(()=>{if(!document.hidden)refresh();},15000);
