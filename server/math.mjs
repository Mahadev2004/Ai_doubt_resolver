import katex from 'katex';
import { setLatexEngine } from '../src/lib/math-transcript.mjs';

// The server always checks equations recovered from transcripts with KaTeX. The shared
// transcript module takes KaTeX as a registered engine so the browser can load it lazily.
setLatexEngine(katex);

export const MATH_LIMITS = Object.freeze({ items: 4, latex: 2000, caption: 160, total: 6000 });

/** Validate symbolic display data; never infer an equation from spoken prose. */
export function normalizeMath(value = []) {
  if (!Array.isArray(value) || value.length > MATH_LIMITS.items) throw new TypeError('Too many equations.');
  const ids = new Set();
  let characters = 0;
  return value.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)
      || Object.keys(item).some((key) => !['id', 'latex', 'caption'].includes(key))
      || !/^[A-Za-z0-9_.:-]{1,160}$/.test(item.id ?? '') || ids.has(item.id)
      || typeof item.latex !== 'string') throw new TypeError('Invalid equation.');
    ids.add(item.id);
    const latex = item.latex.trim();
    characters += latex.length;
    if (!latex || latex.length > MATH_LIMITS.latex || characters > MATH_LIMITS.total
      || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(latex)
      || /\\(?:href|url|includegraphics|html\w*|def|gdef|edef|xdef|newcommand|renewcommand|let|global|require)\b/i.test(latex)
      || /\$|\\[\[\]()]/.test(latex)) throw new TypeError('Invalid equation syntax.');
    const caption = item.caption === undefined ? undefined : item.caption;
    if (caption !== undefined && (typeof caption !== 'string' || caption.length > MATH_LIMITS.caption
      || /[\x00-\x1f\x7f]/u.test(caption))) throw new TypeError('Invalid equation caption.');
    // A fresh macro dictionary and bounded expansion prevent cross-message state.
    katex.renderToString(latex, { displayMode: true, throwOnError: true, trust: false,
      strict: 'ignore', maxExpand: 300, maxSize: 12, macros: {} });
    return { id: item.id, latex, ...(caption?.trim() ? { caption: caption.trim() } : {}) };
  });
}
