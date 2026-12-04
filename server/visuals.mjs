/**
 * Visual explanations (Cly 1.9.0).
 *
 * The model describes a visual as data, never as code: a small JSON object of one of six types.
 * The server validates every object against fixed limits and, for highlights, against the
 * current question's own text, then stores it in the reply as a ```cly-visual fenced block that
 * the panel draws. Anything invalid is dropped, so a bad visual can never break a reply.
 */
export const VISUAL_FENCE = 'cly-visual'
export const VISUAL_LIMITS = Object.freeze({ perReply: 3, focusPerReply: 6, label: 48, caption: 160, quote: 300, context: 80 })
export const VISUAL_TYPES = Object.freeze(['highlight', 'steps', 'number_line', 'venn', 'bar_chart', 'geometry', 'focus', 'table', 'arrangement', 'ratio', 'equation'])

const CONTROL = /[\x00-\x08\x0b-\x1f\x7f]/g
const plain = value => value && typeof value === 'object' && !Array.isArray(value)
function text(value, max, { required = false } = {}) {
  if (value === undefined || value === null || value === '') { if (required) throw new TypeError('Missing text.'); return undefined }
  if (typeof value !== 'string' && typeof value !== 'number') throw new TypeError('Invalid text.')
  const clean = String(value).replace(CONTROL, ' ').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim()
  if (!clean) { if (required) throw new TypeError('Missing text.'); return undefined }
  return clean.slice(0, max)
}
function number(value) {
  const result = typeof value === 'string' && value.trim() ? Number(value) : value
  if (typeof result !== 'number' || !Number.isFinite(result) || Math.abs(result) > 1e12) throw new TypeError('Invalid number.')
  return result
}
function list(value, min, max) {
  if (!Array.isArray(value) || value.length < min || value.length > max) throw new TypeError('Invalid list.')
  return value
}
const label = value => text(value, VISUAL_LIMITS.label)
const caption = value => text(value, VISUAL_LIMITS.caption)

/** The text a highlight may point into: the stem, the shared passage/data, or one option. */
function highlightSource(question, target, option) {
  if (target === 'question') return question?.stem
  if (target === 'passage') return question?.context
  if (target === 'option') return question?.options?.find(item => item?.label?.toUpperCase() === String(option || '').toUpperCase())?.text
  return undefined
}
const fold = value => value.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—−]/g, '-').toLowerCase()

/** Finds `quote` in `source` ignoring case, curly quotes, dashes and spacing; returns the exact span. */
export function locateQuote(source, quote) {
  if (typeof source !== 'string' || typeof quote !== 'string') return null
  const words = fold(quote).split(/\s+/).filter(Boolean)
  if (!words.length) return null
  const escaped = words.map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const match = new RegExp(escaped.join('\\s+')).exec(fold(source))
  return match ? { start: match.index, end: match.index + match[0].length } : null
}

function normalizeHighlight(spec, question) {
  const target = ['question', 'passage', 'option'].includes(spec.target) ? spec.target : 'question'
  const option = target === 'option' ? text(spec.option, 2, { required: true }).toUpperCase() : undefined
  const quote = text(spec.quote, VISUAL_LIMITS.quote, { required: true })
  if (quote.length < 3) throw new TypeError('Quote too short.')
  const source = highlightSource(question, target, option)
  const found = locateQuote(source, quote)
  if (!found) throw new TypeError('Quote is not in the question.')
  const before = source.slice(Math.max(0, found.start - VISUAL_LIMITS.context), found.start)
  const after = source.slice(found.end, found.end + VISUAL_LIMITS.context)
  return {
    type: 'highlight', target, ...(option ? { option } : {}),
    quote: source.slice(found.start, found.end),
    before: (found.start > VISUAL_LIMITS.context ? '…' : '') + before.replace(/\s+/g, ' ').trimStart(),
    after: after.replace(/\s+/g, ' ').trimEnd() + (found.end + VISUAL_LIMITS.context < source.length ? '…' : ''),
    ...(caption(spec.note) ? { note: caption(spec.note) } : {}),
  }
}

