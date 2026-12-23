// Eli's voice: a natural neural voice that runs on this computer (voice/install.sh), or the one built into macOS.
import {accessSync,constants} from 'node:fs'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve as resolvePath} from 'node:path'
import {execFile,spawn} from 'node:child_process'
import {promisify} from 'node:util'
import {createInterface} from 'node:readline'
import {createHash,randomUUID} from 'node:crypto'
import {fileURLToPath} from 'node:url'

const run=promisify(execFile)
const runnable=path=>{try{accessSync(path,constants.X_OK);return true}catch{return false}}
// Looked up when needed: the settings file is read after this module loads.
export const voiceFolder=()=>resolvePath(process.env.ELI5_VOICE_DIR||fileURLToPath(new URL('./work/voice',import.meta.url)))
const pythonPath=()=>join(voiceFolder(),'venv/bin/python')
const worker=fileURLToPath(new URL('./voice/worker.py',import.meta.url))
const SAY='/usr/bin/say'
export const hasVoice=()=>runnable(pythonPath())||runnable(SAY)

// Spellings the voice reads properly. The text on screen never changes.
const SOUNDS=[[/\bVitalik/gi,'Veetahlik'],[/\bButerin/gi,'Bootairin'],[/\bL([123])s\b/g,'layer $1s'],[/\bL([123])\b/g,'layer $1'],[/\bETH\b/g,'ether'],[/\bBTC\b/g,'bitcoin'],[/\bDeFi\b/gi,'dee fye'],[/\bDAOs\b/g,'dows'],[/\bDAO\b/g,'dow'],[/\bdApp(s?)\b/gi,'dapp$1'],[/\bZK\b/gi,'zee kay'],[/\bvs\.?(?=\s)/gi,'versus'],[/[“”"]/g,''],[/\s*[—–]\s*/g,', ']]
export const spoken=text=>SOUNDS.reduce((t,[from,to])=>t.replace(from,to),text).trim()

export function pcm16ToWav(pcmBuffer,sampleRate=22050,channels=1){
  const header=Buffer.alloc(44)
  const byteRate=sampleRate*channels*2
  header.write('RIFF',0,'ascii')
  header.writeUInt32LE(36+pcmBuffer.length,4)
  header.write('WAVE',8,'ascii')
  header.write('fmt ',12,'ascii')
  header.writeUInt32LE(16,16)
  header.writeUInt16LE(1,20) // PCM
  header.writeUInt16LE(channels,22)
  header.writeUInt32LE(sampleRate,24)
  header.writeUInt32LE(byteRate,28)
  header.writeUInt16LE(channels*2,32)
  header.writeUInt16LE(16,34)
  header.write('data',36,'ascii')
  header.writeUInt32LE(pcmBuffer.length,40)
  return Buffer.concat([header,pcmBuffer])
}

class NaturalVoice {
  constructor(){Object.assign(this,{proc:null,ready:null,jobs:new Map(),retryAt:0})}
  ensure(){
    if(this.ready)return this.ready
    if(!runnable(pythonPath())||Date.now()<this.retryAt)return Promise.resolve(false)
    const proc=this.proc=spawn(pythonPath(),[worker],{stdio:['pipe','pipe','ignore'],env:{PATH:process.env.PATH,HOME:process.env.HOME,SUPERTONIC_CACHE_DIR:join(voiceFolder(),'model'),ELI5_VOICE:process.env.ELI5_VOICE||''}})
    return this.ready=new Promise(resolve=>{
      const timer=setTimeout(()=>this.reset(proc),30000)
      const settle=ok=>{clearTimeout(timer);resolve(ok)}
      createInterface({input:proc.stdout}).on('line',line=>{
        let msg
        try{msg=JSON.parse(line)}catch{return}
        if(msg.ready)return settle(true)
        const job=this.jobs.get(msg.id)
        if(!job)return
        clearTimeout(job.timer);this.jobs.delete(msg.id)
        if(msg.pcmBase64)job.resolve(pcm16ToWav(Buffer.from(msg.pcmBase64,'base64'),msg.sampleRate,1))
        else job.reject(new Error(msg.error||'Voice failed'))
      })
      const gone=()=>{settle(false);this.reset(proc)}
      proc.stdin.on('error',()=>{});proc.once('error',gone);proc.once('exit',gone)
      proc.unref();proc.stdin.unref?.();proc.stdout.unref?.()
    })
  }
  reset(proc=this.proc){
    if(!proc||proc!==this.proc)return
    this.proc=null;this.ready=null;this.retryAt=Date.now()+30000
    proc.kill('SIGTERM')
    for(const job of this.jobs.values()){clearTimeout(job.timer);job.reject(new Error('Voice stopped'))}
    this.jobs.clear()
  }
  async speak(text){
    if(!await this.ensure()||!this.proc)return null
    const id=randomUUID().slice(0,8), proc=this.proc
    return new Promise((resolve,reject)=>{
      this.jobs.set(id,{resolve,reject,timer:setTimeout(()=>this.reset(proc),40000)})
      proc.stdin.write(JSON.stringify({id,text})+'\n')
    })
  }
}
const natural=new NaturalVoice()
export const warmVoice=()=>natural.ensure()
export const closeVoice=()=>natural.reset()

async function macVoice(text){
  const folder=await mkdtemp(join(tmpdir(),'eli5-'))
  try{
    const file=join(folder,'line.wav')
    const task=run(SAY,['-v','Daniel','-r','172','-o',file,'--file-format=WAVE','--data-format=LEI16@22050'],{timeout:15000})
    task.child.stdin.on('error',()=>{});task.child.stdin.end(text)
    await task
    return await readFile(file)
  }finally{await rm(folder,{recursive:true,force:true})}
}

export function fastMouthCues(wavBuffer){
  if(!Buffer.isBuffer(wavBuffer)||wavBuffer.length<44)return [{start:0,end:0.1,value:'X'}]
  let sampleRate=22050, channels=1, dataStart=44, dataSize=wavBuffer.length-44
  if(wavBuffer.toString('ascii',0,4)==='RIFF'&&wavBuffer.toString('ascii',8,12)==='WAVE'){
    let offset=12
    while(offset+8<=wavBuffer.length){
      const id=wavBuffer.toString('ascii',offset,offset+4)
      const size=wavBuffer.readUInt32LE(offset+4)
      const next=offset+8+size+(size%2)
      if(id==='fmt '&&offset+16<=wavBuffer.length){
        channels=Math.max(1,wavBuffer.readUInt16LE(offset+10))
        sampleRate=Math.max(8000,wavBuffer.readUInt32LE(offset+12))
      }else if(id==='data'){
        dataStart=offset+8
        dataSize=Math.min(size,wavBuffer.length-dataStart)
        break
      }
      if(next<=offset)break
      offset=next
    }
  }
  const stride=channels*2
  const totalFrames=Math.floor(dataSize/stride)
  if(totalFrames<=0)return [{start:0,end:0.1,value:'X'}]
  const winFrames=Math.max(1,Math.round(sampleRate*0.04))
  const windows=[]
  let peak=0.04
  for(let startFrame=0;startFrame<totalFrames;startFrame+=winFrames){
    const count=Math.min(winFrames,totalFrames-startFrame)
    let sumSq=0, crossings=0, prev=0
    for(let i=0;i<count;i++){
      const sample=wavBuffer.readInt16LE(dataStart+(startFrame+i)*stride)/32768
      sumSq+=sample*sample
      if(i>0&&((sample>=0)!==(prev>=0)))crossings++
      prev=sample
    }
    const rms=Math.sqrt(sumSq/count)
    if(rms>peak)peak=rms
    windows.push({
      start:startFrame/sampleRate,
      end:(startFrame+count)/sampleRate,
      rms,
      zcr:crossings/count
    })
  }
  const cues=[]
  for(let i=0;i<windows.length;i++){
    const w=windows[i]
    const e=w.rms/peak
    let value='X'
    if(w.rms>=0.012&&e>=0.09){
      if(e<0.22)value=w.zcr>0.14?'F':'A'
      else if(e<0.44)value=w.zcr>0.16?'F':w.zcr>0.09?'B':'G'
      else if(e<0.68)value=w.zcr>0.11?'C':(i%2?'H':'E')
      else value=w.zcr>0.09?'E':'D'
    }
    const prev=cues.at(-1)
    if(prev&&prev.value===value)prev.end=Number(w.end.toFixed(2))
    else cues.push({start:Number(w.start.toFixed(2)),end:Number(w.end.toFixed(2)),value})
  }
  return cues.length?cues:[{start:0,end:Number((totalFrames/sampleRate).toFixed(2)),value:'X'}]
}

// Recent clips are kept, so a popular explanation is only spoken once.
const clips=new Map(), KEEP=160, MAX_WAITING=10
let waiting=0
export async function speak(line){
  const text=spoken(line), key=createHash('sha1').update(text).digest('base64url')
  const kept=clips.get(key)
  if(kept){clips.delete(key);clips.set(key,kept);return kept}
  if(waiting>=MAX_WAITING)return null
  waiting++
  const clip=(async()=>{
    let wav=await natural.speak(text).catch(()=>null)
    if(!wav&&runnable(SAY))wav=await macVoice(text).catch(()=>null)
    return wav&&wav.length>2000?{audio:wav.toString('base64'),mouthCues:fastMouthCues(wav)}:null
  })().finally(()=>{waiting--})
  clips.set(key,clip)
  clip.then(c=>{if(!c)clips.delete(key)},()=>clips.delete(key))
  if(clips.size>KEEP)clips.delete(clips.keys().next().value)
  return clip
}
