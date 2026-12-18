import test from 'node:test'
import assert from 'node:assert/strict'
import { startDictation } from '../src/components/ai-companion/use-dictation.ts'

class Fake { started = false; start() { this.started = true } stop() {} abort() {} }
const result = (transcript, isFinal = true) => ({ isFinal, 0: { transcript } })

test('dictation writes speech after what is already typed, replacing words as they firm up', () => {
  const texts = []; const errors = []; let ended = 0
  const r = startDictation(Fake, 'Question 9: ', { onText: t => texts.push(t), onError: e => errors.push(e), onEnd: () => ended++ })
  assert.equal(r.started, true); assert.equal(r.lang, 'en-IN'); assert.equal(r.interimResults, true)
  r.onresult({ results: [result(' why is', false)] })
  r.onresult({ results: [result(' why is Chandan'), result('  slower?', false)] })
  assert.deepEqual(texts, ['Question 9: why is', 'Question 9: why is Chandan slower?'])
  r.onerror({ error: 'no-speech' }); assert.deepEqual(errors, [])
  r.onerror({ error: 'not-allowed' }); assert.match(errors[0], /microphone access/)
  // A blocked speech service (Brave) marks dictation unavailable, so the button is hidden.
  const unavailable = []
  const blocked = startDictation(Fake, '', { onText() {}, onError: (m, u) => unavailable.push(u), onEnd() {} })
  blocked.onerror({ error: 'network' }); assert.deepEqual(unavailable, [true])
  r.onend(); assert.equal(ended, 1)
  const empty = startDictation(Fake, '   ', { onText: t => texts.push(t), onError() {}, onEnd() {} })
  empty.onresult({ results: [result('hello')] }); assert.equal(texts.at(-1), 'hello')
})
