import { geminiFailureFacts, logGeminiFailure } from './gemini-errors.mjs';
import WebSocket from 'ws';
import { normalizeMath, MATH_LIMITS } from './math.mjs';
import { normalizeDashboardToolFacts } from './dashboard.mjs';
import { assessTutorMessage } from './conduct.mjs';
import { validActiveSeconds } from './tone.mjs';
import { teachingStyleInstruction } from './teaching-style.mjs';
import { normalizeMathTranscript } from '../src/lib/math-transcript.mjs';
import { SHOW_VISUAL_DECLARATION, SHOW_VISUAL_KEYS, lastGeometryIn, logVisual, visualFence, visualTracker } from './visuals.mjs';
import { BOARD_INSTRUCTION, BOARD_INSTRUCTION_NAMED, POINT_AT_DECLARATION, POINT_AT_KEYS, POINT_LIMITS } from './board.mjs';
import { createBoardSession } from './board-session.mjs';
import { storedDiagram } from './visual-cache.mjs';
import { isStopCommand, isUncertainForeignCaption } from './voice-controls.mjs';
import { VOICE_COST_DEFAULTS } from './cost.mjs';
export { VOICE_COST_DEFAULTS };

// Original Cly implementation of the public Gemini Live protocol. No Mark code.
/**
 * Microphone input limits. 16 kHz PCM is 32 bytes a millisecond. A short burst (a tab that was
 * in the background, a network stall flushing its queue) is dropped instead of ending the
 * session; only sustained flooding, far beyond what a real microphone sends, ends it.
 */
export const INPUT_LIMITS = Object.freeze({
  audioBudget: 64_000,      // bytes forwarded at once (2 s of audio)
  audioRefill: 32,          // bytes a millisecond: real time
  droppedAudio: 192_000,    // dropped bytes (decaying at half real time) that end the session: ~6 s
  packetsPerSecond: 200,    // above this, further packets in that second are dropped
  floodSeconds: 3,          // consecutive seconds above the rate that end the session
  hardPacketsPerSecond: 1_000,
})

const CLOCK_TICK_MS = 250;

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
const VISUAL_TOOL_NAME = SHOW_VISUAL_DECLARATION.name;
const TONE_TOOL_NAME = 'get_teaching_tone';
// Base64 of 16-bit PCM that is all zeros: what the near-voice gate sends between speech.
const SILENT_PCM = /^A+={0,2}$/;
const POINT_TOOL_NAME = POINT_AT_DECLARATION.name;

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
  if(value.type==='stop_reply'&&exactKeys(value,['type']))return {type:'stop_reply'};
  if(value.type==='voice_diagnostic'&&exactKeys(value,['type','code','queuedMs'])&&['playback_backlog','invalid_audio','playback_exception','tab_hidden'].includes(value.code)&&Number.isSafeInteger(value.queuedMs)&&value.queuedMs>=0&&value.queuedMs<=180000)return {type:'voice_diagnostic',code:value.code,queuedMs:value.queuedMs};
  if (value.type === 'question_activity' && exactKeys(value, ['type', 'activeSeconds']) && validActiveSeconds(value.activeSeconds)) return { type: 'question_activity', activeSeconds: value.activeSeconds };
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

/** Cost controls for a voice session (Cly 1.17.0): see server/cost.mjs. */
const TONE_NOTE = 'Adaptive tone: your starting teaching attitude is the teaching style above. It can change while you teach: a math, visual or point_at tool response with toneChanged, or a typed turn starting with [Tone update], carries the new style; apply it at the next natural boundary. It changes delivery only, never the speaker, pace, question access or accuracy. Never announce it, never reply to the note itself, and never interrupt or restart audio to change tone.'

