// Turns a recorded question into text with the macOS speech helper (npm run build:macos). Nothing is stored.
import {accessSync,constants} from 'node:fs'
import {execFile} from 'node:child_process'
import {fileURLToPath} from 'node:url'

const helper=fileURLToPath(new URL('./work/transcribe',import.meta.url))
export const canListen=()=>{try{accessSync(helper,constants.X_OK);return true}catch{return false}}
export const MAX_CLIP=32000*31        // 16 kHz, 16-bit mono: just over 30 seconds
const MAX_WAITING=6
let waiting=0, turn=Promise.resolve()

// One recording at a time. Null when too many people are waiting.
export async function transcribe(pcm){
  if(waiting>=MAX_WAITING)return null
  waiting++
  const job=turn.then(()=>new Promise((resolve,reject)=>{
    const child=execFile(helper,['en_US'],{timeout:15000,maxBuffer:65536},(error,out)=>{
      if(error)return reject(error)
      try{resolve(String(JSON.parse(out).text||'').trim())}catch(e){reject(e)}
    })
    child.stdin.on('error',()=>{});child.stdin.end(pcm)
  }))
  turn=job.catch(()=>{})
  try{return await job}finally{waiting--}
}