const NORMALIZERS = {
  highlight: normalizeHighlight,
  steps(spec) {
    return { type: 'steps', steps: list(spec.steps, 2, 12).slice(0, 6).map(step => ({ title: text(plain(step) ? step.title : step, 60, { required: true }), ...(plain(step) && text(step.detail, 120) ? { detail: text(step.detail, 120) } : {}) })) }
  },
  number_line(spec) {
    const points = list(spec.points ?? [], 0, 8).map(point => ({ value: number(point.value), ...(label(point.label) ? { label: label(point.label) } : {}), ...(point.open ? { open: true } : {}) }))
    const ranges = list(spec.ranges ?? [], 0, 4).map(range => { const from = number(range.from); const to = number(range.to); return { from: Math.min(from, to), to: Math.max(from, to), ...(label(range.label) ? { label: label(range.label) } : {}) } })
    const values = [...points.map(point => point.value), ...ranges.flatMap(range => [range.from, range.to])]
    if (!values.length) throw new TypeError('Nothing on the line.')
    // A line that does not cover its own marks is widened rather than rejected.
    let min = spec.min === undefined || spec.min === null || spec.min === '' ? Math.min(...values) : Math.min(number(spec.min), ...values)
    let max = spec.max === undefined || spec.max === null || spec.max === '' ? Math.max(...values) : Math.max(number(spec.max), ...values)
    if (!(min < max)) { min -= 1; max += 1 }
    return { type: 'number_line', min, max, points, ranges }
  },
  venn(spec) {
    const sets = list(spec.sets, 2, 3).map(set => label(plain(set) ? set.label : set) ?? (() => { throw new TypeError('Missing set.') })())
    const key = value => (label(value) ?? '').toLowerCase()
    // Regions naming an unknown set or carrying no value are skipped, not fatal.
    const regions = list(spec.regions ?? [], 0, 8).flatMap(region => {
      if (!plain(region) || !Array.isArray(region.sets) || !region.sets.length) return []
      const members = [...new Set(region.sets.map(name => sets.findIndex(set => set.toLowerCase() === key(name))))].sort()
      const value = text(region.value ?? region.label, VISUAL_LIMITS.label)
      return members.includes(-1) || members.length > sets.length || value === undefined ? [] : [{ sets: members, value }]
    })
    return { type: 'venn', sets, regions, ...(label(spec.outside) ? { outside: label(spec.outside) } : {}) }
  },
  bar_chart(spec) {
    return { type: 'bar_chart', bars: list(spec.bars, 1, 16).slice(0, 8).map(bar => ({ label: label(bar.label) ?? '', value: number(bar.value) })), ...(label(spec.unit) ? { unit: label(spec.unit) } : {}) }
  },
  table(spec) {
    const columns = list(spec.columns, 1, 8).map(x => text(x, 32, { required: true }))
    const rows = list(spec.rows, 1, 12).map(row => list(row, columns.length, columns.length).map(cell => text(cell, 48) ?? ''))
    const active = list(spec.active ?? [], 0, 12).map(cell => {
      const row = number(cell.row); const col = number(cell.col)
      if (!Number.isInteger(row) || !Number.isInteger(col) || row < 0 || row >= rows.length || col < 0 || col >= columns.length) throw new TypeError('Invalid cell.')
      return { row, col }
    })
    return { type: 'table', columns, rows, active }
  },
  arrangement(spec) {
    // A malformed array must identify its field, rather than the generic "Invalid list."
    let raw = spec.items
    if (typeof raw === 'string' && raw.length <= 1800) {
      try { raw = JSON.parse(raw) } catch { throw new TypeError('arrangement.items: expected JSON array') }
    }
    if (!Array.isArray(raw) || raw.length < 2 || raw.length > 12) throw new TypeError('arrangement.items: expected 2-12 entries')
    const items = raw.map(item => {
      const value = text(plain(item) ? item.label : item, 32) ?? '?'
      return { label: value, ...(plain(item) && item.active === true ? { active: true } : {}) }
    })
    return { type: 'arrangement', layout: spec.layout === 'circle' ? 'circle' : 'row', items }
  },
  ratio(spec) {
    const groups = list(spec.groups, 1, 3).map(group => {
      const parts = list(group.parts, 1, 6).map(part => {
        const value = number(part.value)
        if (value < 0) throw new TypeError('Negative part.')
        return { label: text(part.label, 24, { required: true }), value }
      })
      if (!parts.some(part => part.value > 0)) throw new TypeError('Empty ratio.')
      return { label: text(group.label, 32, { required: true }), parts }
    })
    return { type: 'ratio', groups, ...(label(spec.unit) ? { unit: label(spec.unit) } : {}) }
  },
  equation(spec) {
    const terms = list(spec.terms, 1, 16).map(term => ({
      label: text(plain(term) ? term.label : term, 64, { required: true }),
      ...(plain(term) && term.active === true ? { active: true } : {}),
    }))
    if (!terms.some(term => term.active)) throw new TypeError('No highlighted term.')
    return { type: 'equation', terms }
  },
  geometry(spec) {
    const raw = list(spec.points, 2, 10).map(point => ({ id: text(point.id ?? point.label, 6, { required: true }), x: number(point.x), y: number(point.y), ...(label(point.label) && label(point.label) !== text(point.id, 6) ? { label: label(point.label) } : {}) }))
    const ids = new Set(raw.map(point => point.id))
    if (ids.size !== raw.length) throw new TypeError('Duplicate point.')
    const known = id => { const value = text(id, 6, { required: true }); if (!ids.has(value)) throw new TypeError('Unknown point.'); return value }
    // Points may use any units (for example real lengths); they are fitted into the sketch box.
    const xs = raw.map(point => point.x); const ys = raw.map(point => point.y)
    const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys))
    if (!(span > 0)) throw new TypeError('All points coincide.')
    // Always fitted and centred in 10-90, so every sketch has the same size whatever units were used.
    const scale = 80 / span
    const left = Math.min(...xs); const top = Math.min(...ys)
    const offsetX = 10 + (80 - (Math.max(...xs) - left) * scale) / 2
    const offsetY = 10 + (80 - (Math.max(...ys) - top) * scale) / 2
    const round = value => Math.round(value * 10) / 10
    const points = raw.map(point => ({ ...point, x: round(offsetX + (point.x - left) * scale), y: round(offsetY + (point.y - top) * scale) }))
    return {
      type: 'geometry', points,
      segments: list(spec.segments ?? [], 0, 15).map(segment => ({ from: known(segment.from), to: known(segment.to), ...(label(segment.label) ? { label: label(segment.label) } : {}), ...(segment.dashed ? { dashed: true } : {}) })),
      ...(spec.angles === undefined ? {} : { angles: list(spec.angles, 0, 8).map(a=>({a:known(a.a),vertex:known(a.vertex),b:known(a.b),...(label(a.label)?{label:label(a.label)}:{})})).filter(a=>new Set([a.a,a.vertex,a.b]).size===3) }),
      circles: list(spec.circles ?? [], 0, 3).map(circle => { const radius = round(number(circle.radius) * scale); if (radius <= 0) throw new TypeError('Invalid radius.'); return { center: known(circle.center), radius: Math.min(radius, 60), ...(label(circle.label) ? { label: label(circle.label) } : {}) } }),
    }
  },
  /**
   * A step of a figure already shown: the same sketch again with the sides and points this step
   * uses highlighted. A named side that is not drawn yet (an altitude, a diagonal) is added dashed.
   */
  focus(spec, _question, { geometry } = {}) {
    if (!geometry) throw new TypeError('No figure to focus.')
    const ids = new Set(geometry.points.map(point => point.id))
    const pair = value => {
      if (plain(value)) return [text(value.from, 6), text(value.to, 6)]
      const raw = text(value, 13) ?? ''
      const parts = raw.split(/[\s-]+/).filter(Boolean)
      if (parts.length === 2) return parts
      for (let i = 1; i < raw.length; i++) if (ids.has(raw.slice(0, i)) && ids.has(raw.slice(i))) return [raw.slice(0, i), raw.slice(i)]
      return []
    }
    const at = new Map(geometry.points.map(point => [point.id, point]))
    const onSegment = (p, a, b) => Math.abs((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) <= 0.5 * Math.hypot(b.x - a.x, b.y - a.y)
      && Math.min(a.x, b.x) - 0.5 <= p.x && p.x <= Math.max(a.x, b.x) + 0.5 && Math.min(a.y, b.y) - 0.5 <= p.y && p.y <= Math.max(a.y, b.y) + 0.5
    const onDrawnSide = (from, to) => geometry.segments.some(segment => onSegment(at.get(from), at.get(segment.from), at.get(segment.to)) && onSegment(at.get(to), at.get(segment.from), at.get(segment.to)))
    const segments = geometry.segments.map(segment => ({ ...segment, highlight: undefined }))
    let marked = 0
    for (const value of list(spec.segments ?? [], 0, 8)) {
      const [from, to] = pair(value)
      if (!ids.has(from) || !ids.has(to) || from === to) continue
      const existing = segments.find(segment => (segment.from === from && segment.to === to) || (segment.from === to && segment.to === from))
      if (existing) existing.highlight = true
      // A part of a drawn side (BD on BC) is drawn solid; a new line (an altitude) is dashed.
      else segments.push({ from, to, ...(onDrawnSide(from, to) ? {} : { dashed: true }), highlight: true, ...(plain(value) && label(value.label) ? { label: label(value.label) } : {}) })
      marked += 1
    }
    const focusPoints = new Set(list(spec.points ?? [], 0, 10).map(point => text(plain(point) ? point.id : point, 6)).filter(id => ids.has(id)))
    if (!marked && !focusPoints.size) throw new TypeError('Nothing to focus.')
    return {
      type: 'geometry', focus: true,
      points: geometry.points.map(point => ({ ...point, ...(focusPoints.has(point.id) ? { highlight: true } : {}) })),
      segments: segments.map(({ highlight, ...segment }) => highlight ? { ...segment, highlight: true } : segment),
      circles: geometry.circles,
      ...(geometry.angles?{angles:geometry.angles}:{}),
      ...(caption(spec.note ?? spec.caption) ? { caption: caption(spec.note ?? spec.caption) } : {}),
    }
  },
}

