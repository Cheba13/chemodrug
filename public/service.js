/* Live application layer: no simulated accounts, trips, assignments or timers. */
let demoMode=false;
let serviceConfig={enabled:false,providers:{}};
let refreshSupport=null;
let currentUser=null,liveOrders=[],orderKey=crypto.randomUUID();
let draftTicket={station:'len',train:'',car:'',seat:'',date:'',time:'',direction:'out'};
const names={len:'Ленинградский',yar:'Ярославский',kaz:'Казанский'};
const FEEDBACK_URL='https://docs.google.com/forms/d/e/1FAIpQLSeM-5VCUQEw7SWVKpRe41S-Du99neqDMRsQCZFdiLBO3YkPaQ/viewform';
const TEAM_PHONE='+79154195588';
for(let i=STATIONS.length-1;i>=0;i--)if(!names[STATIONS[i].id])STATIONS.splice(i,1);
const statuses={new:'Ищем носильщика',accepted:'Исполнитель назначен',arrived:'Исполнитель на месте',carrying:'Багаж в пути',completed:'Заказ выполнен',cancelled:'Заказ отменён'};
async function api(path,options={}){const r=await fetch(path,{credentials:'same-origin',...options,headers:{'Content-Type':'application/json',...options.headers}});const data=await r.json();if(!r.ok)throw new Error(data.error||data.message||'Не удалось выполнить запрос');return data;}
function notify(message){say(message);const p=document.querySelector('#service-error');if(p)p.textContent=message;else openSheet('note',{title:'Чемодруг',head:'',text:esc(message)});}
function authChoices(){if(serviceConfig.localAccounts)return '<form id="client-auth"><label class="live-field">Имя<input name="name" autocomplete="name"></label><label class="live-field">Почта<input name="email" type="email" required autocomplete="username"></label><label class="live-field">Пароль<input name="password" type="password" minlength="8" required autocomplete="current-password"></label><button class="btn btn--main" name="mode" value="login">Войти</button><button class="btn btn--ghost" name="mode" value="signup">Зарегистрироваться</button></form><p class="lead">Для регистрации заполните имя, почту и пароль.</p>';return '<p class="lead">Войдите, чтобы оформить заказ и видеть его статус.</p>'+['yandex','vk'].map(p=>'<button type="button" class="btn auth-btn" data-live="login" data-provider="'+p+'" '+(!serviceConfig.providers[p]?'disabled':'')+'>Войти с '+(p==='yandex'?'Яндекс ID':'VK ID')+'</button>').join('')+(!serviceConfig.authReady?'<p class="lead">Подключаем регистрацию и защищённую базу. Сейчас вход ещё недоступен.</p>':'')+'<p id="service-error" role="status"></p>';}
function field(label,id,value,type='text',extra=''){return '<label class="live-field">'+label+'<input id="'+id+'" type="'+type+'" value="'+esc(String(value||''))+'" '+extra+'></label>';}
function stationsSelect(value){return '<label class="live-field">Вокзал<select id="live-station">'+Object.entries(names).map(([id,n])=>'<option value="'+id+'" '+(id===value?'selected':'')+'>'+n+'</option>').join('')+'</select></label>';}
function ticketForm(){
 body('<p class="lead">Укажите данные поезда или загрузите билет. Фото распознаётся на вашем устройстве и не отправляется на сервер.</p><button type="button" class="btn btn--ghost" data-live="upload">Сфотографировать / загрузить билет</button><input type="file" id="ticket-file" accept="image/jpeg,image/png,image/webp,application/pdf" hidden><p id="ocr-status" role="status" aria-live="polite"></p><button type="button" class="btn btn--main demo-ticket-button" data-live="demo-ticket">Демонстрационный билет</button><form id="trip-form">'+stationsSelect(draftTicket.station)+field('Номер поезда','live-train',draftTicket.train,'text','required maxlength="5" placeholder="740А"')+field('Вагон','live-car',draftTicket.car,'number','required min="1" max="99"')+field('Место','live-seat',draftTicket.seat,'number','min="1" max="999"')+field('Дата отправления / прибытия','live-date',draftTicket.date,'date','required')+field('Время по Москве','live-time',draftTicket.time,'time','required')+'<label class="live-field">Направление<select id="live-direction"><option value="out">До поезда</option><option value="in" '+(draftTicket.direction==='in'?'selected':'')+'>От поезда</option></select></label><p class="lead">После распознавания обязательно проверьте вокзал, поезд, вагон и дату. По одному номеру билета мы не получаем данные РЖД.</p><p id="service-error" role="alert"></p><button type="submit" class="btn">Продолжить</button></form>');foot('');
 $('ticket-file').addEventListener('change',scanTicket);
 if(!serviceConfig.localAccounts&&!serviceConfig.demoPorters)document.querySelector('.demo-ticket-button').hidden=true;
 $('trip-form').addEventListener('submit',e=>{e.preventDefault();const f=e.currentTarget;if(!f.reportValidity())return;draftTicket={station:$('live-station').value,train:$('live-train').value.trim().toUpperCase(),car:$('live-car').value,seat:$('live-seat').value,date:$('live-date').value,time:$('live-time').value,direction:$('live-direction').value};if(!/^\d{1,4}[А-ЯA-Z]?$/u.test(draftTicket.train))return notify('Проверьте номер поезда');const validity=ticketDateStatus(draftTicket);if(validity==='expired')return notify('Это старый билет: указанное время поездки уже прошло. Загрузите актуальный билет.');if(validity==='too_early')return notify('Запись доступна за 90 дней до поездки.');state.station=draftTicket.station;state.trip={station:draftTicket.station,train:draftTicket.train,car:Number(draftTicket.car),time:draftTicket.time,dir:draftTicket.direction};openPage('form');});
}
let ocrBusy=false;
async function scanTicket(e){
 const file=e.target.files[0];if(!file||ocrBusy)return;if(file.size>15*1024*1024)return notify('Размер файла — не больше 15 МБ');
 if(!['image/jpeg','image/png','image/webp','application/pdf'].includes(file.type))return notify('Выберите JPG, PNG, WebP или PDF');
 const status=$('ocr-status');ocrBusy=true;let worker=null,source=null,url=null,pdfDoc=null;
 try{
  status.textContent='Подготавливаем билет…';
  if(file.type==='application/pdf'){
   const pdf=await import('/vendor/pdf.mjs');pdf.GlobalWorkerOptions.workerSrc='/vendor/pdf.worker.mjs';
   pdfDoc=await pdf.getDocument({data:new Uint8Array(await file.arrayBuffer()),isEvalSupported:false,disableFontFace:true}).promise;
   const page=await pdfDoc.getPage(1);const content=await page.getTextContent();
   const text=content.items.map(i=>i.str+(i.hasEOL?'\n':' ')).join('');
   if(/поезд|вагон/i.test(text))return applyOCR(text,status);
   const viewport=page.getViewport({scale:Math.min(2,2200/page.getViewport({scale:1}).width)});const canvas=document.createElement('canvas');canvas.width=viewport.width;canvas.height=viewport.height;await page.render({canvasContext:canvas.getContext('2d'),viewport}).promise;source=canvas;
  }else{url=URL.createObjectURL(file);const image=new Image();image.src=url;await image.decode();if(image.width*image.height>45e6)throw new Error('Слишком большое фото. Уменьшите разрешение');const canvas=document.createElement('canvas');const k=Math.min(1,3200/Math.max(image.width,image.height));canvas.width=image.width*k;canvas.height=image.height*k;canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);source=canvas;}
  if(!window.Tesseract)await loadOCR();
  worker=await Tesseract.createWorker('rus+eng',1,{workerPath:'/vendor/ocr-worker.js',langPath:'https://tessdata.projectnaptha.com/4.0.0_fast',corePath:'https://cdn.jsdelivr.net/npm/tesseract.js-core@7.0.0',logger:m=>{if(status.isConnected)status.textContent=m.status==='recognizing text'?'Читаем билет: '+Math.round(m.progress*100)+'%':'Загружаем распознавание…';}});
  const ctx=source.getContext('2d');const bounds=findPaperBounds(ctx.getImageData(0,0,source.width,source.height).data,source.width,source.height);
  const paper=document.createElement('canvas');paper.width=2200;paper.height=Math.round(bounds.height*2200/bounds.width);paper.getContext('2d').drawImage(source,bounds.x,bounds.y,bounds.width,bounds.height,0,0,paper.width,paper.height);
  await worker.setParameters({preserve_interword_spaces:'1',tessedit_pageseg_mode:'3'});const result=await worker.recognize(paper);
  const header=document.createElement('canvas');header.width=2000;header.height=Math.round(bounds.height*.15*2000/(bounds.width*.52));header.getContext('2d').drawImage(source,bounds.x+bounds.width*.04,bounds.y+bounds.height*.025,bounds.width*.52,bounds.height*.15,0,0,header.width,header.height);
  await worker.setParameters({tessedit_pageseg_mode:'6'});const top=await worker.recognize(header);applyOCR(top.data.text+'\n'+result.data.text,status);
 }catch(err){status.textContent='Не удалось прочитать билет. Можно заполнить поля вручную.';}finally{ocrBusy=false;if(worker)await worker.terminate();if(pdfDoc)await pdfDoc.destroy();if(url)URL.revokeObjectURL(url);e.target.value='';source=null;}
}
function loadOCR(){return new Promise((resolve,reject)=>{const s=document.createElement('script');s.src='/vendor/tesseract.min.js';s.onload=resolve;s.onerror=reject;document.head.append(s);});}
function applyOCR(text,status){const t=parseTicketText(text);for(const [key,id] of Object.entries({station:'live-station',train:'live-train',car:'live-car',seat:'live-seat',date:'live-date',time:'live-time'})){if(t[key]&&$(id))$(id).value=t[key];}if(ticketDateStatus(t)==='expired'){status.textContent='Это старый билет: '+t.date.split('-').reverse().join('.')+' в '+t.time+' МСК. Загрузите актуальный билет.';return;}status.textContent=(t.train||t.car?'Билет прочитан. Проверьте и дополните поля.':'Не все поля удалось распознать. Заполните их вручную.');}

