import {createApp} from './app.js';
import {createPool} from './db.js';
const pool=process.env.DATABASE_URL?createPool(process.env.DATABASE_URL):null;
const app=createApp({pool});
export default app;
if(!process.env.VERCEL){app.listen(Number(process.env.PORT||3000),process.env.HOST||'127.0.0.1',()=>console.log('Чемодруг: http://127.0.0.1:'+ (process.env.PORT||3000)));}
