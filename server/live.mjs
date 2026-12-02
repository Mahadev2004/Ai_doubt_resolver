import { geminiFailureFacts, logGeminiFailure } from './gemini-errors.mjs';
import WebSocket from 'ws';
import { normalizeMath, MATH_LIMITS } from './math.mjs';
import { normalizeDashboardToolFacts } from './dashboard.mjs';
import { assessTutorMessage } from './conduct.mjs';
import { normalizeMathTranscript } from '../src/lib/math-transcript.mjs';

// Original Cly implementation of the public Gemini Live protocol. No Mark code.
export const LIVE_ENDPOINT = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';
const OPEN = 1;
const CONNECTING = 0;
const MAX_CLIENT_BYTES = 32 * 1024;
const MAX_PROVIDER_BYTES = 1024 * 1024;
const MAX_BUFFERED_BYTES = 512 * 1024;
const MAX_TRANSCRIPT = 6000;
const MAX_PENDING_EVENTS = 64;
const TOOL_NAME = 'get_progress_summary';
const MATH_TOOL_NAME = 'show_math';

class LiveInputError extends Error {
  constructor(message = 'The voice message was not valid.') {
    super(message);
    this.code = 'LIVE_INVALID_INPUT';
  }
}

function plainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function exactKeys(value, allowed) {
  return Object.keys(value).every((key) => allowed.includes(key));
}

// Supported tool arguments are flat records. JSON property order must not turn
// an otherwise identical replay into a conflicting action.
function toolArgumentsKey(value) {
  return JSON.stringify(plainObject(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))
    : value);
}

function decodeAudio(value, maxBytes) {
  if (typeof value !== 'string' || value.length === 0 || value.length > Math.ceil(maxBytes / 3) * 4) return null;
  if (value.length % 4 !== 0 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) return null;
  const decoded = Buffer.from(value, 'base64');
  if (!decoded.length || decoded.length > maxBytes || decoded.length % 2 || decoded.toString('base64') !== value) return null;
  return decoded;
}

/** Validate the small public browser protocol; setup/tool/proxy payloads cannot pass. */
export function parseClientMessage(raw, isBinary = false) {
  if (isBinary) throw new LiveInputError();
  const bytes = typeof raw === 'string' ? Buffer.byteLength(raw) : raw?.byteLength;
  if (!Number.isFinite(bytes) || bytes > MAX_CLIENT_BYTES) throw new LiveInputError();
  let value;
  try { value = JSON.parse(typeof raw === 'string' ? raw : Buffer.from(raw).toString('utf8')); }
  catch { throw new LiveInputError(); }
  if (!plainObject(value)) throw new LiveInputError();
  if (value.type === 'stop' && exactKeys(value, ['type'])) return { type: 'stop' };
  if (value.type === 'text' && exactKeys(value, ['type', 'text']) && typeof value.text === 'string') {
    const text = value.text.trim();
    if (text && text.length <= 2000 && !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text)) return { type: 'text', text };
  }
  if (value.type === 'audio' && exactKeys(value, ['type', 'data', 'sampleRate']) && value.sampleRate === 16000) {
    const audio = decodeAudio(value.data, 16000);
    if (audio) return { type: 'audio', data: value.data, sampleRate: 16000, byteLength: audio.length };
  }
  throw new LiveInputError();
}

const LIVE_ERROR_MESSAGES = Object.freeze({
  LIVE_REGION_UNAVAILABLE: 'Gemini voice is not available from the server region that handled this session. The site owner must route Gemini traffic through a supported region.',
  LIVE_ACCESS_DENIED: 'Gemini voice access was denied. Check the server API key, API restrictions and access to the configured Live model.',
  LIVE_RATE_LIMITED: 'Gemini voice quota or rate limit was reached. Check your project limits, then try again later.',
  LIVE_CONFIG_REJECTED: 'Gemini rejected the configured voice model or session format. Check CLY_LIVE_MODEL and the server setup.',
  LIVE_SESSION_REJECTED: 'Gemini rejected the voice session. Check the configured Live model, voice and session settings, then try again.',
  LIVE_UNAVAILABLE: 'The Gemini voice connection ended unexpectedly. Your saved conversation is available; start voice again to continue.',
});
const PROVIDER_STATUS_CODES = new Map([
  ['PERMISSION_DENIED', 'LIVE_ACCESS_DENIED'], ['UNAUTHENTICATED', 'LIVE_ACCESS_DENIED'],
  ['RESOURCE_EXHAUSTED', 'LIVE_RATE_LIMITED'],
  ['INVALID_ARGUMENT', 'LIVE_CONFIG_REJECTED'], ['NOT_FOUND', 'LIVE_CONFIG_REJECTED'], ['FAILED_PRECONDITION', 'LIVE_CONFIG_REJECTED'],
]);

