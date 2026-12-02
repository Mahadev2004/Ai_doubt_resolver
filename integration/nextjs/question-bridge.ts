import { createHash } from 'node:crypto'
import { combineTeachingMaterials, loadCheckedSiteNotes, type ClyMaterialsStatus, type ClySiteNoteResolver, type ClyTeachingMaterial } from './site-materials'

export type ClyQuestionRequest =
  | { domain: 'QA'; track: string; topicSlug: string; questionIndex: number }
  | { domain: 'CAT'; mockId: string; questionNumber: number }
export type ClyBridgeQuestion = {
  id: string; topic: string; stem: string; mode: 'hint' | 'explain'
  /** Reauthorize this locator before resuming from the dashboard. It grants no access by itself. */
  resumeRequest: ClyQuestionRequest
  answer?: string; solution_steps?: string[]
  teaching_materials: ClyTeachingMaterial[]
  /** Availability of additional site notes, separate from the question's authored hints/solution. */
  materials_status: ClyMaterialsStatus
}
export type ClyResolvedQuestion = {
  domain: 'QA' | 'CAT'; section?: 'QA' | 'VARC' | 'DILR'; phase: string
  contentUnitId: string; contentFingerprint: string; attemptId: string; topic: string; mode: 'hint' | 'explain'
  evidence: {
    prompt: string; options: Array<{ key: string; text: string }>
    passage?: string; caselet?: string; directions?: string; firstHint?: string; figureAssetPath?: string
    learnerAnswer?: string; verdict?: string; canonicalAnswer?: string; solution?: string; optionExplanations?: Record<string, string>
  }
}

/** Browser input is a locator, never teaching material, identity or an answer key. */
export function parseQuestionRequest(value: unknown): ClyQuestionRequest | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const object = value as Record<string, unknown>
  const short = (text: unknown, max: number): text is string => typeof text === 'string' && text.length > 0 && text.length <= max && !/[\u0000-\u001f\u007f]/.test(text)
  if (object.domain === 'QA' && short(object.track, 64) && short(object.topicSlug, 128)
    && Number.isInteger(object.questionIndex) && Number(object.questionIndex) >= 0 && Number(object.questionIndex) <= 10_000) {
    return { domain: 'QA', track: object.track, topicSlug: object.topicSlug, questionIndex: Number(object.questionIndex) }
  }
  if (object.domain === 'CAT' && short(object.mockId, 128)
    && Number.isInteger(object.questionNumber) && Number(object.questionNumber) >= 1 && Number(object.questionNumber) <= 100) {
    return { domain: 'CAT', mockId: object.mockId, questionNumber: Number(object.questionNumber) }
  }
  return null
}

function checkedText(value: string, maximum: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > maximum) throw new Error('This question needs a larger reviewed adapter.')
  return value
}
export type ClyBridgeDependencies<User extends { id: string }> = {
  authorize(user: User, request: ClyQuestionRequest): Promise<unknown>
  resolveQuestion(user: User, request: ClyQuestionRequest): Promise<ClyResolvedQuestion | null>
  loadQuestionMaterials?(user: User, request: ClyQuestionRequest, question: ClyResolvedQuestion): Promise<ClyTeachingMaterial[]>
  resolveSiteNotes?: ClySiteNoteResolver
  requireSiteNotes?: boolean
}

/** Runtime-tested core; the host binding supplies real authenticated content loaders. */
export function createClyBridgeResolver<User extends { id: string }>(dependencies: ClyBridgeDependencies<User>) {
  return async function resolve(user: User, input: ClyQuestionRequest): Promise<ClyBridgeQuestion> {
    if (!user?.id) throw new Error('Login required.')
    const request = parseQuestionRequest(input)
    if (!request) throw new Error('Invalid question locator.')
    await dependencies.authorize(user, request)
    const source = await dependencies.resolveQuestion(user, request)
    if (!source || source.phase === 'UNAVAILABLE' || source.domain !== request.domain) throw new Error('This question is unavailable.')
    if (source.domain === 'CAT' && (source.section !== 'QA' || source.phase !== 'REVIEW')) throw new Error('This adapter supports submitted CAT Quantitative Ability review.')
    if (source.mode !== 'hint' && source.mode !== 'explain') throw new Error('Invalid host answer-access mode.')
    const { evidence, mode } = source
    if (evidence.figureAssetPath) throw new Error('This figure question needs a reviewed text description or image adapter.')
    const questionMaterials = await dependencies.loadQuestionMaterials?.(user, request, source) ?? []
    const notes = await loadCheckedSiteNotes(dependencies.resolveSiteNotes, {
      userId: user.id, request, contentUnitId: source.contentUnitId,
      contentFingerprint: source.contentFingerprint, topic: source.topic, mode,
    }, { required: dependencies.requireSiteNotes })
    const materials = combineTeachingMaterials(questionMaterials, notes.materials, mode)
    const lines = [evidence.prompt]
    if (evidence.options.length) lines.push('Options:\n' + evidence.options.map((option) => `${option.key}. ${option.text}`).join('\n'))
    if (evidence.passage) lines.push(`Passage:\n${evidence.passage}`)
    if (evidence.caselet) lines.push(`Caselet:\n${evidence.caselet}`)
    if (evidence.directions) lines.push(`Directions:\n${evidence.directions}`)
    if (evidence.firstHint) lines.push(`Authored hint:\n${evidence.firstHint}`)
    if (evidence.learnerAnswer) lines.push(`Student's recorded answer:\n${evidence.learnerAnswer}`)
    if (evidence.verdict) lines.push(`Server-checked verdict: ${evidence.verdict}.`)
    const question: ClyBridgeQuestion = {
      id: 'site-' + createHash('sha256').update(JSON.stringify([
        source.contentUnitId, source.attemptId, source.contentFingerprint, mode, materials, notes.status,
      ])).digest('hex').slice(0, 40),
      topic: checkedText(source.topic, 160), stem: checkedText(lines.join('\n\n'), 12_000),
      mode, resumeRequest: request, teaching_materials: materials, materials_status: notes.status,
    }
    if (mode === 'explain') {
      if (evidence.canonicalAnswer) question.answer = checkedText(evidence.canonicalAnswer, 2_000)
      if (evidence.solution) {
        const paragraphs = evidence.solution.split(/\n\s*\n/).filter(Boolean)
        if (paragraphs.length > 24 || paragraphs.some((paragraph) => paragraph.length > 2_000)) throw new Error('This solution needs reviewed step segmentation before integration.')
        question.solution_steps = paragraphs
      }
    }
    return question
  }
}
