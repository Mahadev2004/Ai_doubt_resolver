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

test('stop and observed foreign-caption controls remain narrow',()=>{assert.equal(isStopCommand('Chup'),true);assert.equal(isStopCommand('चुप हो जाओ'),true);assert.equal(isStopCommand('Explain chup in Hindi'),false)})

test('geometry fallback points at bare uppercase side names and named angles',()=>{
 const g={type:'geometry',points:['C','M','Q','N','R'].map(id=>({id})),segments:[{from:'C',to:'M'},{from:'M',to:'Q'},{from:'C',to:'Q'},{from:'C',to:'N'},{from:'N',to:'R'}],circles:[],angles:[{a:'M',vertex:'Q',b:'C',label:'45°'}]}
 assert.deepEqual(inferCaptionFocus(g,'Now CM is 6.'),{segments:[0]})
 assert.deepEqual(inferCaptionFocus(g,'We find CN next.'),{segments:[3]})
 assert.deepEqual(inferCaptionFocus(g,'Angle MQC is 45°.'),{angles:[0]})
 assert.equal(inferCaptionFocus(g,'The unit is cm.'),null)
 assert.deepEqual(normalizePointAt({labels:['MQC']},g),{angles:[0]})
})

test('a numbered step said aloud lights that step, as point_at with step would',()=>{
 const steps={type:'steps',steps:[{title:'Set up',body:'Let the speeds be x and y.'},{title:'Solve',body:'x + y = 10.'}]}
 assert.deepEqual(inferCaptionFocus(steps,'Now step 2.'),normalizePointAt({step:2},steps))
 assert.deepEqual(inferCaptionFocus(steps,'two gives the answer.','In step '),{steps:[1]})
 assert.deepEqual(inferCaptionFocus(steps,'स्टेप 1 में हम मान लेते हैं।'),{steps:[0]})
 assert.equal(inferCaptionFocus(steps,'Step 7 does not exist here.'),null)
 assert.equal(inferCaptionFocus(steps,'Next step do karo.'),null)
})

test('a one-letter set, bar or column lights up when said with its kind, never as a bare letter',()=>{
 const venn={type:'venn',sets:['A','B'],regions:[{value:'12'}]}
 assert.deepEqual(inferCaptionFocus(venn,'Look at set A.'),normalizePointAt({labels:['A']},venn))
 assert.deepEqual(inferCaptionFocus(venn,'Set B has 12 more.'),normalizePointAt({labels:['B']},venn))
 assert.equal(inferCaptionFocus(venn,'A student is in both.'),null)
 const bars={type:'bar_chart',bars:[{label:'P',value:3},{label:'Q',value:5}]}
 assert.deepEqual(inferCaptionFocus(bars,'Now bar Q is the tallest.'),{bars:[1]})
})

test('spoken numbers and units light the side whose label says them in digits', async () => {
 const { spokenDigits } = await import('../server/board.mjs')
 assert.equal(spokenDigits('the eighty-centimetre base'), 'the 80 cm base')
 assert.equal(spokenDigits('one hundred and twenty-six centimetres, sixty degrees'), '126 cm, 60°')
 // The board a voice session drew on the testing site (20 Dec 2026) and what Cly said over it.
 const g={type:'geometry',points:[{id:'A',x:50,y:15},{id:'B',x:10,y:85},{id:'C',x:90,y:85},{id:'D',x:50,y:85}],segments:[{from:'A',to:'B',label:'50 cm'},{from:'A',to:'C',label:'50 cm'},{from:'B',to:'C',label:'80 cm'},{from:'A',to:'D',label:'h₁ = 30 cm',dashed:true}],circles:[]}
 const said='The altitude to the eighty-centimetre base splits it into forty-centimetre halves. Pythagoras then gives a height of thirty centimetres.'
 const lit=[];let prior=''
 // Caption deltas cut words anywhere ("eighty-centime" | "tre base").
 for(const piece of said.match(/.{1,22}/g)){const f=inferCaptionFocus(g,piece,prior);if(f)lit.push(f);prior+=piece}
 assert.deepEqual(lit,[normalizePointAt({segments:[{from:'B',to:'C'}]},g),normalizePointAt({segments:[{from:'A',to:'D'}]},g)])
 assert.equal(inferCaptionFocus(g,'The area is half of eighty times thirty.'),null)
})
