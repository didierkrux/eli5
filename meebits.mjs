import {access,open,readdir} from 'node:fs/promises'
import {constants,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

const ENGINE_ROOT=fileURLToPath(new URL('.',import.meta.url))
const ASSETS_DIR=join(ENGINE_ROOT,'assets')

export const POSES_MALE_HIGH=join(ENGINE_ROOT,'app','poses-male-high.json')
export const POSES_MALE_LOW=join(ENGINE_ROOT,'app','poses-male-low.json')
export const POSES_FEMALE_HIGH=join(ENGINE_ROOT,'app','poses-female-high.json')

export const MEEBITS_CONTRACT='0x7Bd29408f11D2bFC23c34f18275bBf23bB716Bc7'
export const DELEGATE_REGISTRY_V2='0x00000000000000447e69651d841bD8D104Bed493'
export const DEFAULT_RPC_URL=process.env.ETH_RPC_URL||'https://ethereum-rpc.publicnode.com'

export function loadEnvFiles(rootDir=ENGINE_ROOT){
  for(const filename of ['.env.local','.env']){
    let raw
    try{raw=readFileSync(join(rootDir,filename),'utf8')}catch{continue}
    for(const line of raw.split(/\r?\n/)){
      const trimmed=line.trim()
      if(!trimmed||trimmed.startsWith('#'))continue
      const clean=trimmed.startsWith('export ')?trimmed.slice(7).trim():trimmed
      const eq=clean.indexOf('=')
      if(eq<=0)continue
      const key=clean.slice(0,eq).trim()
      if(!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key))continue
      if(process.env[key]!==undefined)continue
      let val=clean.slice(eq+1).trim()
      if((val.startsWith('"')&&val.endsWith('"'))||(val.startsWith("'")&&val.endsWith("'"))){
        const quote=val[0]
        val=val.slice(1,-1)
        if(quote==='"'){
          val=val.replace(/\\n/g,'\n').replace(/\\r/g,'\r').replace(/\\t/g,'\t').replace(/\\"/g,'"').replace(/\\\\/g,'\\')
        }
      }else{
        const commentIdx=val.indexOf(' #')
        if(commentIdx>=0)val=val.slice(0,commentIdx).trim()
      }
      process.env[key]=val
    }
  }
}

loadEnvFiles(ENGINE_ROOT)

export function padId(id){return String(id).padStart(5,'0')}

export function validMeebitId(value){
  const n=typeof value==='number'?value:typeof value==='string'&&/^\d{1,5}$/.test(value.trim())?Number(value.trim()):NaN
  return Number.isInteger(n)&&n>=1&&n<=20000?n:null
}

export function validAddress(addr){
  return typeof addr==='string'&&/^0x[0-9a-fA-F]{40}$/.test(addr.trim())?addr.trim().toLowerCase():null
}

export const DEFAULT_MEEBIT_ID=validMeebitId(process.env.MEEBIT_ID)||5061

// 4 bundled treasury Human Meebits shipped directly in assets/ (zero external CDN fetches).
export const BUNDLED_MEEBITS=[
  {id:5061,label:'Meebit #5061',appearance:'a human Meebit with tousled bleached silver hair, a windbreaker, ripped jeans and canvas shoes'},
  {id:8614,label:'Meebit #8614',appearance:'a human Meebit with bleached hair, dark red round glasses, a suit jacket, blue camo cargo pants and classic shoes'},
  {id:8473,label:'Meebit #8473',appearance:'a human Meebit with very long blonde hair, black headphones, a gold necklace, a grey long-sleeved top, black leggings and urban boots'},
  {id:14155,label:'Meebit #14155',appearance:'a human Meebit with long dark hair, a jean jacket over a white tee, a gold necklace, dark grey leggings and high boots'}
]

export const BUNDLED_IDS=new Set(BUNDLED_MEEBITS.map(m=>m.id))

// Backwards-compatible aliases
export const VAULT_MEEBITS=BUNDLED_MEEBITS
export const VAULT_IDS=BUNDLED_IDS

function getExtraAssetsDir(){
  return typeof process.env.MEEBIT_ASSETS_DIR==='string'?process.env.MEEBIT_ASSETS_DIR.trim():''
}

// Resolve GLBs strictly locally: assets/<00000>.glb, then optional MEEBIT_ASSETS_DIR.
export async function findGlbPath(id){
  const pad=padId(id)
  const localPath=join(ASSETS_DIR,`${pad}.glb`)
  try{await access(localPath,constants.R_OK);return localPath}catch{}
  const extraDir=getExtraAssetsDir()
  if(extraDir){
    const flatPath=join(extraDir,`${pad}.glb`)
    try{await access(flatPath,constants.R_OK);return flatPath}catch{}
    const nestedPath=join(extraDir,pad,'glb',`${pad}.glb`)
    try{await access(nestedPath,constants.R_OK);return nestedPath}catch{}
  }
  return null
}

// Check for optional custom pose files: assets/poses-<00000>.json or assets/poses-<id>.json (or in MEEBIT_ASSETS_DIR).
export async function findCustomPosePath(id){
  const pad=padId(id)
  const candidates=[
    join(ASSETS_DIR,`poses-${pad}.json`),
    join(ASSETS_DIR,`poses-${id}.json`)
  ]
  const extraDir=getExtraAssetsDir()
  if(extraDir){
    candidates.push(
      join(extraDir,`poses-${pad}.json`),
      join(extraDir,`poses-${id}.json`)
    )
  }
  for(const p of candidates){
    try{await access(p,constants.R_OK);return p}catch{}
  }
  return null
}

// Auto-discover any extra local drop-in <00000>.glb files in assets/ (plus configured MEEBIT_ID if locally present).
export async function listLocalDropInIds(){
  const found=new Set()
  try{
    const entries=await readdir(ASSETS_DIR)
    for(const file of entries){
      const m=file.match(/^(\d{1,5})\.glb$/i)
      if(!m)continue
      const id=validMeebitId(m[1])
      if(id&&!BUNDLED_IDS.has(id))found.add(id)
    }
  }catch{}
  const envId=validMeebitId(process.env.MEEBIT_ID)
  if(envId&&!BUNDLED_IDS.has(envId)&&!found.has(envId)){
    if(await findGlbPath(envId))found.add(envId)
  }
  return [...found].sort((a,b)=>a-b)
}

// Reads only the GLB JSON chunk to detect head mesh, jaw accessories, and MeebMouth pose set.
export async function inspectGlbHead(filePath){
  let fh
  try{
    fh=await open(filePath,'r')
    const hdr=Buffer.alloc(20)
    await fh.read(hdr,0,20,0)
    if(hdr.toString('ascii',0,4)!=='glTF')return {head:'unknown',human:false,poseFile:null}
    const jsonLen=hdr.readUInt32LE(12)
    if(jsonLen<=0||jsonLen>4*1024*1024)return {head:'unknown',human:false,poseFile:null}
    const buf=Buffer.alloc(jsonLen)
    await fh.read(buf,0,jsonLen,20)
    const gltf=JSON.parse(buf.toString('utf8'))
    const nodes=(gltf.nodes||[]).map(n=>n.name).filter(Boolean)
    const head=nodes.find(n=>n.startsWith('meebits_head_'))||'unknown'
    if(head==='meebits_head_female'){
      return {head:'meebits_head_female',human:true,poseFile:POSES_FEMALE_HIGH}
    }
    if(head==='meebits_head_male'){
      const hasHeavyJaw=nodes.some(n=>/_jaw_/i.test(n)&&!/stubble|medicalmask/i.test(n))
      return {head:'meebits_head_male',human:true,poseFile:hasHeavyJaw?POSES_MALE_LOW:POSES_MALE_HIGH}
    }
    return {head,human:false,poseFile:null}
  }catch{
    return {head:'unknown',human:false,poseFile:null}
  }finally{
    await fh?.close().catch(()=>{})
  }
}

export async function describeMeebit(id,{source='bundled'}={}){
  const bundledEntry=BUNDLED_MEEBITS.find(m=>m.id===id)
  const [glbPath,customPose]=await Promise.all([findGlbPath(id),findCustomPosePath(id)])
  let head='meebits_head_male', human=false, poseFile=null
  if(glbPath){
    const info=await inspectGlbHead(glbPath)
    head=info.head
    human=info.human
    poseFile=info.poseFile
  }
  const resolvedSource=BUNDLED_IDS.has(id)?'bundled':(source==='bundled'&&glbPath?'local':source)
  const customName=id===DEFAULT_MEEBIT_ID&&typeof process.env.MEEBIT_NAME==='string'&&process.env.MEEBIT_NAME.trim()
    ? process.env.MEEBIT_NAME.trim()
    : null
  return {
    id,
    name:customName||`Meebit #${id}`,
    label:`Meebit #${id}`,
    source:resolvedSource,
    head,
    human,
    poses:customPose||poseFile,
    model:glbPath,
    available:!!glbPath,
    appearance:bundledEntry?.appearance||(head.endsWith('_elephant')?`an elephant Meebit (#${id})`:human?`a human Meebit (#${id})`:`a Meebit (#${id})`)
  }
}

async function ethCall(to,data,{rpcUrl=process.env.ETH_RPC_URL||DEFAULT_RPC_URL,fetchImpl=fetch}={}){
  const res=await fetchImpl(rpcUrl,{
    method:'POST',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method:'eth_call',params:[{to,data},'latest']}),
    signal:AbortSignal.timeout(10000)
  })
  if(!res.ok)throw new Error(`Ethereum RPC error (${res.status})`)
  const json=await res.json()
  if(json.error)throw new Error(json.error.message||'Ethereum RPC call failed')
  return json.result
}

