import type { VoiceEvent } from './voice-session'

export type GuidedStep = { id:string; visual?:unknown; equation?:unknown; pinned?:unknown[]; start:number; end:number; buffers:AudioBuffer[]; captionAligned?:boolean; spoken?:number; speech?:Speech }
/** One reply's audio on the output clock and the caption characters said over it. */
type Speech = { segments:{when:number;dur:number}[]; chars:number; done:boolean; generated?:boolean }
const MAX_STEPS=96
const MAX_REPLAY_SECONDS=120
// Gemini's caption runs ahead of its audio, by 0.2 to 2 s and differently each time (measured on the
// testing site, 21 Dec 2026), so a highlight keyed to when its caption arrived lit about 1.5 s early.
// A caption cue carries where its words are in the reply's caption (spoken characters); it is placed
// at that share of the reply's audio. Until the reply has finished arriving the share uses the speech
// rate of earlier replies. Cues without a position wait CAPTION_LEAD_SECONDS past the queued audio.
export const CAPTION_LEAD_SECONDS=0.6
const DEFAULT_CHARS_PER_SECOND=15.5

/** Server cues precede the associated PCM. Use the output clock, never websocket arrival time. */
export class GuidedTimeline {
  steps: GuidedStep[] = []
  pending: GuidedStep | null = null
  active = -1
  private seconds = 0
  private completeAt: number | null = null
  private nextTurn = false
  private boardHidden = false
  private speech: Speech = { segments:[], chars:0, done:false }
  private charsPerSecond = DEFAULT_CHARS_PER_SECOND
  constructor(private emit:(event:VoiceEvent)=>void) {}
  reset() { this.steps=[];this.pending=null;this.active=-1;this.seconds=0;this.completeAt=null;this.nextTurn=false;this.emit({type:'guided_reset'}) }
  setBoardHidden(hidden:boolean) {
    if(this.boardHidden===hidden)return
    this.boardHidden=hidden;this.reset();this.speech={segments:[],chars:0,done:false}
  }
  enqueue(event:VoiceEvent, now:number, queuedUntil:number) {
    if(this.boardHidden)return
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
    const boundary=Math.max(now,this.steps.at(-1)?.start??0,queuedUntil+(event.captionAligned?CAPTION_LEAD_SECONDS:0));
    if(this.steps.length>=MAX_STEPS) return
    const spoken=event.captionAligned===true&&Number.isSafeInteger(event.spoken)&&(event.spoken as number)>=0?event.spoken as number:undefined
    const step:GuidedStep={id:event.id,visual:event.visual??carry,equation:event.equation,...(pinned?.length?{pinned}:{}),start:boundary,end:boundary,buffers:[],captionAligned:event.captionAligned===true,...(spoken!==undefined?{spoken,speech:this.currentSpeech()}:{})}
    // Several cues may precede the same audio chunk; commit the earlier cue at the shared boundary rather than blocking the queue.
    // A caption may arrive just after its audio. Schedule against the output clock with bounded lookback.
    if(this.pending)this.pending=null;
    this.steps.push(step);this.pending=step.captionAligned?null:step
    // Initial diagram is visible before speech. Later cues wait for their audio boundary.
    if(this.active<0 && boundary<=now) this.activate(this.steps.length-1)
    else this.tick(now)
  }
  /** Caption characters of the current reply so far (from the server's transcript events). */
  spoken(chars:number) {
    if(this.boardHidden)return
    if(!Number.isSafeInteger(chars)||chars<0)return
    const speech=this.currentSpeech()
    speech.chars=Math.max(speech.chars,chars)
  }
  /** The whole reply has arrived (audio and caption), though it is still playing. */
  generated(chars:number) {
    // A reply already closed (finished or interrupted) has nothing left to learn.
    if(this.speech.done)return
    const speech=this.speech
    if(Number.isSafeInteger(chars)&&chars>0)speech.chars=Math.max(speech.chars,chars)
    speech.generated=true
    this.place()
  }
  /** A finished reply's speech is replaced by the next reply's on its first caption or audio. */
  private currentSpeech() {
    if(this.speech.done)this.speech={segments:[],chars:0,done:false}
    return this.speech
  }
  /** Output-clock time at which `chars` caption characters of a reply have been said, if known. */
  private spokenAt(speech:Speech, chars:number) {
    const total=speech.segments.reduce((sum,s)=>sum+s.dur,0)
    if(!total)return null
    // A finished reply: its own rate. Arriving: once 5 s of it is here, its caption so far over that
    // audio (the caption runs about a second ahead); before that, the rate of earlier replies. A
    // late turn_complete then no longer pushes every highlight to the end of the reply.
    const live=total>=5&&speech.chars>0?speech.chars/(total+1):0
    const whole=(speech.done||speech.generated)&&speech.chars>0
    const rate=whole?speech.chars/total:live>=8&&live<=30?live:this.charsPerSecond
    // Words past the audio received so far come after it; a finished reply ends with its audio.
    let offset=whole?Math.min(total,chars/rate):chars/rate
    for(const s of speech.segments){if(offset<=s.dur)return s.when+offset;offset-=s.dur}
    const last=speech.segments.at(-1)!
    return last.when+last.dur+offset
  }
  audio(buffer:AudioBuffer, when:number) {
    if(this.boardHidden)return
    this.currentSpeech().segments.push({when,dur:buffer.duration})
    // A newly arriving answer must not overwrite a fully played previous answer.
    if(this.nextTurn && !this.pending){return}
    if(this.pending) { this.pending.start=when; this.pending=null }
    const step=this.steps.at(-1)
    if(!step) return
    step.end=when+buffer.duration
    if(this.seconds+buffer.duration<=MAX_REPLAY_SECONDS){step.buffers.push(buffer);this.seconds+=buffer.duration}
  }
  /** Re-places caption cues on the audio as more of their reply arrives; order is kept. */
  private place() {
    for(let i=this.active+1;i<this.steps.length;i++){
      const step=this.steps[i]!
      if(step.spoken===undefined||!step.speech)continue
      const at=this.spokenAt(step.speech,step.spoken)
      if(at!==null)step.start=Math.max(at,this.steps[i-1]?.start??0)
    }
  }
  tick(now:number) {
    this.place()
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
  // A highlight set just past the reply's last audio still shows while that audio plays.
  complete(when:number){
    if(this.boardHidden)return
    this.pending=null;this.completeAt=when
    // The whole reply is known now: its caption length over its audio is its own speech rate.
    const speech=this.speech;speech.done=true
    const total=speech.segments.reduce((sum,s)=>sum+s.dur,0)
    if(total>=3&&speech.chars>0){const rate=speech.chars/total;if(rate>=8&&rate<=30)this.charsPerSecond=rate}
    this.place()
    for(let i=this.active+1;i<this.steps.length;i++){const step=this.steps[i]!;if(step.captionAligned&&step.start>when)step.start=Math.max(this.steps[i-1]?.start??0,when-0.3)}
  }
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
    this.pending=null;this.completeAt=null;this.nextTurn=true;this.speech.done=true
    this.emit({type:'guided_finished',interrupted:!stopping})
  }
}
