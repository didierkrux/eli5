import * as T from './vendor/three/build/three.module.min.js'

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

// Eli's voice plays through one ordinary audio player, not the Web Audio engine.
// On iPhone, a player that has been started once by a tap may be started again by the page at any time,
// also after the microphone was used; a Web Audio output may not, which left Eli silent until the next tap.
let player=null, unlocked=false, muted=false, rate=1, micOpen=false
const session=typeof navigator!=='undefined'?navigator.audioSession:null
const pauseFor=ms=>new Promise(r=>setTimeout(r,ms))
// A moment of silence, to start the player with.
const SILENCE='data:audio/wav;base64,UklGRkQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YSAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'

export const isMuted=()=>muted
export function setMuted(on){muted=on;if(player)player.muted=on}
// How fast Eli talks. The player keeps the voice at the same pitch.
export function setRate(r){rate=Math.min(2,Math.max(.5,Number(r)||1));if(player&&!player.paused)player.playbackRate=rate}

// eli5 is a plain player (full loudspeaker quality at the media volume, audible with the silent switch on),
// except for the few seconds in which it listens. Nothing is spoken while the microphone is open.
function setSession(){
  const kind=micOpen?'play-and-record':'playback'
  if(session&&session.type!==kind)try{session.type=kind}catch{}
}
export function microphoneOpening(){micOpen=true;player?.pause();setSession()}
export function microphoneClosed(){micOpen=false;setSession()}

// Browsers only let a page make sound after a tap. This starts the player once, inside that tap; afterwards canPlay() is true.
// Called without a tap it finds out whether the browser allows sound anyway (it does for sites people use a lot, and installed apps on some devices).
export function unlock(){
  setSession()
  if(unlocked||typeof Audio==='undefined')return Promise.resolve()
  if(!player){player=new Audio();player.preload='auto';player.setAttribute('playsinline','');player.muted=muted}
  const mine=player
  if(!mine.src.startsWith('data:'))mine.src=SILENCE
  // Every tap tries again: an earlier try may have come too early to count as a tap.
  const tried=mine.play().then(()=>{unlocked=true;if(mine.src.startsWith('data:'))mine.pause()},()=>{})
  return Promise.race([tried,pauseFor(900)])
}
export const canPlay=()=>unlocked

// Fetches one spoken line. Null when there is no sound to play; the caption is then shown for as long as it takes to read.
export async function loadClip(url,signal){
  try{
    const r=await fetch(url,{signal,cache:'no-store'})
    if(!r.ok)return null
    const {audio:encoded,mouthCues}=await r.json()
    const bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))
    // How long the line is, read from the recording itself (bytes per second are in its header).
    const perSecond=new DataView(bytes.buffer).getUint32(28,true)
    const duration=perSecond>0?Math.max(.2,(bytes.length-44)/perSecond):0
    if(!duration)return null
    return {url:URL.createObjectURL(new Blob([bytes],{type:'audio/wav'})),duration,mouthCues:mouthCues||[]}
  }catch{return null}
}

// What the stage needs to move the mouth: cue() while speaking, null when done.
export async function playable(clip,text){
  if(!clip||!unlocked||!player){
    const seconds=Math.max(1.8,text.split(/\s+/).length/2.9)/rate
    const play=()=>{
      const from=performance.now();let stopped=false
      return {silent:true,cue:()=>stopped||performance.now()-from>seconds*1000?null:'X',stop(){stopped=true}}
    }
    play.duration=seconds
    return play
  }
  const play=()=>{
    const mine=player
    let stopped=false, over=false, clock=-1, moved=performance.now()
    setSession()
    mine.src=clip.url;mine.muted=muted;mine.playbackRate=rate
    // The device refused to play: the page says so, and the lesson waits for a tap instead of running on in silence.
    mine.play().then(()=>{mine.playbackRate=rate},e=>{if(!stopped){over=true;if(e?.name==='NotAllowedError')unlocked=false}})
    return {
      cue(){
        if(stopped||over||mine.src!==clip.url)return null
        const t=mine.currentTime
        if(mine.ended||t>clip.duration+.05)return null
        // If the phone cuts the sound (a call, a system question), move on instead of waiting for ever.
        if(t!==clock){clock=t;moved=performance.now()}
        else if(performance.now()-moved>3000){over=true;return null}
        else if(mine.paused&&performance.now()-moved>400)mine.play().catch(()=>{})
        return clip.mouthCues.find(c=>c.start<=t&&t<c.end)?.value||'X'
      },
      stop(){if(stopped)return;stopped=true;if(mine.src===clip.url)mine.pause()}
    }
  }
  play.duration=clip.duration/rate
  return play
}
