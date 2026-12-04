import test from 'node:test'
import assert from 'node:assert/strict'
import {normalizePointAt,inferCaptionFocus} from '../server/board.mjs'
import {isStopCommand} from '../server/voice-controls.mjs'
const circle={type:'arrangement',layout:'circle',items:['1 (Empty)','2 (Empty)','3 (Chhavi)','4 (Davies)','5 (Bashir)','6 (Empty)','7 (Aslam)'].map(label=>({label}))}
test('seat numbers and occupant labels resolve to actual visual elements',()=>{
 assert.deepEqual(normalizePointAt({labels:['Chair five','Davies']},circle),{items:[3,4]})
 assert.deepEqual(inferCaptionFocus(circle,'Chair five is occupied by Bashir.'),{items:[4]})
 assert.deepEqual(inferCaptionFocus(circle,'four has Davies.','Now Chair '),{items:[3]})
 assert.deepEqual(inferCaptionFocus(circle,'कुर्सी पाँच पर बशीर है।'),{items:[4]})
 assert.equal(inferCaptionFocus(circle,'The answer is five.'),null)
})
test('geometry caption inference matches only known parts',()=>{
 const g={type:'geometry',points:[{id:'P'},{id:'Q'},{id:'R'}],segments:[{from:'P',to:'Q'}],circles:[]}
 assert.deepEqual(inferCaptionFocus(g,'Focus on line PQ.'),{segments:[0]})
 assert.deepEqual(inferCaptionFocus(g,'Look at vertex R.'),{points:['R']})
 assert.equal(inferCaptionFocus(g,'Look at line XY.'),null)
})
test('recognize exact stop controls without intercepting ordinary academic phrases',()=>{
 for(const s of ['Stop.','Stop stop','Please stop','Wait','Ruk jao','Bas karo','रुक जाओ।','बस','स्टॉप'])assert.equal(isStopCommand(s),true,s)
 for(const s of ['How does the train stop?','Stop at the second step and explain why','What is the stopping distance?','बस का किराया','five','No'])assert.equal(isStopCommand(s),false,s)
})
