// Only allowlisted facts may leave the server; never log upstream messages, prompts or keys.
const STATUSES = new Set(['INVALID_ARGUMENT','FAILED_PRECONDITION','UNAUTHENTICATED','PERMISSION_DENIED','NOT_FOUND','RESOURCE_EXHAUSTED','UNAVAILABLE','INTERNAL','DEADLINE_EXCEEDED'])
const REASONS = new Set(['API_KEY_INVALID','API_KEY_EXPIRED','API_KEY_SERVICE_BLOCKED','API_KEY_HTTP_REFERRER_BLOCKED','API_KEY_IP_ADDRESS_BLOCKED','API_KEY_ANDROID_APP_BLOCKED','API_KEY_IOS_APP_BLOCKED','SERVICE_DISABLED','BILLING_DISABLED','BILLING_NOT_ENABLED','QUOTA_EXCEEDED','RATE_LIMIT_EXCEEDED','RESOURCE_QUOTA_EXCEEDED','CONSUMER_INVALID','ACCESS_TOKEN_SCOPE_INSUFFICIENT'])
const AUTH = new Set(['API_KEY_INVALID','API_KEY_EXPIRED','API_KEY_SERVICE_BLOCKED','API_KEY_HTTP_REFERRER_BLOCKED','API_KEY_IP_ADDRESS_BLOCKED','API_KEY_ANDROID_APP_BLOCKED','API_KEY_IOS_APP_BLOCKED','CONSUMER_INVALID','ACCESS_TOKEN_SCOPE_INSUFFICIENT'])
const BILLING = new Set(['BILLING_DISABLED','BILLING_NOT_ENABLED'])
const QUOTA = new Set(['QUOTA_EXCEEDED','RATE_LIMIT_EXCEEDED','RESOURCE_QUOTA_EXCEEDED'])
const FIELDS = ['responseJsonSchema','responseSchema','additionalProperties','historyConfig','initialHistoryInClientContent','contextWindowCompression','realtimeInputConfig','automaticActivityDetection','activityHandling','functionDeclarations','behavior','maxOutputTokens','speechConfig','voiceName','inputAudioTranscription','outputAudioTranscription']
export function geminiFailureFacts({ httpStatus, error = {}, closeCode, reason } = {}) {
  const status = Number.isInteger(httpStatus) && httpStatus >= 400 && httpStatus <= 599 ? httpStatus : undefined
  const close = Number.isInteger(closeCode) && closeCode >= 1000 && closeCode <= 4999 ? closeCode : undefined
  const providerStatus = STATUSES.has(error?.status) ? error.status : STATUSES.has(error?.code) ? error.code : undefined
  const details = Array.isArray(error?.details) ? error.details.slice(0, 12) : []
  const providerReason = details.map(x => x?.reason).find(x => REASONS.has(x))
  const message = (typeof error?.message === 'string' ? error.message.slice(0, 2048) : '') + '\n' + (typeof reason === 'string' ? reason.slice(0, 2048) : '')
  let category = 'unknown'
  // Google refuses some server egress regions (for example Hong Kong) with HTTP 400 FAILED_PRECONDITION or Live close 1007.
  if (/\buser location is not supported\b|\blocation is not supported for the api use\b/i.test(message)) category = 'unsupported_location'
  // An explicit HTTP status from Google outranks free text in the message, which can be stale or generic.
  else if (status === 401) category = 'authentication'
  else if (status === 403) category = AUTH.has(providerReason) ? 'authentication' : BILLING.has(providerReason) ? 'billing_or_tier' : 'permission'
  else if (status === 429) category = BILLING.has(providerReason) ? 'billing_or_tier' : 'quota'
  else if (status === 404) category = 'model_not_found'
  else if (status >= 500) category = 'temporary'
  else if (AUTH.has(providerReason) || status === 401 || providerStatus === 'UNAUTHENTICATED' || /\b(?:invalid api key|api key (?:is )?(?:not valid|invalid|expired|reported as leaked)|api key has expired)\b/i.test(message)) category = 'authentication'
  else if (BILLING.has(providerReason) || /\b(?:billing (?:is )?(?:disabled|not enabled|required)|(?:enable|set up) billing|free tier is not available|free tier (?:is )?not supported|paid tier (?:is )?required)\b/i.test(message)) category = 'billing_or_tier'
  else if (status === 429 || close === 1013 || providerStatus === 'RESOURCE_EXHAUSTED' || QUOTA.has(providerReason) || /\bRESOURCE_EXHAUSTED\b|\b(?:quota|rate limit)\b[^\r\n]{0,80}\b(?:exceeded|exhausted|reached)\b/i.test(message)) category = 'quota'
  else if (status === 403 || providerStatus === 'PERMISSION_DENIED' || providerReason === 'SERVICE_DISABLED' || /\bPERMISSION_DENIED\b|\bpermission denied\b|\byour project has been denied access\b/i.test(message)) category = 'permission'
  else if (status === 404 || providerStatus === 'NOT_FOUND') category = 'model_not_found'
  else if (status >= 500 || providerStatus === 'UNAVAILABLE' || providerStatus === 'INTERNAL' || providerStatus === 'DEADLINE_EXCEEDED') category = 'temporary'
  else if (status === 400 || close === 1007 || providerStatus === 'INVALID_ARGUMENT' || providerStatus === 'FAILED_PRECONDITION') category = 'configuration_or_precondition'
  const field = category === 'configuration_or_precondition' && /\b(?:unknown|unsupported|invalid|unrecognized|not supported|not allowed)\b/i.test(message) ? FIELDS.find(x => message.includes(x)) : undefined
  return { category, ...(status ? { httpStatus: status } : {}), ...(close ? { closeCode: close } : {}), ...(providerStatus ? { providerStatus } : {}), ...(providerReason ? { providerReason } : {}), ...(field ? { field } : {}) }
}

export async function readGeminiFailure(response, limit = 16384) {
  const fallback = () => geminiFailureFacts({ httpStatus: response.status })
  let reader
  try {
    if (Number(response.headers.get('content-length')) > limit) { await response.body?.cancel(); return fallback() }
    reader = response.body?.getReader()
    if (!reader) return fallback()
    const chunks = []; let size = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > limit) { await reader.cancel(); return fallback() }
      chunks.push(value)
    }
    const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    return geminiFailureFacts({ httpStatus: response.status, error: payload?.error })
  } catch { return fallback() }
  finally { reader?.releaseLock() }
}

export function logGeminiFailure(event, facts, model) {
  const safeModel = typeof model === 'string' && /^gemini-[a-z0-9.-]{1,93}$/.test(model) ? model : 'unknown'
  try { console.info(JSON.stringify({ event, model: safeModel, ...facts })) } catch { /* diagnostics must never break replies */ }
}