/** The last full figure (not a step focus) in some saved replies, so a later step can point at it. */
export function lastGeometryIn(texts) {
  let found = null
  for (const value of Array.isArray(texts) ? texts : []) {
    if (typeof value !== 'string' || !value.includes('```' + VISUAL_FENCE)) continue
    for (const match of value.matchAll(/```cly-visual[^\n]*\n([\s\S]*?)\n```/g)) {
      try { const visual = JSON.parse(match[1]); if (visual?.type === 'geometry' && !visual.focus && Array.isArray(visual.points) && Array.isArray(visual.segments)) found = { points: visual.points, segments: visual.segments, circles: Array.isArray(visual.circles) ? visual.circles : [], ...(Array.isArray(visual.angles)?{angles:visual.angles}:{}) } } catch {}
    }
  }
  return found
}


/** Stable addresses for every part of a normalized figure; focus cannot invent content. */
export function visualTargetIds(v) {
  switch(v?.type) {
    case 'geometry': return [...v.points.map(p=>'point:'+p.id), ...v.segments.map(s=>'line:'+s.from+':'+s.to), ...v.circles.map((_,i)=>'circle:'+i), ...(v.angles??[]).map((_,i)=>'angle:'+i)]
    case 'steps': return v.steps.map((_,i)=>'step:'+i)
    case 'number_line': return [...v.points.map((_,i)=>'point:'+i), ...v.ranges.map((_,i)=>'range:'+i)]
    case 'venn': return [...v.sets.map((_,i)=>'set:'+i), ...v.regions.map((_,i)=>'region:'+i), ...(v.outside?['outside']:[])]
    case 'bar_chart': return v.bars.map((_,i)=>'bar:'+i)
    case 'table': return v.rows.flatMap((r,i)=>r.map((_,j)=>'cell:'+i+':'+j))
    case 'arrangement': return v.items.map((_,i)=>'item:'+i)
    case 'ratio': return v.groups.flatMap((g,i)=>g.parts.map((_,j)=>'part:'+i+':'+j))
    case 'equation': return v.terms.map((_,i)=>'term:'+i)
    case 'highlight': return ['quote']
    default: return []
  }
}
function guidedTargets(value, valid, field = 'targets') {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value) || value.length > 24) throw new TypeError(field + ': expected array of up to 24 IDs')
  return [...new Set(value.map(id=>text(id,40,{required:true})))].filter(id=>valid.includes(id))
}
function decorateGuided(v, spec) {
  const valid = visualTargetIds(v)
  const targets = guidedTargets(spec.targets, valid)
  const hiddenTargets = guidedTargets(spec.hide, valid, 'hide')
  return {...v, ...(targets.length?{focusTargets:targets}:{}), ...(hiddenTargets.length?{hiddenTargets}:{} )}
}

