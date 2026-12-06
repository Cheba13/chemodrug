import {betterAuth} from 'better-auth';
import {genericOAuth,yandex} from 'better-auth/plugins/generic-oauth';
import {bearer} from 'better-auth/plugins/bearer';

export function authOptions(pool,env=process.env){
 const providers=[];
 if(env.YANDEX_CLIENT_ID&&env.YANDEX_CLIENT_SECRET)providers.push({...yandex({clientId:env.YANDEX_CLIENT_ID,clientSecret:env.YANDEX_CLIENT_SECRET,scopes:['login:info','login:email']}),authorizationUrl:'https://oauth.yandex.ru/authorize',tokenUrl:'https://oauth.yandex.ru/token'});
 if(env.VK_CLIENT_ID)providers.push({providerId:'vk',name:'VK ID',clientId:env.VK_CLIENT_ID,clientSecret:env.VK_CLIENT_SECRET||undefined,authorizationUrl:'https://id.vk.ru/authorize',tokenUrl:'https://id.vk.ru/oauth2/auth',scopes:['email'],pkce:true,
  async getToken({code,redirectURI,codeVerifier,deviceId}){
   if(!deviceId||!codeVerifier)throw new Error('Missing VK PKCE parameters');
   const r=await fetch('https://id.vk.ru/oauth2/auth',{method:'POST',body:new URLSearchParams({grant_type:'authorization_code',client_id:env.VK_CLIENT_ID,code,redirect_uri:redirectURI,code_verifier:codeVerifier,device_id:deviceId,...(env.VK_CLIENT_SECRET?{client_secret:env.VK_CLIENT_SECRET}:{})}),signal:AbortSignal.timeout(10000)});
   const t=await r.json();if(!r.ok||t.error||!t.access_token)throw new Error('VK token exchange failed');
   return {accessToken:t.access_token,accessTokenExpiresAt:new Date(Date.now()+Number(t.expires_in||3600)*1000),scopes:['email']};
  },
  async getUserInfo(tokens){const r=await fetch('https://id.vk.ru/oauth2/user_info',{method:'POST',body:new URLSearchParams({client_id:env.VK_CLIENT_ID,access_token:tokens.accessToken}),signal:AbortSignal.timeout(10000)});const p=await r.json();const u=p.user;if(!r.ok||p.error||!u?.user_id||!u.email)return null;return {id:String(u.user_id),name:[u.first_name,u.last_name].filter(Boolean).join(' ')||'Пользователь VK',email:u.email,emailVerified:false};}
 });
 return {appName:'Чемодруг',baseURL:env.BETTER_AUTH_URL,secret:env.BETTER_AUTH_SECRET,database:pool,
  trustedOrigins:[env.BETTER_AUTH_URL],emailAndPassword:{enabled:env.NODE_ENV==='test'||(env.LOCAL_ACCOUNTS==='true'&&/^http:\/\/127\.0\.0\.1(?::\d+)?$/.test(env.BETTER_AUTH_URL||''))},
  account:{accountLinking:{enabled:false},encryptOAuthTokens:true},
  session:{expiresIn:60*60*24*7,updateAge:60*60*24,freshAge:60*10},
  user:{deleteUser:{enabled:false}},
  rateLimit:{enabled:true,storage:'database',window:60,max:30},
  advanced:{useSecureCookies:!env.BETTER_AUTH_URL?.startsWith('http://127.0.0.1'),defaultCookieAttributes:{httpOnly:true,sameSite:'lax'},
   ...(env.CLOUDFLARE_TUNNEL==='true'?{ipAddress:{ipAddressHeaders:['cf-connecting-ip']}}:{})},
  plugins:[genericOAuth({config:providers}),...((env.LOCAL_ACCOUNTS==='true'&&/^http:\/\/127\.0\.0\.1(?::\d+)?$/.test(env.BETTER_AUTH_URL||''))?[bearer({requireSignature:true})]:[])],logger:{level:'error'}
 };
}
export const makeAuth=(pool,env)=>betterAuth(authOptions(pool,env));
