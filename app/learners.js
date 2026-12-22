// Names, places and the leaderboard. Everything shown here is already in the learner's language.
import {t,lang} from './i18n.js'
const L=(en,fr)=>lang==='fr'?fr:en
const el=(tag,props={},...kids)=>{const n=Object.assign(document.createElement(tag),props);n.append(...kids.filter(k=>k!=null&&k!==''));return n}
const count=(n,en,fr)=>`${n} ${L(en,fr)}${n>1?'s':''}`

export function createLearners({boot,onJoined}){
  let me=boot?.learner||null, board=boot?.board||{seats:5,free:0,learners:[]}, wanted=null
  const note=document.querySelector('#placeNote')

  function drawNote(){
    note.hidden=!!me
    if(me)return
    const at=board.nextFreeAt&&new Date(board.nextFreeAt).toLocaleString(lang,{weekday:'long',hour:'2-digit',minute:'2-digit'})
    note.textContent=board.free
      ?L(`${count(board.free,'place','place')} left out of ${board.seats}.`,`Il reste ${count(board.free,'','place')} sur ${board.seats}.`).replace('  ',' ')
      :L(`All ${board.seats} places are taken. You can look around. Next place: ${at} at the earliest.`,`Les ${board.seats} places sont prises. Tu peux regarder l’appli. Prochaine place : ${at} au plus tôt.`)
  }

  // Joining: a name, and a code only when one is needed.
  const name=el('input',{name:'name',required:true,minLength:2,maxLength:20,autocomplete:'nickname',id:'joinName'})
  const code=el('input',{name:'code',type:'password',maxLength:80,autocomplete:'off',id:'joinCode'})
  const codeField=el('label',{htmlFor:'joinCode',hidden:true},L('Password or personal code','Mot de passe ou code personnel'),code)
  const intro=el('p'), error=el('p',{className:'joinError'})
  error.setAttribute('role','alert')
  const go=el('button',{className:'primary',textContent:L('Start','Commencer')})
  const later=el('button',{type:'button',textContent:L('Just look around','Juste regarder')})
  const form=el('form',{},el('h2',{id:'joinTitle',textContent:L('What is your name?','Comment tu t’appelles ?')}),intro,el('label',{htmlFor:'joinName'},L('Your name','Ton prénom ou pseudo'),name),codeField,error,go,later)
  const join=el('dialog',{id:'joinDialog'},form)
  join.setAttribute('aria-labelledby','joinTitle')
  later.onclick=()=>join.close()
  join.onclose=()=>{wanted=null}
  form.onsubmit=async e=>{
    e.preventDefault()
    go.disabled=true;error.textContent=''
    try{
      const r=await fetch('/learners/join',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:name.value,code:code.value})})
      const data=await r.json()
      if(!r.ok){
        error.textContent=t(data.error||'Could not join. Try again.')
        if(data.needCode){codeField.hidden=false;code.select();code.focus()}
        return
      }
      me=data.learner;board=data.board
      const next=wanted
      drawNote();join.close()
      onJoined(data,next)
    }catch{error.textContent=L('Could not connect. Try again.','Connexion impossible. Réessaie.')}
    finally{go.disabled=false}
  }
  function openJoin(next=null){
    wanted=next
    error.textContent=''
    intro.textContent=(boot?.lapsed?L('Your place ended after 24 hours away. ','Ta place s’est terminée après 24 h d’absence. '):'')+
      (board.free?'':L('All places are taken: you need the password to open an extra one. ','Toutes les places sont prises : il faut le mot de passe pour en ouvrir une de plus. '))+
      L('Your name and progress are shown to everyone. What you say is recorded as text. Come back within 24 hours to keep your place and progress.','Ton nom et tes progrès sont visibles par tous. Ce que tu dis est enregistré sous forme de texte. Reviens dans les 24 h pour garder ta place et tes progrès.')
    codeField.hidden=!!board.free&&codeField.hidden
    if(!join.open)join.showModal()
    name.focus()
  }

  // Leaderboard
  const list=el('ol'), foot=el('p')
  const shut=el('button',{type:'button',textContent:L('Close','Fermer')})
  const panel=el('dialog',{id:'boardDialog'},el('h2',{id:'boardTitle',textContent:L('Leaderboard','Classement')}),list,foot,shut)
  panel.setAttribute('aria-labelledby','boardTitle')
  shut.onclick=()=>panel.close()
  function drawBoard(){
    list.replaceChildren(...board.learners.map(l=>{
      const row=el('li',{className:l.you?'you':''},
        el('div',{className:'boardTop'},el('strong',{textContent:l.name}),l.you?el('small',{textContent:L('you','toi')}):null,el('span',{className:'stars',textContent:`★ ${l.stars}/20`})),
        el('div',{className:'skills'},...l.skills.map(s=>{
          const dots=el('i',{className:'dots'});dots.style.setProperty('--level',s.level)
          dots.setAttribute('role','img');dots.setAttribute('aria-label',`${s.level}/5`)
          return el('span',{},s.name,dots)
        })),
        el('small',{textContent:`${count(l.turns,'spoken answer','réponse')} · ${count(l.days,'day','jour')}`}))
      if(l.id){
        const out=el('button',{type:'button',className:'tiny',textContent:L('Remove','Retirer')})
        out.onclick=async()=>{
          if(!confirm(L(`Remove ${l.name} and delete their progress?`,`Retirer ${l.name} et supprimer ses progrès ?`)))return
          const r=await fetch('/learners/'+l.id,{method:'DELETE'})
          if(!r.ok)return
          if(l.you)return location.reload()
          board=await r.json();drawBoard();drawNote()
        }
        row.append(out)
      }
      return row
    }))
    if(!board.learners.length)list.append(el('li',{textContent:L('No learners yet. Be the first!','Personne pour l’instant. Sois le premier !')}))
    foot.replaceChildren(...(me?[L('To continue on another device, enter your name there with this personal code: ','Pour continuer sur un autre appareil, entre ton nom avec ce code personnel : '),el('b',{textContent:me.code.replace(/^(.{4})/,'$1-')})]:[]))
  }
  async function refresh(){
    const next=await fetch('/learners',{cache:'no-store'}).then(r=>r.ok?r.json():null).catch(()=>null)
    if(next){board=next;drawNote()}
  }
  document.body.append(join,panel)
  drawNote()
  return {
    get me(){return me},
    // Returns true when this person already has a place. Otherwise asks for a name, then calls back.
    ready(next){if(me)return true;openJoin(next);return false},
    welcome(){if(!me&&board.free)openJoin()},
    async openBoard(){await refresh();drawBoard();if(!panel.open)panel.showModal()}
  }
}
