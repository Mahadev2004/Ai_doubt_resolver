import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ClyMarkdown } from '../src/components/ai-companion/ClyMarkdown'
import { loadKatex } from '../src/components/ai-companion/katex-loader'

await loadKatex()
const markdown = (content: string) => renderToStaticMarkup(createElement(ClyMarkdown, { content }))

test('a display equation written inside brackets stays inline with its brackets', () => {
  for (const content of [String.raw`gain from bonds (\[0.06 \times B\]), not just the principal (\[B\]).`,
    'gain from bonds (\n\\[0.06 \\times B\\]\n), not just the principal.']) {
    const html = markdown(content)
    assert.equal((html.match(/<p>/g) ?? []).length, 1, content)
    assert.doesNotMatch(html, /cly-math-display/)
    assert.match(html, /bonds \(<span class="cly-math-inline"/)
  }
  // A standalone display is unchanged.
  assert.match(markdown('So\n\\[x = 5\\]\nThen.'), /cly-math-display/)
})
