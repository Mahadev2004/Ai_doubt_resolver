import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { attachLiveSession, buildLiveSetup, parseClientMessage, safeLiveError } from '../server/live.mjs';

class Socket extends EventEmitter {
  constructor(state = 1) { super(); this.readyState = state; this.bufferedAmount = 0; this.sent = []; this.terminations = 0; this.closes = 0; }
  send(raw) { if (this.readyState !== 1) throw new Error('not open'); this.sent.push(JSON.parse(raw)); }
  open() { this.readyState = 1; this.emit('open'); }
  receive(value) { this.emit('message', Buffer.from(JSON.stringify(value)), false); }
  close(code = 1000, reason = '') { this.closes += 1; if (this.readyState === 3) return; this.readyState = 3; this.emit('close', code, Buffer.from(reason)); }
  terminate() { this.terminations += 1; this.close(1006); }
}

const progress = () => ({ totalQuestions: 15, discussed: 1, understood: 0, needsReview: 0, doubtsAsked: 1, items: [{ questionId: 'q01', topic: 'Linear equations', status: 'in_progress', doubtsAsked: 1, lastActivityAt: '2026-12-01T00:00:00Z' }], summary: 'You discussed 1 of 15 questions. Understanding has not been self-reported.' });
const audio = Buffer.from([0, 0, 3, 0, 5, 0]).toString('base64');
const options = { apiKey: 'private-gemini-key', model: 'gemini-3.8-live', voice: 'Charon', systemInstruction: 'Explain the selected question concisely.' };
const tick = () => new Promise((resolve) => setImmediate(resolve));
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function fixture(extra = {}) {
  const client = new Socket();
  const upstream = new Socket(0);
  const saved = [];
  let done = 0;
  let factoryCalls = 0;
  let connection;
  const session = attachLiveSession(client, {
    ...options,
    getProgress: progress,
    onTranscript: (record) => { saved.push(record); return { id: `message-${saved.length}` }; },
    onDone: () => { done += 1; },
    upstreamFactory: (url, config) => { factoryCalls += 1; connection = { url, config }; return upstream; },
    ...extra,
  });
  return { client, upstream, saved, session, get done() { return done; }, get factoryCalls() { return factoryCalls; }, get connection() { return connection; } };
}

async function ready(f) { f.upstream.open(); f.upstream.receive({ setupComplete: {} }); await tick(); }

test('clear abusive typed input receives a recoverable notice without inference, persistence or a voice ban', async () => {
  const f = fixture(); await ready(f);
  f.client.receive({ type: 'text', text: 'you are a fucking idiot' });
  await tick(); await tick();
  const notice = f.client.sent.find(item => item.type === 'notice');
  assert.equal(notice?.code, 'CONVERSATION_BOUNDARY');
  assert.match(notice.message, /respectful/);
  assert.doesNotMatch(notice.message, /fucking|idiot|banned/i);
  assert.equal(f.saved.length, 0);
  assert.equal(f.upstream.sent.filter(item => item.clientContent).length, 0);
  assert.equal(f.client.readyState, 1);
  f.client.receive({ type: 'text', text: 'Why can we use b minus c as one variable?' });
  await tick(); await tick();
  assert.equal(f.saved.length, 1);
  assert.equal(f.saved[0].role, 'USER');
  assert.equal(f.upstream.sent.filter(item => item.clientContent).length, 1);
  await f.session.close();
});

test('live typed clarification uses the session language and does not pretend to pre-filter microphone audio', async () => {
  const f = fixture({ language: 'hi', scope: 'dashboard' }); await ready(f);
  f.client.receive({ type: 'text', text: 'asdfasdf' });
  await tick();
  const notice = f.client.sent.find(item => item.type === 'notice');
  assert.equal(notice?.code, 'CONVERSATION_BOUNDARY');
  assert.doesNotMatch(notice.message, /banned|asdf/i);
  assert.equal(f.saved.length, 0);
  f.client.receive({ type: 'audio', data: audio, sampleRate: 16000 });
  assert.equal(f.upstream.sent.at(-1).realtimeInput.audio.data, audio);
  await f.session.close();
});

test('setup is native audio with only scoped progress and symbolic display tools', () => {
  const { setup, turns } = buildLiveSetup(options);
  assert.equal(setup.model, 'models/gemini-3.8-live');
  assert.deepEqual(setup.generationConfig.responseModalities, ['AUDIO']);
  assert.equal(setup.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, 'Charon');
  assert.deepEqual(setup.inputAudioTranscription, {});
  assert.deepEqual(setup.outputAudioTranscription, {});
  assert.equal(setup.tools[0].functionDeclarations[0].behavior, 'BLOCKING');
  assert.deepEqual(setup.tools[0].functionDeclarations[0].parameters.properties, {});
  assert.deepEqual(setup.tools[0].functionDeclarations.map(tool => tool.name), ['get_progress_summary', 'show_math']);
  assert.deepEqual(setup.tools[0].functionDeclarations[1].parameters.required, ['latex']);
  assert.equal(turns.length, 0);
  for (const key of ['thinkingConfig', 'proactivity', 'enableAffectiveDialog', 'sessionResumption']) assert.equal(Object.hasOwn(setup, key), false);
  assert.equal(Object.hasOwn(setup.generationConfig, 'responseSchema'), false);
});

test('voice equations display before speech and persist with the corresponding transcript', async () => {
  const f = fixture(); await ready(f);
  f.upstream.receive({ serverContent: { inputTranscription: { text: 'Show the rate equation.' } } });
  f.upstream.receive({ toolCall: { functionCalls: [{ id: 'math-1', name: 'show_math', args: { latex: String.raw`\frac{1}{6}+\frac{1}{3}=\frac{1}{2}`, caption: 'Combined work rate' } }] } });
  await tick();
  const equation = f.client.sent.find(event => event.type === 'math');
  assert.equal(equation.latex, String.raw`\frac{1}{6}+\frac{1}{3}=\frac{1}{2}`);
  assert.equal(f.upstream.sent.at(-1).toolResponse.functionResponses[0].response.displayed, true);
  f.upstream.receive({ serverContent: { outputTranscription: { text: 'Together they complete half the job per hour.' }, turnComplete: true } });
  await tick();
  assert.equal(f.saved.length, 2);
  assert.equal(f.saved[1].math[0].id, 'math-1');
  assert.equal(f.saved[1].text, 'Together they complete half the job per hour.');
  assert.deepEqual(f.client.sent.find(event => event.type === 'transcript' && event.final && event.role === 'ASSISTANT').math, f.saved[1].math);
  await f.session.close();
});

