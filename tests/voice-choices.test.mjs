import test from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_VOICE, VOICES, loadConfig, publicConfig } from '../server/config.mjs'
import { LEARNING_VOICES, buildLearningProfile, validateLearningPreferencesPatch } from '../server/learner-memory.mjs'

test('Achernar is the default for every teaching style', () => {
  assert.equal(DEFAULT_VOICE, 'Achernar')
  assert.deepEqual(VOICES, ['Achernar','Charon','Kore'])
  assert.deepEqual(LEARNING_VOICES, VOICES)
  for (const style of ['soft','moderate','strict']) {
    const config = loadConfig({ CLY_PROVIDER: 'mock', CLY_TEACHING_STYLE: style })
    assert.equal(config.voiceName, 'Achernar')
    assert.equal(config.teachingStyle, style)
    assert.deepEqual(publicConfig(config).voices, VOICES)
  }
})
test('only three supported choices, with safe legacy preference migration', () => {
  for (const voice of VOICES) assert.equal(validateLearningPreferencesPatch({preferences:{voice}}).preferences.voice,voice)
  for (const voice of ['Puck','Aoede','Fenrir','Zephyr']) {
    assert.throws(()=>validateLearningPreferencesPatch({preferences:{voice}}))
    const profile = buildLearningProfile({preferences:{voice,language:'hi',pace:'slow'}})
    assert.equal(profile.preferences.voice,'auto')
    assert.equal(profile.preferences.language,'hi')
    assert.equal(profile.preferences.pace,'slow')
  }
  assert.equal(buildLearningProfile({preferences:{voice:'Kore'}}).preferences.voice,'Kore')
})
