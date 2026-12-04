import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { TEACHING_STYLES, normalizeTeachingStyle } from './teaching-style.mjs'

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const VERSION = '1.16.1'
export const DEFAULT_VOICE = 'Achernar'
export const VOICES = Object.freeze([DEFAULT_VOICE, 'Charon', 'Kore'])

export function loadLocalEnv(root = ROOT) {
  try {
    const values = parseEnv(readFileSync(resolve(root, '.env'), 'utf8'))
    // Explicit process settings (deployment secrets / --mock) take precedence.
    for (const [key, value] of Object.entries(values)) if (process.env[key] === undefined) process.env[key] = value
  } catch (error) {
    if (error.code !== 'ENOENT') throw new Error('Could not read .env. Check its syntax and permissions.')
  }
}

function integer(value, fallback, min, max, name) {
  if (value === undefined || value === '') return fallback
  if (!/^\d+$/.test(value)) throw new Error(`${name} must be an integer.`)
  const result = Number(value)
  if (result < min || result > max) throw new Error(`${name} is outside the supported range.`)
  return result
}

export function loadConfig(env = process.env, root = ROOT) {
  const mode = env.CLY_MODE || 'demo'
  const provider = env.CLY_PROVIDER || 'gemini'
  if (!['demo', 'site'].includes(mode)) throw new Error('CLY_MODE must be demo or site.')
  if (!['gemini', 'mock'].includes(provider)) throw new Error('CLY_PROVIDER must be gemini or mock.')
  const port = integer(env.CLY_PORT, 8787, 1, 65535, 'CLY_PORT')
  const host = env.CLY_HOST || '127.0.0.1'
  if (mode === 'demo' && !['127.0.0.1', '::1', 'localhost'].includes(host)) throw new Error('Demo mode must bind to a loopback address.')
  if (!['127.0.0.1', '::1', 'localhost', '0.0.0.0'].includes(host)) throw new Error('CLY_HOST is unsupported.')
  let publicOrigin
  try {
    const url = new URL(env.CLY_PUBLIC_ORIGIN || `http://localhost:${port}`)
    if (url.username || url.password || url.search || url.hash || url.pathname !== '/' || !['http:', 'https:'].includes(url.protocol)) throw new Error()
    publicOrigin = url.origin
    if (mode === 'demo' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw new Error()
    if (mode === 'site' && url.protocol !== 'https:') throw new Error()
  } catch { throw new Error('CLY_PUBLIC_ORIGIN must be a localhost origin in demo mode, or your HTTPS website origin in site mode.') }
  const apiKey = (env.GEMINI_API_KEY || '').trim()
  if (apiKey && (!/^[\x21-\x7e]{10,256}$/.test(apiKey) || /paste|your[_ -]?key|replace/i.test(apiKey))) throw new Error('GEMINI_API_KEY is a placeholder or has an invalid format. Set a Gemini Developer API key on the server.')
  const textModel = env.CLY_TEXT_MODEL || 'gemini-3.5-flash-lite'
  const liveModel = env.CLY_LIVE_MODEL || 'gemini-3.8-live'
  if (!['gemini-3.5-flash-lite', 'gemini-3.8-flash'].includes(textModel)) throw new Error('CLY_TEXT_MODEL must be gemini-3.5-flash-lite or gemini-3.8-flash.')
  if (!['gemini-3.8-live', 'gemini-3.1-flash-live-preview'].includes(liveModel)) throw new Error('CLY_LIVE_MODEL must be gemini-3.8-live or gemini-3.1-flash-live-preview.')
  let teachingStyle
  try { teachingStyle = normalizeTeachingStyle(env.CLY_TEACHING_STYLE || 'moderate') }
  catch { throw new Error('CLY_TEACHING_STYLE must be strict, moderate or soft.') }
  const voiceName = env.CLY_VOICE || DEFAULT_VOICE
  if (!VOICES.includes(voiceName)) throw new Error('CLY_VOICE is not in the supported voice list.')
  const siteSecret = env.CLY_SITE_SECRET || ''
  if (mode === 'site' && (provider !== 'gemini' || siteSecret.length < 32 || !apiKey)) throw new Error('Site mode requires a Gemini key, CLY_PROVIDER=gemini and a CLY_SITE_SECRET of at least 32 characters.')
  const allowedOrigins = new Set([publicOrigin])
  if (mode === 'demo') {
    for (const name of ['localhost', '127.0.0.1', '[::1]']) allowedOrigins.add(`http://${name}:${port}`)
    if (env.CLY_DEV === '1') for (const name of ['localhost', '127.0.0.1']) allowedOrigins.add(`http://${name}:5173`)
    // Exact managed development origin, with mock data and loopback API only.
    if (env.CLY_DEV === '1' && env.CLY_UI_PREVIEW === '1' && provider === 'mock') {
      for (const name of ['localhost', '127.0.0.1', 'terminal.local']) allowedOrigins.add(`http://${name}:4173`)
    }
  }
  return Object.freeze({
    root, mode, provider, port, host, publicOrigin, allowedOrigins, apiKey, textModel, liveModel, voiceName, teachingStyle,
    siteSecret, secureCookie: publicOrigin.startsWith('https://'),
    databasePath: resolve(root, env.CLY_DB_PATH || 'runtime/cly.sqlite'),
    textTimeoutMs: integer(env.CLY_TEXT_TIMEOUT_MS, 60000, 1000, 120000, 'CLY_TEXT_TIMEOUT_MS'),
    voiceIdleMs: (idle => idle && Math.max(30, idle) * 1000)(integer(env.CLY_VOICE_IDLE_SECONDS, 90, 0, 3600, 'CLY_VOICE_IDLE_SECONDS')) || null,
    voiceMaxMs: integer(env.CLY_VOICE_MAX_SECONDS, 0, 0, 28800, 'CLY_VOICE_MAX_SECONDS') * 1000 || null,
  })
}

export function publicConfig(config) {
  return { ok: true, version: VERSION, mode: config.mode, provider: config.provider, keyConfigured: Boolean(config.apiKey), textModel: config.textModel, liveModel: config.liveModel, voices: VOICES, voiceName: config.voiceName, teachingStyle: config.teachingStyle ?? 'moderate', teachingStyles: TEACHING_STYLES }
}
