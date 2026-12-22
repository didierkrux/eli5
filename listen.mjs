import {access} from 'node:fs/promises'
import {constants} from 'node:fs'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {fileURLToPath} from 'node:url'

const execute=promisify(execFile)
const transcribeBin=fileURLToPath(new URL('./work/transcribe',import.meta.url))
// "auto" transcribes in both languages and keeps the better match.
const LOCALES={auto:'fr_FR,en_US',fr:'fr_FR',en:'en_US','auto-es':'es_ES,en_US',es:'es_ES'}
// A speech helper built before Spanish was added weighs only French and English, so it always distrusts Spanish.
// Until it is rebuilt, judge its two candidates here: how sure each one is, and whether its words belong to its language.
const COMMON={
  es:new Set('el la los las un una de del que y en es no sí si me mi tu te se lo por para con como qué cómo muy más pero soy estoy tengo quiero puedo sé eso esto hola gracias bien yo'.split(' ')),
  en:new Set('the a an of and in is it to i you my your he she we they do does not no yes am are was have has would like want can this that what how hello thanks please good for with'.split(' '))
}
export function pickCandidate(out,wanted){
  if(!wanted.includes('es')||!out.candidates?.length||out.weighed?.includes('es'))return out
  const score=({text,lang,confidence})=>{
    if(!text)return 0
    const words=text.toLowerCase().match(/\p{L}+/gu)||[]
    const other=lang==='es'?'en':'es'
    const hits=l=>words.filter(w=>COMMON[l].has(w)||l==='es'&&/[ñáéíóú]/.test(w)).length
    return confidence*(.5+.5*(hits(lang)+.5)/(hits(lang)+hits(other)+1))
  }
  return out.candidates.reduce((best,c)=>score(c)>score(best)?c:best)
}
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
    const locales=LOCALES[req.headers['x-meebit-lang']]||'en_US'
    const job=execute(transcribeBin,[locales],{timeout:15000,maxBuffer:65536})
    res.on('close',()=>{if(!res.writableEnded)job.child.kill()})
    job.child.stdin.on('error',()=>{})
    job.child.stdin.end(Buffer.concat(chunks))
    const {stdout}=await job
    const heard=JSON.parse(stdout)
    const {text,lang}=locales.includes(',')?pickCandidate(heard,locales):heard
    send(200,{text,lang})
  }catch{
    if(!res.destroyed)send(503,{error:'Local macOS speech transcription is not available on this machine.'})
  }finally{waiting--;done()}
}
