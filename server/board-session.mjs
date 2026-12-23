import { diagramIntent } from '../src/lib/diagram-intent.mjs'
/**
 * The voice board for one Live session (Cly 1.16.0): which visual is on the board and which of
 * its parts are lit. Until 1.15.0 this state lived as a dozen loose variables inside
 * server/live.mjs; it is the same behaviour, in one place that can be tested on its own.
 *
 * The board changes in four ways, each sent to the panel as a `guided_cue`:
 *  - a validated show_visual puts a new visual on the board;
 *  - point_at (or a voice focus step) lights named parts of it;
 *  - Cly's own speech names a part ("side BC", "Bashir") and that part lights up by itself;
 *  - for a question with reviewed states, Cly saying "turn 3" switches to that reviewed state.
 * When the learner asked for a diagram and none was drawn, the reviewed (or derived) diagram
 * for the question is shown instead.
 */
import { logVisual, normalizeVisual } from './visuals.mjs'
import { POINTABLE, inferCaptionFocus, lastVisualIn, normalizePointAt, pointableParts } from './board.mjs'
import { showsObjects } from './picture.mjs'
import { keepsReviewedBoard, reconcileReviewed, requestedDiagram, reviewedOf, reviewedState, stateMention } from './reviewed-visuals.mjs'

export const BOARD_LIMITS = Object.freeze({ captionCues: 40, captionTail: 120, stateTail: 160 })
const DIAGRAM_TYPES = Object.freeze(['geometry', 'arrangement', 'number_line', 'venn', 'bar_chart', 'ratio', 'objects'])

/** Converts a validated focus into the stable target ids the guided stage lights up. */
export function boardCue(visual, focus) {
  if (!focus) return visual
  const targets = []
  const add = (key, prefix) => { for (const i of focus[key] ?? []) targets.push(`${prefix}:${i}`) }
  const next = { ...visual }
  if (visual.type === 'geometry') {
    const segments = [...visual.segments]
    for (const i of focus.segments ?? []) { const segment = segments[i]; if (segment) targets.push(`line:${segment.from}:${segment.to}`) }
    for (const segment of focus.extra ?? []) { segments.push({ from: segment.from, to: segment.to, dashed: !segment.solid }); targets.push(`line:${segment.from}:${segment.to}`) }
    next.segments = segments
    add('points', 'point'); add('circles', 'circle'); add('angles', 'angle')
  }
  add('steps', 'step'); add('marks', 'point'); add('ranges', 'range'); add('sets', 'set'); add('regions', 'region'); add('bars', 'bar'); add('items', 'item'); add('terms', 'term')
  for (const cell of focus.cells ?? []) targets.push(`cell:${cell.row}:${cell.col}`)
  if (visual.type === 'table') for (const column of focus.columns ?? []) for (let row = 0; row < visual.rows.length; row++) targets.push(`cell:${row}:${column}`)
  for (const part of focus.parts ?? []) targets.push(`part:${part.group}:${part.part}`)
  if (visual.type === 'ratio') for (const group of focus.groups ?? []) for (let i = 0; i < (visual.groups[group]?.parts.length ?? 0); i++) targets.push(`part:${group}:${i}`)
  return { ...next, focusTargets: [...new Set(targets)], hiddenTargets: (visual.hiddenTargets ?? []).filter(id => !targets.includes(id)), ...(focus.note ? { caption: focus.note } : {}) }
}

const targetsKey = cue => JSON.stringify([...(cue.focusTargets ?? [])].sort())

/**
 * @param question  the question being discussed (with reviewedVisuals when it has them), or null
 * @param history   saved reply texts, newest last: the board starts with the last visual in them
 * @param send      sends one event to the panel
 * @param blocked   true while Cly's output is held (stop) or being discarded (interruption)
 */
