// A learner's own Claude API key. It is kept in this browser only and sent along with their requests to Elliot.
const NAME='elliotKey'
let memory=''
export function ownKey(){try{return localStorage.getItem(NAME)||memory}catch{return memory}}
export function setOwnKey(key){
  memory=key||''
  try{key?localStorage.setItem(NAME,key):localStorage.removeItem(NAME)}catch{}
}
