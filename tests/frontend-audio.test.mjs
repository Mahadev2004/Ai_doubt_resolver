import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { decodePcm16, encodePcm16, nextPlaybackTime, updateTranscript, voiceSocketUrl, MAX_INPUT_BACKLOG, MAX_SKIPPED_CHUNKS } from '../src/audio/pcm.ts'
import { ClyVoiceSession } from '../src/audio/voice-session.ts'
import { api, ClyApiError } from '../src/lib/cly-api.ts'

test('PCM signed little-endian audio is decoded correctly', () => {
  const input = new Int16Array([-32768, -16384, 0, 16384, 32767])
  const result = decodePcm16(encodePcm16(input.buffer), 24000)
  assert.equal(result.sampleRate, 24000)
  assert.deepEqual([...result.samples], [-1, -.5, 0, .5, 32767 / 32768])
})
test('invalid PCM rates, lengths and payloads are rejected', () => {
  for (const [data, rate] of [['@@==', 24000], ['AA==', 24000], ['', 24000], ['AAAA', 24000], ['AAA=', 96000], ['AAA=', -1], ['AAA=', '24000']]) assert.throws(() => decodePcm16(data, rate))
})
test('playback queue uses actual current time and rejects excessive backlog', () => {
  assert.equal(nextPlaybackTime(10, 8, 1), 10)
  assert.equal(nextPlaybackTime(10, 12, 1), 12)
  assert.equal(nextPlaybackTime(0, 25, 6),25)
  assert.throws(() => nextPlaybackTime(0, 175, 6))
  assert.throws(() => nextPlaybackTime(0, 0, NaN))
})
test('voice tickets remain same-origin and on the authorized websocket path', () => {
  assert.equal(voiceSocketUrl('/api/cly/live?ticket=abc', 'https://cly.test/try'), 'wss://cly.test/api/cly/live?ticket=abc')
  assert.equal(voiceSocketUrl('/api/cly/live?ticket=abc', 'http://localhost:3000'), 'ws://localhost:3000/api/cly/live?ticket=abc')
  for (const path of ['https://evil.test/api/cly/live?ticket=x', '//evil.test/api/cly/live?ticket=x', '/other?ticket=x', '/api/cly/live?ticket=x#fragment']) assert.throws(() => voiceSocketUrl(path, 'https://cly.test'))
})
test('cumulative transcript replaces partial text and final id deduplicates it', () => {
  let turns = updateTranscript([], { role: 'ASSISTANT', text: 'Let', final: false })
  turns = updateTranscript(turns, { role: 'ASSISTANT', text: 'Let b minus c equal d.', final: false })
  assert.equal(turns.length, 1)
  assert.equal(turns[0].text, 'Let b minus c equal d.')
  turns = updateTranscript(turns, { role: 'ASSISTANT', text: 'Let b minus c equal d.', final: true, id: 'saved-1', interrupted: true })
  turns = updateTranscript(turns, { role: 'ASSISTANT', text: 'Let b minus c equal d.', final: true, id: 'saved-1', interrupted: true })
  assert.equal(turns.length, 1)
  assert.equal(turns[0].id, 'saved-1')
  assert.equal(turns[0].interrupted, true)
})
for (const sampleRate of [16000, 44100, 48000]) test(`microphone worklet resamples ${sampleRate} Hz to stable 16 kHz chunks`, () => {
  let Processor
  const chunks = []
  const context = vm.createContext({ sampleRate, AudioWorkletProcessor: class { constructor() { this.port = { postMessage: buffer => chunks.push(new Int16Array(buffer).slice()) } } }, registerProcessor: (_name, value) => { Processor = value }, Int16Array, Math })
  vm.runInContext(readFileSync(new URL('../public/audio/pcm16-worklet.js', import.meta.url), 'utf8'), context)
  const processor = new Processor({ processorOptions: { targetRate: 16000, chunkSamples: 1600 } })
  for (let i = 0; i < sampleRate; i += 128) processor.process([[new Float32Array(Math.min(128, sampleRate - i)).fill(.5)]])
  assert.ok(chunks.length >= 9 && chunks.length <= 10)
  assert.ok(chunks.every(chunk => chunk.length === 1600))
  assert.equal(chunks.at(-1)[100], 16383)
})

