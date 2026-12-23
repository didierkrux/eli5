// The page: pick a level, pick a question, then watch and listen.
import {createBoard} from './scenes.js'
import {createMic} from './mic.js'
import {canPlay,loadClip,playable,setMuted,unlock} from './mouth.js'

const $=s=>document.querySelector(s)
const make=(tag,cls,...kids)=>{const n=document.createElement(tag);if(cls)n.className=cls;n.append(...kids);return n}
const ARTICLE=/^\/general\/\d{4}\/\d{2}\/\d{2}\/[\w.-]+\.html$/
const board=createBoard($('#board'))
const store={get(k){try{return localStorage.getItem(k)}catch{return null}},set(k,v){try{localStorage.setItem(k,v)}catch{}}}

let boot=null, me={level:null,known:[]}, body=null, mic=null
let lesson=null          // {beats,ended,key,article,concept,next,at,playing}
let history=[], article=null, thinking=false, request=null, lean=0, waitingPath=null, playToken=0

const say=text=>{$('#bubble').textContent=text}
const view=name=>{document.body.dataset.view=name}
const levelOf=id=>boot.levels.find(l=>l.id===id)

// ---- Remembering the learner. It all lives in a cookie in their own browser.
function remember(){fetch('/me',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(me)}).catch(()=>{})}
function setLevel(id){
  me.level=id;lean=0;remember()
  $('#levelChip').textContent=levelOf(id).short;$('#levelChip').hidden=false
  $('#levelChip').setAttribute('aria-label',`Level: ${levelOf(id).short}. Change it`)
  for(const b of document.querySelectorAll('.levelList button'))b.setAttribute('aria-pressed',b.dataset.level===id)
}
function learned(concept){
  if(!concept)return
  me.known=[...me.known.filter(k=>k!==concept),concept].slice(-24);remember()
}

// ---- Going places
function home(push=true){
  stop();request?.abort();request=null;thinking=false
  history=[];article=null;lesson=null;board.clear();$('#next').replaceChildren()
  if(push&&location.pathname!=='/')window.history.pushState(null,'','/')
  document.title='eli5 · Ethereum, explained simply'
  view('home')
  say(me.known.length?`Welcome back! Last time we looked at ${me.known.at(-1)}. What’s next?`:'Hi, I’m Eli! Pick something, or ask me anything about Ethereum.')
}
function openArticle(path,push=true){
  if(push&&location.pathname!==path)window.history.pushState(null,'',path)
  history=[];ask({article:path})
}
function route(){
  if(ARTICLE.test(location.pathname)){
    if(me.level)return openArticle(location.pathname,false)
    waitingPath=location.pathname
  }
  if(me.level)return home(false)
  view('levels')
  say(waitingPath?'Hi, I’m Eli! Tell me your level, and I’ll explain this article.':'Hi, I’m Eli! I explain Ethereum with pictures. First, a quick question.')
}
function pickLevel(id){
  const first=!me.level, changed=me.level!==id
  setLevel(id);$('#levelBox').close()
  if(first){
    if(waitingPath){const p=waitingPath;waitingPath=null;openArticle(p,false)}else home(false)
  }else if(changed&&lesson&&document.body.dataset.view==='lesson'&&lesson.again){
    // The same subject again, at the new level.
    history=[];ask(lesson.again)
  }
}