const livePoints=[{id:'entrance',name:'Главный вход',sub:'Внутри вокзала, после досмотра',art:'hall'},{id:'waiting',name:'Зал ожидания',sub:'Укажите ориентир: номер зала, вход или кафе',art:'wait'},{id:'storage',name:'Камера хранения',sub:'Укажите ориентир рядом с вами',art:'store'},{id:'other',name:'Другая точка',sub:'Опишите, где вы будете ждать',art:'hall'}];
function liveRouteHTML(){
 const point=state.livePoint||'entrance',incoming=draftTicket.direction==='in';
 const choice=livePoints.map(p=>'<button class="row" type="button" data-live="route-point" data-point="'+p.id+'">'+zoneIc({id:p.art,art:p.art},'row__ic',22)+'<span class="row__body"><span class="row__value">'+p.name+'</span><span class="row__label">'+p.sub+'</span></span><span class="check'+(point===p.id?' on':'')+'">'+icon('check',13,2.4)+'</span></button>').join('');
 const train='<div class="row">'+zoneIc({id:'hall',art:'plat'},'row__ic',22)+'<span class="row__body"><span class="row__value">Поезд '+esc(draftTicket.train)+' · вагон '+esc(draftTicket.car)+'</span><span class="row__label">Номер пути уточняем по табло, не угадываем по билету</span></span></div>';
 return '<div class="group">Маршрут · '+esc(names[draftTicket.station])+'</div><div class="rows">'+(incoming?'<div class="rows__sep">Где встретим вас</div><div class="row"><span class="row__body"><span class="row__value">У выхода с платформы</span><span class="row__label">Внутри вокзала. Уточним выход перед встречей</span></span></div><div class="rows__sep">Куда донесём багаж</div>'+choice:'<div class="rows__sep">Где встретим вас и заберём багаж</div>'+choice+'<div class="rows__sep">Куда донесём багаж</div>'+train)+'</div><p class="lead route-help">'+(incoming?'После прибытия оставайтесь внутри вокзала. Исполнитель свяжется с вами, чтобы уточнить выход.':'Пройдите досмотр и ждите внутри вокзала в выбранной точке. Исполнитель свяжется с вами перед встречей. Мы идём вместе с вами до вагона.')+'</p><button class="btn btn--ghost" type="button" data-live="meeting-map" data-station="'+draftTicket.station+'">Посмотреть вокзал на карте</button>'+field('Ориентир для встречи','live-meeting-details',state.meetingDetails||'','text','maxlength="300" '+(point!=='entrance'?'required':'')+' placeholder="Например, у табло справа от главного входа"');
}
function rememberOrderFields(){state.contact=$('live-contact')?.value||state.contact||'';state.note=$('live-note')?.value||'';state.meetingDetails=$('live-meeting-details')?.value||'';}
// Тарифная сетка приходит с сервера (/api/config → tariff), чтобы «итого» в приложении
// и цена в базе считались по одним и тем же числам.
function liveItems(){
 const kinds=serviceConfig.tariff?.kinds||[];
 const items={};
 for(const kind of kinds)items[kind.id]=Math.max(0,Number(state.liveItems?.[kind.id])||0);
 if(!Object.values(items).some(Boolean)&&Number.isInteger(state.liveBags)&&state.liveBags>0&&kinds.length)
  items[{small:'bag',medium:'case',large:'big'}[state.liveSize||'medium']||'case']=state.liveBags;
 return items;
}
function livePlaces(items){return Object.values(items).reduce((sum,n)=>sum+n,0);}
function livePriceLines(items,heavy){
 const t=serviceConfig.tariff;
 if(!t)return null;
 const places=t.kinds.flatMap(kind=>Array.from({length:items[kind.id]||0},()=>kind)).sort((a,b)=>b.price-a.price);
 if(!places.length)return {total:0,rows:[]};
 const rows=[{text:places[0].name,value:places[0].price}];
 for(const place of places.slice(1))
  rows.push({text:place.name+' · следующее место',value:Math.round(place.price*t.nextShare)});
 if(heavy)rows.push({text:'Тяжёлое место, больше '+t.heavyFrom+' кг',value:t.heavy});
 if(places.length>t.crewFrom)rows.push({text:'Второй носильщик',value:t.crew});
 const sum=rows.reduce((total,row)=>total+row.value,0);
 const total=Math.round(sum/t.step)*t.step;if(total!==sum)rows.push({text:'Округление до '+t.step+' ₽',value:total-sum});return {total,rows};
}
function baggageRows(items){
 const t=serviceConfig.tariff;
 if(!t)return '<p class="lead">Состав багажа уточним при оформлении.</p>';
 return t.kinds.map(kind=>{
  const count=items[kind.id]||0;
  return '<div class="bagsn"><span class="bagsn__txt"><b class="bagsn__n nums">'+esc(kind.name)+'</b>'
   +'<span class="bagsn__hint">'+esc(kind.hint)+' · '+money(kind.price)+'</span></span>'
   +'<span class="stepper__ctl"><button type="button" data-live="bag-minus" data-kind="'+kind.id+'" aria-label="Меньше, '+esc(kind.name)+'" '+(count===0?'disabled':'')+'>−</button>'
   +'<b class="bagsn__n nums" aria-live="polite" aria-label="'+esc(kind.name)+': '+count+'">'+count+'</b>'
   +'<button type="button" data-live="bag-plus" data-kind="'+kind.id+'" aria-label="Больше, '+esc(kind.name)+'" '+(livePlaces(items)>=t.maxPlaces?'disabled':'')+'>+</button></span></div>';
 }).join('');
}
function orderFormLive(){
 const items=liveItems(),places=livePlaces(items),heavy=state.liveHeavy===true;
 const bill=livePriceLines(items,heavy);
 body('<div class="group">'+esc(names[draftTicket.station])+' · поезд '+esc(draftTicket.train)+' · вагон '+esc(draftTicket.car)+(draftTicket.seat?' · место '+esc(draftTicket.seat):'')+'</div>'
  +'<form id="live-order-form">'+liveRouteHTML()
  +'<div class="group">Что несём</div>'
  +baggageRows(items)
  +'<label class="consent"><input id="live-heavy" type="checkbox" '+(heavy?'checked':'')+'> Есть тяжёлое место, больше '+(serviceConfig.tariff?.heavyFrom||20)+' кг</label>'
  +(places?'<button class="linkbtn" type="button" data-live="bag-clear">Удалить всё</button>':'')
  +field('Телефон для связи','live-contact',state.contact||'','tel','required placeholder="+7 900 123-45-67" autocomplete="tel"')
  +field('Комментарий о багаже','live-note',state.note||'','text','maxlength="500"')
  +'<div class="group">Расчёт</div><div class="bill" id="live-price"></div>'
  +'<label class="consent"><input id="live-consent" type="checkbox" required> Принимаю <a href="/legal/terms.html" target="_blank" rel="noopener">оферту исполнителя</a> и <a href="/legal/baggage.html" target="_blank" rel="noopener">правила багажа</a>.</label>'
  +'<p class="lead">Необходимые данные обрабатываются для заключения и исполнения договора. <a href="/privacy.html">Конфиденциальность</a>. Исполнитель отвечает за утрату или повреждение багажа по договору и закону.</p>'
  +'<p class="lead">Заявка считается принятой после подтверждения исполнителем. Цену считаем по составу багажа, итог подтверждает сервер.</p>'
  +'<p id="service-error" role="alert"></p>'
  +'<button class="btn btn--main" type="submit" '+(!serviceConfig.enabled||!places?'disabled':'')+'>'+(serviceConfig.enabled?'Отправить заявку':'Приём заказов ещё не открыт')+'</button></form>');
 foot('');
 if(!bill)$('live-price').textContent='Итого посчитаем при оформлении';
 else if(!places)$('live-price').textContent='Добавьте хотя бы одно место багажа';
 else $('live-price').innerHTML=bill.rows.map(row=>'<span class="bill__r"><span>'+esc(row.text)+'</span><b>'+money(row.value)+'</b></span>').join('')
  +'<span class="bill__r"><span><b>Итого</b></span><b>'+money(bill.total)+'</b></span>';
 $('live-heavy').onchange=e=>{rememberOrderFields();state.liveHeavy=e.target.checked;orderFormLive();};
 if(demoMode){$('live-contact').closest('label').hidden=true;$('live-contact').required=false;$('live-consent').checked=true;$('live-consent').closest('label').hidden=true;const button=$('live-order-form').querySelector('[type="submit"]');button.disabled=!places;button.textContent='Отправить тестовый заказ';const info=document.createElement('p');info.className='demo-notice';info.textContent='Демонстрация: без телефона, регистрации и оплаты. Заказ появится в админке.';$('live-order-form').prepend(info);}
 $('live-order-form').onsubmit=async e=>{
  e.preventDefault();
  const baggage={items:liveItems(),heavy:state.liveHeavy===true};
  if(demoMode){
   const b=e.currentTarget.querySelector('[type="submit"]');b.disabled=true;
   try{const d=await api('/api/demo/orders',{method:'POST',body:JSON.stringify({id:orderKey,...baggage})});liveOrders=[d.order];localStorage.setItem('chemodrug-demo-order',d.order.id);orderKey=crypto.randomUUID();openPage('order',d.order.id);renderActiveLive();}
   catch(err){notify(err.message);}finally{b.disabled=false;}
   return;
  }
  if(!currentUser)return openPage('me');
  const button=e.currentTarget.querySelector('[type="submit"]');button.disabled=true;
  try{
   const data=await api('/api/orders',{method:'POST',body:JSON.stringify({idempotencyKey:orderKey,station:draftTicket.station,train:draftTicket.train,car:Number(draftTicket.car),seat:draftTicket.seat?Number(draftTicket.seat):null,departure:draftTicket.date+'T'+draftTicket.time+':00+03:00',direction:draftTicket.direction,...baggage,contact:$('live-contact').value.replace(/[\s()-]/g,''),note:$('live-note').value,consent:$('live-consent').checked,termsVersion:'2026-11-25',meetingPoint:draftTicket.direction==='in'?'platform_exit':(state.livePoint||'entrance'),destinationPoint:draftTicket.direction==='in'?(state.livePoint||'entrance'):'car',meetingDetails:$('live-meeting-details').value})});
   orderKey=crypto.randomUUID();await refreshOrders();openPage('order',data.order.id);
  }catch(err){notify(err.message);}finally{button.disabled=false;}
 };
}
function stationMapURL(station){return 'https://yandex.ru/maps/?text='+encodeURIComponent((names[station]||'')+' вокзал, Москва');}
function meetingLabel(o){return ({entrance:'Внутри вокзала, у главного входа после досмотра',waiting:'Зал ожидания',storage:'Камера хранения',other:'Ваша точка',platform_exit:'У выхода с платформы'})[o.meeting_point]||'Место уточняется';}
// Этап 0 оплаты: платёж уходит напрямую носильщику-самозанятому по СБП.
// Сервис не принимает деньги и не хранит карточных данных — только показывает ссылку исполнителя.
function paymentBlock(o){
 if(['new','cancelled'].includes(o.status))return '';
 if(o.payment_status==='paid')return '<section class="order-pay order-pay--done"><strong>Оплачено · '+money(o.price)+'</strong><small>Чек пришлёт носильщик из приложения «Мой налог».</small></section>';
 const link=typeof o.payment_link==='string'&&/^https:\/\//.test(o.payment_link)?o.payment_link:'';
 const action=o.demo
  ? '<small>Демонстрация: деньги не списываются, оплата не проводится.</small>'
  : link
   ? '<a class="btn btn--main" href="'+esc(link)+'" target="_blank" rel="noopener noreferrer">Оплатить по СБП</a><small>'+(o.payment_mode==='auto'?'Откроется страница оплаты: выберите банк или отсканируйте QR. Статус обновится сам.':'Откроется приложение банка.')+' Платёж идёт напрямую носильщику, он пришлёт чек.</small>'
   : '<small>Носильщик покажет QR-код для оплаты по СБП при встрече. Наличные не принимаем.</small>';
 return '<section class="order-pay"><strong>К оплате по СБП · '+money(o.price)+'</strong>'+action+'</section>';
}
function orderFeedback(o){
 if(o.status!=='completed')return '';
 const id=esc(o.id);
 if(o.rating)return '<div class="feedback-thanks"><span aria-hidden="true">✓</span><div><strong>Спасибо за оценку</strong><small>Ваша оценка: '+Number(o.rating)+' из 5</small></div></div><a class="feedback-text" href="'+FEEDBACK_URL+'" target="_blank" rel="noopener noreferrer">Дополнить отзыв в анкете ↗</a>';
 const skipped=localStorage.getItem('chemodrug-feedback-skipped:'+o.id)==='yes';
 if(skipped)return '<button class="feedback-text" type="button" data-live="show-feedback" data-order="'+id+'">Оставить отзыв</button>';
 const stars=(!o.demo||serviceConfig.localPorters||serviceConfig.demoPorters)?'<div class="order-stars" role="group" aria-label="Оценить носильщика">'+[1,2,3,4,5].map(n=>'<button type="button" data-live="rate-star" data-order="'+id+'" data-rating="'+n+'" aria-label="'+n+' из 5"><span aria-hidden="true">★</span><small aria-hidden="true">'+n+'</small></button>').join('')+'</div>':'';
 return '<section class="feedback-choice"><div class="feedback-symbol" aria-hidden="true">★</div><h3>Как всё прошло?</h3><p>Оцените работу носильщика.</p>'+stars+'<div class="feedback-links"><button class="feedback-text" type="button" data-live="skip-feedback" data-order="'+id+'">Пропустить</button><a href="'+FEEDBACK_URL+'" target="_blank" rel="noopener noreferrer">Подробнее в анкете ↗</a></div></section>';
}
function orderCard(o){
 const active=!['completed','cancelled'].includes(o.status);
 const tracker=window.ChemodrugFlow.timeline(o.status);
 const rating=orderFeedback(o);
 const startPoint=o.direction==='in'?'Выход с платформы':meetingLabel(o);
 const endPoint=o.direction==='in'?meetingLabel({...o,meeting_point:o.destination_point||'entrance'}):'Вагон '+Number(o.car);
 const when=new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',day:'numeric',month:'long',hour:'2-digit',minute:'2-digit'}).format(new Date(o.departure));
 const summary=`<div class="order-summary" data-status="${esc(o.status)}">
  <div class="order-summary-head"><span class="order-summary-icon">${window.ChemodrugFlow.icon(o.status)}</span>
  <div><strong class="order-title">${esc(statuses[o.status]||o.status)}</strong><small>Заказ № ${esc(o.id.slice(0,8))}</small></div><b>${money(o.price)}</b></div>
  <div class="order-trip"><strong>${esc(names[o.station])} вокзал</strong><span>${esc(when)} МСК</span>
  <span>Поезд ${esc(o.train)} · вагон ${Number(o.car)}${o.seat?' · место '+Number(o.seat):''}</span><span>${Number(o.bags)} ${plural(o.bags,'место','места','мест')}</span></div>
  <div class="order-route"><strong>Маршрут</strong><span>${esc(startPoint)}</span><span>${esc(endPoint)}</span>
  ${o.meeting_details?'<small>Ориентир: '+esc(o.meeting_details)+'</small>':''}</div>
  ${o.porter?'<p class="order-person">Носильщик · <b>'+esc(o.porter)+'</b></p>':''}
 </div>`;
 return '<article class="live-order'+(o.status==='completed'?' live-order--complete':'')+'">'+summary+(o.demo?'<p class="demo-notice">Тестовый заказ</p>':'')+tracker+paymentBlock(o)+rating+(active?'<div class="order-actions"><a class="btn btn--main" href="tel:'+TEAM_PHONE+'">Связаться с командой</a><small>Поможем связаться с вашим носильщиком</small><button class="btn btn--ghost" type="button" data-live="meeting-map" data-station="'+o.station+'">Вокзал и моя геопозиция</button><small>Геопозиция носильщика — в разработке</small></div>':'')+(!o.demo&&['new','accepted','arrived'].includes(o.status)?'<button class="btn btn--ghost" data-live="cancel" data-order="'+o.id+'">Отменить заказ</button>':'')+'</article>';
}
function meetingMap(station){
 openSheet('note',{title:'Как найти друг друга',head:names[station]+' вокзал',text:'<p>Точная встреча — по ориентиру в заказе. Карта показывает вокзал целиком, а не вход или путь поезда.</p><a class="btn btn--main" href="'+stationMapURL(station)+'" target="_blank" rel="noopener noreferrer">Открыть вокзал на Яндекс Картах</a><button class="btn btn--ghost" type="button" data-live="my-location">Определить мою геопозицию</button><div id="my-location" role="status" aria-live="polite"></div><p class="lead">Определяем координаты только по вашему нажатию. На сервер Чемодруга их не отправляем. Координаты получит Яндекс, только если вы откроете свою точку на карте.</p>'});
}
function liveOrderPage(id){const o=liveOrders.find(o=>o.id===id)||liveOrders.find(o=>!['completed','cancelled'].includes(o.status));body(o?orderCard(o):'<p class="lead">Активных заказов нет</p>');foot('');}
function liveHistoryPage(){body(liveOrders.length?liveOrders.map(orderCard).join(''):'<p class="lead">Здесь появятся ваши заказы.</p>');foot('');}
function liveProfilePage(){if(!currentUser){body(authChoices());foot('');return;}body('<div class="me"><div class="me__top"><span class="me__ava">'+esc(accountInitials(currentUser.name))+'</span><span class="me__name">'+esc(currentUser.name)+'</span></div></div><div class="rows account-menu"><button class="row" data-live="history">История заказов</button><button class="row" data-live="support">Написать в поддержку</button>'+(currentUser.isAdmin?'<a class="row" href="/admin">Управление заказами</a>':'')+'<a class="row" href="/privacy.html">Конфиденциальность</a><a class="row" href="/cookies.html">Cookie и хранилище</a><button class="row" data-live="qr">QR-код сервиса</button><button class="row" data-live="logout">Выйти</button><button class="row" data-live="delete" style="color:#b13b36">Удалить аккаунт</button></div><p id="service-error" role="alert"></p>');foot('');}
async function refreshOrders(){if(!currentUser&&!demoMode)return;if(demoMode){const id=localStorage.getItem('chemodrug-demo-order');if(id){const d=await api('/api/demo/orders/'+id);liveOrders=[d.order];}return;}const data=await api('/api/orders');liveOrders=data.orders;HISTORY.splice(0);renderLast();}
function accountInitials(name){
 const words=(name||'').trim().split(/\s+/u).filter(Boolean);
 return (words.length>1?words.slice(0,2).map(word=>Array.from(word)[0]):Array.from(words[0]||'').slice(0,2)).join('').toLocaleUpperCase('ru-RU');
}
function renderAccountAvatar(){
 const avatar=$('ava-btn');
 avatar.textContent=accountInitials(currentUser?.name)||'👤';
 avatar.setAttribute('aria-label',currentUser?.name?'Кабинет: '+currentUser.name:'Кабинет');
}
function renderActiveLive(){
 renderAccountAvatar();
 const o=liveOrders.find(o=>!['completed','cancelled'].includes(o.status));
 const card=$('active');
 card.hidden=!o;
 if(!o){delete card.dataset.liveOrder;delete $('active-progress').dataset.stage;return;}
 card.classList.add('order-tracker');
 $('active-name').textContent=o.status==='new'?'Ищем носильщика':statuses[o.status];
 $('active-sub').textContent=names[o.station]+' · поезд '+o.train+' · '+new Date(o.departure).toLocaleTimeString('ru-RU',{timeZone:'Europe/Moscow',hour:'2-digit',minute:'2-digit'})+' МСК';
 $('active-eta').textContent=money(o.price);
 $('active-number').textContent='Заказ № '+o.id.slice(0,8);
 const states=['new','accepted','arrived','carrying','completed'];
 const current=states.indexOf(o.status);
 if($('active-progress').dataset.stage!==o.status){
  $('active-face').innerHTML=window.ChemodrugFlow.icon(o.status);
  card.dataset.status=o.status;
  $('active-progress').replaceChildren(...states.map((_,i)=>{
   const bar=document.createElement('i');
   if(i<current)bar.className='done';
   else if(i===current)bar.className='current';
   return bar;
  }));
  $('active-progress').dataset.stage=o.status;
 }
 card.dataset.liveOrder=o.id;
}
$('active').addEventListener('click',e=>{e.stopImmediatePropagation();if(e.currentTarget.dataset.liveOrder)openPage('order',e.currentTarget.dataset.liveOrder);},true);