/** Validates one visual for this question; returns { visual } or { reason } (a short code, never content). */
export function checkVisual(spec, question, context = {}) {
  try {
    if (!plain(spec)) return { reason: 'not_object' }
    if (!VISUAL_TYPES.includes(spec.type)) return { reason: 'unknown_type' }
    const visual = decorateGuided(NORMALIZERS[spec.type](spec, question, context), spec)
    const title = caption(spec.caption)
    return { visual: title && spec.type !== 'highlight' && spec.type !== 'focus' ? { ...visual, caption: title } : visual }
  } catch (error) { return { reason: String(error?.message || 'invalid').slice(0, 60) } }
}

/** Validates one visual for this question; returns the normalized visual or null. */
export function normalizeVisual(spec, question, context) {
  return checkVisual(spec, question, context).visual ?? null
}

/**
 * Per-reply bookkeeping shared by text and voice: figure and focus limits, and the figure that a
 * later focus step points at. `geometry` may start from an earlier reply.
 */
export function visualTracker(geometry = null) {
  const state = { geometry, last: geometry?{type:'geometry',...geometry}:null, figures: 0, focuses: 0 }
  return {
    get geometry() { return state.geometry },
    reset() { state.figures = 0; state.focuses = 0 },
    check(spec, question) {
      const focus = spec?.type === 'focus'
      if (focus ? state.focuses >= VISUAL_LIMITS.focusPerReply : state.figures >= VISUAL_LIMITS.perReply) return { reason: 'too_many' }
      let checked
      if (focus && Array.isArray(spec.targets) && spec.targets.length && state.last) {
        const valid = visualTargetIds(state.last)
        let targets, reveal
        try { targets = guidedTargets(spec.targets, valid); reveal = guidedTargets(spec.reveal, valid) } catch { return {reason:'invalid_targets'} }
        if (!targets.length) return {reason:'unknown_focus_target'}
        const hiddenTargets = (state.last.hiddenTargets || []).filter(id=>!targets.includes(id)&&!reveal.includes(id))
        checked = {visual:{...state.last, ...(state.last.type==='geometry'?{focus:true,points:state.last.points.map(({highlight,...p})=>p),segments:state.last.segments.map(({highlight,...s})=>s)}:{}), focusTargets:targets, hiddenTargets, ...(caption(spec.note ?? spec.caption)?{caption:caption(spec.note ?? spec.caption)}:{})}}
      } else checked = checkVisual(spec, question, { geometry: state.geometry })
      if (!checked.visual) return checked
      if (focus) state.focuses += 1; else state.figures += 1
      state.last = checked.visual
      if (!focus && checked.visual.type === 'geometry' && !checked.visual.focus) state.geometry = { points: checked.visual.points, segments: checked.visual.segments, circles: checked.visual.circles, ...(checked.visual.angles?{angles:checked.visual.angles}:{}) }
      return checked
    },
  }
}

/** One log line per decision: type and reason only, never the learner's or model's text. */
export function logVisual(surface, outcome, { type, reason } = {}) {
  try { console.log(JSON.stringify({ event: 'cly_visual', surface, outcome, ...(VISUAL_TYPES.includes(type) ? { type } : {}), ...(reason ? { reason } : {}) })) } catch {}
}

export function visualFence(visual) {
  return '```' + VISUAL_FENCE + '\n' + JSON.stringify(visual) + '\n```'
}

/**
 * Replaces every cly-visual block in a reply with its validated form and drops invalid ones,
 * keeping at most VISUAL_LIMITS.perReply. Without a question (homepage replies) all are dropped.
 */
export function sanitizeVisuals(answer, question, { previousGeometry = null } = {}) {
  if (typeof answer !== 'string' || !answer.includes('```' + VISUAL_FENCE)) {
    if (question && typeof answer === 'string') logVisual('text', 'none')
    return answer
  }
  const tracker = visualTracker(previousGeometry)
  const result = answer.replace(/```cly-visual[^\n]*\n([\s\S]*?)(?:\n```|$)/g, (_, body) => {
    let spec = null
    try { spec = JSON.parse(body) } catch { spec = null }
    const checked = !question ? { reason: 'no_question' } : spec && question.mode === 'hint' && spec.type !== 'highlight' ? { reason: 'hint_visual_restricted' } : spec ? tracker.check(spec, question) : { reason: 'bad_json' }
    if (!checked.visual) { logVisual('text', 'dropped', { type: spec?.type, reason: checked.reason }); return '' }
    logVisual('text', 'shown', { type: spec.type })
    return visualFence(checked.visual)
  })
  return result.replace(/\n{3,}/g, '\n\n').trim()
}

