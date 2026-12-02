import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { normalizeQuestion } from './auth.mjs'

/** Local test references; site mode continues to use only signed host context. */
export function loadDemoCurriculum(root) {
  // The website integration build ships without the local test question packs.
  // Site mode never calls this; local mode then simply starts with no bank.
  if (!existsSync(resolve(root, 'data/tutor15_questions.json')) || !existsSync(resolve(root, 'data/papers/cat2025-slot1-full.json'))) {
    return { questions: [], banks: [], sources: new Map() }
  }
  const original = JSON.parse(readFileSync(resolve(root, 'data/tutor15_questions.json'), 'utf8'))
  const paper = JSON.parse(readFileSync(resolve(root, 'data/papers/cat2025-slot1-full.json'), 'utf8'))
  if (!Array.isArray(original.questions) || original.questions.length !== 15
    || paper.id !== 'cat2025-slot1-full' || !Array.isArray(paper.questions) || paper.questions.length !== 68) {
    throw new Error('The local question packs are incomplete. Restore the versioned data files.')
  }
  const questions = [
    ...original.questions.map(question => normalizeQuestion({ ...question, bank_id: 'tutor15', section: 'QA' })),
    ...paper.questions.map(question => normalizeQuestion({ ...question, bank_id: paper.id, source_document_id: paper.id })),
  ]
  if (new Set(questions.map(question => question.id)).size !== questions.length) throw new Error('Duplicate question identifiers in the local packs.')
  const banks = [
    { id: 'tutor15', title: 'Original 15-question trial', description: 'Your existing QA practice set and saved progress.', sections: ['QA'] },
    { id: paper.id, title: 'CAT 2025 Slot I — full paper', description: 'Uploaded paper with passages, data sets and its supplied answer key.', sections: ['VARC', 'DILR', 'QA'], sourceDocumentId: paper.id, sourcePageCount: 30 },
  ].map(bank => {
    const entries = questions.filter(question => question.bankId === bank.id)
    return { ...bank, questionCount: entries.length, reviewNeeded: entries.filter(question => question.referenceStatus === 'needs_review').length }
  })
  return { questions, banks, sources: new Map([[paper.id, resolve(root, 'data/papers/CAT_2025_Slot_I_Full_Paper.pdf')]]) }
}
