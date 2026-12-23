// Tap to talk: records from one tap to the next (or for 30 seconds), then sends the clip to be turned into text.
import {microphoneOpened,microphoneOpening} from './mouth.js'

const PREROLL=10, MAX=Math.floor(30000/32), TAIL_MS=250
// Where to allow the microphone again differs by device, so the message says where to look.
const apple=()=>/iPhone|iPad|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1)
const installed=()=>navigator.standalone===true||matchMedia('(display-mode: standalone)').matches
function whyNot(e){
  if(e?.name==='NotFoundError'||e?.name==='OverconstrainedError')return 'No microphone found. Type your question instead.'
  if(e?.name==='NotReadableError'||e?.name==='AbortError')return 'The microphone is busy in another app. Close it there, then try again.'
  if(apple())return installed()?'The microphone is off for eli5. Close the app fully and open it again, then choose Allow. You can always type instead.'
    :'The microphone is off for this site. In the address bar, open the page menu, then Website Settings, and allow the microphone. You can always type instead.'
  return 'The microphone is blocked for this site. Allow it from the lock icon next to the address, then try again. You can always type instead.'
}
export function createMic({onState,onText,onProblem}){
  let stream=null, ctx=null, node=null, held=false, state='off', frames=[], opening=null, level=0, idle=null
  const set=next=>{state=next;document.body.dataset.mic=next;onState(next)}

  function close(){
    clearTimeout(idle)
    if(node)node.port.onmessage=null
    stream?.getTracks().forEach(t=>t.stop());ctx?.close().catch(()=>{})
    stream=ctx=node=null;frames=[]
    if(state!=='sending')set('off')
  }
  // The microphone stays ready for a minute after the last question, then its light goes out.
  function rest(){clearTimeout(idle);idle=setTimeout(close,60000)}

  async function open(){
    if(!navigator.mediaDevices?.getUserMedia||!window.AudioWorkletNode)throw new Error('This browser cannot use the microphone here. Type your question instead.')
    set('opening')
    microphoneOpening()
    ctx=new AudioContext();ctx.resume().catch(()=>{})
    let device
    try{device=await navigator.mediaDevices.getUserMedia({video:false,audio:{channelCount:1,echoCancellation:true,noiseSuppression:true,autoGainControl:false}})}
    catch(e){throw new Error(whyNot(e))}
    stream=device
    // On iPhone, the permission question can stop the audio engine for good. A new one may start now.
    if(navigator.audioSession&&ctx.state!=='running'){
      await Promise.race([ctx.resume().catch(()=>{}),new Promise(r=>setTimeout(r,700))])
      if(ctx.state!=='running'){ctx.close().catch(()=>{});ctx=new AudioContext();ctx.resume().catch(()=>{})}
    }
    stream.getAudioTracks()[0].onended=close
    await ctx.audioWorklet.addModule('/capture.js')
    node=new AudioWorkletNode(ctx,'eli5-mic',{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[1]})
    node.port.onmessage=e=>heard(e.data)
    ctx.createMediaStreamSource(stream).connect(node);node.connect(ctx.destination)
    node.port.postMessage(true)
    microphoneOpened()
  }
  function heard(block){
    if(state!=='ready'&&state!=='hearing')return
    let sum=0
    for(const s of block)sum+=s*s
    level=Math.max(Math.sqrt(sum/block.length)/32768,level*.8)
    document.body.style.setProperty('--loud',state==='hearing'?Math.min(1,Math.sqrt(level*7)).toFixed(2):0)
    frames.push(block)
    if(state==='ready'){if(frames.length>PREROLL)frames.shift()}
    else if(frames.length>=MAX)release()
  }
  async function press(){
    if(held||state==='sending')return
    held=true;clearTimeout(idle)
    try{
      if(!node){opening??=open().finally(()=>{opening=null});await opening}
      else ctx.resume().catch(()=>{})
    }catch(e){held=false;close();onProblem(e.message);return}
    // If the question was called off while the microphone opened, it just stays ready.
    if(!held){set('ready');rest();onProblem('Ready! Tap the microphone, ask your question, then tap it again to send.');return}
    set('hearing')
  }
  async function release(discard=false){
    if(!held)return
    held=false
    if(state!=='hearing')return
    if(discard){frames=[];set('ready');rest();return}
    await new Promise(r=>setTimeout(r,TAIL_MS))   // people let go on their last syllable
    if(state!=='hearing')return
    const clip=new Int16Array(frames.length*512)
    frames.forEach((f,i)=>clip.set(f,i*512));frames=[]
    document.body.style.setProperty('--loud',0)
    if(!clip.length){close();return onProblem('No sound came in. Tap the microphone and try again.')}
    set('sending')
    try{
      const r=await fetch('/hear',{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:clip})
      const data=await r.json().catch(()=>({}))
      set(node?'ready':'off');rest()
      if(!r.ok)return onProblem(data.error||'I couldn’t hear that. Try again.')
      if(!/[\p{L}\p{N}]/u.test(data.text||''))return onProblem('I didn’t catch that. Try again.')
      onText(data.text)
    }catch{set(node?'ready':'off');rest();onProblem('Could not connect. Try again.')}
  }
  addEventListener('pagehide',close)
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&state==='ready')close()})
  set('off')
  return {press,release,get state(){return state}}
}
