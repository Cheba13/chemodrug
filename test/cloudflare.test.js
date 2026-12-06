import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import http from 'node:http';
import {createLocalJWKSet,exportJWK,generateKeyPair,SignJWT} from 'jose';
import {createApp} from '../server/app.js';
import {makeAuth} from '../server/auth.js';
import {migrate} from '../server/db.js';
import {memoryPool} from './helpers.js';

test('Cloudflare production routes require verified Access and database roles',async()=>{
 const pool=await memoryPool();
 const env={
  NODE_ENV:'test',BETTER_AUTH_URL:'https://chemodrug.example.test',
  BETTER_AUTH_SECRET:'local-test-only-32-bytes-plus-secret-value',CLOUDFLARE_TUNNEL:'true',
  CLOUDFLARE_ACCESS_TEAM:'chemodrug-test',CLOUDFLARE_ACCESS_AUD:'chemodrug-admin',
  YANDEX_CLIENT_ID:'test-app-id',YANDEX_CLIENT_SECRET:'test-app-secret',SERVICE_ENABLED:'true'
 };
 await migrate(pool,env);
 const auth=makeAuth(pool,env);
 const password='local-test-password-123';
 const admin=await auth.api.signUpEmail({body:{name:'Администратор',email:'admin@example.test',password}});
 env.ADMIN_USER_IDS=admin.user.id;
 const {privateKey,publicKey}=await generateKeyPair('RS256',{extractable:true});
 const keySet=createLocalJWKSet({keys:[{...await exportJWK(publicKey),kid:'qa'}]});
 const issue=({audience=env.CLOUDFLARE_ACCESS_AUD,issuer='https://chemodrug-test.cloudflareaccess.com',expiration='5m'}={})=>
  new SignJWT({}).setProtectedHeader({alg:'RS256',kid:'qa'}).setSubject('test-staff').setIssuer(issuer).setAudience(audience).setExpirationTime(expiration).sign(privateKey);
 const access=await issue();
 const server=createApp({pool,env,auth,accessKeys:keySet}).listen(0,'127.0.0.1');
 try{
  await new Promise(resolve=>server.once('listening',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  const request=(path,{body,cookie,assertion,host='chemodrug.example.test',origin=env.BETTER_AUTH_URL}={})=>
   new Promise((resolve,reject)=>{
    const req=http.request(base+path,{method:body===undefined?'GET':'POST',headers:{
     Host:host,Origin:origin,'Content-Type':'application/json','cf-connecting-ip':'192.0.2.5',
     ...(cookie?{Cookie:cookie}:{}),...(assertion?{'Cf-Access-Jwt-Assertion':assertion}:{})
    }},res=>{
     const chunks=[];
     res.on('data',chunk=>chunks.push(chunk));
     res.once('end',()=>{
      const headers=new Headers();
      for(let i=0;i<res.rawHeaders.length;i+=2)headers.append(res.rawHeaders[i],res.rawHeaders[i+1]);
      resolve(new Response(Buffer.concat(chunks),{status:res.statusCode,headers}));
     });
     res.once('error',reject);
    });
    req.once('error',reject);
    req.end(body===undefined?undefined:JSON.stringify(body));
   });
  const sign=(method,body)=>request('/api/auth/'+method+'/email',{body});
  const signCookie=async(method,body)=>{
   const response=await sign(method,body);
   assert.equal(response.status,200,await response.clone().text());
   return {cookie:response.headers.getSetCookie().map(c=>c.split(';')[0]).join('; '),user:(await response.json()).user};
  };
  assert.equal((await request('/',{host:'origin.example.test'})).status,421);
  assert.equal((await request('/api/health')).status,200);
  assert.equal((await request('/api/demo/orders',{body:{id:randomUUID()}})).status,404);
  assert.equal((await request('/admin')).status,403);
  assert.equal((await request('/porter')).status,200);
  const login=await request('/api/auth/sign-in/social',{body:{provider:'yandex',callbackURL:'/porter',disableRedirect:true}});
  assert.equal(login.status,200,await login.clone().text());
  assert.equal(new URL((await login.json()).url).hostname,'oauth.yandex.ru');
  assert.equal((await request('/admin',{assertion:access})).status,200);
  for(const assertion of ['wrong.signature.token',await issue({audience:'other-app'}),await issue({issuer:'https://other.cloudflareaccess.com'}),await issue({expiration:Math.floor(Date.now()/1000)-60})]){
   assert.equal((await request('/api/admin/operations',{assertion})).status,403);
  }
  const adminClient=await signCookie('sign-in',{email:'admin@example.test',password});
  const porter=await signCookie('sign-up',{email:'porter@example.test',password,name:'Носильщик'});
  assert.equal((await request('/api/admin/operations',{cookie:adminClient.cookie})).status,403);
  assert.equal((await request('/api/admin/operations',{assertion:access,cookie:porter.cookie})).status,403);
  const protectedResponse=await request('/api/admin/operations',{assertion:access,cookie:adminClient.cookie});
  assert.equal(protectedResponse.status,200);
  assert.match(protectedResponse.headers.get('cache-control'),/no-store/);
  assert.equal((await request('/api/porter/orders',{cookie:porter.cookie})).status,403);
  assert.equal((await request('/api/porter/join',{cookie:porter.cookie,body:{invite:'chemodrug-porter'}})).status,404);
  const serviceRole='/api/admin/porters/'+porter.user.id;
  assert.equal((await request(serviceRole,{assertion:access,cookie:adminClient.cookie,body:{enabled:true},origin:'https://other.example.test'})).status,403);
  assert.equal((await request(serviceRole,{assertion:access,cookie:adminClient.cookie,body:{enabled:true}})).status,200);
  assert.equal((await request('/api/porter/orders',{cookie:porter.cookie})).status,200);
  assert.equal((await request(serviceRole,{assertion:access,cookie:adminClient.cookie,body:{enabled:false}})).status,200);
  assert.equal((await request('/api/porter/orders',{cookie:porter.cookie})).status,403);
 }finally{
  await new Promise(resolve=>server.close(resolve));
  await pool.end();
 }
});
