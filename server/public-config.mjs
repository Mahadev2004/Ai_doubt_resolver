import { TEACHING_STYLES } from './teaching-style.mjs'

/** Runtime-neutral constants shared by the Node service and the Cloudflare Worker. */
export const VERSION = '1.17.0'
/**
 * Since 1.13.0 learners choose from three voices. Achernar (soft and calm) is the default;
 * Charon and Puck are the alternatives. A voice saved earlier that is not in this list is
 * ignored, so the learner simply hears the default again.
 */
export const DEFAULT_VOICE = 'Achernar'
export const VOICES = Object.freeze([DEFAULT_VOICE, 'Charon', 'Puck'])

/** The health response. It never contains the API key or any secret. */
export function publicConfig(config) {
  return {
    ok: true, version: VERSION, mode: config.mode, provider: config.provider, keyConfigured: Boolean(config.apiKey),
    textModel: config.textModel, liveModel: config.liveModel, voices: VOICES, voiceName: config.voiceName,
    teachingStyle: config.teachingStyle ?? 'moderate', teachingStyles: TEACHING_STYLES,
    ...(config.publicReview ? { reviewMode: true, geminiConfigured: Boolean(config.apiKey) } : {}),
  }
}
