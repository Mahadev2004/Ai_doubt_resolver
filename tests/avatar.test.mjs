import test from 'node:test'
import assert from 'node:assert/strict'
import { avatarMouthPose, avatarVariant } from '../src/components/ai-companion/avatar-mouth.ts'

test('Cly mouth has three output-driven poses, never a canned loop', () => {
  assert.equal(avatarMouthPose(0, true), 'closed')
  assert.equal(avatarMouthPose(0.03, true), 'closed')
  assert.equal(avatarMouthPose(0.12, true), 'slight')
  assert.equal(avatarMouthPose(0.6, true), 'open')
  assert.equal(avatarMouthPose(1, false), 'closed')
  assert.equal(avatarMouthPose(1, true, true), 'closed')
  assert.equal(avatarMouthPose(NaN, true), 'closed')
})
test('each configured voice has its own approved avatar', () => {
  assert.equal(avatarVariant(), 'female')
  assert.equal(avatarVariant('Achernar'), 'female')
  assert.equal(avatarVariant('Charon'), 'charon')
  assert.equal(avatarVariant('Puck'), 'kore')
})
