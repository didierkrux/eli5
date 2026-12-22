import {access} from 'node:fs/promises'
import {constants} from 'node:fs'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {fileURLToPath} from 'node:url'

const execute=promisify(execFile)
const transcribeBin=fileURLToPath(new URL('./work/transcribe',import.meta.url))
// "auto" transcribes in both languages and keeps the better match.
const LOCALES={auto:'fr_FR,en_US',fr:'fr_FR',en:'en_US'}
// One clip at a time, so several learners wait their turn instead of being refused.
const MAX_WAITING=8
let waiting=0, turn=Promise.resolve()

export async function isServerSttAvailable(){
  try{
    await access(transcribeBin,constants.X_OK)
    return true
  }catch{
    return false
  }
}

export async function transcribe(req,res,send,origin){
  if(req.method!=='POST'||req.headers.origin!==origin||req.headers['x-meebit']!=='stage'||req.headers['content-type']!=='application/octet-stream')return send(403,{})
  const chunks=[]
  let bytes=0
  for await(const chunk of req){
    bytes+=chunk.length
    if(bytes>32_000*50)return send(413,{error:'Try a shorter message.'})
    chunks.push(chunk)
  }
  if(bytes<3200||bytes%2)return send(400,{error:'Please say that again.'})
  if(waiting>=MAX_WAITING)return send(429,{error:'Still transcribing. Try that again.'})
  waiting++
  let done
  const before=turn
  turn=new Promise(resolve=>{done=resolve})
  try{
    await before
    if(res.destroyed)return
    const job=execute(transcribeBin,[LOCALES[req.headers['x-meebit-lang']]||'en_US'],{timeout:15000,maxBuffer:65536})
    res.on('close',()=>{if(!res.writableEnded)job.child.kill()})
    job.child.stdin.on('error',()=>{})
    job.child.stdin.end(Buffer.concat(chunks))
    const {stdout}=await job
    const {text,lang}=JSON.parse(stdout)
    send(200,{text,lang})
  }catch{
    if(!res.destroyed)send(503,{error:'Local macOS speech transcription is not available on this machine.'})
  }finally{waiting--;done()}
}
