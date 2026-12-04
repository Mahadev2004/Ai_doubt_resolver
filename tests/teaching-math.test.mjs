import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { normalizeQuestion } from '../server/auth.mjs';
import { buildTutorInstruction, boundedHistory } from '../server/policy.mjs';
import { buildTextRequest } from '../server/provider.mjs';
import { createStore } from '../server/store.mjs';
import { normalizeMath } from '../server/math.mjs';
import { updateTranscript, updateMathTranscript, cancelPendingMath } from '../src/audio/pcm.ts';
import { readMathSnippets } from '../src/lib/math-types.ts';
import { normalizeMathTranscript } from '../src/lib/math-transcript.mjs';

const question = { id: 'site-question', topic: 'Work rates', stem: 'A takes 6 hours and B takes 3 hours.', mode: 'explain', answer: '2', solution_steps: ['Add the fractions completed in an hour.'], teaching_materials: [
  { id: 'question:first-hint', title: 'Clymber authored hint', content: 'Compare work completed in the same unit of time.', access: 'hint' },
  { id: 'notes:work-rates:7', title: 'Clymber work-rate notes', content: 'The combined rate is 1/6 + 1/3 = 1/2 job per hour.', access: 'explain' },
], materials_status: 'included' };
const math = [{ id: 'equation-1', latex: String.raw`\frac{1}{6}+\frac{1}{3}=\frac{1}{2}`, caption: 'Combined rate' }];

test('authoritative teaching sources reach text and voice while hint access strips explanation material', () => {
  const full = normalizeQuestion(question);
  for (const voice of [false, true]) {
    const prompt = buildTutorInstruction(full, { voice });
    assert.match(prompt, /Clymber work-rate notes/);
    assert.match(prompt, /notes:work-rates:7/);
    const hint = buildTutorInstruction(full, { voice, mode: 'hint' });
    assert.match(hint, /same unit of time/);
    assert.doesNotMatch(hint, /notes:work-rates:7|1\/6 \+ 1\/3/);
  }
  const hintReference = normalizeQuestion({ ...question, mode: 'hint' });
  assert.equal(hintReference.answer, undefined);
  assert.equal(hintReference.solution_steps, undefined);
  assert.deepEqual(hintReference.teaching_materials.map(item => item.id), ['question:first-hint']);
});

test('teaching source validation rejects duplicates, oversized content and unclassified access', () => {
  for (const sources of [
    [question.teaching_materials[0], question.teaching_materials[0]],
    [{ ...question.teaching_materials[0], content: 'x'.repeat(4001) }],
    Array.from({ length: 4 }, (_, index) => ({ ...question.teaching_materials[0], id: `source-${index}`, content: 'x'.repeat(4000) })),
    [{ ...question.teaching_materials[0], access: 'public' }],
  ]) assert.throws(() => normalizeQuestion({ ...question, teaching_materials: sources }));
  assert.equal(normalizeQuestion({ ...question, teaching_materials: [], materials_status: 'included' }).materials_status, 'question_only');
});

test('text asks for symbolic equations while spoken instructions use a separate display tool', () => {
  const text = buildTextRequest(normalizeQuestion(question), 'Why add the rates?', []).systemInstruction.parts[0].text;
  assert.match(text, /\\frac\{a\}\{b\}/);
  assert.match(text, /\\begin\{aligned\}/);
  const voice = buildTutorInstruction(question, { voice: true });
  assert.match(voice, /call show_math/);
  assert.match(voice, /Do not read Markdown, LaTeX, JSON or tool names aloud/);
  assert.match(voice, /real function call/);
  assert.match(voice, /call show_math as a real function call \(never written or spoken as text\)/);
});

test('symbolic display accepts scientific notation but refuses unsafe and oversized TeX', () => {
  assert.deepEqual(normalizeMath(math), math);
  assert.equal(normalizeMath([{ id: 'science', latex: String.raw`E=mc^2,\quad x=\frac{-b\pm\sqrt{b^2-4ac}}{2a}` }]).length, 1);
  for (const latex of [String.raw`\includegraphics{https://example.invalid/x}`, String.raw`\def\x{\x}\x`, 'x'.repeat(2001), String.raw`\frac{1}{`]) {
    assert.throws(() => normalizeMath([{ id: 'bad', latex }]));
  }
  assert.throws(() => normalizeMath([...math, ...math]));
});

