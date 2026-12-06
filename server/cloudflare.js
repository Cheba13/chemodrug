import {createRemoteJWKSet,jwtVerify} from 'jose';

export function cloudflareSettings(env) {
 if(env.CLOUDFLARE_TUNNEL!=='true')return null;
 const site=new URL(env.BETTER_AUTH_URL||'');
 if(site.protocol!=='https:'||site.username||site.password||site.origin!==env.BETTER_AUTH_URL){
  throw new Error('BETTER_AUTH_URL must be the HTTPS origin of the public site');
 }
 const team=env.CLOUDFLARE_ACCESS_TEAM||'';
 const audience=env.CLOUDFLARE_ACCESS_AUD||'';
 if(!/^[a-z0-9][a-z0-9-]{0,62}$/.test(team)||!audience.trim()){
  throw new Error('Cloudflare Access team and application audience are required');
 }
 return {host:site.host,issuer:'https://'+team+'.cloudflareaccess.com',audience};
}

export function accessGuard({issuer,audience}, keySet=createRemoteJWKSet(new URL('/cdn-cgi/access/certs',issuer))) {
 return async (req,res,next)=>{
  res.set('Cache-Control','private, no-store');
  const token=req.get('Cf-Access-Jwt-Assertion');
  if(!token||token.length>8192)return res.status(403).json({error:'Войдите через Cloudflare Access'});
  try{
   await jwtVerify(token,keySet,{issuer,audience,algorithms:['RS256'],requiredClaims:['sub','exp'],clockTolerance:5});
  }catch{
   return res.status(403).json({error:'Cloudflare Access не подтвердил доступ'});
  }
  next();
 };
}
