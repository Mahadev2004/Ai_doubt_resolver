import { createHmac, randomBytes } from 'node:crypto'

/** Facts supplied by an authenticated website loader, never by the browser. */
export type ClySiteProgress = { status: 'not_configured' } | {
  status: 'included'
  asOf: string
  coverage: 'whole_site' | 'partial'
  scopeLabel: string
  questionsAttempted?: number
  questionsCorrect?: number
  mocksCompleted?: number
  studyMinutes?: number
  latestMock?: { label: string; score: number; maxScore: number }
  focusTopics?: string[]
}

export type ClySiteDashboardResolver = (query: Readonly<{ userId: string }>) => Promise<ClySiteProgress>
export type ClyDashboardAvailability = { available: boolean; voiceAvailable: boolean }
type DashboardUser = { id: string; name?: unknown; displayName?: unknown }

export class ClyDashboardBridgeError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message) }
}

const invalidSnapshot = () => new ClyDashboardBridgeError(503, 'SITE_PROGRESS_INVALID', 'The website progress source returned an invalid or stale snapshot.')
function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
}
function onlyKeys(value: Record<string, unknown>, allowed: string[]) {
  if (Object.keys(value).some(key => !allowed.includes(key))) throw invalidSnapshot()
}
function text(value: unknown, maximum: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > maximum || /[\u0000-\u001f\u007f-\u009f]/u.test(value)) throw invalidSnapshot()
  return value.trim()
}

/** Same bounded snapshot contract checked by the tutor when it verifies a token. */
export function checkedSiteProgress(value: unknown, issuedAtSeconds: number): ClySiteProgress {
  if (!object(value)) throw invalidSnapshot()
  if (value.status === 'not_configured') {
    onlyKeys(value, ['status'])
    return { status: 'not_configured' }
  }
  if (value.status !== 'included') throw invalidSnapshot()
  const counters = ['questionsAttempted', 'questionsCorrect', 'mocksCompleted', 'studyMinutes'] as const
  onlyKeys(value, ['status', 'asOf', 'coverage', 'scopeLabel', ...counters, 'latestMock', 'focusTopics'])
  if (typeof value.asOf !== 'string') throw invalidSnapshot()
  const asOf = Date.parse(value.asOf)
  if (!Number.isFinite(asOf) || new Date(asOf).toISOString() !== value.asOf
    || asOf < (issuedAtSeconds - 900) * 1000 || asOf > (issuedAtSeconds + 5) * 1000) throw invalidSnapshot()
  if (value.coverage !== 'whole_site' && value.coverage !== 'partial') throw invalidSnapshot()
  const result: Extract<ClySiteProgress, { status: 'included' }> = {
    status: 'included', asOf: value.asOf, coverage: value.coverage, scopeLabel: text(value.scopeLabel, 160),
  }
  let hasFact = false
  for (const key of counters) {
    if (value[key] === undefined) continue
    if (typeof value[key] !== 'number' || !Number.isSafeInteger(value[key]) || value[key] < 0 || value[key] > 1_000_000_000) throw invalidSnapshot()
    result[key] = value[key]
    hasFact = true
  }
  if (result.questionsCorrect !== undefined && result.questionsAttempted !== undefined && result.questionsCorrect > result.questionsAttempted) throw invalidSnapshot()
  if (value.latestMock !== undefined) {
    const mock = value.latestMock
    if (!object(mock)) throw invalidSnapshot()
    onlyKeys(mock, ['label', 'score', 'maxScore'])
    if (typeof mock.maxScore !== 'number' || !Number.isFinite(mock.maxScore) || mock.maxScore <= 0 || mock.maxScore > 1_000_000
      || typeof mock.score !== 'number' || !Number.isFinite(mock.score) || mock.score < -mock.maxScore || mock.score > mock.maxScore) throw invalidSnapshot()
    result.latestMock = { label: text(mock.label, 160), score: mock.score, maxScore: mock.maxScore }
    hasFact = true
  }
  if (value.focusTopics !== undefined) {
    if (!Array.isArray(value.focusTopics) || value.focusTopics.length > 8) throw invalidSnapshot()
    result.focusTopics = [...new Set(value.focusTopics.map(topic => text(topic, 120)))]
    hasFact ||= result.focusTopics.length > 0
  }
  if (!hasFact) throw invalidSnapshot()
  return result
}

