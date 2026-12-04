/**
 * Automatic tone (Cly 1.11.0). Cly keeps one voice for the whole solution and changes only its
 * demeanour, from how long the learner has been working on the current question:
 *
 *   under 5 minutes   soft      (gentle, patient)
 *   5 to 15 minutes   moderate  (balanced, concise)
 *   over 15 minutes   strict    (focused, direct; never harsh)
 *
 * "Working on it" is measured from the learner's own messages on this question, in text or voice,
 * across all its chats. Messages more than STREAK_GAP_MINUTES apart start a fresh attempt, so a
 * learner who comes back to a question later starts soft again.
 */
export const TONE_STEPS = Object.freeze({ moderateAfterMinutes: 5, strictAfterMinutes: 15, streakGapMinutes: 30 })
const MINUTE = 60_000

/** Minutes since the start of the current attempt on a question; 0 when there is none. */
export function minutesOnQuestion(times, now = Date.now()) {
  const sorted = [...(Array.isArray(times) ? times : [])].filter(Number.isFinite).sort((a, b) => b - a)
  const gap = TONE_STEPS.streakGapMinutes * MINUTE
  if (!sorted.length || now - sorted[0] > gap) return 0
  let start = sorted[0]
  for (const time of sorted.slice(1)) {
    if (start - time > gap) break
    start = time
  }
  return Math.max(0, (now - start) / MINUTE)
}

export function toneForMinutes(minutes) {
  if (minutes > TONE_STEPS.strictAfterMinutes) return 'strict'
  if (minutes >= TONE_STEPS.moderateAfterMinutes) return 'moderate'
  return 'soft'
}

/** When the learner wrote on this question (text or voice, in any of its chats) in recent hours. */
export function learnerMessageTimes(store, userId, questionId, since) {
  const times = []
  for (const chat of store.listConversations(userId, questionId)) {
    // A chat untouched since `since` cannot hold a message of the current attempt.
    if (Date.parse(chat.updatedAt ?? chat.createdAt) < since) continue
    for (const message of store.listMessages(userId, chat.id)) {
      const at = Date.parse(message.createdAt)
      if (message.role === 'USER' && at >= since) times.push(at)
    }
  }
  return times
}

/** The tone for one learner on one question, from when they wrote on it. */
export function questionTone(store, userId, questionId, now = Date.now()) {
  // Only the last few hours can matter: an older message is always outside the current attempt.
  const minutes = minutesOnQuestion(learnerMessageTimes(store, userId, questionId, now - 6 * 60 * MINUTE), now)
  return { style: toneForMinutes(minutes), minutes: Math.floor(minutes) }
}

/** Browser activity is a presentation hint only; never use it for access, billing or progress. */
export const MAX_ACTIVE_SECONDS = 6 * 60 * 60
export function validActiveSeconds(value) { return Number.isSafeInteger(value) && value >= 0 && value <= MAX_ACTIVE_SECONDS }
export function toneForActiveSeconds(seconds) { return toneForMinutes(seconds / 60) }
export function resolveQuestionTone(store, userId, questionId, seconds) {
  return validActiveSeconds(seconds) ? { style: toneForActiveSeconds(seconds), minutes: Math.floor(seconds / 60) } : questionTone(store, userId, questionId)
}
