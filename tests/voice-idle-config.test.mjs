import test from 'node:test'
import assert from 'node:assert/strict'
import { loadConfig } from '../server/config.mjs'

const base = { CLY_PROVIDER: 'mock', CLY_DB_PATH: ':memory:' }

test('CLY_VOICE_IDLE_SECONDS defaults to 90 s, 0 turns it off and short values become 30 s', () => {
  assert.equal(loadConfig({ ...base }).voiceIdleMs, 90_000)
  assert.equal(loadConfig({ ...base, CLY_VOICE_IDLE_SECONDS: '0' }).voiceIdleMs, null)
  assert.equal(loadConfig({ ...base, CLY_VOICE_IDLE_SECONDS: '10' }).voiceIdleMs, 30_000)
  assert.equal(loadConfig({ ...base, CLY_VOICE_IDLE_SECONDS: '300' }).voiceIdleMs, 300_000)
  assert.throws(() => loadConfig({ ...base, CLY_VOICE_IDLE_SECONDS: '7200' }))
})

