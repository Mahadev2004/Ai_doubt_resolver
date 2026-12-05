/**
 * Cost settings (Cly 1.17.0), shared by the Node service and the Cloudflare Worker.
 *
 * Voice: the Live API bills the whole session context again on every model turn, so a tool round
 * trip, or audio kept in the context, costs again on every later turn of the session.
 *  - CLY_VOICE_TONE_TOOL=1      the 1.11 per-reply get_teaching_tone call (default off: the tone is
 *                               in the instructions and a change rides on tool responses and typed turns)
 *  - CLY_VOICE_POINT_AT=every   point_at before every sentence (default named: parts Cly says aloud
 *                               light up from the caption, point_at only for parts it does not name)
 *  - CLY_VOICE_CONTEXT_TOKENS   sliding-window trigger (default 32000; 0 = provider default). The
 *                               oldest turns are dropped down to half of it; instructions always stay.
 *  - CLY_VOICE_SILENCE_MS       pause the audio stream after this much gated silence (default 1500, 0 = off)
 * Budget:
 *  - CLY_DAILY_TOKENS           tokens one learner may use per UTC day, text and voice together
 *                               (default 0 = no limit). Voice counts what the provider bills per turn.
 */
export const VOICE_COST_DEFAULTS = Object.freeze({ toneTool: false, pointAt: 'named', triggerTokens: 32000, targetTokens: 16000, silenceHoldMs: 1500 })

function whole(value, fallback, min, max, name) {
  if (value === undefined || value === null || value === '') return fallback
  const number = Number(value)
  if (!Number.isSafeInteger(number) || number < min || number > max) throw new Error(`${name} must be a whole number from ${min} to ${max}.`)
  return number
}

/** The voice cost settings from environment variables. */
export function voiceCostConfig(env = {}) {
  const pointAt = env.CLY_VOICE_POINT_AT === undefined || env.CLY_VOICE_POINT_AT === '' ? VOICE_COST_DEFAULTS.pointAt : env.CLY_VOICE_POINT_AT
  if (!['named', 'every'].includes(pointAt)) throw new Error('CLY_VOICE_POINT_AT must be named or every.')
  const triggerTokens = whole(env.CLY_VOICE_CONTEXT_TOKENS, VOICE_COST_DEFAULTS.triggerTokens, 0, 120000, 'CLY_VOICE_CONTEXT_TOKENS')
  if (triggerTokens && triggerTokens < 8000) throw new Error('CLY_VOICE_CONTEXT_TOKENS must be 0 or at least 8000.')
  return Object.freeze({
    toneTool: env.CLY_VOICE_TONE_TOOL === '1',
    pointAt,
    triggerTokens,
    targetTokens: Math.floor(triggerTokens / 2),
    silenceHoldMs: whole(env.CLY_VOICE_SILENCE_MS, VOICE_COST_DEFAULTS.silenceHoldMs, 0, 10000, 'CLY_VOICE_SILENCE_MS'),
  })
}

/** Tokens one learner may use per UTC day (0 = no limit). */
export function dailyTokenBudget(env = {}) {
  return whole(env.CLY_DAILY_TOKENS, 0, 0, 1e9, 'CLY_DAILY_TOKENS')
}

/** The UTC day a usage record counts towards, as YYYY-MM-DD. */
export const usageDay = (now = Date.now()) => new Date(now).toISOString().slice(0, 10)

/** The section a usage record is counted under, for cost per section (QA, VARC, DILR). */
export function usageSection(question) {
  const section = String(question?.section ?? '').toUpperCase()
  return ['QA', 'VARC', 'DILR'].includes(section) ? section : 'general'
}
