import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { normalizeQuestion } from '../server/auth.mjs'
import { normalizeVisual } from '../server/visuals.mjs'
import { REVIEWED_LIMITS, attachReviewedVisuals, normalizeReviewedVisuals, questionFingerprint, reconcileReviewed, requestedDiagram, reviewedOf, reviewedState, reviewedVisualsFor, stateMention } from '../server/reviewed-visuals.mjs'

const bank = JSON.parse(readFileSync(new URL('./fixtures/reviewed-questions.json', import.meta.url)))
const questions = Array.isArray(bank) ? bank : bank.questions
const table = JSON.parse(readFileSync(new URL('../data/reviewed-visuals.json', import.meta.url)))
const byNumber = n => questions.find(q => q.display_number === n)
const labels = v => v.items.map(x => x.label)
const circle = names => ({ type: 'arrangement', layout: 'circle', items: names.map(label => ({ label })) })

test('every built-in entry still matches its question wording and validates', () => {
  for (const [id, entry] of Object.entries(table.questions)) {
    const q = questions.find(item => item.id === id)
    assert.ok(q, id)
    assert.equal(entry.fingerprint, questionFingerprint(q), id)
    assert.ok(normalizeReviewedVisuals(entry.reviewedVisuals, q), id)
  }
})

test('the fingerprint ignores spacing but not wording', () => {
  const q = { stem: 'Find  x.', context: 'A\nB' }
  assert.equal(questionFingerprint(q), questionFingerprint({ stem: ' Find x. ', context: 'A B' }))
  assert.notEqual(questionFingerprint(q), questionFingerprint({ stem: 'Find y.', context: 'A B' }))
})

test('built-in visuals match by id or by wording alone, never after the wording changes', () => {
  const q = byNumber(36)
  assert.ok(reviewedVisualsFor(q))
  assert.ok(reviewedVisualsFor({ ...q, id: 'site-question-81' }), 'a site with its own ids')
  assert.equal(reviewedVisualsFor({ ...q, context: q.context.replace('Chair 2', 'Chair 3') }), undefined)
  assert.equal(attachReviewedVisuals({ ...q, reviewed_visuals: { replace: false } }).reviewed_visuals.replace, false, 'the question\'s own win')
})

test('normalizeQuestion carries reviewed visuals in explanation mode only', () => {
  const raw = { ...byNumber(36), id: 'site-q36', mode: 'explain', referenceStatus: 'reviewed' }
  const normalized = normalizeQuestion(raw)
  assert.equal(normalized.reviewedVisuals.states.length, 9)
  assert.equal(normalizeQuestion({ ...raw, mode: 'hint' }).reviewedVisuals, undefined)
  const own = normalizeQuestion({ id: 'asha-1', topic: 'Seating', stem: 'Where does Asha sit?', mode: 'explain', referenceStatus: 'reviewed', reviewed_visuals: { diagram: circle(['Asha', 'Empty', 'Ravi']) } })
  assert.deepEqual(labels(own.reviewedVisuals.diagram), ['Asha', 'Empty', 'Ravi'])
  assert.deepEqual(labels(requestedDiagram(own, 'diagram dikhao')), ['Asha', 'Empty', 'Ravi'])
})

test('malformed or oversized reviewed visuals are rejected', () => {
  const bad = [
    'diagram',
    { diagram: { type: 'nonsense' } },
    { replace: 'yes' },
    { states: [] },
    { states: [{ turn: -1, visual: circle(['A', 'B']) }] },
    { states: [{ turn: 1, visual: circle(['A', 'B']) }, { turn: 2, visual: { type: 'number_line', min: 0, max: 4 } }] },
    { states: Array.from({ length: REVIEWED_LIMITS.states + 1 }, (_, turn) => ({ turn, visual: circle(['A', 'B']) })) },
    { states: [{ turn: 1, variant: 'bad variant!', visual: circle(['A', 'B']) }] },
  ]
  for (const input of bad) assert.throws(() => normalizeReviewedVisuals(input, {}), TypeError, JSON.stringify(input).slice(0, 80))
  assert.throws(() => normalizeQuestion({ id: 'q-1', topic: 'T', stem: 'Q', mode: 'explain', referenceStatus: 'reviewed', reviewed_visuals: { replace: 1 } }), TypeError)
})