test('equations survive a legacy database migration and remain scoped to their learner', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cly-math-'));
  const filename = join(dir, 'old.sqlite');
  let store = createStore(filename);
  store.upsertUser({ id: 'a', displayName: 'A' });
  store.upsertUser({ id: 'b', displayName: 'B' });
  store.saveQuestion('a', question);
  const conversation = store.openConversation('a', question.id);
  store.close();
  const legacy = new DatabaseSync(filename);
  legacy.exec('ALTER TABLE cly_messages DROP COLUMN math_json');
  legacy.close();
  try {
    store = createStore(filename);
    const saved = store.appendMessage('a', conversation.id, { role: 'ASSISTANT', contentMarkdown: '', mode: 'VOICE', math });
    assert.deepEqual(saved.math, math);
    assert.throws(() => store.listMessages('b', conversation.id));
    store.close(); store = createStore(filename);
    assert.deepEqual(store.listMessages('a', conversation.id)[0].math, math);
    assert.throws(() => store.appendMessage('a', conversation.id, { role: 'USER', contentMarkdown: 'fake', math }));
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('resumed history includes displayed equations and still excludes interrupted or non-hint records', () => {
  const message = { role: 'ASSISTANT', contentMarkdown: 'Add their work rates.', math, hintOnly: true };
  assert.match(boundedHistory([message])[0].text, /\\frac\{1\}\{6\}/);
  assert.deepEqual(boundedHistory([{ ...message, interrupted: true }]), []);
  assert.deepEqual(boundedHistory([{ ...message, hintOnly: false }], { hint: true }), []);
});

test('recovered math transcript persists across reopen and historical wrappers are not reseeded', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cly-recovered-math-'));
  const filename = join(dir, 'chat.sqlite');
  const source = String.raw`Use the given ratio. \show_math{caption: "Tickets before C", latex: "AE + BE = \frac{4}{7} \times 140 = 80"}`;
  const contentMarkdown = normalizeMathTranscript(source).trim();
  let store = createStore(filename);
  try {
    store.upsertUser({ id: 'a', displayName: 'A' });
    store.saveQuestion('a', question);
    const conversation = store.openConversation('a', question.id);
    store.appendMessage('a', conversation.id, { role: 'ASSISTANT', contentMarkdown, mode: 'VOICE' });
    store.close(); store = createStore(filename);
    assert.equal(store.listMessages('a', conversation.id)[0].contentMarkdown, contentMarkdown);
    const history = boundedHistory([
      { role: 'USER', contentMarkdown: source },
      { role: 'ASSISTANT', contentMarkdown: source },
    ]);
    assert.equal(history[0].text, source);
    assert.equal(history[1].text.trim(), contentMarkdown);
    assert.doesNotMatch(history[1].text, /show_math|latex:/);
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('a voice equation arriving before its caption stays attached through partial and final updates', () => {
  let turns = updateMathTranscript([], math[0]);
  assert.equal(turns.length, 1);
  assert.equal(turns[0].text, '');
  turns = updateTranscript(turns, { role: 'ASSISTANT', text: 'Add the rates.', final: false });
  assert.deepEqual(turns[0].math, math);
  turns = updateTranscript(turns, { role: 'ASSISTANT', text: 'Add the rates.', final: true, id: 'saved-assistant', math });
  turns = updateTranscript(turns, { role: 'ASSISTANT', text: 'Add the rates.', final: true, id: 'saved-assistant', math });
  assert.equal(turns.length, 1);
  assert.equal(turns[0].id, 'saved-assistant');
  assert.deepEqual(turns[0].math, math);
  assert.equal(readMathSnippets([{ id: 'invalid id', latex: 'x=1' }]), undefined);
});

test('late cancellation retracts only pending equations and preserves saved transcript math', () => {
  const saved = { id: 'saved', role: 'ASSISTANT', text: 'Saved explanation.', final: true, math };
  const pending = { id: 'pending', role: 'ASSISTANT', text: '', final: false, math: [{ id: 'pending-math', latex: 'x=1' }] };
  assert.deepEqual(cancelPendingMath([saved, pending], new Set([math[0].id, 'pending-math'])), [saved]);
  const spoken = { ...pending, text: 'Pending explanation.' };
  assert.deepEqual(cancelPendingMath([spoken], new Set(['pending-math'])), [{ ...spoken, math: [] }]);
});
