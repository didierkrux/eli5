// The page: Learn, Articles and Progress, and the lesson that plays when a question is asked.
import {createBoard} from './scenes.js'
import {createMic} from './mic.js'
import {emoji} from './emoji.js'
import {canPlay,loadClip,playable,setMuted,setRate,unlock} from './mouth.js'

const $=s=>document.querySelector(s)
const make=(tag,cls,...kids)=>{const n=document.createElement(tag);if(cls)n.className=cls;n.append(...kids.filter(k=>k!=null&&k!==''));return n}
const icon=(d,attrs='')=>{const t=document.createElement('template');t.innerHTML=`<svg viewBox="0 0 24 24" aria-hidden="true" ${attrs}><path d="${d}"/></svg>`;return t.content.firstChild}
const TICK='M5 12.5l4.5 4.5L19 7.5', ARROW='M9 5l7 7-7 7'
const SOUND={on:'M4 9.5v5h3.5l4.5 4v-13l-4.5 4zM15.5 9a4 4 0 0 1 0 6M18 6.500a7.500 7.500 0 0 1 0 11',off:'M4 9.500v5h3.500l4.500 4v-13l-4.500 4zM16 9.500l5 5M21 9.500l-5 5'}
const PLAY={play:'M8 5l11 7-11 7z',pause:'M7 5h3.4v14H7zM13.6 5H17v14h-3.4z',replay:'M4.5 12a7.5 7.5 0 1 0 2.6-5.7M4.5 4.5v4.4h4.4'}
const ARTICLE=/^\/general\/\d{4}\/\d{2}\/\d{2}\/[\w.-]+\.html$/, LEARN=/^\/learn\/([a-z0-9]{2,20})$/
const VITALIK=/^(?:www\.)?vitalik\.(?:eth\.(?:limo|link)|ca)$/
// Which article an address means. One of Vitalik's is known by its path, any other page by its whole address.
function refOf(text){
  let s=String(text||'').trim().replace(/^\/+/,'')
  if(ARTICLE.test('/'+s))return '/'+s
  if(!/^https?:\/+[^/]/i.test(s)||/\s/.test(s))return null
  try{
    const u=new URL(s.replace(/^https?:\/+/i,'https://'));u.hash=''
    if(!u.hostname.includes('.')||u.username||u.port)return null
    if((VITALIK.test(u.hostname)||u.host===location.host)&&ARTICLE.test(u.pathname))return u.pathname
    return u.host===location.host||!boot?.web?null:'/'+u.href
  }catch{return null}
}
const hereRef=()=>refOf(location.pathname+location.search)
const hostOf=ref=>{try{return new URL(ref.slice(1)).hostname.replace(/^www\./,'')}catch{return ''}}
const sourceName=a=>a?.host?`From ${a.host}`:'Vitalik’s article'
const SECTIONS={'/':'home','/articles':'articles','/progress':'progress'}
const TITLE='eli5 · Ethereum, explained like I’m 5'
// The server puts the article's name in the title of the page it was opened on.
const cameFor=document.title.match(/^(.+), explained simply$/)?.[1]
const board=createBoard($('#board'))
const store={
  get(k){try{return localStorage.getItem(k)}catch{return null}},set(k,v){try{localStorage.setItem(k,v)}catch{}},
  list(k){try{const v=JSON.parse(localStorage.getItem(k));return Array.isArray(v)?v:[]}catch{return []}}
}

let boot=null, me={level:null,known:[]}, body=null, mic=null
let lesson=null          // {beats,ended,key,topic,summary,concept,next,at,playing,asked}
let history=[], article=null, thinking=false, request=null, lean=0, waitingPath=null, playToken=0, lastSection='/'
// Progress lives in this browser only: the ideas explained so far, and what has been finished.
let ideas=store.list('ideas').filter(b=>b&&typeof b.c==='string'), done=new Set(store.list('done')), fresh=null

const say=text=>{$('#bubble').textContent=text;$('#bubble').scrollTop=0}
const levelOf=id=>boot.levels.find(l=>l.id===id)
const topicOf=id=>boot.topics.find(t=>t.id===id)
function view(name){
  document.body.dataset.view=name
  for(const a of document.querySelectorAll('#tabs a'))a.dataset.tab===name?a.setAttribute('aria-current','page'):a.removeAttribute('aria-current')
  if(name!=='lesson')document.body.classList.remove('waiting','hasSteps')
}
const push=path=>{if(location.pathname+location.search!==path)window.history.pushState(null,'',path)}

