import { PhoneRecognizer } from './phoneme-lip-sync'
import { estimateSpeechShape, REST_SHAPE, type SpeechShape } from './speech-shape'
import { GuidedTimeline } from './guided-timeline'
import { decodePcm16, encodePcm16, MAX_INPUT_BACKLOG, MAX_SKIPPED_CHUNKS, nextPlaybackTime, voiceSocketUrl } from './pcm'

export type VoiceState = 'idle' | 'starting' | 'listening' | 'thinking' | 'speaking' | 'ending'
export type VoiceEvent = { type: string; [key: string]: unknown }
export type VoiceCallbacks = { onState: (state: VoiceState) => void; onEvent: (event: VoiceEvent) => void; onError: (message: string) => void; onEnd: () => void; level: { current: number }; playbackLevel?: { current: number }; speechShape?: { current: SpeechShape } }
type Runtime = {
  getMedia: () => Promise<MediaStream>
  context: (rate?: number) => AudioContext
  worklet: (context: AudioContext) => AudioWorkletNode
  socket: (url: string) => WebSocket
  pageUrl: () => string
  frame: (callback: FrameRequestCallback) => number
  cancelFrame: (id: number) => void
  /** Calls back when the page is hidden (tab switched, window minimised, screen locked); returns an unsubscribe. */
  onHidden: (callback: () => void) => () => void
}
type Resources = { stream: MediaStream | null; input: AudioContext | null; output: AudioContext | null; source: MediaStreamAudioSourceNode | null; worklet: AudioWorkletNode | null; micMeter: AnalyserNode | null; replyMeter: AnalyserNode | null; socket: WebSocket | null; sources: Set<AudioBufferSourceNode>; nextPlayAt: number; frame: number; ready: boolean; timeout: ReturnType<typeof setTimeout> | null; unwatch: (() => void) | null; skipped: number }
const runtime: Runtime = {
  getMedia: () => navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } }),
  context: rate => new AudioContext(rate ? { sampleRate: rate } : undefined),
  worklet: context => new AudioWorkletNode(context, 'cly-pcm16', { processorOptions: { targetRate: 16000, chunkSamples: 1600 } }),
  socket: url => new WebSocket(url), pageUrl: () => window.location.href,
  frame: callback => requestAnimationFrame(callback), cancelFrame: id => cancelAnimationFrame(id),
  onHidden: callback => {
    if (typeof document === 'undefined') return () => undefined
    const listener = () => { if (document.visibilityState === 'hidden') callback() }
    document.addEventListener('visibilitychange', listener)
    return () => document.removeEventListener('visibilitychange', listener)
  },
}

/** Only the server-held Gemini connection interprets audio and creates transcripts. */
export class ClyVoiceSession {
  callbacks: VoiceCallbacks
  runtime: Runtime
  live: Resources | null = null
  generation = 0
  ending = false
  guided = new GuidedTimeline(event => this.callbacks.onEvent(event))
  private pauseTimer: ReturnType<typeof setTimeout> | null = null
  paused = false
  private providerFinished = false
  private replyHeld = false
  private phones:PhoneRecognizer|null=null
  constructor(callbacks: VoiceCallbacks, dependencies: Partial<Runtime> = {}) { this.callbacks = callbacks; this.runtime = { ...runtime, ...dependencies } }