function fakeBrowser({ getMedia, badTicket = false, autoCloseOnStop = true } = {}) {
  const states = [], errors = [], events = [], contexts = [], sockets = [], sources = []
  let stops = 0, ended = 0
  const stream = { getTracks: () => [{ stop: () => { stops++ } }] }
  const node = () => ({ connect() {}, disconnect() {} })
  const worklet = { ...node(), port: { onmessage: null } }
  class Context {
    currentTime = 0; destination = {}; closed = false
    audioWorklet = { addModule: async () => {} }
    resume() { return Promise.resolve() }
    close() { this.closed = true; return Promise.resolve() }
    createMediaStreamSource() { return node() }
    createAnalyser() { return { ...node(), fftSize: 512, getByteTimeDomainData: values => values.fill(128) } }
    createBuffer(_channels, length, rate) { return { duration: length / rate, copyToChannel() {} } }
    createBufferSource() { const source = { ...node(), buffer: null, onended: null, started: false, stopped: false, start() { this.started = true }, stop() { this.stopped = true } }; sources.push(source); return source }
  }
  const makeSocket = () => { const socket = { readyState: 0, bufferedAmount: 0, closed: false, sent: [], onmessage: null, onopen: null, onerror: null, onclose: null, send(value) { const event = JSON.parse(value); this.sent.push(event); if (event.type === 'stop' && autoCloseOnStop) this.close() }, close() { this.closed = true; this.readyState = 3; this.onclose?.() } }; sockets.push(socket); return socket }
  const instance = new ClyVoiceSession({ onState: state => states.push(state), onError: message => errors.push(message), onEvent: event => events.push(event), onEnd: () => { ended++ }, level: { current: 0 } }, {
    getMedia: getMedia ?? (async () => stream), context: () => { const context = new Context(); contexts.push(context); return context }, worklet: () => worklet,
    socket: makeSocket, pageUrl: () => 'http://localhost:3000', frame: () => 1, cancelFrame() {},
  })
  const start = () => instance.start(async () => ({ wsPath: badTicket ? '//evil.test/socket' : '/api/cly/live?ticket=test' }))
  const ready = async () => { sockets[0].readyState = 1; await sockets[0].onmessage({ data: JSON.stringify({ type: 'ready' }) }) }
  const emit = event => sockets[0].onmessage({ data: JSON.stringify(event) })
  return { instance, start, ready, emit, contexts, sockets, sources, worklet, stream, states, errors, events, get stops() { return stops }, get ended() { return ended } }
}

test('Stop during WebSocket CONNECTING closes socket, microphone and both contexts', async () => {
  const browser = fakeBrowser()
  await browser.start()
  assert.equal(browser.sockets[0].readyState, 0)
  browser.instance.stop()
  assert.equal(browser.sockets[0].closed, true)
  assert.equal(browser.stops, 1)
  assert.ok(browser.contexts.every(context => context.closed))
  assert.equal(browser.states.at(-1), 'idle')
  assert.equal(browser.ended, 1)
})

