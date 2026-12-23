// Tap to talk: records from one tap to the next (or for 30 seconds), then sends the clip to be turned into text.
import {microphoneClosed,microphoneOpening} from './mouth.js'

const MAX=Math.floor(30000/32)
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
  let stream=null, ctx=null, node=null, held=false, state='off', frames=[], opening=null, level=0, turn=0
  const set=next=>{state=next;document.body.dataset.mic=next;onState(next)}

  // The microphone is only ever open while Eli listens. The moment it closes, the device goes back to being a plain player,
  // so that the answer is never spoken in "phone call" mode.
  function close(){
    turn++;held=false
    const was=!!(stream||ctx)
    if(node)node.port.onmessage=null
    stream?.getTracks().forEach(t=>{t.onended=null;t.stop()});ctx?.close().catch(()=>{})
    stream=ctx=node=null;frames=[];level=0
    document.body.style.setProperty('--loud',0)
    if(was)microphoneClosed()
    if(state!=='sending')set('off')
  }

  async function open(mine){
    if(!navigator.mediaDevices?.getUserMedia||!window.AudioWorkletNode)throw new Error('This browser cannot use the microphone here. Type your question instead.')
    set('opening')
    microphoneOpening()
    ctx=new AudioContext();ctx.resume().catch(()=>{})
    let device
    try{device=await navigator.mediaDevices.getUserMedia({video:false,audio:{channelCount:1,echoCancellation:true,noiseSuppression:true,autoGainControl:false}})}
    catch(e){throw new Error(whyNot(e))}
    // Called off while the device was asking: let go of the microphone again.
    if(mine!==turn){device.getTracks().forEach(t=>t.stop());throw new Error('')}
    stream=device
    // On iPhone, the permission question can stop the audio engine for good. A new one may start now.
    if(ctx.state!=='running'){
      await Promise.race([ctx.resume().catch(()=>{}),new Promise(r=>setTimeout(r,700))])
      if(mine!==turn)throw new Error('')
      if(ctx.state!=='running'){ctx.close().catch(()=>{});ctx=new AudioContext();ctx.resume().catch(()=>{})}
    }
    // A call, Siri or another app can take the microphone away.
    stream.getAudioTracks()[0].onended=()=>{if(mine===turn){close();onProblem('The microphone was interrupted. Tap it to try again.')}}
    await ctx.audioWorklet.addModule('/capture.js')
    if(mine!==turn)throw new Error('')
    node=new AudioWorkletNode(ctx,'eli5-mic',{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[1]})
    node.port.onmessage=e=>heard(e.data)
    ctx.createMediaStreamSource(stream).connect(node);node.connect(ctx.destination)
    node.port.postMessage(true)
  }
  function heard(block){
    if(state!=='hearing')return
    let sum=0
    for(const s of block)sum+=s*s
    level=Math.max(Math.sqrt(sum/block.length)/32768,level*.8)
    document.body.style.setProperty('--loud',Math.min(1,Math.sqrt(level*7)).toFixed(2))
    frames.push(block)
    if(frames.length>=MAX)release()
  }
  async function press(){
    if(held||state!=='off')return
    held=true
    const mine=++turn
    try{opening=open(mine);await opening}
    catch(e){if(mine===turn){close();if(e.message)onProblem(e.message)}return}
    finally{opening=null}
    if(mine!==turn)return
    frames=[];set('hearing')
  }
  // Stops listening and sends what was said. The microphone is closed before anything else happens.
  async function release(){
    if(state!=='hearing')return cancel()
    const clip=new Int16Array(frames.length*512)
    frames.forEach((f,i)=>clip.set(f,i*512))
    set('sending');close()
    if(clip.length<6400){set('off');return onProblem(clip.length?'That was very short. Tap the microphone, ask, then tap it again.':'No sound came in. Tap the microphone and try again.')}
    try{
      const r=await fetch('/hear',{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:clip})
      const data=await r.json().catch(()=>({}))
      set('off')
      if(!r.ok)return onProblem(data.error||'I couldn’t hear that. Try again.')
      if(!/[\p{L}\p{N}]/u.test(data.text||''))return onProblem('I didn’t catch that. Try again.')
      onText(data.text)
    }catch{set('off');onProblem(navigator.onLine===false?'You are offline. Try again when you are connected.':'Could not connect. Try again.')}
  }
  // Gives up without sending: leaving the page, switching apps, or asking another way.
  function cancel(){if(state==='opening'||state==='hearing')close()}
  addEventListener('pagehide',cancel)
  document.addEventListener('visibilitychange',()=>{if(document.hidden)cancel()})
  set('off')
  return {press,release,cancel,get state(){return state}}
}
