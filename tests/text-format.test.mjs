import test from 'node:test'
import assert from 'node:assert/strict'
import { buildTextRequest, parseTextResponse } from '../server/provider.mjs'
import { sanitizeVisuals } from '../server/visuals.mjs'
import { repairEscapedBreaks } from '../src/lib/math-transcript.mjs'

const question = { id: 'q1', topic: 'Linear equations', section: 'QA', mode: 'explain', answer: '18', stem: 'Real numbers a, b and c satisfy a − 6b + 6c = 4 and 6a + 3b − 3c = 50. Evaluate 2a + 3b − 3c.' }
const reply = answer => ({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({ answer }) }] } }] })

test('a doubled line-break escape beside an equation is repaired; request, prompt, numbers and diagrams are unchanged', () => {
  // The request and the prompt stay exactly as before: JSON answer, symbolic maths rules.
  const body = buildTextRequest(question, 'Explain.', [])
  assert.equal(body.generationConfig.responseMimeType, 'application/json')
  assert.match(body.systemInstruction.parts[0].text, /Escape backslashes correctly in the JSON response/)
  assert.match(body.systemInstruction.parts[0].text, /never spell an operation or relation in words/)
  // What a tester saw: the model escaped a line break twice, so "\n" survived JSON.parse.
  assert.equal(parseTextResponse(reply(String.raw`\[2x + 3 = 11\]\n\nSo \(x = 4\) and \(x \neq 5\).`)), '\\[2x + 3 = 11\\]\n\nSo \\(x = 4\\) and \\(x \\neq 5\\).')
  // A reply without that mistake is returned exactly as before, character for character.
  const normal = 'Subtract the equations:\n\n\\[\\begin{aligned} 13a &= 104 \\\\ a &= 8 \\end{aligned}\\]\n\nSo \\(2a + 3b - 3c = 18\\), about 20% of 90.'
  assert.equal(parseTextResponse(reply(normal)), normal)
})

test('diagram blocks pass through the repair byte for byte and still render', () => {
  const visual = '```cly-visual\n' + JSON.stringify({ type: 'steps', steps: ['Let d = b − c', '13a = 104\nso a = 8'] }) + '\n```'
  const answer = String.raw`Here is the board:\n\n` + visual + String.raw`\n\nSo \(a = 8\).`
  const parsed = parseTextResponse(reply(answer))
  assert.ok(parsed.includes(visual))
  assert.equal(parsed, 'Here is the board:\n\n' + visual + '\n\nSo \\(a = 8\\).')
  assert.equal((sanitizeVisuals(parsed, question).match(/```cly-visual/g) || []).length, 1)
  assert.equal(sanitizeVisuals(parsed, question), sanitizeVisuals('Here is the board:\n\n' + visual + '\n\nSo \\(a = 8\\).', question))
})

test('escaped line breaks are repaired without touching LaTeX commands, numbers or code', () => {
  assert.equal(repairEscapedBreaks(String.raw`\[x + y = 10\]\n\nSo \(x = 3\).`), '\\[x + y = 10\\]\n\nSo \\(x = 3\\).')
  assert.equal(repairEscapedBreaks(String.raw`One\r\nTwo\nThree`), 'One\nTwo\nThree')
  for (const kept of [String.raw`\(a \neq b\)`, String.raw`\(\nabla f\)`, String.raw`\(\nu\)`, String.raw`\(x \notin A\)`, String.raw`\[a \\ b\]`,
    String.raw`\(a \ncong b\)`, String.raw`\(A \nsubset B\)`, String.raw`$A \nsupset B$`, String.raw`\newcommand`, 'plain text with 12, 3.5 and 20%'])
    assert.equal(repairEscapedBreaks(kept), kept)
  assert.equal(repairEscapedBreaks(String.raw`\[x = 1 \n+ 2\]`), '\\[x = 1  + 2\\]')
  assert.equal(repairEscapedBreaks(String.raw`$x = 1\n+ 2$ then`), '$x = 1 + 2$ then')
  assert.equal(repairEscapedBreaks(String.raw`Price $5\nand $10`), 'Price $5\nand $10')
  const fence = '```cly-visual\n{"label":"a\\nb"}\n```'
  assert.equal(repairEscapedBreaks(fence + '\\nAfter'), fence + '\nAfter')
})
