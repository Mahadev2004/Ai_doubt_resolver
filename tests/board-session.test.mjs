import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createBoardSession } from '../server/board-session.mjs'
import { visualFence } from '../server/visuals.mjs'

const bank = JSON.parse(readFileSync(new URL('./fixtures/reviewed-questions.json', import.meta.url)))
const q37 = (Array.isArray(bank) ? bank : bank.questions).find(q => q.display_number === 37)
const geometry = { type: 'geometry', points: [{ id: 'A', x: 0, y: 0 }, { id: 'B', x: 4, y: 0 }, { id: 'C', x: 0, y: 3 }], segments: [{ from: 'A', to: 'B', label: '4' }, { from: 'B', to: 'C', label: '5' }, { from: 'A', to: 'C', label: '3' }] }
const session = (options = {}) => { const sent = []; return { sent, board: createBoardSession({ send: e => sent.push(e), ...options }) } }

test('the board starts with the last visual in the saved conversation', () => {
  const { board } = session({ question: { id: 'q', stem: 'Triangle' }, history: ['Here:\n\n' + visualFence(geometry)] })
  assert.equal(board.visual?.type, 'geometry')
  assert.ok(board.parts().includes('AB'))
})

test('speech lights the named part once, as a guided cue and never as a board event', () => {
  const { board, sent } = session({ question: { id: 'q', stem: 'Triangle' }, history: [visualFence(geometry)] })
  board.caption('Now look at side AB, ')
  board.caption('side AB again')
  const cues = sent.filter(e => e.type === 'guided_cue')
  assert.equal(cues.length, 1)
  assert.ok(cues[0].visual.focusTargets.some(id => id.startsWith('line:')))
  assert.equal(cues[0].captionAligned, true)
  assert.equal(sent.some(e => e.type === 'board'), false)
})

test('nothing is lit while output is held or in hint mode', () => {
  let held = true
  const a = session({ question: { id: 'q', stem: 'Triangle' }, history: [visualFence(geometry)], blocked: () => held })
  a.board.caption('side AB')
  assert.equal(a.sent.length, 0)
  held = false
  a.board.caption(' and side BC')
  assert.equal(a.sent.length, 1)
  const b = session({ question: { id: 'q', stem: 'Triangle', mode: 'hint' }, history: [visualFence(geometry)] })
  b.board.caption('side AB')
  assert.equal(b.sent.length, 0)
})

test('a requested diagram shows once per turn and a spoken turn switches the reviewed state', () => {
  const { board, sent } = session({ question: q37 })
  const first = board.ensureRequested('diagram dikhao')
  assert.equal(first?.type, 'arrangement')
  assert.equal(board.ensureRequested('diagram dikhao'), null)
  board.caption('At the end of Turn 4, ')
  const state = sent.find(e => e.id?.startsWith('state-4-'))
  assert.ok(state)
  assert.equal(board.visual, state.visual)
  board.endTurn()
  assert.ok(board.ensureRequested('diagram again'))
})

test('point_at throws when nothing on the board matches', () => {
  const { board } = session({ question: { id: 'q', stem: 'Triangle' }, history: [visualFence(geometry)] })
  assert.throws(() => board.pointAt({ points: ['Z'] }, 'p1'))
  const focus = board.pointAt({ segments: ['AB'] }, 'p2')
  assert.ok(focus)
})

test('tolerant figures: a side naming an unknown point is dropped, not the whole figure', async () => {
  const { normalizeVisual } = await import('../server/visuals.mjs')
  const figure = normalizeVisual({ ...geometry, segments: [...geometry.segments, { from: 'A', to: 'D' }, { from: 'b', to: 'c', label: 'x' }], angles: [{ a: 'B', vertex: 'A', b: 'Q' }] }, {})
  assert.equal(figure.segments.length, 4)
  assert.deepEqual(figure.segments.at(-1), { from: 'B', to: 'C', label: 'x' })
  assert.deepEqual(figure.angles, [])
  assert.equal(normalizeVisual({ ...geometry, segments: [{ from: 'X', to: 'Y' }] }, {}), null)
})

test('point_at reads labels loosely only when nothing matches exactly', async () => {
  const { normalizePointAt } = await import('../server/board.mjs')
  const equation = { type: 'equation', terms: [{ label: '2x + 4' }, { label: '= x + 2', active: true }, { label: '\\frac{a}{b}' }] }
  assert.deepEqual(normalizePointAt({ labels: ['x+2'] }, equation).terms, [1])
  assert.deepEqual(normalizePointAt({ labels: ['2x + 4'] }, equation).terms, [0])
  assert.deepEqual(normalizePointAt({ labels: ['ab'] }, equation).terms, [2])
  assert.throws(() => normalizePointAt({ labels: ['x'] }, equation), /nothing_matched/)
  const bars = { type: 'bar_chart', bars: [{ label: 'Sales 2023', value: 3 }, { label: 'Sales 2024', value: 4 }] }
  assert.deepEqual(normalizePointAt({ labels: ['2024'] }, bars).bars, [1])
})

test('a caption cue carries where its words were said, for the panel to time the highlight', () => {
  const { board, sent } = session({ question: { id: 'q', stem: 'Triangle' }, history: [visualFence(geometry)] })
  const said = 'Look at side AB, the base, and then everything else.'
  // spoken: caption characters of this reply so far, this delta included.
  board.caption(said, 100)
  const cue = sent.find(e => e.type === 'guided_cue')
  // "AB" ends 15 characters into the delta, so it was said at 100 - (52 - 15) = 63.
  assert.equal(cue.spoken, 100 - (said.length - said.indexOf('AB') - 2))
  board.endTurn()
  // Without a position (older callers) the cue has none.
  board.caption('Look at side BC now.')
  assert.equal('spoken' in sent.filter(e => e.type === 'guided_cue').at(-1), false)
})

test('negative diagram intent hides the previous board and blocks all focus until a new explicit request', async () => {
  const { requestsDiagram } = await import('../server/visuals.mjs')
  const { diagramIntent } = await import('../src/lib/diagram-intent.mjs')
  for (const text of ['explain without a diagram','diagram ke bina samjhao','bina diagram ke samjhao','diagram के बिना समझाओ','बिना डायग्राम के समझाओ',"don't show the diagram",'explain without using a diagram','diagram mat dikhao']) {
    assert.equal(diagramIntent(text),'hide',text)
    assert.equal(requestsDiagram(text),false,text)
  }
  const {board,sent}=session({question:{id:'q',stem:'Triangle'},history:[visualFence(geometry)]})
  const previous=board.visual
  board.typed('diagram ke bina samjhao')
  assert.equal(board.hidden,true)
  assert.deepEqual(sent.map(e=>e.type),['board_mode'])
  assert.equal(sent[0].visual,previous)
  board.caption('Now side AB')
  assert.throws(()=>board.pointAt({segments:['AB']},'blocked'),/board_hidden/)
  assert.equal(board.shown(geometry,'blocked'),null)
  assert.equal(board.ensureRequested('diagram ke bina samjhao',true),null)
  board.endTurn()
  board.caption('Side BC')
  board.request('Explain side AB in the diagram')
  assert.equal(board.hidden,true)
  board.request('diagram', {allowShow:false})
  assert.equal(board.hidden,true)
  assert.equal(sent.length,1)
  board.request('diagram dikhao')
  assert.equal(board.hidden,false)
  board.caption('side AB')
  assert.deepEqual(sent.map(e=>e.type),['board_mode','board_mode','guided_cue'])
})
