// The picture board. Draws one scene, then reveals its pieces as Eli talks about them.
import {emoji} from './emoji.js'
const el=(tag,cls='',...kids)=>{const n=document.createElement(tag);if(cls)n.className=cls;n.append(...kids.filter(k=>k!=null&&k!==''));return n}
const SVG='http://www.w3.org/2000/svg'
const svg=(tag,attrs={},...kids)=>{const n=document.createElementNS(SVG,tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v);n.append(...kids);return n}
const tone=i=>`t${i%5}`
const number=n=>Math.abs(n)>=1e15?String(n):n.toLocaleString('en-US',{maximumFractionDigits:Math.abs(n)<10?2:Math.abs(n)<1000?1:0})
const picture=(icon,cls='icon')=>emoji(icon,cls)
// A picture placed on the page like a sticker, each at its own slight angle.
const sticker=(icon,i)=>emoji(icon,'icon sticker k'+i%4)

// A toy fingerprint: four characters that change completely when anything in the block changes.
export function fingerprint(text){
  let h=2166136261
  for(const c of text)h=Math.imul(h^c.codePointAt(0),16777619)
  h^=h>>>13;h=Math.imul(h,1540483477);h^=h>>>15
  return (h>>>0).toString(16).padStart(8,'0').slice(0,4)
}
// Each block holds the fingerprint of the one before, so a change shows in every block after it.
export function chainState(labels,changed=new Set()){
  let before='0000', truth='0000', broken=false
  return labels.map((label,i)=>{
    const prev=truth
    truth=fingerprint(prev+label)
    const own=changed.has(i)?fingerprint(prev+label+'!'):truth
    const fits=i===0||before===prev
    if(!fits)broken=true
    before=own
    return {prev,own,fits,bad:broken||changed.has(i)}
  })
}
// Constant product: what you get for paying `pay` of the first token.
export function trade(a,b,pay){
  const nextA=a+pay, nextB=a*b/nextA
  return {a:nextA,b:nextB,get:b-nextB,price:nextB/nextA}
}

function chain(scene,box){
  const wrap=el('div','chain'), hint=el('p','hint'), changed=new Set()
  const blocks=scene.items.map((item,i)=>{
    const b=el('button','block '+tone(0));b.type='button';b.dataset.id=item.id
    const text=el('strong','',item.label), prev=el('code'), own=el('code')
    b.append(el('span','blockNo',`Block ${i+1}`),picture(item.icon),text,
      el('span','print',el('small','','Previous'),prev),el('span','print',el('small','','Fingerprint'),own))
    b.onclick=()=>{changed.has(i)?changed.delete(i):(changed.clear(),changed.add(i));draw()}
    return {b,text,prev,own}
  })
  const links=blocks.slice(1).map(()=>el('i','link'))
  blocks.forEach(({b},i)=>{if(i){links[i-1].dataset.with=scene.items[i].id;wrap.append(links[i-1])}wrap.append(b)})
  function draw(){
    chainState(scene.items.map(x=>x.label),changed).forEach((s,i)=>{
      const {b,text,prev,own}=blocks[i]
      prev.textContent=i?s.prev:'none';own.textContent=s.own
      b.classList.toggle('changed',changed.has(i));b.classList.toggle('bad',s.bad)
      text.textContent=scene.items[i].label+(changed.has(i)?' (changed!)':'')
      if(i)links[i-1].classList.toggle('broken',!s.fits)
    })
    const at=[...changed][0]
    hint.textContent=at===undefined?'Tap a block to tamper with it.'
      :at===blocks.length-1?'Its fingerprint changed. The next block will notice. Tap it again to undo.'
      :`Block ${at+2} still remembers the old fingerprint, so the chain breaks there. Tap again to undo.`
  }
  draw();box.append(wrap,hint)
}

