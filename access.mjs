import {createHmac,scryptSync,timingSafeEqual} from 'node:crypto'

// Lock for the hosted address. The Mac itself keeps using the app without a code.
const COOKIE='lesson_session'
const SESSION_MS=30*24*3600*1000
const WINDOW_MS=15*60*1000
const MAX_PER_VISITOR=5
const MAX_TOTAL=50
export const MIN_CODE=8

// Only what the lesson page needs. Commands, projects, wallet, Meet and settings stay on the Mac.
const GET_ROUTES=new Set(['/','/bootstrap','/events','/voice-ready'])
const POST_ROUTES=new Set(['/transcribe','/voice','/tutor','/state','/webcam/sync','/brain/open','/brain/turn','/brain/close','/brain/detach'])
const PUBLIC_FILES=/^\/(?:manifest\.webmanifest|icons\/[a-z0-9-]+\.png)$/
const LOOPBACK=/^(?:127\.0\.0\.1|localhost)(?::\d+)?$/

export function normalizeOrigin(value){
  try{const url=new URL(String(value||'').trim());return url.protocol==='https:'?url.origin:null}catch{return null}
}

export function isRemote(req){
  return !LOOPBACK.test(req.headers.host||'')||
    ['forwarded','x-forwarded-for','x-real-ip','cf-connecting-ip'].some(h=>req.headers[h]!==undefined)
}

export function remoteAllowed(method,pathname){
  if(method==='POST')return POST_ROUTES.has(pathname)
  if(method!=='GET')return false
  return GET_ROUTES.has(pathname)||/\.(?:html|js|mjs|css|json|glb|wasm|onnx|png|webmanifest)$/.test(pathname)
}

// Social sites have no code, so this page is the one they read for link previews.
const TITLE='Elliot · Cours d’anglais'
const ABOUT='Apprends l’anglais en parlant avec Elliot, un professeur éléphant : conversations, jeux de rôle, vocabulaire et grammaire, expliqués en français.'
const page=(origin,error)=>`<!doctype html><html lang="fr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="theme-color" content="#f7f7fa">
<title>${TITLE}</title><meta name="description" content="${ABOUT}"><link rel="canonical" href="${origin}/">
<meta property="og:type" content="website"><meta property="og:site_name" content="Elliot"><meta property="og:locale" content="fr_FR"><meta property="og:url" content="${origin}/">
<meta property="og:title" content="${TITLE}"><meta property="og:description" content="${ABOUT}">
<meta property="og:image" content="${origin}/icons/social-card.png"><meta property="og:image:type" content="image/png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="Elliot, l’éléphant Meebit qui apprend l’anglais aux francophones">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${TITLE}"><meta name="twitter:description" content="${ABOUT}"><meta name="twitter:image" content="${origin}/icons/social-card.png">
<link rel="manifest" href="/manifest.webmanifest"><link rel="icon" href="/icons/icon-192.png"><link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">
<style>*{box-sizing:border-box}body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:24px;background:#f7f7fa;color:#252420;font:17px/1.4 system-ui,sans-serif}
form{width:min(100%,320px);display:grid;gap:14px;text-align:center}img{width:72px;height:72px;border-radius:18px;margin:auto}h1{font-size:24px;margin:4px 0}
input,button{width:100%;min-height:56px;border-radius:16px;font:inherit}input{border:2px solid #d5d6df;background:#fff;text-align:center;color:inherit}input:focus{outline:0;border-color:#5e6bff}
button{border:0;background:#4c58e8;color:#fff;font-weight:650}p{margin:0;color:#b3261e}</style></head><body>
<form method="post" action="/unlock"><img src="/icons/icon-192.png" alt=""><h1>Elliot</h1>
<input name="code" type="password" autocomplete="current-password" aria-label="Code d’accès" placeholder="Code d’accès" required autofocus>
${error?`<p role="alert">${error}</p>`:''}<button>Commencer</button></form></body></html>`

