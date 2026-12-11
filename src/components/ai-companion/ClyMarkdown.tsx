'use client'

import type { ReactNode } from 'react'
import { normalizeMathTranscript, repairEscapedBreaks } from '../../lib/math-transcript.mjs'
import { mayHoldMath, useKatexEngine, useLoadKatex } from './katex-loader'

import { ClyMathText as MathText } from './ClyMathText'
import { ClyVisual, parseClyVisual } from './ClyVisual'
import { protectMath, formatMathProse } from './cly-math-segments'
import { cn } from '@/lib/utils'

/**
 * A small Markdown renderer for Cly's replies. Block structure is parsed
 * here after protecting complete math spans, including multiline displays.
 * ClyMathText handles bold, code and KaTeX maths. Ordinary text is React-escaped;
 * only KaTeX's trusted-renderer output is inserted as HTML, with KaTeX's
 * trust option disabled.
 *
 * The product never sets italic text, so emphasis is shown as semibold.
 */

function Inline({ value, mark }: { value: string; mark?: string }) {
  return <MathText text={value} preserveWhitespace={false} lenientMath mark={mark} />
}

function isTableDivider(value: string) {
  return /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(value)
}

function tableCells(value: string) {
  return value.trim().replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim())
}

export function ClyMarkdown({ content, className, final = true, knownMath, mark, onVisualAsk, suppressVisuals = false }: { content: string; className?: string; final?: boolean; knownMath?: readonly { latex: string }[]; mark?: string; onVisualAsk?: (label: string) => void; suppressVisuals?: boolean }) {
  // Re-render when KaTeX arrives: recovered equations are checked with it from then on. Only a reply
  // that may hold an equation starts the download; plain prose never does.
  useKatexEngine()
  useLoadKatex(mayHoldMath(content))
  // Replies saved before the server-side repair can still hold a literal "\n" beside an equation.
  const protectedMath = protectMath(formatMathProse(normalizeMathTranscript(repairEscapedBreaks(content), { final, knownMath }), final))
  const lines = protectedMath.text.split('\n')
  const restore = protectedMath.restore
  const blocks: ReactNode[] = []
  let index = 0

  while (index < lines.length) {
    const line = lines[index] ?? ''
    // Each block is keyed by the line it starts on; `index` has moved past
    // the block by the time it is pushed.
    const start = index
    if (!line.trim()) {
      index += 1
      continue
    }
    if (protectedMath.displayAt(line)) {
      blocks.push(<Inline key={start} value={restore(line.trim())} />)
      index += 1
      continue
    }
    const fence = line.trim().match(/^```([\w-]*)\s*$/)
    if (fence) {
      const body: string[] = []
      index += 1
      while (index < lines.length && lines[index].trim() !== '```') body.push(lines[index++])
      const complete = index < lines.length
      if (complete) index += 1
      const value = restore(body.join('\n'))
      if (fence[1] === 'cly-visual') {
        // A visual drawn from validated data; while it is still streaming nothing is shown.
        const visual = complete ? parseClyVisual(value) : null
        if (visual && !suppressVisuals) blocks.push(<ClyVisual key={start} visual={visual} onAsk={onVisualAsk} />)
        continue
      }
      blocks.push(complete && /^(math|latex|tex)$/i.test(fence[1])
        ? <Inline key={start} value={`\\[${value}\\]`} />
        : <pre key={start} className="max-w-full overflow-x-auto rounded-xl bg-paper-2 px-3 py-2 text-xs"><code>{value}</code></pre>)
      continue
    }
    if (/^#{1,4}\s+/.test(line)) {
      blocks.push(
        <p key={start} className="pt-1 text-[0.95rem] font-semibold text-ink">
          <Inline value={restore(line.replace(/^#{1,4}\s+/, ''))} />
        </p>,
      )
      index += 1
      continue
    }
    if (line.startsWith('>')) {
      const quoteLines: string[] = []
      while (index < lines.length && (lines[index] ?? '').startsWith('>')) {
        quoteLines.push((lines[index] ?? '').replace(/^>\s?/, ''))
        index += 1
      }
      blocks.push(
        <blockquote key={start} className="border-l-2 border-indigo/40 pl-3 text-ink-2">
          <Inline value={restore(quoteLines.join(' '))} />
        </blockquote>,
      )
      continue
    }
    if (index + 1 < lines.length && line.includes('|') && isTableDivider(lines[index + 1] ?? '')) {
      const header = tableCells(line)
      index += 2
      const rows: string[][] = []
      while (index < lines.length && (lines[index] ?? '').includes('|') && (lines[index] ?? '').trim()) {
        rows.push(tableCells(lines[index] ?? ''))
        index += 1
      }
      blocks.push(
        <div key={start} className="overflow-x-auto rounded-xl border border-line">
          <table className="w-full border-collapse text-left text-[13px] tabular-nums">
            <thead className="bg-paper-2 text-ink">
              <tr>
                {header.map((cell, cellIndex) => (
                  <th key={cellIndex} className="border-b border-line px-2.5 py-1.5 font-semibold">
                    <Inline value={restore(cell)} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {header.map((_, cellIndex) => (
                    <td key={cellIndex} className="border-b border-line px-2.5 py-1.5 align-top last:border-b-0">
                      <Inline value={restore(row[cellIndex] ?? '')} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      )
      continue
    }
    if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = []
      while (index < lines.length && /^\s*[-*]\s+/.test(lines[index] ?? '')) {
        items.push((lines[index] ?? '').replace(/^\s*[-*]\s+/, ''))
        index += 1
      }
      blocks.push(
        <ul key={start} className="list-disc space-y-1 pl-5 marker:text-ink-muted">
          {items.map((item, itemIndex) => <li key={itemIndex}><Inline value={restore(item)} mark={mark} /></li>)}
        </ul>,
      )
      continue
    }
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const firstNumber = Number.parseInt(line.trim(), 10)
      const items: string[] = []
      while (index < lines.length && /^\s*\d+[.)]\s+/.test(lines[index] ?? '')) {
        items.push((lines[index] ?? '').replace(/^\s*\d+[.)]\s+/, ''))
        index += 1
      }
      blocks.push(
        <ol key={start} start={firstNumber} className="list-decimal space-y-1 pl-5 marker:font-medium marker:text-ink-muted">
          {items.map((item, itemIndex) => <li key={itemIndex}><Inline value={restore(item)} mark={mark} /></li>)}
        </ol>,
      )
      continue
    }
    blocks.push(<p key={start}><Inline value={restore(line)} mark={mark} /></p>)
    index += 1
  }

  return (
    <div className={cn('space-y-2.5 text-sm leading-6 text-ink [&_em]:font-semibold [&_em]:not-italic', className)}>
      {blocks}
    </div>
  )
}