// ---- Asking
async function ask(what){
  if(what.question!==undefined){what.question=what.question.trim();if(!what.question)return}
  stop();request?.abort()
  const mine=request=new AbortController()
  const previous=lesson, scene=board.describe()
  const asked=what.topic?boot.topics.find(t=>t.id===what.topic).question:what.question||(what.tune==='simpler'?'Explain that more simply.':what.tune==='deeper'?'Go one step deeper.':'Explain this article.')
  if(what.topic){history=[];article=null}
  const next=lesson={beats:[],ended:false,key:null,at:0,playing:true,asked,again:what.topic||(what.article&&!what.question)?what:previous?.again}
  thinking=true;view('lesson');$('#next').replaceChildren();drawDots()
  if(!what.tune){board.clear();setSource(null)}
  document.body.classList.add('waiting')
  say(what.article&&!what.question?'Let me read that article for you…':'Let me draw that for you…')
  const fail=text=>{
    if(lesson!==next)return
    thinking=false;document.body.classList.remove('waiting');next.ended=true;next.playing=false
    say(text);lesson=previous?.beats.length?previous:next
    if(!lesson.beats.length)choices([['Back to the topics',()=>home()]])
    else{drawDots();choices(lesson.choices||[])}
  }
  try{
    const r=await fetch('/ask',{method:'POST',signal:mine.signal,headers:{'Content-Type':'application/json'},body:JSON.stringify({
      ...what,...(article&&!what.topic&&!what.article?{article:article.path}:{}),level:me.level,known:me.known,history,board:scene,from:previous?.key||undefined
    })})
    if(!r.ok){
      const e=await r.json().catch(()=>({}))
      return fail((e.error||'Something went wrong. Try again.')+(e.until?' '+when(e.until):''))
    }
    const reader=r.body.pipeThrough(new TextDecoderStream()).getReader();let rest=''
    for(;;){
      const {value,done}=await reader.read()
      if(done)break
      rest+=value
      const lines=rest.split('\n');rest=lines.pop()
      for(const line of lines)if(line&&lesson===next){const e=JSON.parse(line);if(e.type==='error')return fail(e.error);take(next,e)}
    }
    if(lesson===next&&!next.ended)fail('The connection stopped. Try again.')
  }catch(e){if(e.name!=='AbortError')fail('Could not connect. Try again.')}
}
function when(until){
  const minutes=Math.ceil((until-Date.now())/60000)
  return minutes<2?'Try again in a minute.':minutes<90?`Try again in about ${minutes} minutes.`:`Try again after ${new Date(until).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})}.`
}
function setSource(a){
  article=a
  $('#source').hidden=!a;$('#share').hidden=!a
  if(!a)return
  $('#source span').textContent=a.title;$('#source a').href=a.url
  document.title=`${a.title}, explained simply`
  if(location.pathname!==a.path)window.history.pushState(null,'',a.path)
}
function take(l,e){
  if(e.type==='start'){
    if(e.article){if(article?.path!==e.article.path)history=[];setSource(e.article)}
    else if(location.pathname!=='/')window.history.pushState(null,'','/')
  }else if(e.type==='scene'){
    document.body.classList.remove('waiting')
    if(board.draw(e.scene))board.reveal([],[])
    l.scene=true
  }else if(e.type==='beat'){
    document.body.classList.remove('waiting')
    l.beats.push({say:e.say,show:e.show,clip:null,url:e.voice});drawDots()
    if(l.beats.length===1){thinking=false;play(0)}
    else if(l.beats.length===l.at+2)fetchClip(l.beats[l.at+1])
    l.wake?.()
  }else if(e.type==='end'){
    l.ended=true;l.key=e.key;l.concept=e.concept;l.next=e.next
    history=[...history,{q:l.asked,a:l.beats.map(b=>b.say).join(' ')}].slice(-6)
    learned(e.concept)
    l.choices=[...e.next.map(q=>[q,()=>ask({question:q})]),['Simpler, please',()=>tune('simpler'),'soft'],['Go deeper',()=>tune('deeper'),'soft']]
    drawDots();choices(l.choices);l.wake?.()
  }
}
// Asking twice in a row for simpler (or deeper) moves the remembered level one step.
function tune(way){
  lean=way==='simpler'?Math.min(0,lean)-1:Math.max(0,lean)+1
  const i=boot.levels.findIndex(l=>l.id===me.level), to=boot.levels[i+Math.sign(lean)]
  if(Math.abs(lean)>=2&&to){setLevel(to.id);note(`From now on: ${to.short}`)}
  ask({tune:way})
}
function choices(list){
  $('#next').replaceChildren(...list.map(([text,go,cls])=>{const b=make('button',cls||'',text);b.type='button';b.onclick=()=>{unlock();go()};return b}))
  $('#next').scrollLeft=0
}
let noteTimer
function note(text){
  $('#note')?.remove();clearTimeout(noteTimer)
  const n=make('p','',text);n.id='note';n.setAttribute('role','status');document.body.append(n)
  noteTimer=setTimeout(()=>n.remove(),3500)
}