const padHex32=hex=>hex.replace(/^0x/,'').toLowerCase().padStart(64,'0')
const padUint256=n=>BigInt(n).toString(16).padStart(64,'0')

// Read-only ERC-721 ownerOf(id) and delegate.xyz v2 checkDelegateForERC721 verification.
export async function checkMeebitOwnership(id,walletAddress,{rpcUrl=process.env.ETH_RPC_URL||DEFAULT_RPC_URL,fetchImpl=fetch}={}){
  const wallet=validAddress(walletAddress)
  if(!wallet)return {ok:false,reason:'Invalid Ethereum address.'}
  // ownerOf(uint256) selector: 0x6352211e
  const ownerHex=await ethCall(MEEBITS_CONTRACT,'0x6352211e'+padUint256(id),{rpcUrl,fetchImpl})
  if(!ownerHex||ownerHex.length<66)return {ok:false,reason:`Could not resolve holder for Meebit #${id}.`}
  const owner='0x'+ownerHex.slice(-40).toLowerCase()
  if(owner===wallet)return {ok:true,via:'owner',owner}
  // checkDelegateForERC721(address to, address from, address contract_, uint256 tokenId, bytes32 rights)
  // selector: 0xb9f36874
  const callData='0xb9f36874'
    +padHex32(wallet)
    +padHex32(owner)
    +padHex32(MEEBITS_CONTRACT)
    +padUint256(id)
    +'0'.repeat(64)
  const delHex=await ethCall(DELEGATE_REGISTRY_V2,callData,{rpcUrl,fetchImpl})
  const isDelegate=!!delHex&&BigInt(delHex)===1n
  return isDelegate?{ok:true,via:'delegate',owner}:{ok:false,owner,reason:`Meebit #${id} is held by ${owner.slice(0,6)}…${owner.slice(-4)}, not ${wallet.slice(0,6)}…${wallet.slice(-4)}.`}
}