  async start(getTicket: () => Promise<{ wsPath: string }>): Promise<void> {
    if (this.live || this.ending) return
    this.guided.setBoardHidden(false)
    this.guided.reset()
    this.resetPlaybackLevel()
    this.providerFinished=false
    this.replyHeld=false
    const generation = ++this.generation
    const live: Resources = { stream: null, input: null, output: null, source: null, worklet: null, micMeter: null, replyMeter: null, socket: null, sources: new Set(), nextPlayAt: 0, frame: 0, ready: false, timeout: null, unwatch: null, skipped: 0 }
    this.live = live
    if(this.callbacks.speechShape)this.phones=new PhoneRecognizer(()=>live.output?.currentTime??0)
    // Leaving the tab ends voice, so Cly never keeps listening and answering in the background.
    live.unwatch = this.runtime.onHidden(() => { if (this.live === live) { try { if(live.socket?.readyState===1)live.socket.send(JSON.stringify({type:'voice_diagnostic',code:'tab_hidden',queuedMs:0})) } catch {} this.stop() } })
    const current = () => this.generation === generation && this.live === live
    this.callbacks.onState('starting')
    try {
      // Created in the user gesture, before microphone/ticket awaits, for Safari.
      live.input = this.runtime.context()
      live.output = this.runtime.context(24000)
      await Promise.all([live.input.resume(), live.output.resume()])
      if (!current()) return
      const stream = await this.runtime.getMedia()
      if (!current()) { stream.getTracks().forEach(track => track.stop()); return }
      live.stream = stream
      await live.input.audioWorklet.addModule('/audio/pcm16-worklet.js')
      if (!current()) return
      live.worklet = this.runtime.worklet(live.input)
      // Listen from the start: a port without a handler queues every chunk, and the backlog of
      // audio recorded while connecting would then flood the socket the moment voice is ready.
      live.worklet.port.onmessage = event => {
        const socket = live.socket
        if (!current() || !live.ready || !socket || socket.readyState !== 1) return
        if (socket.bufferedAmount > MAX_INPUT_BACKLOG) {
          // A slow upload skips a little audio instead of ending voice; stop only if it stays stuck.
          if (++live.skipped > MAX_SKIPPED_CHUNKS) this.fail('The connection is falling behind. Voice stopped; please reconnect.')
          return
        }
        live.skipped = 0
        try { socket.send(JSON.stringify({ type: 'audio', data: encodePcm16(event.data as ArrayBuffer), sampleRate: 16000 })) }
        catch { this.fail('The microphone connection stopped. Please reconnect.') }
      }
      live.source = live.input.createMediaStreamSource(stream)
      live.source.connect(live.worklet)
      live.worklet.connect(live.input.destination)
      live.micMeter = live.input.createAnalyser(); live.micMeter.fftSize = 512
      live.source.connect(live.micMeter)
      live.replyMeter = live.output.createAnalyser(); live.replyMeter.fftSize = 512
      live.replyMeter.connect(live.output.destination)
      const ticket = await getTicket()
      if (!current()) return
      const socket = this.runtime.socket(voiceSocketUrl(ticket.wsPath, this.runtime.pageUrl()))
      live.socket = socket
      live.timeout = setTimeout(() => { if (current() && !live.ready) this.fail('Voice took too long to connect. Please try again.') }, 20000)
      socket.onerror = () => { if (current()) this.fail('The voice connection failed. Please try again.') }
      socket.onclose = () => { if (current()) { if (!live.ready) this.callbacks.onError('Voice could not connect. Check the Gemini key and Live model access.'); this.stop() } }
      socket.onmessage = async event => {
        if (!current()) return
        let message: VoiceEvent
        try {
          const raw = typeof event.data === 'string' ? event.data : await (event.data as Blob).text()
          if (!current()) return
          if (raw.length > 1_000_000) throw new Error('Oversized voice event')
          message = JSON.parse(raw) as VoiceEvent
          if (!message || typeof message.type !== 'string') return
          if (message.type === 'transcript' && message.role === 'ASSISTANT' && message.final !== true && typeof message.spoken === 'number' && !this.replyHeld) this.guided.spoken(message.spoken)
        } catch { if (current()) this.fail('Cly received unreadable voice data. Please reconnect.'); return }
        if (!current()) return
        if (message.type === 'ready') {
          live.ready = true
          if (live.timeout) clearTimeout(live.timeout)
          this.callbacks.onState('listening')
          this.meter(live, current)
        } else if(message.type==='reply_stopped') {
          this.replyHeld=true;this.stopReply(live)
        } else if(message.type==='reply_resumed') {
          this.replyHeld=false
        } else if (message.type === 'board_mode' && (message.mode === 'hidden' || message.mode === 'guided')) {
          this.callbacks.onEvent(message)
          this.guided.setBoardHidden(message.mode === 'hidden')
          return
        } else if (message.type === 'guided_cue') {
          if(this.replyHeld)return
          this.guided.enqueue(message, live.output?.currentTime ?? 0, live.nextPlayAt)
          return
        } else if (message.type === 'audio') {
          if(this.replyHeld)return
          this.providerFinished=false
          try { this.play(live, message, current) }
          catch (error) {
            const code=error instanceof Error && error.message==='Voice playback fell behind'?'playback_backlog':error instanceof Error && /^(Invalid voice audio|Unsupported voice audio)/.test(error.message)?'invalid_audio':'playback_exception'
            try { live.socket?.send(JSON.stringify({type:'voice_diagnostic',code,queuedMs:Math.min(180000,Math.max(0,Math.round((live.nextPlayAt-(live.output?.currentTime??0))*1000)))})) } catch {}
            if(code==='playback_backlog'){this.stopCurrentReply();this.callbacks.onError('This explanation was too long for the audio queue. Ask Cly to continue from this step.');return}
            this.fail(code==='invalid_audio'?'Cly received invalid audio. Please reconnect.':'Audio playback failed. Please reconnect.');return
          }
        } else if (message.type === 'interrupted') {
          this.stopReply(live)
        } else if (message.type === 'transcript' && message.role === 'USER') {
          // Native VAD may not interrupt an already-completed provider turn,
          // even though its audio is still playing locally. Only fresh speech
          // captions (not a final persistence echo) can cancel that queue.
          if (this.providerFinished && live.sources.size && message.final !== true &&
              typeof message.text === 'string' && message.text.trim()) {
            this.stopReply(live)
            this.callbacks.onEvent({type:'interrupted', local:true})
          }
          if (!live.sources.size&&!this.replyHeld) this.callbacks.onState('thinking')
        } else if (message.type === 'math_cancelled' && Array.isArray(message.ids)) {
          this.guided.cancel(message.ids.filter((id):id is string=>typeof id==='string'),live.output?.currentTime??0)
        } else if (message.type === 'generation_complete') {
          if (!this.replyHeld) this.guided.generated(typeof message.spoken === 'number' ? message.spoken : 0)
          return
        } else if (message.type === 'turn_complete') {
          this.providerFinished=true
          this.guided.complete(live.nextPlayAt)
          if (!live.sources.size) this.callbacks.onState('listening')
        } else if (message.type === 'notice' && message.code === 'VOICE_IDLE') {
          // The server ends a quiet session soon; anything said or typed keeps it open.
          if (typeof message.message === 'string') this.callbacks.onError(message.message.slice(0, 500))
          return
        } else if (message.type === 'notice' && message.code === 'CONVERSATION_BOUNDARY') {
          // Authored tutor guidance for a rejected typed message; capture and
          // the session remain available for a genuine follow-up.
          if (typeof message.message === 'string') this.callbacks.onError(message.message.slice(0, 500))
          this.callbacks.onState(live.sources.size ? 'speaking' : 'listening')
          return
        } else if (message.type === 'error') {
          this.fail(typeof message.message === 'string' ? message.message.slice(0, 500) : 'Cly voice stopped. Please try again.')
          return
        } else if (message.type === 'closed') { if(message.reason==='session_limit')this.callbacks.onError('Voice session completed. Tap Talk to Cly to continue.');else if(message.reason==='idle')this.callbacks.onError('Voice paused after a quiet stretch. Tap Talk to Cly to continue.');else if(message.reason==='session_refresh')this.callbacks.onError('Voice connection refreshed by the provider. Tap Talk to Cly to continue.');this.stop(); return }
        this.callbacks.onEvent(message)
      }
    } catch (error) {
      if (!current()) return
      const name = error instanceof Error ? error.name : ''
      this.fail(name === 'ClyApiError' && error instanceof Error ? error.message : name === 'NotAllowedError' ? 'Microphone permission was blocked. Allow it in your browser, then try again.' : name === 'NotFoundError' ? 'No microphone was found. Connect one, then try again.' : 'Voice could not start. Check the microphone, server and Gemini key, then try again.')
    }
  }

