import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { buildLiveSetup, attachLiveSession } from '../server/live.mjs'
import { toneForActiveSeconds } from '../server/tone.mjs'
import { voiceCostConfig, dailyTokenBudget, VOICE_COST_DEFAULTS } from '../server/cost.mjs'
import { BOARD_INSTRUCTION, BOARD_INSTRUCTION_NAMED } from '../server/board.mjs'

class Socket extends EventEmitter { readyState = 1; bufferedAmount = 0; sent = []; send(value) { this.sent.push(JSON.parse(value)) } close() { this.readyState = 3 } terminate() { this.readyState = 3 } }
const pause = () => new Promise(resolve => setTimeout(resolve, 5))
const pcm = (ms, value = 0) => { const samples = new Int16Array(16 * ms).fill(value); return Buffer.from(samples.buffer).toString('base64') }

async function session(options = {}) {
  const client = new Socket(); const upstream = new Socket()
  const handle = attachLiveSession(client, { apiKey: 'k', model: 'gemini-3.8-live', voice: 'Charon', systemInstruction: 'x', getProgress: () => ({}), onTranscript: () => ({ id: 'm' }), upstreamFactory: () => upstream, idleMs: 0, ...options })
  upstream.emit('open')
  const provider = async event => { upstream.emit('message', JSON.stringify(event)); await pause() }
  await provider({ setupComplete: {} })
  const say = async (data) => { client.emit('message', JSON.stringify({ type: 'audio', data, sampleRate: 16000 }), false); await pause() }
  return { client, upstream, handle, provider, say }
}

test('voice cost defaults: no tone tool, named pointing, bounded sliding window', () => {
  const { setup } = buildLiveSetup({ model: 'gemini-3.8-live', voice: 'Charon', systemInstruction: 'x', adaptiveTone: true, visuals: true })
  const names = setup.tools[0].functionDeclarations.map(tool => tool.name)
  assert.ok(!names.includes('get_teaching_tone'))
  assert.ok(names.includes('point_at'))
  const text = setup.systemInstruction.parts[0].text
  assert.match(text, /starting teaching attitude/)
  assert.doesNotMatch(text, /call get_teaching_tone/)
  assert.ok(text.includes(BOARD_INSTRUCTION_NAMED))
  assert.ok(!text.includes(BOARD_INSTRUCTION))
  assert.deepEqual(setup.contextWindowCompression, { triggerTokens: 32000, slidingWindow: { targetTokens: 16000 } })
})

test('the 1.14 board rules and the provider window stay available by setting', () => {
  const { setup } = buildLiveSetup({ model: 'gemini-3.8-live', voice: 'Charon', systemInstruction: 'x', visuals: true, pointAt: 'every', triggerTokens: 0 })
  assert.ok(setup.systemInstruction.parts[0].text.includes(BOARD_INSTRUCTION))
  assert.deepEqual(setup.contextWindowCompression, { slidingWindow: {} })
})

test('named-part board rules still cover every visual type and keep point_at for unnamed parts', () => {
  for (const word of ['side AB', 'chair 5', 'step 2', 'table cells', 'Venn region', 'altitude', 'show_visual']) assert.ok(BOARD_INSTRUCTION_NAMED.includes(word), word)
  assert.ok(BOARD_INSTRUCTION_NAMED.length < BOARD_INSTRUCTION.length * 1.5)
})

test('environment settings parse, validate and fall back to the defaults', () => {
  assert.deepEqual({ ...voiceCostConfig({}) }, { ...VOICE_COST_DEFAULTS })
  const custom = voiceCostConfig({ CLY_VOICE_TONE_TOOL: '1', CLY_VOICE_POINT_AT: 'every', CLY_VOICE_CONTEXT_TOKENS: '40000', CLY_VOICE_SILENCE_MS: '0' })
  assert.deepEqual({ ...custom }, { toneTool: true, pointAt: 'every', triggerTokens: 40000, targetTokens: 20000, silenceHoldMs: 0 })
  assert.throws(() => voiceCostConfig({ CLY_VOICE_POINT_AT: 'sometimes' }))
  assert.throws(() => voiceCostConfig({ CLY_VOICE_CONTEXT_TOKENS: '500' }))
  assert.equal(dailyTokenBudget({}), 0)
  assert.equal(dailyTokenBudget({ CLY_DAILY_TOKENS: '250000' }), 250000)
  assert.throws(() => dailyTokenBudget({ CLY_DAILY_TOKENS: '-1' }))
})