export function createBoardSession({ question = null, history = [], send, blocked = () => false }) {
  // A saved reply is the learner's own stored data: validate its visual again before pointing at it.
  const saved = lastVisualIn(history)
  let visual = null
  if (saved) { try { visual = normalizeVisual(saved, question ?? {}) } catch { visual = null } }
  if (visual && question) visual = reconcileReviewed(question, visual)
  let captionTail = ''; let lastFocusKey = ''; let captionCues = 0
  let stateTail = ''; let lastState = null
  // The question's small pictures (server/picture.mjs), shown once, as Cly starts to answer.
  let picture = null; let pictureShown = showsObjects(history)
  let shownDiagram = false; let typedRequest = ''; let hidden = false; let hiddenNotified = false
  const states = Boolean(reviewedOf(question)?.states)
  const stateType = reviewedOf(question)?.states?.[0]?.visual.type
  const hint = () => question?.mode === 'hint'

  function put(next) {
    visual = next; captionTail = ''; lastFocusKey = ''
    if (states && next?.type === stateType) lastState = stateMention(next.caption)
  }

  function light(focus, id) {
    const cue = boardCue(visual, focus)
    lastFocusKey = targetsKey(cue)
    send({ type: 'guided_cue', id, visual: cue })
    return cue
  }

  return {
    get visual() { return visual },
    get hidden() { return hidden },
    // Negative intent can be honoured on a partial speech caption. Positive intent
    // is applied only at the reply boundary, so 'diagram ... ke bina' cannot re-show it.
    request(text, { allowShow = true } = {}) {
      const intent = diagramIntent(text)
      if (intent === 'hide' && (!hidden || !hiddenNotified)) {
        hidden = true; hiddenNotified = true; captionTail = ''; stateTail = ''; lastFocusKey = ''
        send({ type: 'board_mode', mode: 'hidden', visual })
      } else if (intent === 'show' && hidden && allowShow) {
        hidden = false; shownDiagram = false; captionTail = ''; stateTail = ''; lastFocusKey = ''
        send({ type: 'board_mode', mode: 'guided' })
      }
      return intent
    },
    parts() { return pointableParts(visual) },

    /** Cly's speech so far this turn: switches reviewed states and lights the parts it names. */
    /** delta: new caption text; spoken: characters of this turn's caption so far, delta included. */
    caption(delta, spoken) {
      if (hidden || !visual || typeof delta !== 'string' || !delta) return
      // Where the words were said, so the panel lights a part when its audio plays.
      const at = after => Number.isSafeInteger(spoken) ? { spoken: Math.max(0, spoken - (Number.isFinite(after) ? after : 0)) } : {}
      if (states && visual.type === stateType && !blocked()) {
        stateTail = (stateTail + delta).slice(-BOARD_LIMITS.stateTail)
        const turn = stateMention(stateTail)
        if (turn !== null && turn !== lastState && stateMention(delta) !== null) {
          const state = reviewedState(question, turn)
          if (state) {
            put(state); lastState = turn
            send({ type: 'guided_cue', id: `state-${turn}-${Date.now()}`, visual: state, captionAligned: true, ...at(0) })
            logVisual('voice', 'state_update', { type: state.type })
          }
        }
      }
      if (hint() || blocked() || captionCues >= BOARD_LIMITS.captionCues) return
      const where = {}
      const focus = inferCaptionFocus(visual, delta, captionTail, where)
      captionTail = (captionTail + delta).slice(-BOARD_LIMITS.captionTail)
      if (!focus) return
      const cue = boardCue(visual, focus)
      const key = targetsKey(cue)
      if (!cue.focusTargets?.length || key === lastFocusKey) return
      lastFocusKey = key
      send({ type: 'guided_cue', id: `caption-focus-${++captionCues}-${Date.now()}`, visual: cue, captionAligned: true, ...at(where.after) })
      logVisual('voice', 'caption_focus', { type: visual.type })
    },

    /** The learner typed this request (spoken requests come from the live caption instead). */
    typed(text) { typedRequest = String(text ?? ''); this.request(typedRequest) },

    /**
     * Shows the question's reviewed or derived diagram when the learner asked for one and Cly has
     * not drawn one this turn. Returns the visual for the caller to save in the reply, or null.
     */
    ensureRequested(spoken, forceArrangement = false) {
      if (blocked() || !question) return null
      const request = spoken || typedRequest
      this.request(request)
      if (hidden || shownDiagram) return null
      const found = requestedDiagram(question, forceArrangement ? `${request} diagram` : request)
      if (!found) return null
      put(found); shownDiagram = true
      send({ type: 'guided_cue', id: `fallback-${Date.now()}`, visual: found })
      logVisual('voice', 'fallback', { type: found.type })
      return found
    },

    setPicture(value) { picture = value },

    /** Puts the question's small pictures on the board in the first reply. Returns them once, or null. */
    ensurePicture(spoken) {
      const request = spoken || typedRequest
      if (!picture || pictureShown || !request || hint() || blocked()) return null
      this.request(request)
      if (hidden) return null
      put(picture); pictureShown = true
      send({ type: 'guided_cue', id: `picture-${Date.now()}`, visual: picture })
      logVisual('voice', 'picture', { type: picture.type })
      return picture
    },

    /** point_at: lights the named parts. Throws (with a short reason) when nothing matches. */
    pointAt(args, id) {
      if (hidden) throw new TypeError('board_hidden')
      const focus = normalizePointAt(args, visual)
      light(focus, id)
      logVisual('voice', 'pointed', { type: visual.type })
      return focus
    },

    /** A voice focus step on a figure already on the board lights it instead of drawing it again. */
    focusStep(spec, id) {
      if (hidden || spec?.type !== 'focus' || spec.targets?.length || hint() || visual?.type !== 'geometry') return false
      light(normalizePointAt({ segments: spec.segments ?? [], points: spec.points ?? [], ...(spec.note ? { note: spec.note } : {}) }, visual), id)
      logVisual('voice', 'pointed', { type: 'geometry' })
      return true
    },

    /** A step list during a reviewed figure's explanation, or beside the small pictures, keeps them on the board. */
    keepForSteps(spec, id) {
      if (hidden || spec?.type !== 'steps' || (visual?.type !== 'objects' && !keepsReviewedBoard(question, visual))) return null
      const kept = visual.type === 'objects' ? visual : reviewedOf(question).diagram
      put(kept)
      send({ type: 'guided_cue', id, visual: kept })
      return kept
    },

    /** A visual that passed validation: reviewed data wins, then it goes on the board. */
    shown(checked, id) {
      if (hidden) return null
      const final = reconcileReviewed(question, checked)
      if (DIAGRAM_TYPES.includes(final.type)) shownDiagram = true
      if (final.type === 'objects') pictureShown = true
      if (POINTABLE.includes(final.type) && !final.focus) put(final)
      send({ type: 'guided_cue', id, visual: final })
      return final
    },

    /** A turn ended: the next turn may show a diagram again and lights parts afresh. */
    endTurn() { hiddenNotified = false; shownDiagram = false; typedRequest = ''; captionTail = ''; lastFocusKey = ''; captionCues = 0 },
  }
}
