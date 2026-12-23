// Any article on the web, read when someone asks about it. Nothing is stored in this repository.
// eli5 runs on a computer at home, so it must never be talked into fetching something on that network:
// only https, only public addresses, and the connection goes to the very address that was checked.
import dns from 'node:dns/promises'
import https from 'node:https'
import net from 'node:net'
import zlib from 'node:zlib'
import {decode,htmlToText} from './articles.mjs'

const MAX_BYTES=3e6, MAX_TEXT=90000, KEEP_MS=24*3600e3
const blocked=new net.BlockList()
for(const [a,n] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.88.99.0',24],['192.168.0.0',16],['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',3]])blocked.addSubnet(a,n,'ipv4')
for(const [a,n] of [['::',127],['64:ff9b::',96],['2001:db8::',32],['fc00::',7],['fe80::',10],['ff00::',8]])blocked.addSubnet(a,n,'ipv6')
export function isPublicAddress(ip){
  const kind=net.isIP(ip)
  if(!kind)return false
  // An IPv4 address written as IPv6 is judged as the IPv4 address it is.
  const inside=kind===6&&ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i)
  if(inside)return isPublicAddress(inside[1])
  if(kind===6&&/^::ffff:/i.test(ip))return false
  return !blocked.check(ip,kind===4?'ipv4':'ipv6')
}

const NOT_PUBLIC=new Set(['local','localhost','internal','intranet','lan','home','corp','arpa','test','invalid','example','onion'])
// The one spelling of an address: https, a real public name, no sign-in, no port, no fragment. Null if it is not one.
export function normalizeUrl(input){
  let s=typeof input==='string'?input.trim().replace(/^\/+/,''):''
  if(!s||s.length>2000||/[\s<>"\\^`{|}]/.test(s))return null
  s=/^https?:\/*/i.test(s)?s.replace(/^https?:\/*/i,'https://'):/^[a-z][a-z0-9+.-]*:/i.test(s)&&!/^[a-z0-9.-]+:\d/i.test(s)?'':'https://'+s
  let u
  try{u=new URL(s)}catch{return null}
  const labels=u.hostname.split('.')
  if(u.protocol!=='https:'||u.username||u.password||u.port||net.isIP(u.hostname)||u.hostname.startsWith('['))return null
  if(u.hostname.length>253||labels.length<2||!labels.every(l=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(l))||/^\d+$/.test(labels.at(-1))||NOT_PUBLIC.has(labels.at(-1)))return null
  u.hash=''
  return u.href
}

// One page, from a public address only. Each redirect is checked like the first address.
export async function fetchPublic(url,{lookup=dns.lookup,request=https.request,hops=4,timeoutMs=12000}={}){
  const u=new URL(url)
  const found=await lookup(u.hostname,{all:true}).catch(()=>[])
  if(!found.length)throw new Error('That address does not exist.')
  if(!found.every(a=>isPublicAddress(a.address)))throw new Error('That address is not on the public web.')
  const pin=found[0]
  const reply=await new Promise((ok,no)=>{
    const req=request({host:u.hostname,servername:u.hostname,port:443,path:u.pathname+u.search,method:'GET',timeout:timeoutMs,
      headers:{'User-Agent':'eli5 (reads one article when a person asks for it)',Accept:'text/html,application/xhtml+xml,text/plain;q=0.8','Accept-Encoding':'gzip, br','Accept-Language':'en'},
      // The address that was just checked, not a second look-up that could answer differently.
      lookup:(host,options,done)=>options?.all?done(null,[{address:pin.address,family:pin.family}]):done(null,pin.address,pin.family)
    },res=>{
      const fail=why=>{res.destroy();no(new Error(why))}
      if([301,302,303,307,308].includes(res.statusCode)&&res.headers.location){res.resume();return ok({to:res.headers.location})}
      if(res.statusCode!==200)return fail(`That site answered ${res.statusCode}.`)
      if(!/^(?:text\/html|application\/xhtml\+xml|text\/plain)\b/i.test(res.headers['content-type']||''))return fail('That address is not a page of text.')
      const packed=String(res.headers['content-encoding']||'').toLowerCase()
      const stream=packed==='gzip'?res.pipe(zlib.createGunzip()):packed==='br'?res.pipe(zlib.createBrotliDecompress()):packed==='deflate'?res.pipe(zlib.createInflate()):res
      const chunks=[];let size=0
      stream.on('data',c=>{size+=c.length;if(size>MAX_BYTES)return fail('That page is too large.');chunks.push(c)})
      stream.on('end',()=>ok({html:Buffer.concat(chunks).toString('utf8')}))
      stream.on('error',()=>fail('That page could not be read.'))
    })
    const clock=setTimeout(()=>req.destroy(new Error('That site took too long.')),timeoutMs+3000)
    req.on('timeout',()=>req.destroy(new Error('That site took too long.')))
    req.on('error',e=>no(/took too long|answered|not a page|too large|could not be read/.test(e.message)?e:new Error('That site could not be reached.')))
    req.on('close',()=>clearTimeout(clock))
    req.end()
  })
  if(reply.html!==undefined)return {html:reply.html,url:u.href}
  const next=hops>0&&normalizeUrl(new URL(reply.to,u).href)
  if(!next)throw new Error('That address leads somewhere eli5 does not go.')
  return fetchPublic(next,{lookup,request,hops:hops-1,timeoutMs})
}

// The title and the words of a page, without its menus, scripts and forms.
export function pageText(html){
  const meta=name=>html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${name}["'][^>]*content=["']([^"']+)`,'i'))?.[1]
  const title=decode((meta('og:title')||html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]||'').replace(/<[^>]+>/g,'')).replace(/\s+/g,' ').trim().slice(0,160)
  const body=html.replace(/<!--[\s\S]*?-->/g,' ').replace(/<(script|style|svg|noscript|template|iframe|nav|header|footer|aside|form|button|select|title)\b[\s\S]*?<\/\1>/gi,' ')
  const largest=tag=>[...body.matchAll(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`,'gi'))].map(m=>htmlToText(m[1])).sort((a,b)=>b.length-a.length)[0]||''
  const whole=largest('body')||htmlToText(body)
  // The article itself when the page marks it, unless that leaves out most of the words.
  const text=[largest('article'),largest('main')].find(t=>t.length>=600&&t.length>=whole.length*.3)||whole
  return {title,...(text.length>MAX_TEXT?{text:text.slice(0,MAX_TEXT),cut:true}:{text,cut:false})}
}

export class Pages {
  constructor({get=fetchPublic,now=Date.now}={}){Object.assign(this,{get,now,kept:new Map()})}
  async read(url){
    const kept=this.kept.get(url)
    if(kept&&this.now()-kept.at<KEEP_MS)return kept.page
    const {html,url:final}=await this.get(url)
    const host=new URL(final).hostname.replace(/^www\./,''), {title,text,cut}=pageText(html)
    if(text.length<400)throw new Error('There is no article to read at that address.')
    const page={url,host,title:title||host,date:null,text,cut}
    this.kept.set(url,{at:this.now(),page})
    if(this.kept.size>40)this.kept.delete(this.kept.keys().next().value)
    return page
  }
}