const SHAPES = `Shapes (JSON, double quotes, numbers as numbers):
- highlight: {"type":"highlight","target":"question|passage|option","option":"B (only for option)","quote":"exact words copied from that text, 3 to 300 characters","note":"optional short reason"}
- steps: {"type":"steps","steps":[{"title":"Given: a - 6d = 4","detail":"optional"}, ... 2 to 6 steps],"caption":"optional"}
- number_line: {"type":"number_line","min":-5,"max":10,"points":[{"value":2,"label":"x = 2","open":false}],"ranges":[{"from":2,"to":7,"label":"solution"}]}
- venn: {"type":"venn","sets":["Cricket","Football"],"regions":[{"sets":["Cricket"],"value":"12"},{"sets":["Cricket","Football"],"value":"5"}],"outside":"3"}
- bar_chart: {"type":"bar_chart","bars":[{"label":"2023","value":40}],"unit":"%"}
- geometry: {"type":"geometry","points":[{"id":"A","x":10,"y":80},{"id":"B","x":90,"y":80},{"id":"C","x":50,"y":15}],"segments":[{"from":"A","to":"B","label":"8 cm"}],"circles":[{"center":"C","radius":20}]} (any units, such as the real lengths; y grows downward; the sketch is fitted automatically)
- table: {"type":"table","columns":["Person","Day"],"rows":[["A","?"],["B","Tue"]],"active":[{"row":1,"col":1}]} (zero-based row and column)
- arrangement: {"type":"arrangement","layout":"row","items":[{"label":"A"},{"label":"?","active":true},{"label":"B"}]} (row or circle, clockwise for circle)
- ratio: {"type":"ratio","unit":"L","groups":[{"label":"Before","parts":[{"label":"Acid","value":60},{"label":"Water","value":140}]}]}
- equation: {"type":"equation","terms":[{"label":"a + "},{"label":"b − c","active":true},{"label":" = 12"}]} (literal mathematical fragments, use Unicode operators)
- focus: {"type":"focus","segments":[{"from":"A","to":"D"}],"points":[{"id":"D"}],"note":"AD is the altitude to BC"} (the last figure again with these sides and points highlighted; a side not drawn yet is added dashed)`

const WHEN = `Draw a diagram when the learner requests a visual explanation; otherwise explain naturally unless a diagram is already on the teaching board. Once a visual exists, always highlight the relevant parts automatically as you explain, without requiring a separate request (at most two base diagrams per reply, plus focus steps):
- Geometry or mensuration (triangle, circle, polygon, quadrilateral, coordinates): when a visual is requested, use a complete geometry sketch with the actual circle or polygon, vertex names, given and correctly derived lengths, and angle labels, not a list of steps. Keep the original figure and add relevant computed values when established. Include every point you will need later, such as the foot of an altitude, a midpoint or a centre. Then, for each step that uses particular sides or points, add a focus visual naming them just before you explain that step (up to six focus steps), so the learner sees exactly which sides you mean. If the figure was already shown earlier in this conversation, go straight to focus steps.
- For a requested visual in other questions, choose a useful diagram or a 2 to 6-step flow. Do not replace an existing geometry sketch with a list of steps merely because a full solution is requested.
- Sets: venn; inequalities: number_line; comparisons: bar_chart. DILR assignments or comparisons: table (unknown cells "?"); seating/order: arrangement; mixtures, fractions and percentages: ratio (actual part quantities, consistent units); substitution and cancellation: equation (highlight the exact expression). A later visual can show only the updated step. Do not use a diagram if a simple sentence suffices.
- When the point depends on particular words of the question, passage or an option (a condition in the stem, an RC line, a DILR clue, why an option fails): highlight those exact words, copied character for character.
- A request for a visual is a hard priority, even if brief or repeated: diagram, sketch, figure, graph, draw, visual, डायग्राम, डाइग्राम, चित्र, आकृति, ग्राफ, नक्शा, diagram dikhao, diagram ke saath samjhao, bana ke samjhao, figure se samjhao. Recognize Hindi, Roman Hinglish, mixed scripts and speech-recognition variants. In voice call show_visual BEFORE any spoken explanation; if it fails, retry once with a simpler valid diagram. Never merely paraphrase the question or claim a diagram is visible without tool success. For a repeated request show the board again even if the diagram was shown earlier. Hint-only limits still apply.
Skip visuals only for a short reply that does not need one, such as a one-line clarification. Do not describe the visual's data in words; explain what it shows. In hint mode, a visual may point to where to look but must not show the answer or later steps.`

/** Prompt rules for visuals; text replies embed blocks, voice calls show_visual. */
export function visualInstruction({ voice = false } = {}) {
  return voice
    ? `VISUALS:\n${WHEN}\nTo show one, call show_visual as a real function call with "type" and that type's fields. Call it before you speak the part it illustrates: the figure before your first sentence about the solution, and each focus just before its step. Never speak or write the function name, its arguments or JSON. Keep talking naturally while it is shown; if it reports an error on an explicit visual request, retry once with a simpler valid visual before explaining; otherwise carry on without it.\n${VOICE_FIELDS}`
    : `VISUALS:\n${WHEN}\nTo add one, put a fenced block in the answer string on its own lines: three backticks followed by ${VISUAL_FENCE}, a newline, one JSON object, a newline and three closing backticks. Escape it correctly inside the JSON answer.\n${SHAPES}`
}

