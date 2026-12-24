// The picture that comes with a shared link: Eli, and the article's title in his speech bubble.
// Drawn here from two prepared pictures (tools/make-card.cjs): the background, and the letters in each size.
import {readFileSync} from 'node:fs'
import {deflate,inflateSync} from 'node:zlib'
import {promisify} from 'node:util'

const squeeze=promisify(deflate)
const file=name=>new URL('./assets/card/'+name,import.meta.url)
const SIGNATURE=Buffer.from([137,80,78,71,13,10,26,10])
const TABLE=Uint32Array.from({length:256},(_,n)=>{for(let k=0;k<8;k++)n=n&1?0xedb88320^(n>>>1):n>>>1;return n>>>0})
const crc=b=>{let c=0xffffffff;for(const x of b)c=TABLE[(c^x)&255]^(c>>>8);return (c^0xffffffff)>>>0}

// Reads the plain PNG files made by the tool: 8 bits a channel, not interlaced.
export function decodePng(b){
  const width=b.readUInt32BE(16), height=b.readUInt32BE(20), n={0:1,2:3,6:4}[b[25]], parts=[]
  if(!b.subarray(0,8).equals(SIGNATURE)||b[24]!==8||!n||b[28])throw new Error('Unsupported PNG')
  for(let i=8;i<b.length;){const size=b.readUInt32BE(i);if(b.toString('latin1',i+4,i+8)==='IDAT')parts.push(b.subarray(i+8,i+8+size));i+=size+12}
  const raw=inflateSync(Buffer.concat(parts)), row=width*n, data=Buffer.alloc(row*height)
  for(let y=0;y<height;y++){
    const kind=raw[y*(row+1)], from=y*(row+1)+1, to=y*row
    for(let x=0;x<row;x++){
      const a=x>=n?data[to+x-n]:0, up=y?data[to+x-row]:0, c=x>=n&&y?data[to+x-row-n]:0
      let add=0
      if(kind===1)add=a
      else if(kind===2)add=up
      else if(kind===3)add=(a+up)>>1
      else if(kind===4){const p=a+up-c,pa=Math.abs(p-a),pb=Math.abs(p-up),pc=Math.abs(p-c);add=pa<=pb&&pa<=pc?a:pb<=pc?up:c}
      data[to+x]=raw[from+x]+add
    }
  }
  return {width,height,channels:n,data}
}
export async function encodePng({width,height,channels,data}){
  const row=width*channels, raw=Buffer.alloc((row+1)*height)
  // Each row is stored as its difference from the one above, which suits large flat areas.
  for(let y=0;y<height;y++){
    raw[y*(row+1)]=2
    for(let x=0;x<row;x++)raw[y*(row+1)+1+x]=data[y*row+x]-(y?data[(y-1)*row+x]:0)
  }
  const head=Buffer.alloc(13);head.writeUInt32BE(width,0);head.writeUInt32BE(height,4);head[8]=8;head[9]={1:0,3:2,4:6}[channels]
  const chunk=(name,body)=>{const out=Buffer.alloc(body.length+12);out.writeUInt32BE(body.length,0);out.write(name,4,'latin1');body.copy(out,8);out.writeUInt32BE(crc(out.subarray(4,-4)),body.length+8);return out}
  return Buffer.concat([SIGNATURE,chunk('IHDR',head),chunk('IDAT',await squeeze(raw)),chunk('IEND',Buffer.alloc(0))])
}

let kit=null
const load=()=>kit??={base:decodePng(readFileSync(file('base.png'))),letters:decodePng(readFileSync(file('letters.png'))),...JSON.parse(readFileSync(file('letters.json'),'utf8'))}

// Letters that were not prepared lose their accent, or are left out.
const readable=(text,font)=>[...String(text).replace(/\s+/g,' ').trim()].map(c=>font.glyphs[c]||c===' '?c:[...c.normalize('NFD')].filter(x=>font.glyphs[x]).join('')).join('').replace(/ +/g,' ').trim()
function measure(text,font){
  let x=0,before=''
  for(const c of text){x+=(font.kern[before+c]||0)+(c===' '?font.space:font.glyphs[c].advance);before=c}
  return x
}
export function wrap(text,font,width){
  const lines=[]
  for(const word of readable(text,font).split(' ')){
    const last=lines.at(-1), longer=last===undefined?word:last+' '+word
    if(last!==undefined&&measure(longer,font)<=width)lines[lines.length-1]=longer
    else lines.push(word)
  }
  return lines
}
function write(picture,letters,text,font,left,baseline,[r,g,b]){
  let x=left,before=''
  for(const c of text){
    x+=font.kern[before+c]||0;before=c
    if(c===' '){x+=font.space;continue}
    const m=font.glyphs[c], ox=Math.round(x)+m.left, oy=Math.round(baseline)-m.up
    for(let j=0;j<m.h;j++)for(let i=0;i<m.w;i++){
      const px=ox+i, py=oy+j, ink=letters.data[(m.y+j)*letters.width+m.x+i]/255
      if(!ink||px<0||py<0||px>=picture.width||py>=picture.height)continue
      const at=(py*picture.width+px)*picture.channels
      picture.data[at]+=(r-picture.data[at])*ink;picture.data[at+1]+=(g-picture.data[at+1])*ink;picture.data[at+2]+=(b-picture.data[at+2])*ink
    }
    x+=m.advance
  }
}

// Lines of about the same length, so that no single word is left on the last one.
function balance(text,font,width){
  const lines=wrap(text,font,width)
  let best=lines
  for(let w=width-12;w>width*.45;w-=12){
    const next=wrap(text,font,w)
    if(next.length>lines.length||next.some(l=>measure(l,font)>w))break
    best=next
  }
  return best
}
const CAPITAL=.71, BELOW=.12
// The largest size in which the whole title fits in the bubble; the smallest one ends in … if even that is too large.
export async function makeCard({title,label}){
  const {base,letters,fonts,small,box}=load()
  const picture={...base,data:Buffer.from(base.data)}
  const gapOf=font=>14+font.size*.22, tallOf=(font,n)=>small.size*CAPITAL+gapOf(font)+font.size*(CAPITAL+BELOW)+(n-1)*font.line
  let font,lines
  for(font of fonts){
    lines=balance(title,font,box.width)
    if(tallOf(font,lines.length)<=box.height&&lines.every(l=>measure(l,font)<=box.width))break
  }
  let most=lines.length
  while(most>1&&tallOf(font,most)>box.height)most--
  if(lines.length>most){
    lines=wrap(title,font,box.width).slice(0,most)
    const words=lines[most-1].split(' ')
    while(words.length>1&&measure(words.join(' ')+'…',font)>box.width)words.pop()
    lines[most-1]=words.join(' ')+'…'
  }
  // The label and the title sit in the middle of the bubble together.
  const first=box.top+(box.height-tallOf(font,lines.length))/2+small.size*CAPITAL
  write(picture,letters,readable(label.toUpperCase(),small),small,box.left,first,[204,74,57])
  lines.forEach((l,i)=>write(picture,letters,l,font,box.left,first+gapOf(font)+font.size*CAPITAL+i*font.line,[35,32,74]))
  return encodePng(picture)
}