test('a conduct notice leaves microphone and playback session usable for the next genuine doubt', async () => {
  const browser = fakeBrowser()
  await browser.start(); await browser.ready()
  await browser.emit({ type: 'notice', code: 'CONVERSATION_BOUNDARY', message: 'Please keep the conversation respectful. Which step needs help?' })
  assert.match(browser.errors.at(-1), /respectful/)
  assert.equal(browser.states.at(-1), 'listening')
  assert.equal(browser.stops, 0)
  assert.equal(browser.sockets[0].closed, false)
  assert.ok(browser.contexts.every(context => !context.closed))
  assert.equal(browser.instance.sendText('Please explain this fraction.'), true)
  assert.equal(browser.sockets[0].sent.at(-1).text, 'Please explain this fraction.')
  browser.instance.stop()
  assert.equal(browser.stops, 1)
})
test('microphone permission arriving after Stop releases the late stream', async () => {
  let resolve
  let stopped = 0
  const browser = fakeBrowser({ getMedia: () => new Promise(done => { resolve = done }) })
  const starting = browser.start()
  await new Promise(done => setImmediate(done))
  browser.instance.stop()
  resolve({ getTracks: () => [{ stop: () => { stopped++ } }] })
  await starting
  assert.equal(stopped, 1)
  assert.equal(browser.sockets.length, 0)
  assert.ok(browser.contexts.every(context => context.closed))
})
test('invalid ticket destination releases capture instead of leaking a microphone', async () => {
  const browser = fakeBrowser({ badTicket: true })
  await browser.start()
  assert.equal(browser.sockets.length, 0)
  assert.equal(browser.stops, 1)
  assert.equal(browser.errors.length, 1)
})
test('stale Blob message cannot start playback after Stop', async () => {
  const browser = fakeBrowser()
  await browser.start(); await browser.ready()
  let resolve
  const event = browser.sockets[0].onmessage({ data: { text: () => new Promise(done => { resolve = done }) } })
  browser.instance.stop()
  resolve(JSON.stringify({ type: 'audio', data: encodePcm16(new Int16Array(24).buffer), sampleRate: 24000 }))
  await event
  assert.equal(browser.sources.length, 0)
})
test('interruption stops scheduled audio without closing microphone', async () => {
  const browser = fakeBrowser()
  await browser.start(); await browser.ready()
  await browser.emit({ type: 'audio', data: encodePcm16(new Int16Array(240).buffer), sampleRate: 24000 })
  assert.equal(browser.sources[0].started, true)
  await browser.emit({ type: 'interrupted' })
  assert.equal(browser.sources[0].stopped, true)
  assert.equal(browser.stops, 0)
  assert.equal(browser.states.at(-1), 'listening')
  browser.instance.stop()
})
test('microphone audio recorded while connecting is dropped, not sent in a burst', async () => {
  const browser = fakeBrowser()
  await browser.start()
  assert.equal(typeof browser.worklet.port.onmessage, 'function')
  for (let i = 0; i < 40; i++) browser.worklet.port.onmessage({ data: new Int16Array(1600).buffer })
  await browser.ready()
  assert.equal(browser.sockets[0].sent.filter(event => event.type === 'audio').length, 0)
  browser.worklet.port.onmessage({ data: new Int16Array(1600).buffer })
  assert.equal(browser.sockets[0].sent.filter(event => event.type === 'audio').length, 1)
  assert.equal(browser.errors.length, 0)
  browser.instance.stop()
})
test('a short upload backlog skips audio; a stuck one stops capture and reports error', async () => {
  const browser = fakeBrowser()
  await browser.start(); await browser.ready()
  const chunk = () => browser.worklet.port.onmessage({ data: new Int16Array(1600).buffer })
  browser.sockets[0].bufferedAmount = MAX_INPUT_BACKLOG + 1
  for (let i = 0; i < MAX_SKIPPED_CHUNKS; i++) chunk()
  assert.equal(browser.stops, 0)
  assert.equal(browser.sockets[0].sent.filter(event => event.type === 'audio').length, 0)
  browser.sockets[0].bufferedAmount = 0
  chunk()
  assert.equal(browser.sockets[0].sent.filter(event => event.type === 'audio').length, 1)
  browser.sockets[0].bufferedAmount = MAX_INPUT_BACKLOG + 1
  for (let i = 0; i <= MAX_SKIPPED_CHUNKS; i++) chunk()
  assert.equal(browser.stops, 1)
  assert.equal(browser.sockets[0].closed, true)
  assert.match(browser.errors[0], /falling behind/)
})
test('server error closes microphone, audio contexts and websocket', async () => {
  const browser = fakeBrowser()
  await browser.start(); await browser.ready()
  await browser.emit({ type: 'error', code: 'AUTH', message: 'Your key cannot use this model.' })
  assert.equal(browser.errors[0], 'Your key cannot use this model.')
  assert.equal(browser.stops, 1)
  assert.ok(browser.contexts.every(context => context.closed))
})
test('malformed output audio stops playback and releases capture', async () => {
  const browser = fakeBrowser()
  await browser.start(); await browser.ready()
  await browser.emit({ type: 'audio', data: 'AA==', sampleRate: 24000 })
  assert.equal(browser.stops, 1)
  assert.match(browser.errors[0], /invalid audio/i)
  assert.deepEqual(browser.sockets[0].sent.find(event=>event.type==='voice_diagnostic'),{type:'voice_diagnostic',code:'invalid_audio',queuedMs:0})
})


test('manual Stop closes capture first, then awaits server persistence before transcript refresh', async () => {
  const browser = fakeBrowser({ autoCloseOnStop: false })
  await browser.start(); await browser.ready()
  browser.instance.stop()
  assert.equal(browser.stops, 1)
  assert.equal(browser.states.at(-1), 'ending')
  assert.equal(browser.ended, 0)
  assert.equal(browser.sockets[0].closed, false)
  assert.equal(browser.sockets[0].sent.at(-1).type, 'stop')
  browser.sockets[0].close()
  assert.equal(browser.ended, 1)
  assert.equal(browser.states.at(-1), 'idle')
})

test('HTTP adapter preserves the server nested safe error message and code', async () => {
  const original = globalThis.fetch
  globalThis.fetch = async () => ({ ok: false, status: 403, json: async () => ({ error: { code: 'ORIGIN_DENIED', message: 'Open Cly from its configured website or local test page.' } }) })
  try { await assert.rejects(api('/progress'), error => error instanceof ClyApiError && error.code === 'ORIGIN_DENIED' && /configured website/.test(error.message)) }
  finally { globalThis.fetch = original }
})


