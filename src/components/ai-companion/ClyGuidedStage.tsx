'use client'
import { memo, useEffect, useRef, useState } from 'react'
import type { GuidedStep } from '@/audio/guided-timeline'
import { ClyVisual, type ClyVisualSpec } from './ClyVisual'
import { ClyMathText } from './ClyMathText'
import { readMathSnippets } from '@/lib/math-types'

/** Beside the transcript (`fill`) the board has its half of the screen; otherwise it is a strip above it. */
const frame=(fill:boolean,maxHeight:string)=>({className:fill?'min-h-0 min-w-0 flex-1 bg-paper px-4 py-3':'shrink-0 min-w-0 border-y border-line bg-paper px-3 py-2',style:{display:'flex',flexDirection:'column' as const,...(fill?{}:{maxHeight})}})
const figureArea=(fill:boolean)=>fill?'min-h-0 flex-1 overflow-auto overscroll-contain [container-type:size] [&_svg[role=img]]:!max-h-[max(15rem,calc(100cqh-4rem))] [&_svg[role=img]]:!max-w-[38rem]':'min-h-0 overflow-auto overscroll-contain'

export function ClyGuidedStage({steps,index,voiceActive,paused,finished,pause,resume,onAsk,pinned,onPinnedChange,fill=false}:{steps:GuidedStep[];index:number;voiceActive:boolean;paused:boolean;finished:boolean;pause:()=>void;resume:()=>void;onAsk:(label:string)=>void;pinned:boolean;onPinnedChange:(pinned:boolean)=>void;fill?:boolean}){
  const [expanded,setExpanded]=useState(false)
  const [review,setReview]=useState<number|null>(null)
  const [replaying,setReplaying]=useState(false)
  const replayContext=useRef<AudioContext|null>(null)
  const replayGeneration=useRef(0)
  const ticking=useRef(0)
  const firstId=steps[0]?.id
  const stopReplay=()=>{++replayGeneration.current;cancelAnimationFrame(ticking.current);void replayContext.current?.close().catch(()=>undefined);replayContext.current=null;setReplaying(false)}
  useEffect(()=>{setReview(null);setExpanded(false);stopReplay();return()=>{++replayGeneration.current;cancelAnimationFrame(ticking.current);void replayContext.current?.close().catch(()=>undefined);replayContext.current=null}},[firstId])
  useEffect(()=>{if(voiceActive){setReview(null);stopReplay()}},[voiceActive])
  const current=Math.max(0,Math.min(steps.length-1,review??index))
  const selected=steps[current]
  const figure=steps.slice(0,current+1).reverse().find(s=>s.visual)?.visual as ClyVisualSpec|undefined
  const equation=readMathSnippets(selected?.equation?[selected.equation]:[])?.[0]
  // Every equation so far stays pinned beside the diagram, so speech captions cannot scroll it away.
  const equations=pinnedEquations(steps,current)
  // The newest equation is the one being explained: keep it in sight.
  const equationList=useRef<HTMLDivElement|null>(null)
  useEffect(()=>{if(equationList.current)equationList.current.scrollTop=equationList.current.scrollHeight},[equations.length,pinned])
  const canReplay=!voiceActive&&steps.some(s=>s.buffers.length)
  async function replay(all:boolean){
    if(!canReplay)return
    stopReplay()
    const generation=++replayGeneration.current
    try{
      const context=new AudioContext({sampleRate:24000});replayContext.current=context
      await context.resume();if(generation!==replayGeneration.current){void context.close();return}
      let when=context.currentTime+.05
      const marks:{at:number;index:number}[]=[]
      for(const i of all?steps.map((_,i)=>i):[current]){
        const step=steps[i];if(!step?.buffers.length)continue
        marks.push({at:when,index:i})
        for(const buffer of step.buffers){const source=context.createBufferSource();source.buffer=buffer;source.connect(context.destination);source.start(when);when+=buffer.duration}
      }
      if(!marks.length){stopReplay();return}
      setReplaying(true)
      const tick=()=>{if(generation!==replayGeneration.current)return;const now=context.currentTime;if(now>=when){stopReplay();return}const mark=marks.filter(m=>m.at<=now).at(-1);if(mark)setReview(mark.index);ticking.current=requestAnimationFrame(tick)}
      tick()
    }catch{stopReplay()}
  }
  if(!selected)return null
  const label=(figure && 'caption' in figure ? figure.caption : undefined)??equation?.caption??'Follow Cly’s explanation'
  return <section aria-label="Guided visual stage" {...frame(fill,expanded?'66%':'44%')}>
    <div className="flex flex-wrap items-center justify-between gap-1 text-xs"><span className="font-semibold text-ink">Teaching board</span><div className="flex gap-2"><button type="button" className="text-indigo" onClick={()=>onPinnedChange(!pinned)}>{fill?'Hide board':pinned?'Unpin':'Pin'}</button>{pinned&&!fill?<button type="button" className="text-indigo" onClick={()=>setExpanded(v=>!v)}>{expanded?'Shrink':'Expand'}</button>:null}</div></div>
    {pinned?<>{figure||!fill?<div className={figureArea(fill)} aria-label={label}>{figure?<ClyVisual visual={figure} onAsk={onAsk}/>:null}</div>:null}{equations.length?<div ref={equationList} aria-label="Pinned equations" className={fill?(figure?'max-h-[38%] shrink-0 space-y-2 overflow-auto pt-2':'min-h-0 flex-1 space-y-2 overflow-auto pt-2'):'shrink-0 max-h-[30%] space-y-1 overflow-auto'}>{equations.map(item=><div key={item.id} className={item.latex===equation?.latex?'rounded-lg bg-indigo-tint p-2 ring-1 ring-indigo/30':'rounded-lg bg-paper-2 p-2'}><ClyMathText text={"\\["+item.latex+"\\]"} />{item.caption?<p className="text-xs text-ink-2">{item.caption}</p>:null}</div>)}</div>:null}<div className="flex flex-wrap items-center justify-center gap-2 pt-1 text-[11px]">
    {!voiceActive?<><button type="button" className="cly-chip !py-1 !text-xs" disabled={current===0} onClick={()=>setReview(current-1)}>Previous step</button><button type="button" className="cly-chip !py-1 !text-xs" disabled={current>=steps.length-1} onClick={()=>setReview(current+1)}>Next step</button></>:null}
    </div>{voiceActive?<p className="text-center text-[10px] text-ink-muted">{paused?'Paused briefly; resumes automatically to protect the live connection.':'Tap a highlighted part to ask about it. Speak to ask a follow-up.'}</p>:null}</>:<p className="text-xs text-ink-muted">Visual hidden. Pin to follow the explanation.</p>}
  </section>
}

