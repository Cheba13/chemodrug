import test from 'node:test';
import assert from 'node:assert/strict';
import {TARIFF,BAGGAGE,priceForItems,priceBreakdown,placesOf,sizeOf,itemsFromSize,describeItems} from '../server/pricing.js';
import {baggageOf} from '../server/domain.js';
import {calculate} from '../private-admin/economics-model.js';
import {qrSvg} from '../server/qr.js';

test('цена собирается из состава багажа',()=>{
 const rate=id=>BAGGAGE.find(kind=>kind.id===id).price;
 const round=value=>Math.round(value/TARIFF.step)*TARIFF.step;  // итог кратен десяти рублям
 assert.equal(rate('bag'),180);assert.equal(rate('case'),280);assert.equal(rate('big'),380);assert.equal(rate('oversize'),550);
 // Одно место — полный тариф.
 assert.equal(priceForItems({case:1}),280);
 assert.equal(priceForItems({bag:1}),180);
 // Следующие места — доля своего тарифа, самое дорогое место всегда идёт по полному.
 assert.equal(priceForItems({case:2}),round(280+Math.round(280*.4)));
 assert.equal(priceForItems({case:1,bag:1}),round(280+Math.round(180*.4)));
 assert.equal(priceForItems({bag:1,case:1}),priceForItems({case:1,bag:1}));
 assert.equal(priceForItems({bag:1,oversize:1}),round(550+Math.round(180*.4)));
 // Надбавки: тяжёлое место и второй носильщик с четвёртого места.
 assert.equal(priceForItems({case:1},true),round(280+TARIFF.heavy));
 assert.equal(priceForItems({case:4}),round(280+3*Math.round(280*.4)+TARIFF.crew));
 assert.equal(priceForItems({case:3}),round(280+2*Math.round(280*.4)));
 // Пустой состав ничего не стоит и заказом не становится.
 assert.equal(priceForItems({}),0);
 assert.equal(priceForItems({case:0,bag:0}),0);
 assert.throws(()=>baggageOf({items:{}}),/хотя бы одно место/);
 assert.throws(()=>baggageOf({}),/хотя бы одно место/);
 // Итог всегда кратен десяти рублям: цену называют вслух.
 for(const items of [{bag:3},{case:2,bag:1},{big:1,bag:2},{oversize:1,case:2}])
  assert.equal(priceForItems(items)%TARIFF.step,0,JSON.stringify(items));
 // Разбивка объясняет ту же сумму, что и цена.
 const lines=priceBreakdown({case:2,bag:1},true);
 assert.equal(lines.length,4);
 assert.equal(lines.at(-1).value,TARIFF.heavy);
 assert.equal(Math.round(lines.reduce((sum,l)=>sum+l.value,0)/TARIFF.step)*TARIFF.step,priceForItems({case:2,bag:1},true));
});

test('состав багажа приводится к единому виду',()=>{
 assert.equal(placesOf({case:2,bag:1}),3);
 assert.equal(placesOf({}),0);
 // В базе остаётся размер для кабинета и админки — по самому крупному месту.
 assert.equal(sizeOf({bag:2}),'small');
 assert.equal(sizeOf({bag:2,case:1}),'medium');
 assert.equal(sizeOf({bag:1,oversize:1}),'large');
 // Старый клиент присылает размер и число мест.
 assert.deepEqual(itemsFromSize('medium',2),{case:2});
 const old=baggageOf({size:'small',bags:3});
 assert.deepEqual(old.items,{bag:3});
 assert.equal(old.places,3);
 assert.equal(old.price,priceForItems({bag:3}));
 // Новый состав важнее старых полей, если пришло и то и другое.
 assert.deepEqual(baggageOf({items:{oversize:1},size:'small',bags:5}).items,{oversize:1});
 assert.throws(()=>baggageOf({items:{case:TARIFF.maxPlaces+1}}),/не больше/);
 assert.equal(describeItems({case:2,bag:1}),'сумка или ручная кладь × 1, чемодан × 2');
});

// Главное требование к сетке: сервис должен сходиться в ноль. Безубыточный средний чек
// считает модель проекта, а ожидаемый чек — допущение о структуре заказов ниже.
// Если тариф опустить, тест упадёт раньше, чем это увидят в деньгах.
test('тарифная сетка не ниже безубыточности',()=>{
 const p={price:320,porter:208,other:17,acquisition:30,tax:6,payment:2.5,reserve:3,partner:3,
  fixed:39000,start:110000,goal:0,days:30,baggageShare:25,conversion:1.5,fulfillment:95,cycle:30,crew:1.1,productive:70};
 const windows=Array.from({length:3},()=>[[300,1],[1200,2],[1000,2],[1500,2]]
  .map(([flow,porters])=>({flow,porters,hours:6}))).flat();
 const breakEven=calculate(p,windows).minPrice;
 assert.equal(breakEven,359);

 // Допущение о структуре заказов: данных пилота ещё нет, пересчитать по факту.
 const mix=[
  [{bag:1},.18],[{case:1},.22],[{big:1},.05],[{case:2},.20],[{case:1,bag:1},.15],
  [{case:2,bag:1},.10],[{big:1,case:1,bag:1},.05],[{case:2,bag:2},.03],[{oversize:1,case:1},.02]
 ];
 assert.equal(mix.reduce((sum,[,share])=>sum+share,0).toFixed(2),'1.00');
 const heavyShare=.30;
 const average=mix.reduce((sum,[items,share])=>
  sum+share*(priceForItems(items,false)*(1-heavyShare)+priceForItems(items,true)*heavyShare),0);
 assert.ok(average>=breakEven,'средний чек '+average.toFixed(0)+' ₽ ниже безубыточных '+breakEven+' ₽');
 assert.equal(Math.round(average),383);
 // И при этом дешевле известных конкурентов на одном чемодане.
 assert.ok(priceForItems({case:1})<400);
});

test('QR собирается для ссылки на оплату',()=>{
 const svg=qrSvg('https://auth.robokassa.ru/Merchant/Index.aspx?MerchantLogin=demo&OutSum=390.00&InvId=1001');
 assert.match(svg,/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
 assert.match(svg,/viewBox="0 0 \d+ \d+"/);
 assert.match(svg,/<path d="M\d/);
 assert.ok(svg.length>1000);
 // Разные ссылки дают разные коды, пустую строку не кодируем.
 assert.notEqual(qrSvg('https://example.test/a'),qrSvg('https://example.test/b'));
 assert.throws(()=>qrSvg(''),/Нечего кодировать/);
});