test('a leaked display invocation is recovered across caption chunks and saved as symbolic text', async () => {
  const f = fixture(); await ready(f);
  f.upstream.receive({ serverContent: { outputTranscription: { text: String.raw`The total reservations must be 140. \sho` } } });
  await tick();
  assert.equal(f.client.sent.filter(event => event.type === 'transcript').at(-1).text.trim(), 'The total reservations must be 140.');
  f.upstream.receive({ serverContent: { outputTranscription: { text: String.raw`w_math{caption: "Calculating tickets starting before Station C", latex: "AE + BE = \fr` } } });
  await tick();
  assert.doesNotMatch(JSON.stringify(f.client.sent.filter(event => event.type === 'transcript')), /show_math|latex:|Calculating tickets/);
  f.upstream.receive({ serverContent: { outputTranscription: { text: String.raw`ac{4}{7} \times 140 = 80"}` } } });
  await tick();
  const rendered = f.client.sent.filter(event => event.type === 'transcript').at(-1).text;
  assert.match(rendered, /Calculating tickets starting before Station C/);
  assert.ok(rendered.includes(String.raw`\[AE + BE = \frac{4}{7} \times 140 = 80\]`));
  f.upstream.receive({ serverContent: { outputTranscription: { text: '\nSince 30 tickets were booked from B to E, 50 were booked from A to E.' }, turnComplete: true } });
  await tick();
  assert.equal(f.saved.length, 1);
  assert.equal(f.saved[0].role, 'ASSISTANT');
  assert.ok(f.saved[0].text.startsWith(rendered.trim()));
  assert.match(f.saved[0].text, /50 were booked from A to E/);
  assert.doesNotMatch(f.saved[0].text, /show_math|latex:/);
  assert.equal(f.upstream.sent.some(event => event.toolResponse), false, 'Text recovery must not execute a function');
  assert.equal(f.client.sent.some(event => event.type === 'error'), false);
  const resumed = buildLiveSetup({ ...options, history: [{ role: 'model', text: f.saved[0].text }] });
  assert.equal(resumed.turns[0].parts[0].text, f.saved[0].text);
  await f.session.close();
});