function pairs(scene,box){
  const wrap=el('div','pairs',el('div','pairHead',el('span','','In everyday life'),el('span'),el('span','','On Ethereum')))
  scene.items.forEach((x,i)=>{
    const row=el('div','pair',el('div','card',sticker(x.icon,i),el('strong','',x.label)),el('i','same','='),el('div','card',sticker(x.icon2,i+2),el('strong','',x.label2)))
    row.dataset.id=x.id;wrap.append(row)
  })
  box.append(wrap)
}
function stack(scene,box){
  const wrap=el('div','stack')
  scene.items.forEach((x,i)=>{const n=el('div','layer',sticker(x.icon,i),el('div','',el('strong','',x.label),x.note?el('span','',x.note):null));n.dataset.id=x.id;wrap.append(n)})
  box.append(wrap)
}
function compare(scene,box){
  const wrap=el('div','compare')
  scene.items.forEach((x,i)=>{const n=el('div','col',el('div','colHead',sticker(x.icon,i),el('strong','',x.label)),el('ul','',...x.points.map(p=>el('li','',p))));n.dataset.id=x.id;wrap.append(n)})
  box.append(wrap)
}

function pool(scene,box){
  const [A,B]=scene.items, start=B.value/A.value
  const jars=[A,B].map((x,i)=>{
    const fill=el('i','fill '+tone(i)), amount=el('b')
    const n=el('div','jar',el('div','glass',fill,picture(x.icon)),amount,el('strong','',x.label));n.dataset.id=x.id
    return {n,fill,amount}
  })
  const range=el('input');Object.assign(range,{type:'range',min:-60,max:60,value:0,step:1});range.setAttribute('aria-label',`Trade ${A.label} against ${B.label}`)
  const deal=el('p','deal'), price=el('p','price')
  function draw(){
    const v=Number(range.value)/60
    // Left buys the first token, right sells it.
    const pay=v>=0?A.value*v:-A.value*(-v)/(1-v), t=trade(A.value,B.value,pay)
    ;[[t.a,A.value],[t.b,B.value]].forEach(([now,was],i)=>{jars[i].fill.style.height=Math.min(100,50*now/was)+'%';jars[i].amount.textContent=number(now)})
    deal.textContent=!v?'Slide to trade with the pool.':v>0?`You put in ${number(pay)} ${A.label} and take out ${number(t.get)} ${B.label}.`:`You put in ${number(-t.get)} ${B.label} and take out ${number(-pay)} ${A.label}.`
    const change=Math.round((t.price/start-1)*100)
    price.replaceChildren(`1 ${A.label} = `,el('b','',`${number(t.price)} ${B.label}`),change?el('span',change>0?'up':'down',` ${change>0?'+':''}${change}%`):'')
  }
  range.oninput=draw;draw()
  box.append(el('div','pool',jars[0].n,el('div','poolMid',price,range,deal),jars[1].n))
}

function chart(scene,box){
  const max=Math.max(...scene.items.map(x=>Math.abs(x.value)),1e-9), show=x=>scene.unit==='$'?`$${number(x.value)}`:`${number(x.value)}${scene.unit==='%'?'%':scene.unit?' '+scene.unit:''}`
  if(scene.style==='line'&&scene.items.length>2&&scene.items.every(x=>x.value>=0)){
    const small=box.clientWidth<520, W=small?340:640,H=small?260:300,pad=small?34:46,n=scene.items.length
    const at=scene.items.map((x,i)=>[pad+i*(W-2*pad)/(n-1),H-52-(H-110)*x.value/max])
    const s=svg('svg',{viewBox:`0 0 ${W} ${H}`,class:'line',role:'img','aria-label':scene.items.map(x=>`${x.label}: ${show(x)}`).join(', ')},svg('path',{d:'M'+at.map(p=>p.join(' ')).join('L')}))
    scene.items.forEach((x,i)=>{
      const g=svg('g',{},svg('circle',{cx:at[i][0],cy:at[i][1],r:9}));g.dataset.id=x.id
      for(const [dy,text,c] of [[-18,show(x),'v'],[H-18-at[i][1],x.label.slice(0,small?9:14),'l']]){const t=svg('text',{x:at[i][0],y:at[i][1]+dy,'text-anchor':'middle',class:c});t.textContent=text;g.append(t)}
      s.append(g)
    })
    return box.append(s)
  }
  const wrap=el('div','bars')
  scene.items.forEach((x,i)=>{
    const bar=el('i','bar '+tone(i));bar.style.setProperty('--w',Math.max(2,100*Math.abs(x.value)/max)+'%')
    const n=el('div','barRow',el('span','barName',picture(x.icon),x.label),el('span','track',bar,el('b','',show(x))));n.dataset.id=x.id;wrap.append(n)
  })
  box.append(wrap)
}

