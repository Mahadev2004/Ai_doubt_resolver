import type { MathSnippet } from './math-types'
export type Provider = 'gemini' | 'mock'
export type TeachingStyle = 'strict' | 'moderate' | 'soft'
export type TeachingStylePreset = { id: TeachingStyle; label: string; voice: string; description: string }
export const TEACHING_STYLE_PRESETS: readonly TeachingStylePreset[] = Object.freeze([
  { id: 'strict', label: 'Strict', voice: 'Kore', description: 'Focused, direct coaching with clear checkpoints.' },
  { id: 'moderate', label: 'Moderate', voice: 'Charon', description: 'Balanced, concise explanations and natural follow-ups.' },
  { id: 'soft', label: 'Soft', voice: 'Achernar', description: 'Gentle, patient explanations with a calm delivery.' },
])
export type ExplanationApproach = 'step_by_step' | 'example_first' | 'concept_first' | 'concise'
export const EXPLANATION_APPROACHES: readonly { id: ExplanationApproach; label: string }[] = Object.freeze([
  { id: 'step_by_step', label: 'Small steps' },
  { id: 'example_first', label: 'Example first' },
  { id: 'concept_first', label: 'Concept first' },
  { id: 'concise', label: 'Concise explanation' },
])
export type LearningFeedback = { approach: ExplanationApproach; outcome: 'helpful' | 'not_helpful' | 'incorrect' }
export type LearningPreferences = {
  approach: 'auto' | ExplanationApproach
  language: 'auto' | 'en' | 'hi'
  pace: 'normal' | 'slow'
  teachingStyle: 'auto' | TeachingStyle
  voice: string
}
export type LearningProfile = {
  enabled: boolean
  preferences: LearningPreferences
  recommendation: { approach: ExplanationApproach; source: 'default' | 'feedback' | 'preference'; evidenceCount: number }
  evidence: { ratedReplies: number; helpful: number; notHelpful: number; incorrect: number; approaches: Array<{ approach: ExplanationApproach; helpful: number; notHelpful: number }>; scope: 'account' | 'topic' }
  updatedAt: string | null
}
export type Health = { ok: boolean; version: string; mode: 'demo' | 'site'; provider: Provider; keyConfigured: boolean; textModel: string; liveModel: string; voices: string[]; voiceName: string; teachingStyle?: TeachingStyle; teachingStyles?: TeachingStylePreset[] }
export type Session = { authenticated: boolean; mode: 'demo' | 'site'; provider: Provider; profile?: { id: string; displayName: string } }
export type PaperSection = 'QA' | 'VARC' | 'DILR'
export type TestBank = { id: string; title: string; description: string; sections: PaperSection[]; questionCount: number; reviewNeeded: number; sourceDocumentId?: string; sourcePageCount?: number }
export type Question = {
  id: string; topic: string; stem: string; displayNumber?: number; slot?: number
  mode?: 'hint' | 'explain'
  bankId?: string; section?: PaperSection; questionType?: 'MCQ' | 'TITA'
  context?: string; contextTitle?: string; options?: Array<{ label: string; text: string }>
  sourceDocumentId?: string; sourcePages?: number[]; referenceStatus?: 'reviewed' | 'key_only' | 'needs_review'
}
export type Message = { id: string; role: 'USER' | 'ASSISTANT'; contentMarkdown: string; mode: 'TEXT' | 'VOICE' | 'SUMMARY'; createdAt: string; interrupted?: boolean; math?: MathSnippet[]; feedback?: 'up' | 'down' | null; learningFeedback?: LearningFeedback | null }
export type ProgressStatus = 'not_started' | 'in_progress' | 'understood' | 'needs_review'
export type Progress = { totalQuestions: number; discussed: number; understood: number; needsReview: number; doubtsAsked: number; items: Array<{ questionId: string; topic: string; status: ProgressStatus; doubtsAsked: number; lastActivityAt: string | null }>; summary: string }
export type DashboardResumeTarget = { kind: 'demo'; questionId: string } | { kind: 'site'; request: { domain: 'QA'; track: string; topicSlug: string; questionIndex: number } | { domain: 'CAT'; mockId: string; questionNumber: number } }
export type DashboardOverview = {
  kind: 'dashboard'; greeting: string; summary: string; source: 'site_and_tutor' | 'tutor_only'
  siteProgress: { status: 'not_configured' } | { status: 'included'; asOf: string; coverage: 'whole_site' | 'partial'; scopeLabel: string; questionsAttempted?: number; questionsCorrect?: number; mocksCompleted?: number; studyMinutes?: number; latestMock?: { label: string; score: number; maxScore: number }; focusTopics?: string[] }
  tutorProgress: Progress
  lastDoubt: null | { topic: string; label: string; lastActivityAt: string; status: ProgressStatus; interrupted: boolean; resume: DashboardResumeTarget | null }
}
export type ConversationResult = { conversation: { id: string; questionId: string | null; kind?: 'question' | 'dashboard' }; messages: Message[]; progress: Progress; overview?: DashboardOverview; retryableMessageId?: string | null }
export type PastConversation = { id: string; questionId: string | null; kind?: 'question' | 'dashboard'; createdAt: string; updatedAt: string; preview: string; messageCount: number }
export type QuestionUsage = { scope: 'question'; questionId: string; conversations: number; learnerMessages: number; tutorMessages: number; textReplies: number; voiceReplies: number }
export type DashboardUsage = Omit<QuestionUsage, 'scope' | 'questionId'> & { scope: 'dashboard' }
export class ClyApiError extends Error {
  code: string
  status: number
  constructor(message: string, code = 'REQUEST_FAILED', status = 0) {
    super(message)
    this.name = 'ClyApiError'
    this.code = code
    this.status = status
  }
}
export async function api<T>(path: string, options: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  const response = await fetch(`/api/cly${path}`, {
    method: options.method ?? 'GET', credentials: 'same-origin', signal: options.signal,
    headers: options.body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  })
  const data = await response.json().catch(() => null) as Record<string, unknown> | null
  if (!response.ok) {
    const detail = data?.error && typeof data.error === 'object' ? data.error as Record<string, unknown> : data
    throw new ClyApiError(typeof detail?.message === 'string' ? detail.message : typeof data?.error === 'string' ? data.error : 'Cly could not complete that request. Please try again.', typeof detail?.code === 'string' ? detail.code : 'REQUEST_FAILED', response.status)
  }
  if (!data) throw new ClyApiError('Cly returned an unreadable response. Please try again.', 'INVALID_RESPONSE')
  return data as T
}
export const errorMessage = (error: unknown): string => error instanceof ClyApiError ? error.message : 'The connection failed. Check that the local Cly server is running, then try again.'
export const newTurnId = (): string => crypto.randomUUID()
