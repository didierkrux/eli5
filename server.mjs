// eli5: Ethereum and Vitalik's articles, explained simply by a 3D character on a picture board.
import http from 'node:http'
import {createHash,createHmac,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto'
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {readFile,stat} from 'node:fs/promises'
import {gzip} from 'node:zlib'
import {promisify} from 'node:util'
import {isIP} from 'node:net'
import {extname,join} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {Articles,SITE} from './articles.mjs'
import {Answers,replay} from './answers.mjs'
import {askClaude} from './brain.mjs'
import {makeCard} from './card.mjs'
import {Limits,readLimits} from './limits.mjs'
import {Pages,normalizeUrl} from './pages.mjs'
import {canListen,MAX_CLIP,transcribe} from './listen.mjs'
import {closeVoice,hasVoice,speak,warmVoice} from './speech.mjs'
import {CHAPTERS,LEVELS,TOPICS,TUNES,ReplyReader,buildMessage,clean,instructions,levelById} from './teacher.mjs'

const ROOT=fileURLToPath(new URL('.',import.meta.url))
const APP=join(ROOT,'app')
const compress=promisify(gzip)
const VERSION=JSON.parse(readFileSync(join(ROOT,'package.json'),'utf8')).version
const MIME={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.json':'application/json','.glb':'model/gltf-binary','.png':'image/png','.svg':'image/svg+xml','.txt':'text/plain; charset=utf-8','.webmanifest':'application/manifest+json','.woff2':'font/woff2'}
const PACKED=new Set(['.html','.js','.css','.json','.svg','.webmanifest'])
const EXTRA={'/body/6220.glb':join(ROOT,'assets/6220.glb'),'/poses/6220.json':join(APP,'poses-male-high.json')}
const ARTICLE_PATH=/^\/general\/\d{4}\/\d{2}\/\d{2}\/[\w.-]+\.html$/
const CSP="default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob: data:; connect-src 'self' blob:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"
// An article anywhere: eli5's own address followed by the article's address. Proxies may turn // into /.
const PAGE_PATH=/^\/https?:\/{1,2}[^/]/i
const VITALIK=new Set(['vitalik.eth.limo','vitalik.eth.link','vitalik.ca','www.vitalik.ca'])
// The picture shown with a shared link: one for every article by Vitalik and every topic.
const CARD_PATH=/^\/card(\/(?:general|learn)\/[\w./-]+)\.png$/
const LEARN_PATH=/^\/learn\/([a-z0-9]{2,20})$/
const PAGES={'/':null,'/articles':'Vitalik’s articles, explained simply','/progress':'My progress','/share':null,'/ask':null}
// Pictures for every emoji, the same on every device (Fluent Emoji, see NOTICE).
let emoji=null
const emojiSvg=hex=>{
  try{emoji??=JSON.parse(readFileSync(join(ROOT,'assets/emoji.json'),'utf8'))}catch{emoji={}}
  return Object.hasOwn(emoji,hex)?`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">${emoji[hex]}</svg>`:null
}
const LOOPBACK=/^(?:127\.0\.0\.1|localhost)(?::\d+)?$/
const LOCAL_PEERS=new Set(['127.0.0.1','::1','::ffff:127.0.0.1'])
const YEAR=365*24*3600

export function loadEnv(file=join(ROOT,'.env.local'),env=process.env){
  try{
    for(const line of readFileSync(file,'utf8').split('\n')){
      const m=line.match(/^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*?)\s*$/)
      if(m&&env[m[1]]===undefined)env[m[1]]=m[2].replace(/^(["'])(.*)\1$/,'$2')
    }
  }catch{}
}

// The key that signs visitor cookies. Kept, so that a restart doesn't make everyone a new visitor.
function cookieKey(dir){
  const file=join(dir,'cookie.key')
  try{const k=readFileSync(file);if(k.length===32)return k}catch{}
  const key=randomBytes(32)
  try{mkdirSync(dir,{recursive:true});writeFileSync(file,key,{mode:0o600})}catch{}
  return key
}

export function createServer({stateDir=join(ROOT,'work'),env=process.env,ask=askClaude,articles=new Articles(),pages=new Pages(),limits=null,answers=null}={}){
  const publicUrl=env.PUBLIC_ORIGIN?new URL(env.PUBLIC_ORIGIN):null
  if(publicUrl&&publicUrl.protocol!=='https:')throw new Error('PUBLIC_ORIGIN must use HTTPS.')
  const origin=publicUrl?.origin??null, remote=!!origin
  const trustCloudflare=String(env.TRUST_CLOUDFLARE??'0')==='1'
  const open=String(env.OPEN??'1')!=='0'
  // Off by default: reading any page would show this computer's address to that site.
  const web=String(env.ANY_PAGE??'0')==='1'
  limits??=new Limits({file:join(stateDir,'usage.json'),limits:readLimits(env)})
  // New instructions make new answers.
  answers??=new Answers({file:join(stateDir,'answers.json'),version:createHash('sha1').update('shared-context-v2\n'+instructions(LEVELS[0])+LEVELS.map(l=>l.how).join()).digest('hex').slice(0,12)})
  const key=cookieKey(stateDir)
  const mac=text=>createHmac('sha256',key).update(text).digest('base64url').slice(0,24)
  const files=new Map(), told=new Map(), cards=new Map()
  // Which article an address means: one of Vitalik's by its path, or any public page by its full address.
  function readRef(text){
    if(typeof text!=='string'||text.length>2000)return null
    if(ARTICLE_PATH.test(text))return {path:text}
    if(!PAGE_PATH.test(text.startsWith('/')?text:'/'+text))return null
    const url=normalizeUrl(text)
    if(!url)return null
    const u=new URL(url)
    if(VITALIK.has(u.hostname)||(origin&&u.host===new URL(origin).host))return ARTICLE_PATH.test(u.pathname)?{path:u.pathname}:web&&VITALIK.has(u.hostname)?{url}:null
    return web?{url}:null
  }
  let lastAsk=0

  const cookies=req=>Object.fromEntries(String(req.headers.cookie||'').split(/;\s*/).map(c=>{const i=c.indexOf('=');return [c.slice(0,i),c.slice(i+1)]}))
  function visitorOf(req){
    const [id='',sign='']=String(cookies(req).eli5_id||'').split('.')
    const good=mac(id)
    return /^[\w-]{16,40}$/.test(id)&&sign.length===good.length&&timingSafeEqual(Buffer.from(sign),Buffer.from(good))?id:null
  }
  // What eli5 remembers of someone stays in their own browser: their level and the ideas they have seen.
  function meOf(req){
    try{
      const raw=JSON.parse(Buffer.from(cookies(req).eli5_me||'','base64url').toString('utf8'))
      return tidyMe(raw)
    }catch{return {level:null,known:[]}}
  }
  function tidyMe(raw){
    const known=(Array.isArray(raw?.known)?raw.known:[]).map(k=>clean(k,40).replace(/[^\p{L}\p{N} '’.,()/&+-]/gu,'')).filter(Boolean)
    return {level:LEVELS.some(l=>l.id===raw?.level)?raw.level:null,known:[...new Set(known)].slice(-24)}
  }
  const cookie=(name,value,remote)=>`${name}=${value}; Path=/; Max-Age=${YEAR}; HttpOnly;${remote?' Secure;':''} SameSite=Lax`

  async function sendFile(req,res,path,fill=null){
    const {mtimeMs,size}=await stat(path), stamp=`${mtimeMs}:${size}:${fill?JSON.stringify(fill):''}`, slot=path+(fill?.id||'')
    let file=files.get(slot)
    if(file?.stamp!==stamp){
      let raw=await readFile(path)
      if(fill)raw=Buffer.from(raw.toString('utf8').replace(/\{\{(\w+)\}\}/g,(_,k)=>String(fill[k]??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]))))
      file={stamp,raw,packed:PACKED.has(extname(path))?await compress(raw):null,etag:createHash('sha1').update(raw).digest('base64url')}
      if(files.size>400)files.clear()
      files.set(slot,file)
    }
    const packed=file.packed&&/\bgzip\b/.test(req.headers['accept-encoding']||''), etag=`W/"${file.etag}"`
    res.setHeader('Cache-Control','private, no-cache');res.setHeader('ETag',etag);res.setHeader('Vary','Accept-Encoding')
    if(String(req.headers['if-none-match']||'').includes(etag.slice(2))){res.writeHead(304);return res.end()}
    res.writeHead(200,{'Content-Type':MIME[extname(path)],...(packed?{'Content-Encoding':'gzip'}:{})})
    res.end(packed?file.packed:file.raw)
  }

  const sayWhy={
    resting:'Eli has explained so much that he needs a rest.',today:'Eli has answered all the questions he can for today.',hour:'Lots of people are asking Eli things right now.',
    yours:'You have reached today’s limit of questions for one person.',slow:'That was a lot of questions at once. Take a short break.',one:'Eli is still answering your last question.',busy:'Eli is busy with other people. Try again in a few seconds.'
  }

  // One answer. Saved ones are free; the rest are booked with the limits first.
  async function answer(res,data,who){
    const level=levelById(data.level)
    const topic=TOPICS.find(t=>t.id===data.topic)||null
    const tune=!topic&&Object.hasOwn(TUNES,data.tune||'')?data.tune:null
    let question=topic?topic.question:clean(data.question,500)
    // A question that is nothing but a link asks for that page to be explained.
    const linked=!topic&&!tune&&/^https?:\/\/\S+$/i.test(question)?readRef(question):null
    if(linked)question=''
    if(!web&&!topic&&!linked&&(/^https?:\/\/\S+$/i.test(question)||/^\/?https?:/i.test(String(data.article||''))&&!readRef(data.article)))return {status:400,error:'I only read Vitalik’s articles. Paste a link from vitalik.eth.limo, or ask me a question.'}
    const ref=linked||(topic?null:readRef(data.article))
    let path=ref?.path||null, url=ref?.url||null
    const history=(Array.isArray(data.history)?data.history:[]).slice(-6).map(h=>({q:clean(h?.q,300),a:clean(h?.a,1200)})).filter(h=>h.q&&h.a)
    if(!question&&!tune&&!path&&!url)return {status:400,error:'Ask a question first.'}

    let close=[]
    if(!topic&&!tune&&question){
      const found=await articles.find(question).catch(()=>null)
      if(found?.match&&found.match.path!==path){path=found.match.path;url=null;history.length=0;if(/^\s*(?:explain|summari[sz]e|what(?:’s|'s| is)|tell me)\b/i.test(question)||question.includes('/general/'))question=''}
      else if(!path&&!url)close=found?.close||[]
    }
    // Home page questions, article summaries, and the follow-ups that a saved answer suggested.
    const base=topic?`${level.id}|topic|${topic.id}`:path&&!question&&!tune?`${level.id}|article|${path}`:url&&!question&&!tune?`${level.id}|page|${url}`:null
    let saveAs=base
    let sharedHistory=[]
    if(!saveAs&&!tune&&question&&typeof data.from==='string'){
      const parent=answers.get(data.from)
      const address=path?'/'+SITE+path:url?'/'+url:null
      if(parent&&(parent.source?.address??null)===address&&data.from.startsWith(level.id+'|')&&parent.next.includes(question)&&data.from.split('>').length<4&&!close.length){
        saveAs=data.from+'>'+createHash('sha1').update(question).digest('base64url').slice(0,10)
        sharedHistory=[{q:parent.question,a:clean(parent.beats.map(b=>b.say).join(' '),1200)}]
      }
    }
    const kept=saveAs&&answers.get(saveAs)
    const making=saveAs&&!kept?answers.making.get(saveAs):null
    let booking=null
    if(!kept&&!making){
      if(remote&&!open)return {status:503,error:'Eli is having a break. Please come back later.'}
      if(url&&!limits.allow('p',who,200))return {status:429,error:sayWhy.slow}
      booking=limits.start({...who,owner:!remote})
      if(!booking.ok)return {status:429,error:sayWhy[booking.reason],reason:booking.reason,until:booking.until}
    }

    const turn=randomUUID(), lines=[]
    const send=o=>{if(!res.writableEnded&&!res.destroyed)res.write(JSON.stringify(o)+'\n')}
    const begin=source=>{
      told.set(turn,{lines,at:Date.now()})
      while(told.size>400)told.delete(told.keys().next().value)
      res.writeHead(200,{'Content-Type':'application/x-ndjson','X-Accel-Buffering':'no'})
      send({type:'start',article:source,left:booking?.left??null})
    }
    const emit=o=>{if(o.type==='beat'){send({...o,voice:`/voice/${turn}/${lines.length}`});lines.push(o.say)}else send(o)}
    const finish=a=>{send({type:'end',concept:a.concept,next:a.next,key:saveAs||null});res.end()}
    if(kept){begin(kept.source);replay(kept,emit);return finish(kept),null}
    if(making){
      // Someone else asked for the same thing a moment ago: share that answer.
      try{
        const {answer:a,problem}=await making
        if(problem)return problem
        begin(a.source);replay(a,emit);finish(a)
      }catch{return {status:502,error:'Eli lost his train of thought. Try again.'}}
      return null
    }

    lastAsk=Date.now()
    const stop=new AbortController()
    // An answer that will be saved is finished even if this person leaves.
    if(!saveAs)res.on('close',()=>{if(!res.writableEnded)stop.abort()})
    const makingKey=saveAs
    let settle
    if(makingKey){
      const promise=new Promise((resolve,reject)=>{settle={resolve,reject}})
      promise.catch(()=>{})
      answers.making.set(makingKey,promise)
    }
    const fail=(status,error)=>{const problem={status,error};settle?.resolve({problem});return problem}
    let usd=0
    try{
      let article=null, source=null
      if(path){
        const entry=(await articles.all().catch(()=>[])).find(a=>a.path===path)
        if(!entry)return fail(404,'That article is not on Vitalik’s site, or his site cannot be reached right now.')
        source={path,address:'/'+SITE+path,title:entry.title,date:entry.date,url:SITE+path}
        article=await articles.read(path)
      }
      if(url){
        try{article=await pages.read(url)}catch(e){
          if(e.code==='PAGES_BUSY')return fail(429,e.message)
          return fail(404,`${e.message} Eli can only read articles that anyone can open without signing in.`)
        }
        source={path:'/'+url,address:'/'+url,title:article.title,date:null,url,host:article.host}
      }
      if(stop.signal.aborted)return null
      begin(source)
      const reader=new ReplyReader(emit)
      const known=saveAs?[]:tidyMe(data).known
      const promptQuestion=question||(article?'Explain this article to me.':'')
      usd=null
      const reply=await ask({
        system:instructions(level,article),
        message:buildMessage({question:promptQuestion,tune,history:saveAs?sharedHistory:history,known,board:saveAs?'':clean(data.board,600),close}),
        budgetUsd:booking.budgetUsd,signal:stop.signal,onText:text=>reader.push(text),onAccount:info=>limits.noteAccount(info),
        workDir:join(stateDir,'empty'),env
      })
      usd=reply.usd
      reader.push(reply.text,true)
      if(!reader.beats.length)throw new Error('Claude sent nothing to say.')
      const done={source,question:promptQuestion,scene:reader.scene,beats:reader.beats,concept:reader.end?.concept||'',next:reader.end?.next||[]}
      // Only complete answers with a picture are worth keeping.
      if(saveAs&&done.scene&&done.scene.kind!=='keep'&&done.beats.length>1&&done.next.length)answers.set(saveAs,done)
      else saveAs=null
      settle?.resolve({answer:done})
      finish(done)
    }catch(e){
      usd=e.usd??usd
      settle?.reject(e)
      if(!stop.signal.aborted)console.warn('Answer failed:',e.message)
      if(/\b(?:usage|rate|session|weekly) limit|limit reached/i.test(e.message))limits.noteAccount({rateLimitType:'five_hour',status:'rejected',resetsAt:Math.ceil(Date.now()/1000)+1800})
      if(!res.headersSent)return {status:502,error:'Eli lost his train of thought. Try again.'}
      send({type:'error',error:'Eli lost his train of thought. Try again.'});res.end()
    }finally{
      booking.finish(usd)
      if(makingKey)answers.making.delete(makingKey)
    }
    return null
  }

  async function body(req,max){
    const chunks=[];let size=0
    for await(const c of req){size+=c.length;if(size>max)return null;chunks.push(c)}
    return Buffer.concat(chunks)
  }

  const server=http.createServer(async(req,res)=>{
    const send=(code,data)=>{if(res.headersSent)return res.end();res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data))}
    res.setHeader('Content-Security-Policy',CSP);res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','strict-origin-when-cross-origin')
    res.setHeader('Permissions-Policy','camera=(), geolocation=(), microphone=(self)')
    try{
      const host=req.headers.host||'', local=LOCAL_PEERS.has(req.socket.remoteAddress)
      const forwarded=['forwarded','x-forwarded-for','x-real-ip','cf-connecting-ip'].some(h=>req.headers[h]!==undefined)
      if(remote?host!==publicUrl.host:!local||!LOOPBACK.test(host)||forwarded)return send(403,{})
      const here=remote?origin:'http://'+host
      const {pathname,search}=new URL(req.url,here)
      let visitor=visitorOf(req)
      const cf=req.headers['cf-connecting-ip']
      const address=remote?(trustCloudflare&&local&&typeof cf==='string'&&isIP(cf)?cf:'unknown'):'local'

      if(req.method==='GET'||req.method==='HEAD'){
        const learn=TOPICS.find(t=>t.id===pathname.match(LEARN_PATH)?.[1])
        // The short address of an article, as eli5vitalik.eth.limo sends it, goes to its full one.
        if(ARTICLE_PATH.test(pathname)){res.writeHead(302,{Location:'/'+SITE+pathname+search,'Cache-Control':'no-store'});return res.end()}
        // The page is not fetched here: only when someone asks for the explanation.
        const ref=PAGE_PATH.test(pathname)?readRef(pathname+search):null
        if(Object.hasOwn(PAGES,pathname)||learn||ref){
          const article=ref?.path?(await articles.all().catch(()=>[])).find(a=>a.path===ref.path):null
          const outside=ref?.url?new URL(ref.url).hostname.replace(/^www\./,''):null
          const address=article?'/'+SITE+article.path:outside?'/'+ref.url:pathname
          const own=article||outside||learn||PAGES[pathname]
          if(remote)res.setHeader('Strict-Transport-Security','max-age=31536000')
          return await sendFile(req,res,join(APP,'index.html'),{id:own?address:'',origin:origin||here,url:(origin||here)+(own?address:'/'),robots:outside?'noindex':'index,follow',
            card:article?`/card${article.path.slice(0,-5)}.png`:learn?`/card/learn/${learn.id}.png`:'/icons/social-card.png',
            title:article?`${article.title}, explained simply`:outside?`An article from ${outside}, explained simply · eli5`:learn?`${learn.question} Explained simply · eli5`:PAGES[pathname]?`${PAGES[pathname]} · eli5`:'eli5 · Ethereum, explained like I’m 5',
            about:article?`Eli explains Vitalik’s article “${article.title}” with pictures and everyday comparisons, at your level.`:outside?`Eli explains this article from ${outside} with pictures and everyday comparisons, at your level.`:learn?`${learn.question} Eli explains it with a picture and an everyday comparison, at your level.`:'Explain like I’m 5: ask Eli anything about Ethereum, or paste the link of any article. He explains it with pictures, at your level.'})
        }
        const picture=pathname.match(/^\/emoji\/([0-9a-f]{2,6}(?:-[0-9a-f]{2,6}){0,7})\.svg$/)
        if(picture){
          const svg=emojiSvg(picture[1])
          if(!svg)return send(404,{})
          res.writeHead(200,{'Content-Type':'image/svg+xml','Cache-Control':'public, max-age=31536000, immutable'})
          return res.end(svg)
        }
        const wanted=pathname.match(CARD_PATH)?.[1]
        if(wanted){
          const topic=TOPICS.find(t=>'/learn/'+t.id===wanted), article=topic?null:(await articles.all().catch(()=>[])).find(a=>a.path===wanted+'.html')
          if(!topic&&!article)return send(404,{})
          const title=topic?topic.question:article.title, slot=wanted+'|'+title
          if(!cards.has(slot)){
            if(cards.size>=60)cards.delete(cards.keys().next().value)
            const card=makeCard({title,label:topic?'Ethereum, in simple terms':'Vitalik’s article, in simple terms'})
            cards.set(slot,card);card.catch(()=>cards.delete(slot))
          }
          const png=await cards.get(slot)
          res.writeHead(200,{'Content-Type':'image/png','Content-Length':png.length,'Cache-Control':'public, max-age=86400'})
          return res.end(req.method==='HEAD'?undefined:png)
        }
        if(pathname==='/boot'){
          const set=[]
          if(!visitor){visitor=randomBytes(16).toString('base64url');set.push(cookie('eli5_id',visitor+'.'+mac(visitor),remote))}
          const me=meOf(req)
          if(me.level)set.push(cookie('eli5_me',Buffer.from(JSON.stringify(me)).toString('base64url'),remote))
          if(set.length)res.setHeader('Set-Cookie',set)
          return send(200,{version:VERSION,me,levels:LEVELS.map(({id,name,short})=>({id,name,short})),topics:TOPICS,chapters:CHAPTERS,mic:canListen(),voice:hasVoice(),open:open||!remote,web})
        }
        if(pathname==='/list')return send(200,{articles:(await articles.all()).map(({path,title,date})=>({path,title,date}))})
        if(pathname==='/version')return send(200,{version:VERSION})
        // For the owner and the updater, on this computer only.
        if(pathname==='/status'&&!remote)return send(200,{version:VERSION,idleSeconds:Math.round((Date.now()-lastAsk)/1000),answersKept:answers.map.size,...limits.status()})
        const clip=pathname.match(/^\/voice\/([\w-]{36})\/(\d)$/)
        if(clip){
          const line=told.get(clip[1])?.lines[Number(clip[2])]
          if(!line)return send(404,{})
          if(!visitor||!limits.allow('s',{visitor,address},2000))return send(429,{})
          const sound=await speak(line)
          return sound?send(200,sound):send(503,{})
        }
        if(EXTRA[pathname])return await sendFile(req,res,EXTRA[pathname])
        if(!/^\/[\w./-]+$/.test(pathname)||pathname.includes('..')||extname(pathname)==='.html'||!MIME[extname(pathname)]){
          // Someone following a link here, often through eli5vitalik.eth.limo, gets a page instead of an error.
          if(!/\btext\/html\b/.test(req.headers.accept||''))return send(404,{})
          res.writeHead(302,{Location:/^\/(general|categories)\//.test(pathname)?'/articles':'/','Cache-Control':'no-store'})
          return res.end()
        }
        return await sendFile(req,res,join(APP,pathname))
      }

      if(req.method!=='POST')return send(405,{})
      if(req.headers.origin!==here||!visitor)return send(403,{error:'Reload the page and try again.'})
      if(pathname==='/hear'){
        if(req.headers['content-type']!=='application/octet-stream'||!canListen())return send(400,{})
        if(!limits.allow('h',{visitor,address},200))return send(429,{error:sayWhy.yours})
        const pcm=await body(req,MAX_CLIP)
        if(!pcm)return send(413,{error:'That was a bit long. Try a shorter question.'})
        if(pcm.length<6400||pcm.length%2)return send(400,{error:'I didn’t catch that. Speak a little longer, then tap the microphone again.'})
        const text=await transcribe(pcm)
        return text===null?send(429,{error:sayWhy.busy}):send(200,{text:clean(text,500)})
      }
      if(req.headers['content-type']!=='application/json')return send(400,{})
      const raw=await body(req,24000)
      if(!raw)return send(413,{})
      let data
      try{data=JSON.parse(raw.toString('utf8'))}catch{return send(400,{})}
      if(!data||typeof data!=='object')return send(400,{})
      if(pathname==='/me'){
        const me=tidyMe(data)
        res.setHeader('Set-Cookie',cookie('eli5_me',Buffer.from(JSON.stringify(me)).toString('base64url'),remote))
        return send(200,{me})
      }
      if(pathname==='/ask'){
        const problem=await answer(res,data,{visitor,address})
        if(problem)send(problem.status,{error:problem.error,reason:problem.reason,until:problem.until})
        return
      }
      send(404,{})
    }catch(e){
      if(e.code!=='ENOENT'&&e.code!=='EISDIR')console.warn(req.method,String(req.url).split('?')[0].slice(0,80),e.message)
      send(e.code==='ENOENT'||e.code==='EISDIR'?404:500,{error:'Something went wrong. Try again.'})
    }
  })
  server.headersTimeout=15000;server.requestTimeout=30000;server.maxConnections=300
  return {server,limits,answers,articles,pages}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  loadEnv()
  const port=Number(process.env.ELI5_PORT||8805)
  const {server}=createServer()
  server.listen(port,'127.0.0.1',()=>console.log(`eli5 ${VERSION} on http://127.0.0.1:${port}`+(process.env.PUBLIC_ORIGIN?` and ${process.env.PUBLIC_ORIGIN}`:'')))
  warmVoice()
  for(const s of ['SIGINT','SIGTERM'])process.once(s,()=>{closeVoice();process.exit(0)})
}
