// Vitalik Buterin's articles, read from his own site when someone asks about one. Nothing is stored in this repository.
export const SITE='https://vitalik.eth.limo'
const PATH=/^\/general\/\d{4}\/\d{2}\/\d{2}\/[\w.-]+\.html$/
const MAX_TEXT=90000          // about 22,000 tokens; only a handful of articles are longer
const LIST_TTL=3600e3, ARTICLE_TTL=24*3600e3

const ENTITIES={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' ',mdash:'—',ndash:'–',hellip:'…',rsquo:'’',lsquo:'‘',ldquo:'“',rdquo:'”',times:'×'}
export const decode=s=>s.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi,(all,d,h,n)=>{
  const code=d?Number(d):h?parseInt(h,16):0
  return code?(code<0x110000?String.fromCodePoint(code):''):ENTITIES[n]??all
})
const words=s=>(decode(s).normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().match(/[a-z0-9]+/g)||[]).map(w=>w.length>2||/^\d/.test(w)?w.replace(/(?<=[a-z\d])s$/,''):w)
const COMMON=new Set('a an and are article articles about blog buterin by can could do does explain for from has have how i in is it its me my of on or please post posts read s say says tell that the think this to vitalik was what when where which who why will with write wrote you your latest last recent new newest'.split(' '))

export function parseList(html){
  const list=[], seen=new Set()
  const re=/post-meta">\s*([^<]+?)\s*<|<a class="post-link" href="\.?(\/general\/[^"]+)">([\s\S]*?)<\/a>/g
  let date=''
  for(let m;(m=re.exec(html));){
    if(m[1]){date=m[1];continue}
    if(!PATH.test(m[2])||seen.has(m[2]))continue
    seen.add(m[2])
    list.push({path:m[2],title:decode(m[3].replace(/<[^>]+>/g,'')).replace(/\s+/g,' ').trim().slice(0,160),date:m[2].slice(9,19).replaceAll('/','-')})
  }
  return list
}

// Plain text that keeps the shape of the page: headings, lists, table cells and where the pictures were.
export function htmlToText(html){
  const body=html.replace(/<(script|style|svg|title)\b[\s\S]*?<\/\1>/gi,' ').replace(/<!--[\s\S]*?-->/g,' ').replace(/<img\b[^>]*>/gi,' [picture] ')
    .replace(/<h[1-6][^>]*>/gi,'\n\n## ').replace(/<li[^>]*>/gi,'\n- ').replace(/<\/(?:p|h[1-6]|tr|ul|ol|figure|blockquote|div)>|<br\s*\/?>/gi,'\n').replace(/<\/t[dh]>/gi,' | ')
  return decode(body.replace(/<[^>]+>/g,'')).replace(/[ \t]+/g,' ').replace(/\s*\n\s*\n\s*/g,'\n\n').replace(/ ?\n ?/g,'\n').trim()
}

export function articleText(html){
  let body=html.slice(Math.max(0,html.search(/<\/h1>/i)))
  const text=htmlToText(body).replace(/^\s*\d{4} \w{3} \d{2}\s*(?:See all posts)?\s*/,'').trim()
  return text.length>MAX_TEXT?{text:text.slice(0,MAX_TEXT),cut:true}:{text,cut:false}
}

export class Articles {
  constructor({fetchImpl=fetch,now=Date.now}={}){Object.assign(this,{fetch:fetchImpl,now,list:[],listAt:0,loading:null,texts:new Map()})}
  async get(path){
    const r=await this.fetch(SITE+path,{signal:AbortSignal.timeout(12000),headers:{'User-Agent':'eli5'}})
    if(!r.ok)throw new Error(`Article site answered ${r.status}`)
    const html=await r.text()
    if(html.length>12e6)throw new Error('Article is too large')
    return html
  }
  async all(){
    if(this.list.length&&this.now()-this.listAt<LIST_TTL)return this.list
    this.loading??=this.get('/').then(parseList).then(list=>{if(list.length){this.list=list;this.listAt=this.now()}}).finally(()=>{this.loading=null})
    // An old list is better than none while his site is unreachable.
    await this.loading.catch(e=>{if(!this.list.length)throw e})
    return this.list
  }
  // Only addresses on his list are ever fetched.
  async read(path){
    const entry=(await this.all()).find(a=>a.path===path)
    if(!entry)return null
    const kept=this.texts.get(path)
    if(kept&&this.now()-kept.at<ARTICLE_TTL)return kept.article
    const article={...entry,url:SITE+path,...articleText(await this.get(path))}
    if(article.text.length<200)throw new Error('Article came back empty')
    this.texts.set(path,{at:this.now(),article})
    if(this.texts.size>40)this.texts.delete(this.texts.keys().next().value)
    return article
  }
  // Which article a question is about: {match} when it is clear, otherwise the closest titles.
  async find(question){
    const q=String(question||'')
    const link=q.match(/vitalik\.(?:eth\.(?:limo|link)|ca)(\/general\/[\w./-]+?\.html)/i)
    if(!link&&!/\bvitalik|\bbuterin|\barticle|\bblog\b/i.test(q))return null
    const list=await this.all()
    if(link){const match=list.find(a=>a.path===link[1]);if(match)return {match,close:[]}}
    if(/\b(?:latest|last|newest|most recent)\b/i.test(q)&&list.length)return {match:list[0],close:[]}
    const asked=[...new Set(words(q))].filter(w=>!COMMON.has(w))
    if(!asked.length)return {match:null,close:list.slice(0,5)}
    // Rare words say more about which article is meant than common ones.
    const titles=list.map(a=>new Set(words(a.title)))
    const weight=w=>Math.log(1+list.length/(1+titles.filter(t=>t.has(w)).length))
    const scored=list.map((a,i)=>{
      const own=[...titles[i]].filter(w=>!COMMON.has(w)), hit=asked.filter(w=>titles[i].has(w))
      const sum=ws=>ws.reduce((n,w)=>n+weight(w),0)
      return {a,score:hit.length?sum(hit)/Math.max(1,sum(asked))*.5+sum(hit)/Math.max(1,sum(own))*.5:0}
    }).filter(x=>x.score>0).sort((x,y)=>y.score-x.score)
    const [best,second]=scored
    const clear=best&&best.score>=.5&&(!second||best.score-second.score>=.08)
    return {match:clear?best.a:null,close:scored.slice(0,5).map(x=>x.a)}
  }
}
