import { createHash } from 'node:crypto'
import type { ClyQuestionRequest, ClyResolvedQuestion } from './question-bridge'
import type { ClyTeachingMaterial } from './site-materials'

/** Authored fields exposed by the original Clymber QA catalogue. */
export type ClyQaMaterialQuestion = {
  prompt: string
  options: Array<{ key: string; text: string }> | null
  canonicalAnswer?: string | null
  hint1?: string | null
  hint2?: string | null
  hint3?: string | null
  figureAssetPath?: string | null
}
export type ClyQaMaterialReader = (request: Extract<ClyQuestionRequest, { domain: 'QA' }>) => Promise<ClyQaMaterialQuestion | null>

function authoredMaterial(contentUnitId: string, suffix: string, title: string, content: string, access: 'hint' | 'explain'): ClyTeachingMaterial {
  return { id: `clymber-${createHash('sha256').update(`${contentUnitId}:${suffix}`).digest('hex').slice(0, 40)}`, title, content, access }
}

/** Called by the bridge only after the host authorizes this learner/question. */
export function createQuestionMaterialLoader(readQaQuestion: ClyQaMaterialReader) {
  return async function loadQuestionMaterials(_user: { id: string }, request: ClyQuestionRequest, source: ClyResolvedQuestion): Promise<ClyTeachingMaterial[]> {
    const materials: ClyTeachingMaterial[] = []
    if (source.mode === 'hint') {
      // The host evidence packet has already enforced first-hint access.
      if (source.evidence.firstHint) materials.push(authoredMaterial(source.contentUnitId, 'hint1', 'Clymber authored first hint', source.evidence.firstHint, 'hint'))
      return materials
    }
    if (request.domain === 'QA') {
      const question = await readQaQuestion(request)
      if (!question) throw new Error('The website question material is no longer available.')
      // Verify against the original host fingerprint before reading extra hints.
      const fingerprint = createHash('sha256').update(JSON.stringify({
        prompt: question.prompt, options: question.options, canonicalAnswer: question.canonicalAnswer,
        hint1: question.hint1, hint2: question.hint2, hint3: question.hint3, figureAssetPath: question.figureAssetPath,
      })).digest('hex')
      if (fingerprint !== source.contentFingerprint) throw new Error('The website question changed. Reopen Cly on this question.')
      if (question.hint1?.trim()) materials.push(authoredMaterial(source.contentUnitId, 'hint1', 'Clymber authored first hint', question.hint1, 'explain'))
      if (question.hint2?.trim()) materials.push(authoredMaterial(source.contentUnitId, 'hint2', 'Clymber authored worked hint', question.hint2, 'explain'))
      // hint3 is already supplied as the host's authorized solution_steps.
    }
    const options = source.evidence.optionExplanations
    if (options) {
      for (const option of source.evidence.options) {
        const content = options[option.key]
        if (content?.trim()) materials.push(authoredMaterial(source.contentUnitId, `option-${option.key}`, `Clymber explanation for option ${option.key}`, content, 'explain'))
      }
    }
    return materials
  }
}
