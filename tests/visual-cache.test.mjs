import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createApp } from '../server/app.mjs'
import { createStore } from '../server/store.mjs'
import { loadConfig } from '../server/config.mjs'
import { questionFingerprint, requestedDiagram, reviewedOf } from '../server/reviewed-visuals.mjs'
import { buildTextRequest } from '../server/provider.mjs'
import { diagramIn, rememberDiagram, storedDiagramNote, withCachedVisual, withStoredDiagram } from '../server/visual-cache.mjs'
import { usageDay } from '../server/cost.mjs'

const triangle = { type: 'geometry', points: [{ id: 'A', x: 0, y: 0 }, { id: 'B', x: 4, y: 0 }, { id: 'C', x: 0, y: 3 }], segments: [{ from: 'A', to: 'B', label: '4 cm' }, { from: 'B', to: 'C' }, { from: 'C', to: 'A', label: '3 cm' }], caption: 'Triangle ABC' }
const fence = visual => '```cly-visual\n' + JSON.stringify(visual) + '\n```'
const question = { id: 'site-q-901', topic: 'Triangles', stem: 'In a right triangle ABC, AB = 4 cm and AC = 3 cm. Find BC.', options: ['5', '6', '7', '8'] }

async function fixture(t, { env = {}, ...options } = {}) {
  const store = createStore(':memory:')
  const config = loadConfig({ CLY_PROVIDER: 'mock', ...env })
  const app = createApp({ config, store, ...options })
  app.server.listen(0, '127.0.0.1'); await once(app.server, 'listening')
  const base = `http://127.0.0.1:${app.server.address().port}`
  t.after(async () => { await app.close(); store.close() })
  async function request(path, { cookie, body } = {}) {
    const response = await fetch(`${base}/api/cly${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { origin: config.publicOrigin, ...(cookie ? { cookie } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) })
    return { status: response.status, data: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] }
  }
  // The integration build ships without the local question packs, so each learner gets the test question saved.
  const login = async id => { const cookie = (await request('/demo/login', { body: { profileId: id } })).cookie; store.saveQuestion(id, { id: question.id, topic: question.topic, stem: question.stem }); return cookie }
  const open = async cookie => (await request('/conversations', { cookie, body: { questionId: question.id } })).data.conversation.id
  return { store, request, login, open }
}

test('a store keeps the first diagram per question wording and nothing after', () => {
  const store = createStore(':memory:')
  const key = questionFingerprint(question)
  assert.equal(store.getCachedVisual(key), null)
  assert.equal(store.saveCachedVisual(key, triangle), true)
  assert.equal(store.saveCachedVisual(key, { ...triangle, caption: 'other' }), false)
  assert.equal(store.getCachedVisual(key).caption, 'Triangle ABC')
  assert.equal(store.getCachedVisual('not a key'), null)
  assert.equal(store.deleteCachedVisual(key), true)
  store.close()
})

test('the first whole diagram is kept, asked for or not, never hint mode, states or step lists', () => {
  const saved = []
  const store = { saveCachedVisual: (key, visual) => { saved.push([key, visual]); return true } }
  assert.equal(rememberDiagram(store, question, 'diagram dikhao', triangle), true)
  assert.deepEqual(saved[0], [questionFingerprint(question), triangle])
  // A demonstration diagram drawn unasked is kept too.
  assert.equal(rememberDiagram(store, question, 'why is BC 5?', triangle), true)
  assert.equal(rememberDiagram(store, question, 'show the diagram', triangle, 'hint'), false)
  assert.equal(rememberDiagram(store, { ...question, referenceStatus: 'needs_review' }, 'show the diagram', triangle), false)
  assert.equal(rememberDiagram(store, question, 'show the diagram after turn 3', triangle), false)
  assert.equal(rememberDiagram(store, question, 'show the diagram', { type: 'steps', steps: ['a', 'b'] }), false)
  assert.equal(rememberDiagram(store, question, 'show the diagram', { ...triangle, focus: true }), false)
  const kept = rememberDiagram(store, question, 'show the diagram', { ...triangle, focusTargets: ['A'], hiddenTargets: [] })
  assert.equal(kept, true)
  assert.equal(saved.at(-1)[1].focusTargets, undefined)
  assert.equal(diagramIn(`Here.\n\n${fence({ type: 'steps', steps: ['a', 'b'] })}\n\n${fence(triangle)}`).type, 'geometry')
  assert.equal(diagramIn('no visual'), null)
})

test('a stored diagram answers the next request without being written again', () => {
  const store = { getCachedVisual: () => triangle }
  const shared = withCachedVisual(store, question)
  assert.deepEqual(shared.cachedVisual, triangle)
  assert.equal(reviewedOf(shared).cached, true)
  assert.equal(requestedDiagram(shared, 'diagram banao').caption, 'Triangle ABC')
  const system = buildTextRequest(shared, 'can you draw the diagram?', []).systemInstruction.parts[0].text
  assert.match(system, /DIAGRAM ALREADY SHOWN/)
  assert.ok(system.includes('"caption":"Triangle ABC"'))
  assert.doesNotMatch(buildTextRequest(shared, 'why is BC 5?', []).systemInstruction.parts[0].text, /DIAGRAM ALREADY SHOWN/)
  assert.doesNotMatch(buildTextRequest(shared, 'draw the diagram', [], { mode: 'hint' }).systemInstruction.parts[0].text, /DIAGRAM ALREADY SHOWN/)
  assert.equal(withCachedVisual(store, question, 'hint'), question)
  assert.equal(withCachedVisual({ getCachedVisual: () => null }, question), question)
})

test('a stored marker becomes the stored diagram, and is dropped without one', () => {
  const shared = withCachedVisual({ getCachedVisual: () => triangle }, question)
  const reply = 'Look:\n\n```cly-visual\n{"type":"stored"}\n```\n\nBC = 5.'
  assert.equal(diagramIn(withStoredDiagram(reply, shared)).caption, 'Triangle ABC')
  assert.equal(withStoredDiagram(reply, question).includes('cly-visual'), false)
  assert.match(buildTextRequest(shared, 'why is BC 5?', []).systemInstruction.parts[0].text, /STORED DIAGRAM[\s\S]*"type":"stored"/)
  assert.doesNotMatch(buildTextRequest(shared, 'why is BC 5?', [], { mode: 'hint' }).systemInstruction.parts[0].text, /STORED DIAGRAM/)
  assert.match(storedDiagramNote(shared, { voice: true }), /show_visual with type "stored"/)
  assert.equal(storedDiagramNote(question), null)
})

test('the first learner\'s diagram is reused for the next learner over HTTP', async t => {
  const seen = []
  const f = await fixture(t, { textProvider: async (_config, input) => {
    seen.push(input.question)
    return input.question.cachedVisual ? 'BC = 5 by Pythagoras.' : `Here it is.\n\n${fence(triangle)}\n\nBC = 5.`
  } })
  const a = await f.login('learner-a')
  const one = await f.request(`/conversations/${await f.open(a)}/turns`, { cookie: a, body: { message: 'diagram dikhao', clientTurnId: 'a1' } })
  assert.equal(one.status, 200, JSON.stringify(one.data))
  assert.equal(seen[0].cachedVisual, undefined)
  assert.equal(f.store.getCachedVisual(questionFingerprint(seen[0])).caption, 'Triangle ABC')
  const b = await f.login('learner-b')
  const two = await f.request(`/conversations/${await f.open(b)}/turns`, { cookie: b, body: { message: 'please draw the figure', clientTurnId: 'b1' } })
  assert.equal(two.status, 200, JSON.stringify(two.data))
  assert.equal(seen[1].cachedVisual.caption, 'Triangle ABC')
})

test('the daily token budget stops new replies once used and counts per learner', async t => {
  const f = await fixture(t, { env: { CLY_DAILY_TOKENS: '1000' }, textProvider: async (_config, input) => { input.onUsage?.(1200); return 'Answer.' } })
  const a = await f.login('learner-a'); const id = await f.open(a)
  assert.equal((await f.request(`/conversations/${id}/turns`, { cookie: a, body: { message: 'Explain', clientTurnId: 't1' } })).status, 200)
  const user = (await f.request('/session', { cookie: a })).data.profile.id
  assert.equal(f.store.dailyTokens(user, usageDay()), 1200)
  const blocked = await f.request(`/conversations/${id}/turns`, { cookie: a, body: { message: 'Explain again', clientTurnId: 't2' } })
  assert.equal(blocked.status, 429)
  assert.equal(blocked.data.error.code, 'DAILY_LIMIT')
  // A progress summary costs no tokens and stays available.
  assert.equal((await f.request(`/conversations/${id}/turns`, { cookie: a, body: { message: 'Explain', clientTurnId: 't3', intent: 'summary' } })).status, 200)
  const b = await f.login('learner-b'); const other = await f.open(b)
  assert.equal((await f.request(`/conversations/${other}/turns`, { cookie: b, body: { message: 'Explain', clientTurnId: 'u1' } })).status, 200)
})

test('without a budget nothing is counted', async t => {
  const f = await fixture(t, { textProvider: async (_config, input) => { input.onUsage?.(5000); return 'Answer.' } })
  const a = await f.login('learner-a'); const id = await f.open(a)
  for (const turn of ['t1', 't2']) assert.equal((await f.request(`/conversations/${id}/turns`, { cookie: a, body: { message: 'Explain', clientTurnId: turn } })).status, 200)
  const user = (await f.request('/session', { cookie: a })).data.profile.id
  assert.equal(f.store.dailyTokens(user, usageDay()), 0)
})

test('a drawing of a variation or a part stays in its conversation and is never shared', () => {
  const saved = []
  const store = { saveCachedVisual: (key, visual) => { saved.push([key, visual]); return true } }
  const right = { id: 'site-q-902', topic: 'Triangles', stem: 'In a right triangle ABC, AB = 4 cm and AC = 3 cm. Find BC.' }
  const figure = { type: 'geometry', points: [{ id: 'A', x: 0, y: 0 }, { id: 'B', x: 4, y: 0 }, { id: 'C', x: 0, y: 3 }], segments: [{ from: 'A', to: 'B' }, { from: 'B', to: 'C' }, { from: 'C', to: 'A' }] }
  for (const request of ['draw this triangle with AB = 10 instead of 4', 'what if AC were 6? show the diagram', 'draw the figure with a different angle', 'show only triangle ABD', 'agar AB 8 ho toh diagram dikhao', 'draw the diagram for AB = 12'])
    assert.equal(rememberDiagram(store, right, request, figure), false, request)
  assert.equal(saved.length, 0)
  assert.equal(rememberDiagram(store, right, 'draw the diagram with AB = 4 and AC = 3', figure), true)
})

test('a voice ticket explains the daily limit instead of failing at the connection', async t => {
  const f = await fixture(t, { env: { CLY_DAILY_TOKENS: '1000', CLY_PROVIDER: 'gemini', GEMINI_API_KEY: 'test-only-gemini-key-000' } })
  const a = await f.login('learner-a'); const id = await f.open(a)
  const user = (await f.request('/session', { cookie: a })).data.profile.id
  f.store.addDailyTokens(user, usageDay(), 1500)
  const ticket = await f.request(`/conversations/${id}/voice-ticket`, { cookie: a, body: {} })
  assert.equal(ticket.status, 429)
  assert.equal(ticket.data.error.code, 'DAILY_LIMIT')
})

test('a question about real things is told to show their pictures; algebra, a figure and a hint are not', async () => {
  const { objectsNote, thingsIn } = await import('../server/visual-cache.mjs')
  const { normalizeVisual } = await import('../server/visuals.mjs')
  const chairs = { section: 'QA', stem: 'A dealer gives 13 chairs for the price of 12. The cost of each chair is Rs 100.' }
  assert.deepEqual(thingsIn(chairs), ['chair', 'coin'])
  assert.match(objectsNote(chairs, { voice: true }), /PICTURES REQUIRED/)
  assert.equal(objectsNote({ ...chairs, mode: 'hint' }), null)
  assert.equal(objectsNote({ section: 'QA', stem: 'If a - 6b = 4, find a.' }), null)
  assert.equal(objectsNote({ section: 'QA', stem: 'A triangle has a side of 12 km.' }), null)
  assert.deepEqual(normalizeVisual({ type: 'objects', items: [{ icon: 'chairs', label: 'Chairs given', count: 13, each: '₹100' }] }, chairs), { type: 'objects', items: [{ icon: 'chair', label: 'Chairs given', count: '13', each: '₹100' }] })
})
