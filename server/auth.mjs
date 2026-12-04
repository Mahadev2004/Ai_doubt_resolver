import { createHmac, timingSafeEqual } from 'node:crypto';
import { normalizeDashboardContext, normalizeResumeRequest } from './dashboard.mjs';
import { normalizeReviewedVisuals, reviewedVisualsFor } from './reviewed-visuals.mjs';

export const SITE_TOKEN_LIMITS = Object.freeze({
  lifetimeSeconds: 120,
  futureSkewSeconds: 5,
  payloadBytes: 64 * 1024,
  tokenChars: 96 * 1024,
  questions: 15,
});

function plainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

export function safeId(value, maximum = 256) {
  return typeof value === 'string' && value.length > 0 && value.length <= maximum
    && value === value.trim() && !/[\x00-\x1f\x7f-\x9f]/u.test(value);
}

function boundedString(value, maximum, { empty = false } = {}) {
  if (typeof value !== 'string' || value.length > maximum || (!empty && !value.trim())
    || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/u.test(value)) {
    throw new TypeError('Invalid text field.');
  }
  return value.trim();
}

function stringList(value, maximumItems = 24, maximumChars = 2_000) {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > maximumItems) throw new TypeError('Invalid reference list.');
  return value.map((entry) => boundedString(entry, maximumChars));
}

function referenceList(value, kind) {
  if (value === undefined) return undefined;
  const fields = kind === 'step'
    ? ['title', 'explanation', 'expression', 'spoken_en', 'spoken_hinglish', 'check_question', 'check_answer']
    : ['mistake', 'correction'];
  const maximumItems = kind === 'step' ? 24 : 12;
  if (!Array.isArray(value) || value.length > maximumItems) throw new TypeError('Invalid reference list.');
  return value.map((entry) => {
    if (typeof entry === 'string') return boundedString(entry, 2_000);
    if (!plainObject(entry)) throw new TypeError('Invalid reference entry.');
    const checked = {};
    for (const field of fields) {
      if (entry[field] !== undefined) checked[field] = boundedString(entry[field], field === 'title' ? 200 : 2_000);
    }
    if (Object.keys(checked).length === 0 || (kind === 'mistake' && (!checked.mistake || !checked.correction))) {
      throw new TypeError('Invalid reference entry.');
    }
    return checked;
  });
}

/** The host, after its own access checks, signs the teaching sources with the question. */
export function normalizeTeachingMaterials(value, mode = 'explain') {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 6) throw new TypeError('Invalid teaching materials.');
  const ids = new Set();
  let characters = 0;
  const checked = value.map((item) => {
    if (!plainObject(item) || !safeId(item.id) || ids.has(item.id)
      || !['hint', 'explain'].includes(item.access)) throw new TypeError('Invalid teaching material.');
    ids.add(item.id);
    const title = boundedString(item.title, 160);
    const content = boundedString(item.content, 4000);
    characters += content.length;
    if (characters > 12000) throw new TypeError('Teaching materials are too large.');
    return { id: item.id, title, content, access: item.access };
  });
  // Never let an explanation-only source bypass the host's hint boundary.
  return checked.filter((item) => mode !== 'hint' || item.access === 'hint');
}