test('state mentions in digits, English and Hindi', () => {
  assert.equal(stateMention('At the end of Turn 3,'), 3)
  assert.equal(stateMention('turn seven'), 7)
  assert.equal(stateMention('टर्न पांच के बाद'), 5)
  assert.equal(stateMention('टर्न ३'), 3)
  assert.equal(stateMention('the starting position'), 0)
  assert.equal(stateMention('returning to her chair'), null)
})

test('a variant is chosen by its words and not by an excluded phrase', () => {
  const q = byNumber(37)
  assert.notDeepEqual(labels(reviewedState(q, 7, 'moves clockwise to chair 1')), labels(reviewedState(q, 7, 'moves counter clockwise')))
  assert.deepEqual(labels(reviewedState(q, 7, 'moves counter clockwise')), labels(reviewedState(q, 7, '')))
})

test('a model-drawn state is replaced by the reviewed one, keeping its focus', () => {
  const q = byNumber(37)
  const drawn = { ...circle(['Aslam', 'Chhavi', 'Empty', 'Bashir', 'Empty', 'Davies', 'Empty']), caption: 'Turn 6', focusTargets: ['item:0'] }
  const fixed = reconcileReviewed(q, drawn)
  assert.deepEqual(labels(fixed), labels(reviewedState(q, 6, '')))
  assert.deepEqual(fixed.focusTargets, ['item:0'])
  const line = { type: 'arrangement', layout: 'line', items: drawn.items }
  assert.equal(reconcileReviewed(q, line), line, 'a different layout is left alone')
  assert.equal(reviewedOf({ ...q, reference_status: 'needs_review' }), null)
})

test('validating a visual again keeps it unchanged, so signed and saved visuals survive', () => {
  const question = { stem: 'A table has seven chairs around it.' }
  const samples = [
    { type: 'venn', sets: ['A', 'B'], regions: [{ sets: ['A'], value: '3' }, { sets: ['A', 'B'], value: '2' }], outside: '1', targets: ['set:0'], hide: ['region:1'] },
    { type: 'steps', steps: ['a', 'b'], targets: ['step:1'] },
    { type: 'number_line', points: [{ value: 2, label: 'x', open: true }], ranges: [{ from: 1, to: 3, label: 'r' }] },
    { type: 'bar_chart', bars: [{ label: 'a', value: 1 }, { label: 'b', value: 2 }], unit: '%' },
    { type: 'table', columns: ['P', 'D'], rows: [['A', '?']], active: [{ row: 0, col: 1 }] },
    { type: 'arrangement', layout: 'circle', items: [{ label: 'A', active: true }, { label: 'B' }], caption: 'c' },
    { type: 'ratio', groups: [{ label: 'G', parts: [{ label: 'x', value: 1 }] }], unit: 'L' },
    { type: 'equation', terms: [{ label: 'a' }, { label: 'b', active: true }] },
    { type: 'geometry', points: [{ id: 'A', x: 0, y: 0 }, { id: 'B', x: 4, y: 0 }, { id: 'C', x: 0, y: 3 }], segments: [{ from: 'A', to: 'B', label: '4', dashed: true }], angles: [{ a: 'B', vertex: 'A', b: 'C', label: '90°' }], circles: [{ center: 'A', radius: 1 }], hide: ['line:A:B'] },
    { type: 'highlight', target: 'question', quote: 'seven chairs', note: 'n' },
  ]
  for (const spec of samples) {
    const once = normalizeVisual(spec, question)
    assert.ok(once, spec.type)
    assert.deepEqual(normalizeVisual(once, question), once, spec.type)
  }
  const venn = normalizeQuestion({ id: 'v-1', topic: 'Sets', stem: 'How many like both?', mode: 'explain', referenceStatus: 'reviewed', reviewed_visuals: { diagram: samples[0] } })
  const again = normalizeQuestion(venn)
  assert.equal(again.reviewedVisuals.diagram.regions.length, 2)
  assert.deepEqual(again.reviewedVisuals.diagram.hiddenTargets, ['region:1'])
})
