import { EventEmitter } from 'node:events'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createBoardSession } from '../server/board-session.mjs'
import { attachLiveSession } from '../server/live.mjs'
import { readPicture } from '../packages/small-pictures/server/pictures.mjs'
import { createPictures, drawPicture, withPicture } from '../server/picture.mjs'

const question = { id: 'p1', section: 'QA', stem: 'A shopkeeper gives 13 chairs for the price of 12 chairs. Each chair costs Rs 1,000. Find the marked price.' }
const items = [{ icon: 'chair', label: 'Chairs given', count: '13', each: '₹1000' }, { icon: 'chair', label: 'Chairs paid for', count: '12', each: '?' }]
const picture = readPicture(items, question)
const config = { provider: 'gemini', apiKey: 'test-key', textModel: 'test-model' }
const reply = value => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(value) }] } }], usageMetadata: { totalTokenCount: 700 } }))

test('a picture holds only numbers the question gives', () => {
  assert.equal(picture.items.length, 2)
  assert.equal(readPicture([{ icon: 'coin', label: 'Total cost', count: '13000' }], question), null)
  assert.deepEqual(readPicture([{ icon: 'chair', label: 'Chairs', count: '13', each: '₹1616' }], question).items, [{ icon: 'chair', label: 'Chairs', count: '13' }])
  assert.equal(readPicture([{ icon: 'box', label: 'Countries', count: '5' }], { stem: 'Five countries trade goods.' }).items[0].count, '5')
  for (const bad of [null, [], [{ icon: 'chair', label: 'Chairs' }], 'x']) assert.equal(readPicture(bad, question), null)
})

test('a picture is drawn once for everyone, retried when busy, and never breaks the reply', async () => {
  const kept = new Map(); let calls = 0
  const store = { getCachedVisual: key => kept.get(key) ?? null, saveCachedVisual: (key, value) => { kept.set(key, value); return true } }
  const draw = (c, q, options) => drawPicture(c, q, { ...options, fetchImpl: async () => { calls++; return calls === 1 ? new Response('{}', { status: 503 }) : reply({ items: calls === 2 ? items : [{ note: 1, why: '', verdict: 'right' }, { note: 2, why: '', verdict: 'right' }] }) } })
  let tokens = 0
  const pictureOf = createPictures({ config, store, draw })
  const [a, b] = await Promise.all([pictureOf(question, { onUsage: n => { tokens += n } }), pictureOf(question)])
  assert.deepEqual(a, picture); assert.deepEqual(b, picture)
  assert.deepEqual(await pictureOf(question), picture)
  assert.equal(calls, 3); assert.equal(tokens, 1400)
  assert.equal(await pictureOf(question, { mode: 'hint' }), null)
  assert.equal(await pictureOf({ section: 'QA', stem: 'Solve x + 2 = 5.' }), null)
  assert.equal(await createPictures({ config, store: {}, draw: async () => { throw new Error('http_429') } })(question), null)
})

