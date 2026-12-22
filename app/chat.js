import {ownKey} from './key.js'
import {review} from './review.js'
import {page,load,store,earlier,parseTranscript} from './history.js'
import {getVoice,decodeClip} from './mouth.js'
import {renderVisual,extractMermaidFlow} from './visuals.js'

const $=s=>document.querySelector(s)
const messages=$('#messages')
const saved=load()

const BRAINS=['demo','claude','gemini','openai','codex']
const BRAIN_LABELS={
  demo:'Demo (No API Key)',
  claude:'Claude',
  gemini:'Gemini',
  openai:'OpenAI / Ollama',
  codex:'Codex CLI'
}
const BRAIN_SHORT={
  demo:'Demo',
  claude:'Claude',
  gemini:'Gemini',
  openai:'OpenAI',
  codex:'Codex'
}

let brain=BRAINS.includes(saved.brain)?saved.brain:'demo'
let speakerName='Meebit #5061'
const sessions={...(saved.sessions||{})}
const meta={
  demo:{available:true,model:'Built-in demo brain',web:false,efforts:[],effort:''},
  claude:{available:false,hasApiKey:false,model:'claude-sonnet-4-5',web:false,efforts:[],effort:''},
  gemini:{available:false,hasApiKey:false,model:'gemini-2.5-flash',web:true,efforts:['low','medium','high'],effort:'low'},
  openai:{available:false,hasApiKey:false,model:'gpt-4o-mini',baseUrl:'https://api.openai.com/v1',web:false,efforts:[],effort:''},
  codex:{available:false,model:'Codex CLI',bin:'',web:false,efforts:[],effort:''}
}
const needsContext={demo:!!saved.restoreContext,claude:!!saved.restoreContext,gemini:!!saved.restoreContext,openai:!!saved.restoreContext,codex:!!saved.restoreContext}
let connecting=null,active=null,connected=false,reviewing=false,stepLabel='',onChange=null,effortPinned=false
let activeSetupTab='claude'

export function setSpeakerName(name){
  if(name)speakerName=String(name)
}

function save(){
  saved.sessions={...sessions}
  saved.brain=brain
  saved.restoreContext=BRAINS.some(k=>needsContext[k])
  saved.draft=$('#prompt')?.value||''
  if(!store(saved)&&$('#model'))$('#model').textContent='Chat is in memory only. Browser storage unavailable.'
}

function request(path,data,signal){
  return fetch('/brain/'+path,{
    method:'POST',
    headers:{'Content-Type':'application/json','X-Meebit':'stage',...(ownKey()?{'X-Elliot-Key':ownKey()}:{})},
    body:JSON.stringify(data),
    signal,
    keepalive:path==='detach'
  })
}

export function activeBrain(){return brain}
export function brainLabel(id=brain){return BRAIN_LABELS[id]||id}
export function usingCodex(){return true}
export function muted(){return $('#sound')?.getAttribute('aria-pressed')==='true'}
export function isReviewing(){return reviewing}
export function currentStep(){return stepLabel}

export function openSetupDialog(tab=null){
  // The course never shows the owner's settings; learners have their own window.
  if(document.body.classList.contains('learn'))return
  if(tab&&['claude','gemini','openai','codex'].includes(tab))selectSetupTab(tab)
  const dlg=$('#setupDialog')
  if(dlg&&!dlg.open)dlg.showModal()
}

function selectSetupTab(tab){
  activeSetupTab=tab
  document.querySelectorAll('[data-setup-tab]').forEach(btn=>{
    const isSel=btn.dataset.setupTab===tab
    btn.classList.toggle('active',isSel)
    btn.setAttribute('aria-selected',String(isSel))
  })
  document.querySelectorAll('[data-setup-panel]').forEach(panel=>{
    panel.hidden=panel.dataset.setupPanel!==tab
  })
}

