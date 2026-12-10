import test from 'node:test'
import assert from 'node:assert/strict'
import { doubtTopics, questionsForTopic, sortEntries, orderedSessions, validateLogConversation, logMessageLabel } from '../src/lib/doubt-log.ts'
const q=(id,topic)=>({id,topic,stem:'Question'})
const a=q('a','Algebra'), b=q('b','Geometry')
const chat=(id,questionId,createdAt)=>({id,questionId,createdAt,updatedAt:createdAt,preview:'doubt',messageCount:2})
const older={question:a,chat:chat('c1','a','2026-01-01T00:00:00Z')}
const newer={question:a,chat:chat('c2','a','2026-01-02T00:00:00Z')}
test('topic filtering uses question metadata and histories are newest first',()=>{
 assert.deepEqual(doubtTopics([b,a,a,q('c','  ')]),['Algebra','Geometry','Uncategorized'])
 assert.deepEqual(questionsForTopic([a,b],'Geometry'),[b])
 assert.deepEqual(sortEntries([older,newer]),[newer,older])
})
test('validate conversation scope and omit sessions without a learner doubt',()=>{
 const user={id:'u',role:'USER',mode:'VOICE',contentMarkdown:'Why?',createdAt:older.chat.createdAt}
 const reply={id:'r',role:'ASSISTANT',mode:'VOICE',contentMarkdown:'Explanation',createdAt:older.chat.createdAt,interrupted:true}
 const session=validateLogConversation(older,{conversation:{id:'c1',questionId:'a'},messages:[user,reply]})
 assert.throws(()=>validateLogConversation(older,{conversation:{id:'c1',questionId:'b'},messages:[]}))
 assert.throws(()=>validateLogConversation(older,{conversation:{id:'c2',questionId:'a'},messages:[]}))
 assert.deepEqual(orderedSessions([{...newer,messages:[reply]},session]),[session])
 assert.equal(logMessageLabel(user),'Your doubt')
 assert.equal(logMessageLabel(reply),'Cly explanation / revision notes')
})