const VOICE_FIELDS = `show_visual fields by type:
- highlight: target ("question", "passage" or "option"), option (letter, only for an option), quote (exact words from that text), note (optional).
- steps: steps (2 to 6 short strings).
- number_line: points (each value and label), ranges (each from, to, label), optional min and max.
- venn: sets (2 or 3 names), regions (each sets: the names it belongs to, and value), outside (optional).
- bar_chart: bars (each label and value), unit (optional).
- geometry: points (each id, x, y; real lengths are fine, the sketch is fitted automatically; y grows downward), segments (each from, to, label), circles (each center, radius, label), angles (each a, vertex, b, label; use the actual angle value). Label lengths with math symbols, e.g. 6√2 or \\sqrt{14}, and retain the vertex ID. Include all essential figure edges.
- table: columns (names), rows (arrays of cell strings), active (zero-based row and col).
- arrangement: layout ("row" or "circle"), items (an array of 2 to 12 objects, each with label and optional active boolean). For seven chairs use exactly seven entries ordered clockwise, including empty seats; e.g. {"type":"arrangement","layout":"circle","items":[{"label":"Empty"},{"label":"Davies"},{"label":"Empty"},{"label":"Bashir"},{"label":"Empty"},{"label":"Aslam"},{"label":"Chhavi"}]}. Never omit items, put the entire list in a single label, or omit a person who moved. Use an actual arrangement rather than replacing a requested circle with a table.
- ratio: groups (label, parts each label and nonnegative value), unit.
- equation: terms (label and active boolean, literal mathematical fragments).
- focus: segments (each from, to: the sides this step uses), points (each id), note (what this step does, one short line). It redraws the last figure with those highlighted.
Every type may have a short caption. For guided delivery, targets is an array of exact element IDs to highlight. Use type focus with targets and optional reveal to update the last visual without drawing another. IDs: geometry point:A, line:A:B, circle:0; steps step:0; number line point:0 or range:0; venn set:0 or region:0 or outside; bar bar:0; table cell:0:1; arrangement item:0; ratio part:0:1; equation term:0; highlight quote. Indices are zero-based. A base visual may use hide for answer elements to reveal progressively (never hide given data). Call focus immediately BEFORE speaking the corresponding step, one short phrase or step per focus. Do not call future focus steps in a batch. Explicit diagram requests require a spoken explanation as well.`

const STRING = { type: 'STRING' }
const NUMBER = { type: 'NUMBER' }
const BOOLEAN = { type: 'BOOLEAN' }
const array = items => ({ type: 'ARRAY', items })
const object = properties => ({ type: 'OBJECT', properties })

export const SHOW_VISUAL_DECLARATION = Object.freeze({
  name: 'show_visual',
  description: 'Display a simple visual in the Cly conversation while you explain: a highlight of the exact words in the question, passage or an option, a step flow, a number line, a Venn diagram, a small bar chart, geometry sketch, assignment table, arrangement, ratio bar or highlighted equation. Invoke as a real function call; never say its arguments or the tool name aloud.',
  behavior: 'BLOCKING',
  parameters: {
    type: 'OBJECT',
    properties: {
      type: { type: 'STRING', enum: [...VISUAL_TYPES] },
      caption: STRING,
      target: { type: 'STRING', enum: ['question', 'passage', 'option'] },
      option: STRING, quote: STRING, note: STRING,
      targets: array(STRING), hide: array(STRING), reveal: array(STRING),
      steps: array(STRING),
      min: NUMBER, max: NUMBER,
      points: array(object({ id: STRING, label: STRING, value: NUMBER, x: NUMBER, y: NUMBER })),
      ranges: array(object({ from: NUMBER, to: NUMBER, label: STRING })),
      sets: array(STRING),
      regions: array(object({ sets: array(STRING), value: STRING })),
      outside: STRING,
      bars: array(object({ label: STRING, value: NUMBER })),
      unit: STRING,
      columns: array(STRING), rows: array(array(STRING)),
      active: array(object({ row: NUMBER, col: NUMBER })),
      layout: { type: 'STRING', enum: ['row', 'circle'] },
      items: array(object({ label: STRING, active: BOOLEAN })),
      groups: array(object({ label: STRING, parts: array(object({ label: STRING, value: NUMBER })) })),
      terms: array(object({ label: STRING, active: BOOLEAN })),
      segments: array(object({ from: STRING, to: STRING, label: STRING })),
      circles: array(object({ center: STRING, radius: NUMBER, label: STRING })),
      angles: array(object({ a: STRING, vertex: STRING, b: STRING, label: STRING })),
    },
    required: ['type'],
  },
})

/** Keys show_visual accepts: the typed fields, or the 1.9.0 single JSON string. */
export const SHOW_VISUAL_KEYS = Object.freeze([...Object.keys(SHOW_VISUAL_DECLARATION.parameters.properties), 'visual'])

