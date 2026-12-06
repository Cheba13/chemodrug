// Planning only. No passenger, staff or price data is pulled from a live system.
export const RAMP=[.25,.35,.45,.55,.65,.75,.85,.9,.95,1,1,1];
export function calculate(p,windows){
 const share=p.baggageShare/100,conversion=p.conversion/100,fulfilled=p.fulfillment/100;
 const fraction=(p.tax+p.payment+p.reserve+p.partner)/100;
 if(fraction>=1||p.cycle<=0||p.crew<=0||p.days<1)throw new Error('Проверьте расходы и длительность заказа');
 const unit=p.price*(1-fraction)-p.porter-p.other-p.acquisition;
 const slots=windows.map(w=>{const demand=w.flow*share*conversion;const capacity=Math.floor(w.porters*w.hours*60*(p.productive/100)/(p.cycle*p.crew));return {...w,demand,capacity,load:capacity?demand/capacity:(demand?Infinity:0),suggestedMultiplier:capacity===0?null:(demand/capacity>=1?1.25:demand/capacity>=.8?1.15:1)};});
 let accumulated=-p.start;
 const months=RAMP.map((r,i)=>{const orders=slots.reduce((sum,w)=>sum+Math.min(w.demand*r,w.capacity),0)*p.days*fulfilled;const revenue=orders*p.price,profit=orders*unit-p.fixed;accumulated+=profit;return {month:i+1,ramp:r,orders,revenue,profit,accumulated};});
 const totalOrders=months.reduce((sum,m)=>sum+m.orders,0);
 return {unit,fraction,slots,months,totalOrders,yearProfit:accumulated,month12:months[11],payback:months.find(m=>m.accumulated>=0)?.month||null,minPrice:totalOrders?Math.ceil(((p.start+12*p.fixed+p.goal)/totalOrders+p.porter+p.other+p.acquisition)/(1-fraction)):null,monthlyBreakEven:unit>0?Math.ceil(p.fixed/unit):null,capacity:slots.reduce((s,w)=>s+w.capacity,0),demand:slots.reduce((s,w)=>s+w.demand,0)};
}
