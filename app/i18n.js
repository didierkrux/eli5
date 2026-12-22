// Interface language. French unless the browser is in another language Elliot teaches from; the picker or ?lang=es changes it, and the choice is remembered.
// English source strings stay in the code. The page is translated as it renders, so app logic never sees translated text.
import * as fr from './lang/fr.js'
import * as es from './lang/es.js'
const KEY='meebit.lang'
const PACKS={fr,es}
// The languages Elliot explains in. To add one: a file in app/lang, one in languages/, and a line here.
export const LANGUAGES=[['fr','Français'],['es','Español']]
export function pickLanguage(asked,saved,preferred=[]){
  const known=code=>code==='en'||Object.hasOwn(PACKS,code)
  if(known(asked))return asked
  if(known(saved))return saved
  const first=String(preferred[0]||'').slice(0,2).toLowerCase()
  return Object.hasOwn(PACKS,first)?first:'fr'
}
function pick(){
  if(typeof location==='undefined')return 'en'
  const asked=new URLSearchParams(location.search).get('lang')
  let saved=null
  try{saved=localStorage.getItem(KEY)}catch{}
  const found=pickLanguage(asked,saved,navigator.languages)
  if(asked&&asked===found)try{localStorage.setItem(KEY,asked)}catch{}
  return found
}
export const lang=pick()
// The English interface is for the owner; its lessons are still explained in French.
export const pack=PACKS[lang]||fr

export function setLanguage(code){
  try{localStorage.setItem(KEY,code)}catch{}
  const url=new URL(location.href)
  // Without storage, the address carries the choice.
  try{if(localStorage.getItem(KEY)===code)url.searchParams.delete('lang');else url.searchParams.set('lang',code)}catch{url.searchParams.set('lang',code)}
  if(url.href===location.href)location.reload();else location.replace(url)
}

const PATTERNS=PACKS[lang]?.patterns(t)||[]
export function t(source){
  if(!PACKS[lang]||typeof source!=='string')return source
  const text=source.trim()
  if(!text)return source
  if(Object.hasOwn(pack.TEXT,text))return pack.TEXT[text]
  const flat=text.replace(/\s+/g,' ')
  if(Object.hasOwn(pack.TEXT,flat))return pack.TEXT[flat]
  for(const [re,out] of PATTERNS){
    const m=re.exec(text)
    if(m)return out(m)
  }
  return source
}

// For text built in code: French beside the English, other languages from their file.
export function L(en,french){
  if(lang==='fr')return french
  const out=t(en.trim())
  return en.endsWith(' ')?out+' ':out
}

// Never touch what people, models or tools wrote.
const SKIP='.langs,#newsDialog,#newsBtn,#updateBtn,#joinDialog,#boardDialog,#placeNote,script,style,code,pre,textarea,article>div:not(.wsCardHead),#detail,#questions,#alertSummary,#memoryList span,#watchList strong,#tutorSkills .tutorSkill,#projectSelect,#voiceSelect,#visualBody,#visualHeading,#status .caption,#said'
const ATTRS=['title','placeholder','aria-label']

function translateText(node){
  const parent=node.parentElement
  if(!parent||parent.closest(SKIP))return
  const raw=node.data, out=t(raw)
  if(out===raw)return
  const next=raw.match(/^\s*/)[0]+out.trim()+raw.match(/\s*$/)[0]
  if(next!==raw)node.data=next
}
function translateAttrs(el){
  for(const name of ATTRS){
    const raw=el.getAttribute(name)
    if(!raw)continue
    const out=t(raw)
    if(out!==raw)el.setAttribute(name,out)
  }
}
function translateTree(root){
  if(root.nodeType===3)return translateText(root)
  if(root.nodeType!==1)return
  translateAttrs(root)
  const walk=document.createTreeWalker(root,NodeFilter.SHOW_ELEMENT|NodeFilter.SHOW_TEXT)
  while(walk.nextNode()){
    const n=walk.currentNode
    if(n.nodeType===3)translateText(n);else translateAttrs(n)
  }
}

if(typeof document!=='undefined'&&PACKS[lang]){
  document.documentElement.lang=lang
  if(document.title)document.title=pack.TITLE
  translateTree(document.body)
  new MutationObserver(list=>{
    for(const m of list){
      if(m.type==='attributes')translateAttrs(m.target)
      else if(m.type==='characterData')translateText(m.target)
      else m.addedNodes.forEach(translateTree)
    }
  }).observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:ATTRS})
}
