// Keeps a public eli5 from using up the Claude account behind it, or the computer it runs on.
import {createHmac,randomBytes} from 'node:crypto'
import {mkdirSync,readFileSync,renameSync,writeFileSync} from 'node:fs'
import {dirname} from 'node:path'

const number=(value,fallback)=>{const n=Number(value);return value!==undefined&&value!==''&&Number.isFinite(n)&&n>=0?n:fallback}
export const readLimits=(env=process.env)=>({
  visitorDay:number(env.LIMIT_VISITOR_DAY,100),
  visitor10Min:number(env.LIMIT_VISITOR_10MIN,20),
  addressDay:number(env.LIMIT_ADDRESS_DAY,300),
  allHour:number(env.LIMIT_ALL_HOUR,300),
  allDay:number(env.LIMIT_ALL_DAY,1500),
  dayUsd:number(env.LIMIT_DAY_USD,40),
  replyUsd:number(env.LIMIT_REPLY_USD,.5),
  account5h:number(env.ACCOUNT_5H_MAX,.5),
  accountWeek:number(env.ACCOUNT_WEEK_MAX,.6),
  atOnce:4
})
const MICROS=1e6
const TEN_MIN=600e3, HOUR=3600e3
const WINDOWS={five_hour:'account5h',seven_day:'accountWeek'}

export class Limits {
  constructor({file=null,limits=readLimits(),now=Date.now}={}){
    Object.assign(this,{file,limits,now,active:0,busy:new Set(),recent:[],data:null})
    try{this.data=JSON.parse(readFileSync(file,'utf8'))}catch{}
    if(!this.data?.salt)this.data={salt:randomBytes(16).toString('hex'),day:'',turns:0,usd:0,who:{},account:{}}
    this.today()
  }
  // Visitors are counted under a scrambled name that changes every day; addresses are never stored.
  today(){
    const day=new Date(this.now()).toISOString().slice(0,10)
    if(this.data.day!==day)this.data={salt:randomBytes(16).toString('hex'),day,turns:0,usd:0,who:{},account:this.data.account||{}}
    return this.data
  }
  save(){
    if(!this.file)return
    try{
      mkdirSync(dirname(this.file),{recursive:true})
      writeFileSync(this.file+'.tmp',JSON.stringify(this.data),{mode:0o600});renameSync(this.file+'.tmp',this.file)
    }catch(e){console.warn('Could not save the usage counters:',e.message)}
  }
  name(kind,value){return kind+createHmac('sha256',this.today().salt).update(String(value)).digest('base64url').slice(0,16)}

  // Null while the account has room, otherwise when it is expected to have room again.
  accountFull(){
    for(const [id,limit] of Object.entries(WINDOWS)){
      const w=this.data.account?.[id]
      if(w&&w.resetsAt*1000>this.now()&&(w.used>=this.limits[limit]||w.blocked))return w.resetsAt*1000
    }
    return null
  }
  // Claude Code reports how full the account is with every reply.
  noteAccount(info){
    if(!info||typeof info!=='object')return
    const account=this.data.account={...this.data.account}
    for(const id of Object.keys(WINDOWS)){
      const w=info.unifiedWindows?.[id]
      if(w&&Number.isFinite(w.utilization)&&Number.isFinite(w.resetsAt))account[id]={used:w.utilization,resetsAt:w.resetsAt,blocked:w.status==='rejected'}
      else if(info.rateLimitType===id&&info.status==='rejected'&&Number.isFinite(info.resetsAt))account[id]={used:1,resetsAt:info.resetsAt,blocked:true}
    }
    this.save()
  }

  // Books a question, or says why not. The owner's own computer skips the per-person limits only.
  start({visitor,address,owner=false}){
    const d=this.today(), l=this.limits, t=this.now()
    const no=(reason,until=null)=>({ok:false,reason,until})
    const full=this.accountFull()
    if(full)return no('resting',full)
    const midnight=Date.parse(d.day)+24*HOUR
    const spent=Math.round(d.usd*MICROS)
    const reserved=Math.min(Math.floor(l.replyUsd*MICROS),Math.floor(l.dayUsd*MICROS)-spent)
    if(reserved<=0||d.turns>=l.allDay)return no('today',midnight)
    this.recent=this.recent.filter(r=>t-r.at<HOUR)
    if(this.recent.length>=l.allHour)return no('hour',(this.recent[0]?.at??t)+HOUR)
    const v=this.name('v',visitor), a=this.name('a',address)
    if(!owner){
      if((d.who[v]||0)>=l.visitorDay||(d.who[a]||0)>=l.addressDay)return no('yours',midnight)
      const mine=this.recent.filter(r=>r.v===v&&t-r.at<TEN_MIN)
      if(mine.length>=l.visitor10Min)return no('slow',mine[0].at+TEN_MIN)
    }
    if(this.busy.has(v))return no('one')
    if(this.active>=l.atOnce)return no('busy')
    this.active++;this.busy.add(v)
    this.recent.push({at:t,v})
    d.turns++;d.who[v]=(d.who[v]||0)+1;d.who[a]=(d.who[a]||0)+1
    d.usd=(spent+reserved)/MICROS
    this.save()
    let open=true
    return {ok:true,budgetUsd:reserved/MICROS,left:owner?null:Math.max(0,l.visitorDay-d.who[v]),finish:usd=>{
      if(!open)return
      open=false;this.active--;this.busy.delete(v)
      const today=this.today()
      if(today===d&&Number.isFinite(usd)&&usd>=0){
        d.usd=(Math.round(d.usd*MICROS)-reserved+Math.round(usd*MICROS))/MICROS
        this.save()
      }
    }}
  }
  // Cheap requests (voice, microphone) only cost computer time, so they get a simple daily cap.
  allow(kind,{visitor,address},max){
    const d=this.today()
    for(const key of [this.name(kind,visitor),this.name(kind+'a',address)]){
      const cap=key.startsWith(kind+'a')?max*3:max
      if((d.who[key]||0)>=cap)return false
    }
    for(const key of [this.name(kind,visitor),this.name(kind+'a',address)])d.who[key]=(d.who[key]||0)+1
    return true
  }
  status(){const d=this.today();return {day:d.day,questions:d.turns,usd:Number(d.usd.toFixed(3)),limits:this.limits,account:d.account,active:this.active}}
}
