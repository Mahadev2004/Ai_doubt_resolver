import test from 'node:test'
import assert from 'node:assert/strict'
import { coordinateDiagramFallback, requestsDiagram } from '../server/visuals.mjs'
const questions=[
 {stem:'Consecutive vertices of parallelogram PQRS are P(−3,−2), Q(1,−5) and R(9,1). Its diagonal QS crosses the x-axis at (a,0). Find a.'},
 {stem:'The (x, y) coordinates of vertices P, Q and R of a parallelogram PQRS are (-3, -2), (1, -5) and (9, 1), respectively. If the diagonal SQ intersects the x-axis at (a, 0), then the value of a is'}
]
test('both practice-set variants get a validated diagram for multilingual requests',()=>{
 for(const q of questions)for(const request of ['Is there any diagram for this?','mujhe diagram ke saath samjhao','मुझे डायग्राम के साथ समझाओ']){
  const v=coordinateDiagramFallback(q,request);assert.equal(v?.type,'geometry');assert.ok(v.points.some(p=>p.id==='A'));assert.ok(v.segments.some(s=>s.from==='Q'&&s.to==='S'));
 }
})
test('no fallback in hint mode, uncertain source, unrelated question or no diagram request',()=>{
 assert.equal(coordinateDiagramFallback({...questions[0],mode:'hint'},'diagram'),null)
 assert.equal(coordinateDiagramFallback({...questions[0],referenceStatus:'needs_review'},'diagram'),null)
 assert.equal(coordinateDiagramFallback({stem:'Find x'},'diagram'),null)
 assert.equal(coordinateDiagramFallback(questions[0],'explain without a diagram'),null)
 assert.equal(requestsDiagram('find x'),false)
})