export function connection(ok){
  connected=ok
  const el=$('#mode')
  if(!el){onChange?.();return}
  el.dataset.brain=brain
  if(!ok){
    el.textContent='Disconnected'
    el.className=''
  }else if(brain==='demo'){
    el.textContent='Demo · Ready'
    el.className='live demo'
    el.title='Built-in zero-key demo brain'
  }else{
    const m=meta[brain]||{}
    const short=BRAIN_SHORT[brain]||brain
    const ready=!!sessions[brain]
    const configured=m.available!==false
    el.textContent=ready
      ? `${short} · Ready`
      : connecting
        ? `Connecting ${short}…`
        : configured
          ? `${short} · Ready`
          : `${short} · Setup needed`
    el.className=(ready||configured)?`live ${brain}`:''
    el.title=m.model||BRAIN_LABELS[brain]||brain
  }
  onChange?.()
}

function setPill(el,text,ok){
  if(!el)return
  el.textContent=text
  el.className='pill '+(ok?'ok':'warn')
}

function setDot(id,ok){
  const el=$(id)
  if(el)el.classList.toggle('ok',!!ok)
}

export function updateBrainStatus(info){
  if(!info||typeof info!=='object')return
  for(const k of BRAINS){
    if(info[k]&&typeof info[k]==='object'){
      meta[k]={...meta[k],...info[k]}
    }
  }
  const c=meta.claude
  const claudeBadge=c.available
    ?(c.transport==='cli'?'Claude Code CLI (signed in)':(c.model||'API configured'))
    :'Not configured'
  setPill($('#claudeStatus'),claudeBadge,c.available)
  setDot('#claudeTabDot',c.available)
  const claudeDetail=$('#claudeCliDetail')
  if(claudeDetail){
    claudeDetail.textContent=c.hasApiKey
      ?`Using Anthropic API (${c.model||'claude-sonnet-4-5'})${c.hasCli?' · Claude Code CLI also detected.':''}`
      :c.hasCli
        ?`Signed-in Claude Code CLI detected (${c.binary||'claude'}) — works with zero API key! Optional API key below.`
        :'Sign into Claude Code CLI (`claude`) for zero-key voice chat, or add an Anthropic API key below.'
  }
  if($('#anthropicModel')&&!$('#anthropicModel').value&&c.model&&c.model!=='Claude Code CLI')$('#anthropicModel').placeholder=c.model

  const g=meta.gemini
  setPill($('#geminiStatus'),g.available?(g.model||'Configured'):'Not configured',g.available)
  setDot('#geminiTabDot',g.available)
  if($('#geminiModel')&&!$('#geminiModel').value&&g.model)$('#geminiModel').placeholder=g.model

  const o=meta.openai
  const oLabel=o.available?(/localhost|127\.0\.0\.1/.test(o.baseUrl||'')?'Local Ollama/API':'Configured'):'Not configured'
  setPill($('#openaiStatus'),oLabel,o.available)
  setDot('#openaiTabDot',o.available)
  if($('#openaiBaseUrl')&&!$('#openaiBaseUrl').value&&o.baseUrl)$('#openaiBaseUrl').value=o.baseUrl
  if($('#openaiModel')&&!$('#openaiModel').value&&o.model)$('#openaiModel').placeholder=o.model

  const x=meta.codex
  setPill($('#codexStatus'),x.available?'Detected':'Not installed',x.available)
  setDot('#codexTabDot',x.available)
  const codexDetail=$('#codexDetail')
  if(codexDetail){
    const codexPath=x.bin||x.path||''
    codexDetail.textContent=x.available
      ? `Codex CLI detected${codexPath?' at '+codexPath:''}. Select "Codex CLI" in the brain selector below.`
      : 'Codex CLI was not found in PATH, CODEX_BIN, or ~/.local/bin/codex. Install Codex CLI or use Claude, Gemini, or OpenAI / Ollama.'
  }
  syncModelPanel(brain)
  connection(connected)
}

