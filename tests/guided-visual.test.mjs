import test from 'node:test'
import assert from 'node:assert/strict'
import { GuidedTimeline } from '../src/audio/guided-timeline.ts'
import { visualTracker, visualTargetIds } from '../server/visuals.mjs'

test('guided cue waits for actual scheduled audio instead of websocket arrival',()=>{
 const events=[];const t=new GuidedTimeline(e=>events.push(e))
 t.enqueue({id:'one',visual:{type:'steps'}},0,0)
 t.audio({duration:3},0)
 t.enqueue({id:'two',visual:{type:'steps'}},0,3)
 t.audio({duration:2},3)
 t.tick(2.9);assert.equal(events.filter(e=>e.type==='guided_active').at(-1).id,'one')
 t.tick(3);assert.equal(events.filter(e=>e.type==='guided_active').at(-1).id,'two')
 t.complete(5);t.tick(4);assert.notEqual(events.at(-1).type,'guided_finished')
 t.tick(5);assert.equal(events.at(-1).type,'guided_finished')
})
test('barge-in discards unheard future focus',()=>{
 const events=[];const t=new GuidedTimeline(e=>events.push(e))
 t.enqueue({id:'one',visual:{}},0,0);t.audio({duration:3},0)
 t.enqueue({id:'two',visual:{}},0,3);t.audio({duration:2},3)
 t.interrupt(1);t.tick(9);assert.equal(t.steps.length,1);assert.equal(t.steps[0].buffers.length,0)
 assert.equal(events.filter(e=>e.type==='guided_active').at(-1).id,'one')
})
test('generic visual focus validates ids and progressively reveals only known parts',()=>{
 const t=visualTracker()
 const q={stem:'x',mode:'explain'}
 const v=t.check({type:'table',columns:['A','B'],rows:[['given','5']],hide:['cell:0:1']},q).visual
 assert.deepEqual(visualTargetIds(v),['cell:0:0','cell:0:1'])
 assert.deepEqual(v.hiddenTargets,['cell:0:1'])
 assert.equal(t.check({type:'focus',targets:['cell:9:9']},q).reason,'unknown_focus_target')
 const f=t.check({type:'focus',targets:['cell:0:1']},q).visual
 assert.deepEqual(f.focusTargets,['cell:0:1']);assert.deepEqual(f.hiddenTargets,[])
 assert.deepEqual(f.rows,v.rows)
})

test('a spoken follow-up without a new cue retains the existing teaching board',()=>{const events=[];const t=new GuidedTimeline(e=>events.push(e));t.enqueue({id:'board',visual:{type:'geometry'}},0,0);t.audio({duration:1},0);t.complete(1);t.tick(1);t.audio({duration:1},2);assert.equal(t.steps.length,1);assert.equal(t.steps[0].id,'board');assert.equal(events.filter(e=>e.type==='guided_reset').length,0)})

test('caption focus can still advance during a full response and follow an explicit cue',()=>{
 const events=[];const t=new GuidedTimeline(e=>events.push(e))
 t.enqueue({id:'base',visual:{type:'geometry'}},0,0);t.audio({duration:3},0)
 t.enqueue({id:'explicit',visual:{type:'geometry',focusTargets:['line:C:M']}},0,3);t.audio({duration:4},3)
 t.enqueue({id:'caption',visual:{type:'geometry',focusTargets:['line:C:N']},captionAligned:true},1,7)
 t.tick(6.19);assert.equal(events.filter(e=>e.type==='guided_active').at(-1).id,'explicit')
 t.tick(6.2);assert.equal(events.filter(e=>e.type==='guided_active').at(-1).id,'caption')
 t.complete(7);t.tick(7)
 t.enqueue({id:'equation',equation:{latex:'x=4'}},7,7)
 assert.equal(t.steps[0].visual.type,'geometry')
})
test('late final cue is not stranded when no further PCM arrives',()=>{
 const events=[];const t=new GuidedTimeline(e=>events.push(e))
 t.enqueue({id:'first',visual:{}},0,0);t.audio({duration:2},0)
 t.enqueue({id:'last',visual:{}},1,2);t.complete(2);t.tick(2)
 assert.equal(events.filter(e=>e.type==='guided_active').at(-1).id,'last')
})