async function initializeService(){try{serviceConfig=await api('/api/config');renderServiceAvailability();if(serviceConfig.localPorters)demoMode=true;const demoId=localStorage.getItem('chemodrug-demo-order');if(demoId&&serviceConfig.demoPorters&&!serviceConfig.accountOperations){demoMode=true;await refreshOrders().catch(()=>{});}if(serviceConfig.authReady){try{currentUser=await api('/api/me');await refreshOrders();}catch{currentUser=null;}}renderActiveLive();if(isOpen('me'))paintPage();}catch{serviceConfig={enabled:false,providers:{}};}}
PAGES.support={title:'Поддержка',render:supportPage};
PAGES.ticket.render=ticketForm;PAGES.manual.render=ticketForm;PAGES.form.render=orderFormLive;PAGES.me.render=liveProfilePage;PAGES.history.render=liveHistoryPage;PAGES.order.render=liveOrderPage;
openPorter=function(){const o=liveOrders.find(o=>!['completed','cancelled'].includes(o.status));if(o)return openPage('order',o.id);openPage('ticket');};
renderActive=renderActiveLive;
// Existing handlers keep their layout; production actions run before the prototype delegation.
document.addEventListener('click',async e=>{
 const el=e.target.closest('[data-live]');if(!el)return;e.preventDefault();e.stopImmediatePropagation();const act=el.dataset.live;el.disabled=true;
 try{
  if(act==='meeting-map'){meetingMap(el.dataset.station);return;}
  if(act==='my-location'){const box=$('my-location');if(!navigator.geolocation){box.textContent='Браузер не поддерживает геолокацию.';return;}box.textContent='Определяем вашу точку…';navigator.geolocation.getCurrentPosition(pos=>{if(!box.isConnected)return;const a=document.createElement('a');a.className='btn btn--ghost';a.textContent='Показать мою точку на карте';a.target='_blank';a.rel='noopener noreferrer';a.href='https://yandex.ru/maps/?pt='+pos.coords.longitude+','+pos.coords.latitude+'&z=17&l=map';const text=document.createElement('p');text.textContent='Точность: около '+Math.round(pos.coords.accuracy)+' м. Внутри вокзала GPS может ошибаться — ориентир надёжнее.';box.replaceChildren(text,a);},err=>{if(box.isConnected)box.textContent=err.code===1?'Доступ к геолокации не разрешён. Откройте карту вокзала или позвоните команде.':'Не получилось определить точку. Ориентируйтесь на описание встречи.';},{enableHighAccuracy:true,timeout:12000,maximumAge:30000});return;}
  if(act==='demo-ticket'){if(!serviceConfig.localAccounts&&!serviceConfig.demoPorters)return;demoMode=!serviceConfig.accountOperations;const d=new Date(Date.now()+86400e3);draftTicket={station:'len',train:'740',car:'9',seat:'109',date:d.toLocaleDateString('sv-SE',{timeZone:'Europe/Moscow'}),time:'14:30',direction:'out'};state.trip={station:'len',train:'740',car:9,time:'14:30',dir:'out'};state.liveItems={case:1};state.liveBags=1;openPage('form');return;}
  if(act==='station-order'){draftTicket.station=el.dataset.station;closeSheet();openPage('ticket');return;}
  if(act==='route-point'){rememberOrderFields();state.livePoint=el.dataset.point;orderFormLive();return;}
  if(act.startsWith('bag-')){
   rememberOrderFields();
   const items=liveItems(),kind=el.dataset.kind,max=serviceConfig.tariff?.maxPlaces||8;
   if(act==='bag-clear')for(const id of Object.keys(items))items[id]=0;
   else if(act==='bag-plus'&&kind&&livePlaces(items)<max)items[kind]=(items[kind]||0)+1;
   else if(act==='bag-minus'&&kind)items[kind]=Math.max(0,(items[kind]||0)-1);
   state.liveItems=items;state.liveBags=livePlaces(items);
   orderFormLive();return;
  }
  if(act==='qr'){openSheet('note',{title:'Чемодруг',head:'Открыть на телефоне',text:'<img src="/service-qr.png" alt="QR-код: https://chemodrug.vercel.app" style="display:block;width:220px;max-width:100%;margin:16px auto;border-radius:12px"><p style="text-align:center">chemodrug.vercel.app</p><a href="/service-qr.png" download="Чемодруг-QR.png">Скачать QR-код</a>'});return;}
  if(act==='upload'){$('ticket-file').click();return;}
  if(act==='login'){const data=await api('/api/auth/sign-in/social',{method:'POST',body:JSON.stringify({provider:el.dataset.provider,callbackURL:'/',errorCallbackURL:'/?login=failed',disableRedirect:true})});if(data.url){const u=new URL(data.url);if(u.protocol!=='https:'||!['oauth.yandex.ru','oauth.yandex.com','id.vk.ru','id.vk.com'].includes(u.hostname))throw new Error('Неожиданный адрес входа');window.location.assign(u.href);}return;}
  if(act==='support')return openPage('support');
  if(act==='history')return openPage('history');
  if(act==='logout'){await api('/api/auth/sign-out',{method:'POST',body:'{}'});currentUser=null;liveOrders=[];state.trip=null;renderActiveLive();openPage('me');}
  if(act==='delete'){openSheet('note',{title:'Удалить аккаунт?',head:'Данные будут удалены',text:'Удалим профиль, привязки входа, сессии и историю заказов. Если багаж уже у исполнителя, сначала нужно завершить услугу.'});$('sheet-foot').hidden=false;$('sheet-foot').innerHTML='<button class="btn" data-live="confirm-delete">Удалить безвозвратно</button><button class="btn btn--ghost" data-act="back">Отмена</button>';}
  if(act==='confirm-delete'){await api('/api/account',{method:'DELETE',body:JSON.stringify({confirm:'DELETE'})});currentUser=null;liveOrders=[];renderAccountAvatar();await api('/api/auth/sign-out',{method:'POST',body:'{}'}).catch(()=>{});goHome();openPage('me');}
  if(act==='cancel'){await api('/api/orders/'+el.dataset.order+'/cancel',{method:'POST',body:'{}'});await refreshOrders();renderActiveLive();paintPage();}
  if(act==='skip-feedback'||act==='show-feedback'){
   const key='chemodrug-feedback-skipped:'+el.dataset.order;
   if(act==='skip-feedback')localStorage.setItem(key,'yes');else localStorage.removeItem(key);
   paintPage();return;
  }
  if(act==='rate-star'){el.disabled=true;try{await api((liveOrders.find(o=>o.id===el.dataset.order)?.demo?'/api/demo/orders/':'/api/orders/')+el.dataset.order+'/rating',{method:'POST',body:JSON.stringify({rating:Number(el.dataset.rating)})});await refreshOrders();renderActiveLive();paintPage();}finally{el.disabled=false;}}
  if(act==='rate'){await api('/api/orders/'+el.dataset.order+'/rating',{method:'POST',body:JSON.stringify({rating:Number($('rating-'+el.dataset.order).value)})});await refreshOrders();paintPage();}
 }catch(err){notify(err.message);}finally{el.disabled=false;}
},true);
document.addEventListener('submit',async e=>{
 if(e.target.id!=='client-auth')return;
 e.preventDefault();
 const {name,email,password}=Object.fromEntries(new FormData(e.target));
 const signup=e.submitter?.value==='signup';
 if(signup&&!name.trim()){notify('Укажите имя');return;}
 if(e.submitter)e.submitter.disabled=true;
 try{
  await api('/api/auth/'+(signup?'sign-up':'sign-in')+'/email',{method:'POST',body:JSON.stringify({email,password,...(signup?{name}: {})})});
  currentUser=await api('/api/me');demoMode=false;await refreshOrders();renderActiveLive();paintPage();
 }catch(error){notify(error.message);}
 finally{if(e.submitter)e.submitter.disabled=false;}
});
HISTORY.splice(0);profileDeleted=false;
PHOTOS.station.kaz='/assets/kazansky.webp';

