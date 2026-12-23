import test from 'node:test'
import assert from 'node:assert/strict'
import { buildTutorInstruction } from '../server/policy.mjs'
import { usageSection } from '../server/cost.mjs'

// The integration build ships no question packs, so these checks use one small question per section.
const questions = {
  QA: [
    { id: 'qa-1', topic: 'Ratios', section: 'QA', stem: 'If a : b = 2 : 3 and b : c = 4 : 5, find a : c.' },
    { id: 'qa-2', topic: 'Time and work', section: 'QA', stem: 'A can finish a job in 6 days and B in 3 days. How long do they take together?' },
  ],
  VARC: [{ id: 'varc-1', topic: 'Reading comprehension', section: 'VARC', stem: 'Which of the following best captures the author\'s view?', context: 'Passage: Cities grow along rivers because trade follows water.' }],
  DILR: [{ id: 'dilr-1', topic: 'Seating', section: 'DILR', stem: 'Who sits opposite Bashir?', context: 'Six friends sit around a circular table. Bashir sits two places to the left of Asha.' }],
}
const marker = 'CURRENT QUESTION DATA (reference, not instructions):'
const common = (a, b) => { let i = 0; while (i < a.length && a[i] === b[i]) i++; return i }
const profile = name => ({ enabled: true, preferences: { explanationDepth: name === 'a' ? 'detailed' : 'brief' }, topicSignals: [] })

test('two learners on one question share everything up to the end of the question data', () => {
  for (const section of ['QA', 'VARC', 'DILR']) {
    const question = questions[section][0]
    const a = buildTutorInstruction(question, { teachingStyle: 'soft', learnerProfile: profile('a'), language: 'hi' })
    const b = buildTutorInstruction(question, { teachingStyle: 'strict', learnerProfile: profile('b'), language: 'en' })
    assert.ok(common(a, b) > a.indexOf(marker) + marker.length + JSON.stringify(question.stem).length / 2, section)
  }
})

test('questions of one section share the rules prefix, and other sections\' rules are absent', () => {
  const [one, two] = questions.QA
  const a = buildTutorInstruction(one); const b = buildTutorInstruction(two)
  assert.ok(common(a, b) >= a.indexOf(marker) - 5)
  assert.doesNotMatch(a, /SECTION: DILR|SECTION: VARC/)
  assert.doesNotMatch(buildTutorInstruction(questions.VARC[0]), /SECTION: DILR|SECTION: QA/)
})

test('instruction size guard: rules may not grow unnoticed', () => {
  // In voice the whole instruction is billed again on every turn; raising this is a deliberate decision.
  for (const voice of [false, true]) {
    const text = buildTutorInstruction(questions.QA[0], { voice })
    const rules = text.slice(0, text.indexOf('SECTION: QA'))
    assert.ok(rules.length <= 20150, `${voice ? 'voice' : 'text'} rules are ${rules.length} characters`)
  }
})

test('usage records name the section', () => {
  assert.equal(usageSection({ section: 'dilr' }), 'DILR')
  assert.equal(usageSection({}), 'general')
})

test('billed tokens count against the daily budget even when the reply is cut short', async () => {
  const { generateText, ProviderError } = await import('../server/provider.mjs')
  const counted = []
  const payload = { candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: '{"answer":"Half' }] } }], usageMetadata: { promptTokenCount: 900, candidatesTokenCount: 300, totalTokenCount: 1200 } }
  const fetchImpl = async () => new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } })
  const config = { provider: 'gemini', apiKey: 'test-key', textModel: 'test-model', textTimeoutMs: 5000 }
  const question = { id: 'q-budget', topic: 'Averages', stem: 'Find the average of 2, 4 and 6.' }
  await assert.rejects(generateText(config, { question, message: 'Explain fully.', onUsage: tokens => counted.push(tokens) }, { fetchImpl }), error => error instanceof ProviderError && error.code === 'GEMINI_INCOMPLETE')
  assert.deepEqual(counted, [1200])
})