test('mic sends original speech bytes during Cly playback, including quiet speech', async () => {
  const browser = fakeBrowser()
  await browser.start(); await browser.ready()
  try {
    await browser.emit({type:'audio',data:encodePcm16(new Int16Array(2400).buffer),sampleRate:24000})
    const chunk=Int16Array.from({length:1600},(_,i)=>i%2?80:-80).buffer
    browser.worklet.port.onmessage({data:chunk})
    assert.deepEqual(browser.sockets[0].sent.at(-1),{type:'audio',data:encodePcm16(chunk),sampleRate:16000})
    assert.equal(browser.sources[0].stopped,false)
    await browser.emit({type:'interrupted'})
    assert.equal(browser.sources[0].stopped,true)
    assert.equal(browser.stops,0)
    browser.worklet.port.onmessage({data:chunk})
    assert.equal(browser.sockets[0].sent.at(-1).data,encodePcm16(chunk))
    await browser.emit({type:'audio',data:encodePcm16(new Int16Array(240).buffer),sampleRate:24000})
    assert.equal(browser.sources.at(-1).started,true)
  } finally { browser.instance.stop() }
})

test('fresh learner caption cuts off buffered completed reply, not saved transcript echo', async () => {
  const browser=fakeBrowser()
  await browser.start();await browser.ready()
  try {
    await browser.emit({type:'audio',data:encodePcm16(new Int16Array(2400).buffer),sampleRate:24000})
    await browser.emit({type:'turn_complete'})
    await browser.emit({type:'transcript',role:'USER',text:'old question',final:true,id:'old'})
    assert.equal(browser.sources[0].stopped,false)
    await browser.emit({type:'transcript',role:'USER',text:'wait',final:false})
    assert.equal(browser.sources[0].stopped,true)
    assert.equal(browser.stops,0)
    assert.equal(browser.states.at(-1),'thinking')
    await browser.emit({type:'audio',data:encodePcm16(new Int16Array(240).buffer),sampleRate:24000})
    assert.equal(browser.sources.at(-1).started,true)
  } finally {browser.instance.stop()}
})

test('stop current explanation clears local queue and ignores late audio without closing microphone',async()=>{
 const b=fakeBrowser();await b.start();await b.ready()
 try{
 const audio={type:'audio',data:encodePcm16(new Int16Array(240).buffer),sampleRate:24000}
 await b.emit(audio);b.instance.stopCurrentReply()
 assert.equal(b.sources[0].stopped,true);assert.equal(b.stops,0);assert.equal(b.sockets[0].sent.at(-1).type,'stop_reply')
 await b.emit(audio);assert.equal(b.sources.length,1)
 await b.emit({type:'reply_resumed'});await b.emit(audio);assert.equal(b.sources.length,2)
 }finally{b.instance.stop()}
})

test('long valid speech can queue past the old 30-second limit',async()=>{
 const b=fakeBrowser();await b.start();await b.ready();
 try{
  const packet={type:'audio',data:encodePcm16(new Int16Array(24000).buffer),sampleRate:24000}
  for(let i=0;i<31;i++)await b.emit(packet)
  assert.equal(b.sources.length,31)
  assert.equal(b.stops,0)
  assert.equal(b.errors.length,0)
 }finally{b.instance.stop()}
})
test('excessive playback backlog stops only the reply and records a diagnostic',async()=>{
 const b=fakeBrowser();await b.start();await b.ready();
 try{
  b.instance.live.nextPlayAt=180
  const packet={type:'audio',data:encodePcm16(new Int16Array(240).buffer),sampleRate:24000}
  await b.emit(packet)
  assert.equal(b.stops,0)
  assert.equal(b.sockets[0].readyState,1)
  assert.ok(b.sockets[0].sent.some(e=>e.type==='voice_diagnostic'&&e.code==='playback_backlog'))
  assert.ok(b.sockets[0].sent.some(e=>e.type==='stop_reply'))
  await b.emit({type:'reply_resumed'});await b.emit(packet)
  assert.equal(b.sources.at(-1).started,true)
 }finally{b.instance.stop()}
})
test('host session expiry reports completion and releases capture',async()=>{
 const b=fakeBrowser();await b.start();await b.ready()
 await b.emit({type:'closed',reason:'session_limit'})
 assert.equal(b.stops,1)
 assert.match(b.errors.at(-1),/Voice session completed/)
})