export type ClyDashboardBridgeDependencies<User extends DashboardUser> = {
  getCurrentUser(): Promise<User | null>
  getAvailability(user: User): Promise<ClyDashboardAvailability>
  resolveSiteProgress?: ClySiteDashboardResolver
  origin(): string | undefined
  secret(): string | undefined
  now?: () => number
  nonce?: () => string
}

async function requireEmptyIntent(request: Request) {
  if (!request.body) return
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let bytes = 0
  try {
    while (true) {
      const part = await reader.read()
      if (part.done) break
      bytes += part.value.byteLength
      if (bytes > 256) {
        await reader.cancel()
        throw new ClyDashboardBridgeError(413, 'INVALID_DASHBOARD_INTENT', 'The dashboard request must be empty.')
      }
      chunks.push(part.value)
    }
    const body = Buffer.concat(chunks).toString('utf8').trim()
    if (!body) return
    let value: unknown
    try { value = JSON.parse(body) } catch { throw new ClyDashboardBridgeError(400, 'INVALID_DASHBOARD_INTENT', 'The dashboard request must be an empty object.') }
    if (!object(value) || Object.keys(value).length) throw new ClyDashboardBridgeError(400, 'INVALID_DASHBOARD_INTENT', 'The dashboard request must be an empty object.')
  } finally { reader.releaseLock() }
}

/** Runtime-tested route core. The binding supplies the real host auth and policy. */
export function createClyDashboardBridgeHandler<User extends DashboardUser>(dependencies: ClyDashboardBridgeDependencies<User>) {
  const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } })
  return async function dashboardBridge(request: Request): Promise<Response> {
    try {
      if (request.method !== 'POST') return json({ error: 'Use POST to open Cly.', code: 'METHOD_NOT_ALLOWED' }, 405)
      const origin = dependencies.origin()
      if (!origin || request.headers.get('origin') !== origin) return json({ error: 'Untrusted request origin.', code: 'UNTRUSTED_ORIGIN' }, 403)
      const user = await dependencies.getCurrentUser()
      if (!user?.id) return json({ error: 'Please sign in.', code: 'UNAUTHORIZED' }, 401)
      const secret = dependencies.secret() ?? ''
      if (Buffer.byteLength(secret, 'utf8') < 32 || Buffer.byteLength(secret, 'utf8') > 4096) return json({ error: 'Cly connection is not configured.', code: 'BRIDGE_NOT_CONFIGURED' }, 503)
      await requireEmptyIntent(request)
      const availability = await dependencies.getAvailability(user)
      if (availability.available !== true) return json({ error: 'Cly is not available for this account right now.', code: 'COMPANION_UNAVAILABLE' }, 403)
      let supplied: ClySiteProgress = { status: 'not_configured' }
      if (dependencies.resolveSiteProgress) {
        try { supplied = await dependencies.resolveSiteProgress(Object.freeze({ userId: user.id })) }
        catch { throw new ClyDashboardBridgeError(503, 'SITE_PROGRESS_UNAVAILABLE', 'The website progress source could not be loaded. Please try again.') }
      }
      const now = Math.floor((dependencies.now?.() ?? Date.now()) / 1000)
      const siteProgress = checkedSiteProgress(supplied, now)
      const candidate = typeof user.displayName === 'string' ? user.displayName : typeof user.name === 'string' ? user.name : 'Learner'
      const name = candidate.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim().slice(0, 80) || 'Learner'
      const payload = {
        sub: user.id, name, iat: now, exp: now + 60,
        nonce: dependencies.nonce?.() ?? randomBytes(24).toString('base64url'),
        context: 'dashboard', questions: [], dashboard: { siteProgress, voiceAvailable: availability.voiceAvailable === true },
      }
      const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
      const signature = createHmac('sha256', secret).update(`cly-site-v1.${encoded}`).digest('base64url')
      return json({ token: `cly-site-v1.${encoded}.${signature}`, context: 'dashboard', voiceAvailable: availability.voiceAvailable === true })
    } catch (error) {
      if (error instanceof ClyDashboardBridgeError) return json({ error: error.message, code: error.code }, error.status)
      return json({ error: 'Cly could not verify your dashboard access. Please try again.', code: 'DASHBOARD_UNAVAILABLE' }, 503)
    }
  }
}
