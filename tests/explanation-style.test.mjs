import test from 'node:test'
import assert from 'node:assert/strict'
import { buildTutorInstruction } from '../server/policy.mjs'
import { buildLiveSetup } from '../server/live.mjs'
import { teachingStyleInstruction, TEACHING_STYLES } from '../server/teaching-style.mjs'

const question = { id: 'q-pace', topic: 'Progressions', stem: 'Find k.', answer: '29', solution_steps: ['Sum both sides.'] }

test('explaining the question does not start solving, and a full solution comes in one reply', () => {
  for (const voice of [false, true]) {
    const prompt = buildTutorInstruction(question, { mode: 'explain', voice })
    assert.match(prompt, /explain the question itself/)
    assert.match(prompt, /do not start solving it unless they ask for the solution/)
    assert.match(prompt, /give every step in one reply, in order, through to the final answer/)
    assert.match(prompt, /at least the next three or four steps/)
    // "get me the explanation with diagram" gave one step on the testing site (20 Dec 2026).
    assert.match(prompt, /asks for an explanation of the solution or of how to solve it \(explain, explanation, explain with diagram/)
    assert.match(prompt, /explain at least three or four steps in this reply/)
    if (voice) assert.match(prompt, /asked for an explanation of the solution, speak at least three or four steps/)
    assert.match(prompt, /never give a single step, and never stop to ask whether to continue/)
    assert.match(prompt, /overrides any one-step pacing in the teaching style/)
    // Time and work and the like get a demonstration diagram unasked.
    assert.match(prompt, /add one demonstration diagram without being asked/)
    assert.match(prompt, /time and work or pipes \(bar_chart/)
    assert.doesNotMatch(prompt, /explain two or three steps, then briefly ask whether to continue/)
  }
})

test('the earlier concise explanation style is kept', () => {
  const prompt = buildTutorInstruction(question, { mode: 'explain' })
  assert.match(prompt, /concise tutor beside the current question/)
  assert.match(prompt, /For an ordinary doubt, use 2 to 5 short sentences/)
  assert.match(teachingStyleInstruction('moderate'), /Explain the key reason for a step/)
})

test('spoken replies keep the slower teaching pace and give a full solution in one reply', () => {
  const voice = buildTutorInstruction(question, { voice: true })
  assert.match(voice, /speak slowly, about 88 to 96 words a minute, as if the learner is writing down each step/)
  assert.match(voice, /about a second after each step and before the result/)
  assert.match(voice, /Slow down further for numbers, fractions, equations and the final answer/)
  assert.match(voice, /speak all of its steps in this reply without asking whether to continue/)
  assert.doesNotMatch(buildTutorInstruction(question, { voice: false }), /SPOKEN REPLY/)
  const { setup } = buildLiveSetup({ model: 'gemini-3.8-live', voice: 'Charon', systemInstruction: voice })
  assert.equal(setup.generationConfig.maxOutputTokens, 3072)
})

test('every teaching style asks for an unhurried pace', () => {
  for (const { id } of TEACHING_STYLES) assert.match(teachingStyleInstruction(id), /measured pace|unhurried/, id)
  assert.match(teachingStyleInstruction('strict'), /strict never means rushed/)
})

test('no teaching style asks for one step at a time when the learner wants the solution', async () => {
  const { teachingStyleInstruction } = await import('../server/teaching-style.mjs')
  assert.match(teachingStyleInstruction('soft'), /a requested full solution still comes in full in one reply/)
  assert.match(teachingStyleInstruction('strict'), /when they asked for the solution, give it in full/)
})