// Replace prototype CTA text with actual service state.
renderCta=function(){$('call-art').innerHTML=photo(PHOTOS.cta,'','tile__cart','');$('call-label').textContent='Заказать носильщика';$('call-sub').textContent='Заявка · подтверждение исполнителем';};
renderHome();initializeService();
setInterval(async()=>{if((!currentUser&&!demoMode)||document.hidden)return;try{const before=JSON.stringify(liveOrders);await refreshOrders();renderActiveLive();if(isOpen('support')&&refreshSupport)await refreshSupport();if(before!==JSON.stringify(liveOrders)&&(isOpen('order')||isOpen('history')))paintPage();}catch{}},10000);

async function supportPage(){
 body('<p class="lead">Напишите команде Чемодруга. Не отправляйте паспортные данные и фото билета.</p><div id="support-thread" aria-live="polite"></div><form id="support-form"><label class="live-field">Ваше сообщение<textarea id="support-text" maxlength="2000" required></textarea></label><button class="btn btn--main" type="submit">Отправить</button></form><p id="service-error" role="alert"></p>');foot('');
 if(!currentUser){body(authChoices());return;}
 const refresh=async()=>{const d=await api('/api/support');const container=$('support-thread');if(!container)return;container.replaceChildren();for(const m of d.messages){const p=document.createElement('p');p.className='live-order';p.textContent=(m.author_role==='admin'?'Поддержка: ':'Вы: ')+m.body;container.append(p);}};
 refreshSupport=refresh;try{await refresh();}catch(e){notify(e.message);}
 if(!$('support-form'))return;$('support-form').onsubmit=async e=>{e.preventDefault();const b=e.currentTarget.querySelector('button');b.disabled=true;try{await api('/api/support',{method:'POST',body:JSON.stringify({message:$('support-text').value})});$('support-text').value='';await refresh();}catch(e){notify(e.message);}finally{b.disabled=false;}};
}

