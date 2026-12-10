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

import { estimateSpeechShape, blendSpeechShape, REST_SHAPE } from '../src/audio/speech-shape.ts'
test('acoustic lip sync distinguishes spectral shapes and returns to rest',()=>{
 const low=new Uint8Array(256),high=new Uint8Array(256);low.fill(220,4,16);high.fill(220,90,150)
 const a=estimateSpeechShape(.5,low,24000,512),b=estimateSpeechShape(.5,high,24000,512)
 assert.ok(a.round>b.round);assert.ok(b.teeth>a.teeth);assert.ok(a.jaw>b.jaw)
 assert.deepEqual(estimateSpeechShape(0,high,24000,512),REST_SHAPE)
 const step=blendSpeechShape(REST_SHAPE,a,16);assert.ok(step.jaw>0&&step.jaw<a.jaw)
 assert.ok(blendSpeechShape(a,REST_SHAPE,50).jaw<a.jaw)
})

import { phoneShape, PhoneTimeline } from '../src/audio/phoneme-lip-sync.ts'
test('IPA visemes cover bilabial, rounded, dental and retroflex sounds',()=>{
 assert.equal(phoneShape('m')?.jaw,0);assert.equal(phoneShape('pʰ')?.jaw,0);assert.ok(phoneShape('uː').round>.8);assert.ok(phoneShape('i').spread>.8);assert.ok(phoneShape('ʈʰ').teeth>.4);assert.equal(phoneShape('<pad>'),undefined)
})
test('phoneme timeline ignores stale results and clears on interrupt',()=>{
 const t=new PhoneTimeline();t.add([{time:1,phone:'p'},{time:2,phone:'u'}],1.8);assert.equal(t.at(1),undefined);assert.ok(t.at(2).round>.8);t.clear();assert.equal(t.at(2),undefined)
})
