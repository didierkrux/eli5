import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createServer} from '../server.mjs'
import {accessFromEnv,createAccess,remoteAllowed} from '../access.mjs'

const origin='https://lessons.example', code='correct-horse'
async function start(t,access={origin,code}){
  const stateDir=await mkdtemp(join(tmpdir(),'access-'))
  const srv=createServer({port:0,stateDir,access})
  await new Promise(r=>srv.server.once('listening',r))
  const {port}=srv.server.address()
  t.after(async()=>{srv.server.closeAllConnections();srv.close();await rm(stateDir,{recursive:true,force:true})})
  return (method,path,{body,headers={},remote=true}={})=>new Promise((resolve,reject)=>{
    const req=http.request({port,host:'127.0.0.1',method,path,headers:{
      host:remote?'lessons.example':`127.0.0.1:${port}`,...(remote&&method==='POST'?{origin}:{}),...(body!==undefined?{'content-type':'application/json'}:{}),...headers}},res=>{
      let text='';res.on('data',d=>text+=d);res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,text}))
    })
    req.on('error',reject);req.end(body)
  })
}
const guess=(call,value,ip='1.1.1.1')=>call('POST','/unlock',{body:'code='+encodeURIComponent(value),headers:{'content-type':'application/x-www-form-urlencoded','cf-connecting-ip':ip}})

test('the hosted address is locked until the code is entered, and the Mac is not',async t=>{
  const call=await start(t)
  const home=await call('GET','/')
  assert.match(home.text,/action="\/unlock"/)
  assert.doesNotMatch(home.text,/micButton/)
  for(const path of ['/bootstrap','/main.js','/body.glb','/memory'])assert.equal((await call('GET',path)).status,401,path)
  assert.equal((await call('POST','/brain/open',{body:'{}'})).status,401)
  assert.equal((await call('GET','/manifest.webmanifest')).headers['content-type'],'application/manifest+json')
  assert.equal((await call('GET','/icons/icon-512.png')).status,200)
  // Link previews: what a social site reads without the code.
  assert.match(home.text,/property="og:title"/)
  const card=home.text.match(/property="og:image" content="([^"]+)"/)[1]
  assert.equal(card,origin+'/icons/social-card.png')
  const image=await call('GET',new URL(card).pathname)
  assert.equal(image.status,200)
  assert.equal(image.headers['content-type'],'image/png')
  assert.match((await call('GET','/robots.txt')).text,/^User-agent: \*\nAllow: \/\n$/)
  assert.match((await call('GET','/',{remote:false})).text,/micButton/)
  // A tunnel that rewrites the host to loopback must not count as the Mac.
  assert.equal((await call('GET','/bootstrap',{remote:false,headers:{'x-forwarded-for':'1.1.1.1'}})).status,401)

  assert.equal((await guess(call,'wrong')).status,401)
  const ok=await guess(call,code)
  assert.equal(ok.status,303)
  assert.match(ok.headers['set-cookie'][0],/HttpOnly; Secure; SameSite=Lax/)
  const cookie=ok.headers['set-cookie'][0].split(';')[0], headers={cookie}
  assert.match((await call('GET','/',{headers})).text,/micButton/)
  const boot=await call('GET','/bootstrap',{headers})
  assert.equal(boot.status,200)
  assert.doesNotMatch(boot.text,/\/Users\/|\/home\/|"projects"|"wallet"|"memories"/)
  for(const path of ['/memory','/projects','/watchers','/observe','/meet/status'])assert.equal((await call('GET',path,{headers})).status,403,path)
  for(const path of ['/watch','/setup','/brain/config','/project','/memory','/act','/event','/wallet','/voice/play','/api/join-meeting','/codex/turn'])
    assert.equal((await call('POST',path,{headers,body:'{}'})).status,403,path)
  assert.equal((await call('DELETE','/memory/all',{headers})).status,403)
  const forged=cookie.replace(/=\d+/,'=9999999999999')
  assert.equal((await call('GET','/bootstrap',{headers:{cookie:forged}})).status,401)
})

test('wrong codes are limited per visitor and overall',async t=>{
  const call=await start(t)
  for(let i=0;i<5;i++)assert.equal((await guess(call,'nope'+i)).status,401)
  assert.equal((await guess(call,code)).status,429)
  assert.equal((await guess(call,code,'2.2.2.2')).status,303)
  for(let i=0;i<45;i++)await guess(call,'nope','3.3.3.'+i)
  assert.equal((await guess(call,code,'4.4.4.4')).status,429)
})

test('hosted access needs https and a long enough code',async t=>{
  assert.throws(()=>createAccess({origin:'http://lessons.example',code}))
  assert.throws(()=>createAccess({origin,code:'1234'}))
  const warn=console.warn;console.warn=()=>{}
  try{assert.equal(accessFromEnv({PUBLIC_ORIGIN:origin}),null)}finally{console.warn=warn}
  assert.equal(accessFromEnv({}),null)
  assert.equal(remoteAllowed('POST','/watch'),false)
  const call=await start(t,null)
  assert.equal((await call('GET','/')).status,403)
})
