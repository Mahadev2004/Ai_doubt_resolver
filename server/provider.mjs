import { readGeminiFailure, logGeminiFailure } from './gemini-errors.mjs'
import { buildTutorInstruction, boundedHistory, effectiveMode } from './policy.mjs'
import { buildDashboardInstruction, mockDashboardReply } from './dashboard.mjs'
import { latestExplanationFeedback } from './personalization.mjs'

export class ProviderError extends Error {
  constructor(code, message, status = 502) { super(message); this.name = 'ProviderError'; this.code = code; this.status = status }
}

export function safeProviderError(status, facts = {}) {
  if (facts.category === 'unsupported_location') return new ProviderError('GEMINI_REGION', 'Gemini is not available from the server region that handled this request. The site owner must route Gemini traffic through a supported region.', 503)
  if (facts.category === 'billing_or_tier') return new ProviderError('GEMINI_BILLING', 'The Gemini project reported a billing or tier restriction. The site owner must check project eligibility.', 503)
  if (facts.category === 'authentication') return new ProviderError('GEMINI_AUTH', 'Gemini did not accept the server credentials. The site owner must check API access.')
  if (facts.category === 'permission') return new ProviderError('GEMINI_PERMISSION', 'The Gemini project does not have access to this request. The site owner must check model access and restrictions.')
  if (facts.category === 'quota') return new ProviderError('GEMINI_QUOTA', 'Gemini quota or rate limit reached. Try again later.', 429)
  if (facts.category === 'model_not_found') return new ProviderError('GEMINI_MODEL', 'The configured Gemini model is unavailable to this project.')
  if (status === 400) return new ProviderError('GEMINI_REQUEST_REJECTED', 'Google rejected the request. Check the configured model and Gemini Developer API key; the server does not use Vertex credentials.')
  if (status === 401) return new ProviderError('GEMINI_AUTH', 'Google did not accept this Gemini API key. Check GEMINI_API_KEY on the server.')
  if (status === 403) return new ProviderError('GEMINI_PERMISSION', 'This key cannot access the configured Gemini model. Check its API restrictions, project permissions and region.')
  if (status === 404) return new ProviderError('GEMINI_MODEL', 'The configured Gemini model is unavailable to this project. Check CLY_TEXT_MODEL and model access.')
  if (status === 429) return new ProviderError('GEMINI_QUOTA', 'Gemini quota or rate limit reached. Check the project quota and billing, then retry later.', 429)
  if (status >= 500) return new ProviderError('GEMINI_UNAVAILABLE', 'Google is temporarily unavailable. Please retry in a moment.')
  return new ProviderError('GEMINI_ERROR', 'Gemini could not complete this reply. Check the API configuration and try again.')
}

async function boundedBody(response, limit = 256 * 1024) {
  if (Number(response.headers.get('content-length')) > limit) { await response.body?.cancel(); throw new ProviderError('GEMINI_RESPONSE_SIZE', 'Gemini returned an unexpectedly large response.') }
  const reader = response.body?.getReader()
  if (!reader) throw new ProviderError('GEMINI_RESPONSE', 'Gemini returned an empty response.')
  const chunks = []; let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > limit) { await reader.cancel(); throw new ProviderError('GEMINI_RESPONSE_SIZE', 'Gemini returned an unexpectedly large response.') }
      chunks.push(value)
    }
  } finally { reader.releaseLock() }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) }
  catch { throw new ProviderError('GEMINI_RESPONSE', 'Gemini returned an unreadable response. Please try again.') }
}

export function parseTextResponse(data) {
  if (data?.promptFeedback?.blockReason) throw new ProviderError('GEMINI_BLOCKED', 'Gemini could not answer that request. Please rephrase the doubt.')
  const candidate = data?.candidates?.[0]
  if (!candidate || candidate.finishReason !== 'STOP') {
    if (candidate?.finishReason === 'MAX_TOKENS') throw new ProviderError('GEMINI_INCOMPLETE', 'The explanation was cut short. Ask about one step at a time or increase the server response budget.')
    throw new ProviderError('GEMINI_INCOMPLETE', 'Gemini did not return a complete explanation. Please rephrase the doubt and retry.')
  }
  const parts = candidate.content?.parts
  if (!Array.isArray(parts) || parts.some(part => part.functionCall || part.inlineData)) throw new ProviderError('GEMINI_FORMAT', 'Gemini returned an unexpected reply format. Please retry.')
  const raw = parts.filter(part => !part.thought && typeof part.text === 'string').map(part => part.text).join('')
  let parsed
  try { parsed = JSON.parse(raw) } catch { throw new ProviderError('GEMINI_FORMAT', 'Gemini returned an invalid reply format. Please retry.') }
  if (!parsed || Array.isArray(parsed) || Object.keys(parsed).length !== 1 || typeof parsed.answer !== 'string' || !parsed.answer.trim() || parsed.answer.length > 9000) throw new ProviderError('GEMINI_FORMAT', 'Gemini returned an invalid reply format. Please retry.')
  // UI also renders through a text/math renderer; never execute provider HTML.
  if (/<\/?(?:script|iframe|object|embed|style|img|svg)\b/i.test(parsed.answer)) throw new ProviderError('GEMINI_FORMAT', 'Gemini returned an unsupported reply format. Please retry.')
  return parsed.answer.trim()
}

