import http from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import { mkdirSync } from 'node:fs'
import { dirname, extname, resolve, sep } from 'node:path'
import { randomBytes } from 'node:crypto'
import { WebSocketServer } from 'ws'
import { loadConfig, publicConfig, VOICES, DEFAULT_VOICE } from './config.mjs'
import { createStore } from './store.mjs'
import { verifySiteToken, readCookie, sessionCookie } from './auth.mjs'
import { generateText, ProviderError } from './provider.mjs'
import { createPictures, drawPicture, withPicture } from './picture.mjs'
import { buildTutorInstruction, boundedHistory, effectiveMode, isSummaryRequest, progressReply } from './policy.mjs'
import { attachLiveSession } from './live.mjs'
import { loadDemoCurriculum } from './curriculum.mjs'
import { buildDashboardOverview, buildDashboardInstruction, dashboardProgressForTool } from './dashboard.mjs'
import { normalizeTeachingStyle } from './teaching-style.mjs'
import { resolveQuestionTone, validActiveSeconds } from './tone.mjs'
import { assessTutorMessage } from './conduct.mjs'
import { latestExplanationFeedback } from './personalization.mjs'
import { usageDay, usageSection } from './cost.mjs'
import { diagramIn, objectsNote, rememberDiagram, storedDiagramNote, withCachedVisual } from './visual-cache.mjs'
import { questionFingerprint } from './reviewed-visuals.mjs'

const PREFIX = '/api/cly'
const MAX_BODY = 98_304
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf' }
export class AppError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code }
}
function keys(body, allowed) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !allowed.includes(key))) throw new AppError(400, 'INVALID_INPUT', 'The request has unexpected fields.')
}
function string(value, max = 2000, name = 'value') {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /\x00/.test(value)) throw new AppError(400, 'INVALID_INPUT', `${name} is missing or too long.`)
  return value.trim()
}
function language(value) { if (value !== undefined && !['auto', 'en', 'hi'].includes(value)) throw new AppError(400, 'INVALID_INPUT', 'Choose English, Hindi/Hinglish, or automatic language.'); return value || 'auto' }
function mode(value) { if (value !== undefined && !['explain', 'hint'].includes(value)) throw new AppError(400, 'INVALID_INPUT', 'Choose an explanation or a hint.'); return value || 'explain' }
function teachingStyle(value, config) {
  try { return normalizeTeachingStyle(value, config.teachingStyle ?? 'moderate') }
  catch { throw new AppError(400, 'INVALID_TEACHING_STYLE', 'Choose strict, moderate or soft teaching style.') }
}
function preferenceInputs(body) {
  return Object.fromEntries(['language', 'teachingStyle', 'voice', 'fallbackTeachingStyle', 'fallbackVoice', 'activeSeconds']
    .filter(key => body[key] !== undefined).map(key => [key, body[key]]))
}
function resolvePreferences(body, config, profile, { tone } = {}) {
  if (body.activeSeconds !== undefined && !validActiveSeconds(body.activeSeconds)) throw new AppError(400, 'INVALID_INPUT', 'Invalid active question time.')
  // Validate even an unused fallback. Browser data may only select fixed enums;
  // it cannot supply another learner's identity or a free-text memory prompt.
  language(body.language)
  teachingStyle(body.teachingStyle, config)
  teachingStyle(body.fallbackTeachingStyle, config)
  for (const value of [body.voice, body.fallbackVoice]) if (value !== undefined && !VOICES.includes(value)) throw new AppError(400, 'INVALID_VOICE', 'Choose a supported voice.')
  const saved = profile?.enabled ? profile.preferences : {}
  const savedStyle = saved?.teachingStyle && saved.teachingStyle !== 'auto' ? saved.teachingStyle : undefined
  const savedVoice = VOICES.includes(saved?.voice) ? saved.voice : undefined
  const style = teachingStyle(body.teachingStyle ?? tone ?? savedStyle ?? body.fallbackTeachingStyle, config)
  const selectedLanguage = 'auto'
  // Voice identity is an independent student choice, never selected by teaching attitude.
  const voice = body.voice ?? savedVoice ?? body.fallbackVoice ?? config.voiceName ?? DEFAULT_VOICE
  return { selectedLanguage, style, voice }
}
function json(res, status, data) {
  if (res.destroyed || res.writableEnded) return
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(data))
}
async function readJson(req) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) throw new AppError(415, 'JSON_REQUIRED', 'Send a JSON request.')
  if (Number(req.headers['content-length']) > MAX_BODY) throw new AppError(413, 'REQUEST_TOO_LARGE', 'This request is too large.')
  const chunks = []; let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BODY) throw new AppError(413, 'REQUEST_TOO_LARGE', 'This request is too large.')
    chunks.push(chunk)
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) }
  catch { throw new AppError(400, 'INVALID_JSON', 'The request is not valid JSON.') }
}
function publicQuestion(q) {
  const value = { id: q.id, topic: q.topic, stem: q.stem, displayNumber: q.display_number ?? q.displayNumber, slot: q.slot, mode: q.mode || 'explain' }
  for (const key of ['bankId', 'section', 'questionType', 'context', 'contextTitle', 'options', 'sourceDocumentId', 'sourcePages', 'referenceStatus']) if (q[key] !== undefined) value[key] = q[key]
  // The question list never contains answer keys, reference solutions or
  // review notes that might themselves reveal an answer.
  return value
}
function loopback(address) { return address === '::1' || address === '127.0.0.1' || address?.startsWith('::ffff:127.') }

