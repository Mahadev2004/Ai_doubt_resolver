'use client'

import { useEffect, useLayoutEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown } from 'lucide-react'
import { CLY_HIGHLIGHT_EVENT, ClyMarkdown, api, cn, type ClyHighlight, type Question } from '../host'

/** The website's bridge adds these to the question's text for Cly; they are not part of the question. */
const FOR_CLY = /\n\n(?:Authored hint:|Student's recorded answer:|Server-checked verdict:)/

/** The next reply clears the board a moment before it draws: the pane waits that long, so the page does not flash through. */
export function useHeldPane(onBoard: boolean) {
  const [held, setHeld] = useState(false)
  useEffect(() => {
    if (onBoard) { setHeld(true); return }
    const timer = window.setTimeout(() => setHeld(false), 1200)
    return () => clearTimeout(timer)
  }, [onBoard])
  return held
}

/**
 * The left half of the screen while Cly teaches on the board (owner, 22 Dec 2026): the question
 * shrinks to a strip at the top that opens on a click, and the teaching board has the rest. The
 * right half stays Cly's panel, so the transcript is never behind the board.
 */
export function ClyBoardPane({ questionId, questionLabel, children }: { questionId: string; questionLabel: string; children: ReactNode }) {
  const [question, setQuestion] = useState<Question | null>(null)
  const [open, setOpen] = useState(false)
  const [marked, setMarked] = useState<ClyHighlight | null>(null)
  useEffect(() => {
    const abort = new AbortController()
    api<{ questions: Question[] }>('/questions', { signal: abort.signal }).then(result => setQuestion(result.questions.find(item => item.id === questionId) ?? null), () => { /* the strip still names the question */ })
    return () => abort.abort()
  }, [questionId])
  // Words Cly points at in the question are under this pane, so the strip opens and marks them. A
  // layout effect: a highlight already on the board announces itself in an ordinary one.
  useLayoutEffect(() => {
    const show = (event: Event) => { const next = (event as CustomEvent<ClyHighlight>).detail ?? null; setMarked(next); if (next) setOpen(true) }
    window.addEventListener(CLY_HIGHLIGHT_EVENT, show)
    return () => window.removeEventListener(CLY_HIGHLIGHT_EVENT, show)
  }, [])
  const quote = (target: ClyHighlight['target'], option?: string) => marked?.target === target && (target !== 'option' || marked.option === option) ? marked.quote : undefined
  return createPortal(<section aria-label="Question and teaching board" data-cly-board-pane style={{ boxShadow: 'var(--shadow-sm)' }}
    className="fixed left-0 top-8 bottom-8 z-50 flex w-1/2 flex-col overflow-hidden rounded-r-2xl bg-paper animate-in fade-in duration-300 motion-reduce:animate-none">
    <div className={cn('flex min-h-0 shrink-0 flex-col border-b border-line bg-paper-2', open && 'max-h-[45%]')}>
      <button type="button" aria-expanded={open} disabled={!question} onClick={() => setOpen(value => !value)} className="flex w-full items-center justify-between gap-3 px-4 pt-2.5 text-left text-xs font-semibold text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo">
        <span>{questionLabel}</span>
        {question ? <span className="flex shrink-0 items-center gap-1 text-indigo">{open ? 'Minimise' : 'Show full question'}<ChevronDown aria-hidden="true" className={cn('size-3.5', open && 'rotate-180')} /></span> : null}
      </button>
      <div className={cn('px-4 pb-2.5 pt-1 text-sm', open ? 'min-h-0 space-y-3 overflow-y-auto overscroll-contain' : 'max-h-14 overflow-hidden')}>
        {question && open && question.context ? <ClyMarkdown content={question.context} mark={quote('passage')} /> : null}
        {question ? <ClyMarkdown content={question.stem.split(FOR_CLY)[0]!} mark={quote('question')} /> : null}
        {question && open && question.options?.length ? <ol aria-label="Options" className="space-y-1.5">{question.options.map(option => <li key={option.label} className="flex gap-2"><span className="font-semibold">{option.label}.</span><ClyMarkdown content={option.text} className="min-w-0 flex-1" mark={quote('option', option.label)} /></li>)}</ol> : null}
      </div>
    </div>
    {children}
  </section>, document.body)
}
