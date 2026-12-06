import {z} from 'zod';
import {KINDS,TARIFF,placesOf,priceForItems,itemsFromSize,sizeOf} from './pricing.js';
// Состав багажа: счётчики по типам мест. Из него считается цена.
export const itemsSchema=z.object(Object.fromEntries(KINDS.map(id=>[id,z.number().int().min(0).max(TARIFF.maxPlaces).default(0)]))).strict();
export const baggageSchema=z.object({items:itemsSchema.optional(),heavy:z.boolean().default(false),
 // Старый клиент присылает размер и число мест: принимаем и переводим в состав.
 bags:z.number().int().min(1).max(TARIFF.maxPlaces).optional(),size:z.enum(['small','medium','large']).optional()});
export const orderSchema=z.object({
 idempotencyKey:z.uuid(),station:z.enum(['len','yar','kaz']),train:z.string().trim().regex(/^\d{1,4}[а-яa-z]?$/iu),car:z.number().int().min(1).max(99),
 seat:z.number().int().min(1).max(999).nullable().optional(),departure:z.iso.datetime({offset:true}),direction:z.enum(['in','out']),
 meetingPoint:z.enum(['entrance','waiting','storage','other','platform_exit']).default('entrance'),destinationPoint:z.enum(['entrance','waiting','storage','other','car']).default('car'),meetingDetails:z.string().trim().max(300).default(''),contact:z.string().trim().regex(/^\+7\d{10}$/),note:z.string().trim().max(500).default(''),consent:z.literal(true),termsVersion:z.literal('2026-11-25')
}).extend(baggageSchema.shape).strict();
// Приводим любой вариант описания багажа к одному виду: состав, число мест, размер, цена.
export function baggageOf(body){
 const items=body.items&&placesOf(body.items)?body.items
  :body.size&&body.bags?itemsFromSize(body.size,body.bags):null;
 if(!items)throw new AppError(400,'Укажите, что несём: хотя бы одно место багажа');
 const places=placesOf(items);
 if(places>TARIFF.maxPlaces)throw new AppError(400,'За один раз берём не больше '+TARIFF.maxPlaces+' мест');
 const heavy=body.heavy===true;
 return {items,heavy,places,size:sizeOf(items),price:priceForItems(items,heavy)};
}
// Ссылка на приём по СБП у самого исполнителя: сервис её только показывает и никогда не держит деньги.
export const paymentLinkSchema=z.object({paymentLink:z.string().trim().max(300).refine(v=>v===''||/^https:\/\/[^\s<>"']+$/.test(v),'Ссылка должна начинаться с https://')}).strict();
// Оставлено для демонстрации и старых вызовов: считает по той же тарифной сетке.
export function priceFor(size,bags){return priceForItems(itemsFromSize(size,bags),false);}
export const transitions={new:['accepted','cancelled'],accepted:['arrived','cancelled'],arrived:['carrying','cancelled'],carrying:['completed'],completed:[],cancelled:[]};
export function canTransition(from,to){return transitions[from]?.includes(to)||false;}
export class AppError extends Error{constructor(status,message){super(message);this.status=status;}}
