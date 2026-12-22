// Names, places and the leaderboard. Everything shown here is already in the learner's language.
import {t,L,lang} from './i18n.js'
import {ownKey,setOwnKey} from './key.js'
import {languagePicker} from './news.js'
// Stored in French; shown in the learner's language.
const SKILL_NAMES={Vocabulaire:'Vocabulary',Grammaire:'Grammar','Compréhension':'Comprehension',Expression:'Speaking'}
const el=(tag,props={},...kids)=>{const n=Object.assign(document.createElement(tag),props);n.append(...kids.filter(k=>k!=null&&k!==''));return n}
const count=(n,en,fr)=>`${n} ${L(en,fr)}${n>1||n===0&&lang!=='fr'?'s':''}`

export function createLearners({boot,onJoined}){
  let me=boot?.learner||null, board=boot?.board||{learners:[]}, wanted=null, keyRefused=false
  const note=document.querySelector('#placeNote')
  // The Mac itself needs neither code nor key.
  const mayTalk=()=>!!me&&!!me.access&&!(me.access==='own'&&(!ownKey()||keyRefused))

  function drawNote(){
    note.hidden=mayTalk()
    note.textContent=L('Demo: look around freely. To talk with Elliot, choose an exercise.','Démo : regarde librement. Pour parler avec Elliot, choisis un exercice.')
  }

  // Joining: a name, then the access code or an API key.
  const name=el('input',{name:'name',required:true,minLength:2,maxLength:20,autocomplete:'nickname',id:'joinName'})
  const nameField=el('label',{htmlFor:'joinName'},L('Your name','Ton prénom ou pseudo'),name)
  const code=el('input',{name:'code',type:'password',maxLength:80,autocomplete:'off',id:'joinCode'})
  const codeField=el('label',{htmlFor:'joinCode'},L('Access code','Code d’accès'),code)
  const key=el('input',{name:'apiKey',type:'password',maxLength:320,autocomplete:'off',placeholder:'sk-ant-…',id:'joinKey'})
  const keyLink=el('a',{href:'https://platform.claude.com/settings/keys',target:'_blank',rel:'noopener',textContent:L('Get a key','Obtenir une clé')})
  const keyField=el('div',{className:'joinKey',hidden:true},
    el('label',{htmlFor:'joinKey'},L('Your Claude API key','Ta clé API Claude'),key),
    el('p',{},L('Elliot’s replies are then billed to your Anthropic account. The key stays in this browser: Elliot’s server passes it on to Anthropic without saving it. Set a spending limit on it. ','Les réponses d’Elliot sont alors facturées sur ton compte Anthropic. La clé reste dans ce navigateur : le serveur d’Elliot la transmet à Anthropic sans l’enregistrer. Fixe-lui une limite de dépenses. '),keyLink))
  const swap=el('button',{type:'button',className:'joinSwap'})
  const title=el('h2',{id:'joinTitle'}), intro=el('p'), error=el('p',{className:'joinError'})
  error.setAttribute('role','alert')
  const go=el('button',{className:'primary',textContent:L('Start','Commencer')})
  const later=el('button',{type:'button',textContent:L('Demo','Démo')})
  const form=el('form',{},languagePicker(),title,intro,nameField,codeField,keyField,error,go,swap,later)
  const join=el('dialog',{id:'joinDialog'},form)
  join.setAttribute('aria-labelledby','joinTitle')
  function useKey(on){
    keyField.hidden=!on;codeField.hidden=on||!!boot?.trusted
    swap.hidden=!!boot?.trusted
    swap.textContent=on?L('I have an access code','J’ai un code d’accès'):L('Use my own API key','Utiliser ma propre clé API')
    error.textContent=''
  }
  swap.onclick=()=>{useKey(keyField.hidden);(keyField.hidden?code:key).focus()}
  later.onclick=()=>join.close()
  join.onclose=()=>{wanted=null;code.value='';key.value=''}
  form.onsubmit=async e=>{
    e.preventDefault()
    const withKey=!keyField.hidden, apiKey=withKey?key.value.trim():''
    go.disabled=true;error.textContent=''
    try{
      const r=await fetch('/learners/join',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:name.value,code:withKey?'':code.value,apiKey})})
      const data=await r.json()
      if(!r.ok){
        error.textContent=t(data.error||'Could not join. Try again.')
        // A taken name is recovered with its personal code, which goes in the code field.
        if(r.status===409){const text=error.textContent;useKey(false);codeField.hidden=false;error.textContent=text}
        if(data.needName){name.select();name.focus()}
        else if(data.needCode){const field=keyField.hidden?code:key;field.select();field.focus()}
        return
      }
      const isNew=!me
      me=data.learner;board=data.board
      if(apiKey){setOwnKey(apiKey);keyRefused=false}
      else if(me.access==='code')setOwnKey('')
      const next=wanted
      drawNote()
      // Back on a new device with a personal code: the key itself still has to be entered here.
      if(!mayTalk()){onJoined(data,null,isNew);return openJoin(next)}
      join.close()
      onJoined(data,next,isNew)
    }catch{error.textContent=L('Could not connect. Try again.','Connexion impossible. Réessaie.')}
    finally{go.disabled=false}
  }
  function openJoin(next=null){
    wanted=next
    nameField.hidden=!!me;name.required=!me
    title.textContent=me?L('Unlock Elliot','Débloque Elliot'):L('What is your name?','Comment tu t’appelles ?')
    intro.textContent=me
      ?L('To keep talking, enter the access code or use your own API key. Your progress is kept.','Pour continuer à parler, entre le code d’accès ou utilise ta propre clé API. Tes progrès sont gardés.')
      :(boot?.lapsed?L('Your progress was deleted after 90 days away. ','Tes progrès ont été effacés après 90 jours d’absence. '):'')+
        L('Your name and progress are shown to everyone. What you say is recorded as text. Your progress is kept until 90 days without a visit.','Ton nom et tes progrès sont visibles par tous. Ce que tu dis est enregistré sous forme de texte. Tes progrès sont gardés jusqu’à 90 jours sans visite.')
    useKey(me?.access==='own')
    if(!join.open)join.showModal()
    ;(me?keyField.hidden?code:key:name).focus()
  }
  addEventListener('needaccess',()=>{keyRefused=true;drawNote();openJoin()})

  // Leaderboard
  const list=el('ol'), foot=el('p'), status=el('p',{className:'boardAccess'})
  const change=el('button',{type:'button',textContent:L('Enter an access code','Entrer un code d’accès')})
  change.onclick=()=>{panel.close();openJoin();useKey(false);code.focus()}
  const shut=el('button',{type:'button',textContent:L('Close','Fermer')})
  const panel=el('dialog',{id:'boardDialog'},el('h2',{id:'boardTitle',textContent:L('Leaderboard','Classement')}),list,status,change,foot,shut)
  panel.setAttribute('aria-labelledby','boardTitle')
  shut.onclick=()=>panel.close()
  function drawBoard(){
    change.hidden=!!boot?.trusted||!me||me.access==='code'
    list.replaceChildren(...board.learners.map(l=>{
      const row=el('li',{className:l.you?'you':''},
        el('div',{className:'boardTop'},el('strong',{textContent:l.name}),l.you?el('small',{textContent:L('you','toi')}):null,el('span',{className:'stars',textContent:`★ ${l.stars}/20`})),
        el('div',{className:'skills'},...l.skills.map(s=>{
          const dots=el('i',{className:'dots'});dots.style.setProperty('--level',s.level)
          dots.setAttribute('role','img');dots.setAttribute('aria-label',`${s.level}/5`)
          return el('span',{},L(SKILL_NAMES[s.name]||s.name,s.name),dots)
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
        row.append(el('small',{},L('Personal code: ','Code personnel : '),el('b',{textContent:l.code.replace(/^(.{4})/,'$1-')})),out)
      }
      return row
    }))
    if(!board.learners.length)list.append(el('li',{textContent:L('No learners yet. Be the first!','Personne pour l’instant. Sois le premier !')}))
    const how=!me||boot?.trusted?'':me.access==='code'?L('✓ Access code accepted: you are using this site’s Claude. ','✓ Code d’accès accepté : tu utilises le Claude du site. ')
      :mayTalk()?L('✓ You are using your own API key. ','✓ Tu utilises ta propre clé API. ')
      :L('Not unlocked yet: enter the access code to talk. ','Pas encore débloqué : entre le code d’accès pour parler. ')
    status.textContent=how;status.hidden=!how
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
    // Returns true when this person may talk. Otherwise asks for what is missing, then calls back.
    ready(next){if(mayTalk())return true;openJoin(next);return false},
    welcome(){if(!me)openJoin()},
    async openBoard(){await refresh();drawBoard();if(!panel.open)panel.showModal()}
  }
}
