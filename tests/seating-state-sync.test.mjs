import test from 'node:test'
import assert from 'node:assert/strict'
import {seatingTurnMention,verifiedSeatingState,reconcileSeatingVisual} from '../server/visuals.mjs'
import {isUncertainForeignCaption} from '../server/voice-controls.mjs'
const q={"stem":"Which of the chairs are occupied at the end of Turn 6?","context":"A round table has seven chairs around it. The chairs are numbered 1 through 7 in a clockwise direction. Four friends, Aslam, Bashir, Chhavi, and Davies, sit on four of the chairs. In the starting position, Aslam and Chhavi are sitting next to each other, while for Bashir as well as Davies, there are empty chairs on either side of the chairs that are sitting on. The friends take turns moving either clockwise or counter clockwise from their chair. The friend who has to move in a turn occupies the first empty chair in whichever direction (s)he chooses to move. Aslam moves first (Turn 1), followed by Bashir, Chhavi, and Davies (Turns 2, 3, and 4, respectively). Then Aslam moves again followed by Bashir, and Chhavi (Turns 5, 6, and 7, respectively). The following information is known.\n\n1. The four friends occupy adjacent chairs only at the end of Turn 2 and Turn\n\n6. 2. Davies occupies Chair 2 after Turn 1 and Chair 4 after Turn 5, and Chhavi occupies Chair 7 after Turn 2","mode":"explain","reference_status":"reviewed"}
test('verified state corrections and Hindi turn mentions',()=>{
 assert.equal(seatingTurnMention('टर्न छह के आखिर में'),6)
 assert.equal(seatingTurnMention('After Turn five'),5)
 const initial=reconcileSeatingVisual(q,{type:'arrangement',layout:'circle',caption:'Initial Seating Arrangement',items:['Aslam','Chhavi','Empty','Bashir','Empty','Davies','Empty'].map(label=>({label}))})
 assert.deepEqual(initial.items.map(x=>x.label),['Empty','Davies','Empty','Bashir','Empty','Aslam','Chhavi'])
 assert.deepEqual(verifiedSeatingState(q,6).items.map(x=>x.label),['Empty','Empty','Empty','Davies','Bashir','Chhavi','Aslam'])
 assert.equal(verifiedSeatingState({...q,mode:'hint'},6),null)
})
test('only high precision observed foreign caption noise is flagged',()=>{
 assert.equal(isUncertainForeignCaption('Está lleno.'),true)
 assert.equal(isUncertainForeignCaption('¿Hm?'),true)
 assert.equal(isUncertainForeignCaption('Hindi mein samjhao'),false)
 assert.equal(isUncertainForeignCaption('Please explain in Spanish'),false)
})
