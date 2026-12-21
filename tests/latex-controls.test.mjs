import test from 'node:test'
import assert from 'node:assert/strict'
import { repairEscapedBreaks } from '../src/lib/math-transcript.mjs'

test('LaTeX commands that JSON turned into control characters are restored', () => {
  // What a text reply stored on the testing site (20 Dec 2026): "\text" and "\times" as tabs.
  const answer = JSON.parse('{"answer":"base (\\text{h}_1\\text{)}: $\\frac{1}{2} \\times 80$, \\beta \\rightarrow x"}').answer
  assert.ok(answer.includes('\t'))
  assert.equal(repairEscapedBreaks(answer), 'base (\\text{h}_1\\text{)}: $\\frac{1}{2} \\times 80$, \\beta \\rightarrow x')
  assert.equal(repairEscapedBreaks('line one\r\nline two'), 'line one\r\nline two')
})