  stopCurrentReply(){
    const live=this.live
    if(!live?.ready||live.socket?.readyState!==1)return
    this.replyHeld=true;this.stopReply(live)
    try{live.socket.send(JSON.stringify({type:'stop_reply'}))}catch{this.fail('The voice connection stopped. Please reconnect.')}
  }

  // Match the older resolver's immediate playback stop; the visual board is
  // notified as well, but neither the socket nor microphone is closed.
  private stopReply(live: Resources) {
    this.phones?.reset()
    this.guided.interrupt(live.output?.currentTime ?? 0)
    this.resumePlayback()
    this.clearPlayback(live)
    this.callbacks.onState('listening')
  }

  pausePlayback() {
    const live = this.live
    if (!live?.output || !live.sources.size || this.paused) return
    this.paused = true
    this.resetPlaybackLevel()
    this.callbacks.onEvent({ type:'guided_pause', paused:true })
    void live.output.suspend().catch(() => this.resumePlayback())
    // A bounded pause avoids breaking the existing 30-second audio queue limit.
    this.pauseTimer = setTimeout(() => this.resumePlayback(), 10000)
  }

  resumePlayback() {
    if (this.pauseTimer) clearTimeout(this.pauseTimer)
    this.pauseTimer = null
    if (!this.paused) return
    this.paused = false
    void this.live?.output?.resume().catch(() => undefined)
    this.callbacks.onEvent({type:'guided_pause',paused:false})
  }