// ---- Playing the explanation, one step at a time
const fetchClip=b=>b.clip??=boot.voice&&soundOn()?loadClip(b.url).then(c=>{if(!c)b.clip=null;return c}):null
const soundOn=()=>store.get('sound')!=='off'
function stop(){
  playToken++;body?.cancel();quiet?.();quiet=null
  if(lesson)lesson.playing=false
}
let quiet=null
async function play(from){
  const l=lesson
  if(!l)return
  stop();l.playing=true
  const token=playToken
  for(let i=from;;i++){
    while(!l.beats[i]&&!l.ended){thinking=true;await new Promise(r=>{l.wake=r})}
    if(token!==playToken)return
    thinking=false
    const beat=l.beats[i]
    if(!beat)break
    l.at=i;drawDots()
    const before=l.beats.slice(0,i+1).flatMap(b=>b.show)
    board.reveal(before,beat.show);say(beat.say)
    // Give the voice a moment, but never keep someone waiting for it.
    const clip=await Promise.race([fetchClip(beat),new Promise(r=>setTimeout(r,6000,null))])
    if(token!==playToken)return
    if(l.beats[i+1])fetchClip(l.beats[i+1])
    if(beat.show.length)body?.setDeskDisplay({visual:{key:l.key+':'+i}})
    const sound=await playable(clip,beat.say)
    if(token!==playToken)return
    await speakOut(sound)
    if(token!==playToken)return
  }
  l.playing=false;l.at=l.beats.length-1;board.revealAll();drawDots()
}
function speakOut(sound){
  return new Promise(done=>{
    const start=()=>{
      const p=sound();let over=false
      const end=()=>{if(!over){over=true;done()}}
      return {cue(){const c=p.cue();if(c===null)end();return c},stop(){p.stop();end()}}
    }
    start.duration=sound.duration
    if(body)return body.begin('speak',start,{mood:'happy'})
    // Without the 3D character, the voice and captions still work.
    const p=start(), timer=setInterval(()=>{if(p.cue()===null)clearInterval(timer)},100)
    quiet=()=>{clearInterval(timer);p.stop()}
  })
}
function drawDots(){
  const l=lesson
  $('#dots').replaceChildren(...(l?.beats||[]).map((b,i)=>{
    const d=make('button',i===l.at?'on':i<l.at?'past':'');d.type='button';d.setAttribute('aria-label',`Step ${i+1}`)
    if(i===l.at)d.setAttribute('aria-current','step')
    d.onclick=()=>{unlock();play(i)};return d
  }))
  const over=l?.ended&&!l.playing&&l.at===l.beats.length-1
  $('#play').textContent=l?.playing?'Pause':over?'Replay':'Play';$('#play').hidden=!l?.beats.length
}

// ---- Articles
let list=null
async function showArticles(){
  $('#articleBox').showModal();$('#search').value=''
  if(!list){
    $('#articleList').replaceChildren(make('p','lead','Loading the list…'))
    try{const r=await fetch('/articles');if(!r.ok)throw 0;list=(await r.json()).articles}
    catch{$('#articleList').replaceChildren(make('p','lead','Vitalik’s site cannot be reached right now. Try again later.'));return}
  }
  drawArticles()
}
function drawArticles(){
  const words=$('#search').value.toLowerCase().split(/\s+/).filter(Boolean)
  const found=list.filter(a=>words.every(w=>a.title.toLowerCase().includes(w)))
  $('#articleList').replaceChildren(...found.map(a=>{
    const b=make('button','',make('strong','',a.title),make('small','',new Date(a.date).toLocaleDateString('en',{month:'short',year:'numeric',timeZone:'UTC'})))
    b.type='button';b.onclick=()=>{unlock();$('#articleBox').close();openArticle(a.path)};return b
  }))
  if(!found.length)$('#articleList').append(make('p','lead','No title matches. Try another word.'))
}

