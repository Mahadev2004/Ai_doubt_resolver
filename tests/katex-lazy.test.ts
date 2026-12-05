import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ClyMathText } from '../src/components/ai-companion/ClyMathText'
import { loadKatex } from '../src/components/ai-companion/katex-loader'

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? files(join(dir, entry.name)) : /\.(ts|tsx|mjs)$/.test(entry.name) ? [join(dir, entry.name)] : [])

test('no panel module imports KaTeX statically, so the host bundles it as a separate chunk', () => {
  for (const file of files(new URL('../src', import.meta.url).pathname)) {
    assert.doesNotMatch(readFileSync(file, 'utf8'), /^\s*import\s+[^;]*from\s+['"]katex['"]/m, file)
  }
})

test('an equation shows its source until KaTeX arrives, then renders', async () => {
  const before = renderToStaticMarkup(createElement(ClyMathText, { text: String.raw`So \(x = 5\).` }))
  assert.match(before, /cly-math-pending/)
  assert.match(before, /x = 5/)
  await loadKatex()
  const after = renderToStaticMarkup(createElement(ClyMathText, { text: String.raw`So \(x = 5\).` }))
  assert.match(after, /class="katex"/)
  assert.doesNotMatch(after, /cly-math-pending/)
})