function numericStatus(value) {
  return (typeof value === 'number' && Number.isSafeInteger(value)) || (typeof value === 'string' && /^\d{3,4}$/.test(value)) ? Number(value) : undefined;
}

function providerReasonText(error) {
  const reason = Buffer.isBuffer(error?.reason) ? error.reason.subarray(0, 2048).toString('utf8')
    : typeof error?.reason === 'string' ? error.reason.slice(0, 2048) : '';
  const message = typeof error?.message === 'string' ? error.message.slice(0, 2048) : '';
  return `${reason}\n${message}`;
}

function invalidApiKeyReason(text) {
  return /\b(?:invalid api key|api key (?:is )?(?:not valid|invalid|expired)|api key has expired)\b/i.test(text);
}

/** Provider text is used only to recognize a few explicit rejection categories. */
function reasonCategory(error) {
  const text = providerReasonText(error);
  for (const [status, code] of PROVIDER_STATUS_CODES) if (new RegExp(`\\b${status}\\b`).test(text)) return code;
  if (/\b(?:models?|voices?)\b[^\r\n]{0,160}\b(?:not found|not supported|does not exist)\b|\bunsupported (?:model|voice|field)\b|\bunknown (?:field|name)\b|\binvalid (?:argument|setup|configuration)\b/i.test(text)) return 'LIVE_CONFIG_REJECTED';
  if (/\b(?:quota|rate limit)\b[^\r\n]{0,80}\b(?:exceeded|exhausted|reached)\b/i.test(text)) return 'LIVE_RATE_LIMITED';
  if (invalidApiKeyReason(text) || /\bpermission denied\b|\bauthentication (?:failed|required)\b|\byour project has been denied access(?:[.!]|$)/i.test(text)) return 'LIVE_ACCESS_DENIED';
  return undefined;
}

function liveFailureFacts(error = {}) {
  const values = [numericStatus(error?.status), numericStatus(error?.code)];
  return geminiFailureFacts({
    httpStatus: values.find(value => value >= 400 && value <= 599),
    closeCode: numericStatus(error?.closeCode) ?? values.find(value => value >= 1000 && value <= 4999),
    error,
    reason: providerReasonText(error),
  });
}

/** Accept HTTP/provider status/code and optional WS closeCode/reason. Never copy provider details to the browser. */
export function safeLiveError(error = {}) {
  const authored = code => ({ code, message: LIVE_ERROR_MESSAGES[code] });
  const facts = liveFailureFacts(error);
  if (facts.category === 'unsupported_location') return authored('LIVE_REGION_UNAVAILABLE');
  if (facts.category === 'billing_or_tier' || facts.category === 'authentication' || facts.category === 'permission') return authored('LIVE_ACCESS_DENIED');
  if (facts.category === 'quota') return authored('LIVE_RATE_LIMITED');
  // A symbolic status must not hide a usable numeric code in the same payload.
  const values = [numericStatus(error?.status), numericStatus(error?.code)];
  const http = values.find(value => value >= 400 && value <= 599);
  if (http === 401 || http === 403) return authored('LIVE_ACCESS_DENIED');
  if (http === 429) return authored('LIVE_RATE_LIMITED');
  // Google can report an explicitly invalid/expired API key as INVALID_ARGUMENT.
  if (http === 400 && invalidApiKeyReason(providerReasonText(error))) return authored('LIVE_ACCESS_DENIED');
  if (http === 400 || http === 404) return authored('LIVE_CONFIG_REJECTED');
  if (http !== undefined) return authored('LIVE_UNAVAILABLE');
  for (const status of [error?.status, error?.code]) {
    if (PROVIDER_STATUS_CODES.has(status)) return authored(PROVIDER_STATUS_CODES.get(status));
  }
  const closeCode = numericStatus(error?.closeCode) ?? values.find(value => value >= 1000 && value <= 4999);
  if (closeCode === 1007) return authored('LIVE_CONFIG_REJECTED');
  if (closeCode === 1013) return authored('LIVE_RATE_LIMITED');
  const category = reasonCategory(error);
  if (category) return authored(category);
  // RFC 6455 defines 1008 as a generic policy violation, not proof of an auth failure.
  if (closeCode === 1008) return authored('LIVE_SESSION_REJECTED');
  return authored('LIVE_UNAVAILABLE');
}

