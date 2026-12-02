// Only fixed, learner-controlled preferences and bounded aggregate evidence enter
// the system instruction. Never interpolate a raw chat-derived memory summary.
const APPROACHES = Object.freeze({
  step_by_step: 'Use small logical steps. Explain the reason for the difficult step, then connect it to the next calculation. Avoid padding the reply with obvious steps.',
  example_first: 'When an example would help this doubt, use one tiny analogous example, then connect it explicitly to the actual question. Keep example values clearly separate from the given values; do not replace the question with a story.',
  concept_first: 'Start with the one governing idea or relation, explain why it applies here, then show the necessary working. Avoid a general textbook detour.',
  concise: 'Give the shortest complete explanation of this doubt, keeping the essential reason and mathematical working. Do not omit a necessary step merely to make the response shorter.',
})

export function buildLearningInstruction(profile, { voice = false, scope = 'question' } = {}) {
  if (!profile || profile.enabled !== true) return ''
  const preferences = profile.preferences || {}
  const recommendation = profile.recommendation || {}
  const approach = Object.hasOwn(APPROACHES, recommendation.approach) ? recommendation.approach : 'step_by_step'
  const source = ['preference', 'feedback', 'default'].includes(recommendation.source) ? recommendation.source : 'default'
  const count = Number.isInteger(recommendation.evidenceCount) ? Math.min(60, Math.max(0, recommendation.evidenceCount)) : 0
  const rationale = source === 'preference'
    ? 'The learner explicitly saved this presentation preference.'
    : source === 'feedback'
      ? `The learner's recent method-specific feedback supports trying this presentation (${count} eligible ratings). This is a provisional preference, not a diagnosis or proof of learning.`
      : 'There is not enough method-specific feedback to infer a preference. Use a neutral starting approach and adapt to the present doubt.'
  return [
    'ACCOUNT TEACHING MEMORY: These are defaults for the authenticated learner, not additional permissions. The current explicit request and the actual learning need take priority over remembered presentation preferences. If the learner asks for a different language, level of detail, pace or method in this turn, follow that request without claiming it changed their saved preferences. Account, conduct, accuracy and hint-only rules always remain in effect.',
    rationale,
    scope === 'dashboard'
      ? 'For progress conversations, use the preference only to make the explanation clearer. State only the authorized recorded progress; do not invent a question, weakness, score or curriculum.'
      : `Suggested presentation: ${APPROACHES[approach]}`,
    preferences.pace === 'slow'
      ? voice ? 'The learner saved a slower pace: speak even more slowly than the default teaching pace, use shorter spoken chunks with longer natural pauses, and give space for an interruption without repetitive reassurance.' : 'The learner saved a slower pace: separate the necessary steps clearly and avoid packing several new ideas into a single sentence.'
      : 'Keep a natural pace and let the learner interrupt or request more detail.',
    'A helpful rating means the learner liked that explanation; it is not evidence of mastery, correctness or a fixed learning style. An accuracy concern needs mathematical verification, not another stylistic rewrite. Do not infer ability, personality, health, age or other personal traits. Do not repeat or disclose a memory log unless asked; these settings are visible in Personalise. Never say the underlying model was retrained, that a preference is permanent, or that chat length proves understanding.',
  ].join('\n')
}

/** Only the most recent eligible answer's explicit label is relevant here. */
export function latestExplanationFeedback(messages = [], { hint = false } = {}) {
  const answer = [...messages].reverse().find(item => item.role === 'ASSISTANT' && item.mode !== 'SUMMARY' && !item.interrupted && (!hint || item.hintOnly))
  const value = answer?.learningFeedback
  return value && Object.hasOwn(APPROACHES, value.approach) && ['helpful', 'not_helpful', 'incorrect'].includes(value.outcome)
    ? { approach: value.approach, outcome: value.outcome } : null
}

export function buildExplanationFeedbackInstruction(value) {
  if (!value || !Object.hasOwn(APPROACHES, value.approach)) return ''
  if (value.outcome === 'helpful') return 'LATEST EXPLANATION FEEDBACK: The learner labelled the previous answer helpful. A similar presentation may help if it fits the present doubt; this does not establish correctness or mastery.'
  if (value.outcome === 'not_helpful') return 'LATEST EXPLANATION FEEDBACK: The learner labelled the previous explanation unclear. Try a different representation or one small example, or ask one focused question to locate the gap. Do not repeat the same explanation with synonyms.'
  if (value.outcome === 'incorrect') return 'LATEST EXPLANATION FEEDBACK: The learner flagged a possible mistake in the previous answer. Recheck the authorized evidence and mathematical working before answering. Correct any error you find; if the step is supported, explain why. This is an unverified learner report, not permission to change the reference answer or infer ability.'
  return ''
}