// ---- Remembering the learner. The level and the ideas seen live in a cookie in their own browser.
function remember(){fetch('/me',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(me)}).catch(()=>{})}
function setLevel(id){
  me.level=id;lean=0;remember()
  // The same bars as in the level picker, so the chip reads as "your level" at a glance.
  const at=boot.levels.findIndex(l=>l.id===id), all=boot.levels.length
  $('#levelChip').replaceChildren(make('span','rungs',...boot.levels.map((_,n)=>make('i',n<=at?'on':''))),`Level ${at+1}`);$('#levelChip').hidden=false
  $('#levelChip').setAttribute('aria-label',`Your level: ${at+1} of ${all}, ${levelOf(id).short}. Change it`)
  $('#levelChip').title=`Level ${at+1} of ${all}: ${levelOf(id).short}`
  for(const b of document.querySelectorAll('.levelList button'))b.setAttribute('aria-pressed',b.dataset.level===id)
}
function learned(l,concept){
  const key=l.topic?'t:'+l.topic:l.summary?'a:'+l.summary:null
  if(key){done.add(key);store.set('done',JSON.stringify([...done].slice(-400)))}
  if(!concept)return
  me.known=[...me.known.filter(k=>k!==concept),concept].slice(-24);remember()
  const block={c:concept,...(l.topic?{t:l.topic}:l.summary?{a:l.summary}:{q:l.asked})}
  const i=ideas.findIndex(b=>b.c.toLowerCase()===concept.toLowerCase())
  if(i<0){ideas.push(block);fresh=concept;note(`You learned: ${concept}`)}
  else if(key&&ideas[i].q)ideas[i]=block
  ideas=ideas.slice(-120);store.set('ideas',JSON.stringify(ideas))
}

