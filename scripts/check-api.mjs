import { loadLocalEnv, loadConfig } from '../server/config.mjs'
import { readGeminiFailure, logGeminiFailure } from '../server/gemini-errors.mjs'

// Default is metadata only. --generate opts into two tiny synthetic text requests.
let failed = false
try {
  loadLocalEnv()
  const config = loadConfig()
  if (!config.apiKey) throw new Error('Add GEMINI_API_KEY to .env first.')
  const headers = { 'x-goog-api-key': config.apiKey, 'content-type': 'application/json' }
  const url = model => 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model)
  async function check(model, stage, body) {
    try {
      const response = await fetch(url(model) + (body ? ':generateContent' : ''), {
        headers, redirect: 'error', signal: AbortSignal.timeout(20000),
        ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
      })
      if (!response.ok) {
        const facts = await readGeminiFailure(response)
        logGeminiFailure('cly_api_probe_failure', { ...facts, stage }, model)
        failed = true
        return
      }
      // A successful HTTP response is not necessarily a completed answer.
      if (body) {
        const data = await response.json()
        const candidate = data?.candidates?.[0]
        const output = candidate?.content?.parts?.filter(x => !x.thought && typeof x.text === 'string').map(x => x.text).join('')
        let ok = candidate?.finishReason === 'STOP' && Boolean(output?.trim())
        if (ok && stage === 'structured_generation') {
          try { const parsed = JSON.parse(output); ok = typeof parsed?.answer === 'string' && Boolean(parsed.answer.trim()) && Object.keys(parsed).length === 1 } catch { ok = false }
        }
        if (!ok) { failed = true; console.log(JSON.stringify({ stage, result: 'incomplete_or_invalid_reply' })); return }
      } else await response.body?.cancel()
      console.log(JSON.stringify({ stage, result: 'passed' }))
    } catch { failed = true; console.log(JSON.stringify({ stage, result: 'connection_or_timeout' })) }
  }
  await check(config.textModel, 'text_metadata')
  await check(config.liveModel, 'live_metadata')
  if (process.argv.includes('--generate')) {
    const contents = [{ role: 'user', parts: [{ text: 'What is 2 + 2? Reply briefly.' }] }]
    await check(config.textModel, 'minimal_generation', { contents, generationConfig: { maxOutputTokens: 256 } })
    await check(config.textModel, 'structured_generation', { contents, generationConfig: { maxOutputTokens: 512, responseMimeType: 'application/json', responseJsonSchema: { type: 'object', properties: { answer: { type: 'string' } }, required: ['answer'], additionalProperties: false } } })
  }
  console.log('Metadata success does not prove inference access. Generation probes consume quota; never include learner data.')
} catch (error) {
  console.error(/^(Add GEMINI|CLY_|GEMINI_|Site mode|Demo mode)/.test(error?.message || '') ? error.message : 'Could not check Gemini access. Check the internet connection and server configuration.')
  failed = true
}
if (failed) process.exitCode = 1
