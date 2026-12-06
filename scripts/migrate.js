import {createPool,migrate} from '../server/db.js';
if(!process.env.DATABASE_URL)throw new Error('DATABASE_URL is required');
const pool=createPool(process.env.DATABASE_URL);try{await migrate(pool,process.env);console.log('Миграции выполнены');}finally{await pool.end();}
