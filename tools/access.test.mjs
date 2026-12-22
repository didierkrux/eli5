import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import {gunzipSync} from 'node:zlib'
import {mkdtemp,readdir,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join as joinPath} from 'node:path'
import {createServer} from '../server.mjs'
import {Learners} from '../learners.mjs'
import {accessFromEnv,createAccess,remoteAllowed} from '../access.mjs'

const origin='https://lessons.example', code='correct-horse', HOUR=3600_000
async function start(t,{access={origin,code},...learners}={}){
  const stateDir=await mkdtemp(joinPath(tmpdir(),'access-'))
  const srv=createServer({port:0,stateDir,access,learners})
  await new Promise(r=>srv.server.once('listening',r))
  const {port}=srv.server.address()
  t.after(async()=>{srv.server.closeAllConnections();srv.close();await rm(stateDir,{recursive:true,force:true})})
  const call=(method,path,{body,headers={},remote=true}={})=>new Promise((resolve,reject)=>{
    const host=remote?'lessons.example':`127.0.0.1:${port}`
    const req=http.request({port,host:'127.0.0.1',method,path,headers:{
      host,...(method==='POST'?{origin:remote?origin:'http://'+host}:{}),...(body!==undefined?{'content-type':'application/json'}:{}),...headers}},res=>{
      const parts=[];res.on('data',d=>parts.push(d));res.on('end',()=>{
        const raw=Buffer.concat(parts), text=raw.toString()
        resolve({status:res.statusCode,headers:res.headers,raw,text,get json(){return JSON.parse(text)}})
      })
    })
    req.on('error',reject);req.end(body)
  })
  const enter=async(name,{code,ip='1.1.1.1',...rest}={})=>{
    const r=await call('POST','/learners/join',{body:JSON.stringify({name,code}),headers:rest.remote===false?{}:{'cf-connecting-ip':ip},...rest})
    r.cookie=r.headers['set-cookie']?.[0].split(';')[0]
    return r
  }
  return {call,join:enter,stateDir}
}
const as=r=>({headers:{cookie:r.cookie}})

test('visitors can look around, but only learners can talk and nobody reaches the Mac',async t=>{
  const {call,join}=await start(t)
  const home=await call('GET','/')
  assert.match(home.text,/micButton/)
  // Link previews: what a social site reads.
  assert.match(home.text,/property="og:title"/)
  const card=home.text.match(/property="og:image" content="([^"]+)"/)[1]
  assert.equal(card,origin+'/icons/social-card.png')
  const image=await call('GET',new URL(card).pathname)
  assert.equal(image.status,200)
  assert.equal(image.headers['content-type'],'image/png')
  assert.match((await call('GET','/robots.txt')).text,/^User-agent: \*\nAllow: \/\n$/)

  const talk=['/transcribe','/voice','/tutor','/brain/open','/brain/turn','/brain/close','/brain/detach']
  for(const path of talk)assert.equal((await call('POST',path,{body:'{}'})).status,401,path)
  const boot=await call('GET','/bootstrap')
  assert.equal(boot.json.learner,null)
  assert.equal(boot.json.memory.tutor,null)
  // A tunnel that rewrites the host to loopback must not count as the Mac.
  assert.equal((await call('GET','/memory',{remote:false,headers:{'x-forwarded-for':'1.1.1.1'}})).status,403)

  const ana=await join('Ana')
  assert.equal(ana.status,200)
  assert.match(ana.headers['set-cookie'][0],/HttpOnly; Secure; SameSite=Lax/)
  for(const who of [{},as(ana)]){
    for(const path of ['/memory','/projects','/watchers','/observe','/meet/status'])assert.equal((await call('GET',path,who)).status,403,path)
    for(const path of ['/watch','/setup','/brain/config','/project','/memory','/act','/event','/wallet','/voice/play','/api/join-meeting','/codex/turn'])
      assert.equal((await call('POST',path,{...who,body:'{}'})).status,403,path)
    assert.equal((await call('DELETE','/memory/all',who)).status,403)
  }
  assert.equal((await call('POST','/tutor',{...as(ana),body:'{"active":true}'})).status,200)
  assert.equal((await call('POST','/tutor',{body:'{}',headers:{cookie:ana.cookie,origin:'https://evil.example'}})).status,403)
  assert.equal((await call('POST','/tutor',{body:'{}',headers:{cookie:ana.cookie.slice(0,-2)+'zz'}})).status,401)
  const mine=await call('GET','/bootstrap',as(ana))
  assert.equal(mine.json.learner.name,'Ana')
  assert.doesNotMatch(mine.text,/\/Users\/|\/home\/|"projects"|"wallet"|"memories"/)
})

test('five places, one per name; the password opens extra ones',async t=>{
  const {call,join}=await start(t)
  for(const bad of ['','a','x'.repeat(21),'<b>hi</b>','a\nb"c'])assert.equal((await join(bad)).status,400,bad)
  const all=await Promise.all(['Ana','Bob','Chloé','Dan','Eve','Fay','Gus'].map(n=>join(n)))
  assert.deepEqual(all.map(r=>r.status).sort(),[200,200,200,200,200,409,409])
  assert.equal((await call('GET','/learners')).json.free,0)
  assert.equal((await join('Zoe',{code:'nope'})).status,403)
  const zoe=await join('Zoe',{code})
  assert.equal(zoe.status,200)
  assert.equal((await call('GET','/learners')).json.learners.length,6)

  // The same person on another device: name and personal code. The password is not enough to take over a name.
  assert.equal((await join('zoé')).status,409)
  assert.equal((await join('Zoe',{code,ip:'2.2.2.2'})).status,403)
  const again=await join('Zoe',{code:zoe.json.learner.code.toLowerCase(),ip:'2.2.2.2'})
  assert.equal(again.cookie,zoe.cookie)

  const board=await call('GET','/learners')
  assert.doesNotMatch(board.text,/secret|code|"id"/)
  assert.equal((await call('GET','/learners',{remote:false})).json.learners.filter(l=>l.id).length,6)
})

