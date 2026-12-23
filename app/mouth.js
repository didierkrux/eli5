import * as T from './vendor/three/build/three.module.min.js'
import {stretch} from './stretch.js'

const opennessMap={X:0,A:.08,B:.35,G:.42,C:.65,E:.72,F:.62,H:.58,D:1}
export function cueOpenness(cue){return opennessMap[cue]??0}

// Cut only the opening from the original skin, in exact rest-pose model coordinates.
// Supports both quantized Meshopt GLBs (via uRestMatrix) and uncompressed GLBs,
// and computes rimZ dynamically from the loaded pose JSON (Male ~0.174, Female ~0.199).
// A beard covers the mouth, so there it moves forward to the beard's front, and down to the gap the beard already has.
const DROP=.014
export async function createMouth(model,profileArg,posesPath){
  const profile=profileArg||await (await fetch('/character.json')).json()
  const isHuman=profile.human===true||(profile.human!==false&&(profile.head==='meebits_head_male'||profile.head==='meebits_head_female'))
  if(!isHuman)return ()=>{}
  const poses=await (await fetch(posesPath||`/poses/${profile.id}.json`)).json()
  const skin=model.getObjectByName(profile.head)
  if(!skin?.isSkinnedMesh)throw Error('Missing head mesh for Meebit #'+profile.id)
  const bone=model.getObjectByName('head')
  if(!bone)throw Error('Missing head bone for Meebit #'+profile.id)

  model.updateMatrixWorld(true)
  const headIdx=skin.skeleton?.bones?skin.skeleton.bones.indexOf(bone):-1
  const restMatrix=headIdx>=0
    ? bone.matrixWorld.clone().multiply(skin.skeleton.boneInverses[headIdx]).multiply(skin.bindMatrix)
    : skin.matrixWorld.clone()
  const inverse=bone.matrixWorld.clone().invert()

  let maxZ=-Infinity
  for(const [cue,parts] of Object.entries(poses)){
    if(cue==='A')continue
    for(const p of parts?.MeebitMouth_Interior2||[]){
      if(typeof p[2]==='number'&&p[2]>maxZ)maxZ=p[2]
    }
  }
  const rimZ=Number.isFinite(maxZ)?maxZ-0.001:0.174

  let beard=null
  model.traverse(o=>{if(o.isSkinnedMesh&&/^meebits_jaw_.*(full|big|stubble)/.test(o.name))beard=o})
  const drop=beard?DROP:0

  const opening={value:new T.Vector4(0,0,0,0)}
  const uRestMatrix={value:restMatrix}
  const uRimZ={value:rimZ}
  const skinMaterial=skin.material.clone()
  skinMaterial.customProgramCacheKey=()=>'meebit-mouth-'+profile.id
  skinMaterial.onBeforeCompile=s=>{
    s.uniforms.opening=opening
    s.uniforms.uRestMatrix=uRestMatrix
    s.uniforms.uRimZ=uRimZ
    s.vertexShader='uniform mat4 uRestMatrix;\nvarying vec3 restPoint;\n'+s.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\nrestPoint = (uRestMatrix * vec4(position, 1.0)).xyz;'
    )
    s.fragmentShader='uniform vec4 opening;\nuniform float uRimZ;\nvarying vec3 restPoint;\n'+s.fragmentShader.replace(
      '#include <clipping_planes_fragment>',
      `#include <clipping_planes_fragment>
      if (restPoint.z > uRimZ && restPoint.x > opening.x && restPoint.x < opening.y &&
          restPoint.y > opening.z && restPoint.y < opening.w) discard;`
    )
  }
  skin.material=skinMaterial
  let forward=0
  if(beard){
    const index=beard.skeleton.bones.indexOf(bone)
    const rest=bone.matrixWorld.clone().multiply(beard.skeleton.boneInverses[index]).multiply(beard.bindMatrix)
    // How far the beard's front stands out from the face.
    const p=beard.geometry.attributes.position,v=new T.Vector3();let front=rimZ
    for(let i=0;i<p.count;i++)front=Math.max(front,v.fromBufferAttribute(p,i).applyMatrix4(rest).z)
    forward=front-rimZ
    const hair=beard.material.clone()
    hair.customProgramCacheKey=()=>'meebit-beard-'+profile.id
    hair.onBeforeCompile=s=>{
      s.uniforms.opening=opening;s.uniforms.uRestMatrix={value:rest}
      s.vertexShader='uniform mat4 uRestMatrix;\nvarying vec3 restPoint;\n'+s.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nrestPoint = (uRestMatrix * vec4(position, 1.0)).xyz;')
      s.fragmentShader='uniform vec4 opening;\nvarying vec3 restPoint;\n'+s.fragmentShader.replace('#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
        if (restPoint.z > 0.0 && restPoint.x > opening.x && restPoint.x < opening.y && restPoint.y > opening.z && restPoint.y < opening.w) discard;`)
    }
    beard.material=hair
  }

  const shapes={}
  for(const [cue,raw] of Object.entries(poses)){
    if(cue==='A')continue
    const parts=Object.fromEntries(Object.entries(raw).map(([name,points])=>[name,points.map(([x,y,z])=>[x,y-drop,z+forward])]))
    const group=new T.Group()
    for(const [name,points] of Object.entries(parts)){
      const geo=new T.BufferGeometry()
      geo.setAttribute('position',new T.Float32BufferAttribute(points.flat(),3))
      geo.computeVertexNormals();geo.applyMatrix4(inverse)
      const color=name.includes('Teeth')?0xfff5df:name.includes('Tongue')?0xe86270:0x3a101b
      const mesh=new T.Mesh(geo,new T.MeshStandardMaterial({color,side:T.DoubleSide}))
      group.add(mesh)
    }
    const rim=(parts.MeebitMouth_Interior2||[]).filter(p=>p[2]>rimZ+forward)
    if(!rim.length)throw Error('No mouth opening for cue '+cue)
    const xs=rim.map(p=>p[0]),ys=rim.map(p=>p[1])
    const rect=new T.Vector4(Math.min(...xs),Math.max(...xs),Math.min(...ys),Math.max(...ys))
    group.visible=false;bone.add(group)
    shapes[cue]={group,rect}
  }
  let previous
  return function setShape(cue){
    const current=shapes[cue]
    if(previous===current)return
    if(previous)previous.group.visible=false
    if(current){current.group.visible=true;opening.value.copy(current.rect)}
    else opening.value.set(0,0,0,0)
    previous=current
  }
}

let audio=null, gain=null, muted=false, rate=1
// How fast Eli talks. A line that is already playing keeps its speed; the next one uses the new one.
export function setRate(r){rate=Math.min(2,Math.max(.5,Number(r)||1))}
export const isMuted=()=>muted
export function setMuted(on){muted=on;if(gain)gain.gain.value=on?0:1}

// iPhone and Safari: opening the microphone can leave the sound output interrupted, or running but silent.
const session=typeof navigator!=='undefined'?navigator.audioSession:null
let outputStale=false, micOpen=false
// eli5 is a plain player (full loudspeaker quality at the media volume, audible with the silent switch on),
// except for the few seconds in which it listens. Nothing is spoken while the microphone is open.
export function microphoneOpening(){
  micOpen=true
  if(session&&session.type!=='play-and-record')try{session.type='play-and-record'}catch{}
}
// The microphone has just been let go. On iPhone the old sound output is often left interrupted or silent by the recording,
// so a new one takes its place. This usually runs inside the tap that ended the recording, which is when a new output may start;
// otherwise the old one is kept, woken before the next line, and if all else fails the lesson waits for one tap on Play.
export function microphoneClosed(){
  micOpen=false
  if(!session)return
  try{session.type='playback'}catch{}
  if(!audio)return
  if(navigator.userActivation&&!navigator.userActivation.isActive){outputStale=true;return}
  try{
    const old=audio, next=createOutput()
    next.context.resume().catch(()=>{})
    audio=next.context;gain=next.gain;outputStale=false
    // A clip may still be decoding on the old one.
    setTimeout(()=>old.close().catch(()=>{}),5000)
  }catch{outputStale=true}
}
const pauseFor=ms=>new Promise(r=>setTimeout(r,ms))
// Eli waits for the answer to the microphone question: iPhones silence a page while they ask it.
async function microphoneSettled(){
  for(let i=0;i<600&&document.body.dataset.mic==='opening';i++)await pauseFor(100)
}

function createOutput(){
  const context=new AudioContext(), gain=context.createGain()
  gain.gain.value=muted?0:1
  gain.connect(context.destination)
  return {context,gain}
}
// Safari may leave resume() unanswered, so never wait on it for long.
async function wake(context){
  if(context.state!=='running')await Promise.race([context.resume().catch(()=>{}),pauseFor(700)])
}
async function isAlive(context){
  await wake(context)
  if(context.state!=='running')return false
  const before=context.currentTime
  await pauseFor(150)
  return context.currentTime>before
}
// Called before each line, when nothing is playing: makes sure the output really runs, and replaces it if it does not.
async function refreshOutput(){
  if(!session||!audio)return
  await microphoneSettled()
  if(session.type!=='playback'&&!micOpen)try{session.type='playback'}catch{}
  // After a recording the old output can claim to run and still be silent, so a new one is preferred then.
  if(!outputStale&&await isAlive(audio))return
  const next=createOutput()
  if(!await isAlive(next.context)){
    next.context.close().catch(()=>{})
    if(await isAlive(audio))outputStale=false
    return
  }
  const old=audio
  audio=next.context;gain=next.gain;outputStale=false
  // A clip may still be decoding on the old one.
  setTimeout(()=>old.close().catch(()=>{}),5000)
}

export async function unlock(){
  const kind=micOpen?'play-and-record':'playback'
  if(session&&session.type!==kind)try{session.type=kind}catch{}
  if(!audio&&typeof AudioContext!=='undefined'){const output=createOutput();audio=output.context;gain=output.gain}
  if(audio&&audio.state!=='closed')await wake(audio)
  // An output that will not wake inside a tap is replaced inside that tap.
  if(session&&!micOpen&&audio&&audio.state!=='running'&&navigator.userActivation?.isActive){
    const old=audio, next=createOutput()
    next.context.resume().catch(()=>{})
    audio=next.context;gain=next.gain;outputStale=false
    setTimeout(()=>old.close().catch(()=>{}),5000)
    await wake(audio)
  }
}
// Browsers only let a page make sound after the first tap.
export const canPlay=()=>audio?.state==='running'

// Fetches one spoken line. Null when there is no sound to play; the caption is then shown for as long as it takes to read.
export async function loadClip(url,signal){
  try{
    const r=await fetch(url,{signal,cache:'no-store'})
    if(!r.ok||!audio)return null
    const {audio:encoded,mouthCues}=await r.json()
    const bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))
    return {buffer:await audio.decodeAudioData(bytes.buffer),mouthCues:mouthCues||[]}
  }catch{return null}
}

// The same line at another speed, with the voice as high as before. Made once per speed.
function atSpeed(clip,speed){
  if(speed===1)return clip.buffer
  clip.fast??={}
  if(!clip.fast[speed]){
    try{
      const from=clip.buffer, data=stretch(from.getChannelData(0),from.sampleRate,speed)
      const made=audio.createBuffer(1,data.length,from.sampleRate);made.copyToChannel(data,0)
      clip.fast[speed]=made
    }catch{clip.fast[speed]=clip.buffer}
  }
  return clip.fast[speed]
}
// What the stage needs to move the mouth: cue() while speaking, null when done.
export async function playable(clip,text){
  if(clip)await refreshOutput().catch(()=>{})
  // After a call, a lock screen or another app, the sound may only be paused.
  if(clip&&audio&&audio.state!=='running'&&audio.state!=='closed')await wake(audio)
  if(!clip||!canPlay()){
    const seconds=Math.max(1.8,text.split(/\s+/).length/2.9)/rate
    const play=()=>{
      const from=performance.now();let stopped=false
      return {silent:true,cue:()=>stopped||performance.now()-from>seconds*1000?null:'X',stop(){stopped=true}}
    }
    play.duration=seconds
    return play
  }
  const speed=rate, sound=atSpeed(clip,speed)
  const play=()=>{
    const player=audio.createBufferSource(), context=audio, from=context.currentTime+.005
    let stopped=false, clock=-1, moved=performance.now()
    player.buffer=sound;player.connect(gain);player.start(from)
    return {
      cue(){
        const now=context.currentTime, t=(now-from)*speed   // where in the recording, for the mouth
        if(stopped||now-from>sound.duration+.05)return null
        // If the phone cuts the sound (a call, a system question), move on instead of waiting for ever.
        if(now!==clock){clock=now;moved=performance.now()}
        else if(performance.now()-moved>3000)return null
        else if(context.state!=='running')context.resume().catch(()=>{})
        return clip.mouthCues.find(c=>c.start<=t&&t<c.end)?.value||'X'
      },
      stop(){if(stopped)return;stopped=true;try{player.stop();player.disconnect()}catch{}}
    }
  }
  play.duration=sound.duration
  return play
}
