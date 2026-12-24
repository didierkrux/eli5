// Makes assets/card: the background of the share picture and its letters. Only needed when the design changes.
// Needs Playwright, and a picture of Eli with a see-through background: node tools/make-card.cjs eli.png
const {writeFileSync,readFileSync,mkdirSync}=require('node:fs'),{join}=require('node:path')
const {chromium}=require('playwright')
const ROOT=join(__dirname,'..'), OUT=join(ROOT,'assets/card')
const data=(path,type)=>`data:${type};base64,${readFileSync(path).toString('base64')}`
const FONT=`@font-face{font-family:Nunito;src:url(${data(join(ROOT,'app/fonts/nunito.woff2'),'font/woff2')});font-weight:200 1000}`
// Where the words go inside the bubble.
const box={left:96,top:168,width:640,height:356}
const base=`<style>${FONT}*{margin:0}body{width:1200px;height:630px;background:#FFDB6E;position:relative;overflow:hidden}
.logo{position:absolute;left:52px;top:34px;height:82px}
.bubble{position:absolute;left:52px;top:138px;width:720px;height:416px;border-radius:44px;background:#FFFDF6;box-shadow:0 9px 0 #E3B73F}
svg.tail{position:absolute;left:764px;top:262px}
.eli{position:absolute;right:-38px;top:-52px;width:612px}</style>
<img class=logo src="${data(join(ROOT,'app/icons/logo.svg'),'image/svg+xml')}"><div class=bubble></div>
<svg class=tail width="60" height="80" viewBox="0 0 60 80"><path d="M0 0L52 34Q58 40 51 44L0 72Z" fill="#FFFDF6"/></svg>
<img class=eli src="${data(process.argv[2],'image/png')}">`
;(async()=>{
  const {encodePng,decodePng}=await import('../card.mjs')
  mkdirSync(OUT,{recursive:true})
  const b=await chromium.launch(),p=await b.newPage({viewport:{width:1200,height:630}})
  await p.setContent(base);await p.waitForTimeout(500)
  const shot=decodePng(await p.screenshot())
  writeFileSync(join(OUT,'base.png'),await encodePng(shot))
  const made=await p.evaluate(async()=>{
    await document.fonts.load('900 40px Nunito')
    let set='';for(let i=33;i<127;i++)set+=String.fromCharCode(i)
    for(let i=0xc0;i<0x100;i++)set+=String.fromCharCode(i)
    set+='‘’“”–—…•°²³×'
    const W=2048,c=document.createElement('canvas');c.width=W;c.height=2600
    const g=c.getContext('2d',{willReadFrequently:true});g.fillStyle='#fff';g.textBaseline='alphabetic'
    let x=1,y=1,row=0
    const cut=(size,weight,chars,line)=>{
      g.font=`${weight} ${size}px Nunito`
      const glyphs={},kern={},tight=size>40?size*.014:0
      for(const ch of chars){
        const m=g.measureText(ch),left=Math.floor(-m.actualBoundingBoxLeft)-1,right=Math.ceil(m.actualBoundingBoxRight)+1,up=Math.ceil(m.actualBoundingBoxAscent)+1,h=up+Math.ceil(m.actualBoundingBoxDescent)+1,w=right-left
        if(x+w+1>W){x=1;y+=row+1;row=0}
        g.fillText(ch,x-left,y+up);glyphs[ch]={x,y,w,h,left,up,advance:+(m.width-tight).toFixed(2)};x+=w+1;row=Math.max(row,h)
      }
      const plain=[...chars].filter(ch=>ch<'\x7f'||'‘’“”–—…'.includes(ch))
      for(const a of plain)for(const z of plain){const k=g.measureText(a+z).width-glyphs[a].advance-glyphs[z].advance-2*tight;if(Math.abs(k)>.3)kern[a+z]=+k.toFixed(1)}
      return {size,line:Math.round(size*line),space:+g.measureText(' ').width.toFixed(2),glyphs,kern}
    }
    const fonts=[88,76,67,59,52,45].map(s=>cut(s,900,set,1.1)), small=cut(25,900,set,1.2), height=y+row+1
    const px=g.getImageData(0,0,W,height).data, a=new Uint8Array(W*height);for(let i=0;i<a.length;i++)a[i]=px[i*4+3]
    let s='';for(let i=0;i<a.length;i+=32768)s+=String.fromCharCode(...a.subarray(i,i+32768))
    return {fonts,small,width:W,height,ink:btoa(s)}
  })
  writeFileSync(join(OUT,'letters.png'),await encodePng({width:made.width,height:made.height,channels:1,data:Buffer.from(made.ink,'base64')}))
  writeFileSync(join(OUT,'letters.json'),JSON.stringify({box,fonts:made.fonts,small:made.small}))
  await b.close()
})()
