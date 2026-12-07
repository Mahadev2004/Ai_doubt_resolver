import { REST_SHAPE, type SpeechShape } from './speech-shape'
export type PhoneFrame = {time:number;phone:string}
export function phoneShape(phone:string):SpeechShape | undefined {
 const p=phone.normalize('NFD').replace(/[\u0300-\u036fːˑʰʷʲˈˌ]/gu,'')
 if(!p||p.startsWith('<')||p==='|')return undefined
 if(/^[pbm]/u.test(p))return {jaw:0,spread:.1,round:.1,teeth:0}
 if(/^[fvʋ]/u.test(p))return {jaw:.18,spread:.42,round:0,teeth:.9}
 if(/^[uʊoɔwɯ]/u.test(p))return {jaw:.43,spread:0,round:.95,teeth:.05}
 if(/^[iɪeɛæj]/u.test(p))return {jaw:.39,spread:.95,round:0,teeth:.45}
 if(/^[aɑɐʌəɜɒ]/u.test(p))return {jaw:.86,spread:.35,round:.1,teeth:.2}
 if(/^[szʃʒɕʑtʈdɖnɳɲlɭrɾɽ]/u.test(p))return {jaw:.25,spread:.48,round:0,teeth:.55}
 if(/^[kgɡŋxɣhɦq]/u.test(p))return {jaw:.43,spread:.25,round:.1,teeth:.1}
 return undefined
}
/** Absolute AudioContext time; never replay late inference or extrapolate indefinitely. */
export class PhoneTimeline {
 private frames:PhoneFrame[]=[]
 add(frames:PhoneFrame[],now:number){
  this.frames=this.frames.filter(f=>f.time>=now-.08)
  this.frames.push(...frames.filter(f=>Number.isFinite(f.time)&&f.time>=now-.04&&f.time<=now+30&&typeof f.phone==='string'))
  this.frames.sort((a,b)=>a.time-b.time);this.frames=this.frames.slice(0,1800)
 }
 at(now:number):SpeechShape|undefined {
  while(this.frames.length>1&&this.frames[1]!.time<now-.08)this.frames.shift()
  let best:PhoneFrame|undefined
  for(const f of this.frames){if(f.time>now+.07)break;if(Math.abs(f.time-now)<=.07&&(!best||Math.abs(f.time-now)<Math.abs(best.time-now)))best=f}
  return best?phoneShape(best.phone):undefined
 }
 clear(){this.frames=[]}
}
/** Only enable explicitly for research. No model downloads in normal sessions. */
export function experimentalPhonesEnabled(){
 try{return typeof window!=='undefined'&&new URL(window.location.href).searchParams.get('phonemeLipSync')==='1'}catch{return false}
}
export class PhoneRecognizer {
 private worker:Worker|null=null
 private ready=false
 private pending=false
 private epoch=0
 private chunks:Float32Array[]=[]
 private count=0
 private startTime=0
 private rate=0
 timeline=new PhoneTimeline()
 constructor(private clock:()=>number){
  if(!experimentalPhonesEnabled()||typeof Worker==='undefined')return
  try{
   const w=new Worker('/audio/phoneme-worker.mjs',{type:'module'})
   this.worker=w
   w.onmessage=e=>{
    if(w!==this.worker)return
    if(e.data?.type==='ready'){this.ready=true;return}
    if(e.data?.type==='error'){this.dispose();return}
    if(e.data?.type==='result'){this.pending=false;if(e.data.epoch===this.epoch&&Array.isArray(e.data.frames))this.timeline.add(e.data.frames,this.clock())}
   }
   w.onerror=()=>this.dispose()
  }catch{this.dispose()}
 }
 enqueue(samples:Float32Array,rate:number,when:number){
  if(!this.ready||!this.worker||!samples.length||!(rate>0))return
  if(this.count&&(this.rate!==rate||Math.abs(when-(this.startTime+this.count/this.rate))>.04)){this.chunks=[];this.count=0}
  if(!this.count){this.startTime=when;this.rate=rate}
  this.chunks.push(samples);this.count+=samples.length
  if(this.count<rate*.7)return
  // One in-flight job maximum. Drop rather than grow a delayed inference queue.
  if(this.pending||this.count>rate*2){this.chunks=[];this.count=0;return}
  const pcm=new Float32Array(this.count);let i=0
  for(const chunk of this.chunks){pcm.set(chunk,i);i+=chunk.length}
  this.chunks=[];this.count=0;this.pending=true
  try{this.worker.postMessage({pcm,rate,start:this.startTime,epoch:this.epoch},[pcm.buffer])}catch{this.dispose()}
 }
 reset(){this.epoch++;this.timeline.clear();this.chunks=[];this.count=0}
 dispose(){this.reset();this.worker?.terminate();this.worker=null;this.ready=false;this.pending=false}
}
