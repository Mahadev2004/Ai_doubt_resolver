/**
 * Reviewed visuals (Cly 1.16.0): diagrams a person has checked for one question, carried with
 * the question as data instead of being written into the code.
 *
 * Until 1.15.0 the CAT 2025 seating set and the circle-chord question had their diagrams written
 * into server/visuals.mjs as code. They now live in data/reviewed-visuals.json, keyed by a
 * fingerprint of the exact question wording, so adding one is a data change. Any site sending
 * the same wording gets them; a website can also pass its own `reviewed_visuals` in a signed
 * question. The same generic code uses either:
 *
 *   {
 *     diagram:   <visual>          shown when the learner asks for a diagram and none was drawn
 *     replace:   true              a model-drawn visual of the same type is replaced by the reviewed one
 *     keepBoard: true              a step list never replaces the reviewed figure on the voice board
 *     states: [                    optional numbered states, spoken as "turn 3" (seating, rounds)
 *       { turn: 3, visual },
 *       { turn: 7, variant: 'clockwise', words: ['clockwise'], exclude: ['counter clockwise'], visual }
 *     ]
 *   }
 *
 * Every visual is validated by normalizeVisual like any other. Reviewed visuals are never used in
 * hint mode or for a question whose reference needs review.
 */
import { createHash } from 'node:crypto'
import BUILT_IN from '../data/reviewed-visuals.json' with { type: 'json' }
import { coordinateDiagramFallback, normalizeVisual, requestsDiagram } from './visuals.mjs'

export const REVIEWED_LIMITS = Object.freeze({ states: 16, words: 6, word: 40, variant: 24, turn: 99, bytes: 32 * 1024 })
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const flat = value => String(value ?? '').replace(/\s+/g, ' ').trim()

/** Validates a question's reviewed visuals; returns the clean object or undefined. Throws on bad input. */
export function normalizeReviewedVisuals(input, question = {}) {
  if (input === undefined || input === null) return undefined
  if (!plain(input)) throw new TypeError('Invalid reviewed visuals.')
  const visual = value => {
    const checked = normalizeVisual(value, question)
    if (!checked || checked.type === 'highlight' || checked.type === 'focus' || checked.focus) throw new TypeError('Invalid reviewed visual.')
    return checked
  }
  const words = value => {
    if (value === undefined) return undefined
    if (!Array.isArray(value) || value.length > REVIEWED_LIMITS.words || value.some(word => typeof word !== 'string' || !word.trim() || word.length > REVIEWED_LIMITS.word)) throw new TypeError('Invalid reviewed visual words.')
    return value.map(word => flat(word).toLowerCase())
  }
  const result = {}
  if (input.diagram !== undefined) result.diagram = visual(input.diagram)
  if (input.replace !== undefined) { if (typeof input.replace !== 'boolean') throw new TypeError('Invalid reviewed visual flag.'); result.replace = input.replace }
  if (input.keepBoard !== undefined) { if (typeof input.keepBoard !== 'boolean') throw new TypeError('Invalid reviewed visual flag.'); result.keepBoard = input.keepBoard }
  if (input.states !== undefined) {
    if (!Array.isArray(input.states) || !input.states.length || input.states.length > REVIEWED_LIMITS.states) throw new TypeError('Invalid reviewed visual states.')
    result.states = input.states.map(state => {
      if (!plain(state) || !Number.isInteger(state.turn) || state.turn < 0 || state.turn > REVIEWED_LIMITS.turn) throw new TypeError('Invalid reviewed visual state.')
      if (state.variant !== undefined && (typeof state.variant !== 'string' || !/^[a-z0-9 _-]{1,24}$/i.test(state.variant))) throw new TypeError('Invalid reviewed visual variant.')
      const entry = { turn: state.turn, visual: visual(state.visual) }
      if (state.variant !== undefined) Object.assign(entry, { variant: state.variant, words: words(state.words) ?? [state.variant.toLowerCase()], ...(state.exclude ? { exclude: words(state.exclude) } : {}) })
      return entry
    })
    const types = new Set(result.states.map(state => state.visual.type))
    if (types.size !== 1 || (result.diagram && !types.has(result.diagram.type))) throw new TypeError('Reviewed visual states must share one type.')
  }
  if (!result.diagram && !result.states) throw new TypeError('Reviewed visuals need a diagram or states.')
  if (Buffer.byteLength(JSON.stringify(result), 'utf8') > REVIEWED_LIMITS.bytes) throw new TypeError('Reviewed visuals are too large.')
  return result
}

/** The identity of a question's wording: reviewed data is attached only to exactly this text. */
export function questionFingerprint(question) {
  return createHash('sha256').update(`${flat(question?.stem)}\n${flat(question?.context)}`).digest('hex').slice(0, 32)
}

/**
 * The reviewed visuals for a raw question from a table (default: data/reviewed-visuals.json),
 * matched by id or, for a site with its own ids, by wording alone. The fingerprint must match
 * either way, so a changed question silently gets none and a stale diagram never shows.
 */
export function reviewedVisualsFor(question, table = BUILT_IN) {
  const questions = plain(table?.questions) ? table.questions : null
  if (!questions) return undefined
  const fingerprint = questionFingerprint(question)
  const byId = typeof question?.id === 'string' && Object.hasOwn(questions, question.id) ? questions[question.id] : null
  const entry = byId?.fingerprint === fingerprint ? byId : Object.values(questions).find(item => plain(item) && item.fingerprint === fingerprint)
  return plain(entry) ? entry.reviewedVisuals : undefined
}