export function createApp({ config = loadConfig(), store: suppliedStore, textProvider = generateText, liveFactory = attachLiveSession, pictureProvider = textProvider === generateText ? drawPicture : null } = {}) {
  if (!suppliedStore) mkdirSync(dirname(config.databasePath), { recursive: true, mode: 0o700 })
  const store = suppliedStore || createStore(config.databasePath)
  const pictureOf = createPictures({ config, store, draw: pictureProvider })
  const active = new Map()
  const tickets = new Map()
  const rates = new Map()
  const wss = new WebSocketServer({ noServer: true, maxPayload: 48 * 1024, perMessageDeflate: false })
  const curriculum = config.mode === 'demo' ? loadDemoCurriculum(config.root) : { questions: [], banks: [], sources: new Map() }
  const demoQuestions = curriculum.questions
  const seededDemoUsers = new Set()
  function seedDemoUser(userId) {
    if (config.mode !== 'demo' || seededDemoUsers.has(userId)) return
    for (const question of demoQuestions) store.saveQuestion(userId, question)
    seededDemoUsers.add(userId)
  }

  function rate(key, limit = 40, window = 60_000) {
    const now = Date.now()
    const old = rates.get(key)
    const value = old && old.until > now ? old : { n: 0, until: now + window }
    value.n++; rates.set(key, value)
    if (rates.size > 5000) for (const [k, v] of rates) if (v.until < now) rates.delete(k)
    if (value.n > limit) throw new AppError(429, 'RATE_LIMIT', 'Too many requests. Please wait a moment and try again.')
  }
  function checkHost(req) {
    let host
    try { host = new URL(`http://${req.headers.host}`).hostname } catch { throw new AppError(400, 'INVALID_HOST', 'Invalid host.') }
    const publicHost = new URL(config.publicOrigin).hostname
    if (![publicHost, 'localhost', '127.0.0.1', '[::1]'].includes(host)) throw new AppError(403, 'HOST_DENIED', 'This host is not allowed.')
    if (config.mode === 'demo' && !loopback(req.socket.remoteAddress)) throw new AppError(403, 'LOCAL_ONLY', 'Demo profiles are only available on this computer.')
  }
  function checkOrigin(req) {
    if (!config.allowedOrigins.has(req.headers.origin)) throw new AppError(403, 'ORIGIN_DENIED', 'Open Cly from its configured website or local test page.')
  }
  function auth(req) {
    const token = readCookie(req)
    const session = token && store.getSession(token)
    if (!session || (config.mode === 'site' && !Array.isArray(session.questionIds))) throw new AppError(401, 'SIGN_IN_REQUIRED', 'Sign in to Cly before continuing.')
    seedDemoUser(session.userId)
    return { ...session, token }
  }
  function questionAccess(session, questionId) {
    if (config.mode === 'site' && !session.questionIds.includes(questionId)) throw new AppError(403, 'QUESTION_ACCESS', 'Open this question from your signed-in website page to refresh tutor access.')
  }
  function sessionObject(session) { return { authenticated: Boolean(session), mode: config.mode, provider: config.provider, ...(session ? { profile: { id: session.userId, displayName: session.displayName } } : {}) } }
  function closeSession(token) {
    if (!token) return
    for (const [userId, operation] of active) if (operation.sessionToken === token) { operation.cancel(); active.delete(userId) }
    for (const [ticket, value] of tickets) if (value.sessionToken === token) tickets.delete(ticket)
    store.deleteSession(token)
  }
  function conversation(userId, id) {
    const value = store.getConversation(userId, id)
    if (!value) throw new AppError(404, 'NOT_FOUND', 'That conversation is not available for this profile.')
    const question = store.getQuestion(userId, value.questionId)
    if (!question) throw new AppError(404, 'NOT_FOUND', 'That question is not available for this profile.')
    return { value, question }
  }
  function view(userId, value) {
    return { conversation: value, messages: store.visibleMessages(userId, value.id), progress: store.getProgress(userId), retryableMessageId: store.getRetryTarget(userId, value.id)?.messageId ?? null }
  }
  function available(userId) { if (active.has(userId)) throw new AppError(409, 'BUSY', 'End the current voice session or wait for the reply before starting another.') }
  // Per-learner daily token budget (CLY_DAILY_TOKENS, off by default; Cly 1.17.0). Checked before a
  // reply or voice session starts; a voice session already running finishes normally.
  function withinBudget(userId) {
    if (!config.dailyTokens || typeof store.dailyTokens !== 'function') return
    if (store.dailyTokens(userId, usageDay()) >= config.dailyTokens) throw new AppError(429, 'DAILY_LIMIT', 'You have used today’s Cly limit. It resets at midnight UTC (5:30 AM IST).')
  }
  /** Keeps the first validated diagram of a question for every learner, or counts a reuse of it. */
  function reuseDiagram(question, message, answer, requestedMode) {
    try {
      if (question.cachedVisual) { if (diagramIn(answer)) store.countCachedVisualUse?.(questionFingerprint(question)) }
      else rememberDiagram(store, question, message, diagramIn(answer), effectiveMode(question, requestedMode))
    } catch {}
  }
  const countUsage = userId => tokens => { try { if (config.dailyTokens && typeof store.addDailyTokens === 'function') store.addDailyTokens(userId, usageDay(), tokens) } catch {} }
  function dashboardAccess(session) {
    if (config.mode !== 'demo' && !session.dashboard) throw new AppError(403, 'DASHBOARD_ACCESS', 'Open Cly from your signed-in dashboard to refresh access.')
  }
  function dashboardOverview(session) {
    dashboardAccess(session)
    return buildDashboardOverview({ profile: store.getUser(session.userId), siteProgress: session.dashboard?.siteProgress,
      tutorProgress: store.getProgress(session.userId), lastDoubt: store.getLastDoubt(session.userId, { mode: config.mode }) })
  }
  function dashboardView(session, value) {
    const overview = dashboardOverview(session)
    return { conversation: value, messages: store.listDashboardMessages(session.userId, value.id), overview,
      progress: overview.tutorProgress, retryableMessageId: store.getDashboardRetryTarget(session.userId, value.id)?.messageId ?? null }
  }
  async function handleDashboardApi(req, res, url, session) {
    dashboardAccess(session)
    const path = url.pathname.slice(PREFIX.length + '/dashboard'.length)
    const method = req.method
    if ([...url.searchParams.keys()].length) throw new AppError(400, 'INVALID_INPUT', 'Dashboard requests do not accept question or profile identifiers.')
    if (method === 'GET' && path === '') return json(res, 200, { overview: dashboardOverview(session) })
    if (method === 'GET' && path === '/conversations') return json(res, 200, { conversations: store.listDashboardConversations(session.userId) })
    if (method === 'GET' && path === '/usage') return json(res, 200, { usage: store.getDashboardUsage(session.userId) })
    if (method === 'POST' && path === '/conversations') {
      const body = await readJson(req); keys(body, ['newChat'])
      if (body.newChat !== undefined && typeof body.newChat !== 'boolean') throw new AppError(400, 'INVALID_INPUT', 'newChat must be a boolean.')
      if (body.newChat) available(session.userId)
      rate(`open:${session.userId}`, 90)
      return json(res, 200, dashboardView(session, store.openDashboardConversation(session.userId, { newChat: body.newChat ?? false })))
    }
    const match = /^\/conversations\/([A-Za-z0-9_-]{1,128})(?:\/(turns|feedback|retry|voice-ticket))?$/.exec(path)
    if (!match) throw new AppError(404, 'NOT_FOUND', 'This dashboard endpoint does not exist.')
    const value = store.getDashboardConversation(session.userId, match[1])
    if (!value) throw new AppError(404, 'NOT_FOUND', 'That dashboard conversation is not available for this profile.')
    if (method === 'GET' && !match[2]) return json(res, 200, dashboardView(session, value))
    if (method !== 'POST') throw new AppError(405, 'METHOD_NOT_ALLOWED', 'This method is not supported.')
    const body = await readJson(req)
    if (match[2] === 'feedback') {
      keys(body, ['messageId', 'rating']); available(session.userId); rate(`feedback:${session.userId}`, 60)
      return json(res, 200, store.setDashboardFeedback(session.userId, value.id, string(body.messageId, 128, 'Message identifier'), body.rating))
    }
    if (match[2] === 'voice-ticket') {
      keys(body, ['voice', 'language', 'mode', 'teachingStyle', 'fallbackTeachingStyle', 'fallbackVoice'])
      if (config.mode === 'site' && session.dashboard.voiceAvailable !== true) throw new AppError(403, 'VOICE_UNAVAILABLE', 'Voice is not available for this dashboard account.')
      if (body.mode !== undefined && body.mode !== 'explain') throw new AppError(400, 'INVALID_INPUT', 'Dashboard voice has no question answer-access mode.')
      const learnerProfile = store.getLearningProfile(session.userId)
      const { selectedLanguage, style, voice } = resolvePreferences(body, config, learnerProfile)
      if (!VOICES.includes(voice)) throw new AppError(400, 'INVALID_VOICE', 'Choose a supported voice.')
      if (config.provider === 'mock') throw new AppError(409, 'MOCK_VOICE_UNAVAILABLE', 'Mock mode tests the interface and saved records. Connect Gemini to test real voice.')
      if (!config.apiKey) throw new AppError(503, 'GEMINI_KEY_MISSING', 'Set GEMINI_API_KEY on the server and restart Cly before starting voice.')
      // Checked here too, so the learner sees the daily-limit message; a WebSocket refusal has no text.
      available(session.userId); withinBudget(session.userId); rate(`voice:${session.userId}`, 10)
      const now = Date.now()
      for (const [ticket, item] of tickets) if (item.expiresAt < now || item.sessionToken === session.token) tickets.delete(ticket)
      const ticket = randomBytes(32).toString('base64url')
      tickets.set(ticket, { scope: 'dashboard', sessionToken: session.token, userId: session.userId, conversationId: value.id, expiresAt: now + 30_000, voice, language: selectedLanguage, teachingStyle: style, preferenceInputs: preferenceInputs(body) })
      return json(res, 200, { ticket, wsPath: `${PREFIX}/live?ticket=${ticket}`, expiresIn: 30 })
    }
    if (match[2] !== 'turns' && match[2] !== 'retry') throw new AppError(404, 'NOT_FOUND', 'This dashboard endpoint does not exist.')
    const retry = match[2] === 'retry'
    keys(body, retry ? ['messageId', 'clientTurnId', 'language', 'teachingStyle', 'fallbackTeachingStyle', 'fallbackVoice'] : ['message', 'clientTurnId', 'language', 'intent', 'mode', 'teachingStyle', 'fallbackTeachingStyle', 'fallbackVoice'])
    const clientTurnId = string(body.clientTurnId, 100, 'Turn identifier')
    if (!/^[A-Za-z0-9_-]+$/.test(clientTurnId)) throw new AppError(400, 'INVALID_INPUT', 'Invalid turn identifier.')
    const learnerProfile = store.getLearningProfile(session.userId)
    const { selectedLanguage, style } = resolvePreferences(body, config, learnerProfile)
    let message; let messageId; let summary = false
    if (retry) {
      messageId = string(body.messageId, 128, 'Message identifier')
      const replay = store.getDashboardReplyRetry(session.userId, value.id, clientTurnId)
      if (replay) {
        if (replay.messageId !== messageId) throw new AppError(400, 'INVALID_INPUT', 'Retry identifier already used for another reply.')
        return json(res, 200, dashboardView(session, value))
      }
      const target = store.getDashboardRetryTarget(session.userId, value.id)
      if (!target || target.messageId !== messageId) throw new AppError(409, 'RETRY_UNAVAILABLE', 'Only the latest completed text reply can be tried again.')
      message = target.message
    } else {
      message = string(body.message, 2000, 'Message')
      if (body.mode !== undefined && body.mode !== 'explain') throw new AppError(400, 'INVALID_INPUT', 'Dashboard requests have no question answer-access mode.')
      if (body.intent !== undefined && !['ask', 'summary'].includes(body.intent)) throw new AppError(400, 'INVALID_INPUT', 'Invalid request intent.')
      if (store.getDashboardTurnResult(session.userId, value.id, clientTurnId)) return json(res, 200, dashboardView(session, value))
      summary = body.intent === 'summary' || isSummaryRequest(message)
    }
    available(session.userId); if (!summary) withinBudget(session.userId); rate(`turn:${session.userId}`, 30)
    const boundary = assessTutorMessage(message, { language: selectedLanguage, scope: 'dashboard' })
    if (boundary) throw new AppError(422, 'CONVERSATION_BOUNDARY', boundary.reply)
    const controller = new AbortController()
    const operation = { sessionToken: session.token, cancel: () => controller.abort() }
    active.set(session.userId, operation)
    const onClose = () => { if (!res.writableEnded) controller.abort() }
    res.on('close', onClose)
    try {
      const overview = dashboardOverview(session)
      const history = store.listDashboardMessages(session.userId, value.id)
      const answer = summary ? overview.summary : await textProvider(config, { dashboard: overview, message, history: retry ? history.slice(0, -2) : history, language: selectedLanguage, teachingStyle: style, learnerProfile, signal: controller.signal, onUsage: countUsage(session.userId) })
      if (controller.signal.aborted || !store.getSession(session.token)) return json(res, 409, { error: { code: 'CANCELLED', message: 'This reply was stopped because the session changed.' } })
      if (retry) store.commitDashboardReplyRetry(session.userId, value.id, clientTurnId, messageId, answer)
      else store.commitDashboardTurn(session.userId, value.id, clientTurnId, { userText: message, assistantText: answer, mode: summary ? 'SUMMARY' : 'TEXT' })
      return json(res, 200, dashboardView(session, value))
    } finally {
      res.off('close', onClose)
      if (active.get(session.userId) === operation) active.delete(session.userId)
    }
  }

  async function handleApi(req, res, url) {
    const path = url.pathname.slice(PREFIX.length)
    const method = req.method
    if (method === 'GET' && path === '/health') return json(res, 200, publicConfig(config))
    if (method === 'GET' && path === '/session') {
      const token = readCookie(req)
      const session = token ? store.getSession(token) : null
      if (session) seedDemoUser(session.userId)
      return json(res, 200, sessionObject(session))
    }
    if (!['GET', 'POST'].includes(method)) throw new AppError(405, 'METHOD_NOT_ALLOWED', 'This method is not supported.')
    if (method === 'POST') checkOrigin(req)
    if (method === 'POST' && path === '/demo/login') {
      if (config.mode !== 'demo') throw new AppError(404, 'NOT_FOUND', 'This endpoint is not available.')
      rate(`login:${req.socket.remoteAddress}`, 30)
      const body = await readJson(req); keys(body, ['profileId'])
      const profiles = { 'learner-a': 'Aditi', 'learner-b': 'Rohan' }
      if (!Object.hasOwn(profiles, body.profileId)) throw new AppError(400, 'INVALID_PROFILE', 'Choose one of the two demo profiles.')
      closeSession(readCookie(req))
      store.upsertUser({ id: body.profileId, displayName: profiles[body.profileId] })
      seedDemoUser(body.profileId)
      const token = store.createSession(body.profileId)
      res.setHeader('set-cookie', sessionCookie(token, { secure: config.secureCookie, maxAge: 28800 }))
      return json(res, 200, sessionObject(store.getSession(token)))
    }
    if (method === 'POST' && path === '/site/session') {
      if (config.mode !== 'site') throw new AppError(404, 'NOT_FOUND', 'This endpoint is not available.')
      rate(`bootstrap:${req.socket.remoteAddress}`, 40)
      const body = await readJson(req); keys(body, ['token'])
      const payload = verifySiteToken(body.token, config.siteSecret)
      if (!payload || !store.consumeNonce(payload.nonce, payload.exp)) throw new AppError(401, 'INVALID_SITE_TOKEN', 'The website sign-in token expired or was already used. Reopen Cly from the signed-in question page.')
      closeSession(readCookie(req))
      store.upsertUser({ id: payload.sub, displayName: payload.name })
      for (const question of payload.questions) store.saveQuestion(payload.sub, question)
      // Site sessions expire quickly and are renewed through the host's verified login.
      const token = store.createSession(payload.sub, { ttlSeconds: 900, questionIds: payload.questions.map(q => q.id), ...(payload.context === 'dashboard' ? { dashboardContext: payload.dashboard } : {}) })
      res.setHeader('set-cookie', sessionCookie(token, { secure: true, maxAge: 900 }))
      return json(res, 200, sessionObject(store.getSession(token)))
    }
    const session = auth(req)
    if (method === 'POST' && path === '/logout') {
      closeSession(session.token)
      res.setHeader('set-cookie', sessionCookie('', { secure: config.secureCookie, maxAge: 0 }))
      return json(res, 200, { ok: true })
    }
    if (path === '/learning-profile' || path === '/learning-profile/reset') {
      if ([...url.searchParams.keys()].length) throw new AppError(400, 'INVALID_INPUT', 'Learning preferences use only your signed-in account.')
      if (method === 'GET' && path === '/learning-profile') return json(res, 200, { profile: store.getLearningProfile(session.userId) })
      if (method !== 'POST') throw new AppError(405, 'METHOD_NOT_ALLOWED', 'This method is not supported.')
      const body = await readJson(req)
      keys(body, path.endsWith('/reset') ? [] : ['enabled', 'preferences'])
      available(session.userId); rate(`learning:${session.userId}`, 40)
      const profile = path.endsWith('/reset') ? store.resetLearningProfile(session.userId) : store.updateLearningPreferences(session.userId, body)
      // An unused voice ticket must reload memory on connection after a change.
      return json(res, 200, { profile })
    }
    if (path === '/dashboard' || path.startsWith('/dashboard/')) return handleDashboardApi(req, res, url, session)
    if (method === 'GET' && path === '/questions') return json(res, 200, { questions: store.listQuestions(session.userId).filter(q => config.mode !== 'site' || session.questionIds.includes(q.id)).map(publicQuestion), banks: curriculum.banks })
    if (method === 'GET' && (path === '/conversations' || path === '/usage')) {
      if (url.searchParams.getAll('questionId').length !== 1 || [...url.searchParams.keys()].some(key => key !== 'questionId')) throw new AppError(400, 'INVALID_INPUT', 'Choose the current question.')
      const questionId = string(url.searchParams.get('questionId'), 256, 'Question')
      questionAccess(session, questionId)
      return json(res, 200, path === '/conversations'
        ? { conversations: store.listConversations(session.userId, questionId) }
        : { usage: store.getUsage(session.userId, questionId) })
    }
    const paperMatch = path.match(/^\/papers\/([a-z0-9-]{1,80})\/source$/)
    if (method === 'GET' && paperMatch) {
      const file = config.mode === 'demo' && curriculum.sources.get(paperMatch[1])
      if (!file) throw new AppError(404, 'NOT_FOUND', 'This paper is not available in this session.')
      const bytes = await readFile(file)
      res.writeHead(200, { 'content-type': 'application/pdf', 'content-disposition': 'inline; filename="CAT_2025_Slot_I_Full_Paper.pdf"', 'cache-control': 'private, no-store', 'content-length': bytes.length })
      return res.end(bytes)
    }
    if (method === 'GET' && path === '/progress') return json(res, 200, { progress: store.getProgress(session.userId) })
    if (method === 'POST' && path === '/progress') {
      const body = await readJson(req); keys(body, ['questionId', 'status'])
      string(body.questionId, 256, 'Question')
      questionAccess(session, body.questionId)
      if (!['understood', 'needs_review', 'in_progress'].includes(body.status)) throw new AppError(400, 'INVALID_STATUS', 'Choose understood, needs review, or in progress.')
      rate(`progress:${session.userId}`, 60)
      store.setProgress(session.userId, body.questionId, body.status)
      return json(res, 200, { progress: store.getProgress(session.userId) })
    }
    if (method === 'POST' && path === '/conversations') {
      const body = await readJson(req); keys(body, ['questionId', 'newChat', 'resumeLastDoubt'])
      string(body.questionId, 256, 'Question')
      questionAccess(session, body.questionId)
      if (body.newChat !== undefined && typeof body.newChat !== 'boolean') throw new AppError(400, 'INVALID_INPUT', 'newChat must be a boolean.')
      if (body.resumeLastDoubt !== undefined && typeof body.resumeLastDoubt !== 'boolean') throw new AppError(400, 'INVALID_INPUT', 'resumeLastDoubt must be a boolean.')
      if (body.newChat && body.resumeLastDoubt) throw new AppError(400, 'INVALID_INPUT', 'Choose either a new chat or the last doubt.')
      if (!store.getQuestion(session.userId, body.questionId)) throw new AppError(404, 'NOT_FOUND', 'That question is not available for this profile.')
      if (body.newChat || body.resumeLastDoubt) available(session.userId)
      rate(`open:${session.userId}`, 90)
      const value = store.openConversation(session.userId, body.questionId, { newChat: body.newChat || false, resumeLastDoubt: body.resumeLastDoubt || false })
      return json(res, 200, view(session.userId, value))
    }
    const match = /^\/conversations\/([A-Za-z0-9_-]{1,128})(?:\/(turns|voice-ticket|feedback|learning-feedback|retry))?$/.exec(path)
    if (!match) throw new AppError(404, 'NOT_FOUND', 'This endpoint does not exist.')
    const { value, question } = conversation(session.userId, match[1])
    questionAccess(session, value.questionId)
    if (method === 'GET' && !match[2]) return json(res, 200, view(session.userId, value))
    if (method !== 'POST') throw new AppError(405, 'METHOD_NOT_ALLOWED', 'This method is not supported.')
    const body = await readJson(req)
    if (match[2] === 'learning-feedback') {
      if ([...url.searchParams.keys()].length) throw new AppError(400, 'INVALID_INPUT', 'Explanation feedback uses only your signed-in account.')
      keys(body, ['messageId', 'feedback'])
      const messageId = string(body.messageId, 128, 'Message identifier')
      available(session.userId); rate(`learning:${session.userId}`, 40)
      const result = store.setLearningFeedback(session.userId, value.id, messageId, body.feedback)
      return json(res, 200, { ...result, profile: store.getLearningProfile(session.userId) })
    }
    if (match[2] === 'feedback') {
      keys(body, ['messageId', 'rating'])
      const messageId = string(body.messageId, 128, 'Message identifier')
      available(session.userId); rate(`feedback:${session.userId}`, 60)
      return json(res, 200, store.setMessageFeedback(session.userId, value.id, messageId, body.rating))
    }
    if (match[2] === 'retry') {
      keys(body, ['messageId', 'clientTurnId', 'language', 'teachingStyle', 'fallbackTeachingStyle', 'fallbackVoice', 'activeSeconds'])
      const messageId = string(body.messageId, 128, 'Message identifier')
      const clientTurnId = string(body.clientTurnId, 100, 'Retry identifier')
      if (!/^[A-Za-z0-9_-]+$/.test(clientTurnId)) throw new AppError(400, 'INVALID_INPUT', 'Invalid retry identifier.')
      const learnerProfile = store.getLearningProfile(session.userId, { topic: question.topic })
      const { selectedLanguage, style } = resolvePreferences(body, config, learnerProfile, { tone: resolveQuestionTone(store, session.userId, question.id, body.activeSeconds).style })
      const replay = store.getReplyRetry(session.userId, value.id, clientTurnId)
      if (replay) {
        if (replay.messageId !== messageId) throw new AppError(400, 'INVALID_INPUT', 'Retry identifier already used for another reply.')
        if (!store.visibleMessages(session.userId, value.id).some(item => item.id === messageId)) throw new AppError(404, 'NOT_FOUND', 'That reply is not available in this question mode.')
        return json(res, 200, view(session.userId, value))
      }
      const target = store.getRetryTarget(session.userId, value.id)
      if (!target || target.messageId !== messageId) throw new AppError(409, 'RETRY_UNAVAILABLE', 'Only the latest completed text reply can be tried again.')
      available(session.userId); withinBudget(session.userId); rate(`turn:${session.userId}`, 30)
      const boundary = assessTutorMessage(target.message, { language: selectedLanguage, scope: 'question' })
      if (boundary) throw new AppError(422, 'CONVERSATION_BOUNDARY', boundary.reply)
      const controller = new AbortController()
      const operation = { sessionToken: session.token, cancel: () => controller.abort() }
      active.set(session.userId, operation)
      const onClose = () => { if (!res.writableEnded) controller.abort() }
      res.on('close', onClose)
      try {
        // The browser supplies an owned message ID, never a replacement prompt
        // or answer-access mode. Exclude both original exchange messages.
        const originalHistory = store.listMessages(session.userId, value.id)
        const history = originalHistory.slice(0, -2).filter(item => target.mode !== 'hint' || item.hintOnly)
        const explanationFeedback = latestExplanationFeedback(originalHistory, { hint: effectiveMode(question, target.mode) === 'hint' })
        const shared = withCachedVisual(store, question, effectiveMode(question, target.mode))
        const picture = pictureOf(question, { mode: effectiveMode(question, target.mode), onUsage: countUsage(session.userId) })
        const reply = await textProvider(config, { question: shared, message: target.message, history, mode: target.mode, language: selectedLanguage, teachingStyle: style, learnerProfile, explanationFeedback, signal: controller.signal, onUsage: countUsage(session.userId) })
        const answer = withPicture(reply, await picture, target.message, history)
        reuseDiagram(shared, target.message, answer, target.mode)
        if (controller.signal.aborted || !store.getSession(session.token)) return json(res, 409, { error: { code: 'CANCELLED', message: 'This reply was stopped because the session changed.' } })
        store.commitReplyRetry(session.userId, value.id, clientTurnId, messageId, answer)
        return json(res, 200, view(session.userId, value))
      } finally {
        res.off('close', onClose)
        if (active.get(session.userId) === operation) active.delete(session.userId)
      }
    }
    if (match[2] === 'turns') {
      keys(body, ['message', 'clientTurnId', 'mode', 'language', 'intent', 'teachingStyle', 'fallbackTeachingStyle', 'fallbackVoice', 'activeSeconds'])
      const message = string(body.message, 2000, 'Message')
      const clientTurnId = string(body.clientTurnId, 100, 'Turn identifier')
      if (!/^[A-Za-z0-9_-]+$/.test(clientTurnId)) throw new AppError(400, 'INVALID_INPUT', 'Invalid turn identifier.')
      const requestedMode = mode(body.mode)
      const learnerProfile = store.getLearningProfile(session.userId, { topic: question.topic })
      const { selectedLanguage, style } = resolvePreferences(body, config, learnerProfile, { tone: resolveQuestionTone(store, session.userId, question.id, body.activeSeconds).style })
      if (body.intent !== undefined && !['ask', 'summary'].includes(body.intent)) throw new AppError(400, 'INVALID_INPUT', 'Invalid request intent.')
      if (store.getTurnResult(session.userId, value.id, clientTurnId)) return json(res, 200, view(session.userId, value))
      available(session.userId); rate(`turn:${session.userId}`, 30)
      const summary = body.intent === 'summary' || isSummaryRequest(message)
      if (!summary) withinBudget(session.userId)
      const boundary = assessTutorMessage(message, { language: selectedLanguage, scope: 'question' })
      if (boundary) throw new AppError(422, 'CONVERSATION_BOUNDARY', boundary.reply)
      const controller = new AbortController()
      const operation = { sessionToken: session.token, cancel: () => controller.abort() }
      active.set(session.userId, operation)
      const onClose = () => { if (!res.writableEnded) controller.abort() }
      res.on('close', onClose)
      try {
        const shared = summary ? question : withCachedVisual(store, question, effectiveMode(question, requestedMode))
        const history = summary ? [] : store.listMessages(session.userId, value.id)
        const picture = summary ? null : pictureOf(question, { mode: effectiveMode(question, requestedMode), onUsage: countUsage(session.userId) })
        const reply = summary ? progressReply(store.getProgress(session.userId), selectedLanguage, message) : await textProvider(config, {
          question: shared, message, history,
          mode: requestedMode, language: selectedLanguage, teachingStyle: style, learnerProfile, signal: controller.signal, onUsage: countUsage(session.userId),
        })
        const answer = withPicture(reply, await picture, message, history)
        if (!summary) reuseDiagram(shared, message, answer, requestedMode)
        if (controller.signal.aborted) return json(res, 409, { error: { code: 'CANCELLED', message: 'This reply was stopped because the session changed.' } })
        store.commitTurn(session.userId, value.id, clientTurnId, { userText: message, assistantText: answer, mode: summary ? 'SUMMARY' : 'TEXT', hintOnly: effectiveMode(question, requestedMode) === 'hint' })
        return json(res, 200, view(session.userId, value))
      } finally {
        res.off('close', onClose)
        if (active.get(session.userId) === operation) active.delete(session.userId)
      }
    }
    if (match[2] === 'voice-ticket') {
      keys(body, ['voice', 'language', 'mode', 'teachingStyle', 'fallbackTeachingStyle', 'fallbackVoice', 'activeSeconds'])
      const selectedMode = mode(body.mode)
      const learnerProfile = store.getLearningProfile(session.userId, { topic: question.topic })
      const { selectedLanguage, style, voice } = resolvePreferences(body, config, learnerProfile, { tone: resolveQuestionTone(store, session.userId, question.id, body.activeSeconds).style })
      if (!VOICES.includes(voice)) throw new AppError(400, 'INVALID_VOICE', 'Choose a supported voice.')
      if (config.provider === 'mock') throw new AppError(409, 'MOCK_VOICE_UNAVAILABLE', 'Mock mode tests the interface and saved references. Set CLY_PROVIDER=gemini and a Gemini API key to test real voice.')
      if (!config.apiKey) throw new AppError(503, 'GEMINI_KEY_MISSING', 'Set GEMINI_API_KEY on the server and restart Cly before starting voice.')
      // Checked here too, so the learner sees the daily-limit message; a WebSocket refusal has no text.
      available(session.userId); withinBudget(session.userId); rate(`voice:${session.userId}`, 10)
      const now = Date.now()
      for (const [ticket, item] of tickets) if (item.expiresAt < now) tickets.delete(ticket)
      // Replace unused tickets for this session; a repeated button press cannot grow memory.
      for (const [ticket, item] of tickets) if (item.sessionToken === session.token) tickets.delete(ticket)
      const ticket = randomBytes(32).toString('base64url')
      tickets.set(ticket, { sessionToken: session.token, userId: session.userId, conversationId: value.id, expiresAt: now + 30_000, voice, language: selectedLanguage, mode: selectedMode, teachingStyle: style, preferenceInputs: preferenceInputs(body) })
      return json(res, 200, { ticket, wsPath: `${PREFIX}/live?ticket=${ticket}`, expiresIn: 30 })
    }
    throw new AppError(404, 'NOT_FOUND', 'This endpoint does not exist.')
  }

  async function staticFile(req, res, url) {
    if (!['GET', 'HEAD'].includes(req.method)) throw new AppError(405, 'METHOD_NOT_ALLOWED', 'This method is not supported.')
    let path
    try { path = decodeURIComponent(url.pathname) } catch { throw new AppError(400, 'INVALID_PATH', 'Invalid path.') }
    if (path.includes('\\') || path.includes('\0') || path.split('/').some(p => p.startsWith('.'))) throw new AppError(404, 'NOT_FOUND', 'File not found.')
    const base = resolve(config.root, 'dist')
    const file = resolve(base, path === '/' ? 'index.html' : `.${path}`)
    if (!file.startsWith(base + sep) || !MIME[extname(file)]) throw new AppError(404, 'NOT_FOUND', 'File not found.')
    try {
      const info = await stat(file)
      if (!info.isFile() || info.size > 12 * 1024 * 1024) throw new Error()
      res.setHeader('content-type', MIME[extname(file)])
      res.setHeader('cache-control', extname(file) === '.html' ? 'no-store' : 'public, max-age=3600')
      res.writeHead(200)
      return res.end(req.method === 'HEAD' ? undefined : await readFile(file))
    } catch {
      if (path === '/') throw new AppError(503, 'BUILD_REQUIRED', 'Run npm install and npm run build, then restart Cly.')
      throw new AppError(404, 'NOT_FOUND', 'File not found.')
    }
  }

  const server = http.createServer(async (req, res) => {
    res.setHeader('x-content-type-options', 'nosniff')
    res.setHeader('referrer-policy', 'no-referrer')
    res.setHeader('permissions-policy', 'microphone=(self), camera=()')
    res.setHeader('x-frame-options', 'SAMEORIGIN')
    try {
      checkHost(req)
      const url = new URL(req.url, 'http://localhost')
      if (url.pathname.startsWith(PREFIX + '/') || url.pathname === PREFIX) await handleApi(req, res, url)
      else await staticFile(req, res, url)
    } catch (error) {
      if (error instanceof AppError || error instanceof ProviderError || (error?.name === 'StoreError' && Number.isInteger(error.status))) {
        json(res, error.status, { error: { code: error.code, message: error.message } })
      } else {
        // No request bodies, provider payloads or credentials are logged.
        console.error('Cly request failed unexpectedly; no request content was logged.')
        json(res, 500, { error: { code: 'INTERNAL_ERROR', message: 'Cly could not complete this request. Please try again.' } })
      }
    }
  })
  server.requestTimeout = 125_000
  server.headersTimeout = 15_000
  server.keepAliveTimeout = 5000
  server.on('upgrade', (req, socket, head) => {
    try {
      checkHost(req); checkOrigin(req)
      const url = new URL(req.url, 'http://localhost')
      if (url.pathname !== `${PREFIX}/live`) throw new AppError(404, 'NOT_FOUND', 'Endpoint not found.')
      const session = auth(req)
      const ticket = url.searchParams.get('ticket')
      const item = tickets.get(ticket)
      if (!item || item.expiresAt < Date.now() || item.sessionToken !== session.token || item.userId !== session.userId) throw new AppError(401, 'INVALID_TICKET', 'Voice ticket expired. Start voice again.')
      tickets.delete(ticket)
      available(session.userId); withinBudget(session.userId)
      let liveContext; let settings
      if (item.scope === 'dashboard') {
        dashboardAccess(session)
        if (config.mode === 'site' && session.dashboard.voiceAvailable !== true) throw new AppError(403, 'VOICE_UNAVAILABLE', 'Voice is not available for this dashboard account.')
        if (!store.getDashboardConversation(session.userId, item.conversationId)) throw new AppError(404, 'NOT_FOUND', 'That dashboard conversation is unavailable.')
        const learnerProfile = store.getLearningProfile(session.userId)
        settings = resolvePreferences(item.preferenceInputs || {}, config, learnerProfile)
        liveContext = {
          systemInstruction: buildDashboardInstruction(dashboardOverview(session), { language: settings.selectedLanguage, voice: true, teachingStyle: settings.style, learnerProfile }),
          history: boundedHistory(store.listDashboardMessages(session.userId, item.conversationId)),
          getProgress: () => dashboardProgressForTool(dashboardOverview(session)),
          onTranscript: record => store.appendDashboardMessage(session.userId, item.conversationId, {
            role: record.role, contentMarkdown: record.text, mode: record.role === 'USER' && isSummaryRequest(record.text) ? 'SUMMARY' : 'VOICE', interrupted: record.interrupted, math: record.math,
          }),
        }
      } else {
        const { question } = conversation(session.userId, item.conversationId)
        questionAccess(session, question.id)
        const learnerProfile = store.getLearningProfile(session.userId, { topic: question.topic })
        settings = resolvePreferences(item.preferenceInputs || {}, config, learnerProfile, { tone: resolveQuestionTone(store, session.userId, question.id, item.preferenceInputs?.activeSeconds).style })
        const messages = store.listMessages(session.userId, item.conversationId)
        const visualQuestion = effectiveMode(question, item.mode) === 'hint' ? { ...question, mode: 'hint' } : withCachedVisual(store, question, item.mode)
        liveContext = {
          systemInstruction: [buildTutorInstruction(question, { mode: item.mode, language: settings.selectedLanguage, voice: true, teachingStyle: settings.style, learnerProfile, explanationFeedback: latestExplanationFeedback(messages, { hint: effectiveMode(question, item.mode) === 'hint' }) }), objectsNote(visualQuestion, { voice: true }), storedDiagramNote(visualQuestion, { voice: true })].filter(Boolean).join('\n\n'),
          visualQuestion,
          picture: pictureOf(question, { mode: effectiveMode(question, item.mode), onUsage: countUsage(session.userId) }),
          onVisual: (visual, request) => rememberDiagram(store, question, request, visual, effectiveMode(question, item.mode)),
          ...(item.preferenceInputs?.teachingStyle === undefined ? {initialActiveSeconds:item.preferenceInputs?.activeSeconds,getTeachingTone:seconds=>resolveQuestionTone(store,session.userId,question.id,seconds).style}:{}),
          history: boundedHistory(messages, { hint: effectiveMode(question, item.mode) === 'hint' }),
          getProgress: () => store.getProgress(session.userId),
          onTranscript: record => store.appendMessage(session.userId, item.conversationId, {
            role: record.role, contentMarkdown: record.text, mode: record.role === 'USER' && isSummaryRequest(record.text) ? 'SUMMARY' : 'VOICE', interrupted: record.interrupted,
            countDoubt: record.role === 'USER' && !isSummaryRequest(record.text), hintOnly: effectiveMode(question, item.mode) === 'hint', math: record.math,
          }),
        }
      }
      const operation = { sessionToken: session.token, cancel: () => socket.destroy() }
      active.set(session.userId, operation)
      const release = () => { if (active.get(session.userId) === operation) active.delete(session.userId) }
      let started = false
      socket.once('close', () => { if (!started) release() })
      wss.handleUpgrade(req, socket, head, client => {
        try {
          started = true
          const handle = liveFactory(client, {
            apiKey: config.apiKey, model: config.liveModel, voice: settings.voice, cost: config.voiceCost, onUsage: countUsage(session.userId),
            section: item.scope === 'dashboard' ? 'dashboard' : usageSection(liveContext.visualQuestion),
            language: settings.selectedLanguage, scope: item.scope === 'dashboard' ? 'dashboard' : 'question',
            ...liveContext,
            onDone: release,
            idleMs: config.voiceIdleMs ?? null,
            maxSessionMs: Math.max(1, Math.min(config.voiceMaxMs || Infinity, session.expiresAt - Date.now())),
          })
          operation.cancel = () => handle.close('ended')
        } catch {
          release(); client.close(1011, 'Voice could not start.')
        }
      })
    } catch (error) {
      const status = error instanceof AppError ? error.status : 400
      socket.write(`HTTP/1.1 ${status} Rejected\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
      socket.destroy()
    }
  })

  return {
    server, store, config,
    async close() {
      await Promise.allSettled([...active.values()].map(operation => operation.cancel()))
      for (const socket of wss.clients) socket.terminate()
      await new Promise(resolve => { if (!server.listening) return resolve(); server.close(resolve); server.closeAllConnections() })
      wss.close()
      if (!suppliedStore) store.close()
    },
  }
}
