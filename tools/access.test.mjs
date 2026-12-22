import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import {gunzipSync} from 'node:zlib'
import {mkdtemp,readdir,readFile,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join as joinPath} from 'node:path'
import {createServer} from '../server.mjs'
import {Learners} from '../learners.mjs'
import {CHANGELOG,VERSION} from '../app/changelog.js'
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
  const enter=async(name,{code:given=code,apiKey,ip='1.1.1.1',...rest}={})=>{
    const r=await call('POST','/learners/join',{body:JSON.stringify({name,code:given,apiKey}),headers:rest.remote===false?{}:{'cf-connecting-ip':ip},...rest})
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

const key='sk-ant-api03-'+'x'.repeat(40)
test('talking needs the access code or a key that Anthropic accepts',async t=>{
  const asked=[]
  const {call,join,stateDir}=await start(t,{askAnthropic:async k=>{asked.push(k);return k===key?'ok':'wrong'}})
  for(const bad of ['','a','x'.repeat(21),'<b>hi</b>','a\nb"c'])assert.equal((await join(bad)).status,400,bad)
  assert.equal((await join('Ana',{code:''})).status,403)
  assert.equal((await join('Ana',{code:'nope'})).status,403)
  assert.equal((await join('Ana',{code:'',apiKey:'hello'})).status,400)
  assert.equal((await join('Ana',{code:'',apiKey:key+'y'})).status,403)
  assert.equal(asked.length,1)
  assert.deepEqual((await call('GET','/learners')).json.learners,[])

  // With a key: Claude is out of reach on any device that does not send it.
  const ana=await join('Ana',{code:'',apiKey:key,ip:'2.2.2.2'})
  assert.equal(ana.json.learner.access,'own')
  const open=headers=>call('POST','/brain/open',{headers:{cookie:ana.cookie,'x-meebit':'stage',...headers},body:'{"page":"p"}'})
  const refused=await open({})
  assert.equal(refused.status,401)
  assert.equal(refused.json.needAccess,true)
  const opened=await open({'x-elliot-key':key})
  assert.equal(opened.status,200)
  assert.equal(opened.json.transport,'api')
  for(const f of await readdir(stateDir,{recursive:true}))
    if(/json/.test(f))assert.doesNotMatch(await readFile(joinPath(stateDir,f),'utf8'),/sk-ant/,f)
  // The same learner is given the code later and keeps their place.
  const up=await call('POST','/learners/join',{...as(ana),body:JSON.stringify({code})})
  assert.equal(up.json.learner.access,'code')
  assert.equal(up.json.board.learners.length,1)

  // The same person on another device: name and personal code. The access code is not enough to take over a name.
  assert.equal((await join('aná',{code:''})).status,409)
  assert.equal((await join('Ana',{ip:'3.3.3.3'})).json.needName,true)
  assert.equal((await join('Ana',{code:'nope',ip:'3.3.3.3'})).status,403)
  const again=await join('Ana',{code:ana.json.learner.code.toLowerCase(),ip:'3.3.3.3'})
  assert.equal(again.cookie,ana.cookie)

  const twins=await Promise.all(['Bob','Bob'].map(n=>join(n,{ip:'4.4.4.4'})))
  assert.equal((await call('GET','/learners')).json.learners.length,2,twins.map(r=>r.status).join())
  const board=await call('GET','/learners')
  assert.doesNotMatch(board.text,/secret|code|"id"|access/)
  assert.equal((await call('GET','/learners',{remote:false})).json.learners.filter(l=>l.id).length,2)
  // Personal codes show on the Mac only.
  assert.ok((await call('GET','/learners',{remote:false})).json.learners.every(l=>/^[A-Z0-9]{8}$/.test(l.code)))
  assert.ok(board.json.learners.every(l=>!('code' in l)&&!('id' in l)))
})

test('learners from before access codes must unlock, and keep their progress',async t=>{
  const dir=await mkdtemp(joinPath(tmpdir(),'learners-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const old=(name,extra,n)=>({id:`0000000${n}-0000-4000-8000-000000000000`,secret:'s'.repeat(32),code:'ABCDEFG'+n,name,extra,joinedAt:1,seenAt:Date.now(),turns:3,days:1,lastDay:''})
  await writeFile(joinPath(dir,'learners.json'),JSON.stringify({learners:[old('Ana',false,2),old('Bob',true,3)]}))
  const {call}=await start(t,{dir})
  const who=n=>({headers:{cookie:`elliot_learner=0000000${n}-0000-4000-8000-000000000000.${'s'.repeat(32)}`}})
  assert.equal((await call('POST','/tutor',{...who(2),body:'{}'})).json.needAccess,true)
  assert.equal((await call('POST','/tutor',{...who(3),body:'{"active":true}'})).status,200)
  assert.equal((await call('POST','/learners/join',{...who(2),body:JSON.stringify({code})})).status,200)
  assert.equal((await call('POST','/tutor',{...who(2),body:'{"active":true}'})).status,200)
  assert.equal((await call('GET','/learners')).json.learners[0].turns,3)
})

test('a learner is forgotten after 90 days away and kept by coming back',async t=>{
  let now=Date.now()
  const {call,join,stateDir}=await start(t,{now:()=>now})
  const ana=await join('Ana'), bob=await join('Bob')
  now+=80*24*HOUR
  assert.equal((await call('GET','/bootstrap',as(ana))).json.learner.name,'Ana')
  now+=11*24*HOUR
  const boot=(await call('GET','/bootstrap',as(bob))).json
  assert.equal(boot.learner,null)
  assert.equal(boot.lapsed,true)
  assert.equal((await call('POST','/tutor',{...as(bob),body:'{}'})).status,401)
  assert.deepEqual((await call('GET','/learners')).json.learners.map(l=>l.name),['Ana'])
  assert.equal((await readdir(joinPath(stateDir,'learners'))).length,1)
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
  const {join}=await start(t)
  for(let i=0;i<5;i++)assert.equal((await join('Bob',{code:'nope'+i})).status,403)
  assert.equal((await join('Bob',{code})).status,429)
  assert.equal((await join('Bob',{code,ip:'2.2.2.2'})).status,200)
  for(let i=0;i<45;i++)await join('Cleo',{code:'nope',ip:'3.3.3.'+i})
  assert.equal((await join('Cleo',{code,ip:'4.4.4.4'})).status,429)
})

test('the version shown to learners matches the package',async t=>{
  const {call}=await start(t)
  assert.equal((await call('GET','/version')).json.version,VERSION)
  for(const v of CHANGELOG)assert.ok(v.en.length&&v.en.length===v.fr.length&&v.en.length===v.es.length,v.version)
})

test('page files are compressed and not sent again when unchanged',async t=>{
  const {call}=await start(t)
  const plain=await call('GET','/main.js')
  const packed=await call('GET','/main.js',{headers:{'accept-encoding':'gzip'}})
  assert.equal(packed.headers['content-encoding'],'gzip')
  assert.equal(packed.headers['cache-control'],'private, no-cache')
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
