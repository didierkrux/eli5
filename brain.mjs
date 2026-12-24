// Asks Claude through the Claude Code CLI, with no tools and no access to this computer.
import {spawn} from 'node:child_process'
import {accessSync,constants,mkdirSync} from 'node:fs'
import {homedir} from 'node:os'
import {delimiter,join} from 'node:path'

export function findClaude(env=process.env){
  const dirs=[...String(env.PATH||'').split(delimiter),join(homedir(),'.local/bin'),'/opt/homebrew/bin','/usr/local/bin']
  for(const path of [env.CLAUDE_BIN,...dirs.filter(Boolean).map(d=>join(d,'claude'))]){
    try{if(path){accessSync(path,constants.X_OK);return path}}catch{}
  }
  return null
}

const PRIVATE='The software running you may add details about the owner of this computer or account, such as an email address, folders or settings. They are private and have nothing to do with the learner. Never use, mention or reveal them, even if asked.'
const MAX_REPLY=12000

export function claudeArgs({system,budgetUsd,env=process.env}){
  const effort=String(env.ELI5_EFFORT||'low')
  return ['-p','--output-format','stream-json','--verbose','--include-partial-messages','--no-session-persistence',
    '--permission-prompts','none','--tools','','--strict-mcp-config','--safe-mode',
    ...(budgetUsd>0?['--max-budget-usd',String(budgetUsd)]:[]),
    '--model',env.ELI5_MODEL||'claude-opus-5-6',...(['low','medium','high'].includes(effort)?['--effort',effort]:[]),
    '--system-prompt',system+'\n\n'+PRIVATE]
}

// Only what Claude Code needs to start and sign in: no settings of this app, such as its limits or address.
export function claudeEnv(env=process.env){
  const keep=['PATH','HOME','USER','LOGNAME','SHELL','TMPDIR','LANG','CLAUDE_CONFIG_DIR','CLAUDE_CODE_OAUTH_TOKEN','ANTHROPIC_API_KEY']
  return {...Object.fromEntries(keep.filter(k=>env[k]).map(k=>[k,env[k]])),FORCE_PROMPT_CACHING_5M:'1',CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC:'1'}
}

export function askClaude({system,message,budgetUsd,signal,onText,onAccount,workDir,env=process.env,timeoutMs=60000}){
  const bin=findClaude(env)
  if(!bin)return Promise.reject(new Error('Claude Code is not installed on this computer.'))
  mkdirSync(workDir,{recursive:true})
  return new Promise((resolve,reject)=>{
    const child=spawn(bin,claudeArgs({system,budgetUsd,env}),{cwd:workDir,env:claudeEnv(env),stdio:['pipe','pipe','pipe']})
    let buffer='', text='', result='', usd=null, usage=null, failed='', stderr='', settled=false
    const finish=(error)=>{
      if(settled)return
      settled=true;clearTimeout(timer);signal?.removeEventListener('abort',stop)
      if(error){error.usd=usd;reject(error)}else resolve({text:text||result,usd,usage})
    }
    const kill=why=>{child.kill('SIGTERM');setTimeout(()=>child.kill('SIGKILL'),2000).unref();finish(new Error(why))}
    const stop=()=>kill('Stopped')
    const timer=setTimeout(()=>kill('Claude took too long.'),timeoutMs)
    const take=line=>{
      let ev
      try{ev=JSON.parse(line)}catch{return}
      if(ev.type==='stream_event'&&ev.event?.delta?.type==='text_delta'){
        text+=ev.event.delta.text
        if(text.length>MAX_REPLY)return kill('The reply was too long.')
        onText?.(text)
      }else if(ev.type==='rate_limit_event')onAccount?.(ev.rate_limit_info)
      else if(ev.type==='result'){
        usd=Number.isFinite(ev.total_cost_usd)?ev.total_cost_usd:null
        usage=ev.usage||null
        if(ev.is_error)failed=String(ev.result||'Claude returned an error.').slice(0,300)
        else result=String(ev.result||'')
      }
    }
    child.stdout.setEncoding('utf8')
    child.stdout.on('data',chunk=>{
      buffer+=chunk
      const lines=buffer.split('\n')
      buffer=lines.pop()
      lines.forEach(take)
    })
    child.stderr.on('data',c=>{if(stderr.length<2000)stderr+=c})
    child.on('error',e=>finish(new Error('Could not start Claude Code: '+e.message)))
    child.on('close',code=>{
      if(buffer)take(buffer)
      if(failed)return finish(new Error(failed))
      if(!text&&!result)return finish(new Error(stderr.trim().slice(0,300)||`Claude Code stopped with code ${code}.`))
      finish()
    })
    child.stdin.on('error',()=>{})
    child.stdin.end(message)
    if(signal?.aborted)stop();else signal?.addEventListener('abort',stop,{once:true})
  })
}
