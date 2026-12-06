import pg from 'pg';
import {readFile} from 'node:fs/promises';
import {getMigrations} from 'better-auth/db/migration';
import {authOptions} from './auth.js';
export function createPool(url){return new pg.Pool({connectionString:url,max:5,idleTimeoutMillis:30000,connectionTimeoutMillis:5000});}
export async function migrate(pool,env){const m=await getMigrations(authOptions(pool,env));await m.runMigrations();await pool.query(await readFile(new URL('./schema.sql',import.meta.url),'utf8'));}
