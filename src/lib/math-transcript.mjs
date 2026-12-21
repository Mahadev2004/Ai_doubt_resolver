// Some Live models transcribe a function-shaped string instead of issuing the
// function call. This is a display-only recovery path, never a tool executor.
const NAME = 'show_math';
const UNAVAILABLE = 'Equation could not be displayed. Please ask Cly to show it again.';
const MAX_WRAPPER = 8192;
const MAX_LATEX = 2000;
const MAX_CAPTION = 160;
const MAX_EQUATIONS = 4;
const MAX_TOTAL_LATEX = 6000;
const MAX_KNOWN_EQUATIONS = 128;

// The LaTeX check (KaTeX) is registered, not imported, so the panel can load KaTeX as a separate
// chunk. The server registers it as it starts (server/math.mjs), so recovery there always
// validates. In the panel, before KaTeX has loaded, a recovered equation is not checked here: it
// is checked when it is drawn, and one that does not parse is shown as text.
let latexEngine = null;
export function setLatexEngine(katex) {
  latexEngine = katex && typeof katex.renderToString === 'function' ? katex : null;
}
const unsafeLatex = /\\(?:href|url|includegraphics|html\w*|def|gdef|edef|xdef|newcommand|renewcommand|let|global|require)\b/i;
const controls = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u;

function quoted(source, start) {
  const quote = source[start];
  if (quote !== '"' && quote !== "'") return null;
  let at = start + 1;
  while (at < source.length) {
    if (source[at] === '\\') { at += 2; continue; }
    if (source[at] === quote) return { raw: source.slice(start + 1, at), end: at + 1, quote };
    at += 1;
  }
  return null;
}

// In the screenshot the strings are *not* JSON: \frac and \times have single
// backslashes. JSON.parse would silently turn these into form feed and tab.
// Decode pairs only when commands are consistently JSON-escaped; retain raw
// TeX's double-backslash row separators in an otherwise raw expression.
function decodeString(raw, quote, isLatex, jsonObject = false) {
  const rawCommand = /(?:^|[^\\])(?:\\\\)*\\[A-Za-z]{2,}/.test(raw);
  const escapedCommands = /\\\\[A-Za-z]{2,}/.test(raw);
  const jsonEscaped = !isLatex || (!rawCommand && (escapedCommands || jsonObject));
  let out = '';
  for (let at = 0; at < raw.length; at += 1) {
    const char = raw[at];
    const next = raw[at + 1];
    if (char !== '\\' || next === undefined) { out += char; continue; }
    if (next === quote) { out += quote; at += 1; continue; }
    if (jsonEscaped && next === '\\') { out += '\\'; at += 1; continue; }
    if (jsonEscaped && next === 'n') { out += '\n'; at += 1; continue; }
    if (jsonEscaped && next === 'r') { out += '\r'; at += 1; continue; }
    if (jsonEscaped && next === 't') { out += '\t'; at += 1; continue; }
    out += char;
  }
  return out;
}