// Keep HTML inert, including content returned from webpages and tools.
function richText(words,text,sources){
  let pos=0
  for(const match of text.matchAll(/\[([^\]\n]+)\]\((https:\/\/[^\s)]+)\)|\*\*([^*\n]+)\*\*|`([^`\n]+)`/g)){
    words.append(text.slice(pos,match.index))
    const [,label,url,bold,code]=match
    if(url){
      const source=sources.find(s=>s.url===url)
      if(source)words.append(link(source.url,label))
      else words.append(match[0])
    }else words.append(Object.assign(document.createElement(bold?'b':'code'),{textContent:bold||code}))
    pos=match.index+match[0].length
  }
  words.append(text.slice(pos))
}

function link(url,text){
  const a=document.createElement('a')
  a.textContent=text
  a.href=url
  a.target='_blank'
  a.rel='noopener noreferrer'
  return a
}

function render({who,text,reply}){
  if(!text)return
  $('#empty').hidden=true
  const block=document.createElement('article')
  if(reply?.brain)block.dataset.brain=reply.brain
  const head=document.createElement('strong')
  const isAssistant=who!=='You'&&who!=='Connection'&&who!=='Watcher'
  const tag=isAssistant&&reply?.brain?` · ${BRAIN_SHORT[reply.brain]||reply.brain}`:''
  head.textContent=who+tag+(reply?.searched?' · Web search':'')
  const words=document.createElement('div')
  const sources=(reply?.sources||[]).filter(s=>typeof s.url==='string'&&s.url.startsWith('https://'))
  if(reply)richText(words,text,sources)
  else words.textContent=text
  block.append(head,words)
  const visNode=renderVisual(reply?.visual)
  if(visNode)block.append(visNode)
  if(sources.length){
    const links=document.createElement('div')
    links.className='sources'
    for(const s of sources){
      const a=link(s.url,s.title)
      a.prepend(Object.assign(document.createElement('small'),{textContent:a.hostname}))
      links.append(a)
    }
    block.append(links)
  }
  messages.append(block)
  messages.scrollTop=messages.scrollHeight
}

let wsCount=0
function setWorkspaceOpen(open){
  document.body.classList.toggle('workspace-open',open)
  const panel=$('#workspacePanel'),btn=$('#workspaceBtn')
  if(panel)panel.hidden=!open
  if(btn)btn.setAttribute('aria-pressed',String(open))
  requestAnimationFrame(()=>window.dispatchEvent(new Event('resize')))
}
$('#workspaceBtn')?.addEventListener('click',()=>setWorkspaceOpen(!document.body.classList.contains('workspace-open')))
$('#workspaceClose')?.addEventListener('click',()=>setWorkspaceOpen(false))
$('#workspaceClear')?.addEventListener('click',()=>{
  const stream=$('#workspaceStream')
  if(!stream)return
  stream.querySelectorAll('.wsCard').forEach(n=>n.remove())
  const empty=$('#workspaceEmpty')
  if(empty)empty.hidden=false
  wsCount=0
  if($('#workspaceCount'))$('#workspaceCount').textContent='0'
})

function renderWorkspace(row){
  if(row.who==='You'||row.who==='Connection'||row.who==='Watcher')return
  const stream=$('#workspaceStream')
  if(!stream)return
  const empty=$('#workspaceEmpty')
  if(empty)empty.hidden=true
  const card=document.createElement('article')
  card.className='wsCard'
  const head=document.createElement('div')
  head.className='wsCardHead'
  const bLabel=row.reply?.brain?(BRAIN_SHORT[row.reply.brain]||row.reply.brain).toUpperCase():speakerName.toUpperCase()
  const titleEl=document.createElement('strong')
  titleEl.textContent=bLabel
  const timeEl=document.createElement('span')
  timeEl.textContent=new Date().toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})
  head.append(titleEl,timeEl)
  const body=document.createElement('div')
  body.className='wsCardBody'
  const sources=(row.reply?.sources||[]).filter(s=>typeof s.url==='string'&&s.url.startsWith('https://'))
  if(row.reply)richText(body,row.text,sources)
  else body.textContent=row.text
  card.append(head,body)
  const visNode=renderVisual(row.reply?.visual)
  if(visNode)card.append(visNode)
  if(sources.length){
    const links=document.createElement('div')
    links.className='wsSources'
    for(const s of sources)links.append(link(s.url,s.title))
    card.append(links)
  }
  stream.append(card)
  stream.scrollTop=stream.scrollHeight
  wsCount++
  if($('#workspaceCount'))$('#workspaceCount').textContent=String(wsCount)
}

function count(){
  const n=saved.rows.filter(r=>r.who==='You').length
  if(n)$('#chat').dataset.count=String(n)
  else delete $('#chat').dataset.count
}

export function message(who,text,reply){
  const row={who,text,reply:reply?{brain:reply.brain,searched:reply.searched,sources:reply.sources,visual:reply.visual}:null}
  saved.rows.push(row)
  render(row);renderWorkspace(row);count();save()
  if(who!=='Connection'&&who!=='Watcher'){
    const owner=reply?.brain||brain
    for(const k of BRAINS){
      if(owner!==k)needsContext[k]=true
    }
  }
  if((reply||who==='Watcher')&&!$('#history').open)$('#chat').classList.add('unread')
}

export function cancel(){
  active?.abort()
  active=null
  reviewing=false
  stepLabel=''
  document.body.classList.remove('thinking')
  $('#thinkingLabel').textContent=''
  onChange?.()
}

function syncModelPanel(target=brain){
  const m=meta[target]||{}
  const label=BRAIN_LABELS[target]||target
  const parts=[label,m.model||'',m.web?'Web search enabled':'','Shared history'].filter(Boolean)
  if($('#model'))$('#model').textContent=parts.join(' · ')
  const depth=$('#effort')
  if(!depth)return
  const previous=depth.value
  depth.replaceChildren()
  for(const e of m.efforts||[])depth.add(new Option(e==='xhigh'?'Extra high':e[0].toUpperCase()+e.slice(1),e))
  depth.value=m.efforts?.includes(previous)?previous:(m.effort||m.efforts?.[0]||'')
  if($('#depth'))$('#depth').hidden=!depth.options.length
}

function connect(target=brain,resumeId=sessions[target]){
  if(connecting)return connecting
  connecting=(async()=>{
    const r=await request('open',{brain:target,session:sessions[target],resume:resumeId,page})
    const result=await r.json()
    if(!r.ok)throw new Error(result.error||'Could not connect to '+(BRAIN_LABELS[target]||target)+'.')
    sessions[target]=result.session
    meta[target]={
      ...meta[target],
      available:true,
      model:result.model||meta[target].model,
      web:result.webSearch==='live',
      efforts:result.efforts||meta[target].efforts,
      effort:result.effort||meta[target].effort
    }
    if(!result.resumed&&saved.rows.length)needsContext[target]=true
    save()
    if(target===brain)syncModelPanel(target)
  })().finally(()=>{connecting=null;connection(connected)})
  connection(connected)
  return connecting
}

export function resetBrainSessions(){
  for(const k of Object.keys(sessions)){
    if(sessions[k])request('close',{brain:k,session:sessions[k]}).catch(()=>{})
    delete sessions[k]
  }
  if(saved.rows.length){for(const k of BRAINS)needsContext[k]=true}
  save()
  connect(brain,null).catch(()=>{})
}

export async function ask(input,state,progress,onMemory,onProject,onTutor){
  const target=brain
  const short=BRAIN_SHORT[target]||target
  const controller=new AbortController()
  active=controller
  reviewing=false
  stepLabel=`${short} is thinking…`
  $('#thinkingLabel').textContent=short
  document.body.classList.add('thinking')
  onChange?.()
  const previous=earlier(saved.rows,speakerName)
  message('You',input)
  try{
    if(!sessions[target])await connect(target)
    if(controller.signal.aborted)return
    const submit=()=>request('turn',{
      brain:target,
      session:sessions[target],
      input,
      state:{...state,voice:getVoice(),muted:muted(),effort:$('#effort')?.value||'',effortPinned,previous:needsContext[target]?previous:undefined},
      interactive:true
    },controller.signal)
    let response=await submit()
    if(response.status===409&&(await response.clone().json()).expired){
      progress(`Reconnecting ${short}…`)
      sessions[target]=null
      await connect(target,null)
      if(controller.signal.aborted)return
      response=await submit()
    }
    if(!response.ok)throw new Error((await response.json().catch(()=>({}))).error||`${BRAIN_LABELS[target]||target} unavailable.`)
    let rest='', preloadedVoice=null
    const decoder=new TextDecoder()
    const reader=response.body.getReader()
    for(;;){
      const {done,value}=await reader.read()
      if(done)break
      const chunk=decoder.decode(value,{stream:true})
      const parts=(rest+chunk).split('\n')
      rest=parts.pop()
      for(const one of parts){
        if(!one)continue
        const event=JSON.parse(one)
        if(event.needAccess)dispatchEvent(new Event('needaccess'))
        if(event.error)throw Error(event.error)
        if(event.memory)onMemory?.(event.memory)
        if(event.project)onProject?.(event.project)
        if(event.tutor)onTutor?.(event.tutor)
        if(event.streamLine){
          progress('“'+event.streamLine+'”')
        }
        if(event.earlyVoice?.audio){
          preloadedVoice={
            text:event.earlyVoice.text,
            decoded:decodeClip(event.earlyVoice.audio,event.earlyVoice.mouthCues||event.earlyVoice.cues).catch(()=>null)
          }
        }
        if(event.progress){
          stepLabel=event.progress
          $('#thinkingLabel').textContent=`${short} · `+event.progress.replace(/…$/,'')
          progress(event.progress)
          onChange?.()
        }
        if(event.review){
          reviewing=true
          progress('Waiting for your approval…')
          onChange?.()
          const decision=await review(event.review,controller.signal)
          reviewing=false
          onChange?.()
          if(controller.signal.aborted)return
          const result=await request('review',{brain:target,session:sessions[target],...decision},controller.signal)
          if(!result.ok)throw Error('This request has expired. Try again.')
          progress('Continuing…')
        }
        if(event.reply){
          const reply=event.reply
          if(!reply.visual&&reply.answer){
            const fallback=extractMermaidFlow(reply.answer)
            if(fallback)reply.visual=fallback
          }
          if(preloadedVoice)reply.preloadedVoice=preloadedVoice
          needsContext[target]=reply.needsContext===true
          message(speakerName,reply.answer||reply.line||reply.moves.join(' → '),reply)
          return reply
        }
      }
    }
    throw Error('Connection interrupted. Try again.')
  }catch(e){
    if(!controller.signal.aborted){
      message('Connection',e.message)
      if(target!=='demo'&&/API_KEY|api key|not configured|not installed|missing/i.test(e.message)){
        openSetupDialog(target)
      }
    }
    controller.abort()
    throw e
  }finally{
    if(active===controller){
      active=null;reviewing=false;stepLabel=''
      document.body.classList.remove('thinking')
      $('#thinkingLabel').textContent=''
      onChange?.()
    }
  }
}

export function selectBrain(nextBrain,{silent=false}={}){
  if(!BRAINS.includes(nextBrain))return
  brain=nextBrain
  if($('#engine'))$('#engine').value=brain
  document.body.dataset.brain=brain
  save()
  syncModelPanel(brain)
  connection(connected)
  const promptEl=$('#prompt')
  if(promptEl){
    promptEl.maxLength=6000
    if(!document.body.classList.contains('learn'))promptEl.placeholder=`Ask ${speakerName} (${BRAIN_SHORT[brain]||brain})…`
  }
  if(!silent&&saved.rows.length)needsContext[brain]=true
}

// A new learner on this device starts without the previous person's conversation.
export function forgetChat(){
  saved.rows=[]
  for(const k of BRAINS){needsContext[k]=false;delete sessions[k]}
  messages.querySelectorAll('article').forEach(el=>el.remove())
  count();store({rows:[],sessions:{},brain})
}

export function initChat(stop,notice,{onStateChange,defaultBrain=null,brains=null}={}){
  onChange=onStateChange
  for(const row of saved.rows)render(row)
  count()
  $('#prompt').value=saved.draft||''
  $('#prompt').addEventListener('input',save)

  if(brains)updateBrainStatus(brains)
  const initialBrain=BRAINS.includes(defaultBrain)?defaultBrain:(BRAINS.includes(saved.brain)?saved.brain:'demo')
  selectBrain(initialBrain,{silent:true})
  if($('#effort'))$('#effort').onchange=()=>{effortPinned=true}

  $('#recover').onclick=()=>{
    try{
      if(saved.rows.length||active)return
      const {messages:rows,draft}=parseTranscript($('#prior').value,speakerName)
      if(draft&&$('#prompt').value)throw Error('Save your current draft before restoring another one.')
      if(draft)$('#prompt').value=draft
      $('#prior').value=''
      $('#restore').open=false
      saved.rows=rows
      for(const k of BRAINS)needsContext[k]=true
      for(const row of rows)render(row)
      count();save()
      $('#history').close()
      notice(draft?'Conversation restored. Your last message is a draft.':'Conversation restored in Chat.')
    }catch(e){$('#restoreError').textContent=e.message}
  }

  $('#chat').onclick=()=>{
    $('#history').showModal()
    $('#chat').classList.remove('unread')
    messages.scrollTop=messages.scrollHeight
  }
  $('#dismiss').onclick=()=>$('#history').close()
  $('#history').onclick=e=>{if(e.target===$('#history'))$('#history').close()}

  $('#setupBtn')?.addEventListener('click',()=>openSetupDialog(brain==='demo'?'claude':brain))
  $('#openSetupBtn')?.addEventListener('click',()=>{$('#history').close();openSetupDialog(brain==='demo'?'claude':brain)})
  $('#setupDismiss')?.addEventListener('click',()=>$('#setupDialog').close())
  $('#setupDialog')?.addEventListener('click',e=>{if(e.target===$('#setupDialog'))$('#setupDialog').close()})
  document.querySelectorAll('[data-setup-tab]').forEach(btn=>{
    btn.addEventListener('click',()=>selectSetupTab(btn.dataset.setupTab))
  })
  $('#ollamaPresetBtn')?.addEventListener('click',()=>{
    $('#openaiBaseUrl').value='http://127.0.0.1:11434/v1'
    if(!$('#openaiModel').value)$('#openaiModel').value='llama3.2'
    $('#setupNotice').textContent='Filled local Ollama defaults. Click Save settings to connect.'
  })
  document.querySelectorAll('[data-clear-key]').forEach(btn=>{
    btn.addEventListener('click',async()=>{
      const field=btn.dataset.clearKey
      $('#setupNotice').textContent='Clearing key…'
      try{
        const r=await fetch('/setup',{
          method:'POST',
          headers:{'Content-Type':'application/json','X-Meebit':'stage'},
          body:JSON.stringify({[field]:''})
        })
        const data=await r.json().catch(()=>({}))
        if(!r.ok)throw Error(data.error||'Could not clear key.')
        if($('#'+field))$('#'+field).value=''
        if(data.brains)updateBrainStatus(data.brains)
        for(const k of BRAINS)delete sessions[k]
        $('#setupNotice').textContent='Saved key cleared.'
      }catch(e){
        $('#setupNotice').textContent=e.message
      }
    })
  })
  $('#setupForm')?.addEventListener('submit',async e=>{
    e.preventDefault()
    const payload={}
    const aKey=$('#anthropicApiKey').value.trim()
    const aModel=$('#anthropicModel').value.trim()
    const gKey=$('#geminiApiKey').value.trim()
    const gModel=$('#geminiModel').value.trim()
    const oKey=$('#openaiApiKey').value.trim()
    const oBase=$('#openaiBaseUrl').value.trim()
    const oModel=$('#openaiModel').value.trim()
    if(aKey)payload.anthropicApiKey=aKey
    if(aModel)payload.anthropicModel=aModel
    if(gKey)payload.geminiApiKey=gKey
    if(gModel)payload.geminiModel=gModel
    if(oKey)payload.openaiApiKey=oKey
    if(oBase)payload.openaiBaseUrl=oBase
    if(oModel)payload.openaiModel=oModel
    $('#setupNotice').textContent='Saving settings…'
    try{
      const r=await fetch('/setup',{
        method:'POST',
        headers:{'Content-Type':'application/json','X-Meebit':'stage'},
        body:JSON.stringify(payload)
      })
      const data=await r.json().catch(()=>({}))
      if(!r.ok)throw Error(data.error||'Could not save settings.')
      $('#anthropicApiKey').value=''
      $('#geminiApiKey').value=''
      $('#openaiApiKey').value=''
      if(data.brains)updateBrainStatus(data.brains)
      for(const k of BRAINS)delete sessions[k]
      const targetTab=activeSetupTab
      if(data.brains?.[targetTab]?.available&&(brain==='demo'||brain===targetTab)){
        selectBrain(targetTab)
        await connect(targetTab,null).catch(()=>{})
        notice(`${BRAIN_LABELS[targetTab]} is ready!`)
      }else if(brain!=='demo'&&data.brains?.[brain]?.available){
        await connect(brain,null).catch(()=>{})
      }
      $('#setupNotice').textContent='Settings saved locally.'
    }catch(err){
      $('#setupNotice').textContent=err.message
    }
  })

  $('#clear').onclick=async()=>{
    if(connecting)return
    stop()
    saved.rows=[]
    for(const k of BRAINS)needsContext[k]=false
    for(const k of Object.keys(sessions)){
      if(sessions[k])request('close',{brain:k,session:sessions[k]}).catch(()=>{})
      delete sessions[k]
    }
    $('#prompt').value=''
    $('#prior').value=''
    $('#restoreError').textContent=''
    messages.querySelectorAll('article').forEach(el=>el.remove())
    $('#empty').hidden=false
    count();store({rows:[],sessions:{},brain})
    $('#chat').classList.remove('unread')
    $('#history').close()
    notice('Starting a fresh chat…')
    try{await connect(brain,null);notice(`New ${BRAIN_LABELS[brain]} chat ready.`)}
    catch(e){connection(connected);notice(e.message)}
  }

  $('#engine').onchange=async()=>{
    stop()
    const next=$('#engine').value
    selectBrain(next)
    notice(`Switched to ${BRAIN_LABELS[brain]}.`)
    if(!sessions[brain]){
      connect(brain).catch(e=>{
        notice(e.message)
        if(brain!=='demo')openSetupDialog(brain)
      })
    }
  }

  $('#sound').onclick=()=>{
    const off=!muted()
    $('#sound').setAttribute('aria-pressed',String(off))
    $('#sound').textContent=off?'Voice off':'Voice on'
    if(off&&document.body.classList.contains('speaking'))stop()
  }

  window.addEventListener('pagehide',e=>{
    save()
    if(!e.persisted){
      for(const [b,id] of Object.entries(sessions)){
        if(id)request('detach',{brain:b,session:id,page}).catch(()=>{})
      }
    }
  })

  connect(brain,sessions[brain]).catch(e=>notice(e.message))
}
