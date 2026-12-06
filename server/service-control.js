import {get,put,BlobPreconditionFailedError} from '@vercel/blob';
import {z} from 'zod';
import {AppError} from './domain.js';
const schema=z.object({mode:z.enum(['available','paused','development']),message:z.string().trim().max(200),version:z.number().int().nonnegative()}).strict();
const blank={mode:'development',message:'Готовим сервис к запуску. Реальные заявки пока не принимаем.',version:0,updatedAt:null};
export function createServiceControl({storage={get,put},persistent=false,pool=null,initial=blank}={}){
 let local={...initial};
 async function read(){if(pool){const r=await pool.query("SELECT state FROM service_control WHERE id='availability'");return {state:r.rows[0]?.state||{...initial},etag:null};}if(!persistent)return {state:{...local},etag:null};const r=await storage.get('service/control.json',{access:'private',useCache:false});return r?{state:await new Response(r.stream).json(),etag:r.blob.etag}:{state:{...initial},etag:null};}
 async function current(){try{return (await read()).state;}catch{return {...blank,mode:'paused',message:'Сервис временно недоступен. Попробуйте позже.',storageUnavailable:true};}}
 async function update(body){const next=schema.parse(body);const {state,etag}=await read();if(state.version!==next.version)throw new AppError(409,'Режим уже изменён. Обновите страницу');const saved={...next,version:state.version+1,updatedAt:new Date().toISOString()};
  if(pool){const result=await pool.query(`INSERT INTO service_control(id,state) VALUES('availability',$1::jsonb) ON CONFLICT(id) DO UPDATE SET state=EXCLUDED.state WHERE (service_control.state->>'version')::int=$2 RETURNING state`,[JSON.stringify(saved),next.version]);if(!result.rows.length)throw new AppError(409,'Режим уже изменён. Обновите страницу');return result.rows[0].state;}if(!persistent){local=saved;return saved;}
  try{await storage.put('service/control.json',JSON.stringify(saved),{access:'private',addRandomSuffix:false,contentType:'application/json',allowOverwrite:!!etag,...(etag?{ifMatch:etag}:{})});}catch(e){if(e instanceof BlobPreconditionFailedError)throw new AppError(409,'Режим уже изменён. Обновите страницу');throw e;}return saved;
 }
 return {current,update};
}
export function serviceAvailability(state,{configured=false,legalReady=false,localPreview=false}={}){
 const ready=configured&&(legalReady||localPreview);const enabled=ready&&state.mode==='available'&&!state.storageUnavailable;
 return {enabled,mode:state.mode==='available'&&!ready?'development':state.mode,requestedMode:state.mode,message:state.mode==='available'&&!ready?'Реальные заявки ещё не открыты. Завершаем подготовку сервиса.':state.message,version:state.version,updatedAt:state.updatedAt,ready,storageUnavailable:!!state.storageUnavailable};
}