test('a place is lost after 24 hours away and kept by coming back',async t=>{
  let now=Date.now()
  const {call,join,stateDir}=await start(t,{seats:2,now:()=>now})
  const ana=await join('Ana'), bob=await join('Bob')
  now+=20*HOUR
  assert.equal((await call('GET','/bootstrap',as(ana))).json.learner.name,'Ana')
  assert.equal((await join('Cleo')).status,409)
  now+=5*HOUR
  const boot=(await call('GET','/bootstrap',as(bob))).json
  assert.equal(boot.learner,null)
  assert.equal(boot.lapsed,true)
  assert.equal((await call('POST','/tutor',{...as(bob),body:'{}'})).status,401)
  assert.deepEqual((await call('GET','/learners')).json.learners.map(l=>l.name),['Ana'])
  assert.equal((await readdir(joinPath(stateDir,'learners'))).length,1)
  assert.equal((await join('Cleo')).status,200)
})

test('each learner has their own progress, which they cannot set themselves',async t=>{
  const {call,join}=await start(t)
  const ana=await join('Ana',{remote:false}), bob=await join('Bob',{remote:false})
  const local=who=>({remote:false,headers:{cookie:who.cookie,'x-meebit':'stage'}})
  await call('POST','/tutor',{...local(ana),body:JSON.stringify({active:true,skills:[{name:'Grammaire',level:5}]})})
  const turn=async(who,input)=>{
    const {session}=(await call('POST','/brain/open',{...local(who),body:'{"brain":"demo","page":"p"}'})).json
    const r=await call('POST','/brain/turn',{...local(who),body:JSON.stringify({session,input,state:{muted:true,voiceConversation:true}})})
    assert.match(r.text,/"reply"/)
  }
  await turn(ana,'wave');await turn(ana,'wave');await turn(bob,'wave')
  const [first,second]=(await call('GET','/learners',local(bob))).json.learners
  assert.deepEqual([first.name,first.turns,first.days,first.stars,first.you],['Ana',2,1,0,false])
  assert.deepEqual([second.name,second.turns,second.you],['Bob',1,true])
  await call('POST','/memory',{...local(ana),body:'{"text":"Works in a hotel"}'})
  assert.match((await call('GET','/memory',local(ana))).text,/hotel/)
  assert.doesNotMatch((await call('GET','/memory',local(bob))).text,/hotel/)
  assert.doesNotMatch((await call('GET','/memory',{remote:false})).text,/hotel/)

  assert.equal((await call('DELETE','/learners/'+first.id,as(bob))).status,403)
  assert.equal((await call('DELETE','/learners/'+first.id,local(bob))).json.learners.length,1)
})

test('a skill Elliot leaves out of an update keeps its level',async t=>{
  const dir=await mkdtemp(joinPath(tmpdir(),'learners-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const learners=new Learners({dir})
  const {learner}=await learners.join({name:'Ana',trusted:true})
  await learner.memory.setTutor({active:true,skills:[{name:'grammaire',level:2},{name:'Expression',level:3}]})
  await learner.memory.setTutor({active:true,skills:[{name:'Expression',level:4},{name:'Autre',level:5}]})
  assert.equal((await learners.board()).learners[0].stars,6)
  assert.equal((await new Learners({dir}).board()).learners[0].stars,6)
})

test('wrong codes are limited per visitor and overall',async t=>{
  const {join}=await start(t,{seats:1})
  await join('Ana')
  for(let i=0;i<5;i++)assert.equal((await join('Bob',{code:'nope'+i})).status,403)
  assert.equal((await join('Bob',{code})).status,429)
  assert.equal((await join('Bob',{code,ip:'2.2.2.2'})).status,200)
  for(let i=0;i<45;i++)await join('Cleo',{code:'nope',ip:'3.3.3.'+i})
  assert.equal((await join('Cleo',{code,ip:'4.4.4.4'})).status,429)
})

test('page files are compressed and not sent again when unchanged',async t=>{
  const {call}=await start(t)
  const plain=await call('GET','/main.js')
  const packed=await call('GET','/main.js',{headers:{'accept-encoding':'gzip'}})
  assert.equal(packed.headers['content-encoding'],'gzip')
  assert.deepEqual(gunzipSync(packed.raw),plain.raw)
  const again=await call('GET','/main.js',{headers:{'if-none-match':packed.headers.etag}})
  assert.equal(again.status,304)
  assert.equal(again.raw.length,0)
})

test('hosted access needs https and a long enough code',async t=>{
  assert.throws(()=>createAccess({origin:'http://lessons.example',code}))
  assert.throws(()=>createAccess({origin,code:'1234'}))
  const warn=console.warn;console.warn=()=>{}
  try{assert.equal(accessFromEnv({PUBLIC_ORIGIN:origin}),null)}finally{console.warn=warn}
  assert.equal(accessFromEnv({}),null)
  assert.equal(remoteAllowed('POST','/watch'),false)
  const {call}=await start(t,{access:null})
  assert.equal((await call('GET','/')).status,403)
})
