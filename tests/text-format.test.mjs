import test from 'node:test'
import assert from 'node:assert/strict'
import { buildTextRequest, parseTextResponse, ProviderError } from '../server/provider.mjs'
import { boundedHistory } from '../server/policy.mjs'
import { repairEscapedBreaks } from '../src/lib/math-transcript.mjs'

const question = { id: 'q', topic: 'Algebra', stem: 'If x + y = 10 and y - x = 4, find x.', answer: '3', mode: 'explain' }
const plain = text => ({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }] })
const json = answer => plain(JSON.stringify({ answer }))

test('text replies are requested as plain Markdown + LaTeX, not JSON', () => {
  const body = buildTextRequest(question, 'Explain.', [])
  assert.equal(body.generationConfig.responseMimeType, 'text/plain')
  assert.equal(body.generationConfig.responseJsonSchema, undefined)
  assert.match(body.systemInstruction.parts[0].text, /Do not wrap the reply in JSON/)
  assert.doesNotMatch(body.systemInstruction.parts[0].text, /JSON response|JSON answer|answer string|one JSON object with the string field/)
})

test('plain-text replies keep LaTeX backslashes exactly as written', () => {
  const reply = 'Add the two equations:\n\n' + String.raw`\[\begin{aligned} x + y &= 10 \\ y - x &= 4 \end{aligned}\]` + '\n\n' + String.raw`So \(x = 3\) and \(x \neq y\).`
  assert.equal(parseTextResponse(plain(reply)), reply)
  assert.equal(parseTextResponse(plain('```markdown\nSo \\(x = 3\\).\n```')), 'So \\(x = 3\\).')
  const visual = 'See the figure.\n\n```cly-visual\n{"type":"steps","steps":["a\\nb"]}\n```'
  assert.equal(parseTextResponse(plain(visual)), visual)
})

test('a literal backslash-n next to an equation becomes a real line break', () => {
  // What a tester saw: the model escaped a line break twice inside its JSON answer.
  const legacy = JSON.stringify({ answer: String.raw`\[2x = 6\]\n\nSo \(x = 3\).\nCheck: \(3 \neq 0\).` })
  assert.equal(parseTextResponse(plain(legacy)), '\\[2x = 6\\]\n\nSo \\(x = 3\\).\nCheck: \\(3 \\neq 0\\).')
  assert.equal(parseTextResponse(plain(String.raw`Step 1: \(a = 2\)\nStep 2: \(b = \nu + 1\)`)), 'Step 1: \\(a = 2\\)\nStep 2: \\(b = \\nu + 1\\)')
})

test('still rejects empty, oversized, HTML and multi-field JSON replies', () => {
  for (const data of [json(''), json('x'.repeat(9001)), json('<script>bad()</script>'), plain('{"answer":"x","progress":"mastered"}'),
    { candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: 'half' }] } }] }])
    assert.throws(() => parseTextResponse(data), ProviderError)
})

test('escaped line breaks are repaired without touching LaTeX commands or code', () => {
  assert.equal(repairEscapedBreaks(String.raw`\[x + y = 10\]\n\nSo \(x = 3\).`), '\\[x + y = 10\\]\n\nSo \\(x = 3\\).')
  assert.equal(repairEscapedBreaks(String.raw`One\r\nTwo\nThree`), 'One\nTwo\nThree')
  for (const kept of [String.raw`\(a \neq b\)`, String.raw`\(\nabla f\)`, String.raw`\(\nu\)`, String.raw`\(x \notin A\)`, String.raw`\[a \\ b\]`])
    assert.equal(repairEscapedBreaks(kept), kept)
  assert.equal(repairEscapedBreaks(String.raw`\[x = 1 \n+ 2\]`), '\\[x = 1  + 2\\]')
  const fence = '```cly-visual\n{"label":"a\\nb"}\n```'
  assert.equal(repairEscapedBreaks(fence + '\\nAfter'), fence + '\nAfter')
  // Commands missing from any list are still kept inside math, and $...$ spans are math too.
  for (const kept of [String.raw`\(a \ncong b\)`, String.raw`\(A \nsubset B\)`, String.raw`$A \nsupset B$`, String.raw`\newcommand`])
    assert.equal(repairEscapedBreaks(kept), kept)
  assert.equal(repairEscapedBreaks(String.raw`$x = 1\n+ 2$ then`), '$x = 1 + 2$ then')
  assert.equal(repairEscapedBreaks(String.raw`Price $5\nand $10`), 'Price $5\nand $10')
})

test('history resends only the latest diagram in full; older ones become a short note', () => {
  const fence = (caption, n) => '```cly-visual\n' + JSON.stringify({ type: 'table', caption, rows: Array.from({ length: n }, (_, i) => [String(i), 'x'.repeat(40)]) }) + '\n```'
  const history = boundedHistory([
    { role: 'USER', contentMarkdown: 'Draw the table.' },
    { role: 'ASSISTANT', contentMarkdown: 'Here it is.\n\n' + fence('Old rates', 20) },
    { role: 'USER', contentMarkdown: 'Now the new one.' },
    { role: 'ASSISTANT', contentMarkdown: 'Updated.\n\n' + fence('New rates', 3) + '\n\\[x = 2\\]\\nDone' },
  ])
  assert.match(history[1].text, /^Here it is\.\n\n\[Earlier diagram: Old rates\]$/)
  assert.match(history[3].text, /```cly-visual\n\{"type":"table","caption":"New rates"/)
  assert.doesNotMatch(history[3].text, /\\n/)
})
