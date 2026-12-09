'use client'
import { useLayoutEffect, useRef } from 'react'
import { avatarVariant } from './avatar-mouth'
import type { ClyOrbState } from './cly-orb-state'
import { AVATAR_IMAGES } from './avatar-images'
import { blendSpeechShape, REST_SHAPE, type SpeechShape } from '@/audio/speech-shape'
import { PHOTO_LANDMARKS, warpPortrait } from './portrait-warp'

const EYES={female:{y:54,x1:33,x2:60,w:6,skin:'#dcb39c'},kore:{y:57,x1:36,x2:59,w:5,skin:'#efc4aa'}}
export function ClyAvatar({size,state='idle',levelRef,speechShapeRef,voice,paused=false,className}:{
  size:number;state?:ClyOrbState;levelRef?:{current:number};speechShapeRef?:{current:SpeechShape};voice?:string;paused?:boolean;className?:string
}) {
  const canvas=useRef<HTMLCanvasElement>(null)
  const blink=useRef<SVGGElement>(null)
  const variant=avatarVariant(voice)
  useLayoutEffect(()=>{
    const node=canvas.current
    if(!node)return
    // Render at device resolution so the lips and mouth interior stay crisp on high-density screens.
    const pixels=Math.max(1,Math.round(size*Math.min(3,Math.max(1,window.devicePixelRatio||1))))
    if(node.width!==pixels)node.width=pixels
    if(node.height!==pixels)node.height=pixels
    const ctx=node.getContext('2d',{willReadFrequently:true})
    if(!ctx)return
    let active=true,frame=0,last=0,drawnAt=0,shape=REST_SHAPE,original:ImageData|undefined,output:ImageData|undefined
    let blinkTimer:number|undefined,blinkEnd:number|undefined
    const reduced=window.matchMedia('(prefers-reduced-motion: reduce)')
    const rest=()=>{shape=REST_SHAPE;last=0;drawnAt=0;if(original)ctx.putImageData(original,0,0);node.dataset.mouth='closed'}
    const tick=(now:number)=>{
      const dt=last?now-last:16;last=now
      const level=levelRef?.current??0
      const target=speechShapeRef?.current??(level>0.035?{jaw:Math.min(1,level),spread:0.3,round:0,teeth:0}:REST_SHAPE)
      shape=blendSpeechShape(shape,target,dt)
      if(original&&output&&now-drawnAt>=30){
        drawnAt=now
        if(shape.jaw<0.035){if(node.dataset.mouth!=='closed')ctx.putImageData(original,0,0);node.dataset.mouth='closed'}
        else{
          // Only the mouth region changes, so only that part of the canvas is redrawn.
          const r=warpPortrait(original.data,output.data,node.width,node.height,PHOTO_LANDMARKS[variant],shape)
          ctx.putImageData(output,0,0,r.x,r.y,r.width,r.height);node.dataset.mouth=shape.jaw<0.3?'slight':'open'
        }
      }
      frame=requestAnimationFrame(tick)
    }
    const clearBlink=()=>{if(blinkTimer!==undefined)window.clearTimeout(blinkTimer);if(blinkEnd!==undefined)window.clearTimeout(blinkEnd);blink.current?.setAttribute('visibility','hidden')}
    const scheduleBlink=()=>{if(!blink.current||reduced.matches||document.hidden||paused)return;blinkTimer=window.setTimeout(()=>{blink.current?.setAttribute('visibility','visible');blinkEnd=window.setTimeout(()=>{blink.current?.setAttribute('visibility','hidden');scheduleBlink()},110)},3800+Math.random()*2600)}
    const sync=()=>{cancelAnimationFrame(frame);clearBlink();rest();scheduleBlink();if(original&&state==='speaking'&&!paused&&(levelRef||speechShapeRef)&&!reduced.matches&&!document.hidden)frame=requestAnimationFrame(tick)}
    const img=new Image()
    img.onload=()=>{if(!active)return;try{ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';ctx.clearRect(0,0,node.width,node.height);ctx.drawImage(img,0,0,node.width,node.height);original=ctx.getImageData(0,0,node.width,node.height);output=ctx.createImageData(node.width,node.height);node.style.opacity='1';sync()}catch{node.style.opacity='0'}}
    node.style.opacity='0';img.src=AVATAR_IMAGES[variant]
    sync();document.addEventListener('visibilitychange',sync);reduced.addEventListener('change',sync)
    return()=>{active=false;cancelAnimationFrame(frame);clearBlink();document.removeEventListener('visibilitychange',sync);reduced.removeEventListener('change',sync);rest()}
  },[state,paused,levelRef,speechShapeRef,variant,size])
  const eyes=variant==='charon'?undefined:EYES[variant]
  return <span aria-hidden="true" data-cly-avatar={variant} data-avatar-renderer="photo-lip-layers" data-avatar-state={paused?'paused':state} className={className}
    style={{position:'relative',display:'inline-grid',width:size,height:size,maxWidth:'100%',flexShrink:0,placeItems:'center',pointerEvents:'none',borderRadius:'50%',overflow:'hidden'}}>
    <img src={AVATAR_IMAGES[variant]} alt="" draggable={false} style={{display:'block',width:'100%',height:'100%',objectFit:'cover'}}/>
    <canvas ref={canvas} width={size} height={size} data-mouth="closed" style={{position:'absolute',inset:0,width:'100%',height:'100%',opacity:0}}/>
    <svg viewBox="0 0 100 100" style={{position:'absolute',inset:0,width:'100%',height:'100%'}}>
      {eyes&&<g ref={blink} visibility="hidden">{[eyes.x1,eyes.x2].map(x=><g key={x}><ellipse cx={x} cy={eyes.y} rx={eyes.w} ry="2.6" fill={eyes.skin}/><path d={`M${x-eyes.w} ${eyes.y} Q${x} ${eyes.y+2} ${x+eyes.w} ${eyes.y}`} fill="none" stroke="#52352e" strokeWidth=".6"/></g>)}</g>}
      <circle cx="50" cy="50" r="48.8" fill="none" stroke={state==='listening'?'#7b63d9':'#d6cef9'} strokeWidth="2.4"/>
    </svg>
  </span>
}