/** Only these fields are retained. The host signs authoritative question data. */
export function normalizeQuestion(input) {
  if (!plainObject(input) || !safeId(input.id)) throw new TypeError('Invalid question.');
  const mode = input.mode ?? 'explain';
  if (mode !== 'hint' && mode !== 'explain') throw new TypeError('Invalid question mode.');
  const result = {
    id: input.id,
    topic: boundedString(input.topic, 160),
    stem: boundedString(input.stem, 12_000),
    mode,
  };
  if (input.resumeRequest !== undefined) result.resumeRequest = normalizeResumeRequest(input.resumeRequest);
  const displayNumber = input.displayNumber ?? input.display_number;
  if (displayNumber !== undefined) {
    if (!Number.isInteger(displayNumber) || displayNumber < 1 || displayNumber > 10_000) throw new TypeError('Invalid question number.');
    result.displayNumber = displayNumber;
  }
  if (input.slot !== undefined) {
    if (!Number.isInteger(input.slot) || input.slot < 1 || input.slot > 20) throw new TypeError('Invalid slot.');
    result.slot = input.slot;
  }
  const bankId = input.bankId ?? input.bank_id;
  if (bankId !== undefined) {
    if (typeof bankId !== 'string' || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(bankId)) throw new TypeError('Invalid paper identifier.');
    result.bankId = bankId;
  }
  if (input.section !== undefined) {
    if (!['QA', 'VARC', 'DILR'].includes(input.section)) throw new TypeError('Invalid paper section.');
    result.section = input.section;
  }
  const questionType = input.questionType ?? input.type;
  if (questionType !== undefined) {
    if (!['MCQ', 'TITA'].includes(questionType)) throw new TypeError('Invalid question type.');
    result.questionType = questionType;
  }
  if (input.context !== undefined && input.context !== '') result.context = boundedString(input.context, 20_000);
  const contextTitle = input.contextTitle ?? input.context_title;
  if (contextTitle !== undefined && contextTitle !== '') result.contextTitle = boundedString(contextTitle, 160);
  if (input.options !== undefined) {
    if (!Array.isArray(input.options) || input.options.length > 8) throw new TypeError('Invalid question options.');
    const labels = new Set();
    result.options = input.options.map(option => {
      if (!plainObject(option) || typeof option.label !== 'string' || !/^[A-H]$/.test(option.label) || labels.has(option.label)) throw new TypeError('Invalid option label.');
      labels.add(option.label);
      return { label: option.label, text: boundedString(option.text, 2_000) };
    });
  }
  const sourcePages = input.sourcePages ?? input.source_pages;
  if (sourcePages !== undefined) {
    if (!Array.isArray(sourcePages) || sourcePages.length > 12 || sourcePages.some(page => !Number.isInteger(page) || page < 1 || page > 10_000)) throw new TypeError('Invalid source pages.');
    result.sourcePages = [...new Set(sourcePages)].sort((a, b) => a - b);
  }
  const sourceDocumentId = input.sourceDocumentId ?? input.source_document_id;
  if (sourceDocumentId !== undefined) {
    if (typeof sourceDocumentId !== 'string' || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(sourceDocumentId)) throw new TypeError('Invalid source document.');
    result.sourceDocumentId = sourceDocumentId;
  }
  const referenceStatus = input.referenceStatus ?? input.reference_status;
  if (referenceStatus !== undefined) {
    if (!['reviewed', 'key_only', 'needs_review'].includes(referenceStatus)) throw new TypeError('Invalid reference status.');
    result.referenceStatus = referenceStatus;
  }
  const materials = normalizeTeachingMaterials(input.teaching_materials, mode);
  if (materials !== undefined) result.teaching_materials = materials;
  if (input.materials_status !== undefined) {
    if (!['included', 'question_only', 'not_configured'].includes(input.materials_status)) throw new TypeError('Invalid materials status.');
    result.materials_status = input.materials_status === 'included' && !materials?.length ? 'question_only' : input.materials_status;
  }
  // A signed hint context must never carry a hidden answer key, even if the
  // host accidentally passes its entire resolved object to the signer.
  if (mode === 'explain') {
    const referenceNote = input.referenceNote ?? input.reference_note;
    if (referenceNote !== undefined && referenceNote !== '') result.referenceNote = boundedString(referenceNote, 4_000);
    const providedAnswerKey = input.providedAnswerKey ?? input.answer_key;
    if (providedAnswerKey !== undefined) {
      if (typeof providedAnswerKey !== 'string' && (typeof providedAnswerKey !== 'number' || !Number.isFinite(providedAnswerKey))) throw new TypeError('Invalid provided answer key.');
      result.providedAnswerKey = boundedString(String(providedAnswerKey), 200);
    }
    if (input.answer !== undefined) {
      if (typeof input.answer !== 'string' && (typeof input.answer !== 'number' || !Number.isFinite(input.answer))) throw new TypeError('Invalid answer reference.');
      result.answer = boundedString(String(input.answer), 2_000);
    }
    const steps = referenceList(input.solution_steps, 'step');
    if (steps !== undefined) result.solution_steps = steps;
    const misconceptions = referenceList(input.common_misconceptions, 'mistake');
    if (misconceptions !== undefined) result.common_misconceptions = misconceptions;
    if (input.alternate_method !== undefined) {
      result.alternate_method = Array.isArray(input.alternate_method)
        ? stringList(input.alternate_method)
        : boundedString(input.alternate_method, 6_000);
    }
    // Diagrams a person checked for this question (see server/reviewed-visuals.mjs). Explanation
    // mode only: a reviewed seating state can itself be the answer.
    const reviewed = normalizeReviewedVisuals(input.reviewedVisuals ?? input.reviewed_visuals ?? reviewedVisualsFor(input), result);
    if (reviewed) result.reviewedVisuals = reviewed;
  }
  if (Buffer.byteLength(JSON.stringify(result), 'utf8') > 48 * 1024) throw new TypeError('Question reference is too large.');
  return result;
}

function validSecret(secret) {
  return typeof secret === 'string' && Buffer.byteLength(secret, 'utf8') >= 32
    && Buffer.byteLength(secret, 'utf8') <= 4_096;
}

