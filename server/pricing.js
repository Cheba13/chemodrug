// Единственное место, где живут тарифы. Клиент получает эту же сетку через /api/config,
// поэтому «итого» в приложении и цена в базе считаются по одним и тем же числам.
//
// Сетка подобрана под работу в ноль: безубыточный средний чек по модели проекта
// (private-admin/economics-model.js с её значениями по умолчанию) — 359 ₽.
// При допущении о структуре заказов из test/pricing.test.js эта сетка даёт 383 ₽,
// то есть запас около 7%. Тест не даёт сетке опуститься ниже безубыточности.
export const BAGGAGE=[
 {id:'bag',name:'Сумка или ручная кладь',hint:'рюкзак, спортивная сумка',price:180,size:'small'},
 {id:'case',name:'Чемодан',hint:'обычный чемодан на колёсах',price:280,size:'medium'},
 {id:'big',name:'Крупный чемодан или баул',hint:'выше 70 см, клетчатая сумка',price:380,size:'large'},
 {id:'oversize',name:'Негабарит',hint:'лыжи, велосипед, коляска, телевизор',price:550,size:'large'}
];
export const TARIFF={
 kinds:BAGGAGE.map(({id,name,hint,price})=>({id,name,hint,price})),
 nextShare:0.4,        // каждое следующее место — доля своего тарифа
 heavy:100,            // надбавка, если есть место тяжелее heavyFrom
 heavyFrom:20,         // кг
 crew:200,             // второй носильщик
 crewFrom:3,           // больше трёх мест
 maxPlaces:8,
 step:10               // округление итога до десятков рублей
};
export const KINDS=BAGGAGE.map(kind=>kind.id);
const rate=id=>BAGGAGE.find(kind=>kind.id===id)?.price??0;

// items — счётчики по типам: {bag:1,case:2}. Пустой состав стоит 0 и заказом не становится.
export function placesOf(items={}){
 return KINDS.reduce((sum,id)=>sum+(Number(items[id])||0),0);
}
export function priceForItems(items={},heavy=false){
 const rates=KINDS.flatMap(id=>Array.from({length:Number(items[id])||0},()=>rate(id))).sort((a,b)=>b-a);
 if(!rates.length)return 0;
 // Самое дорогое место — по полному тарифу, остальные — по доле: носильщик идёт один раз.
 let total=rates[0]+rates.slice(1).reduce((sum,value)=>sum+Math.round(value*TARIFF.nextShare),0);
 if(heavy)total+=TARIFF.heavy;
 if(rates.length>TARIFF.crewFrom)total+=TARIFF.crew;
 return Math.round(total/TARIFF.step)*TARIFF.step;
}
// Разбивка для показа клиенту и носильщику: из чего собралась цена.
export function priceBreakdown(items={},heavy=false){
 const rates=KINDS.flatMap(id=>Array.from({length:Number(items[id])||0},()=>({id,price:rate(id)}))).sort((a,b)=>b.price-a.price);
 if(!rates.length)return [];
 const name=id=>BAGGAGE.find(kind=>kind.id===id).name;
 const lines=[{text:name(rates[0].id),value:rates[0].price}];
 for(const place of rates.slice(1))
  lines.push({text:name(place.id)+' · следующее место',value:Math.round(place.price*TARIFF.nextShare)});
 if(heavy)lines.push({text:'Тяжёлое место, больше '+TARIFF.heavyFrom+' кг',value:TARIFF.heavy});
 if(rates.length>TARIFF.crewFrom)lines.push({text:'Второй носильщик',value:TARIFF.crew});
 return lines;
}
// Старые заказы и демонстрация описаны размером и числом мест: приводим к составу.
export function itemsFromSize(size,bags){
 const id=BAGGAGE.find(kind=>kind.size===size)?.id||'case';
 return {[id]:bags};
}
// В базе остаётся колонка size для кабинета и админки: берём самое крупное место.
export function sizeOf(items={}){
 for(const id of ['oversize','big','case','bag'])if(Number(items[id])>0)return BAGGAGE.find(kind=>kind.id===id).size;
 return 'medium';
}
export function describeItems(items={}){
 return KINDS.filter(id=>Number(items[id])>0)
  .map(id=>BAGGAGE.find(kind=>kind.id===id).name.toLowerCase()+' × '+Number(items[id]))
  .join(', ');
}
