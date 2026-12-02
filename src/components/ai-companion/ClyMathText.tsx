import { Fragment, type ReactNode } from 'react'
import katex from 'katex'
import { normalizeMathTranscript } from '../../lib/math-transcript.mjs'
import { mathSegments, normalizeLatex, rawMath } from './cly-math-segments'

function equation(value: string, fallback: string, display: boolean, key: string | number) {
  try {
    if (value.length > 12_000) throw new Error('Equation is too long.')
    const html = katex.renderToString(normalizeLatex(value), { displayMode: display, throwOnError: true, strict: 'ignore', trust: false, maxExpand: 300, maxSize: 12, output: 'htmlAndMathml' })
    return <span key={key} className={display ? 'cly-math-display' : 'cly-math-inline'} dangerouslySetInnerHTML={{ __html: html }} />
  } catch {
    // Preserve the source safely if the equation is incomplete or unsupported.
    return <span key={key} className="cly-math-fallback">{fallback}</span>
  }
}

/** Symbolic equations with escaped prose and a conservative legacy-text fallback. */
export function ClyMathText({ text, preserveWhitespace = true, lenientMath = false, final = true }: { text: string; preserveWhitespace?: boolean; lenientMath?: boolean; final?: boolean }) {
  const normalized = lenientMath ? normalizeMathTranscript(text, { final }) : text
  const nodes: ReactNode[] = mathSegments(normalized, true).map((token, index) => {
    if (token.kind === 'strong') return <strong key={index}><ClyMathText text={token.value} preserveWhitespace={preserveWhitespace} lenientMath={lenientMath} final={final} /></strong>
    if (token.kind === 'math') return equation(token.value, token.raw, Boolean(token.display), index)
    if (token.kind === 'code') {
      const math = lenientMath && !token.raw.startsWith('```') ? rawMath(token.value) : null
      return math ? equation(math, token.raw, false, index) : <code key={index} className="rounded bg-paper-2 px-1">{token.value}</code>
    }
    return <Fragment key={index}>{token.value.split('\n').map((line, lineIndex) => {
      const math = lenientMath ? rawMath(line) : null
      return <Fragment key={lineIndex}>{lineIndex > 0 ? '\n' : null}{math ? equation(math, line, false, lineIndex) : line.replace(/\\\$/g, '$')}</Fragment>
    })}</Fragment>
  })
  return <span className={preserveWhitespace ? 'whitespace-pre-wrap' : undefined}>{nodes}</span>
}