test('a tone change rides on the next tool response and typed turn, once, without a tone tool', async () => {
  const { client, upstream, handle, provider } = await session({ initialActiveSeconds: 200, getTeachingTone: toneForActiveSeconds })
  await provider({ toolCall: { functionCalls: [{ id: 'm1', name: 'show_math', args: { latex: 'x=1' } }] } })
  let response = upstream.sent.filter(e => e.toolResponse).at(-1).toolResponse.functionResponses[0].response
  assert.equal(response.teachingTone, 'soft')
  assert.equal(response.toneChanged, undefined)
  client.emit('message', JSON.stringify({ type: 'question_activity', activeSeconds: 400 }), false)
  await pause()
  await provider({ toolCall: { functionCalls: [{ id: 'm2', name: 'show_math', args: { latex: 'x=2' } }] } })
  response = upstream.sent.filter(e => e.toolResponse).at(-1).toolResponse.functionResponses[0].response
  assert.equal(response.teachingTone, 'moderate')
  assert.equal(response.toneChanged, true)
  await provider({ toolCall: { functionCalls: [{ id: 'm3', name: 'show_math', args: { latex: 'x=3' } }] } })
  assert.equal(upstream.sent.filter(e => e.toolResponse).at(-1).toolResponse.functionResponses[0].response.toneChanged, undefined)
  client.emit('message', JSON.stringify({ type: 'question_activity', activeSeconds: 1000 }), false)
  client.emit('message', JSON.stringify({ type: 'text', text: 'why is x three?' }), false)
  await pause(); await pause()
  const typed = upstream.sent.filter(e => e.clientContent).at(-1).clientContent.turns[0].parts[0].text
  assert.match(typed, /^\[Tone update: [^\]]+\]\nwhy is x three\?$/)
  client.emit('message', JSON.stringify({ type: 'text', text: 'and y?' }), false)
  await pause(); await pause()
  assert.equal(upstream.sent.filter(e => e.clientContent).at(-1).clientContent.turns[0].parts[0].text, 'and y?')
  assert.equal(upstream.sent.filter(e => e.toolCall || e.toolResponse?.functionResponses?.some(r => r.name === 'get_teaching_tone')).length, 0)
  await handle.close('ended')
})

test('gated silence is paused after the hold with audioStreamEnd and speech resumes with one silent frame', async () => {
  // 20 ms frames, as the panel sends them; an 800 ms hold (the default is 1500 ms).
  const { upstream, handle, say } = await session({ cost: { silenceHoldMs: 800 } })
  const audio = () => upstream.sent.filter(e => e.realtimeInput)
  const silent = pcm(20); const speech = pcm(20, 900)
  await say(speech)
  for (let i = 0; i < 40; i++) await say(silent)
  assert.equal(audio().filter(e => e.realtimeInput.audio).length, 41, 'the first 800 ms of silence still reaches the provider, so its turn ends')
  assert.equal(audio().filter(e => e.realtimeInput.audioStreamEnd).length, 1)
  for (let i = 0; i < 20; i++) await say(silent)
  assert.equal(audio().filter(e => e.realtimeInput.audio).length, 41, 'later silence is not streamed')
  await say(speech)
  const last = audio().slice(-2).map(e => e.realtimeInput.audio.data)
  assert.deepEqual(last, [silent, speech])
  for (let i = 0; i < 40; i++) await say(silent)
  assert.equal(audio().filter(e => e.realtimeInput.audioStreamEnd).length, 2)
  await handle.close('ended')
})

test('silence streaming can be switched back on', async () => {
  const { upstream, handle, say } = await session({ cost: { silenceHoldMs: 0 } })
  for (let i = 0; i < 30; i++) await say(pcm(20))
  assert.equal(upstream.sent.filter(e => e.realtimeInput?.audio).length, 30)
  assert.equal(upstream.sent.filter(e => e.realtimeInput?.audioStreamEnd).length, 0)
  await handle.close('ended')
})