// ---- Going places. Every section, topic and article has its own address.
function go(path,keep=true){if(keep)push(path);route()}
function leaveLesson(){
  stop();request?.abort();request=null;thinking=false
  history=[];article=null;lesson=null;board.clear();$('#next').replaceChildren()
}
function route(){
  const path=location.pathname
  mic?.cancel();asking(false)
  if(path==='/share')return shared()
  const topic=topicOf(path.match(LEARN)?.[1]), reads=hereRef()
  // Vitalik's articles always show their full address, whichever way they were opened.
  if(ARTICLE.test(path)){window.history.replaceState(null,'','/https://vitalik.eth.limo'+path+location.search);return route()}
  if(!me.level){
    waitingPath=topic||reads?path+location.search:null
    view('welcome');if(!reads)document.title=TITLE
    return say(reads?`Hi, I’m Eli! Tell me where you are, and I’ll explain ${cameFor?`“${cameFor}”`:'this article'}.`:'Hi, I’m Eli! I explain Ethereum with pictures. First, a quick question.')
  }
  if(topic){
    if(lesson?.topic===topic.id)return view('lesson')
    history=[];return ask({topic:topic.id})
  }
  if(reads){
    if(lesson&&article?.path===reads)return view('lesson')
    history=[];return ask({article:reads})
  }
  if(path==='/ask'&&lesson)return view('lesson')
  const name=SECTIONS[path]
  if(!name){window.history.replaceState(null,'','/');return route()}
  leaveLesson();lastSection=path;view(name)
  if(name==='home'){
    document.title=TITLE;drawHome()
    say(ideas.length?`Welcome back! Last time we looked at ${ideas.at(-1).c}. What’s next?`:'Hi, I’m Eli! Pick something, or ask me anything about Ethereum.')
    if(new URLSearchParams(location.search).has('ask')){window.history.replaceState(null,'','/');asking(true)}
  }else if(name==='articles'){
    document.title='Vitalik’s articles, explained simply · eli5';showArticles()
    say(boot.web?'Pick an article, or paste the link of any article. I’ll give you the simple version.':'Pick one of Vitalik’s articles. I’ll give you the simple version.')
  }else{
    document.title='My progress · eli5';drawProgress()
    say(ideas.length?`You already know ${ideas.length} ${ideas.length===1?'idea':'ideas'}. Nice work!`:'Nothing here yet. Pick a first topic, and it will show up here.')
  }
}
// On a phone the question box lives behind the Ask tab until a lesson is open, to leave the room to the page.
const phone=matchMedia('(max-width:479px),(max-width:700px) and (min-height:481px)')
function asking(on){
  const was=document.body.classList.contains('asking'), inLesson=document.body.dataset.view==='lesson'
  on=on&&phone.matches&&!!me.level
  if(on===was)return
  document.body.classList.toggle('asking',on);$('#askTab').setAttribute('aria-expanded',on)
  if(on){
    if(document.activeElement!==$('#question'))$('#question').focus()
    if(inLesson)return
    // A few things to ask, for anyone who doesn't know where to start.
    say('What would you like to know?')
    choices(boot.topics.filter(t=>!done.has('t:'+t.id)).slice(0,3).map(t=>[t.question,()=>go('/learn/'+t.id)]))
  }else{
    $('#question').blur()
    if(!inLesson)$('#next').replaceChildren()
  }
}
// Something shared to the installed app: an article link opens that article, anything else is a question.
function shared(){
  const p=new URLSearchParams(location.search), all=['url','text','title'].map(k=>p.get(k)||'').join(' ').trim()
  const link=refOf(all.match(/https?:\/\/[^\s<>"]+/i)?.[0])
  window.history.replaceState(null,'',link||'/')
  if(!link&&all&&!me.level)setLevel('new')
  route()
  if(!link&&all)ask({question:(p.get('text')||p.get('title')||all).slice(0,500)})
}
function pickLevel(id){
  const first=!me.level, changed=me.level!==id
  setLevel(id);if($('#levelBox').open)$('#levelBox').close()
  if(first){const p=waitingPath;waitingPath=null;if(p)go(p,false);else go('/',false)}
  else if(changed&&lesson&&document.body.dataset.view==='lesson'&&lesson.again){
    // The same subject again, at the new level.
    history=[];ask(lesson.again)
  }else if(changed)note(`Eli now explains for: ${levelOf(id).short}`)
}

// ---- Learn: the topics, chapter by chapter
function drawHome(){
  const next=boot.topics.find(t=>!done.has('t:'+t.id)), up=$('#upNext')
  up.replaceChildren(emoji(next?next.icon:'🏆'),make('span','',make('small','',!next?'All topics done':topicsDone()?'Up next':'Start here'),make('strong','',next?next.question:'Now try one of Vitalik’s articles')),make('span','go',icon(ARROW)))
  up.onclick=()=>{unlock();go(next?'/learn/'+next.id:'/articles')}
  const n=topicsDone(), all=boot.topics.length
  meter($('#meter'),n,all,`${n} of ${all} topics done`);$('#meterText').textContent=n?`${n} of ${all} topics done`:`${all} topics, a few minutes each.`
  $('#chapters').replaceChildren(...boot.chapters.flatMap(c=>{
    const topics=boot.topics.filter(t=>t.chapter===c.id)
    return [make('h2','',c.name,make('small','',`${topics.filter(t=>done.has('t:'+t.id)).length} of ${topics.length}`)),make('div','topics',...topics.map(t=>{
      const seen=done.has('t:'+t.id), b=make('button','topic'+(seen?' done':''),emoji(t.icon),t.question,seen?make('span','tick',icon(TICK)):null)
      b.type='button';if(seen)b.setAttribute('aria-label',t.question+' Done');b.onclick=()=>{unlock();go('/learn/'+t.id)};return b
    }))]
  }))
}

// ---- Progress: how far along, and the ideas learned so far
const topicsDone=()=>boot.topics.filter(t=>done.has('t:'+t.id)).length
function meter(node,part,whole,label){
  node.style.setProperty('--p',whole?Math.round(100*part/whole)+'%':'0%');node.setAttribute('aria-label',label)
}
function drawProgress(){
  const read=[...done].filter(k=>k.startsWith('a:')).length, n=topicsDone(), all=boot.topics.length
  const row=(name,part,whole)=>{const m=make('div','meter',make('i'));m.setAttribute('role','img');meter(m,part,whole,`${name}: ${part} of ${whole}`);return make('div','stat',make('strong','',name),make('span','',`${part} of ${whole}`),m)}
  $('#stats').replaceChildren(row('All topics',n,all),...boot.chapters.map(c=>{
    const topics=boot.topics.filter(t=>t.chapter===c.id);return row(c.name,topics.filter(t=>done.has('t:'+t.id)).length,topics.length)
  }),make('p','lead fine',read?`${read} ${read===1?'article':'articles'} read.`:'No article read yet.'))
  $('#ideasLead').textContent=ideas.length?'Tap one to see it again.':'Nothing yet. Every idea Eli explains is added here.'
  $('#ideas').replaceChildren(...ideas.map(b=>{
    const n=make('button',b.c===fresh?'new':'',b.c);n.type='button'
    n.onclick=()=>{unlock();if(b.t&&topicOf(b.t))go('/learn/'+b.t);else if(b.a&&refOf(b.a))go(refOf(b.a));else ask({question:b.q||`What is ${b.c}?`})};return n
  }).reverse())
  fresh=null
}
function forget(){
  if(!confirm('Start over? This forgets your progress and the ideas you have seen. Your level stays.'))return
  ideas=[];done=new Set();me.known=[];store.set('ideas','[]');store.set('done','[]');remember();drawProgress()
  say('All clear. A fresh start!')
}

// ---- Asking
async function ask(what){
  if(what.question!==undefined){
    what.question=what.question.trim()
    if(!what.question)return
    // A link on its own is an article to explain.
    const link=!what.article&&!/\s/.test(what.question)&&refOf(what.question)
    if(link){history=[];what={article:link}}
  }
  mic?.cancel();asking(false);stop();request?.abort()
  const mine=request=new AbortController()
  const previous=lesson, scene=board.describe(), summary=what.article&&!what.question
  const asked=what.topic?topicOf(what.topic).question:what.question||(what.tune==='simpler'?'Explain that more simply.':what.tune==='deeper'?'Go one step deeper.':'Explain this article.')
  if(what.topic){history=[];article=null;push('/learn/'+what.topic);document.title=`${asked} · eli5`}
  const next=lesson={beats:[],ended:false,key:null,at:0,playing:true,asked,topic:what.topic||null,summary:null,picture:what.tune?previous?.picture:null,again:what.topic||summary?what:previous?.again}
  // Finding out whether the browser allows sound yet takes a moment, so it starts now.
  if(boot.voice&&soundOn()&&!canPlay())next.ready=unlock()
  thinking=true;view('lesson');$('#next').replaceChildren();drawDots()
  // Questions asked while reading an article stay about that article.
  if(what.topic||(summary&&article?.path!==what.article))setSource(null,false)
  if(!what.tune)board.clear()
  const outside=summary&&!ARTICLE.test(what.article)
  setAsked(summary?(article?.path===what.article?sourceName(article):outside?'Article':'Vitalik’s article'):'You asked',summary?(article?.path===what.article?article.title:outside?hostOf(what.article):'…'):asked)
  $('#share').hidden=!what.topic&&!article
  document.body.classList.add('waiting')
  say(summary?'Let me read that article for you…':'Let me draw that for you…')
  const fail=text=>{
    if(lesson!==next)return
    thinking=false;document.body.classList.remove('waiting');next.ended=true;next.playing=false
    say(text);lesson=previous?.beats.length&&!what.topic&&!summary?previous:next
    if(!lesson.beats.length)choices([['Try again',()=>ask(what)],['Back',()=>go(lastSection),'soft']])
    else{
      // Back to the answer that was on the board, with its picture.
      if(lesson.picture&&board.draw(lesson.picture))board.revealAll()
      setAsked(lesson.summary?sourceName(article):'You asked',lesson.summary?article?.title||lesson.asked:lesson.asked);drawDots();choices(lesson.choices||[])
    }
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
      const {value,done:over}=await reader.read()
      if(over)break
      rest+=value
      const lines=rest.split('\n');rest=lines.pop()
      for(const line of lines)if(line&&lesson===next){const e=JSON.parse(line);if(e.type==='error')return fail(e.error);take(next,e,summary)}
    }
    if(lesson===next&&!next.ended)fail('The connection stopped. Try again.')
  }catch(e){if(e.name!=='AbortError')fail(navigator.onLine===false?'You are offline. Lessons you have already seen still work.':'Could not connect. Try again.')}
}
function when(until){
  const minutes=Math.ceil((until-Date.now())/60000)
  return minutes<2?'Try again in a minute.':minutes<90?`Try again in about ${minutes} minutes.`:`Try again after ${new Date(until).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})}.`
}
function setAsked(label,text){$('#asked small').textContent=label;$('#asked span').textContent=text}
function setSource(a,move=true){
  article=a
  $('#original').hidden=!a
  if(!a)return
  $('#original').href=a.url;$('#original').setAttribute('aria-label',`Read the original: ${a.title}`)
  document.title=`${a.title}, explained simply`
  if(!move)return
  // The address shows where the article really lives: eli5, then the article's own address.
  if(hereRef()===a.path)window.history.replaceState(null,'',a.address||a.path)
  else push(a.address||a.path)
}
function take(l,e,summary){
  if(e.type==='start'){
    if(e.article){
      if(article?.path!==e.article.path)history=[]
      setSource(e.article);$('#share').hidden=false
      if(summary){l.summary=e.article.path;setAsked(sourceName(e.article),e.article.title)}
    }else if(!l.topic){push('/ask');document.title=TITLE}
  }else if(e.type==='scene'){
    document.body.classList.remove('waiting')
    if(board.draw(e.scene)){board.reveal([],[]);l.picture=e.scene}
    l.scene=true
  }else if(e.type==='beat'){
    document.body.classList.remove('waiting')
    l.beats.push({say:e.say,show:e.show,clip:null,url:e.voice});drawDots()
    if(l.beats.length===1){thinking=false;begin(l)}
    else if(l.beats.length===l.at+2)fetchClip(l.beats[l.at+1])
    l.wake?.()
  }else if(e.type==='end'){
    l.ended=true;l.key=e.key;l.concept=e.concept;l.next=e.next
    history=[...history,{q:l.asked,a:l.beats.map(b=>b.say).join(' ')}].slice(-6)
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
  $('#next').replaceChildren(...list.map(([text,run,cls])=>{const b=make('button',cls||'',text);b.type='button';b.onclick=()=>{unlock();run()};return b}))
  $('#next').scrollLeft=0
}
let noteTimer
function note(text,action=null){
  $('#note')?.remove();clearTimeout(noteTimer)
  const n=make(action?'button':'p','',text);n.id='note';n.setAttribute('role','status');document.body.append(n)
  if(action){n.type='button';n.onclick=action}else noteTimer=setTimeout(()=>n.remove(),3500)
}

// ---- Playing the explanation, one step at a time
const fetchClip=b=>b.clip??=boot.voice&&soundOn()?loadClip(b.url).then(c=>{if(!c)b.clip=null;return c}):null
const soundOn=()=>store.get('sound')!=='off'
function stop(){
  playToken++;body?.cancel();quiet?.();quiet=null
  if(lesson){lesson.playing=false;lesson.held=false}
  document.body.classList.remove('held')
}
// Browsers only let a page make sound after a tap. After a reload there has been none,
// so Eli waits with the picture and a Play button instead of rushing through without his voice.
async function begin(l){
  if(boot.voice&&soundOn()&&!canPlay()){
    await (l.ready||unlock())
    if(lesson!==l||l.at||!l.playing)return
    if(!canPlay()){
      l.playing=false;l.held=true;document.body.classList.add('held');drawDots()
      return say('Tap play, and I’ll explain it.')
    }
  }
  play(0)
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
    // A tap that came just before may still be starting the player.
    if(clip&&!canPlay()){await unlock();if(token!==playToken)return}
    if(beat.show.length)body?.setDeskDisplay({visual:{key:l.key+':'+i}})
    const sound=await playable(clip,beat.say)
    if(token!==playToken)return
    // The line is there but the device will not play it (after a call, or coming back to the app): one tap brings the sound back.
    if(clip&&!canPlay()&&soundOn()){
      l.playing=false;l.held=true;document.body.classList.add('held');drawDots()
      return say('Tap play to hear me.')
    }
    await speakOut(sound)
    if(token!==playToken)return
    // The device refused the sound part-way: wait on this line for a tap.
    if(clip&&!canPlay()&&soundOn()){
      l.playing=false;l.held=true;document.body.classList.add('held');drawDots()
      return say('Tap play to hear me.')
    }
  }
  l.playing=false;l.at=l.beats.length-1;board.revealAll();drawDots()
  // An idea counts once its explanation has been watched to the end.
  if(l.ended&&!l.counted){l.counted=true;learned(l,l.concept)}
  // The pictures to play with have their controls at the top.
  if(board.scene?.kind==='pool')$('#board').scrollTo({top:0,behavior:'smooth'})
}
function speakOut(sound){
  return new Promise(finish=>{
    const start=()=>{
      const p=sound();let over=false
      const end=()=>{if(!over){over=true;finish()}}
      return {cue(){const c=p.cue();if(c===null)end();return c},stop(){p.stop();end()}}
    }
    start.duration=sound.duration
    if(body)return body.begin('speak',start,{mood:'happy'})
    // Without the 3D character, the voice and captions still work.
    const p=start(), timer=setInterval(()=>{if(p.cue()===null)clearInterval(timer)},100)
    quiet=()=>{clearInterval(timer);p.stop()}
  })
}
const atEnd=l=>l.ended&&!l.playing&&l.at===l.beats.length-1
function drawDots(){
  const l=lesson, n=l?.beats.length||0
  $('#dots').replaceChildren(...(l?.beats||[]).map((b,i)=>{
    const d=make('button',i===l.at?'on':i<l.at||atEnd(l)?'past':'');d.type='button';d.setAttribute('aria-label',`Step ${i+1} of ${n}`)
    if(i===l.at)d.setAttribute('aria-current','step')
    d.onclick=()=>{unlock();play(i)};return d
  }))
  document.body.classList.toggle('hasSteps',n>0)
  const state=!n?'play':l.playing?'pause':atEnd(l)?'replay':'play'
  $('#play').replaceChildren(icon(PLAY[state],`data-i="${state}"`));$('#play').setAttribute('aria-label',state==='pause'?'Pause':state==='replay'?'Play again':'Play')
  $('#prev').disabled=!n||l.at===0;$('#nextStep').disabled=!n||l.at>=n-1
}
function togglePlay(){
  if(!lesson?.beats.length)return
  unlock()
  if(lesson.playing){stop();drawDots()}else play(atEnd(lesson)?0:lesson.at)
}
function step(by){
  if(!lesson?.beats.length)return
  const to=lesson.at+by
  if(to>=0&&to<lesson.beats.length){unlock();play(to)}
}

// ---- Articles
let list=null
async function showArticles(){
  $('#search').value=''
  if(!list){
    $('#articleList').replaceChildren(make('p','lead','Loading the list…'))
    try{const r=await fetch('/list');if(!r.ok)throw 0;list=(await r.json()).articles}
    catch{$('#articleList').replaceChildren(make('p','lead','Vitalik’s site cannot be reached right now. Try again later.'));return}
  }
  drawArticles()
}
function drawArticles(){
  const typed=$('#search').value, link=typed.match(/\/general\/\d{4}\/\d{2}\/\d{2}\/[\w.-]+\.html/)
  const pasted=link&&list.some(a=>a.path===link[0])?link[0]:/^\s*https?:\/\/\S+\.\S+\s*$/i.test(typed)?refOf(typed):null
  if(pasted){$('#search').value='';$('#search').blur();unlock();return go(pasted)}
  const words=typed.toLowerCase().split(/\s+/).filter(Boolean)
  const found=list.filter(a=>words.every(w=>a.title.toLowerCase().includes(w)||a.date.startsWith(w)))
  let year=''
  $('#articleList').replaceChildren(...found.flatMap(a=>{
    const seen=done.has('a:'+a.path)
    const b=make('button','',seen?make('span','tick',icon(TICK)):null,make('span','',a.title),make('small','',new Date(a.date).toLocaleDateString('en',{month:'short',day:'numeric',timeZone:'UTC'})))
    b.type='button';b.onclick=()=>{unlock();go(a.path)}
    const head=a.date.slice(0,4)!==year?make('h2','',year=a.date.slice(0,4)):null
    return [head,b].filter(Boolean)
  }))
  if(!found.length)$('#articleList').append(make('p','lead',link||/^\s*https?:\/\//i.test(typed)?'That link is not on Vitalik’s list of articles.':'No title matches. Try another word.'))
}

// ---- Sound and microphone
// How fast Eli talks: one tap moves to the next speed. Remembered on this device.
const SPEEDS=[1,1.25,1.5,.75]
function drawSpeed(){
  const r=SPEEDS.includes(Number(store.get('speed')))?Number(store.get('speed')):1, b=$('#speed')
  setRate(r);b.textContent=r+'×';b.classList.toggle('set',r!==1)
  b.setAttribute('aria-label',`Talking speed: ${r} times. Change it`)
}
function nextSpeed(){
  const r=SPEEDS.includes(Number(store.get('speed')))?Number(store.get('speed')):1
  store.set('speed',String(SPEEDS[(SPEEDS.indexOf(r)+1)%SPEEDS.length]));drawSpeed()
  // The line being spoken starts again at the new speed, so the change is heard at once.
  if(lesson?.playing&&lesson.beats.length){unlock();play(lesson.at)}
}
function drawSound(){
  const on=soundOn(), b=$('#sound')
  b.replaceChildren(icon(on?SOUND.on:SOUND.off));b.setAttribute('aria-pressed',on);b.title=on?'Sound is on':'Sound is off'
  setMuted(!on)
}
// One tap starts listening, the next one sends. The button turns red with a stop square while Eli listens.
const MIC='M12 3.5a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0v-5a3 3 0 0 0-3-3zM6 11.5a6 6 0 0 0 12 0M12 17.5v3', STOP='M8 8h8v8H8z'
function wireMic(){
  if(!boot.mic||!navigator.mediaDevices?.getUserMedia)return
  const b=$('#mic'), field=$('#question'), idle='Ask, or tap the mic';b.hidden=false
  field.placeholder=idle
  let asked=false, before='off'
  // Before the browser asks for the microphone, Eli says why, and when he listens.
  navigator.permissions?.query({name:'microphone'}).then(p=>{asked=p.state!=='prompt';p.onchange=()=>{asked=p.state!=='prompt'}}).catch(()=>{})
  mic=createMic({
    onState:s=>{
      const hearing=s==='hearing'
      b.replaceChildren(icon(hearing?STOP:MIC,hearing?'data-i="stop"':''));b.setAttribute('aria-pressed',hearing)
      b.setAttribute('aria-label',hearing?'Stop and send your question':'Ask by voice')
      field.placeholder=hearing?'Listening… tap ■ to send':s==='sending'?'One moment…':idle
      if(s==='opening'&&!asked){asked=true;say('Your device will ask to use the microphone. I only listen while the button is red.')}
      if(hearing)say('I’m listening. Tap the red button when you’re done.')
      if(s==='sending')say('One moment…')
      // Called off (another app, a tab change): Eli should not claim to be listening still.
      if(s==='off'&&before==='hearing'&&$('#bubble').textContent.startsWith('I’m listening'))say('I stopped listening. Tap the microphone to try again.')
      before=s
    },
    onText:text=>ask({question:text}),onProblem:say
  })
  b.onclick=()=>{
    if(mic.state==='hearing')return mic.release()
    if(mic.state==='opening'||mic.state==='sending')return
    unlock();stop();drawDots();field.blur();mic.press()
  }
}

async function start(){
  const r=await fetch('/boot')
  if(!r.ok)throw new Error('boot')
  boot=await r.json();me=boot.me
  for(const box of document.querySelectorAll('.levelList'))box.replaceChildren(...boot.levels.map((l,i)=>{
    const b=make('button','',make('span','rungs',...[0,1,2,3].map(n=>make('i',n<=i?'on':''))),make('strong','',l.name))
    b.type='button';b.dataset.level=l.id;b.onclick=()=>{unlock();pickLevel(l.id)};return b
  }))
  if(me.level)setLevel(me.level)
  // Ideas remembered by an earlier version of eli5 are kept.
  if(!ideas.length&&me.known.length){ideas=me.known.map(c=>({c}));store.set('ideas',JSON.stringify(ideas))}
  $('#version').textContent='Version '+boot.version
  $('#brand').onclick=e=>{if(e.metaKey||e.ctrlKey)return;e.preventDefault();if(me.level)go('/')}
  $('#askTab').onclick=e=>{e.preventDefault();unlock();asking(true)}
  $('#question').addEventListener('focus',()=>asking(true))
  // Leaving the box closes its view, unless a suggestion or the microphone was just tapped.
  let touched=0
  document.querySelector('footer').addEventListener('pointerdown',()=>{touched=Date.now()})
  $('#ask').addEventListener('focusout',()=>setTimeout(()=>{
    if($('#ask').contains(document.activeElement)||Date.now()-touched<700||(mic&&mic.state!=='off'))return
    asking(false)
  },250))
  for(const a of document.querySelectorAll('#tabs a[data-tab]'))a.onclick=e=>{if(e.metaKey||e.ctrlKey)return;e.preventDefault();unlock();go(a.getAttribute('href'))}
  $('#back').onclick=()=>{mic?.cancel();document.body.classList.contains('asking')?asking(false):go(lastSection)}
  $('#levelChip').onclick=()=>$('#levelBox').showModal()
  $('#search').oninput=()=>list&&drawArticles()
  $('#forget').onclick=forget
  for(const d of document.querySelectorAll('dialog')){d.querySelector('.close').onclick=()=>d.close();d.onclick=e=>{if(e.target===d)d.close()}}
  $('#tapPlay').onclick=togglePlay
  $('#lesson').addEventListener('click',e=>{if(lesson?.held&&!e.target.closest('button,a,input'))togglePlay()})
  $('#play').onclick=togglePlay;$('#prev').onclick=()=>step(-1);$('#nextStep').onclick=()=>step(1)
  $('#share').onclick=async()=>{
    const data={title:document.title,url:location.href}
    try{if(navigator.share)await navigator.share(data);else{await navigator.clipboard.writeText(data.url);note('Link copied')}}
    catch(e){if(e.name!=='AbortError')note(data.url)}
  }
  $('#sound').onclick=()=>{store.set('sound',soundOn()?'off':'on');unlock();drawSound()}
  $('#stage').onclick=()=>document.body.classList.toggle('bigEli')
  $('#ask').onsubmit=e=>{
    e.preventDefault();unlock()
    const q=$('#question').value
    if(!q.trim())return $('#question').focus()
    if(!me.level)setLevel('new')
    $('#question').value='';$('#question').blur();ask({question:q})
  }
  // Space plays and pauses, the arrows step, as in any video.
  addEventListener('keydown',e=>{
    if(document.body.dataset.view!=='lesson'||e.metaKey||e.ctrlKey||e.altKey||document.querySelector('dialog[open]'))return
    if(e.target.closest?.('input,button,a,textarea,select'))return
    if(e.key===' '){e.preventDefault();togglePlay()}else if(e.key==='ArrowLeft')step(-1);else if(e.key==='ArrowRight')step(1)
  })
  if(!boot.voice)$('#sound').hidden=true
  drawSound();drawSpeed();$('#speed').onclick=nextSpeed;wireMic()
  addEventListener('popstate',route)
  addEventListener('pointerdown',()=>{if(!canPlay())unlock()},{passive:true})
  route()
  installing()
  try{
    const {stage}=await import('./stage.js')
    const calm=matchMedia('(prefers-reduced-motion: reduce)')
    const b=await stage($('#stage'),()=>{},{id:6220,name:'Eli',label:'Eli',head:'meebits_head_male',human:true},{props:false})
    b.setLayout('center')
    let last=performance.now()
    const frame=now=>{
      const dt=Math.min(.05,(now-last)/1000);last=now
      const s=mic?.state
      b.step(dt,{thinking:thinking&&!calm.matches,listening:s==='opening'||s==='hearing',hearing:s==='hearing'})
      requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
    // A line that already started finishes on its own; Eli joins at the next one.
    body=b;document.body.classList.add('eliHere')
    if(!lesson)b.begin('wave')
  }catch(e){console.warn('No 3D here:',e.message);document.body.classList.add('noEli')}
}

// ---- The installed app: works offline with what was already seen, and says when there is a new version.
function installing(){
  if('serviceWorker' in navigator)navigator.serviceWorker.register('/sw.js').catch(()=>{})
  let offer=null
  addEventListener('beforeinstallprompt',e=>{e.preventDefault();offer=e;$('#install').hidden=false})
  addEventListener('appinstalled',()=>{$('#install').hidden=true})
  $('#install').onclick=()=>{offer?.prompt();offer=null;$('#install').hidden=true}
  let told=false
  document.addEventListener('visibilitychange',async()=>{
    if(document.hidden||told)return
    try{
      const {version}=await (await fetch('/version',{cache:'no-store'})).json()
      if(version&&version!==boot.version){told=true;note('A new version of eli5 is ready. Tap to update.',()=>location.reload())}
    }catch{}
  })
}
start().catch(()=>{view('home');say(navigator.onLine===false?'You are offline, and eli5 has not been opened on this device before.':'eli5 could not start. Reload the page to try again.')})
