'use client'
import type { ClyQuestionRequest } from '@/lib/cly-tutor/resolve-cly-question'

// The browser has one same-origin tutor session cookie. Serialize exchanges so
// an old dashboard/question cannot finish after a newer context and replace
// its authorization. Both entry points and logout must share this queue.
let pendingExchange: Promise<void> = Promise.resolve()
let revision = 0
const superseded = () => new DOMException('A newer Cly context replaced this request.', 'AbortError')

export class ClyConnectionError extends Error {
  constructor(message: string, readonly code: string) { super(message) }
}

function connectClyContext<T extends object>(
  path: string,
  intent: object,
  readContext: (issued: Record<string, unknown>) => T,
  signal?: AbortSignal,
) {
  const current = ++revision
  const checkCurrent = () => { signal?.throwIfAborted(); if (current !== revision) throw superseded() }
  const exchange = pendingExchange.then(async () => {
    checkCurrent()
    const response = await fetch(path, {
      method: 'POST', credentials: 'same-origin', signal,
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(intent),
    })
    if (!response.ok) {
      const failure = await response.json().catch(() => null) as { error?: unknown; code?: unknown } | null
      const message = typeof failure?.error === 'string' && failure.error.length <= 300 ? failure.error : 'Cly could not verify this context and profile.'
      throw new ClyConnectionError(message, typeof failure?.code === 'string' ? failure.code : 'CONNECTION_DENIED')
    }
    const issued = await response.json() as Record<string, unknown> | null
    if (!issued || typeof issued.token !== 'string' || !issued.token) throw new Error('Cly returned an invalid signed connection.')
    const context = readContext(issued)
    checkCurrent()
    // Once this cookie-changing request starts, let its response settle before
    // the next exchange. Aborting only the caller must not reorder cookies.
    const session = await fetch('/api/cly/site/session', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: issued.token }),
    })
    if (!session.ok) throw new Error('Cly could not start the signed-in session.')
    const result = await session.json()
    checkCurrent()
    return { ...context, session: result }
  })
  pendingExchange = exchange.then(() => undefined, () => undefined)
  return exchange
}

/** Call when opening Cly and whenever the question or review state changes. */
export function connectClyForQuestion(question: ClyQuestionRequest, { signal }: { signal?: AbortSignal } = {}) {
  return connectClyContext('/api/cly-bridge', question, issued => {
    if (typeof issued.questionId !== 'string' || !issued.questionId) throw new Error('Cly returned an invalid question connection.')
    // This mode controls starter copy. The signed server context controls
    // answer access. Older bridges retain the conservative hint interface.
    const mode: 'hint' | 'explain' = issued.mode === 'explain' ? 'explain' : 'hint'
    return { questionId: issued.questionId, mode }
  }, signal)
}

/** Home sends only an empty intent; identity and progress come from the host. */
export function connectClyForDashboard({ signal }: { signal?: AbortSignal } = {}) {
  return connectClyContext('/api/cly-dashboard-bridge', {}, issued => {
    if (issued.context !== 'dashboard') throw new Error('Cly returned an invalid dashboard connection.')
    return { context: 'dashboard' as const, voiceAvailable: issued.voiceAvailable === true }
  }, signal)
}

/** Call from the host logout flow before navigating away. */
export function disconnectCly() {
  ++revision
  const logout = pendingExchange.then(async () => {
    const response = await fetch('/api/cly/logout', { method: 'POST', credentials: 'same-origin' })
    if (!response.ok) throw new Error('Cly could not finish signing out. Please retry.')
  })
  pendingExchange = logout.then(() => undefined, () => undefined)
  return logout
}
