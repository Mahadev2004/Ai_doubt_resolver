import type { VoiceEvent } from './voice-session'

export type GuidedStep = { id:string; visual?:unknown; equation?:unknown; pinned?:unknown[]; start:number; end:number; buffers:AudioBuffer[]; captionAligned?:boolean }
const MAX_STEPS=96
const MAX_REPLAY_SECONDS=120

/** Server cues precede the associated PCM. Use the output clock, never websocket arrival time. */
export class GuidedTimeline {
  steps: GuidedStep[] = []
  pending: GuidedStep | null = null
  active = -1
  private seconds = 0
  private completeAt: number | null = null
  private nextTurn = false
  constructor(private emit:(event:VoiceEvent)=>void) {}
  reset() { this.steps=[];this.pending=null;this.active=-1;this.seconds=0;this.completeAt=null;this.nextTurn=false;this.emit({type:'guided_reset'}) }
  enqueue(event:VoiceEvent, now:number, queuedUntil:number) {
    if(typeof event.id!=='string'||(!event.visual&&!event.equation)) return
    this.tick(now)
    let carry:unknown; let pinned:unknown[]|undefined
    if(this.nextTurn) {
      const shown=this.steps.slice(0,this.active+1)
      carry=[...shown].reverse().find(s=>s.visual)?.visual
      // A follow-up on the same board keeps the equations already pinned beside it; a new diagram starts clean.
      if(!event.visual) pinned=[...(shown[0]?.pinned??[]),...shown.map(s=>s.equation).filter(Boolean)].slice(-4)
      this.reset()
    }
    // A newly queued turn must not be marked finished at the previous turn's audio boundary.
    this.completeAt=null
    const boundary=Math.max(now,this.steps.at(-1)?.start??0,queuedUntil-(event.captionAligned?0.8:0));
    if(this.steps.length>=MAX_STEPS) return
    const step:GuidedStep={id:event.id,visual:event.visual??carry,equation:event.equation,...(pinned?.length?{pinned}:{}),start:boundary,end:boundary,buffers:[],captionAligned:event.captionAligned===true}
    // Several cues may precede the same audio chunk; commit the earlier cue at the shared boundary rather than blocking the queue.
    // A caption may arrive just after its audio. Schedule against the output clock with bounded lookback.
    if(this.pending)this.pending=null;
    this.steps.push(step);this.pending=step.captionAligned?null:step
    // Initial diagram is visible before speech. Later cues wait for their audio boundary.
    if(this.active<0 && boundary<=now) this.activate(this.steps.length-1)
    else this.tick(now)
  }
  audio(buffer:AudioBuffer, when:number) {
    // A newly arriving answer must not overwrite a fully played previous answer.
    if(this.nextTurn && !this.pending){return}
    if(this.pending) { this.pending.start=when; this.pending=null }
    const step=this.steps.at(-1)
    if(!step) return
    step.end=when+buffer.duration
    if(this.seconds+buffer.duration<=MAX_REPLAY_SECONDS){step.buffers.push(buffer);this.seconds+=buffer.duration}
  }
  tick(now:number) {
    for(let i=this.active+1;i<this.steps.length;i++){
      const step=this.steps[i]!
      if(step===this.pending || step.start>now) break
      this.activate(i)
    }
    if(this.completeAt!==null&&now>=this.completeAt){this.completeAt=null;this.nextTurn=true;this.emit({type:'guided_finished'})}
  }
  activate(index:number) {
    const step=this.steps[index];if(!step)return
    this.active=index;this.emit({type:'guided_active',id:step.id,visual:step.visual,equation:step.equation,index,total:this.steps.length})
  }
  complete(when:number){this.pending=null;this.completeAt=when}
  cancel(ids:string[],now:number){
    const cancelled=new Set(ids);const activeId=this.steps[this.active]?.id
    this.steps=this.steps.filter((step,i)=>i<=this.active||!cancelled.has(step.id))
    if(this.pending&&cancelled.has(this.pending.id))this.pending=null
    if(activeId&&cancelled.has(activeId))this.interrupt(now)
  }
  interrupt(now:number, stopping=false){
    this.tick(now)
    // Do not retain unheard cues or replay audio that was still queued at interruption.
    this.steps=this.steps.slice(0,this.active+1)
    const last=this.steps.at(-1)
    if(last&&last.end>now){last.buffers=[];last.end=now}
    this.pending=null;this.completeAt=null;this.nextTurn=true
    this.emit({type:'guided_finished',interrupted:!stopping})
  }
}
