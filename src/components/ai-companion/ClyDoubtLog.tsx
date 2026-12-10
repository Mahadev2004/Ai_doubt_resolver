'use client'

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { BookOpen, Download, X } from 'lucide-react'
import { api, errorMessage, type ConversationResult, type PastConversation, type Question, type Session } from '@/lib/cly-api'
import { doubtTopics, questionsForTopic, questionTopic, sortEntries, orderedSessions, validateLogConversation, logMessageLabel, type DoubtLogEntry, type DoubtLogSession } from '@/lib/doubt-log'
import { ClyMarkdown } from './ClyMarkdown'
import { loadKatex } from './katex-loader'

const printCss = `
@media print {
 @page { size: A4; margin: 16mm; }
 html, body { overflow:visible!important; height:auto!important; background:white!important; color:#171717!important; }
 body > :not(#cly-doubt-log-print-root) { display:none!important; }
 #cly-doubt-log-print-root { display:block!important; position:static!important; overflow:visible!important; }
 #cly-doubt-log-print-root dialog { display:block!important; position:static!important; margin:0!important; width:auto!important; max-width:none!important; max-height:none!important; height:auto!important; overflow:visible!important; border:0!important; padding:0!important; box-shadow:none!important; background:white!important; color:#171717!important; }
 #cly-doubt-log-print-root dialog::backdrop { display:none!important; }
 #cly-doubt-log-print-root .cly-log-shell, #cly-doubt-log-print-root .cly-log-scroll { display:block!important; height:auto!important; max-height:none!important; overflow:visible!important; padding:0!important; }
 #cly-doubt-log-print-root .cly-log-no-print { display:none!important; }
 #cly-doubt-log-print-root .cly-log-document { display:block!important; color:#171717!important; background:white!important; font-size:11pt; }
 #cly-doubt-log-print-root .cly-log-document * { color:#171717!important; }
 #cly-doubt-log-print-root .cly-log-document h1, #cly-doubt-log-print-root .cly-log-document h2, #cly-doubt-log-print-root .cly-log-document h3 { break-after:avoid; }
 #cly-doubt-log-print-root .cly-log-document .katex-display { white-space:normal; overflow:visible!important; font-size:.9em; }
 #cly-doubt-log-print-root .cly-log-document svg { max-width:100%; }
 #cly-doubt-log-print-root .cly-log-document p { orphans:2; widows:2; }
 #cly-doubt-log-print-root .cly-log-session + .cly-log-session { break-before:page; }
}`
const readableDate = (s:string) => new Date(s).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'})
function questionName(q:Question) { return [q.section,q.displayNumber!=null?'Question '+q.displayNumber:null].filter(Boolean).join(' · ') || 'Practice question' }
async function batches<T,R>(items: readonly T[], fn:(item:T)=>Promise<R>, signal:AbortSignal):Promise<R[]> {
  const out:R[]=[]
  for(let i=0;i<items.length;i+=4){if(signal.aborted)throw new DOMException('Aborted','AbortError');out.push(...await Promise.all(items.slice(i,i+4).map(fn)))}
  return out
}

export function ClyDoubtLogButton({questionId,disabled}:{questionId:string|null;disabled:boolean}) {
 const [open,setOpen]=useState(false)
 useEffect(()=>{if(disabled)setOpen(false)},[disabled])
 return <><button type="button" disabled={disabled} onClick={()=>setOpen(true)} className="cly-chip"><BookOpen aria-hidden="true" className="size-3.5"/>Doubt log</button>{open?<DoubtLog key={questionId??'dashboard'} questionId={questionId} onClose={()=>setOpen(false)}/>:null}</>
}