/** The question with `reviewed_visuals` from the table added when it has none of its own. */
export function attachReviewedVisuals(question, table = BUILT_IN) {
  if (question?.reviewedVisuals != null || question?.reviewed_visuals != null) return question
  const reviewed = reviewedVisualsFor(question, table)
  return reviewed ? { ...question, reviewed_visuals: reviewed } : question
}

const resolved = new WeakMap()

/**
 * The validated reviewed visuals in use for a question, or null: its own (a normalized question
 * already carries `reviewedVisuals`), else the built-in ones matched by wording. Never in hint
 * mode or while the question's reference still needs review.
 */
export function reviewedOf(question) {
  if (!plain(question) || question.mode === 'hint' || question.referenceStatus === 'needs_review' || question.reference_status === 'needs_review') return null
  if (plain(question.reviewedVisuals)) return question.reviewedVisuals
  if (!resolved.has(question)) {
    let reviewed = null
    try { reviewed = normalizeReviewedVisuals(question.reviewed_visuals ?? reviewedVisualsFor(question), question) ?? null } catch { reviewed = null }
    // Without reviewed visuals, the validated diagram first drawn for this question (shared cache,
    // server/visual-cache.mjs) is the one shown on a diagram request. It never replaces a drawing.
    if (!reviewed && plain(question.cachedVisual)) {
      try { reviewed = { diagram: normalizeVisual(question.cachedVisual, question), cached: true } } catch { reviewed = null }
    }
    resolved.set(question, reviewed)
  }
  return resolved.get(question)
}

/** "Turn 3", "turn three", "टर्न 3", "starting position" in English, Hindi or mixed speech; null if none. */
export function stateMention(value) {
  const s = String(value ?? '').normalize('NFKC').toLowerCase().replace(/[०-९]/g, d => String(d.charCodeAt(0) - 0x966))
  const m = [...s.matchAll(/(?:\bturn\s*|टर्न\s*)([0-9]{1,2}|zero|one|two|three|four|five|six|seven|eight|nine|ten|एक|दो|तीन|चार|पाँच|पांच|छह|सात|आठ|नौ|दस)(?![\p{L}\p{N}\p{M}])/giu)].at(-1)
  if (m) {
    const n = m[1]
    if (/^\d+$/.test(n)) return Number(n)
    const english = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'].indexOf(n)
    if (english >= 0) return english
    return ['', 'एक', 'दो', 'तीन', 'चार', 'पाँच', 'छह', 'सात', 'आठ', 'नौ', 'दस'].indexOf(n === 'पांच' ? 'पाँच' : n)
  }
  if (/\b(?:initial|starting|start)\b|शुरुआत|प्रारंभ|शुरू/iu.test(s)) return 0
  return null
}

const mentions = (text, word) => new RegExp(`(?:^|[^\\p{L}\\p{N}])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s*')}(?![\\p{L}\\p{N}])`, 'iu').test(text)

/** The reviewed state for a turn; a variant is chosen when the text names it (and not its exclusion). */
export function reviewedState(question, turn, text = '') {
  const reviewed = reviewedOf(question)
  if (!reviewed || !Number.isInteger(turn)) return null
  const states = reviewed.states ?? []
  const said = String(text ?? '').normalize('NFKC').toLowerCase()
  const variant = states.find(state => state.turn === turn && state.variant && state.words.some(word => mentions(said, word)) && !(state.exclude ?? []).some(word => mentions(said, word)))
  return (variant ?? states.find(state => state.turn === turn && !state.variant))?.visual ?? null
}

/** The reviewed diagram for an explicit diagram request: the state it names, else the default. */
export function reviewedDiagram(question, request) {
  const reviewed = reviewedOf(question)
  if (!reviewed || !requestsDiagram(request)) return null
  const turn = stateMention(request)
  return (turn !== null ? reviewedState(question, turn, request) : null) ?? reviewed.diagram ?? null
}

const labelOf = item => String(item?.label ?? '').replace(/^\d+\s*\(([^)]+)\)$/u, '$1').trim().toLowerCase()

/**
 * A model-drawn visual of the reviewed type is replaced by the reviewed one: the state its caption
 * names, else a state with exactly the same items, else the question's default diagram. Any parts
 * the model pointed at are kept.
 */
export function reconcileReviewed(question, visual) {
  const reviewed = reviewedOf(question)
  if (!reviewed || !plain(visual) || visual.focus || !reviewed.replace) return visual
  const type = reviewed.diagram?.type ?? reviewed.states?.[0]?.visual.type
  if (visual.type !== type || (type === 'arrangement' && reviewed.diagram?.layout && visual.layout !== reviewed.diagram.layout)) return visual
  const keep = found => found ? { ...found, ...(visual.focusTargets?.length ? { focusTargets: visual.focusTargets } : {}) } : visual
  if (reviewed.states) {
    const named = stateMention(visual.caption)
    const byCaption = named !== null ? reviewedState(question, named, visual.caption) : null
    if (byCaption) return keep(byCaption)
    if (Array.isArray(visual.items)) {
      const names = visual.items.map(labelOf)
      const same = reviewed.states.find(state => Array.isArray(state.visual.items) && state.visual.items.length === names.length && state.visual.items.every((item, i) => labelOf(item) === names[i]))
      if (same) return same.visual
    }
  }
  return keep(reviewed.diagram ?? null)
}

/** True when the voice board should keep the reviewed figure instead of switching to a step list. */
export function keepsReviewedBoard(question, board) {
  const reviewed = reviewedOf(question)
  return Boolean(reviewed?.keepBoard) && board?.type === reviewed.diagram?.type
}

/** The diagram to show when a learner asks for one and none was drawn: reviewed, else derived from the question. */
export function requestedDiagram(question, request) {
  return reviewedDiagram(question, request) ?? coordinateDiagramFallback(question, request)
}