function parseProviderMessage(raw) {
  const size = typeof raw === 'string' ? Buffer.byteLength(raw) : raw?.byteLength;
  if (!Number.isFinite(size) || size > MAX_PROVIDER_BYTES) return null;
  try {
    const event = JSON.parse(typeof raw === 'string' ? raw : Buffer.from(raw).toString('utf8'));
    return plainObject(event) ? event : null;
  } catch { return null; }
}

function normalizeHistory(history = []) {
  if (!Array.isArray(history)) throw new TypeError('Invalid history.');
  const turns = [];
  let remaining = 18000;
  for (const item of history.slice(-20).reverse()) {
    if (!plainObject(item) || !['user', 'model'].includes(item.role) || typeof item.text !== 'string') continue;
    const limit = Math.min(4000, remaining);
    const source = item.text.trim().slice(0, limit);
    const text = (item.role === 'model' ? normalizeMathTranscript(source) : source).slice(0, limit);
    if (!text) continue;
    turns.unshift({ role: item.role, parts: [{ text }] });
    remaining -= text.length;
    if (remaining === 0) break;
  }
  return turns;
}

export function buildLiveSetup({ model, voice, systemInstruction, history = [] }) {
  const id = String(model ?? '').replace(/^models\//, '');
  if (!/^gemini-[a-z0-9.-]+$/.test(id) || id.length > 100) throw new TypeError('Invalid model.');
  if (!/^[A-Za-z]{2,30}$/.test(voice ?? '')) throw new TypeError('Invalid voice.');
  if (typeof systemInstruction !== 'string' || !systemInstruction.trim() || systemInstruction.length > 65536) throw new TypeError('Invalid tutor instructions.');
  const turns = normalizeHistory(history);
  const setup = {
    model: `models/${id}`,
    generationConfig: {
      responseModalities: ['AUDIO'],
      maxOutputTokens: 3072,
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } },
    },
    systemInstruction: { parts: [{ text: `${systemInstruction}\n\nFor a request about the learner's progress, call get_progress_summary and use only its returned facts. Do not infer mastery from a conversation. The tool has no user identifier: it is already scoped to the signed-in learner. Never claim to have updated progress; this tool is read-only.` }] },
    inputAudioTranscription: {},
    outputAudioTranscription: {},
    realtimeInputConfig: {
      automaticActivityDetection: { disabled: false, prefixPaddingMs: 200, silenceDurationMs: 650 },
      activityHandling: 'START_OF_ACTIVITY_INTERRUPTS',
    },
    contextWindowCompression: { slidingWindow: {} },
    tools: [{ functionDeclarations: [{
      name: TOOL_NAME,
      description: "Read the signed-in learner's recorded Cly progress and summary, only when the learner asks about their progress.",
      behavior: 'BLOCKING',
      parameters: { type: 'OBJECT', properties: {} },
    }, {
      name: MATH_TOOL_NAME,
      description: 'Display the exact symbolic equation you are explaining in the current Cly conversation. Invoke this as a real function call, never as text in your spoken answer or transcript. Use LaTeX without dollar or bracket delimiters, with a short optional caption. Respect hint-only access. Do not read the LaTeX source, arguments or tool name aloud.',
      behavior: 'BLOCKING',
      parameters: { type: 'OBJECT', properties: {
        latex: { type: 'STRING', description: 'Valid LaTeX math without delimiters; use aligned for related steps. At most 2000 characters.' },
        caption: { type: 'STRING', description: 'Optional short plain-text label, at most 160 characters.' },
      }, required: ['latex'] },
    }] }],
  };
  if (turns.length) setup.historyConfig = { initialHistoryInClientContent: true };
  return { setup, turns };
}

function timer(callback, ms) {
  const handle = setTimeout(callback, ms);
  handle.unref?.();
  return handle;
}