export function createAccess({origin,code,now=Date.now}){
  const publicOrigin=normalizeOrigin(origin)
  if(!publicOrigin)throw new Error('PUBLIC_ORIGIN must be an https:// address.')
  const secret=String(code||'').trim()
  if(secret.length<MIN_CODE)throw new Error(`ACCESS_CODE must have at least ${MIN_CODE} characters.`)
  // Sessions are signed with the code, so they survive a restart and changing the code ends them all.
  const key=scryptSync(secret,'lesson-access:'+publicOrigin,32)
  const mac=text=>createHmac('sha256',key).update(text).digest()
  const same=(a,b)=>a.length===b.length&&timingSafeEqual(a,b)
  const expected=mac('code:'+secret)
  let failures=[]

  const visitor=req=>String(req.headers['cf-connecting-ip']||req.headers['x-forwarded-for']||req.socket.remoteAddress||'').split(',')[0].trim()
  const recent=()=>failures=failures.filter(f=>now()-f.at<WINDOW_MS)

  function unlocked(req){
    const raw=String(req.headers.cookie||'').split(/;\s*/).find(c=>c.startsWith(COOKIE+'='))?.slice(COOKIE.length+1)
    const [until,sig]=String(raw||'').split('.')
    if(!/^\d{10,16}$/.test(until)||!sig||Number(until)<now())return false
    return same(Buffer.from(sig,'base64url'),mac('session:'+until))
  }

  function html(res,status,error=''){
    res.writeHead(status,{'Content-Type':'text/html; charset=utf-8'})
    res.end(page(publicOrigin,error))
  }

  async function unlock(req,res){
    let body=''
    for await(const chunk of req){body+=chunk;if(body.length>1024){html(res,413,'Code trop long.');return}}
    const who=visitor(req)
    // Count the attempt before checking it, so parallel guesses can't slip past the limit.
    if(recent().length>=MAX_TOTAL||failures.filter(f=>f.who===who).length>=MAX_PER_VISITOR){
      html(res,429,'Trop d’essais. Réessaie dans 15 minutes.');return
    }
    const attempt={who,at:now()}
    failures.push(attempt)
    const given=(new URLSearchParams(body).get('code')||'').trim()
    if(!same(mac('code:'+given),expected)){html(res,401,'Ce code n’est pas le bon.');return}
    failures=failures.filter(f=>f!==attempt)
    const until=String(now()+SESSION_MS)
    res.writeHead(303,{
      Location:'/',
      'Set-Cookie':`${COOKIE}=${until}.${mac('session:'+until).toString('base64url')}; Path=/; Max-Age=${SESSION_MS/1000}; HttpOnly; Secure; SameSite=Lax`
    })
    res.end()
  }

  // Returns true when the request was answered here and must go no further.
  async function guard(req,res,pathname,send){
    if(req.method==='GET'&&PUBLIC_FILES.test(pathname))return false
    // Some preview robots give up when this file is refused.
    if(req.method==='GET'&&pathname==='/robots.txt'){
      res.writeHead(200,{'Content-Type':'text/plain; charset=utf-8'});res.end('User-agent: *\nAllow: /\n');return true
    }
    if(req.method==='POST'&&pathname==='/unlock'){
      if(req.headers.origin!==publicOrigin)send(403,{})
      else await unlock(req,res)
      return true
    }
    if(!unlocked(req)){
      if(req.method==='GET'&&pathname==='/')html(res,200)
      else send(401,{error:'Session verrouillée. Recharge la page et entre ton code.'})
      return true
    }
    if(!remoteAllowed(req.method,pathname)){send(403,{error:'Not available from the hosted address.'});return true}
    return false
  }
  return {origin:publicOrigin,guard}
}

export function accessFromEnv(env=process.env){
  if(!env.PUBLIC_ORIGIN)return null
  try{return createAccess({origin:env.PUBLIC_ORIGIN,code:env.ACCESS_CODE})}
  catch(e){console.warn(`Hosted access is off: ${e.message}`);return null}
}
