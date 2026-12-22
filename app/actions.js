export const speechLimit=960
export const labels = {
  walkBlue:'Walk left', walkRed:'Walk right', walkCenter:'Walk home',
  walkDesk:'Walk to desk',
  runBlue:'Run left', runRed:'Run right', runCenter:'Run home',
  runDesk:'Run to desk',
  faceBlue:'Look left', faceRed:'Look right', faceMe:'Face me', faceDesk:'Look at desk',
  speak:'Speak', wave:'Wave', nod:'Nod', shake:'Shake head', jump:'Jump',
  celebrate:'Celebrate', shrug:'Shrug', think:'Think', bow:'Bow', spin:'Spin',
  redOn:'Beacon on', redOff:'Beacon off', stop:'Stop'
}
export const moods = ['neutral','happy','curious','focused','alert','apologetic']
export function valid(plan) {
  return typeof plan?.onBell==='boolean' && Array.isArray(plan.moves) && plan.moves.length>0 &&
    (!plan.moves.includes("speak") || (typeof plan.line==="string" && plan.line.trim().length>0 && plan.line.length<=speechLimit)) &&
    plan.moves.length<=8 && plan.moves.every(key=>typeof key==='string' && Object.hasOwn(labels,key))
}
export const places={Blue:-1.55,Red:1.55,Center:0,Desk:-1.10}

// Blanks out quoted phrases (same length) so a speech cut never lands inside one: in a French
// line the quoted English is read by another voice, which needs both of its quote marks.
export function maskQuotes(text){
  return text.replace(/“[^”]*(?:”|$)|(?<![^\s(])"[^"]*(?:"|$)/g,q=>'_'.repeat(q.length))
}

// Single shared speech splitter used by both backend pre-synthesis and frontend playback.
// Never cuts mid-sentence for lines <= 240 chars unless a real sentence boundary exists.
export function splitSpeech(raw){
  let text=String(raw||'').trim()
  if(!text)return []
  const parts=[]
  let first=true
  while(text.length>(first?105:240)){
    const limit=first?160:240
    const masked=maskQuotes(text)
    const prefix=masked.slice(0,Math.min(limit,text.length))
    const sentence=first
      ? prefix.match(/[.!?]\s/)?.index
      : [...prefix.matchAll(/[.!?]\s/g)].at(-1)?.index
    const clause=first&&sentence==null&&text.length>160 ? prefix.match(/[,;—]\s/)?.index : undefined
    let at=sentence!=null&&sentence>=(first?18:60)?sentence+1
      : clause!=null&&clause>=32?clause+1
      : -1
    if(at<=0){
      if(text.length<=240)break
      at=masked.slice(0,240).lastIndexOf(' ')
      if(at<60)at=text.slice(0,240).lastIndexOf(' ')
      if(at<=0)at=240
    }
    parts.push(text.slice(0,at).trim())
    text=text.slice(at).trimStart()
    first=false
  }
  if(text)parts.push(text)
  return parts
}