// ---- Sound and microphone
function drawSound(){
  const on=soundOn(), b=$('#sound')
  b.firstChild.textContent=on?'🔊':'🔇';b.setAttribute('aria-pressed',on);b.title=on?'Sound is on':'Sound is off'
  setMuted(!on)
}
function wireMic(){
  if(!boot.mic||!navigator.mediaDevices?.getUserMedia)return
  const b=$('#mic');b.hidden=false
  mic=createMic({
    onState:s=>{if(s==='hearing')say('I’m listening…');if(s==='sending')say('One moment…')},
    onText:text=>ask({question:text}),onProblem:say
  })
  let id=null
  const up=(e,discard=false)=>{if(id===e.pointerId){id=null;mic.release(discard)}}
  b.onpointerdown=e=>{if(e.button)return;e.preventDefault();id=e.pointerId;try{b.setPointerCapture(id)}catch{};unlock();stop();drawDots();mic.press()}
  b.onpointerup=e=>up(e);b.onpointercancel=e=>up(e,true)
  b.oncontextmenu=e=>e.preventDefault()
  b.onkeydown=e=>{if((e.key===' '||e.key==='Enter')&&!e.repeat){e.preventDefault();unlock();stop();mic.press()}}
  b.onkeyup=e=>{if(e.key===' '||e.key==='Enter'){e.preventDefault();mic.release()}}
}

async function start(){
  const r=await fetch('/boot')
  if(!r.ok)throw new Error('boot')
  boot=await r.json();me=boot.me
  for(const box of document.querySelectorAll('.levelList'))box.replaceChildren(...boot.levels.map((l,i)=>{
    const b=make('button','t'+i,make('span','rungs',...[0,1,2,3].map(n=>make('i',n<=i?'on':''))),make('strong','',l.name))
    b.type='button';b.dataset.level=l.id;b.onclick=()=>{unlock();pickLevel(l.id)};return b
  }))
  $('#topics').replaceChildren(...boot.topics.map(t=>{
    const icon=make('span','',t.icon);icon.setAttribute('aria-hidden','true')
    const b=make('button','',icon,t.question);b.type='button';b.onclick=()=>{unlock();ask({topic:t.id})};return b
  }))
  if(me.level)setLevel(me.level)
  $('#brand').onclick=e=>{if(e.metaKey||e.ctrlKey)return;e.preventDefault();if(me.level)home()}
  $('#levelChip').onclick=()=>$('#levelBox').showModal()
  $('#openArticles').onclick=showArticles;$('#search').oninput=()=>list&&drawArticles()
  for(const d of document.querySelectorAll('dialog')){d.querySelector('.close').onclick=()=>d.close();d.onclick=e=>{if(e.target===d)d.close()}}
  $('#play').onclick=()=>{unlock();if(lesson.playing){stop();drawDots()}else play(lesson.ended&&lesson.at===lesson.beats.length-1?0:lesson.at)}
  $('#share').onclick=async()=>{try{await navigator.clipboard.writeText(location.href);note('Link copied')}catch{note(location.href)}}
  $('#sound').onclick=()=>{store.set('sound',soundOn()?'off':'on');unlock();drawSound()}
  $('#ask').onsubmit=e=>{
    e.preventDefault();unlock()
    const q=$('#question').value
    if(!q.trim())return $('#question').focus()
    if(!me.level)setLevel('new')
    $('#question').value='';$('#question').blur();ask({question:q})
  }
  if(!boot.voice)$('#sound').hidden=true
  drawSound();wireMic()
  addEventListener('popstate',()=>{if(me.level)route()})
  addEventListener('pointerdown',()=>{if(!canPlay())unlock()},{passive:true})
  route()
  try{
    const {stage}=await import('./stage.js')
    const calm=matchMedia('(prefers-reduced-motion: reduce)')
    const b=await stage($('#stage'),()=>{},{id:6220,name:'Eli',label:'Eli',head:'meebits_head_male',human:true},{props:false})
    b.setLayout('center')
    let last=performance.now()
    const frame=now=>{
      const dt=Math.min(.05,(now-last)/1000);last=now
      const s=mic?.state
      b.step(dt,{thinking:thinking&&!calm.matches,listening:s==='ready'||s==='hearing',hearing:s==='hearing'})
      requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
    // A line that already started finishes on its own; Eli joins at the next one.
    body=b;document.body.classList.add('eliHere')
    if(!lesson)b.begin('wave')
  }catch(e){console.warn('No 3D here:',e.message);document.body.classList.add('noEli')}
}
start().catch(()=>{view('home');say('eli5 could not start. Reload the page to try again.')})
