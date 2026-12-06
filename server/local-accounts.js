import {PGlite} from '@electric-sql/pglite';
import {randomBytes} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createApp} from './app.js';
import {migrate,createPool} from './db.js';
import {makeAuth} from './auth.js';

const directory=resolve(process.env.LOCAL_DB_DIR||'.local-platform');
await mkdir(directory,{recursive:true});
const secretFile=resolve(directory,'secret');
let secret;
try{secret=await readFile(secretFile,'utf8');}
catch(error){if(error.code!=='ENOENT')throw error;secret=randomBytes(32).toString('hex');await writeFile(secretFile,secret,{mode:0o600,flag:'wx'});}
function localPostgres(name){
 const value=process.env[name];
 if(!value)return null;
 if(!['127.0.0.1','localhost','[::1]'].includes(new URL(value).hostname)){
  throw new Error(name+' must point to a local PostgreSQL server');
 }
 return createPool(value);
}
const postgres=localPostgres('LOCAL_POSTGRES_URL');
const migrationPool=localPostgres('LOCAL_POSTGRES_MIGRATION_URL');
if(migrationPool&&!postgres)throw new Error('LOCAL_POSTGRES_URL is required with a migration URL');
const db=postgres?null:new PGlite(resolve(directory,'db'));
let gate=Promise.resolve();
async function reserve(){
 let release;
 const previous=gate;
 gate=new Promise(resolve=>{release=resolve;});
 await previous;
 return release;
}
async function rawQuery(text,params){
 if(!params?.length&&text.includes(';')){await db.exec(text);return {rows:[],rowCount:0};}
 const result=await db.query(text,params);
 return {...result,rowCount:result.affectedRows??result.rows.length};
}
const pool=postgres||{
 async query(text,params){const release=await reserve();try{return await rawQuery(text,params);}finally{release();}},
 async connect(){return {query:rawQuery,release:await reserve()};}
};
const port=Number(process.env.PORT||3002);
const origin='http://127.0.0.1:'+port;
const adminEmail='admin@chemodrug.local';
const adminPassword=process.env.LOCAL_ADMIN_PASSWORD||'Chemodrug-local-admin-26';
const env={BETTER_AUTH_URL:origin,BETTER_AUTH_SECRET:secret,SERVICE_ENABLED:'true',LOCAL_ACCOUNTS:'true',
 PORTER_INVITE:process.env.PORTER_INVITE||'chemodrug-porter',
 // Автоподтверждение оплаты включается только если ключ задан снаружи.
 PAYMENTS_KEY:process.env.PAYMENTS_KEY||'',PAYMENTS_TRUST_IPS:process.env.PAYMENTS_TRUST_IPS||'true'};
try{await migrate(migrationPool||pool,env);}
finally{if(migrationPool)await migrationPool.end();}
const auth=makeAuth(pool,env);
let admin=(await pool.query('SELECT id FROM "user" WHERE email=$1',[adminEmail])).rows[0];
if(!admin)admin=(await auth.api.signUpEmail({body:{name:'Администратор',email:adminEmail,password:adminPassword}})).user;
env.ADMIN_USER_IDS=admin.id;
const app=createApp({pool,env,auth});
app.listen(port,'127.0.0.1',()=>console.log('Чемодруг: '+origin));