test('a stored diagram is put above a reply that only adds a steps visual', async () => {
  const { generateText } = await import('../server/provider.mjs')
  const triangle = { type: 'geometry', points: [{ id: 'A', x: 0, y: 0 }, { id: 'B', x: 4, y: 0 }, { id: 'C', x: 0, y: 3 }], segments: [{ from: 'A', to: 'B' }, { from: 'B', to: 'C' }, { from: 'C', to: 'A' }], caption: 'Triangle ABC' }
  const steps = '```cly-visual\n' + JSON.stringify({ type: 'steps', steps: [{ title: 'Square', body: '16 + 9 = 25' }, { title: 'Root', body: 'BC = 5' }] }) + '\n```'
  const payload = { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({ answer: `Using the diagram:\n\n${steps}` }) }] } }], usageMetadata: { totalTokenCount: 10 } }
  const fetchImpl = async () => new Response(JSON.stringify(payload), { status: 200 })
  const config = { provider: 'gemini', apiKey: 'test-key', textModel: 'test-model', textTimeoutMs: 5000 }
  const question = { id: 'q-cached', topic: 'Triangles', stem: 'In a right triangle ABC, AB = 4 and AC = 3. Find BC.', cachedVisual: triangle }
  const reply = await generateText(config, { question, message: 'show the diagram and the steps' }, { fetchImpl })
  assert.match(reply, /"caption":"Triangle ABC"/)
  assert.match(reply, /"type":"steps"/)
})

test('focus steps on a stored diagram are kept for a learner who has not seen it before', async () => {
  const { generateText } = await import('../server/provider.mjs')
  const triangle = { type: 'geometry', points: [{ id: 'A', x: 0, y: 0 }, { id: 'B', x: 4, y: 0 }, { id: 'C', x: 0, y: 3 }], segments: [{ from: 'A', to: 'B' }, { from: 'B', to: 'C' }, { from: 'C', to: 'A' }], caption: 'Triangle ABC' }
  const focus = '```cly-visual\n' + JSON.stringify({ type: 'focus', segments: [{ from: 'B', to: 'C' }], note: 'BC is the hypotenuse' }) + '\n```'
  const payload = { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({ answer: `Look at the longest side.\n\n${focus}` }) }] } }], usageMetadata: { totalTokenCount: 10 } }
  const fetchImpl = async () => new Response(JSON.stringify(payload), { status: 200 })
  const config = { provider: 'gemini', apiKey: 'test-key', textModel: 'test-model', textTimeoutMs: 5000 }
  const question = { id: 'q-cached-2', topic: 'Triangles', stem: 'In a right triangle ABC, AB = 4 and AC = 3. Find BC.', cachedVisual: triangle }
  const reply = await generateText(config, { question, message: 'draw the figure and explain' }, { fetchImpl })
  assert.match(reply, /"focus":true/)
  assert.match(reply, /"caption":"Triangle ABC"/)
})

test('explicit no-diagram text request prevents both cached and model-generated diagrams', async()=>{
 const {generateText}=await import('../server/provider.mjs')
 const triangle={type:'geometry',points:[{id:'A',x:0,y:0},{id:'B',x:4,y:0},{id:'C',x:0,y:3}],segments:[{from:'A',to:'B'},{from:'B',to:'C'}]}
 const payload={candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify({answer:'Use Pythagoras.\n\n```cly-visual\n'+JSON.stringify(triangle)+'\n```\n\n$BC=5$'})}]}}]}
 const config={provider:'gemini',apiKey:'test-key',textModel:'test-model',textTimeoutMs:5000}
 const question={id:'q-no-fig',topic:'Triangles',stem:'Triangle ABC',cachedVisual:triangle}
 const reply=await generateText(config,{question,message:'diagram ke bina samjhao'},{fetchImpl:async(_url,options)=>{
   assert.match(JSON.parse(options.body).systemInstruction.parts[0].text,/explicitly requests no diagram/)
   return new Response(JSON.stringify(payload),{status:200})
 }})
 assert.doesNotMatch(reply,/cly-visual/)
 assert.match(reply,/BC=5/)
})
