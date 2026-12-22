import {mkdir,readFile,rename,writeFile} from 'node:fs/promises'
import {basename,dirname,join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {labels} from './app/actions.js'
import {DEFAULT_MEEBIT_ID} from './meebits.mjs'

const defaultPath=join(process.cwd(),'work','memory.json')
const VALID_BRAINS=new Set(['auto','demo','claude','gemini','openai','codex'])

const defaults=()=>({
  characterId:DEFAULT_MEEBIT_ID,
  wallet:null,
  ownedIds:[],
  voice:'Français',
  bargeIn:true,
  brain:'auto',
  project:basename(process.cwd()),
  tutor:{active:false,topic:'',targetLevel:4,skills:[]},
  bellRule:{moves:['wave'],line:'',delivery:'sequence'},
  memories:[]
})

export class MemoryStore {
  constructor(filePath=defaultPath){
    this.filePath=filePath
    this.data=defaults()
    this.loaded=false
    this.writeQueue=Promise.resolve()
  }
  async load(){
    if(this.loaded)return this.data
    try{
      const text=await readFile(this.filePath,'utf8')
      const raw=JSON.parse(text)
      const base=defaults()
      const charId=Number.isInteger(raw.characterId)&&raw.characterId>=1&&raw.characterId<=20000
        ? raw.characterId
        : base.characterId
      this.data={
        characterId:charId,
        wallet:raw.wallet===null||(typeof raw.wallet==='string'&&/^0x[0-9a-fA-F]{40}$/.test(raw.wallet))
          ? (raw.wallet?raw.wallet.toLowerCase():null)
          : null,
        ownedIds:Array.isArray(raw.ownedIds)?raw.ownedIds.filter(n=>Number.isInteger(n)&&n>=1&&n<=20000).slice(0,20):[],
        voice:typeof raw.voice==='string'&&/^[\p{L}\p{N} ()_-]{1,40}$/u.test(raw.voice)?raw.voice:base.voice,
        bargeIn:typeof raw.bargeIn==='boolean'?raw.bargeIn:base.bargeIn,
        brain:typeof raw.brain==='string'&&VALID_BRAINS.has(raw.brain)?raw.brain:'auto',
        project:typeof raw.project==='string'&&raw.project.trim()&&raw.project.length<=120?raw.project.trim():base.project,
        tutor:raw.tutor&&typeof raw.tutor==='object'?{
          active:!!raw.tutor.active,
          topic:typeof raw.tutor.topic==='string'?raw.tutor.topic.slice(0,120):'',
          targetLevel:Number.isInteger(raw.tutor.targetLevel)?raw.tutor.targetLevel:4,
          skills:Array.isArray(raw.tutor.skills)?raw.tutor.skills.slice(0,10):[]
        }:base.tutor,
        memories:Array.isArray(raw.memories)?raw.memories.slice(-40):[],
        bellRule:(()=>{
          const br=raw.bellRule&&Array.isArray(raw.bellRule.moves)?raw.bellRule:base.bellRule
          const migrated=br.moves.filter(k=>typeof k==='string'&&Object.hasOwn(labels,k)).slice(0,8)
          return {
            moves:migrated.length?migrated:['wave'],
            line:typeof br.line==='string'?br.line.slice(0,960):'',
            delivery:['moving','still','sequence'].includes(br.delivery)?br.delivery:'sequence'
          }
        })()
      }
    }catch(err){
      if(err?.code!=='ENOENT'){
        await rename(this.filePath,`${this.filePath}.corrupt.${Date.now()}`).catch(()=>{})
      }
      this.data=defaults()
    }
    this.loaded=true
    return this.data
  }
  async save(){
    const payload=JSON.stringify(this.data,null,2)
    const run=this.writeQueue.then(async()=>{
      await mkdir(dirname(this.filePath),{recursive:true})
      const tmp=`${this.filePath}.${process.pid}.${Date.now()}.tmp`
      await writeFile(tmp,payload,'utf8')
      await rename(tmp,this.filePath)
    })
    this.writeQueue=run.catch(()=>{})
    return run
  }
  async snapshot(){
    await this.load()
    return structuredClone(this.data)
  }
  async addMemory(text,brain='assistant'){
    await this.load()
    const clean=String(text||'').trim().slice(0,240)
    if(!clean)return null
    const existing=this.data.memories.find(m=>m.text.toLowerCase()===clean.toLowerCase())
    if(existing)return existing
    const item={id:randomUUID().slice(0,8),text:clean,brain,createdAt:new Date().toISOString()}
    this.data.memories.push(item)
    if(this.data.memories.length>40)this.data.memories.shift()
    await this.save()
    return item
  }
  async removeMemory(id){
    await this.load()
    const before=this.data.memories.length
    this.data.memories=this.data.memories.filter(m=>m.id!==id)
    if(this.data.memories.length!==before)await this.save()
    return this.data.memories.length!==before
  }
  async clearMemories(){
    await this.load()
    this.data.memories=[]
    await this.save()
  }
  async setBellRule(bellRule){
    await this.load()
    this.data.bellRule={
      moves:Array.isArray(bellRule?.moves)&&bellRule.moves.length?bellRule.moves.slice(0,8):['wave'],
      line:typeof bellRule?.line==='string'?bellRule.line.slice(0,960):'',
      delivery:['moving','still','sequence'].includes(bellRule?.delivery)?bellRule.delivery:'sequence'
    }
    await this.save()
    return this.data.bellRule
  }
  async setPrefs(patch={}){
    await this.load()
    if(Number.isInteger(patch.characterId)&&patch.characterId>=1&&patch.characterId<=20000)this.data.characterId=patch.characterId
    if(patch.wallet===null||(typeof patch.wallet==='string'&&/^0x[0-9a-fA-F]{40}$/.test(patch.wallet))){
      this.data.wallet=patch.wallet?patch.wallet.toLowerCase():null
    }
    if(Array.isArray(patch.ownedIds)){
      this.data.ownedIds=[...new Set(patch.ownedIds.filter(n=>Number.isInteger(n)&&n>=1&&n<=20000))].slice(0,20)
    }
    if(typeof patch.voice==='string'&&/^[\p{L}\p{N} ()_-]{1,40}$/u.test(patch.voice))this.data.voice=patch.voice
    if(typeof patch.bargeIn==='boolean')this.data.bargeIn=patch.bargeIn
    if(typeof patch.brain==='string'&&VALID_BRAINS.has(patch.brain))this.data.brain=patch.brain
    if(typeof patch.project==='string'&&patch.project.trim()&&patch.project.length<=120)this.data.project=patch.project.trim()
    await this.save()
    return this.snapshot()
  }
  async setTutor(update={}){
    await this.load()
    const cur=this.data.tutor||defaults().tutor
    const incomingTopic=typeof update.topic==='string'?update.topic.trim().slice(0,120):''
    const topicChanged=!!incomingTopic&&incomingTopic.toLowerCase()!==(cur.topic||'').toLowerCase()
    const nextTopic=incomingTopic||cur.topic
    const nextSkills=Array.isArray(update.skills)&&update.skills.length
      ? update.skills.slice(0,10).filter(s=>s&&typeof s.name==='string'&&s.name.trim()).map(s=>({
          name:s.name.trim().slice(0,60),
          level:Math.max(0,Math.min(5,Math.round(Number(s.level)||0))),
          focus:!!s.focus
        }))
      : topicChanged?[]:cur.skills
    const next={
      active:typeof update.active==='boolean'?update.active:cur.active,
      topic:nextTopic,
      targetLevel:Number.isInteger(update.targetLevel)?Math.max(1,Math.min(5,update.targetLevel)):cur.targetLevel,
      skills:nextSkills
    }
    this.data.tutor=next
    await this.save()
    return structuredClone(this.data.tutor)
  }
  async clearTutor(){
    await this.load()
    this.data.tutor=defaults().tutor
    await this.save()
    return structuredClone(this.data.tutor)
  }
}