function DoubtLog({questionId,onClose}:{questionId:string|null;onClose:()=>void}) {
 const dialog=useRef<HTMLDialogElement>(null)
 const [questions,setQuestions]=useState<Question[]>([])
 const [topic,setTopic]=useState('')
 const [entries,setEntries]=useState<DoubtLogEntry[]>([])
 const [selected,setSelected]=useState<string[]>([])
 const [sessions,setSessions]=useState<DoubtLogSession[]>([])
 const [loading,setLoading]=useState(true)
 const [listLoading,setListLoading]=useState(false)
 const [preparing,setPreparing]=useState(false)
 const [error,setError]=useState('')
 const [retry,setRetry]=useState(0)
 const identity=useRef('')
 const request=useRef<AbortController|null>(null)
 const generation=useRef(0)
 useEffect(()=>{dialog.current?.showModal();return()=>{request.current?.abort();++generation.current}},[])
 useEffect(()=>{
   const ctl=new AbortController()
   setLoading(true);setError('');setQuestions([]);setTopic('');setEntries([]);setSelected([]);setSessions([])
   void (async()=>{
     try{
       const [session,result]=await Promise.all([api<Session>('/session',{signal:ctl.signal}),api<{questions:Question[]}>('/questions',{signal:ctl.signal})])
       if(!session.authenticated||!session.profile)throw new Error('Sign in to access your saved doubts.')
       if(session.mode==='site'&&!result.questions.length)throw new Error('Open a question from your signed-in practice page to view and export its saved doubt sessions.')
       if(ctl.signal.aborted)return
       identity.current=session.profile.id
       setQuestions(result.questions)
       const current=result.questions.find(q=>q.id===questionId)
       setTopic(current?questionTopic(current):doubtTopics(result.questions)[0]??'')
     }catch(e){if(!ctl.signal.aborted)setError(e instanceof Error?e.message:errorMessage(e))}
     finally{if(!ctl.signal.aborted)setLoading(false)}
   })()
   return()=>ctl.abort()
 },[questionId,retry])
 useEffect(()=>{
   setEntries([]);setSelected([]);setSessions([]);setError('')
   if(!topic||!questions.length)return
   const ctl=new AbortController()
   setListLoading(true)
   void (async()=>{
     try{
       const rows=await batches(questionsForTopic(questions,topic),async question=>{
         const result=await api<{conversations:PastConversation[]}>('/conversations?questionId='+encodeURIComponent(question.id),{signal:ctl.signal})
         return result.conversations.filter(chat=>chat.questionId===question.id).map(chat=>({question,chat}))
       },ctl.signal)
       if(!ctl.signal.aborted)setEntries(sortEntries(rows.flat()))
     }catch(e){if(!ctl.signal.aborted)setError(e instanceof Error?e.message:errorMessage(e))}
     finally{if(!ctl.signal.aborted)setListLoading(false)}
   })()
   return()=>{ctl.abort();setListLoading(false)}
 },[questions,topic])
 async function prepare(){
   if(preparing||!selected.length)return
   const token=++generation.current
   request.current?.abort()
   const ctl=new AbortController();request.current=ctl
   setPreparing(true);setError('');setSessions([])
   try{
     const profile=await api<Session>('/session',{signal:ctl.signal})
     if(!profile.authenticated||profile.profile?.id!==identity.current)throw new Error('Your profile changed. Reopen the doubt log.')
     const rows=await batches(entries.filter(e=>selected.includes(e.chat.id)),async entry=>{
       const result=await api<ConversationResult>('/conversations/'+encodeURIComponent(entry.chat.id),{signal:ctl.signal})
       return validateLogConversation(entry,result)
     },ctl.signal)
     await loadKatex().catch(()=>undefined)
     if(ctl.signal.aborted||token!==generation.current)return
     const valid=orderedSessions(rows)
     if(!valid.length)throw new Error('These conversations do not contain saved learner doubts.')
     setSessions(valid)
   }catch(e){if(!ctl.signal.aborted&&token===generation.current)setError(e instanceof Error?e.message:errorMessage(e))}
   finally{if(!ctl.signal.aborted&&token===generation.current)setPreparing(false)}
 }
 async function savePdf(){
   if(!sessions.length||preparing)return
   const token=generation.current
   try {
     const session=await api<Session>('/session')
     if(!session.authenticated||session.profile?.id!==identity.current)throw new Error('Your profile changed. Reopen the doubt log.')
     await document.fonts?.ready
     if(token!==generation.current||!dialog.current?.open)return
     const oldTitle=document.title;document.title='Cly - '+topic+' - Doubt notes'
     try{window.print()}finally{document.title=oldTitle}
   } catch(e){if(token===generation.current)setError(e instanceof Error?e.message:errorMessage(e))}
 }
 function changeTopic(value:string){request.current?.abort();++generation.current;setPreparing(false);setSessions([]);setTopic(value)}
 function toggle(id:string){setSessions([]);setSelected(old=>old.includes(id)?old.filter(x=>x!==id):[...old,id])}
 return createPortal(<div id="cly-doubt-log-print-root"><style>{printCss}</style><dialog ref={dialog} aria-label="Doubt log" onCancel={e=>{e.preventDefault();onClose()}} onClick={e=>{if(e.target===e.currentTarget)onClose()}} className="m-auto w-[min(94vw,760px)] max-w-none max-h-[85dvh] overflow-hidden rounded-2xl border border-line bg-paper p-0 text-ink shadow-xl backdrop:bg-black/30">
 <div className="cly-log-shell flex max-h-[85dvh] flex-col">
 <header className="cly-log-no-print flex shrink-0 justify-between gap-3 border-b border-line px-5 py-4"><div><h2 className="text-lg font-semibold">Your doubt log</h2><p className="mt-1 text-xs text-ink-muted">Saved text and voice doubts, organized by topic. Only accessible conversations for your signed-in profile are included.</p></div><button type="button" className="cly-icon-button" onClick={onClose} aria-label="Close doubt log"><X className="size-4"/></button></header>
 <div className="cly-log-scroll min-h-0 overflow-y-auto p-5">
 <div className="cly-log-no-print space-y-3">
 {loading?<p role="status">Loading your topics…</p>:<label className="block text-sm font-medium">Topic<select aria-label="Doubt log topic" className="mt-1 block w-full rounded-xl border border-line bg-paper px-3 py-2" value={topic} disabled={preparing} onChange={e=>changeTopic(e.target.value)}>{doubtTopics(questions).map(t=><option key={t}>{t}</option>)}</select></label>}
 {error?<div role="alert" className="text-sm text-rose-ink">{error} <button type="button" onClick={()=>setRetry(x=>x+1)} disabled={preparing} className="cly-chip">Retry</button></div>:null}
 {listLoading?<p role="status">Loading saved sessions…</p>:!loading&&!entries.length&&!error?<p className="text-sm text-ink-muted">No saved doubts for this topic yet.</p>:null}
 {entries.length>0?<><p className="text-xs text-ink-muted">Select sessions to include. Up to 40 recent chats per accessible question.</p><div className="flex gap-2"><button className="cly-chip" type="button" disabled={preparing} onClick={()=>{setSelected(entries.map(e=>e.chat.id));setSessions([])}}>Select all</button><button className="cly-chip" type="button" disabled={preparing} onClick={()=>{setSelected([]);setSessions([])}}>Clear</button></div><ul className="max-h-52 overflow-y-auto divide-y divide-line rounded-xl border border-line">{entries.map(e=><li key={e.chat.id}><label className="flex gap-3 p-3 text-sm"><input type="checkbox" disabled={preparing} checked={selected.includes(e.chat.id)} onChange={()=>toggle(e.chat.id)}/><span className="min-w-0 flex-1"><strong className="block">{questionName(e.question)}</strong><span className="block break-words">{e.chat.preview}</span><span className="text-xs text-ink-muted">{readableDate(e.chat.updatedAt)} · {e.chat.messageCount} messages</span></span></label></li>)}</ul></>:null}
 <div className="flex flex-wrap gap-2"><button type="button" className="cly-chip" disabled={!selected.length||preparing||listLoading} onClick={()=>void prepare()}>{preparing?'Preparing notes…':'Preview selected notes ('+selected.length+')'}</button><button type="button" className="cly-chip" disabled={!sessions.length||preparing} onClick={()=>void savePdf()}><Download aria-hidden="true" className="size-4"/>Save PDF</button></div>
 <p className="text-xs text-ink-muted">Choose Save as PDF in your browser’s print dialog. Notes are saved Cly explanations, not independently verified answers.</p>
 </div>
 {sessions.length?<article className="cly-log-document mt-5 space-y-6 border-t border-line pt-5">
 <h1 className="text-2xl font-semibold">Cly — Doubt &amp; revision notes</h1><p className="text-sm">Topic: {topic} · {sessions.length} saved sessions</p>
 {sessions.map((s,i)=><section className="cly-log-session space-y-4" key={s.chat.id}><h2 className="text-lg font-semibold">{i+1}. {questionTopic(s.question)} — {questionName(s.question)}</h2><p className="text-xs text-ink-muted">Started {readableDate(s.chat.createdAt)} · Last updated {readableDate(s.chat.updatedAt)}</p><div className="rounded-lg border border-line p-3"><h3 className="mb-2 font-semibold">Question</h3>{s.question.context?<ClyMarkdown content={s.question.context}/>:null}<ClyMarkdown content={s.question.stem}/>{s.question.options?.map(o=><div key={o.label}>{o.label}. <ClyMarkdown content={o.text}/></div>)}</div>{s.messages.map(m=><div className="space-y-2 break-words" key={m.id}><h3 className="font-semibold">{logMessageLabel(m)} · {m.mode==='VOICE'?'Voice':m.mode==='SUMMARY'?'Summary':'Text'}</h3>{m.role==='USER'?<p className="whitespace-pre-wrap">{m.contentMarkdown}</p>:<><ClyMarkdown content={m.contentMarkdown} knownMath={m.math}/>{m.math?.map(eq=><div key={eq.id}><ClyMarkdown content={'\\['+eq.latex+'\\]'}/>{eq.caption?<p className="text-xs">{eq.caption}</p>:null}</div>)}</>}{m.interrupted?<p className="text-xs text-ink-muted">Interrupted — transcript may include words not played.</p>:null}</div>)}</section>)}
 <p className="text-xs">AI-generated explanations can contain mistakes. Recheck important steps before revision.</p></article>:null}
 </div></div></dialog></div>,document.body)
}
