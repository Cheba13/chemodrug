import test from 'node:test';
import assert from 'node:assert/strict';
import {calculate} from '../private-admin/economics-model.js';
const p={price:320,porter:208,other:17,acquisition:30,tax:6,payment:2.5,reserve:3,partner:3,fixed:39000,start:110000,goal:50000,days:30,baggageShare:25,conversion:1.5,fulfillment:95,cycle:30,crew:1.1,productive:70};
const windows=Array.from({length:3},()=>[[300,1],[1200,2],[1000,2],[1500,2]].map(([flow,porters])=>({flow,porters,hours:6}))).flat();
test('year model caps demand per window and prices the first-year target',()=>{const r=calculate(p,windows);assert.ok(r.yearProfit<0);assert.equal(Math.round(r.unit*100),1860);const profitable=calculate({...p,price:r.minPrice},windows);assert.ok(profitable.yearProfit>=p.goal);const empty=calculate(p,windows.map(w=>({...w,porters:0})));assert.equal(empty.totalOrders,0);assert.equal(empty.minPrice,null);assert.equal(empty.payback,null);assert.ok(calculate({...p,conversion:100},windows).month12.orders<=r.capacity*p.days*p.fulfillment/100);});
