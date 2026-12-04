/**
 * Section-aware teaching for CAT VARC and DILR (Cly 1.8.0).
 *
 * QA questions are taught through calculation; VARC and DILR need different reasoning: evidence
 * from the passage, sentence links, or a grid of deductions from the set's clues. The kind is
 * detected from the supplied question only, so it works for the test papers and for website
 * questions alike.
 */

/** Detects the question kind from its section, stem and supplied context. */
export function questionKind(question = {}) {
  const section = String(question.section || '').toUpperCase()
  const stem = String(question.stem || '').toLowerCase()
  if (section === 'DILR') return 'dilr_set'
  if (section !== 'VARC') return section === 'QA' ? 'qa' : 'general'
  if (/\bjumbled\b|properly sequenced|\bsequence of\b|logical order|coherent paragraph/.test(stem)) return 'varc_para_jumble'
  if (/does not fit|odd (one|sentence)|doesn.t belong|not belong/.test(stem)) return 'varc_odd_one_out'
  if (/\bis missing\b|where it best fits|best fits among|blank/.test(stem)) return 'varc_sentence_placement'
  if (/essence of the passage|best captures|best summari[sz]es|summary of the passage/.test(stem) && !question.contextTitle?.toLowerCase().startsWith('passage')) return 'varc_summary'
  if (question.context) return 'varc_reading_comprehension'
  return 'varc_verbal'
}

const QA_RULES = 'SECTION: QA. Show the needed calculation symbolically. Name the relation or formula you use and why it applies here.'

const VARC_COMMON = 'SECTION: VARC. Teach from the supplied text only. Never use outside knowledge about the topic to justify an answer. Quote only the short phrase (a few words) that carries the evidence, then explain it in plain words. Explain why the tempting wrong option fails, not only why the right one works.'

const VARC_KIND = {
  varc_reading_comprehension: 'READING COMPREHENSION: first find where the passage discusses what the question asks (name the paragraph). Separate what the passage states, what it implies, and what it does not say. Test each option against that evidence and label why a wrong one fails: not stated, too broad, too extreme, distorted, opposite, or true but irrelevant to the question asked. For EXCEPT or NOT questions, say clearly that you are looking for the one option the passage does not support. For tone, purpose or main-idea questions, use the passage as a whole rather than one line.',
  varc_para_jumble: 'PARA JUMBLE: build the order from links, not by trying every permutation. Find the sentence that can open (it introduces the topic and does not depend on an earlier noun, pronoun or connector). Then find mandatory pairs: a pronoun or "this/these/such" pointing back, a connector (however, therefore, also, but), an example following its claim, or time order. Join the pairs into the sequence and check the whole paragraph reads coherently. For a TITA answer, give the digits only, for example 3142.',
  varc_odd_one_out: 'ODD ONE OUT: state the common theme or argument that the other sentences build together, show how they link, then show exactly why the odd sentence breaks the flow (different subject, scope or time, or a link that does not connect). A sentence on the same broad topic can still be the odd one.',
  varc_sentence_placement: 'SENTENCE PLACEMENT: say what the given sentence needs before it (what its pronouns and connectors refer to) and what it leads into. Check the text around each option slot for those links and rule out slots where the reference or the flow breaks.',
  varc_summary: 'SUMMARY: state the passage\'s main point and its key supporting move in one line of your own. Reject options that are too narrow (one detail), too broad, add a new idea or claim, or change the author\'s stance or certainty.',
  varc_verbal: 'VERBAL: explain the meaning and the logical link between the sentences or words involved before choosing.',
}

const DILR_RULES = 'SECTION: DILR. Use every clue of the supplied set and the exact numbers from its tables or charts. Restate the clues as a grid or table and fill it step by step; tag each deduction with the clue number it comes from. When a clue allows more than one arrangement, branch into named cases and eliminate a case only with a specific clue. Distinguish what must be true from what could be true; for "necessarily true" or "can be determined" questions, check every case that is still possible. Reuse deductions from earlier questions of the same set only if they follow from the clues, not from an answer key.'

const DILR_TEXT = 'In a text reply, show the working grid as a compact Markdown table and update it as deductions are added. Use LaTeX only for arithmetic.'
const DILR_VOICE = 'In a spoken reply, describe the grid row by row or column by column in short sentences, one deduction at a time, and say which clue gave it. Use show_math only for an actual calculation, not to draw the grid. When a seating arrangement changes, show the updated arrangement for each valid branch before explaining it. Verify every named person appears exactly once, the chair count stays fixed, and the mover occupies the first empty chair in the chosen direction. Never omit the mover. Trace each occupied chair passed before reaching the first empty chair. Do not present an answer-key-derived arrangement as a deduction without explaining the clues.'
const VARC_VOICE = 'In a spoken reply, read only the short evidence phrase aloud and explain it. Do not call show_math for VARC; there is nothing to calculate.'

const HINT_RULES = {
  qa: '',
  general: '',
  dilr_set: 'In hint mode for DILR, point to the clue to start with or the first deduction only. Do not fill the grid or state the answer.',
  varc: 'In hint mode for VARC, point to where in the text to look or the link to check. Do not name the correct option or the final order.',
}

/** The extra teaching instruction for this question's section, or '' for general questions. */
export function sectionInstruction(question, { voice = false, hint = false } = {}) {
  const kind = questionKind(question)
  if (kind === 'qa') return QA_RULES
  if (kind === 'dilr_set') return [DILR_RULES, voice ? DILR_VOICE : DILR_TEXT, hint ? HINT_RULES.dilr_set : ''].filter(Boolean).join('\n')
  if (kind.startsWith('varc')) return [VARC_COMMON, VARC_KIND[kind], voice ? VARC_VOICE : '', hint ? HINT_RULES.varc : ''].filter(Boolean).join('\n')
  return ''
}