function map(scene,box){
  const wrap=el('div','map '+scene.layout), lines=svg('svg',{class:'wires','aria-hidden':'true'}), tags=el('div','tags')
  const nodes=new Map(scene.items.map((x,i)=>{const n=el('div','node',sticker(x.icon,i),el('strong','',x.label),x.note?el('span','',x.note):null);n.dataset.id=x.id;return [x.id,n]}))
  wrap.append(lines,...nodes.values(),tags)
  const links=scene.links.map(l=>{
    const path=svg('path',{class:'wire'}), dot=svg('circle',{r:6,class:'dot'}), tag=l.label?el('span','tag',l.label):null
    lines.append(path,dot);if(tag)tags.append(tag)
    for(const n of [path,dot,tag])if(n)n.dataset.both=l.from+' '+l.to
    return {...l,path,dot,tag,twin:scene.links.some(o=>o.from===l.to&&o.to===l.from)}
  })
  function place(){
    const W=wrap.clientWidth, n=scene.items.length
    if(!W)return
    const tall=W<560, size=Math.min(tall?112:150,W/(tall?2.9:3.4))
    let spots, H
    // On a phone, a map is a list: icons in one column with their text beside them.
    const column=tall, order=new Map(scene.items.map((x,i)=>[x.id,i])), taken=new Map()
    wrap.classList.toggle('column',column)
    if(column){
      H=n*112-20;spots=scene.items.map((_,i)=>[74,36+i*112])
    }else if(scene.layout==='row'){
      const per=n<=4?n:Math.ceil(n/2), rows=Math.ceil(n/per)
      {H=rows>1?400:Math.max(170,Math.min(270,(box.closest('#board')?.clientHeight||999)-76));spots=scene.items.map((_,i)=>{const r=Math.floor(i/per),c=i%per,count=Math.min(per,n-r*per);const k=r%2?count-1-c:c;return [W*(k+.5)/(r%2&&count<per?per:count)+(r%2&&count<per?W*(per-count)/per:0),H*(r+.5)/rows]})}
    }else if(scene.layout==='hub'){
      // The hub in the middle, the others in two columns, so that nothing sits on top of the text below an icon.
      const right=Math.ceil((n-1)/2), left=n-1-right
      H=Math.max(290,right*165)
      spots=scene.items.map((_,i)=>i===0?[W/2,H/2]:i<=right?[W-size/2-4,H*(i-.5)/right]:[size/2+4,H*(n-i-.5)/left])
    }else{
      H=Math.min(470,Math.max(400,W*.52))
      spots=scene.items.map((_,i)=>{const turn=-Math.PI/2+i*2*Math.PI/n+(n===2?Math.PI/2:0);return [W/2+Math.cos(turn)*(W/2-size/2-4),H/2+Math.sin(turn)*(H/2-62)]})
    }
    wrap.style.height=H+'px';lines.setAttribute('viewBox',`0 0 ${W} ${H}`);lines.setAttribute('width',W);lines.setAttribute('height',H)
    const at=new Map()
    scene.items.forEach((x,i)=>{const node=nodes.get(x.id);node.style.width=column?W-44+'px':size+'px';node.style.left=spots[i][0]+'px';node.style.top=spots[i][1]+'px';at.set(x.id,column?spots[i]:[spots[i][0],spots[i][1]-(node.offsetHeight/2-32)])})
    for(const l of links){
      const a=at.get(l.from),b=at.get(l.to), dx=b[0]-a[0],dy=b[1]-a[1],d=Math.hypot(dx,dy)||1, ux=dx/d,uy=dy/d, gap=Math.min(column?34:42,d/3)
      const p=[a[0]+ux*gap,a[1]+uy*gap],q=[b[0]-ux*(gap+6),b[1]-uy*(gap+6)], far=Math.abs(order.get(l.from)-order.get(l.to))>1
      // Links that skip a neighbour curve around it.
      const bend=column?(far?Math.sign(dy)*(50+16*Math.min(4,d/112)):l.twin?26:0):far&&scene.layout==='row'&&Math.abs(dy)<60?-140*Math.sign(ux):l.twin?28:0
      const c=[(p[0]+q[0])/2-uy*bend,(p[1]+q[1])/2+ux*bend], track=`M${p[0]} ${p[1]}Q${c[0]} ${c[1]} ${q[0]} ${q[1]}`
      l.path.setAttribute('d',track);l.dot.style.offsetPath=`path("${track}")`
      if(l.tag&&column){
        const low=Math.max(order.get(l.from),order.get(l.to)), x=taken.get(low)||90
        l.tag.style.left=x+'px';l.tag.style.top=spots[low][1]-56+'px';taken.set(low,x+l.tag.offsetWidth+6)
      }else if(l.tag){l.tag.style.left=(p[0]+2*c[0]+q[0])/4+'px';l.tag.style.top=(p[1]+2*c[1]+q[1])/4+'px'}
    }
  }
  box.append(wrap)
  const watch=new ResizeObserver(place);watch.observe(wrap)
  return ()=>watch.disconnect()
}