// Explicit visual intent, independent of the reply language. No external model call.
export function requestsDiagram(value) {
  const s=String(value??'').normalize('NFKC').toLowerCase();
  if (/\b(?:no|without)\s+(?:a\s+)?(?:diagram|visual|figure|sketch|graph)\b|(?:बिना|मत)\s*(?:डायग्राम|चित्र|आकृति|ग्राफ)|\bdiagram\s+(?:mat|nahi|nahin)\b/u.test(s)) return false;
  return /\b(?:diagram+m?|visual|figure|sketch|graph|draw|diagrammatic)\b|डायग्राम|डाइग्राम|चित्र|आकृति|ग्राफ|नक्शा|डायग्रम/iu.test(s);
}
export function coordinateDiagramFallback(question, request) {
  if (!question || question.mode==='hint' || question.referenceStatus==='needs_review' || question.reference_status==='needs_review' || !requestsDiagram(request)) return null;
  const stem=String(question.stem??'').replace(/[−–]/g,'-');
  if(!/\bparallelogram\s+PQRS\b/i.test(stem)||!/\b(?:QS|SQ)\b/.test(stem)||!/x[-\s]axis/i.test(stem))return null;
  const named=stem.match(/\bP\s*\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\).*?\bQ\s*\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\).*?\bR\s*\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\)/is);
  const ordered=/vertices\s+P\s*,\s*Q\s+and\s+R\b/i.test(stem)&&/respectively/i.test(stem);
  const pairs=Array.from(stem.matchAll(/\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\)/g));
  const nums=named?named.slice(1).map(Number):ordered&&pairs.length===3?pairs.flatMap(m=>[Number(m[1]),Number(m[2])]):[];
  if(nums.length!==6||!nums.every(n=>Number.isFinite(n)&&Math.abs(n)<1e6))return null;
  const [px,py,qx,qy,rx,ry]=nums,sx=px+rx-qx,sy=py+ry-qy;
  if(sy===qy||Math.min(qy,sy)>0||Math.max(qy,sy)<0||Math.abs((qx-px)*(ry-qy)-(qy-py)*(rx-qx))<1e-9)return null;
  const xlo=Math.min(px,qx,rx,sx,0)-1,xhi=Math.max(px,qx,rx,sx,0)+1;
  const spec={type:'geometry',points:[
    {id:'P',x:px,y:-py,label:'P ('+px+', '+py+')'},
    {id:'Q',x:qx,y:-qy,label:'Q ('+qx+', '+qy+')'},
    {id:'R',x:rx,y:-ry,label:'R ('+rx+', '+ry+')'},
    {id:'S',x:sx,y:-sy,label:'S'},
    {id:'X1',x:xlo,y:0,label:'x-axis'},
    {id:'X2',x:xhi,y:0,label:'x'},
    {id:'A',x:qx+(sx-qx)*(-qy)/(sy-qy),y:0,label:'(a, 0)'}],
    segments:[{from:'P',to:'Q'},{from:'Q',to:'R'},{from:'R',to:'S'},{from:'S',to:'P'},{from:'Q',to:'S',dashed:true,label:'QS'},{from:'X1',to:'X2'}],
    caption:'Parallelogram PQRS and the diagonal QS crossing the x-axis'};
  return normalizeVisual(spec,question);
}

/** Only the independently checked CAT 2025 seating set, with its exact reviewed context.
 * Never use these positions for other seating problems or for hints.
 * Each state is in the order Aslam, Bashir, Chhavi, Davies; the two paths
 * differ only at turn 7. All states were enumerated using the first-empty rule.
 */
const REVIEWED_SEATING_CONTEXT = "A round table has seven chairs around it. The chairs are numbered 1 through 7 in a clockwise direction. Four friends, Aslam, Bashir, Chhavi, and Davies, sit on four of the chairs. In the starting position, Aslam and Chhavi are sitting next to each other, while for Bashir as well as Davies, there are empty chairs on either side of the chairs that are sitting on. The friends take turns moving either clockwise or counter clockwise from their chair. The friend who has to move in a turn occupies the first empty chair in whichever direction (s)he chooses to move. Aslam moves first (Turn 1), followed by Bashir, Chhavi, and Davies (Turns 2, 3, and 4, respectively). Then Aslam moves again followed by Bashir, and Chhavi (Turns 5, 6, and 7, respectively). The following information is known. 1. The four friends occupy adjacent chairs only at the end of Turn 2 and Turn 6. 2. Davies occupies Chair 2 after Turn 1 and Chair 4 after Turn 5, and Chhavi occupies Chair 7 after Turn 2"
const REVIEWED_SEATING_STEMS = {"What is the number of the chair initially occupied by Bashir?":0,"Who sits on the chair numbered 4 at the end of Turn 3?":3,"Which of the chairs are occupied at the end of Turn 6?":6,"Which of the following BEST describes the friends sitting on chairs adjacent to the one occupied by Bashir at the end of Turn 7?":7}
const REVIEWED_SEATING_STATES = [[6,4,7,2],[1,4,7,2],[1,3,7,2],[1,3,6,2],[1,3,6,4],[7,3,6,4],[7,5,6,4],[7,5,3,4]]
const cleanSeatingText = value => String(value??'').replace(/\s+/g,' ').trim()
export function seatingDiagramFallback(question, request) {
  if (!question || question.mode==='hint' || question.referenceStatus==='needs_review' || question.reference_status==='needs_review' || !requestsDiagram(request)) return null
  if (cleanSeatingText(question.context)!==REVIEWED_SEATING_CONTEXT) return null
  const defaultTurn=REVIEWED_SEATING_STEMS[cleanSeatingText(question.stem)]
  if(!Number.isInteger(defaultTurn))return null
  const asked=String(request).normalize('NFKC').toLowerCase().replace(/[०-९]/g,d=>String(d.charCodeAt(0)-0x966))
  const named=asked.match(/(?:\bturn\s*|टर्न\s*)([0-7])\b/u)
  const word=asked.match(/\bturn\s+(zero|one|two|three|four|five|six|seven)\b/u)
  const start=/\b(?:initial|starting|start)\b|शुरुआत|प्रारंभ|शुरू/iu.test(asked)
  const turn=named?Number(named[1]):word?['zero','one','two','three','four','five','six','seven'].indexOf(word[1]):start?0:defaultTurn
  const positions=[...REVIEWED_SEATING_STATES[turn]]
  if(turn===7&&/\bclockwise\b|chair\s*(?:1|one)\b/i.test(asked)&&!/counter[ -]?clockwise/i.test(asked))positions[2]=1
  const names=['Aslam','Bashir','Chhavi','Davies']
  const items=Array.from({length:7},(_,i)=>({label:names[positions.indexOf(i+1)]??'Empty'}))
  const caption=turn===0?'Starting positions':turn===7?'One valid Turn 7 arrangement; Chhavi can also occupy Chair '+(positions[2]===3?1:3):'Positions at the end of Turn '+turn
  return normalizeVisual({type:'arrangement',layout:'circle',items,caption},question)
}
export function requestedDiagramFallback(question, request) {
  return seatingDiagramFallback(question,request) ?? chordDiagramFallback(question,request) ?? coordinateDiagramFallback(question,request)
}