export function buildTextRequest(question, message, history, options = {}) {
  const previous = boundedHistory(history, { hint: effectiveMode(question, options.mode) === 'hint' })
  const explanationFeedback = options.explanationFeedback === undefined
    ? latestExplanationFeedback(history, { hint: effectiveMode(question, options.mode) === 'hint' }) : options.explanationFeedback
  return {
    systemInstruction: { parts: [{ text: buildTutorInstruction(question, { ...options, explanationFeedback }) }] },
    contents: [...previous.map(turn => ({ role: turn.role, parts: [{ text: turn.text }] })), { role: 'user', parts: [{ text: message }] }],
    generationConfig: {
      maxOutputTokens: 4096,
      responseMimeType: 'application/json',
      responseJsonSchema: { type: 'object', properties: { answer: { type: 'string' } }, required: ['answer'], additionalProperties: false },
    },
  }
}

export function buildDashboardTextRequest(dashboard, message, history, { language = 'auto', teachingStyle = 'moderate', learnerProfile } = {}) {
  const previous = boundedHistory(history)
  return {
    systemInstruction: { parts: [{ text: buildDashboardInstruction(dashboard, { language, teachingStyle, learnerProfile }) }] },
    contents: [...previous.map(turn => ({ role: turn.role, parts: [{ text: turn.text }] })), { role: 'user', parts: [{ text: message }] }],
    generationConfig: {
      maxOutputTokens: 4096, responseMimeType: 'application/json',
      responseJsonSchema: { type: 'object', properties: { answer: { type: 'string' } }, required: ['answer'], additionalProperties: false },
    },
  }
}

export async function generateText(config, { question, dashboard, message, history = [], mode = 'explain', language = 'auto', teachingStyle = config.teachingStyle ?? 'moderate', learnerProfile, explanationFeedback, signal }, { fetchImpl = globalThis.fetch } = {}) {
  if (config.provider === 'mock') return dashboard ? mockDashboardReply(dashboard) : mockReply(question, message, mode)
  if (!config.apiKey) throw new ProviderError('GEMINI_KEY_MISSING', 'Set GEMINI_API_KEY in the server .env file, then restart Cly. Use the clearly labelled mock mode only for interface testing.', 503)
  const timeout = AbortSignal.timeout(config.textTimeoutMs)
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout
  try {
    const response = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.textModel)}:generateContent`, {
      method: 'POST', redirect: 'error', signal: combined,
      headers: { 'content-type': 'application/json', 'x-goog-api-key': config.apiKey },
      body: JSON.stringify(dashboard ? buildDashboardTextRequest(dashboard, message, history, { language, teachingStyle, learnerProfile }) : buildTextRequest(question, message, history, { mode, language, teachingStyle, learnerProfile, explanationFeedback })),
    })
    if (!response.ok) {
      const facts = await readGeminiFailure(response)
      logGeminiFailure('cly_text_provider_failure', facts, config.textModel)
      if (combined.aborted) throw new ProviderError(signal?.aborted ? 'CANCELLED' : 'GEMINI_TIMEOUT', signal?.aborted ? 'This reply was stopped.' : 'Gemini took too long to reply.', signal?.aborted ? 499 : 504)
      throw safeProviderError(response.status, facts)
    }
    return parseTextResponse(await boundedBody(response))
  } catch (error) {
    if (error instanceof ProviderError) throw error
    if (signal?.aborted) throw new ProviderError('CANCELLED', 'This reply was stopped.', 499)
    if (timeout.aborted) throw new ProviderError('GEMINI_TIMEOUT', 'Gemini took too long to reply. Ask again or try a shorter doubt.', 504)
    throw new ProviderError('GEMINI_CONNECTION', 'Could not reach Gemini. Check this computer’s internet connection and server configuration.')
  }
}

function mockReply(question, message, mode) {
  const prefix = '**Mock demonstration. This is a saved reference, not a Gemini response.**\n\n'
  if (effectiveMode(question, mode) === 'hint') {
    const hint = question.referenceStatus === 'needs_review'
      ? 'This item has a source ambiguity. Compare the supplied wording carefully and avoid assuming there is one verified answer.'
      : question.section === 'VARC'
        ? 'Find the relevant sentence or connecting phrase, then compare what each option adds, changes or leaves out.'
        : question.section === 'DILR'
          ? 'List the given constraints and identify one total or relation that connects them. Keep the chart row and column meanings clear.'
          : 'Look for the repeated quantity or the constraint that connects the given values.'
    return prefix + hint + ' This mock checks the hint flow; use Gemini mode to evaluate a real hint.'
  }
  if (question.id === 'q01' && /why|difference|b\s*[-−]\s*c|combine|kyu/i.test(message)) return prefix + 'Both equations use b and c only through their difference, b − c. Calling it d leaves two unknown quantities, a and d. We can solve for those without finding b and c separately.'
  const steps = (question.solution_steps || []).map((step, i) => typeof step === 'string' ? `${i + 1}. ${step}` : `${i + 1}. ${step.explanation}${step.expression ? `\n   ${step.expression}` : ''}`).join('\n\n')
  if (question.referenceStatus === 'needs_review') return prefix + `**Source review needed.** ${question.referenceNote || 'This question or its supplied key has an unresolved ambiguity.'}\n\n${steps}\n\nThe supplied key is not being treated as a unique verified answer.`
  return prefix + (steps ? `${steps}\n\n**Answer: ${question.answer || 'see the final step'}.**` : 'This host question has no reference solution in the test data. Connect Gemini to test its explanation.')
}