// Keeps eli5 working without a connection: the page itself, and every lesson already seen.
// Online, everything still comes from the server first, so an update shows at once.
const SHELL='eli5-shell-1', LESSONS='eli5-lessons-1', FOREVER='eli5-pictures-1'
const START=['/','/style.css','/app.js','/scenes.js','/emoji.js','/mic.js','/icons/logo.svg','/icons/favicon.svg','/mouth.js','/stretch.js','/fonts/nunito.woff2','/icons/icon-192.png']

self.addEventListener('install',e=>{e.waitUntil(caches.open(SHELL).then(c=>c.addAll(START)).catch(()=>{}).then(()=>self.skipWaiting()))})
self.addEventListener('activate',e=>{
  e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('eli5-')&&![SHELL,LESSONS,FOREVER].includes(k)).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))
})

const keep=async(name,key,response)=>{try{if(response.ok)await (await caches.open(name)).put(key,response)}catch{}}
async function fresh(request,key=request){
  try{
    const r=await fetch(request)
    if(r.ok)keep(SHELL,key,r.clone())
    return r
  }catch(e){
    const kept=await caches.match(key)
    if(kept)return kept
    throw e
  }
}
// The page is the same file at every address; only its title differs.
async function page(request){
  try{return await fresh(request)}
  catch{return (await caches.match('/'))||Response.error()}
}
async function forever(request){
  const kept=await caches.match(request)
  if(kept)return kept
  const r=await fetch(request)
  keep(FOREVER,request,r.clone())
  return r
}
// A topic or an article summary is the same for everyone at a level, so it can be shown again offline.
async function lesson(request){
  let key=null
  try{
    const d=await request.clone().json()
    const what=d.topic?'t/'+d.topic:d.article&&!d.question&&!d.tune?'a'+d.article:null
    if(what&&d.level)key=`/_lesson/${d.level}/${what}`
  }catch{}
  try{
    const r=await fetch(request)
    if(key&&r.ok){
      const copy=r.clone()
      copy.text().then(text=>{if(text.includes('"type":"end"'))keep(LESSONS,key,new Response(text,{headers:{'Content-Type':'application/x-ndjson'}}))}).catch(()=>{})
    }
    return r
  }catch(e){
    const kept=key&&await caches.match(key)
    if(kept)return kept
    throw e
  }
}

self.addEventListener('fetch',e=>{
  const url=new URL(e.request.url)
  if(url.origin!==location.origin)return
  if(e.request.method==='POST'&&url.pathname==='/ask')return e.respondWith(lesson(e.request))
  if(e.request.method!=='GET'||url.pathname.startsWith('/voice/')||url.pathname==='/version'||url.pathname==='/status')return
  if(e.request.mode==='navigate')return e.respondWith(page(e.request))
  if(url.pathname.startsWith('/emoji/')||url.pathname.startsWith('/fonts/'))return e.respondWith(forever(e.request))
  e.respondWith(fresh(e.request,url.pathname==='/boot'||url.pathname==='/list'?url.pathname:e.request))
})