/** Parse just the two documented string arguments; no JavaScript or coercion. */
function argumentsFrom(source) {
  let body = source.trim();
  if (body[0] === '(' && body.at(-1) === ')') body = body.slice(1, -1).trim();
  if (body[0] === '{' && body.at(-1) === '}') body = body.slice(1, -1);
  const jsonObject = body.trimStart().startsWith('"');
  const values = Object.create(null);
  let at = 0;
  const whitespace = () => { while (/\s/.test(body[at] ?? '') && at < body.length) at += 1; };
  while (at < body.length) {
    whitespace();
    if (at === body.length) break;
    let key;
    if (body[at] === '"' || body[at] === "'") {
      const item = quoted(body, at);
      if (!item || /\\/.test(item.raw)) return null;
      key = item.raw; at = item.end;
    } else {
      const item = body.slice(at).match(/^[A-Za-z_][A-Za-z_0-9]*/);
      if (!item) return null;
      key = item[0]; at += key.length;
    }
    if (!['latex', 'caption'].includes(key) || Object.hasOwn(values, key)) return null;
    whitespace();
    if (![':', '='].includes(body[at])) return null;
    at += 1; whitespace();
    const value = quoted(body, at);
    if (!value) return null;
    values[key] = decodeString(value.raw, value.quote, key === 'latex', jsonObject);
    at = value.end; whitespace();
    if (at === body.length) break;
    if (body[at] !== ',') return null;
    at += 1;
  }
  if (typeof values.latex !== 'string') return null;
  const latex = values.latex.trim();
  const caption = values.caption?.trim();
  if (!latex || latex.length > MAX_LATEX || controls.test(latex)
    || unsafeLatex.test(latex) || /\$|\\[\[\]()]/.test(latex)
    || (caption !== undefined && (caption.length > MAX_CAPTION || /[\x00-\x1f\x7f]/u.test(caption)))) return null;
  if (latexEngine) {
    try {
      latexEngine.renderToString(latex, { displayMode: true, throwOnError: true, trust: false,
        strict: 'ignore', maxExpand: 300, maxSize: 12, macros: {} });
    } catch { return null; }
  }
  return { latex, ...(caption ? { caption } : {}) };
}

function invocationAt(text, start) {
  if (start > 0 && /[\w\\]/.test(text[start - 1])) return null;
  let at = start;
  if (text[at] === '\\') at += 1;
  if (!text.startsWith(NAME, at)) return null;
  at += NAME.length;
  if (/[\w]/.test(text[at] ?? '')) return null;
  while (/\s/.test(text[at] ?? '') && at < text.length) at += 1;
  if (at === text.length) return { end: at, incomplete: true, nameOnly: true };
  if (text[at] !== '{' && text[at] !== '(') return null;
  const opening = at;
  const stack = [];
  let quote;
  for (; at < text.length; at += 1) {
    if (at - opening >= MAX_WRAPPER) return { end: text.length, invalid: true };
    const char = text[at];
    if (quote) {
      if (char === '\\') { at += 1; continue; }
      if (char === quote) quote = undefined;
    } else if (char === '"' || char === "'") quote = char;
    else if (char === '{' || char === '(') stack.push(char);
    else if (char === '}' || char === ')') {
      if (stack.pop() !== (char === '}' ? '{' : '(')) return { end: at + 1, invalid: true };
      if (!stack.length) {
        const end = at + 1;
        return { end, args: end - opening <= MAX_WRAPPER ? argumentsFrom(text.slice(opening, end)) : null };
      }
    }
  }
  return { end: text.length, incomplete: true };
}

// LaTeX commands that begin with "\n". Outside a math span, a literal backslash-n followed by one
// of these is mathematics, not an escaped line break. Inside a math span any \n followed by a
// letter is kept as a command.
const N_COMMANDS = new Set(['nabla', 'natural', 'ncong', 'ne', 'nearrow', 'neg', 'negmedspace', 'negthickspace',
  'negthinspace', 'neq', 'newcommand', 'newline', 'nexists', 'ngeq', 'ngeqq', 'ngeqslant', 'ngtr', 'ni', 'nLeftarrow',
  'nleftarrow', 'nLeftrightarrow', 'nleftrightarrow', 'nleq', 'nleqq', 'nleqslant', 'nless', 'nmid', 'nobreak',
  'nobreakspace', 'nolimits', 'nonumber', 'normalfont', 'normalsize', 'not', 'notag', 'notin', 'notni', 'nparallel',
  'nprec', 'npreceq', 'nRightarrow', 'nrightarrow', 'nshortmid', 'nshortparallel', 'nsim', 'nsubset', 'nsubseteq',
  'nsubseteqq', 'nsucc', 'nsucceq', 'nsupset', 'nsupseteq', 'nsupseteqq', 'ntriangleleft', 'ntrianglelefteq',
  'ntriangleright', 'ntrianglerighteq', 'nu', 'nVDash', 'nVdash', 'nvDash', 'nvdash', 'nwarrow']);
const MATH_ENVIRONMENTS = /^(?:aligned|align\*?|gathered|gather\*?|equation\*?|cases|matrix|pmatrix|bmatrix|vmatrix)$/;

