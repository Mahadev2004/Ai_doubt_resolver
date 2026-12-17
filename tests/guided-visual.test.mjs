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

test('equations stay pinned on the board after later steps and across a follow-up on the same diagram',async()=>{
 const { pinnedEquations } = await import('../src/components/ai-companion/ClyGuidedStage.tsx')
 const events=[];const t=new GuidedTimeline(e=>events.push(e))
 const eq=(id,latex)=>({id,latex})
 t.enqueue({id:'fig',visual:{type:'bar_chart'}},0,0);t.audio({duration:1},0)
 t.enqueue({id:'e1',equation:eq('e1','A = 1/6')},0,1);t.audio({duration:1},1)
 t.enqueue({id:'lit',visual:{type:'bar_chart',focusTargets:['bar:0']}},0,2);t.audio({duration:1},2)
 t.tick(2.5)
 // The highlight step has no equation of its own; the earlier one is still pinned.
 assert.deepEqual(pinnedEquations(t.steps,t.active).map(e=>e.latex),['A = 1/6'])
 t.complete(3);t.tick(3)
 // A follow-up on the same board carries the equation; a new diagram does not.
 t.enqueue({id:'e2',equation:eq('e2','B = 1/3')},3,3);t.audio({duration:1},3);t.tick(3.1)
 assert.deepEqual(pinnedEquations(t.steps,t.active).map(e=>e.latex),['A = 1/6','B = 1/3'])
 t.complete(4);t.tick(4)
 t.enqueue({id:'new',visual:{type:'venn'}},4,4);t.tick(4.1)
 assert.deepEqual(pinnedEquations(t.steps,t.active),[])
})