async function withDeadline(work, ms = 4000) {
  let handle;
  try {
    return await Promise.race([
      Promise.resolve().then(work),
      new Promise((_, reject) => { handle = timer(() => reject(new Error('Operation timed out.')), ms); }),
    ]);
  } finally { clearTimeout(handle); }
}

function boundedDuration(value, fallback, max) {
  return Number.isFinite(value) ? Math.max(1, Math.min(max, Math.floor(value))) : fallback;
}

function progressForTool(progress) {
  if (!plainObject(progress) || typeof progress.summary !== 'string' || progress.summary.length > 12000) throw new Error('Invalid progress.');
  const result = { summary: progress.summary };
  for (const key of ['totalQuestions', 'discussed', 'understood', 'needsReview', 'doubtsAsked']) {
    if (!Number.isSafeInteger(progress[key]) || progress[key] < 0) throw new Error('Invalid progress.');
    result[key] = progress[key];
  }
  result.items = Array.isArray(progress.items) ? progress.items.slice(0, 100).map((item) => ({
    questionId: String(item.questionId ?? '').slice(0, 150),
    topic: String(item.topic ?? '').slice(0, 200),
    status: ['not_started', 'in_progress', 'understood', 'needs_review'].includes(item.status) ? item.status : 'not_started',
    doubtsAsked: Number.isSafeInteger(item.doubtsAsked) && item.doubtsAsked >= 0 ? item.doubtsAsked : 0,
    lastActivityAt: typeof item.lastActivityAt === 'string' ? item.lastActivityAt.slice(0, 40) : null,
  })) : [];
  if (progress.scope === 'dashboard') Object.assign(result, normalizeDashboardToolFacts(progress));
  return result;
}

/**
 * Attach to an already authenticated browser socket. The HTTP owner binds the
 * conversation, profile and one-active-operation lock before calling this.
 * Returns close(reason), which stops I/O now and resolves after bounded saving.
 */
