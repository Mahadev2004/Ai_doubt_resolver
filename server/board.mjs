/**
 * The voice board (Cly 1.14.0): pointing at parts of the visual on the board.
 *
 * In voice, the visual Cly last showed stays pinned on a board above the conversation. Before
 * each sentence about a part of it, Cly calls point_at with that part; the panel lights it up
 * (and dims the rest) when that sentence starts playing, so the learner sees what they hear.
 * A point_at never adds a figure or changes the saved reply. Visuals themselves are validated in
 * server/visuals.mjs; this file only matches names against an already validated visual.
 */
import { VISUAL_FENCE, VISUAL_LIMITS } from './visuals.mjs'

const CONTROL = /[\x00-\x08\x0b-\x1f\x7f]/g
const plain = value => value && typeof value === 'object' && !Array.isArray(value)
function text(value, max) {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value !== 'string' && typeof value !== 'number') throw new TypeError('invalid_text')
  const clean = String(value).replace(CONTROL, ' ').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim()
  return clean ? clean.slice(0, max) : undefined
}
function number(value) {
  const result = typeof value === 'string' && value.trim() ? Number(value) : value
  if (typeof result !== 'number' || !Number.isFinite(result) || Math.abs(result) > 1e12) throw new TypeError('invalid_number')
  return result
}
function list(value, min, max) {
  if (!Array.isArray(value) || value.length < min || value.length > max) throw new TypeError('invalid_list')
  return value
}
const caption = value => text(value, VISUAL_LIMITS.caption)

/** A side named as { from, to }, "A-D", "A D" or "AD", for a figure with these point ids. */
function segmentPair(value, ids) {
  if (plain(value)) return [text(value.from, 6), text(value.to, 6)]
  const raw = text(value, 13) ?? ''
  const parts = raw.split(/[\s-]+/).filter(Boolean)
  if (parts.length === 2) return parts
  for (let i = 1; i < raw.length; i++) if (ids.has(raw.slice(0, i)) && ids.has(raw.slice(i))) return [raw.slice(0, i), raw.slice(i)]
  return []
}

/** The last visual a learner was shown that can be pointed at (not a highlight or a step figure). */
export function lastVisualIn(texts) {
  let found = null
  for (const value of Array.isArray(texts) ? texts : []) {
    if (typeof value !== 'string' || !value.includes('```' + VISUAL_FENCE)) continue
    for (const match of value.matchAll(/```cly-visual[^\n]*\n([\s\S]*?)\n```/g)) {
      try { const visual = JSON.parse(match[1]); if (plain(visual) && POINTABLE.includes(visual.type) && !visual.focus) found = visual } catch {}
    }
  }
  return found
}
export const POINTABLE = Object.freeze(['steps', 'number_line', 'venn', 'bar_chart', 'geometry', 'table', 'arrangement', 'ratio', 'equation', 'objects'])
export const POINT_LIMITS = Object.freeze({ perSession: 120, labels: 6, segments: 6, points: 8, cells: 8 })

const loose = value => squash(value).replace(/\\(?:left|right|,|;|!|quad)/g, '').replace(/\\(?:frac|dfrac|sqrt|cdot|times|text|mathrm)/g, m => ({ '\\cdot': '*', '\\times': '*' })[m] ?? '').replace(/[\s{}$\\]/g, '').replace(/[×·]/g, '*')
/** A looser name match: equal ignoring spacing and TeX, or one contains the other (3+ characters). */
function looseMatch(want, value) {
  const a = loose(want); const b = loose(value)
  if (!a || !b) return false
  if (a === b) return true
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]
  return short.length >= 3 && long.includes(short)
}
const squash = value => String(value ?? '').toLowerCase().normalize('NFKC').replace(/[\s·.,:;]+/g, ' ').replace(/[−–—]/g, '-').trim()