/** Resolve a stated turn in English, Hindi or mixed captions, including word numbers. */
export function seatingTurnMention(value){
 const s=String(value??'').normalize('NFKC').toLowerCase().replace(/[०-९]/g,d=>String(d.charCodeAt(0)-0x966))
 const m=[...s.matchAll(/(?:\bturn\s*|टर्न\s*)([0-7]|zero|one|two|three|four|five|six|seven|एक|दो|तीन|चार|पाँच|पांच|छह|सात)(?![\p{L}\p{N}\p{M}])/giu)].at(-1)
 if(m){const n=m[1];if(/^\d$/.test(n))return Number(n);const en=['zero','one','two','three','four','five','six','seven'].indexOf(n);if(en>=0)return en;return ['','एक','दो','तीन','चार','पाँच','छह','सात'].indexOf(n==='पांच'?'पाँच':n)}
 if(/\b(?:initial|starting)\b|शुरुआत|प्रारंभ/iu.test(s))return 0
 return null
}
export function verifiedSeatingState(question, turn, alternate=false){
 if(!Number.isInteger(turn)||turn<0||turn>7)return null
 return seatingDiagramFallback(question,'diagram turn '+turn+(alternate?' clockwise':''))
}
/** For the exact reviewed set, prevent a model-supplied circular board from inventing a state. */
export function reconcileSeatingVisual(question,visual){
 if(visual?.type!=='arrangement'||visual.layout!=='circle')return visual
 const turn=seatingTurnMention(visual.caption)
 const verified=verifiedSeatingState(question,turn)
 if(verified)return {...verified,...(visual.focusTargets?.length?{focusTargets:visual.focusTargets}:{} )}
 // Unlabelled state: accept only a complete verified arrangement; otherwise use the question's relevant state.
 const baseline=seatingDiagramFallback(question,'diagram')
 if(!baseline)return visual
 const names=visual.items.map(i=>String(i.label).replace(/^\d+\s*\(([^)]+)\)$/u,'$1').trim().toLowerCase())
 for(let i=0;i<=7;i++)for(const alt of i===7?[false,true]:[false]){
  const state=verifiedSeatingState(question,i,alt)
  if(state&&state.items.every((item,k)=>item.label.toLowerCase()===names[k])&&names.length===7)return state
 }
 return baseline
}

/** Exact reviewed question only; never infer a different circle's lengths from a topic name. */
export function chordDiagramFallback(question, request) {
 if(!question||question.mode==='hint'||question.referenceStatus==='needs_review'||question.reference_status==='needs_review'||!requestsDiagram(request))return null
 const stem=String(question.stem??'').replace(/\s+/g,' ').trim()
 const reviewed=String.raw`In a circle with center C and radius \(6\sqrt{2}\) cm, PQ and SR are two parallel chords separated by one of the diameters. If \(\angle PQC=45^{\circ}\), and the ratio of the perpendicular distance of PQ and SR from C is 3:2, then the area, in sq. cm, of the quadrilateral PQRS is`
 if(stem!==reviewed)return null
 const x=Math.sqrt(56)
 return normalizeVisual({type:'geometry',caption:'Parallel chords PQ and SR; PQRS is the trapezium',points:[{id:'C',x:0,y:0},{id:'P',x:-6,y:-6},{id:'Q',x:6,y:-6},{id:'M',x:0,y:-6},{id:'S',x:-x,y:4},{id:'R',x:x,y:4},{id:'N',x:0,y:4}],segments:[
 {from:'P',to:'Q',label:'12 cm'},{from:'S',to:'R',label:'4√14 cm'},{from:'P',to:'S'},{from:'Q',to:'R'},
 {from:'C',to:'M',label:'6 cm',dashed:true},{from:'C',to:'N',label:'4 cm',dashed:true},
 {from:'M',to:'Q',label:'6 cm'},{from:'N',to:'R',label:'2√14 cm'},
 {from:'C',to:'Q',label:'6√2 cm'},{from:'C',to:'R',label:'6√2 cm'}
 ],circles:[{center:'C',radius:6*Math.sqrt(2)}],angles:[{a:'M',vertex:'Q',b:'C',label:'45°'},{a:'Q',vertex:'M',b:'C',label:'90°'},{a:'C',vertex:'N',b:'R',label:'90°'}]},question)
}
export function reconcileGeometryVisual(question,visual){
 if(visual?.type!=='geometry'||visual.focus)return visual
 const known=chordDiagramFallback(question,'diagram')
 return known??visual
}
