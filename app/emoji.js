// Every emoji as the same picture on every device (Fluent Emoji, served by eli5 itself).
// If a picture is missing, the device's own emoji shows instead.
export const emojiHex=char=>[...char].map(c=>c.codePointAt(0)).filter(c=>c!==0xfe0f&&(c<0x1f3fb||c>0x1f3ff)).map(c=>c.toString(16)).join('-')
export function emoji(char,cls='pic'){
  const box=document.createElement('span');box.className=cls;box.setAttribute('aria-hidden','true')
  if(typeof Image==='undefined'||!char){box.textContent=char||'';return box}
  const img=new Image();img.alt='';img.decoding='async';img.draggable=false
  img.onerror=()=>{box.textContent=char}
  img.src=`/emoji/${emojiHex(char)}.svg`
  box.append(img);return box
}
