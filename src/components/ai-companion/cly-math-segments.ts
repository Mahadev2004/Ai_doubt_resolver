/** Keep explicit mathematics intact before Markdown splits paragraphs or tables. */
export type MathSegment = {
  kind: 'text' | 'math' | 'code' | 'strong'
  value: string
  raw: string
  display?: boolean
}

const environments = /^(?:aligned|align\*?|gathered|gather\*?|equation\*?|cases|matrix|pmatrix|bmatrix|vmatrix)$/

function escaped(text: string, at: number) {
  let count = 0
  while (at > 0 && text[--at] === '\\') count += 1
  return count % 2 === 1
}

function closing(text: string, token: string, start: number, singleLine = false) {
  let at = start
  while ((at = text.indexOf(token, at)) !== -1) {
    if (singleLine && text.slice(start, at).includes('\n')) return -1
    if (!escaped(text, at)) return at
    at += token.length
  }
  return -1
}

export function mathSegments(text: string, markdown = false): MathSegment[] {
  const result: MathSegment[] = []
  let cursor = 0
  let plainStart = 0
  const emit = (end: number, segment: MathSegment) => {
    if (cursor > plainStart) {
      const raw = text.slice(plainStart, cursor)
      result.push({ kind: 'text', value: raw, raw })
    }
    result.push(segment)
    cursor = end
    plainStart = end
  }
  while (cursor < text.length) {
    if (escaped(text, cursor)) { cursor += 1; continue }
    if (text[cursor] === '`') {
      const fence = text.slice(cursor).match(/^`+/)?.[0] ?? '`'
      const end = closing(text, fence, cursor + fence.length)
      if (end !== -1) {
        emit(end + fence.length, { kind: 'code', raw: text.slice(cursor, end + fence.length), value: text.slice(cursor + fence.length, end) })
        continue
      }
    }
    if (markdown && text.startsWith('**', cursor)) {
      const end = closing(text, '**', cursor + 2, true)
      if (end !== -1) {
        emit(end + 2, { kind: 'strong', raw: text.slice(cursor, end + 2), value: text.slice(cursor + 2, end) })
        continue
      }
    }
    const environment = text.slice(cursor).match(/^\\begin\{([^}]+)\}/)
    if (environment && environments.test(environment[1])) {
      const finish = `\\end{${environment[1]}}`
      const end = closing(text, finish, cursor + environment[0].length)
      if (end !== -1) {
        const raw = text.slice(cursor, end + finish.length)
        emit(end + finish.length, { kind: 'math', value: raw, raw, display: true })
        continue
      }
    }
    const open = text.startsWith('\\[', cursor) ? '\\['
      : text.startsWith('\\(', cursor) ? '\\('
        : text.startsWith('$$', cursor) ? '$$'
          : text[cursor] === '$' ? '$' : null
    if (open) {
      const close = open === '\\[' ? '\\]' : open === '\\(' ? '\\)' : open
      const end = closing(text, close, cursor + open.length, open === '$')
      if (end !== -1) {
        const value = text.slice(cursor + open.length, end)
        // Do not pair the dollar signs in prices such as "$5 to $10" or "$5–$10".
        const validDollar = open !== '$' || (value.trim() === value && Boolean(value)
          && !( /^\d/.test(value) && /\d/.test(text[end + 1] ?? '') ))
        if (value.trim() && validDollar) {
          emit(end + close.length, { kind: 'math', raw: text.slice(cursor, end + close.length), value, display: open === '$$' || open === '\\[' })
          continue
        }
      }
    }
    cursor += 1
  }
  if (plainStart < text.length) {
    const raw = text.slice(plainStart)
    result.push({ kind: 'text', value: raw, raw })
  }
  return result
}

const superscripts: Record<string, string> = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁻': '-', '⁺': '+' }
const subscripts: Record<string, string> = { '₀': '0', '₁': '1', '₂': '2', '₃': '3', '₄': '4', '₅': '5', '₆': '6', '₇': '7', '₈': '8', '₉': '9' }