const baseStationCards=renderStationCards;renderStationCards=function(){baseStationCards();$('st-cards').innerHTML=$('st-cards').innerHTML.replace(/Подача от \d+ мин/g,'Заявка исполнителю');};renderStationCards();


SHEETS.stinfo.render=function(id){const st=STATIONS.find(s=>s.id===id);body('<div class="shead">'+photo(PHOTOS.station[id],st.name,'shead__art')+'<div class="shead__txt"><b>'+esc(st.name)+'</b><small>Помощь с багажом внутри вокзала</small></div></div><p class="lead">До поезда: встретим вас внутри вокзала после досмотра и дойдём вместе до вагона. От поезда: договоримся о встрече у выхода с платформы и донесём до выбранной точки внутри вокзала.</p><p class="lead">Точное место и ориентир вы укажете в заказе. Путь поезда и время подачи заранее не выдумываем.</p>');foot('<button type="button" class="btn" data-live="station-order" data-station="'+id+'">Оформить заявку</button>');};

PAGES.me.render=sheetMe;
const originalAccount=sheetMe;PAGES.me.render=function(){profileDeleted=false;originalAccount();document.querySelectorAll('#page-body .row').forEach(row=>{if(['pay'].includes(row.dataset.act)){const label=row.querySelector('.row__label');if(label)label.textContent='В разработке';}});const label=document.querySelector('.me__phone');if(label)label.textContent='Аккаунт в разработке';};
document.addEventListener('click',async e=>{const b=e.target.closest('[data-act]');if(!b)return;const a=b.dataset.act;if(a==='support'){e.preventDefault();e.stopImmediatePropagation();openSheet('note',{title:'Связь с командой',head:'Поможем с заказом',text:'<a class="btn btn--main" href="tel:'+TEAM_PHONE+'">Позвонить: +7 915 419-55-88</a><p>Чат поддержки пока в разработке.</p>'});return;}if(['pay','signout','auth-options','delete-profile','confirm-delete'].includes(a)){e.preventDefault();e.stopImmediatePropagation();openSheet('note',{title:'В разработке',head:'Скоро в Чемодруге',text:'Этот раздел сохранён. Подключим его после настройки аккаунтов, базы и оплаты.'});}if(['privacy','cookies'].includes(a)){e.preventDefault();e.stopImmediatePropagation();try{const text=await(await fetch('/'+(a==='privacy'?'privacy':'cookies')+'.html')).text();const doc=new DOMParser().parseFromString(text,'text/html');openSheet('note',{title:a==='privacy'?'Конфиденциальность':'Cookie и хранилище',head:'',text:doc.querySelector('main').innerHTML});}catch{notify('Документ временно недоступен');}}},true);

