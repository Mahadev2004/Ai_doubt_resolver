import 'server-only'

// These exact loaders exist in the original Cly export. Their transitive
// auth, database and content-bank implementation lives in the full website.
import { getQaSubtopicForTrack } from '@/lib/qa-content-catalog'
import { normalizeQaTrack } from '@/lib/qa-tracks'
import { openAiCompanionConversation, resolveQaAiCompanionContext } from '@/lib/ai-companion/server'
import { resolveCatAiCompanionContext } from '@/lib/ai-companion/cat-context'
import { buildAiCompanionProviderEvidencePacket } from '@/lib/ai-companion/evidence-packet'
import { aiCompanionModeSeesAnswer, resolveAiCompanionTurnMode } from '@/lib/ai-companion/modes'
import { createClyBridgeResolver } from './question-bridge'
import { resolveAdditionalClySiteNotes } from './site-note-source'
import { createQuestionMaterialLoader } from './website-question-materials'

export { parseQuestionRequest } from './question-bridge'
export type { ClyBridgeQuestion, ClyQuestionRequest } from './question-bridge'
type HostUser = Parameters<typeof openAiCompanionConversation>[0]['user']

/** Reads the actual site's current authorized question and teaching material. */
export const resolveClyBridgeQuestion = createClyBridgeResolver<HostUser>({
  authorize: (user, request) => openAiCompanionConversation({ user, request }),
  async resolveQuestion(user, request) {
    const context = request.domain === 'QA'
      ? await resolveQaAiCompanionContext({ userId: user.id, request })
      : await resolveCatAiCompanionContext({ userId: user.id, mockId: request.mockId, questionNumber: request.questionNumber })
    if (!context || context.phase === 'UNAVAILABLE') return null
    const turnMode = resolveAiCompanionTurnMode({
      domain: context.domain, phase: context.phase, intent: 'ASK',
      hasAnswerKey: Boolean(context.answerKey), missIsFinal: context.domain === 'QA' ? context.missIsFinal : false,
    })
    return {
      domain: context.domain, section: context.domain === 'CAT' ? context.section : 'QA',
      phase: context.phase, contentUnitId: context.contentUnitId, contentFingerprint: context.contentFingerprint,
      attemptId: context.attemptId, topic: context.label?.subtopic || context.label?.topic || 'Quantitative Ability',
      mode: aiCompanionModeSeesAnswer(turnMode) ? 'explain' : 'hint',
      evidence: buildAiCompanionProviderEvidencePacket(context, turnMode),
    }
  },
  loadQuestionMaterials: createQuestionMaterialLoader(async request => {
    const topic = await getQaSubtopicForTrack(normalizeQaTrack(request.track), request.topicSlug)
    return topic?.questions[request.questionIndex] ?? null
  }),
  resolveSiteNotes: resolveAdditionalClySiteNotes,
  requireSiteNotes: process.env.CLY_REQUIRE_SITE_NOTES === 'true',
})
