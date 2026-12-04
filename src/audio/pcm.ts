import type { MathSnippet } from '../lib/math-types'

export const MAX_INPUT_BACKLOG = 96 * 1024
/** Microphone chunks (100 ms each) skipped in a row while the upload is backed up before voice stops. */
export const MAX_SKIPPED_CHUNKS = 50
// Bound queued playback to the entire maximum voice session, not a short reply.
export const MAX_AUDIO_AHEAD_SECONDS = 180

export function encodePcm16(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  let value = ''
  for (let i = 0; i < bytes.length; i += 8192) value += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(value)
}

export function decodePcm16(data: unknown, sampleRate: unknown): { samples: Float32Array<ArrayBuffer>; sampleRate: number } {
  if (typeof data !== 'string' || data.length < 4 || data.length > 512_000 || data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw new Error('Invalid voice audio')
  if (typeof sampleRate !== 'number' || !Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 48000) throw new Error('Unsupported voice audio rate')
  const raw = atob(data)
  if (raw.length % 2 !== 0 || raw.length === 0) throw new Error('Invalid voice audio length')
  const samples = new Float32Array(raw.length / 2)
  for (let i = 0; i < samples.length; i++) {
    const value = raw.charCodeAt(i * 2) | (raw.charCodeAt(i * 2 + 1) << 8)
    samples[i] = (value & 0x8000 ? value - 0x10000 : value) / 32768
  }
  return { samples, sampleRate }
}

export function nextPlaybackTime(now: number, queuedUntil: number, duration: number): number {
  const start = Math.max(now, queuedUntil)
  if (!Number.isFinite(duration) || duration <= 0 || start - now + duration > MAX_AUDIO_AHEAD_SECONDS) throw new Error('Voice playback fell behind')
  return start
}

export type Transcript = { id: string; role: 'USER' | 'ASSISTANT'; text: string; final: boolean; interrupted?: boolean; math?: MathSnippet[] }
export function updateTranscript(turns: Transcript[], update: { role: 'USER' | 'ASSISTANT'; text: string; final: boolean; id?: string; interrupted?: boolean; math?: MathSnippet[] }): Transcript[] {
  if (!update.text.trim() && !update.math?.length) return turns
  const byId = update.id ? turns.findIndex(turn => turn.id === update.id) : -1
  let pending = -1
  for (let i = turns.length - 1; i >= 0; i--) if (turns[i]?.role === update.role && !turns[i]?.final) { pending = i; break }
  const index = byId >= 0 ? byId : pending
  const math = update.math ?? (index >= 0 ? turns[index]?.math : undefined)
  const row: Transcript = { ...update, ...(math?.length ? { math } : {}), id: update.id ?? (index >= 0 ? turns[index]!.id : `live-${turns.length}-${update.role}`) }
  return index >= 0 ? turns.map((turn, i) => i === index ? row : turn) : [...turns, row]
}

export function updateMathTranscript(turns: Transcript[], item: MathSnippet): Transcript[] {
  let pending: Transcript | undefined
  for (let index = turns.length - 1; index >= 0; index--) {
    if (turns[index]?.role === 'ASSISTANT' && !turns[index]?.final) { pending = turns[index]; break }
  }
  const math = [...(pending?.math ?? []).filter(previous => previous.id !== item.id), item]
  if (math.length > 4 || math.reduce((sum, value) => sum + value.latex.length, 0) > 6000) return turns
  return updateTranscript(turns, { role: 'ASSISTANT', text: pending?.text ?? '', final: false, ...(pending ? { id: pending.id } : {}), math })
}

export function cancelPendingMath(turns: Transcript[], ids: ReadonlySet<string>): Transcript[] {
  // Final rows have already been saved. Late tool cancellation only retracts
  // pending equations, matching the server's current-turn buffer.
  return turns.map(turn => turn.final || !turn.math ? turn : {
    ...turn, math: turn.math.filter(item => !ids.has(item.id)),
  }).filter(turn => turn.final || turn.text.trim() || turn.math?.length)
}

export function voiceSocketUrl(path: unknown, page: string): string {
  if (typeof path !== 'string' || !path.startsWith('/api/cly/live?')) throw new Error('Invalid voice ticket')
  const origin = new URL(page)
  const target = new URL(path, origin)
  if (target.origin !== origin.origin || target.pathname !== '/api/cly/live' || target.hash) throw new Error('Invalid voice destination')
  target.protocol = origin.protocol === 'https:' ? 'wss:' : 'ws:'
  return target.toString()
}
