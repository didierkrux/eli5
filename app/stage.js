import {createMouth,cueOpenness,playChime} from './mouth.js'
import * as T from './vendor/three/build/three.module.min.js'
import {GLTFLoader} from './vendor/three/addons/loaders/GLTFLoader.js'
import {MeshoptDecoder} from './vendor/three/addons/libs/meshopt_decoder.module.js'
import {bodyType,buildClips} from './runtime/retarget.js'
import {t} from './i18n.js'
import {places} from './actions.js'

const V=T.Vector3
const axisY=new V(0,1,0), axisX=new V(1,0,0), axisZ=new V(0,0,1)

const BRAIN_DISPLAY={
  demo:{label:'DEMO (NO API KEY)',accent:'#5e6bff'},
  claude:{label:'CLAUDE',accent:'#d97757'},
  gemini:{label:'GEMINI',accent:'#1b76e6'},
  openai:{label:'OPENAI / OLLAMA',accent:'#0d9488'},
  codex:{label:'CODEX CLI',accent:'#1f8a4c'}
}

function isObjectVisible(obj){
  let cur=obj
  while(cur){
    if(!cur.visible)return false
    cur=cur.parent
  }
  return true
}

function computeSkinnedWorldBounds(root){
  root.updateMatrixWorld(true)
  const bounds=new T.Box3()
  const v=new T.Vector3()
  root.traverse(o=>{
    if(!o.isMesh||!isObjectVisible(o))return
    if(o.isSkinnedMesh&&o.skeleton){
      o.skeleton.update()
      o.computeBoundingBox()
    }
    const pos=o.geometry?.getAttribute('position')
    if(!pos)return
    for(let i=0;i<pos.count;i++){
      o.getVertexPosition(i,v)
      v.applyMatrix4(o.matrixWorld)
      bounds.expandByPoint(v)
    }
  })
  return bounds
}

