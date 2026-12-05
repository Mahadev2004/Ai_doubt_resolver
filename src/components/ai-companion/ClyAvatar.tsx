'use client'
import { useLayoutEffect, useRef } from 'react'
import { avatarMouthPose, avatarVariant, type MouthPose } from './avatar-mouth'
import type { ClyOrbState } from './cly-orb-state'
import { AVATAR_IMAGES } from './avatar-images'

const MOUTHS: Record<ReturnType<typeof avatarVariant>, Record<MouthPose,string>> = {
  female: {closed:'',slight:'M41 74 Q47 73 53 74 Q47 77 41 74Z',open:'M41 74 Q47 72 53 74 Q51 80 47 80 Q43 80 41 74Z'},
  kore: {closed:'',slight:'M38 80 Q50 79 62 80 Q50 83 38 80Z',open:'M38 80 Q50 78 62 80 Q56 87 50 87 Q44 87 38 80Z'},
  charon: {closed:'',slight:'M43 85 Q51 84 60 83 Q53 87 43 85Z',open:'M43 85 Q51 83 60 83 Q57 89 51 89 Q46 89 43 85Z'},
}
export function ClyAvatar({size,state='idle',levelRef,voice,paused=false,className}:{
  size:number;state?:ClyOrbState;levelRef?:{current:number};voice?:string;paused?:boolean;className?:string
}) {
  const mouth=useRef<SVGPathElement>(null)
  const variant=avatarVariant(voice)
  useLayoutEffect(()=>{
    const node=mouth.current
    if(!node)return
    let pose:MouthPose|null=null
    let timer:number|undefined
    const reduced=window.matchMedia('(prefers-reduced-motion: reduce)')
    const draw=(next:MouthPose)=>{
      if(next===pose)return
      pose=next
      node.setAttribute('d',MOUTHS[variant][next])
      node.setAttribute('visibility',next==='closed'?'hidden':'visible')
      node.setAttribute('data-mouth',next)
    }
    const sync=()=>{
      if(timer!==undefined)window.clearInterval(timer)
      timer=undefined
      draw('closed')
      if(state!=='speaking'||paused||!levelRef||reduced.matches||document.hidden)return
      const sample=()=>draw(avatarMouthPose(levelRef.current,true))
      sample();timer=window.setInterval(sample,50)
    }
    sync()
    document.addEventListener('visibilitychange',sync)
    reduced.addEventListener('change',sync)
    return()=>{if(timer!==undefined)window.clearInterval(timer);document.removeEventListener('visibilitychange',sync);reduced.removeEventListener('change',sync);draw('closed')}
  },[state,paused,levelRef,variant])
  return <span aria-hidden="true" data-cly-avatar={variant} data-avatar-state={paused?'paused':state} className={className}
    style={{display:'inline-grid',width:size,height:size,maxWidth:'100%',flexShrink:0,placeItems:'center',pointerEvents:'none'}}>
    <svg width={size} height={size} viewBox="0 0 100 100" style={{display:'block',maxWidth:'100%',height:'auto',borderRadius:'50%',overflow:'hidden'}}>
      <image href={AVATAR_IMAGES[variant]} width="100" height="100" />
      <path ref={mouth} d="" data-mouth="closed" fill="#632f32" stroke="#a86c60" strokeWidth="0.45" visibility="hidden"/>
      <circle cx="50" cy="50" r="48.8" fill="none" stroke={state==='listening'?'#7b63d9':'#d6cef9'} strokeWidth="2.4"/>
    </svg>
  </span>
}