const DRAW={chain,pairs,stack,compare,pool,chart,map}
export function createBoard(root){
  let clean=null, scene=null
  const all=()=>[...root.querySelectorAll('[data-id],[data-both],[data-with]')]
  const mark=(shown,now)=>{
    for(const n of all()){
      const needs=n.dataset.both?.split(' ')||[n.dataset.id||n.dataset.with]
      n.classList.toggle('shown',needs.every(id=>shown.has(id)))
      n.classList.toggle('now',!!n.dataset.id&&now.has(n.dataset.id))
    }
  }
  return {
    get scene(){return scene},
    draw(next){
      if(next.kind==='keep'&&scene)return false
      clean?.();clean=null
      scene=next.kind==='keep'?null:next
      root.replaceChildren()
      if(!scene)return true
      root.append(el('h2','',scene.title))
      const box=el('div','scene is-'+scene.kind);root.append(box)
      clean=DRAW[scene.kind](scene,box)||null
      root.scrollTop=0
      return true
    },
    clear(){clean?.();clean=null;scene=null;root.replaceChildren()},
    reveal(ids,now){
      mark(new Set(ids),new Set(now))
      const first=[...root.querySelectorAll('.now')][0]
      if(first&&root.scrollHeight>root.clientHeight+8){
        const r=first.getBoundingClientRect(),b=root.getBoundingClientRect()
        if(r.top<b.top||r.bottom>b.bottom)root.scrollBy({top:r.top-b.top-60,behavior:'smooth'})
      }
    },
    revealAll(){if(scene)mark(new Set(scene.items.map(x=>x.id)),new Set())},
    // For Claude: what the learner is looking at.
    describe(){return scene?`${scene.kind} “${scene.title}”: `+scene.items.map(x=>`${x.id}=${x.label}${x.label2?' / '+x.label2:''}`).join(', '):''}
  }
}