test('the first text reply carries the picture, later ones and a refused diagram do not', () => {
  const first = withPicture('Here is what is given.', picture, 'Explain this question to me')
  assert.match(first, /^```cly-visual\n\{"type":"objects"/)
  assert.equal(withPicture('More.', picture, 'why?', [{ contentMarkdown: first }]), 'More.')
  assert.equal(withPicture('Words.', picture, 'Explain without a diagram'), 'Words.')
  assert.equal(withPicture('Words.', null, 'Explain'), 'Words.')
})

test('voice puts the picture on the board once, and a list of steps does not replace it', () => {
  const sent = []
  const board = createBoardSession({ question, send: event => sent.push(event) })
  assert.equal(board.ensurePicture('samjhao'), null)
  board.setPicture(picture)
  assert.equal(board.ensurePicture(''), null, 'not over a greeting')
  assert.equal(board.ensurePicture('samjhao'), picture)
  assert.equal(sent.at(-1).visual.type, 'objects')
  assert.equal(board.keepForSteps({ type: 'steps', steps: ['a', 'b'] }, 's1'), picture)
  board.endTurn()
  assert.equal(board.ensurePicture('aur batao'), null)
  const refused = createBoardSession({ question, send: () => {} })
  refused.setPicture(picture)
  assert.equal(refused.ensurePicture('diagram ke bina samjhao'), null)
  const resumed = createBoardSession({ question, history: [withPicture('x', picture, 'Explain')], send: () => {} })
  resumed.setPicture(picture)
  assert.equal(resumed.ensurePicture('samjhao'), null)
})

test('a voice call shows the picture first, even when Cly only calls for a list of steps', async () => {
  class Socket extends EventEmitter { readyState = 1; bufferedAmount = 0; sent = []; send(value) { this.sent.push(JSON.parse(value)) } close() { this.readyState = 3 } terminate() { this.readyState = 3 } }
  const client = new Socket(); const upstream = new Socket(); const saved = []
  const session = attachLiveSession(client, {
    apiKey: 'k', model: 'gemini-3.8-live', voice: 'Charon', systemInstruction: 'x', visualQuestion: question, picture: Promise.resolve(picture),
    getProgress: () => ({ summary: '', totalQuestions: 0, discussed: 0, understood: 0, needsReview: 0, doubtsAsked: 0, items: [] }),
    onTranscript: record => { saved.push(record); return { id: `m${saved.length}` } }, upstreamFactory: () => upstream,
  })
  upstream.emit('open')
  const provider = async event => { upstream.emit('message', JSON.stringify(event)); await new Promise(done => setTimeout(done, 5)) }
  await provider({ setupComplete: {} })
  await provider({ serverContent: { inputTranscription: { text: 'Explain this question' } } })
  await provider({ toolCall: { functionCalls: [{ id: 'v1', name: 'show_visual', args: { type: 'steps', steps: ['Cost', 'Price'] } }] } })
  await provider({ serverContent: { outputTranscription: { text: 'There are 13 chairs given.' } } })
  await provider({ serverContent: { turnComplete: true } })
  assert.equal(client.sent.find(event => event.type === 'guided_cue').visual.type, 'objects')
  const reply = saved.find(record => record.role === 'ASSISTANT').text
  assert.equal((reply.match(/"type":"objects"/g) || []).length, 1)
  assert.match(reply, /There are 13 chairs given\./)
  await session.close('ended')
})

test('an item the check does not confirm is left out, and "no picture" is remembered', async () => {
  const answers = checks => { let n = 0; return async () => reply({ items: n++ ? checks : items }) }
  const one = await drawPicture(config, question, { fetchImpl: answers([{ note: 1, why: '', verdict: 'price_wrong' }, { note: 2, why: '', verdict: 'wrong' }]) })
  assert.deepEqual(one.items, [{ icon: 'chair', label: 'Chairs given', count: '13' }])
  const kept = new Map(); let drawn = 0
  const store = { getCachedVisual: key => kept.get(key) ?? null, saveCachedVisual: (key, value) => kept.set(key, value) }
  const pictureOf = createPictures({ config, store, draw: async (c, q) => { drawn++; return drawPicture(c, q, { fetchImpl: answers([]) }) } })
  assert.equal(await pictureOf(question), null); assert.equal(await pictureOf(question), null)
  assert.equal(drawn, 1)
  assert.equal(readPicture([items[0], items[0]], question).items.length, 1)
  assert.deepEqual(readPicture([{ icon: 'chair', label: 'Chairs given', count: '13', each: 'chair' }], question).items, [{ icon: 'chair', label: 'Chairs given', count: '13' }])
  assert.equal(readPicture([{ icon: 'chair', label: 'Chairs', count: '13', each: 'Rs 1,000' }], question).items[0].each, '₹1,000')
  // Nothing passed the check: one simpler try, told what was refused.
  const asked = []
  const replies = [items, [{ note: 1, why: '', verdict: 'wrong' }, { note: 2, why: '', verdict: 'wrong' }], [{ icon: 'chair', label: 'Chairs', count: '13' }], [{ note: 1, why: '', verdict: 'right' }]]
  const simpler = await drawPicture(config, question, { fetchImpl: async (_url, init) => { asked.push(init.body); return reply({ items: replies.shift() }) } })
  assert.deepEqual(simpler.items, [{ icon: 'chair', label: 'Chairs', count: '13' }])
  assert.match(asked[2], /Chairs given: 13 × ₹1000/)
})

test('money under a label about time is never shown', () => {
  const asked = { stem: 'Arun finishes a task alone in 24 days and charges Rs 2,160 a day.' }
  assert.equal(readPicture([{ icon: 'person', label: 'Arun working days', each: '₹2160' }], asked), null)
  assert.equal(readPicture([{ icon: 'person', label: 'Arun alone', count: '24 days', each: 'Rs 2160 a day' }], asked).items[0].each, '₹2160 a day')
})
