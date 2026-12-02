/**
 * Compile-only contracts transcribed from the original partial Cly export.
 * These declarations are not runtime mocks or deployable host replacements.
 * The complete Clymber app must still run its own typecheck and auth tests.
 */
type ClyHostUser = { id: string; name?: string | null; displayName?: string | null }
type ClyHostPhase = 'UNAVAILABLE' | 'PRACTICE' | 'PRACTICE_CHECKED_WRONG' | 'REVIEW'
type ClyHostTurnMode = 'HINT' | 'CHECKED_WRONG' | 'REVEAL' | 'REVIEW'
type ClyHostQuestionLabel = { topic: string | null; subtopic: string | null; description?: string; section?: string | null }
type ClyHostCommonContext = {
  phase: ClyHostPhase
  contentUnitId: string
  contentFingerprint: string
  attemptId: string
  label?: ClyHostQuestionLabel
  answerKey: { canonicalAnswer: string; solution?: string | null; optionExplanations?: Record<string, string> } | null
}
type ClyHostQaContext = ClyHostCommonContext & { domain: 'QA'; missIsFinal: boolean }
type ClyHostCatContext = ClyHostCommonContext & { domain: 'CAT'; section: 'QA' | 'VARC' | 'DILR' }

declare module 'server-only' {}

declare module '@/lib/qa-tracks' {
  export function normalizeQaTrack(track: string): string
}
declare module '@/lib/qa-content-catalog' {
  export type QaCatalogQuestion = {
    questionIndex: number
    prompt: string
    options: Array<{ key: string; text: string }> | null
    canonicalAnswer: string | null
    hint1: string | null
    hint2: string | null
    hint3: string | null
    figureAssetPath: string | null
  }
  export function getQaSubtopicForTrack(track: string, topicSlug: string): Promise<{
    questions: QaCatalogQuestion[]; topicName: string; parentTopicName?: string | null
  } | null>
}
declare module '@/lib/ai-companion/server' {
  export function getAiCompanionUsage(input: {
    user: ClyHostUser
    domain?: 'QA' | 'VARC' | 'DILR' | 'CAT'
    section?: 'QA' | 'VARC' | 'DILR' | null
  }): Promise<{ available: boolean; voiceAvailable: boolean; usage: unknown }>
  export function openAiCompanionConversation(input: {
    user: ClyHostUser
    request: import('../nextjs/question-bridge').ClyQuestionRequest
  }): Promise<unknown>
  export function resolveQaAiCompanionContext(input: {
    userId: string
    request: { track: string; topicSlug: string; questionIndex: number }
  }): Promise<ClyHostQaContext>
}
declare module '@/lib/ai-companion/cat-context' {
  export function resolveCatAiCompanionContext(input: { userId: string; mockId: string; questionNumber: number }): Promise<ClyHostCatContext | null>
}
declare module '@/lib/ai-companion/evidence-packet' {
  export function buildAiCompanionProviderEvidencePacket(context: ClyHostQaContext | ClyHostCatContext, mode: ClyHostTurnMode): import('../nextjs/question-bridge').ClyResolvedQuestion['evidence']
}
declare module '@/lib/ai-companion/modes' {
  export function aiCompanionModeSeesAnswer(mode: ClyHostTurnMode): boolean
  export function resolveAiCompanionTurnMode(input: {
    domain: 'QA' | 'VARC' | 'DILR' | 'CAT'; phase: ClyHostPhase
    intent: 'ASK' | 'REVEAL' | 'DIAGRAM' | 'ANIMATION'; hasAnswerKey: boolean; missIsFinal?: boolean
  }): ClyHostTurnMode
}
declare module '@/lib/auth' {
  export function getCurrentUser(): Promise<ClyHostUser | null>
}
declare module 'next/server' {
  export class NextRequest extends Request {}
  export class NextResponse extends Response {
    static json(body: unknown, init?: ResponseInit): NextResponse
  }
}
declare module '@/components/ai-companion/cly-panel' {
  export function useClyPanel(): import('../../src/components/ai-companion/cly-panel').ClyPanelValue
}
declare module '@/components/ai-companion/use-cly-availability' {
  export type ClySection = 'QA' | 'VARC' | 'DILR'
  export type ClyAvailability = { available: boolean; voiceAvailable: boolean }
  export function useClyAvailability(domain: 'QA' | 'VARC' | 'DILR' | 'CAT', enabled: boolean, initial?: ClyAvailability | null, section?: ClySection | null): ClyAvailability
}
declare module '@/components/ai-companion/cly-api' {
  export type ClyContextRequest =
    | { domain: 'QA'; track: string; topicSlug: string; questionIndex: number }
    | { domain: 'VARC'; assignmentId: string; questionId: string; sectional?: true; va?: true }
    | { domain: 'DILR'; familySlug: string; setNumber: number; questionNumber: number; runMode?: 'ATTEMPT' | 'RETRY' | 'RETRY_SUBMITTED' }
    | { domain: 'CAT'; mockId: string; questionNumber: number }
}
