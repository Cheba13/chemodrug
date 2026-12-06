import {PGlite} from '@electric-sql/pglite';
export async function memoryPool(){const pg=new PGlite();const query=async(text,params)=>{if(!params?.length&&text.includes(';')){await pg.exec(text);return {rows:[],rowCount:0};}const r=await pg.query(text,params);return {...r,rowCount:r.affectedRows};};return {query,connect:async()=>({query,release(){}}),end:()=>pg.close()};}
