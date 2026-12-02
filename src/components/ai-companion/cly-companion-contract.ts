import type { Dispatch, SetStateAction } from 'react'

/** Structural match for the deployed site's Ask Cly selection handoff. */
export type ClySelection = {
  sourceField: 'QUESTION_PROMPT' | 'QUESTION_OPTION' | 'PASSAGE' | 'CASELET' | 'DIRECTIONS' | 'REVIEW_EXPLANATION'
  sourceId?: string
  startOffset: number
  endOffset: number
  quote: string
}

export type ClyCompanionHandle = {
  open: boolean
  setOpen: Dispatch<SetStateAction<boolean>>
  selection: ClySelection | null
  setSelection: Dispatch<SetStateAction<ClySelection | null>>
  askAboutSelection: (selection: ClySelection) => void
}

export const CLY_SELECTION_PROMPT = 'Explain the selected text in simple words.'

/** A selection is learner input, never an authoritative answer or permission. */
export function selectedQuestionMessage(message: string, selection: ClySelection | null): string {
  const text = message.trim()
  if (!text) throw new Error('Write a question for Cly first.')
  const quote = selection?.quote.trim()
  if (quote && quote.length > 600) throw new Error('Select a shorter part of the question, up to 600 characters.')
  const result = quote ? `${text}\n\nSelected text from the learner:\n${quote}` : text
  if (result.length > 2000) throw new Error('Shorten your message or selected text before sending it to Cly.')
  return result
}
