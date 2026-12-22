import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {createServer as createNetServer} from 'node:net'

async function getFreePort(){
  return await new Promise((resolve,reject)=>{
    const srv=createNetServer()
    srv.unref()
    srv.on('error',reject)
    srv.listen(0,'127.0.0.1',()=>{
      const {port}=srv.address()
      srv.close(()=>resolve(port))
    })
  })
}

const port=process.env.MEEBIT_SMOKE_PORT?Number(process.env.MEEBIT_SMOKE_PORT):await getFreePort()
const base=`http://127.0.0.1:${port}`
const server=spawn(process.execPath,['server.mjs'],{
  cwd:process.cwd(),
  env:{...process.env,MEEBIT_PORT:String(port)},
  stdio:['ignore','pipe','pipe']
})

let stderr=''
server.stderr.on('data',d=>{stderr+=d.toString()})

async function waitForServer(){
  const deadline=Date.now()+8000
  while(Date.now()<deadline){
    try{
      const r=await fetch(`${base}/bootstrap`)
      if(r.ok)return await r.json()
    }catch{}
    await new Promise(r=>setTimeout(r,150))
  }
  throw new Error(`Server failed to start on ${base}${stderr?': '+stderr.trim():''}`)
}

try{
  const boot=await waitForServer()
  const ids=boot.characters.map(c=>c.id)
  // The four bundled Meebits come first, then every model found in assets/ (which may include the user's own).
  assert.deepEqual(ids.slice(0,4),[5061,8614,8473,14155])
  for(const id of [11752,19522])assert.ok(ids.includes(id),`Meebit ${id} should be listed`)
  assert.equal(boot.defaultCharacterId,5061)
  assert.equal(boot.bundledLimit,4)
  assert.ok(boot.brains?.demo&&boot.brains?.claude&&boot.brains?.gemini&&boot.brains?.openai&&boot.brains?.codex)
  assert.equal(boot.brains.demo.available,true)
  assert.ok(boot.capabilities&&typeof boot.capabilities.serverTts==='boolean')
  console.log('✓ /bootstrap:',{defaultCharacterId:boot.defaultCharacterId,characters:ids,defaultBrain:boot.defaultBrain})

  // Main page & CSP check (must allow wasm-unsafe-eval for MeshoptDecoder)
  const indexRes=await fetch(`${base}/`)
  assert.equal(indexRes.status,200)
  const csp=indexRes.headers.get('content-security-policy')||''
  assert.match(csp,/wasm-unsafe-eval/)
  console.log('✓ / HTML & CSP')

  // Voice readiness never blocks browser fallback
  const vrRes=await fetch(`${base}/voice-ready`)
  assert.equal(vrRes.status,200)
  const vr=await vrRes.json()
  assert.equal(vr.browserFallback,true)
  console.log('✓ /voice-ready:',vr)

  // Memory persistence API
  const memRes=await fetch(`${base}/memory`,{
    method:'POST',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({text:'Smoke check memory',brain:'demo'})
  })
  assert.equal(memRes.status,200)
  const memData=await memRes.json()
  const added=memData.memories.find(m=>m.text==='Smoke check memory')
  assert.ok(added)
  await fetch(`${base}/memory/${added.id}`,{method:'DELETE'})
  console.log('✓ /memory CRUD')

  // Brain status & zero-key Demo turn
  const headers={'Content-Type':'application/json','Origin':base,'X-Meebit':'stage'}
  const stRes=await fetch(`${base}/brain/status`,{method:'POST',headers,body:JSON.stringify({})})
  assert.equal(stRes.status,200)
  const st=await stRes.json()
  for(const k of ['demo','claude','gemini','openai','codex'])assert.ok(k in st,`missing brain ${k}`)

  const openRes=await fetch(`${base}/brain/open`,{method:'POST',headers,body:JSON.stringify({brain:'demo',page:'smoke'})})
  assert.equal(openRes.status,200)
  const {session}=await openRes.json()
  assert.ok(session)

  const turnRes=await fetch(`${base}/brain/turn`,{
    method:'POST',headers,
    body:JSON.stringify({brain:'demo',session,input:'Wave at me',dryRun:true,state:{muted:true,x:0,red:false,facing:'viewer'}})
  })
  assert.equal(turnRes.status,200)
  const events=(await turnRes.text()).trim().split('\n').filter(Boolean).map(l=>JSON.parse(l))
  const replyEvent=events.find(e=>e.reply)
  assert.ok(replyEvent?.reply?.moves?.includes('wave'))
  await fetch(`${base}/brain/close`,{method:'POST',headers,body:JSON.stringify({brain:'demo',session})})
  console.log('✓ /brain/status & demo turn')

  // Watcher failure detection & cleanup
  const wRes=await fetch(`${base}/watch`,{
    method:'POST',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({name:'Smoke fail',command:'node -e "console.error(\'Smoke failure\'); process.exit(1)"',intervalSeconds:0})
  })
  assert.equal(wRes.status,201)
  const {watcher}=await wRes.json()
  await new Promise(r=>setTimeout(r,600))
  const listRes=await (await fetch(`${base}/watchers`)).json()
  const updated=listRes.watchers.find(w=>w.id===watcher.id)
  assert.equal(updated.status,'failing')
  assert.match(updated.lastError,/Smoke failure/)
  await fetch(`${base}/watch/${watcher.id}`,{method:'DELETE'})
  console.log('✓ /watch failing alert & cleanup')

  // Shipped GLB assets & poses + non-bundled authorization gate
  for(const id of [5061,8614,8473,14155,11752,19522]){
    assert.equal((await fetch(`${base}/body/${id}.glb`)).status,200,`body ${id} should be 200`)
    // The elephant (19522) has no MeebMouth poses: his trunk moves instead.
    const poses=id===19522?404:200
    assert.equal((await fetch(`${base}/poses/${id}.json`)).status,poses,`poses ${id} should be ${poses}`)
  }
  assert.equal((await fetch(`${base}/body/4506.glb`)).status,403)
  assert.equal((await fetch(`${base}/body/8506.glb`)).status,403)
  assert.equal((await fetch(`${base}/body/9999.glb`)).status,403)
  console.log('✓ /body & /poses for all 6 shipped Meebits + authorization gate')

  console.log('\nAll smoke checks passed!')
}finally{
  server.kill('SIGTERM')
}