export function buildLiveSetup({ model, voice, systemInstruction, history = [], visuals = false, adaptiveTone = false, toneTool = VOICE_COST_DEFAULTS.toneTool, pointAt = VOICE_COST_DEFAULTS.pointAt, triggerTokens = VOICE_COST_DEFAULTS.triggerTokens, targetTokens = VOICE_COST_DEFAULTS.targetTokens }) {
  const id = String(model ?? '').replace(/^models\//, '');
  if (!/^gemini-[a-z0-9.-]+$/.test(id) || id.length > 100) throw new TypeError('Invalid model.');
  if (!/^[A-Za-z]{2,30}$/.test(voice ?? '')) throw new TypeError('Invalid voice.');
  if (typeof systemInstruction !== 'string' || !systemInstruction.trim() || systemInstruction.length > 65536) throw new TypeError('Invalid tutor instructions.');
  const turns = normalizeHistory(history);
  if (visuals) systemInstruction += `\n${pointAt === 'every' ? BOARD_INSTRUCTION : BOARD_INSTRUCTION_NAMED}`;
  const withToneTool = adaptiveTone && toneTool === true;
  if (withToneTool) systemInstruction += '\nAdaptive tone: call get_teaching_tone once before each genuine learner response, and apply its latest style (or a teachingTone returned by show_math or show_visual) at the next natural boundary. It changes delivery only, never the speaker, pace, question access or accuracy. Never announce it or interrupt or restart audio to change tone.';
  else if (adaptiveTone) systemInstruction += `\n${TONE_NOTE}`;
  const trigger = Number.isSafeInteger(triggerTokens) && triggerTokens >= 4000 ? Math.min(triggerTokens, 120000) : 0;
  const target = trigger && Number.isSafeInteger(targetTokens) && targetTokens >= 1000 ? Math.min(targetTokens, trigger - 1000) : 0;
  const setup = {
    model: `models/${id}`,
    generationConfig: {
      responseModalities: ['AUDIO'],
      maxOutputTokens: 3072,
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } },
    },
    systemInstruction: { parts: [{ text: `${systemInstruction}\n\nget_progress_summary is read-only and already scoped to the signed-in learner: use only its returned facts and never claim to have updated progress.` }] },
    inputAudioTranscription: {},
    outputAudioTranscription: {},
    realtimeInputConfig: {
      automaticActivityDetection: { disabled: false, prefixPaddingMs: 200, silenceDurationMs: 650 },
      activityHandling: 'START_OF_ACTIVITY_INTERRUPTS',
    },
    contextWindowCompression: trigger ? { triggerTokens: trigger, slidingWindow: target ? { targetTokens: target } : {} } : { slidingWindow: {} },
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
    }, ...(visuals ? [SHOW_VISUAL_DECLARATION, POINT_AT_DECLARATION] : []), ...(withToneTool ? [{ name: TONE_TOOL_NAME, description: 'Read the current time-based teaching attitude for this question. Call once before answering a new learner doubt. Apply its delivery instructions without changing the speaker or announcing the tool. Math and visual tool responses also carry the current tone; apply any change at the next natural step.', behavior: 'BLOCKING', parameters: { type: 'OBJECT', properties: {} } }] : [])] }],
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
    apiKey, model, voice, systemInstruction, history = [], getProgress, visualQuestion = null,
    getTeachingTone, initialActiveSeconds, onTranscript, onDone, upstreamFactory = (url, config) => new WebSocket(url, config),
  } = options;
  const cost = { ...VOICE_COST_DEFAULTS, ...Object.fromEntries(Object.entries(options.cost ?? {}).filter(([, value]) => value !== undefined)) };
  let upstream;
  const startedAt=Date.now();let readyAt=null;let usageReports=0;let diagnosticCount=0;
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
  // Cloudflare Workers move Date.now() only when I/O happens. While Cly is quiet and nothing comes
  // back from Gemini it stands still, so real-time microphone audio looked like a flood and voice
  // ended ("Microphone audio arrived too quickly", 20 Dec 2026). A timer keeps this clock moving.
  const clockBase = Date.now();
  let clockTicks = 0;
  const clockTimer = setInterval(() => { clockTicks += 1; }, CLOCK_TICK_MS);
  clockTimer.unref?.();
  const clockNow = () => Math.max(Date.now(), clockBase + clockTicks * CLOCK_TICK_MS);
  let inputPackets = 0;
  let inputWindowAt = clockNow();
  let userText = '';
  let typedText = '';
  // Keep provider deltas verbatim until the full turn can be normalized. A
  // display call can arrive across several captions, including inside a TeX command.
  let assistantRawText = '';
  // Characters Cly has said this turn: the caption only, never the diagram text saved beside it.
  let spokenChars = 0;
  let assistantMath = [];
  // A focus step or point_at can point at a visual from this session or from the saved conversation.
  const historyTexts = Array.isArray(history) ? history.map(item => item?.text) : [];
  const visuals = visualTracker(lastGeometryIn(historyTexts));
  // The voice board: the visual on it and the parts lit (server/board-session.mjs).
  const board = createBoardSession({ question: visualQuestion, history: historyTexts, send: event => sendClient(event), blocked: () => holdOutput || discardAssistant });
  let cancelledAssistantMath = [];
  let discardAssistant = false;
  let outputActive = false;
  let holdOutput = false, holdBoundary = false;
  function stopCurrentReply(manual=false){
    if(!holdOutput){holdOutput=true;holdBoundary=manual;sendClient({type:'reply_stopped'});}
  }
  function resumeCurrentReply(){
    if(holdOutput){holdOutput=false;holdBoundary=false;sendClient({type:'reply_resumed'});}
  }
  let uncertainCaption = false;
  /** Shows the question's reviewed or derived diagram when the learner asked and none was drawn. */
  function ensureRequestedDiagram(forceArrangement = false) {
    const visual = board.ensureRequested(userText, forceArrangement);
    if (!visual) return false;
    assistantRawText += '\n\n' + visualFence(visual) + '\n\n';
    publishAssistantTranscript();
    return true;
  }
  /** Puts the question's small pictures on the board and in the reply, once, before anything else is shown. */
  function ensurePicture() {
    const visual = board.ensurePicture(userText);
    if (!visual) return;
    assistantRawText += `${assistantRawText ? '\n\n' : ''}${visualFence(visual)}\n\n`;
    publishAssistantTranscript();
  }
  // Stored pictures are ready at once; a new one arrives while the learner is still asking.
  if (visualQuestion && options.picture) void Promise.resolve(options.picture).then(visual => board.setPicture(visual), () => {});
  let setupTimer;
  let sessionTimer;
  // Idle: the near-voice gate keeps sending silence, so audio frames are not activity. Learner
  // speech or text and Cly's own output are. A notice comes first, then the session ends.
  // Unset means the 90 s default; null or 0 turns it off (CLY_VOICE_IDLE_SECONDS=0).
  const idleMs = options.idleMs === undefined ? 90_000 : Number.isFinite(options.idleMs) && options.idleMs > 0 ? Math.min(3_600_000, options.idleMs) : 0;
  const idleWarnMs = Math.min(15_000, Math.max(1, Math.round(idleMs / 6)));
  let idleTimer, lastActivityAt = clockNow(), idleWarned = false;
  function markActive() { lastActivityAt = clockNow(); idleWarned = false; }
  function scheduleIdle(ms) { if (!idleMs || closing) return; clearTimeout(idleTimer); idleTimer = timer(checkIdle, ms); }
  function checkIdle() {
    if (closing) return;
    const quiet = clockNow() - lastActivityAt;
    if (quiet >= idleMs) { void finish('idle'); return; }
    if (!idleWarned && quiet >= idleMs - idleWarnMs) {
      idleWarned = true;
      sendClient({ type: 'notice', code: 'VOICE_IDLE', message: 'Still there? Say something or type a message, or voice will pause shortly.' });
    }
    scheduleIdle(Math.max(5, (idleWarned ? idleMs : idleMs - idleWarnMs) - quiet));
  }
  let toolCalls = 0;
  let toneCalls = 0;
  let pointCalls = 0;
  let activeSeconds = validActiveSeconds(initialActiveSeconds) ? initialActiveSeconds : undefined;
  const adaptiveTone = typeof getTeachingTone === 'function';
  // The per-reply tone tool is optional (VOICE_COST_DEFAULTS.toneTool); without it the tone the
  // instructions started with is tracked here and a change rides on the next tool response or typed turn.
  const toneTool = adaptiveTone && cost.toneTool === true;
  let toneSent = null;
  function toneStyle() {
    if (!adaptiveTone) return null;
    try { return getTeachingTone(activeSeconds) ?? null; } catch { return null; }
  }
  toneSent = toneStyle();
  function currentTone() {
    const style = toneStyle();
    if (!style) return {};
    const changed = style !== toneSent;
    toneSent = style;
    return { teachingTone: style, delivery: teachingStyleInstruction(style), ...(changed && !toneTool ? { toneChanged: true } : {}) };
  }
  /** Only a changed tone: added to frequent responses (point_at) and typed turns without repeating it. */
  function toneChange() {
    const style = toneStyle();
    return style && style !== toneSent ? currentTone() : null;
  }
  let progressCalls = 0;
  const toolResults = new Map();
  const cancelledTools = new Set();
  let inputBudget = INPUT_LIMITS.audioBudget;
  let budgetAt = clockNow();
  let droppedAudio = 0, droppedFrames = 0, floodSeconds = 0;
  function noteDropped(kind) {
    // One log line per burst, not per frame: shows bursts in telemetry without flooding it.
    if (droppedFrames++ === 0) try { console.info(JSON.stringify({ event: 'cly_voice_input_dropped', kind })) } catch {}
  }
  let setupData;
  // Silence is not streamed (Cly 1.17.0). The near-voice gate sends all-zero frames between speech;
  // every streamed second stays in the Live context (about 25 tokens a second) and is billed again
  // on each later turn. After silenceHoldMs of zeros (longer than the provider's 650 ms end-of-speech
  // silence, so turns still end) the stream is paused with audioStreamEnd; the next frame with
  // sound resumes it, preceded by the last silent frame.
  const silenceHoldMs = Number.isFinite(cost.silenceHoldMs) && cost.silenceHoldMs > 0 ? Math.max(800, cost.silenceHoldMs) : 0;
  let silentMs = 0, audioPaused = false, lastSilent = null, pausedMs = 0;
  function forwardAudio(input) {
    const silent = silenceHoldMs > 0 && SILENT_PCM.test(input.data);
    if (!silent) {
      if (audioPaused && lastSilent) sendUpstream({ realtimeInput: { audio: { data: lastSilent, mimeType: 'audio/pcm;rate=16000' } } });
      audioPaused = false; silentMs = 0; lastSilent = null;
      sendUpstream({ realtimeInput: { audio: { data: input.data, mimeType: 'audio/pcm;rate=16000' } } });
      return;
    }
    const ms = input.byteLength / 32;
    if (audioPaused) { pausedMs += ms; lastSilent = input.data; return; }
    silentMs += ms;
    sendUpstream({ realtimeInput: { audio: { data: input.data, mimeType: 'audio/pcm;rate=16000' } } });
    if (silentMs >= silenceHoldMs) { audioPaused = true; sendUpstream({ realtimeInput: { audioStreamEnd: true } }); }
  }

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
    userText = ''; typedText = ''; assistantRawText = ''; spokenChars = 0; assistantMath = []; cancelledAssistantMath = []; visuals.reset(); board.endTurn();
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
    try{console.info(JSON.stringify({event:'cly_voice_end',model,reason,errorCode:error?.code,elapsedMs:Date.now()-startedAt,readyMs:readyAt===null?0:Date.now()-readyAt,usageReports}))}catch{}
    clearTimeout(setupTimer); clearTimeout(sessionTimer); clearTimeout(idleTimer); clearInterval(clockTimer);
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
    // spoken: caption characters of this turn so far, which the panel maps onto the audio to time highlights.
    if (text || assistantMath.length) sendClient({ type: 'transcript', role: 'ASSISTANT', text, final: false, spoken: spokenChars, ...(assistantMath.length ? { math: assistantMath } : {}) });
  }

  function appendTranscript(role, value) {
    if (typeof value !== 'string' || !value) return;
    const prior = role === 'USER' ? userText : assistantRawText;
    if (prior.length + value.length > MAX_TRANSCRIPT) {
      void finish('transcript_limit', { code: 'LIVE_RESPONSE_TOO_LONG', message: 'This voice turn became too long. Your saved conversation is available; ask a shorter follow-up.' });
      return;
    }
    const next = prior + value;
    if (role === 'USER') userText = next; else { assistantRawText = next; spokenChars += value.length; }
    // The display-only recovery cannot call a tool or change the learner's words.
    if (role === 'ASSISTANT') publishAssistantTranscript();
    else sendClient({ type: 'transcript', role, text: next, final: false });
  }

  async function handleTools(toolCall) {
    const counted = call => !(toneTool && call?.name === TONE_TOOL_NAME) && !(visualQuestion && call?.name === POINT_TOOL_NAME);
    if (!Array.isArray(toolCall?.functionCalls) || toolCall.functionCalls.length > 4 || toolCalls + toolCall.functionCalls.filter(counted).length > 48 || toneCalls + toolCall.functionCalls.filter(call => call?.name === TONE_TOOL_NAME && toneTool).length > 32 || pointCalls + toolCall.functionCalls.filter(call => visualQuestion && call?.name === POINT_TOOL_NAME).length > POINT_LIMITS.perSession) {
      void finish('tool_limit', { code: 'LIVE_TOOL_LIMIT', message: 'The voice session requested too many display or progress operations. Start voice again to continue.' });
      return;
    }
    const responses = [];
    for (const call of toolCall.functionCalls) {
      if (toneTool && call?.name === TONE_TOOL_NAME) toneCalls += 1; else if (visualQuestion && call?.name === POINT_TOOL_NAME) pointCalls += 1; else toolCalls += 1;
      if (!plainObject(call) || !/^[A-Za-z0-9_.:-]{1,160}$/.test(call.id ?? '') || ![TOOL_NAME, MATH_TOOL_NAME, ...(visualQuestion ? [VISUAL_TOOL_NAME, POINT_TOOL_NAME] : []), ...(toneTool ? [TONE_TOOL_NAME] : [])].includes(call.name)) {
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
      if (visualQuestion && !discardAssistant && !holdOutput) board.request(userText || typedText);
      if(holdOutput){responses.push({id:call.id,name:call.name,response:{error:'The learner stopped the explanation. Wait for their next request.'}});continue;}
      if (call.name === TONE_TOOL_NAME) {
        const response = { id: call.id, name: TONE_TOOL_NAME, response: plainObject(args) && !Object.keys(args).length ? currentTone() : { error: 'No arguments accepted.' } };
        toolResults.set(call.id, { name: call.name, args: toolArgumentsKey(args), response });
        responses.push(response);
        continue;
      }
      if (board.hidden && (call.name === POINT_TOOL_NAME || call.name === VISUAL_TOOL_NAME)) {
        const response = { id: call.id, name: call.name, response: { displayed: false, highlighted: false, note: 'Learner requested no diagram. Continue with words and symbolic maths; do not retry visual tools.' } };
        toolResults.set(call.id, { name: call.name, args: toolArgumentsKey(args), response });
        responses.push(response);
        continue;
      }
      if (call.name === POINT_TOOL_NAME) {
        let response;
        try {
          if (!plainObject(args) || !exactKeys(args, POINT_AT_KEYS) || JSON.stringify(args).length > 2000) throw new Error('invalid_arguments');
          if (discardAssistant) throw new Error('interrupted');
          if (visualQuestion.mode === 'hint') throw new Error('hint_visual_restricted');
          // The panel lights this up when the audio queued before it has played: as the sentence starts.
          board.pointAt(args, call.id);
          response = { id: call.id, name: POINT_TOOL_NAME, response: { highlighted: true, parts: board.parts(), ...(toneChange() ?? {}) } };
        } catch (error) {
          const reason = String(error?.message || 'invalid').slice(0, 60);
          logVisual('voice', 'point_missed', { type: board.visual?.type, reason });
          response = { id: call.id, name: POINT_TOOL_NAME, response: { error: reason === 'no_visual_on_board' ? 'No visual is on the board. Show one with show_visual first.' : 'Nothing with that name is on the board. Name a part exactly as it appears.', ...(reason === 'nothing_matched' ? { parts: board.parts() } : {}) } };
        }
        toolResults.set(call.id, { name: call.name, args: toolArgumentsKey(args), response });
        responses.push(response);
        continue;
      }
      if (call.name === VISUAL_TOOL_NAME) {
        let response;
        let spec = null;
        try {
          if (!plainObject(args) || !exactKeys(args, SHOW_VISUAL_KEYS) || JSON.stringify(args).length > 4000) throw new Error('invalid_arguments');
          if (discardAssistant) throw new Error('interrupted');
          // Typed fields since 1.9.2; a single JSON string ("visual") is still accepted.
          spec = typeof args.visual === 'string' ? JSON.parse(args.visual) : args;
          if (spec?.type === 'stored') { spec = storedDiagram(visualQuestion); if (!spec) throw new Error('no_stored_diagram'); }
          ensurePicture();
          // A step list during a reviewed figure's explanation keeps that figure on the board.
          const kept = board.keepForSteps(spec, call.id);
          if (kept) {
            response = { id: call.id, name: VISUAL_TOOL_NAME, response: { displayed: true, parts: board.parts(), note: 'The figure stays on the board. Point at its parts and explain each step.', ...currentTone() } };
            toolResults.set(call.id, { name: call.name, args: toolArgumentsKey(args), response });
            responses.push(response);
            continue;
          }
          // On the voice board a focus step lights up the pinned figure instead of drawing it again.
          if (board.focusStep(spec, call.id)) {
            response = { id: call.id, name: VISUAL_TOOL_NAME, response: { displayed: true, ...currentTone() } };
            toolResults.set(call.id, { name: call.name, args: toolArgumentsKey(args), response });
            responses.push(response);
            continue;
          }
          const checked = visualQuestion.mode === 'hint' && spec?.type !== 'highlight' ? { reason: 'hint_visual_restricted' } : visuals.check(spec, visualQuestion);
          if (!checked.visual) throw new Error(checked.reason);
          const visual = board.shown(checked.visual, call.id);
          logVisual('voice', 'shown', { type: spec.type });
          // A whole diagram the learner asked for is kept for every learner (server/visual-cache.mjs).
          try { options.onVisual?.(visual, userText || typedText); } catch {}
          // Stored in the reply itself as a fenced block, so the panel draws it live and after reload.
          assistantRawText += `${assistantRawText && !assistantRawText.endsWith('\n') ? '\n\n' : ''}${visualFence(visual)}\n\n`;
          outputActive = true;
          publishAssistantTranscript();
          response = { id: call.id, name: VISUAL_TOOL_NAME, response: { displayed:true,parts:board.parts(),...currentTone() } };
        } catch (error) {
          logVisual('voice', 'dropped', { type: spec?.type, reason: String(error?.message || 'invalid').slice(0, 60) });
          const recovered=ensureRequestedDiagram(spec?.type==='arrangement');
          const reason=String(error?.message||'invalid').slice(0,60);
          response = { id: call.id, name: VISUAL_TOOL_NAME, response: recovered ? {displayed:true, ...currentTone(), parts:board.parts(), note:board.visual.type==='arrangement'?'A validated circular seating diagram is visible: '+board.visual.caption+'. Explain the positions and movements and point at the relevant chairs.':'A validated geometry diagram is visible. Explain it using the labelled vertices and values.'} : { error: 'Visual rejected: '+reason+'. Retry with the correct fields. For arrangement, items must be an array of 2-12 chair entries, including empty chairs. Do not claim display success.' } };
        }
        toolResults.set(call.id, { name: call.name, args: toolArgumentsKey(args), response });
        responses.push(response);
        continue;
      }
      if (call.name === MATH_TOOL_NAME) {
        let response;
        try {
          if (!plainObject(args) || !exactKeys(args, ['latex', 'caption']) || discardAssistant) throw new Error('Invalid or interrupted equation.');
          const next = normalizeMath([...assistantMath, { id: call.id, ...args }]);
          if (next.length > MATH_LIMITS.items) throw new Error('Too many equations.');
          assistantMath = next;
          outputActive = true;
          if(visualQuestion&&!board.hidden)sendClient({type:'guided_cue',id:call.id,equation:next.at(-1)});
          sendClient({ type: 'math', ...next.at(-1) });
          // Replace any recovered copy now that the actual display tool owns it.
          if (assistantRawText) publishAssistantTranscript();
          response = { id: call.id, name: MATH_TOOL_NAME, response: { displayed: true, ...currentTone() } };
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
    if (event.usageMetadata) {
      const usage = event.usageMetadata;
      // Each report is one billed model turn (the whole context again); the daily budget counts it.
      try { if (Number.isSafeInteger(usage.totalTokenCount) && usage.totalTokenCount > 0) options.onUsage?.(usage.totalTokenCount); } catch {}
      const count = value => Number.isSafeInteger(value) && value >= 0 ? value : undefined;
      const details=value=>Array.isArray(value)?value.slice(0,12).flatMap(d=>['TEXT','AUDIO','IMAGE','VIDEO','DOCUMENT'].includes(d?.modality)&&count(d.tokenCount)!==undefined?[{modality:d.modality,tokens:d.tokenCount}]:[]):undefined;
      try { console.info(JSON.stringify({ event: 'cly_usage', surface: 'voice', section: options.section ?? 'general', model, report:++usageReports, promptTokens: count(usage.promptTokenCount), outputTokens: count(usage.responseTokenCount ?? usage.candidatesTokenCount), totalTokens: count(usage.totalTokenCount), cachedTokens: count(usage.cachedContentTokenCount), thinkingTokens:count(usage.thoughtsTokenCount),toolUsePromptTokens:count(usage.toolUsePromptTokenCount),promptDetails:details(usage.promptTokensDetails),outputDetails:details(usage.responseTokensDetails??usage.candidatesTokensDetails),toolDetails:details(usage.toolUsePromptTokensDetails) })) } catch {}
    }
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
      ready = true;readyAt=Date.now();markActive();scheduleIdle(idleMs - idleWarnMs);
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
      if(typeof content.inputTranscription?.text==='string'){
        appendTranscript('USER',content.inputTranscription.text);
        if (visualQuestion) board.request(userText, { allowShow: false });
        if(content.inputTranscription.text.trim())markActive();
        if(isStopCommand(userText))stopCurrentReply();
        else if(isUncertainForeignCaption(userText)){uncertainCaption=true;stopCurrentReply();sendClient({type:'notice',code:'UNCERTAIN_SPEECH',message:'I may have picked up background speech. Please repeat your doubt in English or Hindi.'});}
        else if(uncertainCaption&&!holdBoundary){uncertainCaption=false;resumeCurrentReply();}
        else if(holdOutput&&holdBoundary&&userText.trim()&&!/^[\s.!?।]+$/u.test(userText))resumeCurrentReply();
      }
      if(typeof content.outputTranscription?.text==='string'&&!holdOutput&&(!discardAssistant||content.interrupted)){
        if (!content.interrupted) outputActive = true;
        markActive();
        appendTranscript('ASSISTANT', content.outputTranscription.text);
        if(!discardAssistant){ensurePicture();ensureRequestedDiagram();}
        board.caption(content.outputTranscription.text, spokenChars);
      }
      if (!discardAssistant && !holdOutput && Array.isArray(content.modelTurn?.parts)) {
        for (const part of content.modelTurn.parts) {
          if (part?.thought || !part?.inlineData) continue;
          const { data, mimeType } = part.inlineData;
          const audio = decodeAudio(data, 128 * 1024);
          if (!audio || typeof mimeType !== 'string' || !/^audio\/pcm(?:;|$)/i.test(mimeType) || (/rate\s*=\s*(\d+)/i.exec(mimeType)?.[1] ?? '24000') !== '24000') {
            void finish('provider_audio', safeLiveError()); return;
          }
          ensurePicture();
          ensureRequestedDiagram();
          sendClient({ type: 'audio', data, sampleRate: 24000 });
          outputActive = true;
          if (closing) return;
        }
      }
      if (content.interrupted) await flushTranscripts(true);
      // All of the reply's audio and caption have been sent; turnComplete can come much later, when
      // the audio has played. The panel then knows the reply's own speech rate to time highlights.
      if (content.generationComplete && !discardAssistant && !holdOutput) sendClient({ type: 'generation_complete', spoken: spokenChars });
      if (content.turnComplete) {
        await flushTranscripts(discardAssistant||holdOutput);
        if(holdOutput)holdBoundary=true;
        uncertainCaption=false;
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
    const packetAt = clockNow();
    if (packetAt - inputWindowAt >= 1000) {
      floodSeconds = inputPackets > INPUT_LIMITS.packetsPerSecond ? floodSeconds + 1 : 0;
      if (inputPackets <= INPUT_LIMITS.packetsPerSecond) droppedFrames = 0;
      inputPackets = 0; inputWindowAt = packetAt;
    }
    inputPackets += 1;
    if (inputPackets > INPUT_LIMITS.hardPacketsPerSecond || floodSeconds >= INPUT_LIMITS.floodSeconds) { void finish('input_rate', { code: 'LIVE_INPUT_TOO_FAST', message: 'Too many voice messages arrived at once. Start voice again to continue.' }); return; }
    const overRate = inputPackets > INPUT_LIMITS.packetsPerSecond;
    let input;
    try { input = parseClientMessage(raw, isBinary); }
    catch { void finish('invalid_client_input', { code: 'LIVE_INVALID_INPUT', message: 'The voice message was not valid. Start voice again to continue.' }); return; }
    if (input.type === 'stop') { void finish('user_stop'); return; }
    if (!ready) { void finish('not_ready', { code: 'LIVE_NOT_READY', message: 'Wait until voice is connected before speaking or sending a message.' }); return; }
    // Above the packet rate only control messages and typed text still count.
    if (overRate && (input.type === 'audio' || input.type === 'voice_diagnostic' || input.type === 'question_activity')) { noteDropped('rate'); return; }
    if(input.type==='voice_diagnostic'){if(diagnosticCount++<8)try{console.info(JSON.stringify({event:'cly_voice_client',code:input.code,queuedMs:input.queuedMs}))}catch{};return;}
    if(input.type==='stop_reply'){stopCurrentReply(true);return;}
    if (input.type === 'question_activity') {
      if (adaptiveTone) activeSeconds = input.activeSeconds;
      return;
    }
    if (input.type === 'audio') {
      const now = clockNow();
      const elapsed = Math.max(0, now - budgetAt);
      inputBudget = Math.min(INPUT_LIMITS.audioBudget, inputBudget + elapsed * INPUT_LIMITS.audioRefill);
      droppedAudio = Math.max(0, droppedAudio - elapsed * INPUT_LIMITS.audioRefill / 2);
      budgetAt = now;
      if (input.byteLength > inputBudget) {
        droppedAudio += input.byteLength;
        if (droppedAudio > INPUT_LIMITS.droppedAudio) { void finish('audio_rate', { code: 'LIVE_INPUT_TOO_FAST', message: 'Microphone audio arrived too quickly. Start voice again to continue.' }); return; }
        noteDropped('audio');
        return;
      }
      inputBudget -= input.byteLength;
      forwardAudio(input);
    } else {
      markActive();
      pendingInputs += 1;
      if (pendingInputs > 4) { void finish('input_backlog', { code: 'LIVE_INPUT_TOO_FAST', message: 'Wait for the current voice reply before sending another message.' }); return; }
      // Serialize typed input with caption saving so it survives refresh just
      // like microphone input. It is forwarded only after its own record saves.
      const prior = processing;
      processing = prior.then(async () => {
        if (closing) return;
        if(isStopCommand(input.text)){stopCurrentReply(true);await persist('USER',input.text,false);return;}
        resumeCurrentReply();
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
        board.typed(input.text); typedText = input.text;
        await persist('USER', input.text, false);
        // A tone change since the last tool response travels with the typed turn (no tool round trip).
        const tone = toneTool ? null : toneChange();
        const text = tone ? `[Tone update: ${tone.delivery}]\n${input.text}` : input.text;
        if (!closing) sendUpstream({ clientContent: { turns: [{ role: 'user', parts: [{ text }] }], turnComplete: true } });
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
    setupData = buildLiveSetup({ model, voice, systemInstruction, history, visuals: Boolean(visualQuestion), adaptiveTone, toneTool: cost.toneTool, pointAt: cost.pointAt, triggerTokens: cost.triggerTokens, targetTokens: cost.targetTokens });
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
    // The host supplies its authenticated-session deadline and, later, any plan allowance. No fixed product duration.
    if(Number.isFinite(options.maxSessionMs)&&options.maxSessionMs>0)sessionTimer=timer(()=>{void finish('session_limit');},Math.min(2147483647,Math.max(1,options.maxSessionMs)));
  } catch {
    void finish('configuration_failed', { code: 'LIVE_CONFIGURATION', message: 'Voice could not start with the server configuration. Check the configured model and voice.' });
  }
  return { close: finish };
}
