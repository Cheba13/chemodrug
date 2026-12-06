import {test} from 'node:test';import assert from 'node:assert/strict';import '../public/ticket-parser.js';
test('RZD coupon fields, Moscow October alias, old ticket rejection',()=>{
 const t=parseTicketText('ЭЛЕКТРОННЫЙ БИЛЕТ\nПОЕЗД ВАГОН МЕСТО\n740 09 109\n06:30 11.09.2026 ПТ\nМосква Октябрьская\nЛенинградский вокзал\n12:55 11.09.2026\nСанкт-Петербург');
 assert.deepEqual(t,{train:'740',car:'9',seat:'109',date:'2026-09-11',time:'06:30',station:'len'});
 assert.equal(ticketDateStatus(t,Date.parse('2026-11-20T12:00:00+03:00')),'expired');
 assert.equal(ticketDateStatus({...t,date:'2026-11-21'},Date.parse('2026-11-20T12:00:00+03:00')),'current');
});
test('unreadable fields stay empty; no invented train',()=>{assert.equal(parseTicketText('нет данных').train,'');assert.equal(ticketDateStatus(parseTicketText('нет данных')),'incomplete');});
