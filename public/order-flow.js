(() => {
 const stages=[
  {id:'new',client:'Ищем носильщика',worker:'Новый заказ',detail:'Заявка передана носильщику.'},
  {id:'accepted',client:'Носильщик назначен',worker:'Заказ принят',detail:'Носильщик направляется к месту встречи.'},
  {id:'arrived',client:'Носильщик на месте',worker:'На месте',detail:'Можно встретиться в указанной точке.'},
  {id:'carrying',client:'Багаж в пути',worker:'Багаж принят',detail:'Носильщик несёт багаж к месту назначения.'},
  {id:'completed',client:'Заказ выполнен',worker:'Багаж передан',detail:'Можно оценить работу носильщика.'}
 ];
 const glyphs={
  new:'<circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 4 4"/>',
  accepted:'<circle cx="10" cy="8" r="3"/><path d="M4.5 19v-2a4 4 0 0 1 4-4h2m4 3 2 2 4-4"/>',
  arrived:'<path d="M19 10c0 5-7 10-7 10s-7-5-7-10a7 7 0 1 1 14 0Z"/><circle cx="12" cy="10" r="2"/>',
  carrying:'<rect x="5" y="7" width="14" height="13" rx="3"/><path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2m-5 3v7m4-7v7"/>',
  completed:'<circle cx="12" cy="12" r="8"/><path d="m8.5 12 2.3 2.3 4.7-4.7"/>',
  cancelled:'<circle cx="12" cy="12" r="8"/><path d="m9 9 6 6m0-6-6 6"/>'
 };
 function icon(status){
  return '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'+(glyphs[status]||glyphs.carrying)+'</svg>';
 }
 function timeline(status,role='client'){
  const current=stages.findIndex(stage=>stage.id===status);
  if(current<0)return '';
  return '<section class="flow-interactive" data-current="'+current+'" data-selected="'+current+'" data-role="'+role+'"><ol class="flow-list" aria-label="Этапы заказа">'+stages.map((stage,index)=>{
   const state=index===current?'current':index<current?'done':'pending';
   return '<li class="flow-step '+state+'"'+(state==='current'?' aria-current="step"':'')+'><span class="flow-icon">'+icon(stage.id)+'</span><button type="button" class="flow-pick" data-flow-index="'+index+'" aria-pressed="'+(index===current)+'"><strong>'+stage[role]+'</strong></button></li>';
  }).join('')+'</ol><div class="flow-detail" aria-live="polite">'+detail(current,current,role)+'</div></section>';
 }
 function detail(index,current,role){
  const stage=stages[index];
  const label=index===current?'Текущий этап':index<current?'Этап пройден':'Предстоящий этап';
  return '<small>'+label+' · '+(index+1)+' из '+stages.length+'</small><strong>'+stage[role]+'</strong><p>'+stage.detail+'</p>';
 }
 function select(root,index,direction=0){
  if(index<0||index>=stages.length||index===Number(root.dataset.selected))return;
  root.dataset.selected=index;
  root.querySelectorAll('.flow-pick').forEach((button,i)=>button.setAttribute('aria-pressed',String(i===index)));
  const box=root.querySelector('.flow-detail');
  box.innerHTML=detail(index,Number(root.dataset.current),root.dataset.role);
  if(!matchMedia('(prefers-reduced-motion: reduce)').matches){
   box.getAnimations().forEach(animation=>animation.cancel());
   box.animate([{opacity:.45,transform:'translateX('+direction*12+'px)'},{opacity:1,transform:'translateX(0)'}],{duration:220,easing:'ease-out'});
  }
 }
 document.addEventListener('click',event=>{
  const button=event.target.closest('.flow-pick');
  if(button)select(button.closest('.flow-interactive'),Number(button.dataset.flowIndex));
 });
 document.addEventListener('keydown',event=>{
  if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key))return;
  const button=event.target.closest('.flow-pick');
  if(!button)return;
  event.preventDefault();
  const direction=['ArrowRight','ArrowDown'].includes(event.key)?1:-1;
  const root=button.closest('.flow-interactive'),index=Number(button.dataset.flowIndex)+direction;
  select(root,index,direction);
  root.querySelector('[data-flow-index="'+index+'"]')?.focus();
 });
 let swipe;
 document.addEventListener('pointerdown',event=>{
  const box=event.target.closest('.flow-detail');
  if(box&&event.pointerType==='touch')swipe={id:event.pointerId,x:event.clientX,y:event.clientY,root:box.closest('.flow-interactive')};
 });
 document.addEventListener('pointerup',event=>{
  if(!swipe||swipe.id!==event.pointerId)return;
  const {x,y,root}=swipe;
  swipe=null;
  const dx=event.clientX-x,dy=event.clientY-y;
  if(Math.abs(dx)<38||Math.abs(dx)<Math.abs(dy)*1.3||!root.isConnected)return;
  const direction=dx<0?1:-1;
  select(root,Number(root.dataset.selected)+direction,direction);
 });
 document.addEventListener('pointercancel',event=>{if(swipe?.id===event.pointerId)swipe=null;});
 window.ChemodrugFlow={timeline,icon};
})();