/** The distinct equations shown up to this step (with those carried from the last turn), newest last, at most four. */
export function pinnedEquations(steps:GuidedStep[],current:number){
  const seen=new Map<string,unknown>()
  for(const item of [...(steps[0]?.pinned??[]),...steps.slice(0,current+1).map(s=>s.equation)]){
    const latex=(item as {latex?:unknown}|undefined)?.latex
    if(typeof latex==='string'){seen.delete(latex);seen.set(latex,item)}
  }
  return readMathSnippets([...seen.values()].slice(-4))??[]
}

/** A saved diagram is a static reference, not a live teaching sequence. */
export const ClyStaticBoard=memo(function ClyStaticBoard({visual,pinned,onPinnedChange,fill=false}:{visual:ClyVisualSpec;pinned:boolean;onPinnedChange:(pinned:boolean)=>void;fill?:boolean}){
  // Remove emphasis, but preserve unrevealed parts and the validated diagram data.
  const clean: ClyVisualSpec = {...visual,focusTargets:[]}
  if(clean.type==='geometry'){clean.points=clean.points.map(p=>({...p,highlight:false}));clean.segments=clean.segments.map(s=>({...s,highlight:false}))}
  if(clean.type==='arrangement')clean.items=clean.items.map(item=>({...item,active:false}))
  if(clean.type==='equation')clean.terms=clean.terms.map(term=>({...term,active:false}))
  if(clean.type==='table')clean.active=[]
  return <section aria-label="Teaching board" {...frame(fill,'44%')}>
    <div className="flex items-center justify-between gap-1 text-xs"><span className="font-semibold text-ink">Teaching board</span><button type="button" className="text-indigo" onClick={()=>onPinnedChange(!pinned)}>{fill?'Hide board':pinned?'Unpin':'Pin'}</button></div>
    {pinned?<div className={figureArea(fill)}><ClyVisual visual={clean}/></div>:<p className="text-xs text-ink-muted">Visual hidden. Pin to review the diagram.</p>}
  </section>
})