export async function stage(canvas, tap, initialProfile=null, {props=true,framing='room'}={}){
  const renderer=new T.WebGLRenderer({canvas,alpha:true,antialias:true})
  renderer.setPixelRatio(Math.min(2,devicePixelRatio))
  renderer.shadowMap.enabled=true
  renderer.shadowMap.type=T.PCFShadowMap

  const scene=new T.Scene(), camera=new T.OrthographicCamera(-3,3,2,-2,.01,50)
  const key=new T.DirectionalLight(0xfff3dd,2.08)
  key.position.set(-4,7,4)
  key.castShadow=true
  Object.assign(key.shadow.camera,{left:-4.5,right:4.5,top:4.5,bottom:-4.5,near:1,far:22})
  key.shadow.mapSize.set(2048,2048)
  key.shadow.normalBias=.003;key.shadow.radius=4
  const rim=new T.DirectionalLight(0xfff7ee,1.45)
  rim.position.set(2,4,-5)
  const fill=new T.DirectionalLight(0xeaf3ff,1.25)
  fill.position.set(1,2,6)
  scene.add(key,rim,fill,new T.HemisphereLight(0xfffcf8,0xede4dd,1.55))

  const floor=new T.Mesh(new T.PlaneGeometry(50,50),new T.ShadowMaterial({opacity:.14,color:0x1b1e2e}))
  floor.rotation.x=-Math.PI/2;floor.receiveShadow=true;scene.add(floor)

  const c=document.createElement('canvas');c.width=c.height=128
  const ctx=c.getContext('2d'),g=ctx.createRadialGradient(64,64,0,64,64,64)
  g.addColorStop(0,'#1b1e2e58');g.addColorStop(.45,'#1b1e2e24');g.addColorStop(1,'#1b1e2e00')
  ctx.fillStyle=g;ctx.fillRect(0,0,128,128)
  const shadowTex=new T.CanvasTexture(c)
  function shadow(x,w,d,z=0){
    const m=new T.Mesh(new T.PlaneGeometry(w,d),new T.MeshBasicMaterial({map:shadowTex,depthWrite:false,transparent:true}))
    m.position.set(x,.002,z);m.rotation.x=-Math.PI/2;scene.add(m);return m
  }

  const lamps={}
  const cube=new T.BoxGeometry()

  // Right prop: Interactive Voxel Bell & Trophy Beacon (slot 'red')
  function buildBeacon(x){
    const group=new T.Group()
    group.position.x=x;scene.add(group)
    const floorShadow=shadow(x,1.25,.95)
    function block(w,h,d,y,tint,px=0,pz=0){
      const m=new T.Mesh(cube,new T.MeshStandardMaterial({color:tint,roughness:.62}))
      m.scale.set(w,h,d);m.position.set(px,y,pz);m.castShadow=true;m.receiveShadow=true;group.add(m);return m
    }
    block(.60,.08,.60,.04,0x2b2d38)
    block(.46,.07,.46,.115,0xd8d9e4)
    block(.18,.48,.18,.39,0x373a48)
    block(.44,.07,.44,.65,0x2b2d38)
    const gem=new T.Mesh(cube,new T.MeshStandardMaterial({color:0xffd641,roughness:.3,metalness:.15}))
    gem.scale.set(.32,.32,.32);gem.position.set(0,.96,0);gem.castShadow=true;group.add(gem)
    const ring=block(.38,.05,.38,.71,0xff494a)
    const point=new T.PointLight(0xffd641,0,2.8)
    point.position.set(-.25,1.02,.3);group.add(point)
    let onState=false
    lamps.red={
      group,point,floorShadow,
      set(on){
        onState=!!on
        point.intensity=on?2.2:0
        gem.material.emissive.setHex(0xffd641)
        gem.material.emissiveIntensity=on?1.1:.12
        ring.material.emissive.setHex(0xff494a)
        ring.material.emissiveIntensity=on?.9:.15
      },
      pulse(intensity){
        if(intensity<=0){this.set(onState);return}
        point.intensity=Math.max(onState?2.2:0,intensity*2.6)
        gem.material.emissive.setHex(0xff494a)
        gem.material.emissiveIntensity=Math.max(.4,intensity*1.6)
        ring.material.emissiveIntensity=Math.max(.5,intensity*1.6)
      },
      animate(t){
        const speed=onState?2.4:.75
        gem.rotation.y=t*speed
        gem.rotation.x=Math.sin(t*1.2)*.22
        gem.position.y=.96+Math.sin(t*(onState?4.2:2.0))*(onState?.07:.03)
      }
    }
    lamps.red.set(false)
  }

  if(props)buildBeacon(2.25)

  // Voxel workspace status terminal positioned back-left so the Meebit never occludes it
  const deskX=-1.18, deskZ=-1.42
  const desk=new T.Group()
  desk.position.set(deskX,0,deskZ)
  desk.rotation.y=.22
  let deskShadow=null
  if(props){scene.add(desk);deskShadow=shadow(deskX,1.35,.88,deskZ)}
  function deskBlock(w,h,d,y,tint,z=0){
    const m=new T.Mesh(cube,new T.MeshStandardMaterial({color:tint,roughness:.76}))
    m.scale.set(w,h,d);m.position.set(0,y,z);m.castShadow=true;m.receiveShadow=true;desk.add(m);return m
  }
  deskBlock(1.18,.08,.62,.04,0x373631)
  deskBlock(.98,.06,.50,.11,0xb4ae9e)
  deskBlock(.22,.46,.22,.36,0x373631)
  deskBlock(1.06,.08,.48,.62,0x373631)
  deskBlock(2.22,1.38,.16,1.32,0x373631,-.04)
  deskBlock(2.08,1.26,.04,1.32,0x23221f,.04)

  const screenCanvas=document.createElement('canvas')
  screenCanvas.width=1024;screenCanvas.height=640
  const sctx=screenCanvas.getContext('2d')
  const screenTex=new T.CanvasTexture(screenCanvas)
  screenTex.colorSpace=T.SRGBColorSpace
  screenTex.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy())
  const screenMat=new T.MeshStandardMaterial({map:screenTex,emissiveMap:screenTex,emissive:0xffffff,emissiveIntensity:.88,roughness:.95,metalness:0})
  const screenMesh=new T.Mesh(new T.PlaneGeometry(2.02,1.26),screenMat)
  screenMesh.position.set(0,1.32,.066)
  desk.add(screenMesh)
  const deskLight=new T.PointLight(0x2884f0,.55,2.2)
  deskLight.position.set(0,1.06,.35)
  desk.add(deskLight)

  const initialId=initialProfile?.id||5061
  const initialLabel=(initialProfile?.label||`Meebit #${initialId}`).toUpperCase()
  let deskMeta={
    brain:'demo',
    status:'READY',
    project:'workspace',
    watcherText:'CLICK TO WATCH',
    alert:false,
    visual:null,
    tutor:null,
    discussion:null,
    actorLabel:initialLabel
  }

  function wrapText(text,x,y,maxW,lineH,maxLines){
    const words=String(text||'').trim().split(/\s+/).filter(Boolean)
    if(!words.length)return y
    let line='', drawn=0
    for(let i=0;i<words.length;i++){
      const test=line?line+' '+words[i]:words[i]
      if(sctx.measureText(test).width>maxW&&line){
        drawn++
        if(drawn>=maxLines){
          sctx.fillText(line.replace(/[.,;:]?$/,'')+'…',x,y)
          return y+lineH
        }
        sctx.fillText(line,x,y)
        y+=lineH
        line=words[i]
      }else{
        line=test
      }
    }
    if(line&&drawn<maxLines){sctx.fillText(line,x,y);y+=lineH}
    return y
  }

  function drawScreen(){
    const {brain,status,project,watcherText,alert,visual,tutor,discussion,actorLabel}=deskMeta
    const W=1024,H=640
    const brainInfo=BRAIN_DISPLAY[brain]||{label:String(brain||'MEEBIT').toUpperCase(),accent:'#5e6bff'}
    const accent=alert?'#ff4a3a':brainInfo.accent
    const label=brainInfo.label
    const speaker=(actorLabel||`MEEBIT #${state.bodyId||5061}`).toUpperCase()
    sctx.fillStyle=alert?'#280e10':'#11141b'
    sctx.fillRect(0,0,W,H)
    sctx.fillStyle='rgba(255,255,255,0.028)'
    for(let y=0;y<H;y+=16)sctx.fillRect(0,y,W,3)

    if(!alert&&visual&&visual.kind&&visual.kind!=='none'&&visual.kind!=='clear'){
      sctx.fillStyle=accent
      sctx.fillRect(42,34,20,20)
      sctx.font='700 26px ui-monospace, SFMono-Regular, monospace'
      sctx.fillText(t((visual.kind||'chart').toUpperCase())+(tutor?.active?' · '+t('SOCRATIC TUTOR'):''),76,54)
      sctx.fillStyle='#f8fafc'
      sctx.font='700 38px -apple-system, BlinkMacSystemFont, sans-serif'
      sctx.fillText((visual.title||'').slice(0,44),42,108)
      sctx.fillStyle='rgba(255,255,255,0.14)'
      sctx.fillRect(42,128,W-84,3)

      const labels=visual.labels||[], values=visual.values||[], unit=visual.unit||''
      const palette=['#5e6bff','#2dd4bf','#38a5ff','#f0b44c','#fb7185','#34d399']
      if(visual.kind==='bar'&&values.length){
        const max=Math.max(1,...values), n=values.length
        const chartX=56, chartY=166, chartW=W-112, chartH=340
        const gap=30, barW=Math.min(140,(chartW-gap*(n-1))/n)
        const startX=chartX+(chartW-(barW*n+gap*(n-1)))/2
        values.forEach((v,i)=>{
          const bh=Math.max(14,(v/max)*chartH)
          const bx=startX+i*(barW+gap), by=chartY+chartH-bh
          sctx.fillStyle=palette[i%palette.length]
          sctx.fillRect(bx,by,barW,bh)
          sctx.fillStyle='#f8fafc'
          sctx.font='700 26px ui-monospace, SFMono-Regular, monospace'
          sctx.textAlign='center'
          sctx.fillText(String(v)+unit,bx+barW/2,by-14)
          sctx.fillStyle='#cbd5e1'
          sctx.font='600 22px -apple-system, BlinkMacSystemFont, sans-serif'
          sctx.fillText(String(labels[i]||'').slice(0,16),bx+barW/2,chartY+chartH+40)
        })
        sctx.textAlign='left'
      }else if(visual.kind==='line'&&values.length){
        const max=Math.max(...values), min=Math.min(...values), span=Math.max(1,max-min)
        const chartX=72, chartY=180, chartW=W-144, chartH=320
        sctx.strokeStyle='#5e6bff'; sctx.lineWidth=7; sctx.beginPath()
        values.forEach((v,i)=>{
          const px=chartX+(i/Math.max(1,values.length-1))*chartW
          const py=chartY+chartH-((v-min)/span)*chartH
          if(i===0)sctx.moveTo(px,py); else sctx.lineTo(px,py)
        })
        sctx.stroke()
        values.forEach((v,i)=>{
          const px=chartX+(i/Math.max(1,values.length-1))*chartW
          const py=chartY+chartH-((v-min)/span)*chartH
          sctx.fillStyle='#2dd4bf'; sctx.beginPath(); sctx.arc(px,py,11,0,Math.PI*2); sctx.fill()
          sctx.fillStyle='#f8fafc'; sctx.font='700 24px ui-monospace, monospace'; sctx.textAlign='center'
          sctx.fillText(String(v)+unit,px,py-20)
          sctx.fillStyle='#cbd5e1'; sctx.font='600 21px sans-serif'
          sctx.fillText(String(labels[i]||'').slice(0,12),px,chartY+chartH+42)
        })
        sctx.textAlign='left'
      }else if(visual.kind==='donut'&&values.length){
        const total=values.reduce((a,b)=>a+b,0)||1
        const cx=270, cy=370, r=155
        let ang=-Math.PI/2
        values.forEach((v,i)=>{
          const slice=(v/total)*Math.PI*2
          sctx.fillStyle=palette[i%palette.length]
          sctx.beginPath(); sctx.moveTo(cx,cy); sctx.arc(cx,cy,r,ang,ang+slice); sctx.closePath(); sctx.fill()
          ang+=slice
        })
        sctx.fillStyle='#11141b'; sctx.beginPath(); sctx.arc(cx,cy,82,0,Math.PI*2); sctx.fill()
        values.forEach((v,i)=>{
          const ly=230+i*56
          sctx.fillStyle=palette[i%palette.length]; sctx.fillRect(490,ly-22,26,26)
          sctx.fillStyle='#f8fafc'; sctx.font='600 28px sans-serif'
          sctx.fillText(`${labels[i]||''}: ${v}${unit}`,534,ly)
        })
      }else if(visual.kind==='table'){
        const headers=visual.headers||[], rows=visual.rows||[]
        const cols=Math.max(1,headers.length), colW=(W-84)/cols
        sctx.fillStyle='#2dd4bf'; sctx.font='700 26px ui-monospace, monospace'
        headers.forEach((h,i)=>sctx.fillText(String(h).slice(0,18),44+i*colW,186))
        sctx.fillStyle='rgba(255,255,255,0.16)'; sctx.fillRect(42,204,W-84,3)
        rows.slice(0,6).forEach((row,r)=>{
          sctx.fillStyle='#f8fafc'; sctx.font='500 25px sans-serif'
          row.forEach((cell,i)=>sctx.fillText(String(cell).slice(0,22),44+i*colW,256+r*60))
        })
      }else if(visual.kind==='flow'&&labels.length){
        const items=labels.slice(0,5), n=items.length, gap=30
        const bw=Math.min(180,Math.floor((W-84-gap*(n-1))/n))
        const startX=(W-(bw*n+gap*(n-1)))/2
        items.forEach((lbl,i)=>{
          const bx=startX+i*(bw+gap), by=260
          sctx.fillStyle='#1b2232'; sctx.fillRect(bx,by,bw,140)
          sctx.strokeStyle=palette[i%palette.length]; sctx.lineWidth=5; sctx.strokeRect(bx,by,bw,140)
          sctx.fillStyle='#f8fafc'; sctx.font='700 23px -apple-system, BlinkMacSystemFont, sans-serif'; sctx.textAlign='center'
          const parts=String(lbl).split(/\s+/)
          if(parts.length>1&&sctx.measureText(lbl).width>bw-18){
            const mid=Math.ceil(parts.length/2)
            sctx.fillText(parts.slice(0,mid).join(' ').slice(0,14),bx+bw/2,by+58)
            sctx.fillText(parts.slice(mid).join(' ').slice(0,14),bx+bw/2,by+92)
          }else{
            sctx.fillText(String(lbl).slice(0,15),bx+bw/2,by+78)
          }
          if(i<n-1){
            sctx.fillStyle='#94a3b8'; sctx.font='700 32px sans-serif'
            sctx.fillText('→',bx+bw+gap/2,by+80)
          }
        })
        sctx.textAlign='left'
      }
      if(discussion?.reply){
        sctx.fillStyle='rgba(255,255,255,0.10)'; sctx.fillRect(42,542,W-84,2)
        sctx.fillStyle='#94a3b8'; sctx.font='500 22px -apple-system, BlinkMacSystemFont, sans-serif'
        wrapText(discussion.reply,42,582,W-84,28,2)
      }
      screenTex.needsUpdate=true
      deskLight.color.set(accent)
      deskLight.intensity=.75
      return
    }

    // Socratic Tutor Live Board
    if(!alert&&tutor&&tutor.active){
      const skills=tutor.skills||[]
      const pct=skills.length?Math.round(skills.reduce((s,x)=>s+(x.level||0),0)/(skills.length*5)*100):0
      sctx.fillStyle='#5e6bff'
      sctx.fillRect(42,34,20,20)
      sctx.font='700 24px ui-monospace, SFMono-Regular, monospace'
      sctx.fillText(t('SOCRATIC TUTOR')+' · '+label,76,53)
      sctx.fillStyle='#2dd4bf'
      sctx.textAlign='right'
      sctx.fillText(t(skills.length?`MASTERY ${pct}%`:'LIVE SESSION'),W-42,53)
      sctx.textAlign='left'
      sctx.fillStyle='#f8fafc'
      sctx.font='700 40px -apple-system, BlinkMacSystemFont, sans-serif'
      sctx.fillText((tutor.topic||t(`Ask ${speaker} to teach or quiz you`)).slice(0,40),42,108)
      sctx.fillStyle='rgba(255,255,255,0.14)'
      sctx.fillRect(42,126,W-84,3)

      let cursorY=166
      if(skills.length){
        const cols=skills.length>3?2:1
        const colW=cols===2?(W-116)/2:(W-84)
        const shown=skills.slice(0,6)
        shown.forEach((sk,idx)=>{
          const col=cols===2?(idx%2):0
          const row=cols===2?Math.floor(idx/2):idx
          const sx=42+col*(colW+32)
          const sy=160+row*76
          sctx.fillStyle=sk.focus?'#a5b4fc':'#cbd5e1'
          sctx.font=(sk.focus?'700':'600')+' 23px -apple-system, BlinkMacSystemFont, sans-serif'
          sctx.fillText((sk.focus?'▸ ':'')+sk.name.slice(0,22),sx,sy+20)
          sctx.fillStyle='#94a3b8'
          sctx.font='700 20px ui-monospace, monospace'
          sctx.textAlign='right'
          sctx.fillText(`${sk.level}/5`,sx+colW,sy+20)
          sctx.textAlign='left'
          sctx.fillStyle='rgba(255,255,255,0.12)'
          sctx.fillRect(sx,sy+34,colW,12)
          sctx.fillStyle=sk.focus?'#5e6bff':'#2dd4bf'
          sctx.fillRect(sx,sy+34,Math.max(8,colW*(sk.level/5)),12)
        })
        cursorY=160+Math.ceil(shown.length/cols)*76+22
      }
      if(discussion?.reply||discussion?.question){
        sctx.fillStyle='rgba(255,255,255,0.10)'
        sctx.fillRect(42,cursorY-16,W-84,2)
        if(discussion.question&&cursorY<430){
          sctx.fillStyle='#94a3b8'
          sctx.font='600 22px ui-monospace, monospace'
          cursorY=wrapText(t('YOU')+': '+discussion.question,42,cursorY+18,W-84,30,2)+10
        }
        if(discussion.reply&&cursorY<590){
          sctx.fillStyle='#f8fafc'
          sctx.font='600 26px -apple-system, BlinkMacSystemFont, sans-serif'
          wrapText(speaker+': '+discussion.reply,42,cursorY+18,W-84,36,4)
        }
      }
      screenTex.needsUpdate=true
      deskLight.color.set('#5e6bff')
      deskLight.intensity=.7
      return
    }

    // Live Discussion Board
    if(!alert&&(discussion?.reply||discussion?.question)){
      sctx.fillStyle=accent
      sctx.fillRect(42,34,20,20)
      sctx.font='700 25px ui-monospace, SFMono-Regular, monospace'
      sctx.fillText(label+' · '+t('LIVE DISCUSSION'),76,54)
      sctx.fillStyle='rgba(255,255,255,0.14)'
      sctx.fillRect(42,78,W-84,3)
      let y=126
      if(discussion.question){
        sctx.fillStyle='#94a3b8'
        sctx.font='700 22px ui-monospace, monospace'
        sctx.fillText(t('TOPIC / QUESTION'),42,y)
        y+=38
        sctx.fillStyle='#e2e8f0'
        sctx.font='600 30px -apple-system, BlinkMacSystemFont, sans-serif'
        y=wrapText(discussion.question,42,y,W-84,40,3)+24
      }
      if(discussion.reply){
        sctx.fillStyle=accent
        sctx.font='700 22px ui-monospace, monospace'
        sctx.fillText(speaker,42,y)
        y+=38
        sctx.fillStyle='#f8fafc'
        sctx.font='600 32px -apple-system, BlinkMacSystemFont, sans-serif'
        wrapText(discussion.reply,42,y,W-84,42,5)
      }
      sctx.fillStyle=accent
      sctx.fillRect(42,H-42,status==='THINKING'?(W-84)*.45:(W-84),10)
      screenTex.needsUpdate=true
      deskLight.color.set(accent)
      deskLight.intensity=.65
      return
    }

    // Default status screen
    sctx.fillStyle=accent
    sctx.fillRect(44,42,26,26)
    sctx.font='700 38px ui-monospace, SFMono-Regular, monospace'
    sctx.fillText(label,88,68)
    sctx.fillStyle='rgba(255,255,255,0.12)'
    sctx.fillRect(44,104,W-88,4)
    sctx.fillStyle='#cbd5e1'
    sctx.font='600 34px ui-monospace, SFMono-Regular, monospace'
    sctx.fillText('> '+(tutor?.active?t(project||speaker):project||speaker).slice(0,30),44,178)
    sctx.fillStyle='#f8fafc'
    sctx.font='700 76px -apple-system, BlinkMacSystemFont, sans-serif'
    sctx.fillText(t(status).slice(0,16),44,324)
    sctx.fillStyle=alert?'#ff9d94':'#8fa3b5'
    sctx.font='600 32px ui-monospace, SFMono-Regular, monospace'
    sctx.fillText(t(watcherText).slice(0,34),44,442)
    sctx.fillStyle=accent
    sctx.fillRect(44,548,alert?W-88:420,14)
    screenTex.needsUpdate=true
    deskLight.color.set(accent)
    deskLight.intensity=alert?1.25:.45
  }

  // 'room' shows the whole set. 'side' frames the character next to a page panel (or under it on a
  // narrow stage) and 'center' frames them alone; both hide the 3D props.
  const PRESENT_FROM=3.2
  let layout='room', present=0
  const frameBox={x:.5,y:.5,w:1,h:1}
  function setLayout(name){
    layout=name
    const room=layout==='room'
    desk.visible=room
    if(deskShadow)deskShadow.visible=room
    if(lamps.red)lamps.red.group.visible=lamps.red.floorShadow.visible=room
  }

  function setDeskDisplay(next){
    deskMeta={...deskMeta,...next}
    drawScreen()
  }

  const actor=new T.Group()
  scene.add(actor)
  const contact=shadow(0,.86,.58)

  let model,mixer,clips,info,actions,setShape,head,chest,arms,trunk=[],presented=null,talkTurn=false,active,swapPop=0
  let currentProfile=initialProfile

  const state={x:0,blue:false,red:false,facing:'viewer',current:null,speaking:false,mouth:'X',mood:'neutral',bodyId:initialId,webcam:false}
  drawScreen()

  async function loadBody(profile){
    const target=profile||await (await fetch('/character.json')).json()
    currentProfile=target
    const loader=new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
    const loaded=(await loader.loadAsync(`/body/${target.id}.glb`)).scene
    const type=bodyType(loaded)
    const pack=await (await fetch('/motions/'+type+'.json')).json()
    const built=buildClips(loaded,pack)
    loaded.traverse(o=>{if(o.isMesh){o.castShadow=true;o.frustumCulled=false}})
    // Create mouth in exact rest pose before animations or root offset are applied
    const nextShape=await createMouth(loaded,target,`/poses/${target.id}.json`)

    if(model)actor.remove(model)
    model=loaded;clips=built.clips;info=built.info;setShape=nextShape
    mixer=new T.AnimationMixer(model)
    actions=Object.fromEntries(Object.entries(clips).map(([k,v])=>[k,mixer.clipAction(v)]))
    for(const once of ['greet','present'])if(actions[once]){actions[once].setLoop(T.LoopOnce,1);actions[once].clampWhenFinished=true}
    active=null
    play('idle');mixer.update(0)

    // Compute true skinned world bounding box (handling Meshopt quantized positions)
    const bounds=computeSkinnedWorldBounds(loaded)
    if(!bounds.isEmpty()&&Number.isFinite(bounds.min.y)){
      loaded.position.y-=bounds.min.y
    }

    actor.add(model)
    head=model.getObjectByName('head')
    chest=model.getObjectByName('spine_03')
    trunk=[model.getObjectByName('trunk_01'),model.getObjectByName('trunk_02')]
    arms=[model.getObjectByName('upperarm_r'),model.getObjectByName('upperarm_l')]
    adjusted.clear()
    swapPop=1
    state.bodyId=target.id
    deskMeta.actorLabel=(target.label||target.name||`Meebit #${target.id}`).toUpperCase()
    drawScreen()
  }

  function play(name,restart=false){
    const a=actions?.[name]
    if(!a||(a===active&&!restart))return
    a.reset().setEffectiveWeight(1).play()
    if(active && a!==active)active.crossFadeTo(a,.145,false)
    active=a
  }

  const adjusted=new Map()
  function restoreAdjusted(){
    for(const [bone,q] of adjusted)bone.quaternion.copy(q)
    adjusted.clear()
  }
  function adjust(bone,axis,rad){
    if(!bone||!bone.parent||Math.abs(rad)<1e-5)return
    if(!adjusted.has(bone))adjusted.set(bone,bone.quaternion.clone())
    const parent=bone.parent.getWorldQuaternion(new T.Quaternion())
    const q=new T.Quaternion().setFromAxisAngle(axis,rad)
    bone.quaternion.premultiply(parent.clone().invert().multiply(q).multiply(parent))
  }

  function resize(){
    const w=canvas.clientWidth,h=canvas.clientHeight
    renderer.setSize(w,h,false)
    const wide=framing==='full'?Math.max(2.1,2.65*w/h):Math.max(5.9,3.2*w/h)
    camera.left=-wide/2;camera.right=wide/2;camera.top=wide*h/w/2;camera.bottom=-camera.top
    camera.position.set(0,framing==='full'?2.4:3.25,10);camera.lookAt(0,framing==='full'?.98:.99,0);camera.updateProjectionMatrix()
  }
  new ResizeObserver(resize).observe(canvas);resize()

  const ray=new T.Raycaster()
  function hit(e){
    const box=canvas.getBoundingClientRect()
    ray.setFromCamera({x:2*(e.clientX-box.left)/box.width-1,y:1-2*(e.clientY-box.top)/box.height},camera)
    const p=ray.ray.intersectPlane(new T.Plane(new V(0,0,1),0),new V())
    if(p){
      if(Math.abs(p.x-actor.position.x)<.42 && p.y>-.05 && p.y<2.15)return 'actor'
      if(props&&layout==='room'&&Math.abs(p.x-2.25)<.37 && p.y>-.06 && p.y<1.24)return 'red'
    }
    if(layout!=='room')return
    if(props){
      const pDesk=ray.ray.intersectPlane(new T.Plane(new V(0,0,1),-deskZ),new V())
      if(pDesk && Math.abs(pDesk.x-deskX)<1.04 && pDesk.y>.66 && pDesk.y<1.98)return 'desk'
    }
    if(p && Math.abs(p.x)<1.95 && Math.abs(p.y)<.34)return p.x<-.75?'walkBlue':p.x>.75?'walkRed':'walkCenter'
  }
  let pointerX=0, pointerY=0, pointerSeen=0, smoothLookX=0, smoothLookY=0
  canvas.onpointermove=e=>{
    const box=canvas.getBoundingClientRect()
    pointerX=T.MathUtils.clamp(((e.clientX-box.left)/box.width-.5)*2,-1,1)
    pointerY=T.MathUtils.clamp(((e.clientY-box.top)/box.height-.5)*2,-1,1)
    pointerSeen=performance.now()
    canvas.style.cursor=hit(e)?'pointer':'default'
  }
  canvas.onpointerleave=()=>{pointerX=0;pointerY=0}
  canvas.onclick=e=>{const target=hit(e);if(target)tap(target)}

  let voice=null, mirrorSpeaking=false, closeup=0, gaze=0, direction=1, voiceTime=0, clock=0, spinBase=0
  let job,elapsed=0,angle=0,goal=0,phase,side,dest,travel

  function setWebcamMode(enabled){
    state.webcam=!!enabled
    if(state.webcam){
      face('viewer')
    }
  }

  let lastMirrorMove=null
  const MIRROR_GESTURES=new Set(['wave','nod','shake','jump','celebrate','shrug','think','bow','spin'])
  function applyMirror(snap={}){
    if(typeof snap.speaking==='boolean'){
      if(snap.speaking&&!mirrorSpeaking)voiceTime=0
      mirrorSpeaking=snap.speaking
      state.speaking=snap.speaking
    }
    if(typeof snap.mouth==='string'){
      state.mouth=snap.mouth
      setShape?.(snap.mouth)
    }
    if(typeof snap.mood==='string'&&snap.mood){
      state.mood=snap.mood
    }
    if(snap.move!==lastMirrorMove){
      lastMirrorMove=snap.move||null
      if(lastMirrorMove&&MIRROR_GESTURES.has(lastMirrorMove)){
        begin(lastMirrorMove,null,{pace:false,parallel:false,mood:state.mood})
      }
    }
  }

  const face=(target)=>{
    goal=target==='viewer'?0:target==='blue'?-1.55:target==='red'?1.55:-2.35
    state.facing=target
  }

  await loadBody(initialProfile)

  function begin(move,sound,{pace=false,parallel=false,mood='neutral'}={}){
    if(mood)state.mood=mood
    // Voice has its own clock. A new movement must never restart an ongoing line.
    if(sound && (move==='speak'||parallel)){
      voice=sound();state.speaking=true;voiceTime=0
    }
    job=move;state.current=move;elapsed=0;phase='pose';spinBase=angle
    const lower=move.toLowerCase()
    side=lower.includes('blue')?'blue':lower.includes('red')?'red':lower.includes('desk')?'desk':'viewer'
    dest=places[side==='blue'?'Blue':side==='red'?'Red':side==='desk'?'Desk':'Center']
    travel=move.startsWith('run')?'run':'walk'
    // A teacher faces the learner instead of strolling around.
    if(move==='speak' && pace && layout==='room' && sound?.duration>1.25){
      const boardActive=Boolean(deskMeta.visual||deskMeta.tutor?.active)
      const minX=boardActive?.15:-1.4, maxX=1.35
      if(Math.abs(state.x-(minX+maxX)/2)>.3)direction=-Math.sign(state.x-(minX+maxX)/2)
      dest=T.MathUtils.clamp(state.x+direction*Math.min(1.2,(sound.duration-.68)*.58),minX,maxX)
      direction*=-1
      face(dest<state.x?'blue':'red');phase='turn';play('idle')
    }else if(/^(walk|run|red)/.test(job) && Math.abs(dest-state.x)>.001){
      face(dest<state.x?'blue':'red');phase='turn';play('idle')
    }else pose()
  }

  function pose(){
    phase='pose';elapsed=0
    face(/^(face|red|walkDesk|runDesk)/.test(job)?side:'viewer')
    if(job==='speak'&&voice){
      // Point out something new on the board first, then alternate the two talking gestures.
      const showing=layout!=='room'&&deskMeta.visual&&deskMeta.visual!==presented
      presented=deskMeta.visual||null
      talkTurn=!talkTurn
      play(showing&&actions.present?'present':talkTurn||!actions.chat2?'chat':'chat2',true)
      // The motion waits about four seconds before the arm goes up, too long for a short sentence.
      if(active===actions.present)active.time=PRESENT_FROM
    }else play('idle')
  }

  function endVoice(){
    const hadVoice=voice
    hadVoice?.stop()
    const summary=hadVoice?{spokenSoFar:hadVoice.spokenSoFar?.()||'',interrupted:!!hadVoice.wasInterrupted?.()}:null
    voice=null;state.speaking=false;setShape?.('X');state.mouth='X'
    return summary
  }

  function cancel(){
    const summary=endVoice()
    job=null;state.current=null;face('viewer');play('idle')
    return summary
  }

  let waiting=0, smoothOpen=0
  function step(dt,activityOrThinking=false,listeningArg=false){
    clock+=dt
    const activity=typeof activityOrThinking==='object'&&activityOrThinking!==null
      ? activityOrThinking
      : {thinking:!!activityOrThinking,listening:!!listeningArg,hearing:!!listeningArg}

    if(voice){
      voiceTime+=dt
      const cue=voice.cue()
      if(cue===null)endVoice()
      else {state.mouth=cue;setShape(cue)}
    }

    // Smooth body swap pop-in
    if(swapPop>0){
      swapPop=Math.max(0,swapPop-dt*4.5)
      const s=1-.14*swapPop*swapPop
      actor.scale.set(s,1+.1*swapPop,s)
    }else actor.scale.set(1,1,1)

    // Smooth shortest-angle rotation
    let delta=goal-angle
    while(delta>Math.PI)delta-=Math.PI*2
    while(delta<-Math.PI)delta+=Math.PI*2
    if(job!=='spin'){
      angle+=Math.sign(delta)*Math.min(Math.abs(delta),dt*9.5)
      while(angle>Math.PI)angle-=Math.PI*2
      while(angle<-Math.PI)angle+=Math.PI*2
    }
    actor.rotation.y=angle
    const aligned=Math.abs(delta)<.015

    if(phase==='turn'&&aligned&&job){phase='travel';play(travel)}
    if(phase==='travel'&&job){
      const dx=dest-state.x
      state.x+=Math.sign(dx)*Math.min(Math.abs(dx),dt*info[travel].speed)
      if(Math.abs(state.x-dest)<.001){state.x=dest;pose()}
    }
    if(job&&phase==='pose'&&(aligned||job==='spin')){
      if(!elapsed && job==='wave')play('greet',true)
      elapsed+=dt
    }

    if(active&&active===actions.present&&active.time>=clips.present.duration)play(voice?'chat':'idle')
    restoreAdjusted()
    mixer.update(dt)

    // Subtle living breathing, gentle cursor eye-line tracking, and ambient glance when idle
    const breath=Math.sin(clock*1.9)
    adjust(chest,axisX,breath*.022)
    const recentlyMoved=performance.now()-pointerSeen<6000
    const wantLookX=!job&&!activity.thinking&&!activity.reviewing&&recentlyMoved?pointerX*.24:0
    const wantLookY=!job&&!activity.thinking&&!activity.reviewing&&recentlyMoved?pointerY*.12:0
    smoothLookX+=(wantLookX-smoothLookX)*(1-Math.exp(-dt*5.5))
    smoothLookY+=(wantLookY-smoothLookY)*(1-Math.exp(-dt*5.5))
    if(!job&&!activity.thinking&&!activity.reviewing){
      if(Math.abs(smoothLookX)>.003||Math.abs(smoothLookY)>.003){
        adjust(head,axisY,smoothLookX)
        adjust(head,axisX,smoothLookY)
        adjust(chest,axisY,smoothLookX*.22)
      }else if(!activity.hearing){
        const glanceWave=Math.sin(clock*.55)
        if(Math.abs(glanceWave)>.82)adjust(head,axisY,Math.sign(glanceWave)*(Math.abs(glanceWave)-.82)*.48)
      }
    }

    // Agent-state physical language
    waiting=activity.thinking?waiting+dt:0
    if(activity.thinking){
      const amount=Math.min(1,waiting*3)
      if(activity.searching){
        adjust(head,axisY,amount*.34*Math.sin(waiting*2.4))
        adjust(head,axisX,amount*-.08)
      }else if(activity.working){
        adjust(head,axisY,amount*.28*Math.sin(waiting*1.3))
        adjust(chest,axisX,amount*.05)
      }else{
        adjust(head,axisX,amount*(-.13+.05*Math.sin(waiting*2.1)))
        adjust(head,axisY,amount*.24*Math.sin(waiting*1.6))
        adjust(head,axisZ,amount*.07*Math.sin(waiting*1.1))
        adjust(arms[0],axisZ,amount*-.18)
      }
    }
    if(activity.reviewing&&!job){
      face('viewer')
      adjust(chest,axisX,.075)
      adjust(head,axisX,-.04+.03*Math.sin(clock*3))
    }
    if((activity.hearing||activity.listening)&&!job&&!activity.thinking){
      adjust(chest,axisX,activity.hearing?.06:.03)
      adjust(head,axisZ,activity.hearing?.075:.035)
      if(activity.hearing)adjust(head,axisX,.06+.045*Math.sin(clock*4.2))
    }

    // Animate interactive voxel beacon when a watcher has failed
    lamps.red?.animate(clock)
    if(activity.alert){
      lamps.red?.pulse(.5+.5*Math.sin(clock*6))
    }else{
      lamps.red?.pulse(0)
    }

    // Turn upper body toward viewer while talking & moving
    const targetGaze=voice&&(phase==='turn'||phase==='travel'||job==='speak')?Math.max(-.55,Math.min(.55,-angle*.69)):0
    gaze+=(targetGaze-gaze)*(1-Math.exp(-dt*10))
    if(Math.abs(gaze)>.001){
      adjust(head,axisY,gaze*.72)
    }

    // Syllable-reactive speech expressiveness
    const isSpeakingNow=Boolean(voice)
    const targetOpen=isSpeakingNow?cueOpenness(state.mouth):0
    smoothOpen+=(targetOpen-smoothOpen)*(1-Math.exp(-dt*18))
    if(isSpeakingNow){
      adjust(head,axisX,.045*Math.sin(voiceTime*4.8)+smoothOpen*.05)
      adjust(head,axisZ,.04*Math.sin(voiceTime*2.3))
      if(state.mood==='alert'){
        adjust(chest,axisX,.06)
        adjust(head,axisX,.04*Math.sin(voiceTime*7.5))
      }
    }

    // An elephant's trunk hides the mouth, so it moves with the words instead.
    if(trunk[0]){
      const lift=job==='celebrate'||job==='wave'?.9*Math.sin(Math.min(1,elapsed/1.15)*Math.PI):0
      adjust(trunk[0],axisX,-(.05+.03*Math.sin(clock*1.3)+.32*smoothOpen+lift))
      adjust(trunk[1],axisX,-(.06+.04*Math.sin(clock*1.3-.7)+.5*smoothOpen+lift))
      adjust(trunk[0],axisZ,.05*Math.sin(clock*.9))
    }

    actor.position.x=contact.position.x=state.x
    actor.position.y=0
    let done=false
    if(job && phase==='pose'&&(aligned||job==='spin')){
      const t=elapsed
      if(job==='speak')done=!voice
      else if(job==='wave')done=t>=clips.greet.duration-.08
      else if(job==='jump'){
        const u=T.MathUtils.clamp((t-.10)/.55,0,1)
        actor.position.y=4*u*(1-u)*.37
        const q=Math.sin(Math.PI*u)
        arms.forEach((b,i)=>adjust(b,axisZ,(i?1:-1)*.8*q))
        done=t>.8
      }else if(job==='celebrate'){
        const hop1=T.MathUtils.clamp(t/.45,0,1)
        const hop2=T.MathUtils.clamp((t-.48)/.45,0,1)
        const lift=4*hop1*(1-hop1)*.30 + 4*hop2*(1-hop2)*.36
        actor.position.y=lift
        const cheer=Math.sin(Math.min(1,t/1.15)*Math.PI)
        arms.forEach((b,i)=>adjust(b,axisZ,(i?1:-1)*1.35*cheer))
        adjust(head,axisX,-.12*cheer)
        done=t>1.15
      }else if(job==='shrug'){
        const u=Math.min(1,t/1.05)
        const env=Math.sin(u*Math.PI)
        arms.forEach((b,i)=>adjust(b,axisZ,(i?1:-1)*.62*env))
        adjust(chest,axisX,-.06*env)
        adjust(head,axisZ,.07*env)
        done=u===1
      }else if(job==='think'){
        const u=Math.min(1,t/1.2)
        const env=Math.sin(u*Math.PI)
        adjust(head,axisX,-.16*env)
        adjust(head,axisZ,.14*env)
        adjust(arms[0],axisX,-.65*env)
        adjust(arms[0],axisZ,-.25*env)
        done=u===1
      }else if(job==='bow'){
        const u=Math.min(1,t/1.05)
        const env=Math.sin(u*Math.PI)
        adjust(chest,axisX,.36*env)
        adjust(head,axisX,.22*env)
        done=u===1
      }else if(job==='spin'){
        const u=Math.min(1,t/.78)
        const eased=u*u*(3-2*u)
        angle=spinBase+eased*Math.PI*2
        actor.rotation.y=angle
        arms.forEach((b,i)=>adjust(b,axisZ,(i?1:-1)*.5*Math.sin(u*Math.PI)))
        if(u===1){angle=goal;done=true}
      }else if(job==='nod'||job==='shake'){
        const u=Math.min(1,t/1.04),nod=job==='nod'
        adjust(head,nod?axisX:axisY,Math.sin(u*Math.PI)*Math.sin(u*Math.PI*4)*(nod?.28:.52))
        done=u===1
      }else if(/^red/.test(job)){
        adjust(head,axisX,.25*Math.sin(Math.min(1,t/.78)*Math.PI))
        if(t>=.36 && Math.abs(state.x-dest)<.01){
          const nextOn=job.endsWith('On')
          if(state[side]!==nextOn){
            state[side]=nextOn;lamps[side]?.set(nextOn)
            if(nextOn)playChime('beacon')
          }
        }
        if(t>.78){face('viewer');phase='return'}
      }else done=t>(job.startsWith('face')||job.endsWith('Desk')?.78:.08)
    }else if(job&&phase==='return'&&aligned)done=true

    contact.material.opacity=Math.max(.15,1-1.8*actor.position.y)
    if(done){play('idle');job=null;state.current=null}

    const width=camera.right*2, height=camera.top*2
    if(state.webcam){
      closeup=1
      camera.zoom=Math.min(height/1.12,width/1.25)
      const x=state.x, y=1.38
      camera.position.set(x,y+.18,10)
      camera.lookAt(x,y,0);camera.updateProjectionMatrix()
    }else{
      const closer=voice?1:0
      closeup+=T.MathUtils.clamp(closer-closeup,-dt*3.0,dt*3.6)
      const z=closeup*closeup*(3-2*closeup)
      camera.zoom=1+z*(Math.min(height/2.22,width/1.78)-1)
      present+=T.MathUtils.clamp((layout!=='room'?1:0)-present,-dt*3,dt*3)
      const p=present*present*(3-2*present)
      let y=.99-.08*z,x=state.x*z,lift=2.38*(1-z)+.76*z
      if(p>0){
        const stacked=canvas.clientWidth<720
        const target=layout==='center'?{x:.5,y:.5,w:1,h:1}:stacked?{x:.5,y:.16,w:1,h:.31}:{x:.82,y:.5,w:.36,h:1}
        const box=frameBox, ease=p<.05?1:1-Math.exp(-dt*9)
        for(const k in target)box[k]+=(target[k]-box[k])*ease
        const zoom=Math.min(height*box.h/2.3,width*box.w/1.5)
        camera.zoom+=(zoom-camera.zoom)*p
        x+=(state.x-(box.x-.5)*width/zoom-x)*p
        y+=(.93+(box.y-.5)*height/zoom-y)*p
        lift+=(.76-lift)*p
      }
      camera.position.set(x,y+lift,10)
      camera.lookAt(x,y,0);camera.updateProjectionMatrix()
    }
    renderer.render(scene,camera)
    return done
  }

  return {state,begin,step,cancel,setBody:loadBody,setDeskDisplay,setLayout,setWebcamMode,applyMirror}
}