/** Validates shape and time; now is UNIX epoch seconds. */
export function validateSitePayload(payload, { now = Math.floor(Date.now() / 1000) } = {}) {
  if (!plainObject(payload) || !Number.isFinite(now) || !safeId(payload.sub, 128)) throw new TypeError('Invalid site session.');
  const name = boundedString(payload.name, 80);
  if (/[\x00-\x1f\x7f-\x9f]/u.test(name)) throw new TypeError('Invalid display name.');
  if (!Number.isSafeInteger(payload.iat) || !Number.isSafeInteger(payload.exp)
    || payload.exp <= payload.iat || payload.exp - payload.iat > SITE_TOKEN_LIMITS.lifetimeSeconds
    || payload.iat > now + SITE_TOKEN_LIMITS.futureSkewSeconds || payload.exp <= now
    || payload.iat < now - SITE_TOKEN_LIMITS.lifetimeSeconds - SITE_TOKEN_LIMITS.futureSkewSeconds) {
    throw new TypeError('Site session has expired or is not valid yet.');
  }
  if (typeof payload.nonce !== 'string' || !/^[A-Za-z0-9_-]{20,128}$/.test(payload.nonce)) throw new TypeError('Invalid site session nonce.');
  if (payload.context !== undefined && payload.context !== 'question' && payload.context !== 'dashboard') throw new TypeError('Invalid site context.');
  let result;
  if (payload.context === 'dashboard') {
    if (!Array.isArray(payload.questions) || payload.questions.length !== 0) throw new TypeError('Dashboard context cannot grant question access.');
    result = { sub: payload.sub, name, iat: payload.iat, exp: payload.exp, nonce: payload.nonce, context: 'dashboard', questions: [], dashboard: normalizeDashboardContext(payload.dashboard, { now: payload.iat }) };
  } else {
    if (payload.dashboard !== undefined || !Array.isArray(payload.questions) || payload.questions.length < 1 || payload.questions.length > SITE_TOKEN_LIMITS.questions) throw new TypeError('Invalid site question context.');
    const questions = payload.questions.map(normalizeQuestion);
    if (new Set(questions.map((question) => question.id)).size !== questions.length) throw new TypeError('Duplicate question context.');
    result = { sub: payload.sub, name, iat: payload.iat, exp: payload.exp, nonce: payload.nonce, questions };
  }
  if (Buffer.byteLength(JSON.stringify(result), 'utf8') > SITE_TOKEN_LIMITS.payloadBytes) throw new TypeError('Site context is too large.');
  return result;
}

/** HMAC format is deliberately small and fixed; tokens have no caller-chosen algorithm. */
export function signSiteToken(payload, secret, options) {
  if (!validSecret(secret)) throw new TypeError('CLY_SITE_SECRET must contain at least 32 bytes.');
  const checked = validateSitePayload(payload, options);
  const body = Buffer.from(JSON.stringify(checked), 'utf8').toString('base64url');
  const signature = createHmac('sha256', secret).update(`cly-site-v1.${body}`).digest('base64url');
  return `cly-site-v1.${body}.${signature}`;
}

/** Returns null for all invalid signatures/claims, without echoing token contents. */
export function verifySiteToken(token, secret, options) {
  if (!validSecret(secret) || typeof token !== 'string' || token.length > SITE_TOKEN_LIMITS.tokenChars) return null;
  const match = /^cly-site-v1\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!match) return null;
  const [, body, sent] = match;
  const signature = Buffer.from(sent, 'base64url');
  const expected = createHmac('sha256', secret).update(`cly-site-v1.${body}`).digest();
  if (signature.length !== expected.length || signature.toString('base64url') !== sent || !timingSafeEqual(expected, signature)) return null;
  try {
    const bytes = Buffer.from(body, 'base64url');
    if (bytes.length > SITE_TOKEN_LIMITS.payloadBytes || bytes.toString('base64url') !== body) return null;
    return validateSitePayload(JSON.parse(bytes.toString('utf8')), options);
  } catch {
    return null;
  }
}

export function readCookie(req, name = 'cly_session') {
  if (!/^[A-Za-z0-9_]+$/.test(name)) return null;
  const header = req?.headers?.cookie ?? req?.headers?.get?.('cookie');
  if (typeof header !== 'string' || header.length > 8_192) return null;
  const found = header.split(';').map((part) => part.trim()).filter((part) => part.startsWith(`${name}=`));
  if (found.length !== 1) return null;
  const value = found[0].slice(name.length + 1);
  return /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
}

/** Session tokens are opaque. Path is shared by the UI, API and WebSocket. */
export function sessionCookie(token, { secure = true, maxAge = 28_800 } = {}) {
  if (token !== '' && !/^[A-Za-z0-9_-]{43}$/.test(token)) throw new TypeError('Invalid session token.');
  if (!Number.isInteger(maxAge) || maxAge < 0 || maxAge > 86_400) throw new TypeError('Invalid cookie lifetime.');
  if (token === '' && maxAge !== 0) throw new TypeError('Empty cookie requires expiration.');
  return `cly_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}
