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
 // Captions run ahead of their audio, so the highlight waits CAPTION_LEAD_SECONDS past the queued audio.
 t.audio({duration:2},7)
 t.tick(7.59);assert.equal(events.filter(e=>e.type==='guided_active').at(-1).id,'explicit')
 t.tick(7.6);assert.equal(events.filter(e=>e.type==='guided_active').at(-1).id,'caption')
 t.complete(9);t.tick(9)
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

test('a caption highlight past the last audio of a reply still shows while that audio plays',()=>{
 const events=[];const t=new GuidedTimeline(e=>events.push(e))
 t.enqueue({id:'base',visual:{type:'geometry'}},0,0);t.audio({duration:5},0)
 t.enqueue({id:'last',visual:{type:'geometry',focusTargets:['line:A:B']},captionAligned:true},1,5)
 assert.equal(t.steps[1].start,5.6)
 t.complete(5);assert.equal(t.steps[1].start,4.7)
 t.tick(4.7);assert.equal(events.filter(e=>e.type==='guided_active').at(-1).id,'last')
})

test('a caption highlight is placed where its words are in the reply audio, not when its caption arrived',()=>{
 const events=[];const t=new GuidedTimeline(e=>events.push(e))
 const lit=()=>events.filter(e=>e.type==='guided_active').at(-1).id
 t.enqueue({id:'base',visual:{type:'geometry'}},0,0)
 // Gemini sends a 10 s reply in about a second, caption ahead of audio.
 for(let i=0;i<4;i++)t.audio({duration:1},i)
 t.spoken(120)
 t.enqueue({id:'bc',visual:{type:'geometry',focusTargets:['line:B:C']},captionAligned:true,spoken:100},0.2,4)
 // Until the reply is complete the earlier speech rate (15.5 chars/s) places it: 100/15.5 = 6.45 s.
 t.tick(1);assert.ok(Math.abs(t.steps[1].start-100/15.5)<1e-9)
 for(let i=4;i<10;i++)t.audio({duration:1},i)
 t.spoken(200);t.complete(10)
 // The finished reply says 200 characters in 10 s: its words at 100 are spoken at 5 s.
 assert.equal(t.steps[1].start,5)
 t.tick(4.99);assert.equal(lit(),'base')
 t.tick(5);assert.equal(lit(),'bc')
 // The next reply measures its own audio and caption, and learns 20 chars/s from this one.
 t.tick(10)
 t.audio({duration:2},10)
 t.enqueue({id:'ad',visual:{type:'geometry',focusTargets:['line:A:D']},captionAligned:true,spoken:20},10,12)
 t.tick(10.2);assert.equal(t.steps.at(-1).start,11)
})

test('a late turn_complete does not push caption highlights to the end of the reply',()=>{
 // Testing site, 21 Dec 2026: 45 s of audio arrived within 7 s, turn_complete only as it finished.
 const events=[];const t=new GuidedTimeline(e=>events.push(e))
 t.enqueue({id:'base',visual:{type:'geometry'}},0,0)
 for(let i=0;i<40;i++)t.audio({duration:1},i)
 t.spoken(820)
 t.enqueue({id:'pq',visual:{type:'geometry',focusTargets:['line:P:Q']},captionAligned:true,spoken:400},1,40)
 t.tick(2)
 // 820 chars over 40 s (+1 s caption lead) = 20 chars/s: 400 chars are said at 20 s, not at 40 s.
 assert.ok(Math.abs(t.steps[1].start-400/(820/41))<1e-9)
 t.tick(20.5);assert.equal(events.filter(e=>e.type==='guided_active').at(-1).id,'pq')
})

test('generation_complete gives the reply its own speech rate before its audio has played',()=>{
 const events=[];const t=new GuidedTimeline(e=>events.push(e))
 t.enqueue({id:'base',visual:{type:'geometry'}},0,0)
 for(let i=0;i<60;i++)t.audio({duration:1},i)
 t.spoken(900)
 t.enqueue({id:'ab',visual:{type:'geometry',focusTargets:['line:A:B']},captionAligned:true,spoken:600},1,60)
 t.generated(900)
 // 900 characters over 60 s: 600 are said at 40 s (with the caption-lead estimate it was 40.67 s).
 t.tick(2);assert.equal(t.steps[1].start,40)
 // Nothing to learn from a reply that is already closed.
 t.complete(60);t.tick(60);t.generated(5);assert.equal(t.steps.length,2)
})

test('hiding board cancels pending highlights and ignores visual work without stopping the next guided turn',()=>{
 const events=[];const t=new GuidedTimeline(e=>events.push(e))
 t.enqueue({id:'diagram',visual:{type:'geometry'}},0,0)
 t.audio({duration:5},0)
 t.enqueue({id:'pending',visual:{type:'geometry',focusTargets:['line:A:B']}},1,5)
 t.setBoardHidden(true)
 t.enqueue({id:'late',visual:{type:'geometry'}},2,5)
 t.enqueue({id:'equation',equation:{latex:'x=2'}},2,5)
 t.audio({duration:5},5);t.tick(20);t.complete(20)
 assert.equal(t.steps.length,0)
 assert.deepEqual(events.filter(e=>e.type==='guided_active').map(e=>e.id),['diagram'])
 t.setBoardHidden(false)
 t.enqueue({id:'new',visual:{type:'geometry'}},21,21)
 assert.equal(events.filter(e=>e.type==='guided_active').at(-1).id,'new')
})