const accountWithHistory=PAGES.me.render;PAGES.me.render=function(){if(serviceConfig.accountOperations)return liveProfilePage();accountWithHistory();const container=$('page-body');const link=document.createElement('button');link.className='btn btn--ghost';link.dataset.live='history';link.textContent='Мои заказы и отзывы';container.append(link);};



function renderServiceAvailability(){
 let banner=$('service-availability');if(!banner){banner=document.createElement('section');banner.id='service-availability';banner.setAttribute('role','status');document.querySelector('#scr-home .feed').prepend(banner);}
 const service={...(serviceConfig.service||{mode:'development',message:'Готовим сервис к запуску.'}),enabled:serviceConfig.enabled===true};
 const title=service.enabled?'Принимаем заявки':service.mode==='paused'?'Сервис временно недоступен':'Сервис в разработке';
 const strong=document.createElement('strong');strong.textContent=title;const text=document.createElement('p');text.textContent=service.message|| (service.enabled?'Встретим внутри вокзала и поможем с багажом.':'Новые реальные заявки пока не принимаем.');banner.replaceChildren(strong,text);
 if(!service.enabled){const small=document.createElement('small');small.textContent='Уже принятые заказы остаются в работе.'+((serviceConfig.demoPorters||serviceConfig.localPorters)?' Можно посмотреть демонстрацию.':'');banner.append(small);}
 $('call-label').textContent=service.enabled?'Заказать носильщика':service.mode==='paused'?'Сервис временно недоступен':'Попробовать демонстрацию';$('call-sub').textContent=service.enabled?'Заявка · подтверждение исполнителем':'Реальные заявки пока закрыты';
}
setInterval(async()=>{if(document.hidden)return;try{const old=serviceConfig.enabled;const config=await api('/api/config');serviceConfig=config;renderServiceAvailability();if(old!==config.enabled&&isOpen('form'))orderFormLive();}catch{serviceConfig.enabled=false;renderServiceAvailability();}},20000);

const legalNav=document.createElement('nav');legalNav.className='legal-links';legalNav.setAttribute('aria-label','Документы сервиса');legalNav.innerHTML='<a href="/legal/">Документы и правила</a><a href="/privacy.html">Конфиденциальность</a><a href="/cookies.html">Cookie</a>';document.querySelector('#scr-home .feed').append(legalNav);