export function normalizeLatex(value: string) {
  const environmentsNormalized = value
    .replace(/\\(?:begin|end)\{equation\*?\}/g, '')
    .replace(/\\(begin|end)\{align\*?\}/g, '\\$1{aligned}')
    .replace(/\\(begin|end)\{gather\*?\}/g, '\\$1{gathered}')
  // Text-mode content (for example units "cm²") must retain its literal meaning.
  return environmentsNormalized.split(/(\\(?:text|textrm|textnormal|operatorname)\{(?:[^{}]|\{[^{}]*\})*\})/g)
    .map((part, index) => index % 2 ? part : part
      .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁻⁺]+/g, (group) => `^{${[...group].map(char => superscripts[char]).join('')}}`)
      .replace(/[₀₁₂₃₄₅₆₇₈₉]+/g, (group) => `_{${[...group].map(char => subscripts[char]).join('')}}`)
      .replace(/×/g, '\\times ').replace(/÷/g, '\\div ')
      .replace(/−/g, '-').replace(/≤/g, '\\leq ').replace(/≥/g, '\\geq ')
      .replace(/≠/g, '\\neq ').replace(/≈/g, '\\approx ').replace(/±/g, '\\pm ')
      .replace(/∞/g, '\\infty ').replace(/π/g, '\\pi ')).join('')
}

/** Only whole, unmistakable expressions qualify. Never infer mathematics from speech. */
export function rawMath(value: string): string | null {
  const text = value.trim()
  if (!text || text.length > 4_000 || /[\n`$<>]/.test(text)) return null
  // Bare TeX commands emitted without delimiters, but not an arbitrary sentence containing one.
  if (/^\\(?:frac|dfrac|tfrac|sqrt|sum|prod|int|lim|log|ln|sin|cos|tan|begin|left)\b/.test(text)) {
    const outsideText = text.replace(/\\(?:text|mathrm|operatorname)\{[^{}]*\}/g, '')
      .replace(/\\[A-Za-z]+/g, '')
    if (/\b(?:of|the|is|and|or|so|to|we|you|it)\b/i.test(outsideText) || /[A-Za-z]{3,}/.test(outsideText)) return null
    return normalizeLatex(text)
  }
  if (!/[=≤≥≠≈^²³₀₁₂₃₄₅₆₇₈₉]/.test(text)) return null
  if (!/^[\dA-Za-z\s.,+\-−*/=^_{}()[\]≤≥≠≈±×÷π∞⁰¹²³⁴⁵⁶⁷⁸⁹₀₁₂₃₄₅₆₇₈₉]+$/.test(text)) return null
  if (/\b(?:an|as|at|be|by|do|he|if|in|is|it|me|my|no|of|on|or|so|to|up|us|we)\b/i.test(text)) return null
  const words = text.match(/[A-Za-z]+/g) ?? []
  if (words.some(word => word.length > 2 && !['sin', 'cos', 'tan', 'log', 'sqrt', 'exp'].includes(word))) return null
  return normalizeLatex(text)
    .replace(/\b(sin|cos|tan|log|ln|exp)\s*(?=[(_])/g, '\\$1')
    .replace(/\bsqrt\(([^()]*)\)/g, '\\sqrt{$1}')
    .replace(/(^|[^\d.])(-?\d+(?:\.\d+)?)\s*\/\s*(-?\d+(?:\.\d+)?)/g, '$1\\frac{$2}{$3}')
}

export function protectMath(content: string) {
  let prefix = '\uE000CLYMATH'
  while (content.includes(prefix)) prefix += 'X'
  const replacements = new Map<string, MathSegment>()
  const text = mathSegments(content).map(segment => {
    if (segment.kind !== 'math') return segment.raw
    const key = `${prefix}${replacements.size}\uE001`
    replacements.set(key, segment)
    return segment.display ? `\n${key}\n` : key
  }).join('')
  const pattern = new RegExp(`${prefix}(\\d+)\uE001`, 'g')
  return {
    text,
    displayAt: (line: string) => replacements.get(line.trim())?.display === true,
    restore: (value: string) => value.replace(pattern, key => replacements.get(key)?.raw ?? key),
  }
}