/**
 * Where a single-dollar span that opens at `at` closes, using the renderer's rules (one line,
 * no padding, not a price such as "$5 to $10"), or -1. A literal backslash-n is still one line.
 */
function singleDollarClose(text, at) {
  for (let end = at + 1; end < text.length; end += 1) {
    if (text[end] === '\n') return -1;
    if (text[end] === '\\') { end += 1; continue; }
    if (text[end] !== '$') continue;
    const value = text.slice(at + 1, end);
    if (!value.trim() || value.trim() !== value || (/^\d/.test(value) && /\d/.test(text[end + 1] ?? ''))) return -1;
    return end;
  }
  return -1;
}

// JSON turns an unescaped \t, \f, \b or \r in the model's answer into a control character, so
// "\text", "\times", "\frac", "\beta" and "\rightarrow" arrive as a tab, form feed, backspace or
// carriage return before letters ("( ext{h}_1", " imes"). Before a letter that is never wanted.
const LATEX_CONTROLS = { '\t': 't', '\f': 'f', '\b': 'b', '\r': 'r' };
export function restoreLatexControls(text) {
  return /[\t\f\b\r][A-Za-z]/.test(text) ? text.replace(/[\t\f\b\r](?=[A-Za-z])/g, char => '\\' + LATEX_CONTROLS[char]) : text;
}

/**
 * Turn leftover escaped line breaks (the two characters backslash and n, sometimes preceded by
 * backslash-r) back into real line breaks. A model writing LaTeX inside an escaped string can
 * emit them next to equations, where they showed up as a visible "\n". LaTeX commands such as
 * \neq, \nabla or \ncong, TeX row breaks (\\) and code spans or fences (visual JSON) are kept.
 * Inside a math span a break becomes a space, which keeps the expression intact.
 */
