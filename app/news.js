// The version on the home screen, what changed, and a button when the server has a newer one.
import {lang} from './i18n.js'
import {CHANGELOG,VERSION} from './changelog.js'
const L=(en,fr)=>lang==='fr'?fr:en
const el=(tag,props={},...kids)=>{const n=Object.assign(document.createElement(tag),props);n.append(...kids);return n}

export function initNews(){
  const open=document.querySelector('#newsBtn'), update=document.querySelector('#updateBtn')
  open.textContent=`Version ${VERSION} · ${L('What’s new','Nouveautés')}`
  update.textContent=L('New version ready: update','Nouvelle version prête : mettre à jour')
  const shut=el('button',{type:'button',textContent:L('Close','Fermer')})
  const dialog=el('dialog',{id:'newsDialog'},el('h2',{id:'newsTitle',textContent:L('What’s new','Nouveautés')}),
    ...CHANGELOG.map(v=>el('section',{},
      el('h3',{},`Version ${v.version} `,el('small',{textContent:new Date(v.date+'T12:00').toLocaleDateString(lang,{day:'numeric',month:'long',year:'numeric'})})),
      el('ul',{},...(v[lang]||v.en).map(text=>el('li',{textContent:text}))))),
    shut)
  dialog.setAttribute('aria-labelledby','newsTitle')
  document.body.append(dialog)
  open.onclick=()=>{dialog.showModal();dialog.scrollTop=0}
  shut.onclick=()=>dialog.close()
  update.onclick=()=>location.reload()
  const check=async()=>{
    const latest=await fetch('/version',{cache:'no-store'}).then(r=>r.ok?r.json():null).catch(()=>null)
    update.hidden=!latest?.version||latest.version===VERSION
  }
  check()
  // An installed app can stay open for days.
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)check()})
}