export async function authorizeMeebit(id,{wallet=null,ownedIds=[],rpcUrl=process.env.ETH_RPC_URL||DEFAULT_RPC_URL,fetchImpl=fetch,allowLocal=true}={}){
  const tokenId=validMeebitId(id)
  if(!tokenId)return {ok:false,status:400,error:'Pick a Meebit ID from 1 to 20000.'}
  if(BUNDLED_IDS.has(tokenId))return {ok:true,source:'bundled',id:tokenId}
  if(allowLocal&&await findGlbPath(tokenId))return {ok:true,source:'local',id:tokenId}
  if(Array.isArray(ownedIds)&&ownedIds.includes(tokenId))return {ok:true,source:'owned',id:tokenId}
  const cleanWallet=validAddress(wallet)
  if(!cleanWallet){
    return {
      ok:false,
      status:403,
      error:`Meebit #${tokenId} is outside the ${BUNDLED_MEEBITS.length} bundled Meebits. Drop ${padId(tokenId)}.glb into assets/ or enter a holder or delegate.xyz address to verify access.`
    }
  }
  try{
    const check=await checkMeebitOwnership(tokenId,cleanWallet,{rpcUrl,fetchImpl})
    if(check.ok)return {ok:true,source:check.via,id:tokenId}
    return {ok:false,status:403,error:check.reason||`This address does not hold or have delegation for Meebit #${tokenId}.`}
  }catch(e){
    return {ok:false,status:503,error:'Could not verify on-chain holder status right now: '+e.message}
  }
}