const CHAIR_NUMBERS=['one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve']
const HINDI_CHAIRS=['एक','दो','तीन','चार','पाँच','छह','सात','आठ','नौ','दस','ग्यारह','बारह']
const ROMAN_CHAIRS=['ek','do','teen','chaar','paanch','chhe','saat','aath','nau','das','gyarah','barah']
function seatNumber(value){
 const v=String(value??'').normalize('NFKC').toLowerCase().replace(/[०-९]/g,d=>String(d.charCodeAt(0)-0x966)).replace(/^(?:chair|seat|position|कुर्सी|सीट)\s*(?:number|no\.?|नंबर|संख्या)?\s*/u,'').trim()
 if(/^\d{1,2}$/.test(v))return Number(v)
 if(v==='पांच'||v==='panch')return 5
 if(v==='char')return 4
 for(const names of [CHAIR_NUMBERS,HINDI_CHAIRS,ROMAN_CHAIRS]){const i=names.indexOf(v);if(i>=0)return i+1}
 return null
}
function occupant(value){
 const s=String(value??'').trim()
 return (s.match(/^\d+\s*\(([^)]+)\)$/u)?.[1]??s.match(/^(?:chair|seat)?\s*\d+\s*[:.\-]\s*(.+)$/iu)?.[1]??s).trim()
}
const emptyName=s=>/^(?:\?|empty|vacant|unoccupied|खाली)$/iu.test(s)
const literal=s=>String(s).replace(/[.*+?^$\x7b\x7d()|[\]\\]/g,'\\$&')
const SEAT_PATTERN=/(?:\b(?:chair|seat|position)\s*(?:number|no\.?)?\s*|(?:कुर्सी|सीट)\s*(?:नंबर|संख्या)?\s*)([0-9०-९]{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|ek|do|teen|chaar|char|paanch|panch|chhe|saat|aath|nau|das|gyarah|barah|एक|दो|तीन|चार|पाँच|पांच|छह|सात|आठ|नौ|दस|ग्यारह|बारह)(?![\p{L}\p{N}\p{M}])/giu
// "step 2", "step two", "स्टेप 2": a numbered step of a steps visual, said aloud.
const STEP_PATTERN=/(?:\bstep|स्टेप)\s*(?:number|no\.?|नंबर)?\s*([0-9०-९]{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|ek|teen|chaar|char|paanch|panch|chhe|saat|aath|nau|das|एक|दो|तीन|चार|पाँच|पांच|छह|सात|आठ|नौ|दस)(?![\p{L}\p{N}\p{M}])/giu
const SHAPE_PATTERN=/(?:triangle|त्रिभुज|ट्रायंगल|quadrilateral|trapezium|ट्रेपेज़ियम)\s+([A-Z]{3,4})(?![A-Z])/gu
const ASCII=/^[\x00-\x7f]*$/
// An ASCII name that is absent from the lowercased caption cannot match, so its pattern is skipped.
const present=(lower,needle)=>!ASCII.test(needle)||lower.includes(needle.toLowerCase())
function nameMatcher(value){
 const name=String(value??'').trim()
 // A one-letter name (set A, bar B, column C) counts only after the kind of part it names.
 if(/^\p{L}$/u.test(name))return {name,re:new RegExp('(?:\\b(?:set|bar|column|row|region|group|category|option|term|person|friend)\\s+|(?:सेट|बार|कॉलम)\\s*)'+literal(name)+'(?![\\p{L}\\p{N}\\p{M}])','giu')}
 if(name.length<2||emptyName(name)||/^\d+(?:\.\d+)?$/.test(name))return null
 return {name,re:new RegExp('(?<![\\p{L}\\p{N}\\p{M}])'+literal(name)+'(?![\\p{L}\\p{N}\\p{M}])','giu')}
}
/**
 * The patterns for one visual, built once: caption focus runs on every caption delta of a voice
 * turn and the visual on the board stays the same object between deltas.
 */
const CAPTION_MATCHERS=new WeakMap()
function captionMatchers(current){
 let built=CAPTION_MATCHERS.get(current)
 if(built)return built
 if(current.type==='arrangement')built={people:current.items.map(item=>nameMatcher(occupant(item.label))).filter(Boolean)}
 else if(current.type==='geometry')built={
  points:current.points.map(p=>({id:p.id,re:new RegExp('(?:\\b(?:point|vertex|angle)\\s+|(?:बिंदु|कोण)\\s*)'+literal(p.id)+'(?![\\p{L}\\p{N}])','giu')})),
  segments:current.segments.map(s=>{
   const a=literal(s.from),b=literal(s.to),pair='(?:'+a+'\\s*[-–]?\\s*'+b+'|'+b+'\\s*[-–]?\\s*'+a+')'
   // Exact uppercase identifiers also occur without the word "segment"; do not match unit cm.
   return {from:s.from,to:s.to,keyword:new RegExp('(?:\\b(?:line|side|segment|diagonal|chord|radius|base|distance)\\s+|(?:रेखा|भुजा|विकर्ण)\\s*)'+pair+'(?![\\p{L}\\p{N}])','giu'),bare:new RegExp('(?<![\\p{L}\\p{N}])'+pair+'(?![\\p{L}\\p{N}])','gu'),label:nameMatcher(s.label),value:/=/.test(s.label??'')?nameMatcher(String(s.label).split('=').at(-1)):null}
  }),
  angles:(current.angles??[]).map(a=>({vertex:a.vertex,re:new RegExp('(?:angle\\s+|कोण\\s*|∠)(?:'+[a.a+a.vertex+a.b,a.b+a.vertex+a.a].map(literal).join('|')+')(?![\\p{L}\\p{N}])','giu'),label:nameMatcher(a.label)})),
 }
 else built={names:pointableParts(current).map(nameMatcher).filter(Boolean)}
 CAPTION_MATCHERS.set(current,built)
 return built
}
// Voice captions spell numbers and units out ("the eighty-centimetre base") while board labels
// use digits ("80 cm"), so a caption is matched in digit form too.
const SMALL={zero:0,one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,eleven:11,twelve:12,thirteen:13,fourteen:14,fifteen:15,sixteen:16,seventeen:17,eighteen:18,nineteen:19,twenty:20,thirty:30,forty:40,fifty:50,sixty:60,seventy:70,eighty:80,ninety:90}
const NUMBER_WORDS=new RegExp('\\b(?:'+Object.keys(SMALL).join('|')+'|hundred|thousand)(?:(?:[\\s-]+(?:and[\\s-]+)?)(?:'+Object.keys(SMALL).join('|')+'|hundred|thousand))*\\b','giu')
const UNITS=[[/\s*-?\s*(?:square\s+)?centimet(?:re|er)s?\b/giu,' cm'],[/\s*-?\s*millimet(?:re|er)s?\b/giu,' mm'],[/\s*-?\s*kilomet(?:re|er)s?\b/giu,' km'],[/\s*-?\s*met(?:re|er)s?\b/giu,' m'],[/\s*-?\s*degrees?\b/giu,'°'],[/\s*-?\s*per\s*cent\b|\s*-?\s*percent\b/giu,'%']]
function wordsToNumber(words){
 let total=0,current=0
 for(const word of words.toLowerCase().split(/[\s-]+/)){
  if(word==='and')continue
  if(word==='hundred')current=(current||1)*100
  else if(word==='thousand'){total+=(current||1)*1000;current=0}
  else current+=SMALL[word]
 }
 return total+current
}
export function spokenDigits(text){
 let out=String(text).replace(NUMBER_WORDS,words=>String(wordsToNumber(words)))
 for(const [re,unit] of UNITS)out=out.replace(new RegExp('(\\d)'+re.source,re.flags),'$1'+unit)
 return out
}

/** Caption-only fallback. Match existing parts, never invent diagram content.
 * Caption arrival lacks word timestamps, so alignment is approximate.
 */
export function inferCaptionFocus(current,delta,prior='',out=null){
 if(!plain(current)||!POINTABLE.includes(current.type)||typeof delta!=='string'||!delta.trim())return null
 const raw=String(prior).slice(-120),source=spokenDigits(raw+delta),lower=source.toLowerCase(),labels=[]
 // Words cut by a delta ("eighty-centime" | "tre") change once whole: the unchanged start is what was handled.
 const prev=spokenDigits(raw);let handled=0;while(handled<prev.length&&prev[handled]===source[handled])handled++
 // Only a match that ends in the new delta counts; earlier words were handled already.
 // out.after: caption characters spoken after the first matched word, to time its highlight.
 const seen=re=>{for(const m of source.matchAll(re)){const end=(m.index??0)+m[0].length;if(end>handled){if(out)out.after=Math.min(out.after??Infinity,Math.round((source.length-end)*(raw+delta).length/source.length));return true}}return false}
 const named=matcher=>Boolean(matcher)&&present(lower,matcher.name)&&seen(matcher.re)
 const m=captionMatchers(current)
 if(current.type==='arrangement'){
  for(const hit of source.matchAll(SEAT_PATTERN)){if((hit.index??0)+hit[0].length<=handled)continue;const i=seatNumber(hit[1]);if(i>=1&&i<=current.items.length)labels.push('chair '+i)}
  for(const person of m.people)if(named(person))labels.push(person.name)
 }else if(current.type==='geometry'){
  const points=[],segments=[],angles=[]
  for(const p of m.points)if(present(lower,p.id)&&seen(p.re))points.push(p.id)
  for(const s of m.segments){
   const both=present(lower,s.from)&&present(lower,s.to)
   if((both&&(seen(s.keyword)||(source.includes(s.from)&&source.includes(s.to)&&seen(s.bare))))||named(s.label)||named(s.value))segments.push({from:s.from,to:s.to})
  }
  // Named polygons/triangles in captions: focus only edges present in the board.
  for(const hit of source.matchAll(SHAPE_PATTERN)){
   if((hit.index??0)+hit[0].length<=handled)continue
   const ids=[...hit[1]];if(!ids.every(id=>current.points.some(p=>p.id===id)))continue
   for(const id of ids)if(!points.includes(id))points.push(id)
   for(const s of current.segments)if(ids.includes(s.from)&&ids.includes(s.to))segments.push({from:s.from,to:s.to})
  }
  m.angles.forEach((a,i)=>{if((present(lower,a.vertex)&&seen(a.re))||named(a.label))angles.push(i)})
  if(points.length||segments.length||angles.length){try{const focus=points.length||segments.length?normalizePointAt({points:[...new Set(points)].slice(0,8),segments:segments.slice(0,6)},current):{};return {...focus,...(angles.length?{angles}:{})}}catch{return null}}
  return null
 }else{
  if(current.type==='steps'){
   const steps=[]
   for(const hit of source.matchAll(STEP_PATTERN)){if((hit.index??0)+hit[0].length<=handled)continue;const i=seatNumber(hit[1]);if(i>=1&&i<=current.steps.length&&!steps.includes(i-1))steps.push(i-1)}
   if(steps.length)return {steps:steps.slice(0,6)}
  }
  for(const name of m.names)if(named(name))labels.push(name.name)
 }
 if(!labels.length)return null
 try{return normalizePointAt({labels:[...new Set(labels)].slice(0,6)},current)}catch{return null}
}

/**
 * Turns a point_at call into indices on the current visual. Throws when nothing named is on it,
 * so the model is told and can try again rather than talking about a part that is not lit.
 */
export function normalizePointAt(spec, current) {
  if (!plain(spec)) throw new TypeError('not_object')
  if (!plain(current) || !POINTABLE.includes(current.type)) throw new TypeError('no_visual_on_board')
  const wanted = list(spec.labels ?? [], 0, POINT_LIMITS.labels).map(value => squash(text(value, VISUAL_LIMITS.label))).filter(Boolean)
  const named = value => value !== undefined && value !== null && wanted.includes(squash(value))
  const step = spec.step === undefined || spec.step === null || spec.step === '' ? null : number(spec.step)
  const focus = {}
  const add = (key, value) => { const list = (focus[key] ??= []); if (!list.some(item => JSON.stringify(item) === JSON.stringify(value))) list.push(value) }
  const byIndex = (key, length) => { if (step !== null && Number.isInteger(step) && step >= 1 && step <= length) add(key, step - 1) }
  // The exact names first; only when none matches, a looser reading (spacing and TeX ignored,
  // "Bashir" for "3 (Bashir)", "x + 2" inside "2x + 4 = x + 2").
  const match = named => {
    switch (current.type) {
      case 'geometry': {
        const ids = new Set(current.points.map(point => point.id))
        const side = (from, to) => current.segments.findIndex(segment => (segment.from === from && segment.to === to) || (segment.from === to && segment.to === from))
        for (const value of list(spec.segments ?? [], 0, POINT_LIMITS.segments)) {
          const [from, to] = segmentPair(value, ids)
          if (!ids.has(from) || !ids.has(to) || from === to) continue
          const index = side(from, to)
          // Part of a drawn side (BD on BC) is drawn solid over it; a new line (an altitude) dashed.
          if (index >= 0) add('segments', index); else add('extra', { from, to, ...(onDrawnSide(current, from, to) ? { solid: true } : {}) })
        }
        for (const value of list(spec.points ?? [], 0, POINT_LIMITS.points)) {
          const id = text(plain(value) ? value.id : value, 6)
          if (ids.has(id)) add('points', id)
        }
        current.points.forEach(point => { if (named(point.id) || named(point.label)) add('points', point.id) })
        current.segments.forEach((segment, i) => { if (named(segment.label) || named(segment.from + segment.to) || named(segment.to + segment.from)) add('segments', i) })
        current.circles.forEach((circle, i) => { if (named(circle.label)) add('circles', i) })
        ;(current.angles??[]).forEach((angle,i)=>{if(named(angle.label)||named(angle.a+angle.vertex+angle.b)||named(angle.b+angle.vertex+angle.a))add('angles',i)})
        break
      }
      case 'steps':
        byIndex('steps', current.steps.length)
        current.steps.forEach((item, i) => { if (named(item.title)) add('steps', i) })
        break
      case 'number_line':
        current.points.forEach((point, i) => { if (named(point.label) || named(point.value)) add('marks', i) })
        current.ranges.forEach((range, i) => { if (named(range.label)) add('ranges', i) })
        break
      case 'venn':
        current.sets.forEach((set, i) => { if (named(set)) add('sets', i) })
        current.regions.forEach((region, i) => { if (named(region.value)) add('regions', i) })
        break
      case 'bar_chart':
        current.bars.forEach((bar, i) => { if (named(bar.label)) add('bars', i) })
        break
      case 'table':
        for (const cell of list(spec.cells ?? [], 0, POINT_LIMITS.cells)) {
          if (!plain(cell)) continue
          const row = number(cell.row); const col = number(cell.col)
          if (Number.isInteger(row) && Number.isInteger(col) && row >= 0 && row < current.rows.length && col >= 0 && col < current.columns.length) add('cells', { row, col })
        }
        current.columns.forEach((column, i) => { if (named(column)) add('columns', i) })
        current.rows.forEach((row, r) => row.forEach((cell, c) => { if (cell && cell !== '?' && named(cell)) add('cells', { row: r, col: c }) }))
        break
      case 'arrangement':
        byIndex('items', current.items.length)
        current.items.forEach((item,i)=>{const person=occupant(item.label);if(named(item.label)||(!emptyName(person)&&named(person))||wanted.some(value=>seatNumber(value)===i+1))add('items',i)})
        break
      case 'objects':
        byIndex('items', current.items.length)
        current.items.forEach((item, i) => { if ([item.label, item.count, item.each, item.result].some(named)) add('items', i) })
        break
      case 'ratio':
        current.groups.forEach((group, g) => {
          if (named(group.label)) add('groups', g)
          group.parts.forEach((part, j) => { if (named(part.label) || named(`${group.label} ${part.label}`)) add('parts', { group: g, part: j }) })
        })
        break
      case 'equation':
        byIndex('terms', current.terms.length)
        current.terms.forEach((term, i) => { if (named(term.label)) add('terms', i) })
        break
    }
  }
  match(named)
  if (!Object.keys(focus).length && wanted.length) match(value => value !== undefined && value !== null && wanted.some(want => looseMatch(want, value)))
  if (!Object.keys(focus).length) throw new TypeError('nothing_matched')
  const note = caption(spec.note)
  return note ? { ...focus, note } : focus
}

function onDrawnSide(figure, from, to) {
  const at = new Map(figure.points.map(point => [point.id, point]))
  const on = (p, a, b) => Math.abs((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) <= 0.5 * Math.hypot(b.x - a.x, b.y - a.y)
    && Math.min(a.x, b.x) - 0.5 <= p.x && p.x <= Math.max(a.x, b.x) + 0.5 && Math.min(a.y, b.y) - 0.5 <= p.y && p.y <= Math.max(a.y, b.y) + 0.5
  return figure.segments.some(segment => on(at.get(from), at.get(segment.from), at.get(segment.to)) && on(at.get(to), at.get(segment.from), at.get(segment.to)))
}

/** A short list of what can be pointed at on the current visual, returned to the model on a miss. */
export function pointableParts(current) {
  if (!plain(current)) return []
  const names = {
    geometry: () => [...current.points.map(point => point.id), ...current.segments.map(segment => segment.from + segment.to), ...current.segments.map(segment => segment.label).filter(Boolean),...(current.angles??[]).map(a=>a.a+a.vertex+a.b)],
    steps: () => current.steps.map((item, i) => `step ${i + 1}`),
    number_line: () => [...current.points.map(point => point.label ?? fmtNumber(point.value)), ...current.ranges.map(range => range.label).filter(Boolean)],
    venn: () => [...current.sets, ...current.regions.map(region => region.value)],
    bar_chart: () => current.bars.map(bar => bar.label),
    table: () => current.columns,
    arrangement: () => current.items.flatMap((item,i)=>['chair '+(i+1),...(emptyName(occupant(item.label))?[]:[occupant(item.label)])]),
    objects: () => current.items.map(item => item.label),
    ratio: () => current.groups.flatMap(group => [group.label, ...group.parts.map(part => part.label)]),
    equation: () => current.terms.map(term => term.label),
  }[current.type]
  return names ? [...new Set(names())].slice(0, 20) : []
}
const fmtNumber = value => String(Number(Number(value).toFixed(3)))

export const POINT_AT_DECLARATION = Object.freeze({
  name: 'point_at',
  description: 'Highlight a part of the visual already on the board (the last one you showed) while you talk about it: sides and points of a figure, a step, a mark or range on a number line, a set or region of a Venn diagram, a bar, table cells, an arrangement position, a ratio part or an equation term. Call it just before the sentence about that part; it lights up as you say it. It never draws a new visual. Invoke as a real function call; never say its name or arguments aloud.',
  behavior: 'BLOCKING',
  parameters: {
    type: 'OBJECT',
    properties: {
      segments: { type: 'ARRAY', items: { type: 'OBJECT', properties: { from: { type: 'STRING' }, to: { type: 'STRING' } } } },
      points: { type: 'ARRAY', items: { type: 'STRING' } },
      labels: { type: 'ARRAY', items: { type: 'STRING' } },
      step: { type: 'NUMBER' },
      cells: { type: 'ARRAY', items: { type: 'OBJECT', properties: { row: { type: 'NUMBER' }, col: { type: 'NUMBER' } } } },
      note: { type: 'STRING' },
    },
  },
})
export const POINT_AT_KEYS = Object.freeze(Object.keys(POINT_AT_DECLARATION.parameters.properties))

/** Voice instruction for the board; appended to the voice VISUALS rules. */
export const BOARD_INSTRUCTION = `THE BOARD: when the learner requests no diagram, the board is hidden; do not call point_at or show_visual, and explain with words and maths until they explicitly ask for a diagram again. Otherwise the last visual you show stays pinned above the conversation while you speak. Explain it part by part: just before each sentence about one part (a side, point, angle, length label, step, mark, set or region, bar, cell, seat, ratio part or equation term), call point_at with that part so it lights up as you say it:
- figure: segments (from, to), points (ids) or labels (a side's label such as "8 cm", an angle name such as MQC); a line not drawn yet (an altitude, a diagonal) appears dashed.
- steps, arrangement or equation: step (1-based); seating also labels such as Chair 5 or Bashir. Other visuals: labels (exact label, set name, bar label, column name or cell text) or cells (zero-based row and col).
- note: optional, a few words such as "BD = 7, half of BC".
One part per sentence, in speaking order, without pausing or announcing it; speak that sentence before the next point_at, never all at once. Keep pointing through a full solution. For a figure already on the board use point_at, not a focus visual; call show_visual only for a new visual, and keep the complete figure with its names and values rather than a calculation-only card. On a point_at error retry once with a simpler known part.`

/**
 * The board rules with fewer point_at calls (Cly 1.17.0, the voice default). Every point_at is a
 * model round trip, and the Live API bills the whole session context again for each one. A part
 * Cly names aloud lights up from the caption (inferCaptionFocus), so point_at is kept for parts
 * that are not said by name.
 */
export const BOARD_INSTRUCTION_NAMED = `THE BOARD: when the learner requests no diagram, the board is hidden; do not call point_at or show_visual, and explain with words and maths until they explicitly ask for a diagram again. Otherwise the last visual you show stays pinned above the conversation while you speak. Explain it part by part, one part per sentence, in speaking order, and say each part's name aloud as it appears on the board: side AB, angle PQR, point M, the 8 cm side, chair 5, Bashir, a set, bar or column name, step 2; a one-letter name always with its kind: set A, bar B, column C. For a figure, say a side's or point's letters the first time you speak of it, even beside its length: "side BC, the 80 cm base", "the altitude AD". A part you name lights up automatically as you say it; do not call point_at for it.
Call point_at, just before that sentence, only for a part you will not say by its board name:
- figure: a line not drawn yet (an altitude, a diagonal: segments from, to; it appears dashed), or several sides at once.
- table cells (zero-based row and col), a Venn region or number-line mark you describe by its value, a ratio part or equation term.
- note: optional, a few words such as "BD = 7, half of BC".
Never call point_at for every sentence and never several at once. Keep explaining through a full solution. For a figure already on the board use names or point_at, not a focus visual; call show_visual only for a new visual, and keep the complete figure with its names and values rather than a calculation-only card. On a point_at error retry once with a simpler known part.`