export function repairEscapedBreaks(text) {
  if (typeof text === 'string') text = restoreLatexControls(text);
  if (typeof text !== 'string' || !/\\[nr]/.test(text)) return typeof text === 'string' ? text : '';
  let out = '';
  let at = 0;
  let mathClose = null;
  let dollarEnd = -1;
  while (at < text.length) {
    const char = text[at];
    if (!mathClose && char === '`') {
      const marker = text.slice(at).match(/^`+/)[0];
      const close = text.indexOf(marker, at + marker.length);
      const end = close < 0 ? text.length : close + marker.length;
      out += text.slice(at, end); at = end; continue;
    }
    if (!mathClose && text.startsWith('$$', at)) { mathClose = '$$'; out += '$$'; at += 2; continue; }
    if (mathClose === '$$' && text.startsWith('$$', at)) { mathClose = null; out += '$$'; at += 2; continue; }
    if (!mathClose && char === '$') {
      const end = singleDollarClose(text, at);
      if (end > at) { mathClose = '$'; dollarEnd = end; }
      out += char; at += 1; continue;
    }
    if (mathClose === '$' && at === dollarEnd) { mathClose = null; out += char; at += 1; continue; }
    if (char !== '\\') { out += char; at += 1; continue; }
    const next = text[at + 1];
    if (next === undefined) { out += char; at += 1; continue; }
    if (next === '\\') { out += '\\\\'; at += 2; continue; }
    if (mathClose && mathClose.startsWith('\\') && text.startsWith(mathClose, at)) {
      out += mathClose; at += mathClose.length; mathClose = null; continue;
    }
    if (!mathClose && (next === '[' || next === '(')) { mathClose = next === '[' ? '\\]' : '\\)'; out += char + next; at += 2; continue; }
    if (!mathClose) {
      const environment = text.slice(at).match(/^\\begin\{([^}]+)\}/);
      if (environment && MATH_ENVIRONMENTS.test(environment[1])) {
        mathClose = `\\end{${environment[1]}}`; out += environment[0]; at += environment[0].length; continue;
      }
    }
    const word = text.slice(at + 1).match(/^[A-Za-z]+/)?.[0] ?? '';
    const crlf = word === 'r' && text.startsWith('\\n', at + 2);
    // In math, \n followed by letters is a command (\ncong, \nsubset ...); only a bare \n is a break.
    const command = mathClose ? word.length > 1 : N_COMMANDS.has(word);
    if ((next === 'n' && !command) || crlf) {
      out += mathClose ? ' ' : '\n';
      at += crlf ? 4 : 2;
      continue;
    }
    // Any other command (\frac, \neq, \right ...) is copied whole.
    out += char + (word || next); at += 1 + (word.length || 1);
  }
  return out;
}

function equationKey(value) { return value.trim().replace(/\s+/g, ' '); }

/**
 * Normalize the full accumulated assistant transcript, not individual deltas.
 * A pending invocation is held until it is complete. Historical messages use
 * final:true. knownMath suppresses only leaked copies of real equation cards.
 */
export function normalizeMathTranscript(text, { final = true, knownMath = [] } = {}) {
  if (typeof text !== 'string' || !text) return typeof text === 'string' ? text : '';
  // The server may include cancelled snippets here as well as the four visible
  // cards. Keep their signatures so a transcript cannot resurrect a cancelled
  // card after subsequent calls have filled the visible-card limit.
  const seen = new Set(Array.isArray(knownMath) ? knownMath.slice(0, MAX_KNOWN_EQUATIONS)
    .filter(item => item && typeof item.latex === 'string' && item.latex.length <= MAX_LATEX).map(item => equationKey(item.latex)) : []);
  let equations = seen.size;
  let total = [...seen].reduce((sum, value) => sum + value.length, 0);
  const recover = call => {
    if (call.incomplete) return final ? UNAVAILABLE : '';
    if (!call.args) return UNAVAILABLE;
    const { latex, caption } = call.args;
    const key = equationKey(latex);
    if (seen.has(key)) return '';
    if (equations >= MAX_EQUATIONS || total + latex.length > MAX_TOTAL_LATEX) return UNAVAILABLE;
    seen.add(key); equations += 1; total += latex.length;
    // Captions are plain text. Drop an unexpected markup-bearing caption rather
    // than allowing it to create extra math/code blocks beside the equation.
    const label = caption && !/[`$\\<>]|\bshow_math\s*[{(]/.test(caption) ? `${caption}\n` : '';
    return `\n${label}\\[${latex}\\]\n`;
  };
  let out = '';
  let at = 0;
  while (at < text.length) {
    if (text[at] === '`') {
      const marker = text.slice(at).match(/^`+/)[0];
      const close = text.indexOf(marker, at + marker.length);
      const body = text.slice(at + marker.length, close < 0 ? text.length : close);
      const code = marker.length >= 3 ? body.replace(/^(?:json|javascript|js|text)?\s*\n/, '').trim() : body.trim();
      const call = invocationAt(code, 0);
      if (close < 0) {
        const partial = code.startsWith('\\') ? `\\${NAME}`.startsWith(code) : NAME.startsWith(code);
        out += call || (code && partial)
          ? final ? (call && !call.nameOnly && call.end === code.length ? recover(call) : UNAVAILABLE) : ''
          : text.slice(at);
        break;
      }
      // Only an entire code span containing one recognized invocation qualifies.
      // Code discussing the tool or performing any other operation is untouched.
      out += call && !call.nameOnly && call.end === code.length
        ? recover(call) : text.slice(at, close + marker.length);
      at = close + marker.length;
      continue;
    }
    if (text[at] === '\\' || text[at] === 's') {
      const call = invocationAt(text, at);
      if (call && (!call.nameOnly || text[at] === '\\' || !final)) {
        out += recover(call); at = call.end; continue;
      }
      if (at === 0 || !/[\w\\]/.test(text[at - 1])) {
        const rest = text.slice(at);
        const name = text[at] === '\\' ? `\\${NAME}` : NAME;
        if (name.startsWith(rest) && (!final || rest.startsWith('\\show'))) {
          if (final) out += UNAVAILABLE;
          break;
        }
      }
    }
    out += text[at]; at += 1;
  }
  return out;
}