  reportActivity(activeSeconds: number) {
    const live = this.live
    if (!live?.ready || live.socket?.readyState !== 1 || !Number.isSafeInteger(activeSeconds) || activeSeconds < 0 || activeSeconds > 21600) return
    // Best-effort presentation metadata, never stop voice if it cannot be delivered.
    try { live.socket.send(JSON.stringify({ type: 'question_activity', activeSeconds })) } catch {}
  }

  sendText(text: string): boolean {
    const live = this.live
    if (!live?.ready || live.socket?.readyState !== 1 || !text.trim() || text.length > 2000) return false
    try { live.socket.send(JSON.stringify({ type: 'text', text: text.trim() })); this.callbacks.onState('thinking'); return true }
    catch { this.fail('The voice connection stopped. Please reconnect.'); return false }
  }

  fail(message: string) { this.callbacks.onError(message); this.stop() }

  private resetPlaybackLevel() {
    if (this.callbacks.playbackLevel) this.callbacks.playbackLevel.current = 0
    if (this.callbacks.speechShape) this.callbacks.speechShape.current = REST_SHAPE
  }

  clearPlayback(live: Resources) {
    this.resetPlaybackLevel()
    for (const source of live.sources) { source.onended = null; try { source.stop() } catch { /* already stopped */ } try { source.disconnect() } catch { /* already disconnected */ } }
    live.sources.clear()
    live.nextPlayAt = live.output?.currentTime ?? 0
  }

