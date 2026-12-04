import test from 'node:test'
import assert from 'node:assert/strict'
import { checkVisual } from '../server/visuals.mjs'
import { reviewedDiagram as seatingDiagramFallback, requestedDiagram as requestedDiagramFallback } from '../server/reviewed-visuals.mjs'
const q={"stem":"Who sits on the chair numbered 4 at the end of Turn 3?","context":"A round table has seven chairs around it. The chairs are numbered 1 through 7 in a clockwise direction. Four friends, Aslam, Bashir, Chhavi, and Davies, sit on four of the chairs. In the starting position, Aslam and Chhavi are sitting next to each other, while for Bashir as well as Davies, there are empty chairs on either side of the chairs that are sitting on. The friends take turns moving either clockwise or counter clockwise from their chair. The friend who has to move in a turn occupies the first empty chair in whichever direction (s)he chooses to move. Aslam moves first (Turn 1), followed by Bashir, Chhavi, and Davies (Turns 2, 3, and 4, respectively). Then Aslam moves again followed by Bashir, and Chhavi (Turns 5, 6, and 7, respectively). The following information is known.\n\n1. The four friends occupy adjacent chairs only at the end of Turn 2 and Turn\n\n6. 2. Davies occupies Chair 2 after Turn 1 and Chair 4 after Turn 5, and Chhavi occupies Chair 7 after Turn 2","mode":"explain","reference_status":"reviewed"}
test('circular fallback is mathematically correct for the reported Q36 and retains all four people',()=>{
 for(const request of ['Get me the diagram.','diagram dikhao','मुझे डायग्राम के साथ समझाओ']){
   const v=requestedDiagramFallback(q,request)
   assert.equal(v?.type,'arrangement');assert.equal(v.layout,'circle')
   assert.deepEqual(v.items.map(x=>x.label),['Aslam','Davies','Bashir','Empty','Empty','Chhavi','Empty'])
 }
 const first=seatingDiagramFallback(q,'starting diagram')
 assert.deepEqual(first.items.map(x=>x.label),['Empty','Davies','Empty','Bashir','Empty','Aslam','Chhavi'])
 const last=seatingDiagramFallback(q,'turn 7 diagram')
 assert.deepEqual(last.items.map(x=>x.label),['Empty','Empty','Chhavi','Davies','Bashir','Empty','Aslam'])
 assert.match(last.caption,/also occupy Chair 1/)
})
test('fallback does not run on different clues, hints or a negative visual request',()=>{
 for(const question of [{...q,mode:'hint'},{...q,context:q.context.replace('Chair 2','Chair 3')},{...q,reference_status:'needs_review'}])assert.equal(requestedDiagramFallback(question,'diagram'),null)
 assert.equal(requestedDiagramFallback(q,'no diagram'),null)
})
test('arrangement diagnostics identify bad fields and repair only bounded JSON arrays',()=>{
 assert.match(checkVisual({type:'arrangement',layout:'circle'},q).reason,/arrangement.items/)
 assert.match(checkVisual({type:'arrangement',layout:'circle',items:[{label:'a'},{label:'b'}],targets:'item:0'},q).reason,/targets/)
 const v=checkVisual({type:'arrangement',layout:'circle',items:'["A","Empty","B"]'},q).visual
 assert.deepEqual(v.items.map(x=>x.label),['A','Empty','B'])
})
