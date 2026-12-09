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

import { AVATAR_IMAGES } from '../src/components/ai-companion/avatar-images.ts'
import { warpPortrait, mouthGeometry, mouthRegion, cubicWeights, PHOTO_LANDMARKS, MAX_OPENING } from '../src/components/ai-companion/portrait-warp.ts'

test('the bundled avatar portraits are unchanged 168px WebPs',()=>{
 for(const v of ['female','kore','charon']){const bytes=Buffer.from(AVATAR_IMAGES[v].split(',')[1],'base64');assert.equal(bytes.toString('ascii',0,4),'RIFF');assert.equal(bytes.toString('ascii',8,12),'WEBP');assert.equal(bytes.readUInt16LE(26)&0x3fff,168);assert.equal(bytes.readUInt16LE(28)&0x3fff,168)}
})

// Shapes the acoustic estimator and phoneme timeline produce.
const SHAPES={a:phoneShape('a'),i:phoneShape('i'),u:phoneShape('u'),s:phoneShape('s'),k:phoneShape('k'),f:phoneShape('f'),m:phoneShape('m')}
// A synthetic portrait: flat skin with a band of lip colour across the lip seam.
const SKIN=[214,160,140],LIP=[176,96,104]
function portrait(size,landmark){
 const data=new Uint8ClampedArray(size*size*4),cx=landmark.x*size,seam=landmark.y*size,half=landmark.w*size,v=(landmark.h??landmark.w)*size
 for(let y=0;y<size;y++)for(let x=0;x<size;x++){const lip=Math.abs(x+.5-cx)<half&&Math.abs(y+.5-seam)<v*.45,c=lip?LIP:SKIN,i=(y*size+x)*4;data[i]=c[0];data[i+1]=c[1];data[i+2]=c[2];data[i+3]=255}
 return data
}
const brightness=(d,size,x,y)=>{const i=(Math.round(y)*size+Math.round(x))*4;return (d[i]+d[i+1]+d[i+2])/3}
const lipBrightness=(LIP[0]+LIP[1]+LIP[2])/3

test('avatar lips are exactly the original at rest and during bilabial closure',()=>{
 for(const landmark of Object.values(PHOTO_LANDMARKS)){
  const src=portrait(168,landmark),out=new Uint8ClampedArray(src.length)
  warpPortrait(src,out,168,168,landmark,REST_SHAPE);assert.deepEqual(out,src)
  warpPortrait(src,out,168,168,landmark,SHAPES.m);assert.deepEqual(out,src)
 }
})

test('an open mouth shows a drawn interior instead of stretched lip texture',()=>{
 for(const [name,landmark] of Object.entries(PHOTO_LANDMARKS)){
  const size=336,src=portrait(size,landmark),out=new Uint8ClampedArray(src.length)
  warpPortrait(src,out,size,size,landmark,SHAPES.a)
  const cx=landmark.x*size,seam=landmark.y*size,v=(landmark.h??landmark.w)*size
  let darkest=255,at=seam;for(let y=seam-v*.3;y<=seam+v*.3;y++){const b=brightness(out,size,cx,y);if(b<darkest){darkest=b;at=y}}
  assert.ok(darkest<lipBrightness*.6,`${name} cavity too bright: ${darkest}`)
  // Warm, not flat black: red stays above blue in the cavity.
  const i=(Math.round(at)*size+Math.round(cx))*4;assert.ok(out[i]>out[i+2],name)
 }
})

test('Charon keeps his own drawn teeth: no extra teeth are painted',()=>{
 const size=336,shape={jaw:1,spread:.4,round:0,teeth:1}
 const gapPeak=landmark=>{
  const src=portrait(size,landmark),out=new Uint8ClampedArray(src.length);warpPortrait(src,out,size,size,landmark,shape)
  const cx=landmark.x*size,seam=landmark.y*size,v=(landmark.h??landmark.w)*size;let peak=0
  for(let y=seam-v*.35;y<=seam+v*.1;y++)peak=Math.max(peak,brightness(out,size,cx,y))
  return peak
 }
 assert.equal(PHOTO_LANDMARKS.charon.teeth,0)
 // With painted teeth the top of the gap turns ivory; Charon's stays a dark cavity under his own teeth.
 assert.ok(gapPeak({...PHOTO_LANDMARKS.charon,teeth:1})>gapPeak(PHOTO_LANDMARKS.charon)+30)
 assert.ok(gapPeak(PHOTO_LANDMARKS.charon)<=lipBrightness+1)
})

test('a barely parted mouth fades from the lip seam, never a hard dark line',()=>{
 for(const [name,landmark] of Object.entries(PHOTO_LANDMARKS)){
  const size=336,src=portrait(size,landmark)
  const cx=landmark.x*size,seam=landmark.y*size,v=(landmark.h??landmark.w)*size
  const darkest=jaw=>{const out=new Uint8ClampedArray(src.length);warpPortrait(src,out,size,size,landmark,{jaw,spread:.3,round:0,teeth:0});let m=255;for(let y=seam-v*.5;y<=seam+v*.5;y++)m=Math.min(m,brightness(out,size,cx,y));return m}
  assert.ok(darkest(.2)>lipBrightness*.85,name)
  let previous=darkest(.1)
  for(let jaw=.15;jaw<=.6;jaw+=.05){const now=darkest(jaw);assert.ok(previous-now<35,`${name} jump at jaw ${jaw.toFixed(2)}`);previous=now}
 }
})

test('mouth shape follows the sound: rounded is narrower, open vowels are taller',()=>{
 const half=20
 assert.ok(mouthGeometry(SHAPES.u,half).width<mouthGeometry(SHAPES.i,half).width)
 assert.ok(mouthGeometry(SHAPES.a,half).open>mouthGeometry(SHAPES.s,half).open)
 for(const s of Object.values(SHAPES)){const g=mouthGeometry(s,half,12);assert.ok(g.open<=12*MAX_OPENING+1e-9);assert.ok(g.teeth>=0&&g.teeth<=1)}
 assert.equal(mouthGeometry(REST_SHAPE,half).open,0)
})

test('only the returned dirty region changes, so the canvas can redraw just the mouth',()=>{
 for(const [name,landmark] of Object.entries(PHOTO_LANDMARKS))for(const shape of Object.values(SHAPES)){
  const size=168,src=portrait(size,landmark),out=new Uint8ClampedArray(src.length)
  const r=warpPortrait(src,out,size,size,landmark,shape)
  assert.deepEqual(r,mouthRegion(size,size,landmark),name)
  assert.ok(r.x>=0&&r.y>=0&&r.x+r.width<=size&&r.y+r.height<=size)
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){if(x>=r.x&&x<r.x+r.width&&y>=r.y&&y<r.y+r.height)continue;const i=(y*size+x)*4;if(out[i]!==src[i]||out[i+1]!==src[i+1]||out[i+2]!==src[i+2]||out[i+3]!==src[i+3])assert.fail(`${name} changed pixel outside region at ${x},${y}`)}
 }
})

test('bounded cubic interpolation weights sum to one',()=>{
 for(const t of [0,.1,.25,.5,.75,.99,1])assert.ok(Math.abs(cubicWeights(t).reduce((a,b)=>a+b,0)-1)<1e-10)
})