export function attachLiveSession(client, options) {
  const {
    apiKey, model, voice, systemInstruction, history = [], getProgress,
    onTranscript, onDone, upstreamFactory = (url, config) => new WebSocket(url, config),
  } = options;
  let upstream;
  let closing = false;
  let closed = false;
  let ready = false;
  let finishPromise;
  let processing = Promise.resolve();
  let pendingEvents = 0;
  let receivedProviderError;
  let providerFailureLogged = false;
  function diagnoseProviderFailure(error) {
    if (providerFailureLogged) return;
    providerFailureLogged = true;
    logGeminiFailure('cly_live_provider_failure', { ...liveFailureFacts(error), phase: ready ? 'session' : 'setup' }, model);
  }
  let pendingInputs = 0;
  let inputPackets = 0;
  let inputWindowAt = Date.now();
  let userText = '';
  // Keep provider deltas verbatim until the full turn can be normalized. A
  // display call can arrive across several captions, including inside a TeX command.
  let assistantRawText = '';
  let assistantMath = [];
  let cancelledAssistantMath = [];
  let discardAssistant = false;
  let outputActive = false;
  let setupTimer;
  let sessionTimer;
  let toolCalls = 0;
  let progressCalls = 0;
  const toolResults = new Map();
  const cancelledTools = new Set();
  let inputBudget = 64000;
  let budgetAt = Date.now();
  let setupData;

  function sendClient(event) {
    if (closed || client.readyState !== OPEN) return false;
    if ((client.bufferedAmount ?? 0) > MAX_BUFFERED_BYTES) {
      if (!closing) void finish('slow_client', { code: 'LIVE_SLOW_CLIENT', message: 'Audio playback could not keep up with the connection. Start voice again after checking your connection.' });
      return false;
    }
    try { client.send(JSON.stringify(event)); return true; }
    catch { if (!closing) void finish('client_disconnected'); return false; }
  }

  function sendUpstream(event) {
    if (closing || !upstream || upstream.readyState !== OPEN) return false;
    if ((upstream.bufferedAmount ?? 0) > MAX_BUFFERED_BYTES) {
      void finish('slow_upstream', { code: 'LIVE_CONNECTION_SLOW', message: 'The voice connection could not keep up. Start voice again to continue.' });
      return false;
    }
    try { upstream.send(JSON.stringify(event)); return true; }
    catch { void finish('upstream_disconnected', safeLiveError()); return false; }
  }

  function shutdownUpstream() {
    if (!upstream) return;
    try {
      if (upstream.readyState === CONNECTING) upstream.terminate?.();
      else if (upstream.readyState === OPEN) upstream.close(1000, 'Cly session ended');
      // Some test/transports expose close but not terminate while connecting.
      if (upstream.readyState === CONNECTING) upstream.close();
    } catch { /* The close reason must never expose the key-bearing URL. */ }
  }

  async function persist(role, text, interrupted, math = [], cancelledMath = []) {
    const displayText = (role === 'ASSISTANT' ? normalizeMathTranscript(text, { knownMath: [...math, ...cancelledMath] }) : text).trim();
    if (!displayText && !math.length) return;
    const extra = math.length ? { math } : {};
    const record = await withDeadline(() => onTranscript({ role, text: displayText, interrupted, ...extra }));
    sendClient({ type: 'transcript', role, text: displayText, final: true, ...(record?.id ? { id: record.id } : {}), ...(interrupted ? { interrupted: true } : {}), ...extra });
  }

  async function flushTranscripts(interrupted = false) {
    const user = userText; const assistant = assistantRawText; const math = assistantMath; const cancelledMath = cancelledAssistantMath;
    userText = ''; assistantRawText = ''; assistantMath = []; cancelledAssistantMath = [];
    // Save the learner before the answer even when captions arrived out of order.
    if (user) await persist('USER', user, false);
    if (assistant || math.length) await persist('ASSISTANT', assistant, interrupted, math, cancelledMath);
  }

  async function publishProgress() {
    const progress = progressForTool(await withDeadline(getProgress));
    sendClient({ type: 'progress', progress });
    return progress;
  }

  function finish(reason = 'ended', error) {
    if (finishPromise) return finishPromise;
    closing = true;
    ready = false;
    clearTimeout(setupTimer); clearTimeout(sessionTimer);
    if (error) sendClient({ type: 'error', ...error });
    sendClient({ type: 'interrupted' });
    const drain = processing;
    finishPromise = (async () => {
      try {
        await drain;
        await flushTranscripts(true);
        if (typeof getProgress === 'function') await publishProgress();
      } catch {
        sendClient({ type: 'error', code: 'LIVE_SAVE_FAILED', message: 'Some voice transcript data could not be saved. Check the conversation before starting another session.' });
      } finally {
        sendClient({ type: 'closed', reason });
        closed = true;
        try { if (client.readyState === OPEN || client.readyState === CONNECTING) client.close(1000, 'Cly voice session ended'); } catch {}
        try { onDone?.(); } catch {}
      }
    })();
    // Assign finishPromise before closing: some transports emit close inline.
    shutdownUpstream();
    return finishPromise;
  }

  function publishAssistantTranscript() {
    const text = normalizeMathTranscript(assistantRawText, { final: false, knownMath: [...assistantMath, ...cancelledAssistantMath] });
    if (text || assistantMath.length) sendClient({ type: 'transcript', role: 'ASSISTANT', text, final: false, ...(assistantMath.length ? { math: assistantMath } : {}) });
  }

  function appendTranscript(role, value) {
    if (typeof value !== 'string' || !value) return;
    const prior = role === 'USER' ? userText : assistantRawText;
    if (prior.length + value.length > MAX_TRANSCRIPT) {
      void finish('transcript_limit', { code: 'LIVE_RESPONSE_TOO_LONG', message: 'This voice turn became too long. Your saved conversation is available; ask a shorter follow-up.' });
      return;
    }
    const next = prior + value;
    if (role === 'USER') userText = next; else assistantRawText = next;
    // The display-only recovery cannot call a tool or change the learner's words.
    if (role === 'ASSISTANT') publishAssistantTranscript();
    else sendClient({ type: 'transcript', role, text: next, final: false });
  }

  async function handleTools(toolCall) {
    if (!Array.isArray(toolCall?.functionCalls) || toolCall.functionCalls.length > 4 || toolCalls + toolCall.functionCalls.length > 48) {
      void finish('tool_limit', { code: 'LIVE_TOOL_LIMIT', message: 'The voice session requested too many display or progress operations. Start voice again to continue.' });
      return;
    }
    const responses = [];
    for (const call of toolCall.functionCalls) {
      toolCalls += 1;
      if (!plainObject(call) || !/^[A-Za-z0-9_.:-]{1,160}$/.test(call.id ?? '') || ![TOOL_NAME, MATH_TOOL_NAME].includes(call.name)) {
        void finish('invalid_tool', { code: 'LIVE_TOOL_REJECTED', message: 'The voice session requested an unsupported action. Start voice again to continue.' });
        return;
      }
      if (cancelledTools.has(call.id)) continue;
      if (toolResults.has(call.id)) {
        const previous = toolResults.get(call.id);
        if (previous.name !== call.name || previous.args !== toolArgumentsKey(call.args ?? {})) {
          void finish('invalid_tool', { code: 'LIVE_TOOL_REJECTED', message: 'The voice session repeated an inconsistent action. Start voice again to continue.' });
          return;
        }
        responses.push(previous.response);
        continue;
      }
      const args = call.args ?? {};
      if (call.name === MATH_TOOL_NAME) {
        let response;
        try {
          if (!plainObject(args) || !exactKeys(args, ['latex', 'caption']) || discardAssistant) throw new Error('Invalid or interrupted equation.');
          const next = normalizeMath([...assistantMath, { id: call.id, ...args }]);
          if (next.length > MATH_LIMITS.items) throw new Error('Too many equations.');
          assistantMath = next;
          outputActive = true;
          sendClient({ type: 'math', ...next.at(-1) });
          // Replace any recovered copy now that the actual display tool owns it.
          if (assistantRawText) publishAssistantTranscript();
          response = { id: call.id, name: MATH_TOOL_NAME, response: { displayed: true } };
        } catch {
          response = { id: call.id, name: MATH_TOOL_NAME, response: { error: 'The equation was not displayed. Use a short valid LaTeX expression without delimiters or custom commands, at most four equations per turn. Do not claim it was shown.' } };
        }
        toolResults.set(call.id, { name: call.name, args: toolArgumentsKey(args), response });
        responses.push(response);
        continue;
      }
      progressCalls += 1;
      if (progressCalls > 12) {
        void finish('tool_limit', { code: 'LIVE_TOOL_LIMIT', message: 'The voice session requested too many progress lookups. Start voice again to continue.' });
        return;
      }
      if (!plainObject(args) || Object.keys(args).length) {
        responses.push({ id: call.id, name: TOOL_NAME, response: { error: 'This read-only tool accepts no arguments. It uses the signed-in learner.' } });
        continue;
      }
      try {
        const progress = progressForTool(await withDeadline(getProgress));
        if (closing) return;
        responses.push({ id: call.id, name: TOOL_NAME, response: { progress } });
        toolResults.set(call.id, { name: call.name, args: toolArgumentsKey(args), response: responses.at(-1) });
        sendClient({ type: 'progress', progress });
      } catch {
        responses.push({ id: call.id, name: TOOL_NAME, response: { error: 'Progress is unavailable. Say that the stored progress could not be read; do not invent results.' } });
      }
    }
    if (!closing && responses.length) sendUpstream({ toolResponse: { functionResponses: responses } });
  }

  async function handleProvider(event) {
    if (closing) return;
    if (!event) { void finish('provider_payload', safeLiveError()); return; }
    if (event.error) { void finish('provider_error', safeLiveError(event.error)); return; }
    if (Array.isArray(event.toolCallCancellation?.ids)) {
      const ids = event.toolCallCancellation.ids.filter(id => typeof id === 'string' && /^[A-Za-z0-9_.:-]{1,160}$/.test(id)).slice(0, 48);
      if (cancelledTools.size + ids.length > 96) { void finish('tool_limit', safeLiveError()); return; }
      for (const id of ids) cancelledTools.add(id);
      cancelledAssistantMath.push(...assistantMath.filter(item => cancelledTools.has(item.id)));
      assistantMath = assistantMath.filter(item => !cancelledTools.has(item.id));
      if (ids.length) sendClient({ type: 'math_cancelled', ids });
      // A textual echo must not bring a cancelled equation back into this turn.
      if (assistantRawText) publishAssistantTranscript();
    }
    if (Object.hasOwn(event, 'setupComplete')) {
      if (ready) { void finish('duplicate_setup', safeLiveError()); return; }
      clearTimeout(setupTimer);
      if (setupData.turns.length) sendUpstream({ clientContent: { turns: setupData.turns, turnComplete: true } });
      ready = true;
      sendClient({ type: 'ready', model: setupData.setup.model.replace(/^models\//, ''), voice });
    }
    if (!ready && (event.serverContent || event.toolCall)) {
      void finish('provider_not_ready', safeLiveError()); return;
    }
    const content = event.serverContent;
    if (plainObject(content)) {
      // Stop audio first. Parts bundled with an interruption belong to its cut-off response.
      if (content.interrupted) {
        sendClient({ type: 'interrupted' });
        discardAssistant = true;
        outputActive = false;
      }
      if (typeof content.inputTranscription?.text === 'string') appendTranscript('USER', content.inputTranscription.text);
      if (typeof content.outputTranscription?.text === 'string' && (!discardAssistant || content.interrupted)) {
        if (!content.interrupted) outputActive = true;
        appendTranscript('ASSISTANT', content.outputTranscription.text);
      }
      if (!discardAssistant && Array.isArray(content.modelTurn?.parts)) {
        for (const part of content.modelTurn.parts) {
          if (part?.thought || !part?.inlineData) continue;
          const { data, mimeType } = part.inlineData;
          const audio = decodeAudio(data, 128 * 1024);
          if (!audio || typeof mimeType !== 'string' || !/^audio\/pcm(?:;|$)/i.test(mimeType) || (/rate\s*=\s*(\d+)/i.exec(mimeType)?.[1] ?? '24000') !== '24000') {
            void finish('provider_audio', safeLiveError()); return;
          }
          sendClient({ type: 'audio', data, sampleRate: 24000 });
          outputActive = true;
          if (closing) return;
        }
      }
      if (content.interrupted) await flushTranscripts(true);
      if (content.turnComplete) {
        await flushTranscripts(discardAssistant);
        discardAssistant = false;
        outputActive = false;
        sendClient({ type: 'turn_complete' });
        await publishProgress();
      }
    }
    // Keep any final captions bundled with goAway before ending. No automatic
    // reconnect is attempted; restarting seeds the server's saved history.
    if (!closing && event.goAway) { void finish('session_refresh'); return; }
    if (!closing && event.toolCall) await handleTools(event.toolCall);
    // No tool writes exist, and all lookup calls are processed serially. A late
    // cancellation cannot undo a write or expose another profile.
  }

  client.on('message', (raw, isBinary) => {
    if (closing) return;
    const packetAt = Date.now();
    if (packetAt - inputWindowAt >= 1000) { inputPackets = 0; inputWindowAt = packetAt; }
    inputPackets += 1;
    if (inputPackets > 200) { void finish('input_rate', { code: 'LIVE_INPUT_TOO_FAST', message: 'Too many voice messages arrived at once. Start voice again to continue.' }); return; }
    let input;
    try { input = parseClientMessage(raw, isBinary); }
    catch { void finish('invalid_client_input', { code: 'LIVE_INVALID_INPUT', message: 'The voice message was not valid. Start voice again to continue.' }); return; }
    if (input.type === 'stop') { void finish('user_stop'); return; }
    if (!ready) { void finish('not_ready', { code: 'LIVE_NOT_READY', message: 'Wait until voice is connected before speaking or sending a message.' }); return; }
    if (input.type === 'audio') {
      const now = Date.now();
      inputBudget = Math.min(64000, inputBudget + Math.max(0, now - budgetAt) * 32);
      budgetAt = now;
      if (input.byteLength > inputBudget) { void finish('audio_rate', { code: 'LIVE_INPUT_TOO_FAST', message: 'Microphone audio arrived too quickly. Start voice again to continue.' }); return; }
      inputBudget -= input.byteLength;
      sendUpstream({ realtimeInput: { audio: { data: input.data, mimeType: 'audio/pcm;rate=16000' } } });
    } else {
      pendingInputs += 1;
      if (pendingInputs > 4) { void finish('input_backlog', { code: 'LIVE_INPUT_TOO_FAST', message: 'Wait for the current voice reply before sending another message.' }); return; }
      // Serialize typed input with caption saving so it survives refresh just
      // like microphone input. It is forwarded only after its own record saves.
      const prior = processing;
      processing = prior.then(async () => {
        if (closing) return;
        const boundary = assessTutorMessage(input.text, { language: options.language || 'auto', scope: options.scope === 'dashboard' ? 'dashboard' : 'question' });
        if (boundary) {
          // A text notice is recoverable. Do not send or store the rejected
          // message, count it as a doubt, or end an otherwise usable voice session.
          sendClient({ type: 'notice', code: 'CONVERSATION_BOUNDARY', message: boundary.reply });
          return;
        }
        // Local playback can outlast the provider's completed turn. Stop it
        // for every new typed doubt; if generation is active, discard old
        // chunks until the provider acknowledges that turn's interruption.
        sendClient({ type: 'interrupted' });
        if (outputActive) discardAssistant = true;
        if (assistantRawText || assistantMath.length) {
          await flushTranscripts(true);
        } else if (userText) await flushTranscripts(false);
        await persist('USER', input.text, false);
        if (!closing) sendUpstream({ clientContent: { turns: [{ role: 'user', parts: [{ text: input.text }] }], turnComplete: true } });
      }).catch(() => { void finish('save_failed', { code: 'LIVE_SAVE_FAILED', message: 'The voice message could not be saved. Check the conversation and try again.' }); }).finally(() => { pendingInputs -= 1; });
    }
  });
  client.on('close', () => { void finish('client_disconnected'); });
  client.on('error', () => { void finish('client_disconnected'); });

  try {
    if (typeof apiKey !== 'string' || !apiKey.trim()) {
      void finish('missing_key', { code: 'LIVE_KEY_MISSING', message: 'Add GEMINI_API_KEY to the server environment before using voice.' });
      return { close: finish };
    }
    if (typeof getProgress !== 'function' || typeof onTranscript !== 'function') throw new TypeError('Missing callbacks.');
    setupData = buildLiveSetup({ model, voice, systemInstruction, history });
    // The key is used only by this server connection. Never log this URL or
    // forward provider error text, which can include connection details.
    upstream = upstreamFactory(`${LIVE_ENDPOINT}?key=${encodeURIComponent(apiKey)}`, {
      maxPayload: MAX_PROVIDER_BYTES,
      handshakeTimeout: boundedDuration(options.setupTimeoutMs, 15000, 60000),
      perMessageDeflate: false,
    });
    upstream.on('open', () => {
      if (closing) { shutdownUpstream(); return; }
      sendUpstream({ setup: setupData.setup });
    });
    upstream.on('message', raw => {
      if (closing) return;
      pendingEvents += 1;
      if (pendingEvents > MAX_PENDING_EVENTS) { void finish('provider_backlog', safeLiveError()); return; }
      const event = parseProviderMessage(raw);
      // Close can follow this frame before the serialized work runs. Keep its
      // authored error now, without retaining raw diagnostics or delaying stop.
      if (event?.error && !receivedProviderError) {
        diagnoseProviderFailure(event.error);
        receivedProviderError = safeLiveError(event.error);
      }
      processing = processing.then(() => handleProvider(event)).catch(() => {
        void finish('processing_failed', { code: 'LIVE_PROCESSING_FAILED', message: 'The voice turn could not be processed or saved. Check the saved conversation before continuing.' });
      }).finally(() => { pendingEvents -= 1; });
    });
    upstream.on('error', () => { if (!closing) void finish('upstream_error', receivedProviderError ?? safeLiveError()); });
    upstream.on('unexpected-response', (_request, response) => {
      try { response.resume?.(); } catch {}
      if (!closing) {
        diagnoseProviderFailure({ status: response.statusCode });
        void finish('upstream_handshake', safeLiveError({ status: response.statusCode }));
      }
    });
    upstream.on('close', (closeCode, reason) => {
      if (!closing) {
        diagnoseProviderFailure({ closeCode, reason });
        void finish('upstream_closed', receivedProviderError ?? safeLiveError({ closeCode, reason }));
      }
    });
    setupTimer = timer(() => { void finish('setup_timeout', { code: 'LIVE_SETUP_TIMEOUT', message: 'Gemini voice did not become ready in time. Check your key, model access and connection, then try again.' }); }, boundedDuration(options.setupTimeoutMs, 15000, 60000));
    sessionTimer = timer(() => { void finish('session_limit'); }, boundedDuration(options.maxSessionMs, 180000, 600000));
  } catch {
    void finish('configuration_failed', { code: 'LIVE_CONFIGURATION', message: 'Voice could not start with the server configuration. Check the configured model and voice.' });
  }
  return { close: finish };
}
