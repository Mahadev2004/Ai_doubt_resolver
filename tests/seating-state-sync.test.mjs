import test from 'node:test'
import assert from 'node:assert/strict'
import {stateMention as seatingTurnMention,reviewedState,reconcileReviewed as reconcileSeatingVisual} from '../server/reviewed-visuals.mjs'
const verifiedSeatingState=(q,turn)=>reviewedState(q,turn,'')
import {isUncertainForeignCaption} from '../server/voice-controls.mjs'
import {readFileSync} from 'node:fs'
const bank=JSON.parse(readFileSync(new URL('./fixtures/reviewed-questions.json',import.meta.url)))
const q=(Array.isArray(bank)?bank:bank.questions).find(q=>q.display_number===37)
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