  stop(notify = true) {
    const live = this.live
    if (!live) return
    this.resumePlayback()
    this.guided.interrupt(live.output?.currentTime ?? 0, true)
    const stoppedGeneration = ++this.generation
    this.live = null; this.phones?.dispose(); this.phones=null
    live.unwatch?.()
    if (live.timeout) clearTimeout(live.timeout)
    this.runtime.cancelFrame(live.frame)
    this.callbacks.level.current = 0
    if (live.worklet) live.worklet.port.onmessage = null
    for (const node of [live.source, live.worklet, live.micMeter, live.replyMeter]) { try { node?.disconnect() } catch { /* already disconnected */ } }
    live.stream?.getTracks().forEach(track => track.stop())
    this.clearPlayback(live)
    void live.input?.close().catch(() => undefined)
    void live.output?.close().catch(() => undefined)
    const socket = live.socket
    let delivered = false
    let timer: ReturnType<typeof setTimeout> | null = null
    this.ending = true
    const ended = () => {
      if (delivered) return
      delivered = true
      if (timer) clearTimeout(timer)
      this.ending = false
      if (notify && this.generation === stoppedGeneration) { this.callbacks.onState('idle'); this.callbacks.onEnd() }
    }
    if (notify) this.callbacks.onState('ending')
    if (socket) {
      socket.onopen = null; socket.onerror = null; socket.onmessage = null
      socket.onclose = ended
      if (socket.readyState === 1) { try { socket.send(JSON.stringify({ type: 'stop' })) } catch { try { socket.close() } catch { /* disconnected */ } } }
      // An OPEN session gets a bounded flush before we refresh its transcript.
      // Capture and playback are already closed above. CONNECTING is always closed now.
      if (socket.readyState === 0 || (!notify && socket.readyState === 1)) { try { socket.close() } catch { /* disconnected */ } }
      if (socket.readyState === 3) ended()
      else if (!delivered) timer = setTimeout(() => { try { socket.close() } catch { /* disconnected */ } ended() }, 5000)
    } else ended()
  }

  private play(live: Resources, message: VoiceEvent, current: () => boolean) {
    if (!live.ready || !live.output || !live.replyMeter) return
    const { samples, sampleRate } = decodePcm16(message.data, message.sampleRate)
    const buffer = live.output.createBuffer(1, samples.length, sampleRate)
    buffer.copyToChannel(samples, 0)
    if (this.paused && live.nextPlayAt - live.output.currentTime + buffer.duration > 24) this.resumePlayback()
    const when = nextPlaybackTime(live.output.currentTime, live.nextPlayAt, buffer.duration)
    this.guided.tick(live.output.currentTime)
    this.guided.audio(buffer, when)
    const source = live.output.createBufferSource()
    source.buffer = buffer; source.connect(live.replyMeter)
    live.sources.add(source)
    source.onended = () => { live.sources.delete(source); try { source.disconnect() } catch { /* stopped */ } if (current() && !live.sources.size) { this.resetPlaybackLevel(); this.guided.tick(live.output?.currentTime ?? live.nextPlayAt); this.callbacks.onState('listening') } }
    source.start(when)
    this.phones?.enqueue(samples,sampleRate,when)
    live.nextPlayAt = when + buffer.duration
    this.callbacks.onState('speaking')
  }

  private meter(live: Resources, current: () => boolean) {
    const samples = new Uint8Array(512)
    const spectrum = new Uint8Array(256)
    let lastSample = -Infinity
    const frame = (now = 0) => {
      if (!current()) return
      // Board timing stays on the original playback clock and frame cadence.
      this.guided.tick(live.output?.currentTime ?? 0)
      const playing = live.sources.size > 0 && !this.paused && !this.replyHeld && live.output?.state === 'running'
      if (!playing) this.resetPlaybackLevel()
      // Reuse the existing analyser and its allocated sample buffer, at approximately 30 Hz.
      if (now - lastSample >= 30) {
        lastSample = now
        const node = live.sources.size ? live.replyMeter : live.micMeter
        if (node) {
          node.getByteTimeDomainData(samples)
          let power = 0
          for (const value of samples) power += ((value - 128) / 128) ** 2
          const level = Math.min(1, Math.sqrt(power / samples.length) * 5)
          this.callbacks.level.current = level
          if (playing && this.callbacks.playbackLevel) this.callbacks.playbackLevel.current = level
          if (playing && this.callbacks.speechShape && live.output && typeof node.getByteFrequencyData === 'function') {
            node.getByteFrequencyData(spectrum)
            this.callbacks.speechShape.current = level<.035?REST_SHAPE:(this.phones?.timeline.at(live.output.currentTime)??estimateSpeechShape(level,spectrum,live.output.sampleRate,node.fftSize))
          }
        }
      }
      live.frame = this.runtime.frame(frame)
    }
    frame()
  }
}
