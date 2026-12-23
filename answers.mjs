// Answers worth keeping: the home page questions, the article summaries, and the follow-ups Eli himself suggests.
// Each is written by Claude once per level, then reused for everyone.
import {mkdirSync,readFileSync,renameSync,writeFileSync} from 'node:fs'
import {dirname} from 'node:path'

const MAX=3000, KEEP_MS=120*24*3600e3
export class Answers {
  constructor({file=null,version='1',now=Date.now}={}){
    Object.assign(this,{file,version,now,map:new Map(),making:new Map()})
    try{
      const saved=JSON.parse(readFileSync(file,'utf8'))
      if(saved.version===version)this.map=new Map(saved.answers)
    }catch{}
  }
  get(key){
    const kept=this.map.get(key)
    if(!kept)return null
    if(this.now()-kept.at>KEEP_MS){this.map.delete(key);return null}
    return kept.answer
  }
  set(key,answer){
    this.map.delete(key);this.map.set(key,{at:this.now(),answer})
    while(this.map.size>MAX)this.map.delete(this.map.keys().next().value)
    if(!this.file)return
    try{
      mkdirSync(dirname(this.file),{recursive:true})
      writeFileSync(this.file+'.tmp',JSON.stringify({version:this.version,answers:[...this.map]}));renameSync(this.file+'.tmp',this.file)
    }catch(e){console.warn('Could not save the answers:',e.message)}
  }
}
export const replay=(answer,emit)=>{
  if(answer.scene)emit({type:'scene',scene:answer.scene})
  for(const beat of answer.beats)emit({type:'beat',...beat})
}