test('unfinished display syntax is not exposed when voice is stopped or interrupted', async () => {
  for (const reason of ['stop', 'interrupt']) {
    const f = fixture(); await ready(f);
    f.upstream.receive({ serverContent: { outputTranscription: { text: String.raw`Use the same unit. \show_math{caption: "Rate", latex: "\frac{1}{` } } });
    await tick();
    const pending = f.client.sent.filter(event => event.type === 'transcript').at(-1).text;
    assert.equal(pending.trim(), 'Use the same unit.');
    if (reason === 'stop') await f.session.close('user_stop');
    else {
      f.upstream.receive({ serverContent: { interrupted: true } });
      await tick();
    }
    assert.equal(f.saved.length, 1);
    assert.equal(f.saved[0].interrupted, true);
    assert.match(f.saved[0].text, /Use the same unit/);
    assert.doesNotMatch(f.saved[0].text, /show_math|latex:|caption:|\\frac|\\\[/);
    assert.equal(f.upstream.sent.some(event => event.toolResponse), false);
    await f.session.close();
  }
});

test('display recovery does not alter learner captions or treat text as a tool call', async () => {
  const f = fixture(); await ready(f);
  const quoted = String.raw`Why did it print \show_math{latex: "x=2"}?`;
  f.upstream.receive({ serverContent: { inputTranscription: { text: quoted }, outputTranscription: { text: 'That is a display formatting issue.' }, turnComplete: true } });
  await tick();
  assert.equal(f.saved[0].text, quoted);
  assert.equal(f.saved[1].text, 'That is a display formatting issue.');
  const recoveredHistory = buildLiveSetup({ ...options, history: [
    { role: 'user', text: quoted },
    { role: 'model', text: String.raw`\show_math{latex: "x=2"}` },
  ] });
  assert.equal(recoveredHistory.turns[0].parts[0].text, quoted);
  assert.ok(recoveredHistory.turns[1].parts[0].text.includes(String.raw`\[x=2\]`));
  assert.doesNotMatch(recoveredHistory.turns[1].parts[0].text, /show_math/);
  await f.session.close();
});

test('a real display call and its textual echo persist as one equation in either order', async () => {
  for (const toolFirst of [true, false]) {
    const f = fixture(); await ready(f);
    const tool = { toolCall: { functionCalls: [{ id: 'shown-equation', name: 'show_math', args: { latex: String.raw`AE + BE = \frac{4}{7} \times 140 = 80`, caption: 'Tickets before C' } }] } };
    const caption = { serverContent: { outputTranscription: { text: String.raw`Use the given ratio. \show_math{caption: "Tickets before C", latex: "AE + BE = \frac{4}{7} \times 140 = 80"}` } } };
    f.upstream.receive(toolFirst ? tool : caption);
    await tick();
    f.upstream.receive(toolFirst ? caption : tool);
    await tick();
    const last = f.client.sent.filter(event => event.type === 'transcript').at(-1);
    assert.equal(last.text.trim(), 'Use the given ratio.');
    assert.equal(last.math.length, 1);
    f.upstream.receive({ serverContent: { turnComplete: true } });
    await tick();
    assert.equal(f.saved.length, 1);
    assert.equal(f.saved[0].text, 'Use the given ratio.');
    assert.equal(f.saved[0].math.length, 1);
    assert.equal(f.client.sent.filter(event => event.type === 'math').length, 1);
    await f.session.close();
  }
});

test('cancelled equations cannot reappear through a textual echo but later turns can show them', async () => {
  const f = fixture(); await ready(f);
  f.upstream.receive({ toolCall: { functionCalls: [{ id: 'cancel-equation', name: 'show_math', args: { latex: 'x=2' } }] } });
  f.upstream.receive({ serverContent: { outputTranscription: { text: String.raw`Check the value. \show_math{latex: "x=2"}` } } });
  f.upstream.receive({ toolCallCancellation: { ids: ['cancel-equation'] } });
  f.upstream.receive({ serverContent: { turnComplete: true } });
  await tick();
  assert.equal(f.saved.length, 1);
  assert.equal(f.saved[0].text, 'Check the value.');
  assert.equal(f.saved[0].math, undefined);
  f.upstream.receive({ serverContent: { outputTranscription: { text: String.raw`Now show it. \show_math{latex: "x=2"}` }, turnComplete: true } });
  await tick();
  assert.equal(f.saved.length, 2);
  assert.ok(f.saved[1].text.includes(String.raw`\[x=2\]`));
  await f.session.close();
});

test('invalid equations do not display or interrupt the ongoing voice connection', async () => {
  const f = fixture(); await ready(f);
  for (const [index, latex] of [String.raw`\href{javascript:alert(1)}{x}`, 'x'.repeat(2001), String.raw`\frac{1}{`].entries()) {
    f.upstream.receive({ toolCall: { functionCalls: [{ id: `bad-math-${index}`, name: 'show_math', args: { latex } }] } });
    await tick();
    assert.ok(f.upstream.sent.at(-1).toolResponse.functionResponses[0].response.error);
  }
  assert.equal(f.client.sent.some(event => event.type === 'math'), false);
  assert.equal(f.client.readyState, 1);
  await f.session.close();
});

test('repeated equation calls are idempotent and cancellation removes unsaved equations', async () => {
  const f = fixture(); await ready(f);
  const call = { id: 'math-repeat', name: 'show_math', args: { latex: 'a^2+b^2=c^2', caption: 'Pythagoras' } };
  f.upstream.receive({ toolCall: { functionCalls: [call] } });
  f.upstream.receive({ toolCall: { functionCalls: [{ ...call, args: { caption: 'Pythagoras', latex: 'a^2+b^2=c^2' } }] } });
  await tick();
  assert.equal(f.client.sent.filter(event => event.type === 'math').length, 1);
  assert.equal(f.client.readyState, 1);
  f.upstream.receive({ toolCallCancellation: { ids: ['math-repeat'] } });
  f.upstream.receive({ serverContent: { turnComplete: true } });
  await tick();
  assert.equal(f.saved.length, 0);
  assert.ok(f.client.sent.some(event => event.type === 'math_cancelled'));
  await f.session.close();
});

test('interruption saves displayed math as interrupted and rejects late equations from the old turn', async () => {
  const f = fixture(); await ready(f);
  f.upstream.receive({ toolCall: { functionCalls: [{ id: 'math-old', name: 'show_math', args: { latex: 'd=b-c' } }] } });
  f.upstream.receive({ serverContent: { interrupted: true } });
  f.upstream.receive({ toolCall: { functionCalls: [{ id: 'math-late', name: 'show_math', args: { latex: 'a=18' } }] } });
  await tick();
  assert.equal(f.saved[0].interrupted, true);
  assert.equal(f.saved[0].math[0].latex, 'd=b-c');
  assert.equal(f.client.sent.some(event => event.type === 'math' && event.id === 'math-late'), false);
  await f.session.close();
});

test('setup rejects malformed model, voice and missing instructions', () => {
  for (const extra of [{ model: '../other' }, { voice: 'Charon\nunsafe' }, { systemInstruction: '' }]) {
    assert.throws(() => buildLiveSetup({ ...options, ...extra }), TypeError);
  }
});

test('history is bounded and seeded after setupComplete without requesting an unsolicited answer', async () => {
  const f = fixture({ history: [{ role: 'user', text: 'Why use b minus c?' }, { role: 'model', text: 'Those variables always appear together.' }] });
  f.upstream.open();
  assert.equal(f.upstream.sent.length, 1);
  assert.deepEqual(f.upstream.sent[0].setup.historyConfig, { initialHistoryInClientContent: true });
  assert.equal(f.client.sent.length, 0);
  f.upstream.receive({ setupComplete: {} });
  await tick();
  assert.deepEqual(f.upstream.sent[1], { clientContent: { turns: [{ role: 'user', parts: [{ text: 'Why use b minus c?' }] }, { role: 'model', parts: [{ text: 'Those variables always appear together.' }] }], turnComplete: true } });
  assert.equal(f.client.sent.find((e) => e.type === 'ready').voice, 'Charon');
  const large = buildLiveSetup({ ...options, history: Array.from({ length: 100 }, () => ({ role: 'user', text: 'x'.repeat(6000) })) });
  assert.ok(large.turns.length <= 20);
  assert.ok(large.turns.reduce((n, t) => n + t.parts[0].text.length, 0) <= 18000);
  await f.session.close();
});

test('browser messages accept only PCM16 audio, bounded text and stop', () => {
  assert.equal(parseClientMessage(JSON.stringify({ type: 'audio', data: audio, sampleRate: 16000 })).byteLength, 6);
  assert.deepEqual(parseClientMessage(JSON.stringify({ type: 'text', text: '  Explain the sign.  ' })), { type: 'text', text: 'Explain the sign.' });
  assert.deepEqual(parseClientMessage(JSON.stringify({ type: 'stop' })), { type: 'stop' });
  const invalid = [
    { setup: {} }, { type: 'audio', data: audio, sampleRate: 24000 },
    { type: 'audio', data: 'bad', sampleRate: 16000 },
    { type: 'audio', data: Buffer.alloc(3).toString('base64'), sampleRate: 16000 },
    { type: 'audio', data: Buffer.alloc(16002).toString('base64'), sampleRate: 16000 },
    { type: 'text', text: 'x'.repeat(2001) }, { type: 'text', text: '' },
    { type: 'text', text: 'hello', userId: 'another-user' },
    { type: 'stop', key: 'not-allowed' }, { type: 'toolResponse', value: {} },
  ];
  for (const value of invalid) assert.throws(() => parseClientMessage(JSON.stringify(value)));
  assert.throws(() => parseClientMessage('{'));
  assert.throws(() => parseClientMessage(Buffer.from('hello'), true));
});

test('audio forwarding uses realtimeInput.audio and never forwards client metadata', async () => {
  const f = fixture(); await ready(f);
  f.client.receive({ type: 'audio', data: audio, sampleRate: 16000 });
  assert.deepEqual(f.upstream.sent.at(-1), { realtimeInput: { audio: { data: audio, mimeType: 'audio/pcm;rate=16000' } } });
  assert.equal(f.connection.config.perMessageDeflate, false);
  assert.ok(f.connection.url.startsWith('wss://generativelanguage.googleapis.com/'));
  assert.doesNotMatch(JSON.stringify(f.client.sent), /private-gemini-key/);
  await f.session.close();
});

test('all audio parts and both transcripts in a combined event are processed and saved', async () => {
  const f = fixture(); await ready(f);
  f.upstream.receive({ serverContent: {
    inputTranscription: { text: 'Why is it eighteen?' },
    outputTranscription: { text: 'Eliminate the combined variable.' },
    modelTurn: { parts: [
      { inlineData: { data: audio, mimeType: 'audio/pcm;rate=24000' } },
      { thought: true, text: 'private deliberation' },
      { inlineData: { data: audio, mimeType: 'audio/pcm;rate=24000' } },
    ] },
    turnComplete: true,
  } });
  await tick();
  assert.equal(f.client.sent.filter((e) => e.type === 'audio').length, 2);
  assert.deepEqual(f.saved.map((r) => [r.role, r.text]), [['USER', 'Why is it eighteen?'], ['ASSISTANT', 'Eliminate the combined variable.']]);
  assert.ok(f.client.sent.some((e) => e.type === 'transcript' && e.final && e.id === 'message-2'));
  assert.ok(f.client.sent.some((e) => e.type === 'progress'));
  assert.ok(f.client.sent.some((e) => e.type === 'turn_complete'));
  assert.doesNotMatch(JSON.stringify(f.client.sent), /private deliberation/);
  await f.session.close();
});

test('incremental captions retain legitimate repeated words and cumulative display', async () => {
  const f = fixture(); await ready(f);
  for (const text of ['No, ', 'no, ', 'take two terms.']) f.upstream.receive({ serverContent: { outputTranscription: { text } } });
  f.upstream.receive({ serverContent: { turnComplete: true } });
  await tick();
  assert.equal(f.saved[0].text, 'No, no, take two terms.');
  const partials = f.client.sent.filter((e) => e.type === 'transcript' && !e.final);
  assert.equal(partials.at(-1).text, 'No, no, take two terms.');
  await f.session.close();
});

test('late user captions are saved before the completed assistant transcript', async () => {
  const f = fixture(); await ready(f);
  f.upstream.receive({ serverContent: { outputTranscription: { text: 'The answer is eighteen.' } } });
  f.upstream.receive({ serverContent: { inputTranscription: { text: 'Explain this answer.' }, turnComplete: true } });
  await tick();
  assert.deepEqual(f.saved.map((r) => r.role), ['USER', 'ASSISTANT']);
  await f.session.close();
});

test('interruption flushes playback, flags the cut-off answer and suppresses old audio until turnComplete', async () => {
  const f = fixture(); await ready(f);
  f.upstream.receive({ serverContent: { outputTranscription: { text: 'First substitute ' }, modelTurn: { parts: [{ inlineData: { data: audio, mimeType: 'audio/pcm;rate=24000' } }] } } });
  f.upstream.receive({ serverContent: { interrupted: true, outputTranscription: { text: 'b minus c.' }, modelTurn: { parts: [{ inlineData: { data: audio, mimeType: 'audio/pcm;rate=24000' } }] } } });
  f.upstream.receive({ serverContent: { outputTranscription: { text: 'stale words' }, modelTurn: { parts: [{ inlineData: { data: audio, mimeType: 'audio/pcm;rate=24000' } }] }, turnComplete: true } });
  await tick();
  assert.equal(f.client.sent.filter((e) => e.type === 'audio').length, 1);
  assert.equal(f.saved[0].interrupted, true);
  assert.equal(f.saved[0].text, 'First substitute b minus c.');
  assert.doesNotMatch(JSON.stringify(f.saved), /stale words/);
  f.upstream.receive({ serverContent: { modelTurn: { parts: [{ inlineData: { data: audio, mimeType: 'audio/pcm;rate=24000' } }] } } });
  await tick();
  assert.equal(f.client.sent.filter((e) => e.type === 'audio').length, 2);
  await f.session.close();
});

test('progress lookup is scoped by callback, read-only and excludes unexpected fields', async () => {
  let reads = 0;
  const f = fixture({ getProgress: () => { reads += 1; return { ...progress(), secret: 'must-not-be-forwarded', userId: 'not-for-model' }; } });
  await ready(f);
  f.upstream.receive({ toolCall: { functionCalls: [{ id: 'read-1', name: 'get_progress_summary', args: {} }] } });
  await tick();
  assert.equal(reads, 1);
  const result = f.upstream.sent.find((e) => e.toolResponse).toolResponse.functionResponses[0];
  assert.equal(result.id, 'read-1');
  assert.equal(result.response.progress.understood, 0);
  assert.doesNotMatch(JSON.stringify(result), /must-not-be-forwarded|not-for-model/);
  assert.equal(f.saved.length, 0);
  await f.session.close();
});

test('a tool cannot select another user with arguments', async () => {
  let reads = 0;
  const f = fixture({ getProgress: () => { reads += 1; return progress(); } });
  await ready(f);
  f.upstream.receive({ toolCall: { functionCalls: [{ id: 'read-1', name: 'get_progress_summary', args: { userId: 'victim' } }] } });
  await tick();
  assert.equal(reads, 0);
  assert.match(f.upstream.sent.at(-1).toolResponse.functionResponses[0].response.error, /no arguments/);
  await f.session.close();
});

test('unsupported model actions are rejected without executing anything', async () => {
  const f = fixture(); await ready(f);
  f.upstream.receive({ toolCall: { functionCalls: [{ id: 'write-1', name: 'mark_understood', args: { questionId: 'q01' } }] } });
  await tick(); await f.session.close();
  assert.ok(f.client.sent.some((e) => e.type === 'error' && e.code === 'LIVE_TOOL_REJECTED'));
  assert.equal(f.upstream.sent.filter((e) => e.toolResponse).length, 0);
  assert.equal(f.done, 1);
});

test('typed voice doubts are saved once before being sent for a spoken answer', async () => {
  const f = fixture(); await ready(f);
  f.client.receive({ type: 'text', text: 'Explain why a equals eight.' });
  await tick();
  assert.equal(f.saved.length, 1);
  assert.equal(f.saved[0].role, 'USER');
  assert.equal(f.upstream.sent.at(-1).clientContent.turns[0].parts[0].text, 'Explain why a equals eight.');
  f.upstream.receive({ serverContent: { outputTranscription: { text: 'Multiply and add the two equations.' }, turnComplete: true } });
  await tick();
  assert.equal(f.saved.length, 2);
  await f.session.close();
});

test('Stop during CONNECTING terminates upstream and onDone is called once', async () => {
  const f = fixture();
  f.client.receive({ type: 'stop' });
  await f.session.close();
  assert.equal(f.upstream.terminations, 1);
  assert.equal(f.done, 1);
  assert.equal(f.client.readyState, 3);
  f.upstream.open();
  f.upstream.receive({ setupComplete: {} });
  await tick();
  assert.equal(f.upstream.sent.length, 0);
  assert.equal(f.done, 1);
  assert.equal(f.client.sent.filter((e) => e.type === 'ready').length, 0);
});

test('a typed interruption suppresses old audio before the provider interruption acknowledgement', async () => {
  const f = fixture(); await ready(f);
  const output = { modelTurn: { parts: [{ inlineData: { data: audio, mimeType: 'audio/pcm;rate=24000' } }] } };
  f.upstream.receive({ serverContent: output });
  await tick();
  f.client.receive({ type: 'text', text: 'Wait. Explain the subtraction.' });
  await tick();
  const interruptedIndex = f.client.sent.findIndex((e) => e.type === 'interrupted');
  assert.ok(interruptedIndex > 0);
  f.upstream.receive({ serverContent: output });
  await tick();
  assert.equal(f.client.sent.slice(interruptedIndex).filter((e) => e.type === 'audio').length, 0);
  f.upstream.receive({ serverContent: { interrupted: true, turnComplete: true } });
  f.upstream.receive({ serverContent: output });
  await tick();
  assert.equal(f.client.sent.filter((e) => e.type === 'audio').length, 2);
  await f.session.close();
});

test('Stop saves partial captions and late provider events cannot emit audio or save a second copy', async () => {
  const f = fixture(); await ready(f);
  f.upstream.receive({ serverContent: { inputTranscription: { text: 'Help with step two.' }, outputTranscription: { text: 'Start by collecting ' } } });
  await tick();
  f.client.receive({ type: 'stop' });
  await f.session.close();
  f.upstream.receive({ serverContent: { outputTranscription: { text: 'stale' }, modelTurn: { parts: [{ inlineData: { data: audio, mimeType: 'audio/pcm;rate=24000' } }] }, turnComplete: true } });
  await tick();
  assert.equal(f.saved.length, 2);
  assert.equal(f.saved[1].interrupted, true);
  assert.equal(f.client.sent.filter((e) => e.type === 'audio').length, 0);
  assert.equal(f.done, 1);
});

test('provider failures do not reveal the API key or raw error body', async () => {
  const f = fixture(); await ready(f);
  f.upstream.receive({ error: { code: 403, message: 'private-gemini-key provider internals' } });
  await tick(); await f.session.close();
  assert.ok(f.client.sent.some((e) => e.type === 'error' && e.code === 'LIVE_ACCESS_DENIED'));
  assert.doesNotMatch(JSON.stringify(f.client.sent), /private-gemini-key|provider internals/);
  assert.equal(safeLiveError({ code: 1007 }).code, 'LIVE_CONFIG_REJECTED');
  assert.equal(safeLiveError({ status: 429 }).code, 'LIVE_RATE_LIMITED');
  assert.equal(f.done, 1);
});

test('Live error classification preserves numeric HTTP codes alongside provider status enums', () => {
  const cases = [
    [{ status: 401 }, 'LIVE_ACCESS_DENIED'],
    [{ code: 403, status: 'PERMISSION_DENIED' }, 'LIVE_ACCESS_DENIED'],
    [{ code: 429, status: 'RESOURCE_EXHAUSTED' }, 'LIVE_RATE_LIMITED'],
    [{ code: 400, status: 'INVALID_ARGUMENT' }, 'LIVE_CONFIG_REJECTED'],
    [{ code: 400, status: 'INVALID_ARGUMENT', message: 'API key not valid. Please pass a valid API key.' }, 'LIVE_ACCESS_DENIED'],
    [{ code: 400, message: 'API key has expired. Please renew it.' }, 'LIVE_ACCESS_DENIED'],
    [{ status: 400, reason: Buffer.from('API key is invalid.') }, 'LIVE_ACCESS_DENIED'],
    [{ code: 400, message: 'Unknown setup issue. Check your API key and model configuration.' }, 'LIVE_CONFIG_REJECTED'],
    [{ code: 429, message: 'API key not valid.' }, 'LIVE_RATE_LIMITED'],
    [{ code: 403, message: 'Unknown field in setup.' }, 'LIVE_ACCESS_DENIED'],
    [{ code: 404, status: 'NOT_FOUND' }, 'LIVE_CONFIG_REJECTED'],
    [{ code: 429, status: 'A_NEW_PROVIDER_STATUS' }, 'LIVE_RATE_LIMITED'],
    [{ status: '429', code: 1008 }, 'LIVE_RATE_LIMITED'],
    [{ code: 403, status: 'RESOURCE_EXHAUSTED' }, 'LIVE_ACCESS_DENIED'],
    [{ code: 503, status: 'PERMISSION_DENIED' }, 'LIVE_UNAVAILABLE'],
    [{ status: 'UNAUTHENTICATED' }, 'LIVE_ACCESS_DENIED'],
    [{ status: 'PERMISSION_DENIED' }, 'LIVE_ACCESS_DENIED'],
    [{ status: 'RESOURCE_EXHAUSTED' }, 'LIVE_RATE_LIMITED'],
    [{ status: 'INVALID_ARGUMENT' }, 'LIVE_CONFIG_REJECTED'],
    [{ status: 'NOT_FOUND' }, 'LIVE_CONFIG_REJECTED'],
    [{ status: 'FAILED_PRECONDITION' }, 'LIVE_CONFIG_REJECTED'],
  ];
  for (const [error, expected] of cases) assert.equal(safeLiveError(error).code, expected, JSON.stringify(error));
});

test('WebSocket policy closes use a generic rejection unless explicit safe evidence identifies the cause', () => {
  const cases = [
    [{ code: 1008 }, 'LIVE_SESSION_REJECTED'],
    [{ closeCode: 1008, reason: 'unspecified policy private-gemini-key' }, 'LIVE_SESSION_REJECTED'],
    [{ closeCode: 1008, reason: Buffer.from('models/example is not found for this API version; private-gemini-key') }, 'LIVE_CONFIG_REJECTED'],
    [{ closeCode: 1008, reason: 'Voice name is not supported. private-gemini-key' }, 'LIVE_CONFIG_REJECTED'],
    [{ closeCode: 1008, reason: 'Unknown field in setup. private-gemini-key' }, 'LIVE_CONFIG_REJECTED'],
    [{ closeCode: 1008, reason: 'PERMISSION_DENIED private-gemini-key' }, 'LIVE_ACCESS_DENIED'],
    [{ closeCode: 1008, reason: 'API key not valid. private-gemini-key' }, 'LIVE_ACCESS_DENIED'],
    [{ closeCode: 1008, reason: 'Your project has been denied access. Please contact support. private-gemini-key' }, 'LIVE_ACCESS_DENIED'],
    [{ closeCode: 1008, reason: 'Check whether your project has access. private-gemini-key' }, 'LIVE_SESSION_REJECTED'],
    [{ closeCode: 1008, reason: 'Quota exceeded. private-gemini-key' }, 'LIVE_RATE_LIMITED'],
    [{ closeCode: 1008, message: 'RESOURCE_EXHAUSTED private-gemini-key' }, 'LIVE_RATE_LIMITED'],
    [{ closeCode: 1007 }, 'LIVE_CONFIG_REJECTED'],
    [{ closeCode: 1013 }, 'LIVE_RATE_LIMITED'],
    [{ closeCode: 1006, reason: 'private-gemini-key arbitrary provider details' }, 'LIVE_UNAVAILABLE'],
    [{ code: 403, reason: 'Quota exceeded. private-gemini-key' }, 'LIVE_ACCESS_DENIED'],
  ];
  for (const [error, expected] of cases) {
    const result = safeLiveError(error);
    assert.equal(result.code, expected);
    assert.deepEqual(Object.keys(result).sort(), ['code', 'message']);
    assert.doesNotMatch(JSON.stringify(result), /private-gemini-key|arbitrary provider details|models\/example/);
  }
  assert.doesNotMatch(safeLiveError({ closeCode: 1008 }).message, /access was denied|API key/);
});

test('Live transport classifies close reasons without forwarding provider details', async () => {
  for (const [reason, expected] of [
    ['Unknown policy; private-gemini-key https://secret.example?key=never-share', 'LIVE_SESSION_REJECTED'],
    ['models/example is not supported for bidiGenerateContent. private-gemini-key', 'LIVE_CONFIG_REJECTED'],
    ['Your project has been denied access. Please contact support. private-gemini-key', 'LIVE_ACCESS_DENIED'],
  ]) {
    const f = fixture(); f.upstream.open();
    f.upstream.close(1008, reason);
    await f.session.close();
    assert.equal(f.client.sent.find(event => event.type === 'error')?.code, expected);
    assert.doesNotMatch(JSON.stringify(f.client.sent), /private-gemini-key|secret\.example|never-share|models\/example/);
    assert.equal(f.done, 1);
  }
});

test('a structured provider error received before a same-tick close keeps its original category', async () => {
  for (const [error, expected] of [
    [{ code: 429, status: 'RESOURCE_EXHAUSTED' }, 'LIVE_RATE_LIMITED'],
    [{ code: 403, status: 'PERMISSION_DENIED' }, 'LIVE_ACCESS_DENIED'],
    [{ code: 400, status: 'INVALID_ARGUMENT' }, 'LIVE_CONFIG_REJECTED'],
    [{ code: 400, status: 'INVALID_ARGUMENT', message: 'API key not valid. Please pass a valid API key.' }, 'LIVE_ACCESS_DENIED'],
  ]) {
    const f = fixture(); f.upstream.open();
    f.upstream.receive({ error: { ...error, message: `${error.message || ''} private-gemini-key provider internals` } });
    f.upstream.close(1008, 'generic policy private-gemini-key');
    await f.session.close();
    assert.deepEqual(f.client.sent.filter(event => event.type === 'error').map(event => event.code), [expected]);
    assert.doesNotMatch(JSON.stringify(f.client.sent), /private-gemini-key|provider internals/);
    assert.equal(f.done, 1);
  }
});

test('a queued provider error also survives a subsequent transport error event', async () => {
  const f = fixture(); f.upstream.open();
  f.upstream.receive({ error: { code: 429, status: 'RESOURCE_EXHAUSTED' } });
  f.upstream.emit('error', new Error('private-gemini-key in a connection URL'));
  await f.session.close();
  assert.deepEqual(f.client.sent.filter(event => event.type === 'error').map(event => event.code), ['LIVE_RATE_LIMITED']);
  assert.doesNotMatch(JSON.stringify(f.client.sent), /private-gemini-key|connection URL/);
  assert.equal(f.done, 1);
});

test('close reports the queued provider error while an earlier lookup drains without a shutdown cycle', { timeout: 1000 }, async () => {
  let release;
  let calls = 0;
  const f = fixture({ getProgress: () => ++calls === 1 ? new Promise(resolve => { release = resolve; }) : progress() });
  await ready(f);
  f.upstream.receive({ toolCall: { functionCalls: [{ id: 'pending-read', name: 'get_progress_summary', args: {} }] } });
  await tick();
  f.upstream.receive({ error: { code: 429, status: 'RESOURCE_EXHAUSTED' } });
  f.upstream.close(1008);
  assert.equal(f.client.sent.find(event => event.type === 'error')?.code, 'LIVE_RATE_LIMITED');
  release(progress());
  await f.session.close();
  assert.equal(f.upstream.sent.filter(event => event.toolResponse).length, 0);
  assert.equal(f.done, 1);
});

test('missing key avoids upstream creation and still releases the session lock', async () => {
  const f = fixture({ apiKey: '' });
  await f.session.close();
  assert.equal(f.factoryCalls, 0);
  assert.equal(f.done, 1);
  assert.ok(f.client.sent.some((e) => e.code === 'LIVE_KEY_MISSING'));
});

test('upstream handshake errors expose only an authored status message', async () => {
  const f = fixture();
  let drained = false;
  f.upstream.emit('unexpected-response', {}, { statusCode: 429, resume: () => { drained = true; } });
  await f.session.close();
  assert.ok(drained);
  assert.ok(f.client.sent.some((e) => e.code === 'LIVE_RATE_LIMITED'));
  assert.equal(f.upstream.terminations, 1);
});

test('goAway gracefully ends with saved history and requires an explicit restart', async () => {
  const f = fixture(); await ready(f);
  f.upstream.receive({ serverContent: { outputTranscription: { text: 'Let us stop here.' } } });
  await tick();
  f.upstream.receive({ goAway: { timeLeft: '20s' } });
  await tick(); await f.session.close();
  assert.equal(f.factoryCalls, 1);
  assert.equal(f.saved[0].text, 'Let us stop here.');
  assert.ok(f.client.sent.some((e) => e.type === 'closed' && e.reason === 'session_refresh'));
});

test('final captions bundled with goAway are saved before ending the session', async () => {
  const f = fixture(); await ready(f);
  f.upstream.receive({ serverContent: { inputTranscription: { text: 'Repeat that step.' }, outputTranscription: { text: 'Multiply both sides by six.' } }, goAway: { timeLeft: '1s' } });
  await tick(); await f.session.close();
  assert.deepEqual(f.saved.map((record) => record.text), ['Repeat that step.', 'Multiply both sides by six.']);
  assert.equal(f.saved[1].interrupted, true);
  assert.equal(f.done, 1);
});

test('provider audio cannot be played before setupComplete', async () => {
  const f = fixture(); f.upstream.open();
  f.upstream.receive({ serverContent: { modelTurn: { parts: [{ inlineData: { data: audio, mimeType: 'audio/pcm;rate=24000' } }] } } });
  await tick(); await f.session.close();
  assert.equal(f.client.sent.filter((event) => event.type === 'audio').length, 0);
  assert.equal(f.client.sent.filter((event) => event.type === 'ready').length, 0);
  assert.equal(f.done, 1);
});

test('setup deadline closes a stalled connection without reconnecting', async () => {
  const f = fixture({ setupTimeoutMs: 10 });
  await delay(30); await f.session.close();
  assert.ok(f.client.sent.some((e) => e.code === 'LIVE_SETUP_TIMEOUT'));
  assert.equal(f.factoryCalls, 1);
  assert.equal(f.done, 1);
});

test('configured session deadline ends voice and releases the lock', async () => {
  const f = fixture({ maxSessionMs: 15 }); await ready(f);
  await delay(35); await f.session.close();
  assert.ok(f.client.sent.some((e) => e.type === 'closed' && e.reason === 'session_limit'));
  assert.equal(f.done, 1);
});

test('oversized provider audio and malformed frames end safely', async () => {
  for (const raw of ['not json', JSON.stringify({ serverContent: { modelTurn: { parts: [{ inlineData: { data: audio, mimeType: 'audio/pcm;rate=48000' } }] } } })]) {
    const f = fixture(); await ready(f);
    f.upstream.emit('message', Buffer.from(raw), false);
    await tick(); await f.session.close();
    assert.equal(f.client.sent.filter((e) => e.type === 'audio').length, 0);
    assert.ok(f.client.sent.some((e) => e.type === 'error'));
    assert.equal(f.done, 1);
  }
});

test('a quiet voice session gets a notice, then ends as idle', async () => {
  const f = fixture({ idleMs: 60 }); await ready(f);
  await delay(55);
  assert.ok(f.client.sent.some((e) => e.type === 'notice' && e.code === 'VOICE_IDLE'));
  assert.equal(f.done, 0);
  await delay(40); await f.session.close();
  assert.ok(f.client.sent.some((e) => e.type === 'closed' && e.reason === 'idle'));
});

test('learner speech keeps a voice session open; silent audio frames do not', async () => {
  const f = fixture({ idleMs: 80 }); await ready(f);
  const silence = Buffer.alloc(640).toString('base64');
  for (let i = 0; i < 4; i += 1) {
    await delay(30);
    f.client.receive({ type: 'audio', data: silence, sampleRate: 16000 });
    f.upstream.receive({ serverContent: { inputTranscription: { text: 'haan ' } } });
  }
  await tick();
  assert.equal(f.client.sent.some((e) => e.type === 'closed'), false);
  for (let i = 0; i < 4; i += 1) { await delay(30); f.client.receive({ type: 'audio', data: silence, sampleRate: 16000 }); }
  await tick(); await f.session.close();
  assert.ok(f.client.sent.some((e) => e.type === 'closed' && e.reason === 'idle'));
});

test('a short audio burst is dropped without ending the session', async () => {
  const f = fixture(); await ready(f);
  const chunk = Buffer.alloc(16000).toString('base64');
  for (let i = 0; i < 6; i += 1) f.client.receive({ type: 'audio', data: chunk, sampleRate: 16000 });
  await tick();
  assert.ok(f.upstream.sent.filter((e) => e.realtimeInput).length <= 4);
  assert.equal(f.client.sent.some((e) => e.code === 'LIVE_INPUT_TOO_FAST'), false);
  assert.equal(f.done, 0);
  f.client.receive({ type: 'stop_reply' });
  await f.session.close();
});

test('sustained fast audio cannot flood upstream and ends the session', async () => {
  const f = fixture(); await ready(f);
  const chunk = Buffer.alloc(16000).toString('base64');
  for (let i = 0; i < 24; i += 1) f.client.receive({ type: 'audio', data: chunk, sampleRate: 16000 });
  await tick(); await f.session.close();
  assert.ok(f.upstream.sent.filter((e) => e.realtimeInput).length <= 4);
  assert.ok(f.client.sent.some((e) => e.code === 'LIVE_INPUT_TOO_FAST'));
});

test('a packet burst above the rate is dropped; only a flood ends the session', async () => {
  const f = fixture(); await ready(f);
  const tiny = Buffer.alloc(32).toString('base64');
  for (let i = 0; i < 300; i += 1) f.client.receive({ type: 'audio', data: tiny, sampleRate: 16000 });
  await tick();
  assert.ok(f.upstream.sent.filter((e) => e.realtimeInput).length <= 200);
  assert.equal(f.client.sent.some((e) => e.code === 'LIVE_INPUT_TOO_FAST'), false);
  for (let i = 0; i < 800; i += 1) f.client.receive({ type: 'audio', data: tiny, sampleRate: 16000 });
  await tick(); await f.session.close();
  assert.ok(f.client.sent.some((e) => e.code === 'LIVE_INPUT_TOO_FAST'));
});

test('backpressure closes the session instead of retaining unbounded audio', async () => {
  const f = fixture(); await ready(f);
  f.upstream.bufferedAmount = 1024 * 1024;
  f.client.receive({ type: 'audio', data: audio, sampleRate: 16000 });
  await f.session.close();
  assert.ok(f.client.sent.some((e) => e.code === 'LIVE_CONNECTION_SLOW'));
  assert.equal(f.done, 1);
});

test('failed persistence is reported and does not label an unsaved transcript final', async () => {
  const f = fixture({ onTranscript: () => { throw new Error('database secret details'); } });
  await ready(f);
  f.upstream.receive({ serverContent: { inputTranscription: { text: 'Explain.' }, turnComplete: true } });
  await tick(); await f.session.close();
  assert.ok(f.client.sent.some((e) => e.type === 'error'));
  assert.equal(f.client.sent.filter((e) => e.type === 'transcript' && e.final).length, 0);
  assert.doesNotMatch(JSON.stringify(f.client.sent), /database secret details/);
  assert.equal(f.done, 1);
});

test('Stop during an in-flight progress lookup does not send a stale tool response', async () => {
  let release;
  let calls = 0;
  const f = fixture({ getProgress: () => { calls += 1; return calls === 1 ? new Promise((resolve) => { release = resolve; }) : progress(); } });
  await ready(f);
  f.upstream.receive({ toolCall: { functionCalls: [{ id: 'read-1', name: 'get_progress_summary', args: {} }] } });
  await tick();
  f.client.receive({ type: 'stop' });
  release(progress());
  await f.session.close();
  assert.equal(f.upstream.sent.filter((e) => e.toolResponse).length, 0);
  assert.equal(f.done, 1);
});

test('spoken stop command suppresses acknowledgement audio and permits next question',async()=>{
 const f=fixture();await ready(f);
 try{
 f.upstream.receive({serverContent:{modelTurn:{parts:[{inlineData:{data:audio,mimeType:'audio/pcm;rate=24000'}}]}}});await tick();
 f.upstream.receive({serverContent:{inputTranscription:{text:'Stop.'},outputTranscription:{text:'Okay, let me explain more.'},modelTurn:{parts:[{inlineData:{data:audio,mimeType:'audio/pcm;rate=24000'}}]},turnComplete:true}});await tick();
 assert.ok(f.client.sent.some(e=>e.type==='reply_stopped'));assert.equal(f.client.sent.filter(e=>e.type==='audio').length,1);assert.equal(f.client.readyState,1);
 f.upstream.receive({serverContent:{inputTranscription:{text:'Explain the next step.'},modelTurn:{parts:[{inlineData:{data:audio,mimeType:'audio/pcm;rate=24000'}}]},turnComplete:true}});await tick();
 assert.ok(f.client.sent.some(e=>e.type==='reply_resumed'));assert.equal(f.client.sent.filter(e=>e.type==='audio').length,2);
 }finally{await f.session.close()}
})
test('manual stop reply keeps socket open and drops queued provider audio',async()=>{
 const f=fixture();await ready(f);
 try{
 f.client.receive({type:'stop_reply'});await tick();
 assert.ok(f.client.sent.some(e=>e.type==='reply_stopped'));
 f.upstream.receive({serverContent:{modelTurn:{parts:[{inlineData:{data:audio,mimeType:'audio/pcm;rate=24000'}}]},turnComplete:true}});await tick();
 assert.equal(f.client.sent.filter(e=>e.type==='audio').length,0);
 f.client.receive({type:'text',text:'Explain the next step.'});await tick();
 assert.ok(f.client.sent.some(e=>e.type==='reply_resumed'));assert.equal(f.client.readyState,1);
 }finally{await f.session.close()}
})

test('malformed circular arrangement triggers validated seating diagram instead of refusal',async()=>{
 const question={"stem":"Who sits on the chair numbered 4 at the end of Turn 3?","context":"A round table has seven chairs around it. The chairs are numbered 1 through 7 in a clockwise direction. Four friends, Aslam, Bashir, Chhavi, and Davies, sit on four of the chairs. In the starting position, Aslam and Chhavi are sitting next to each other, while for Bashir as well as Davies, there are empty chairs on either side of the chairs that are sitting on. The friends take turns moving either clockwise or counter clockwise from their chair. The friend who has to move in a turn occupies the first empty chair in whichever direction (s)he chooses to move. Aslam moves first (Turn 1), followed by Bashir, Chhavi, and Davies (Turns 2, 3, and 4, respectively). Then Aslam moves again followed by Bashir, and Chhavi (Turns 5, 6, and 7, respectively). The following information is known.\n\n1. The four friends occupy adjacent chairs only at the end of Turn 2 and Turn\n\n6. 2. Davies occupies Chair 2 after Turn 1 and Chair 4 after Turn 5, and Chhavi occupies Chair 7 after Turn 2","mode":"explain","reference_status":"reviewed"}
 const f=fixture({visualQuestion:question});await ready(f);
 try{
   f.upstream.receive({serverContent:{inputTranscription:{text:'Get me the diagram.'}}});await tick();
   f.upstream.receive({toolCall:{functionCalls:[{id:'bad-circle',name:'show_visual',args:{type:'arrangement',layout:'circle'}}]}});await tick();
   const cue=f.client.sent.find(e=>e.type==='guided_cue'&&e.visual?.type==='arrangement')
   assert.equal(cue?.visual.layout,'circle')
   assert.deepEqual(cue.visual.items.map(x=>x.label),['Aslam','Davies','Bashir','Empty','Empty','Chhavi','Empty'])
   assert.equal(f.upstream.sent.at(-1).toolResponse.functionResponses[0].response.displayed,true)
   f.upstream.receive({serverContent:{modelTurn:{parts:[{inlineData:{data:audio,mimeType:'audio/pcm;rate=24000'}}]},turnComplete:true}});await tick()
   assert.equal(f.client.sent.filter(e=>e.type==='guided_cue'&&e.visual?.type==='arrangement').length,1)
 }finally{await f.session.close()}
})

test('show_visual type "stored" puts the question\'s stored diagram on the board without its data',async()=>{
 const triangle={type:'geometry',points:[{id:'A',x:0,y:0},{id:'B',x:4,y:0},{id:'C',x:0,y:3}],segments:[{from:'A',to:'B',label:'4 cm'},{from:'B',to:'C'},{from:'C',to:'A',label:'3 cm'}],caption:'Triangle ABC'}
 const f=fixture({visualQuestion:{id:'q-stored',stem:'In a right triangle ABC, AB = 4 cm and AC = 3 cm. Find BC.',mode:'explain',cachedVisual:triangle}});await ready(f);
 try{
   f.upstream.receive({toolCall:{functionCalls:[{id:'stored-1',name:'show_visual',args:{type:'stored'}}]}});await tick();
   const cue=f.client.sent.find(e=>e.type==='guided_cue'&&e.visual?.type==='geometry')
   assert.equal(cue?.visual.caption,'Triangle ABC')
   assert.equal(f.upstream.sent.at(-1).toolResponse.functionResponses[0].response.displayed,true)
 }finally{await f.session.close()}
 const g=fixture({visualQuestion:{id:'q-none',stem:'Find x.',mode:'explain'}});await ready(g);
 try{
   g.upstream.receive({toolCall:{functionCalls:[{id:'stored-2',name:'show_visual',args:{type:'stored'}}]}});await tick();
   assert.ok(g.upstream.sent.at(-1).toolResponse.functionResponses[0].response.error)
 }finally{await g.session.close()}
})

test('real-time microphone audio is accepted while the server clock stands still (Cloudflare)', async () => {
  // Workers move Date.now() only on I/O: with Cly quiet it stood still and voice ended as "too fast".
  const realNow = Date.now; const frozen = realNow(); Date.now = () => frozen
  try {
    const f = fixture(); await ready(f);
    const chunk = Buffer.alloc(3200, 1).toString('base64') // 100 ms of 16 kHz audio
    for (let i = 0; i < 40; i += 1) { f.client.receive({ type: 'audio', data: chunk, sampleRate: 16000 }); await delay(100) }
    await tick()
    assert.equal(f.client.sent.some((e) => e.code === 'LIVE_INPUT_TOO_FAST'), false)
    assert.ok(f.upstream.sent.filter((e) => e.realtimeInput?.audio).length >= 38)
    await f.session.close()
  } finally { Date.now = realNow }
});

test('the spoken count sent with captions leaves out the diagram text saved beside them', async () => {
  const f = fixture({ visuals: true }); await ready(f);
  f.upstream.receive({ serverContent: { outputTranscription: { text: 'Look at the triangle. ' } } });
  await tick();
  const t = f.client.sent.filter((e) => e.type === 'transcript' && e.role === 'ASSISTANT' && e.final === false).at(-1);
  assert.equal(t.spoken, 'Look at the triangle. '.length);
  await f.session.close();
});

test('spoken no-diagram follow-up hides once, blocks late visual tools, but still delivers equations and speech',async()=>{
 const triangle={type:'geometry',points:[{id:'A',x:0,y:0},{id:'B',x:4,y:0},{id:'C',x:0,y:3}],segments:[{from:'A',to:'B'},{from:'B',to:'C'},{from:'A',to:'C'}]}
 const f=fixture({visualQuestion:{id:'q-hide',stem:'Triangle ABC',mode:'explain'}});await ready(f)
 try {
  f.upstream.receive({toolCall:{functionCalls:[{id:'first-fig',name:'show_visual',args:triangle}]}})
  await tick()
  f.upstream.receive({serverContent:{outputTranscription:{text:'Side AB.'},turnComplete:true}})
  await tick();await tick()
  const before=f.client.sent.filter(e=>e.type==='guided_cue').length
  assert.ok(before>0)
  f.upstream.receive({serverContent:{inputTranscription:{text:'diagram ke '}}})
  f.upstream.receive({serverContent:{inputTranscription:{text:'bina samjhao'}}})
  await tick()
  f.upstream.receive({toolCall:{functionCalls:[{id:'late-point',name:'point_at',args:{segments:['AB']}},{id:'late-fig',name:'show_visual',args:triangle},{id:'math-no-fig',name:'show_math',args:{latex:'x=4'}}]}})
  f.upstream.receive({serverContent:{outputTranscription:{text:'Side AB is four.'},modelTurn:{parts:[{inlineData:{data:audio,mimeType:'audio/pcm;rate=24000'}}]},turnComplete:true}})
  await tick();await tick()
  assert.equal(f.client.sent.filter(e=>e.type==='board_mode'&&e.mode==='hidden').length,1)
  assert.equal(f.client.sent.filter(e=>e.type==='guided_cue').length,before)
  assert.ok(f.client.sent.some(e=>e.type==='math'&&e.latex==='x=4'))
  assert.ok(f.client.sent.some(e=>e.type==='audio'))
  const responses=f.upstream.sent.filter(e=>e.toolResponse).flatMap(e=>e.toolResponse.functionResponses)
  assert.equal(responses.find(e=>e.id==='late-point').response.highlighted,false)
  assert.equal(responses.find(e=>e.id==='late-fig').response.displayed,false)
  f.client.receive({type:'text',text:'diagram dikhao'})
  await tick();await tick()
  assert.ok(f.client.sent.some(e=>e.type==='board_mode'&&e.mode==='guided'))
  f.upstream.receive({toolCall:{functionCalls:[{id:'new-fig',name:'show_visual',args:triangle}]}})
  await tick()
  assert.ok(f.client.sent.some(e=>e.type==='guided_cue'&&e.id==='new-fig'))
 } finally {await f.session.close()}
})
