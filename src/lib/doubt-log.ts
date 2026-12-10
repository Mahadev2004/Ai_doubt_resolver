import type { ConversationResult, PastConversation, Question } from './cly-api'
export type DoubtLogSession = { question: Question; chat: PastConversation; messages: ConversationResult['messages'] }
export type DoubtLogEntry = { question: Question; chat: PastConversation }
export const questionTopic = (q: Question) => q.topic.trim() || 'Uncategorized'
export const doubtTopics = (questions: readonly Question[]) => [...new Set(questions.map(questionTopic))].sort((a,b)=>a.localeCompare(b))
export const questionsForTopic = (questions: readonly Question[], topic: string) => questions.filter(q=>questionTopic(q)===topic)
export const sortEntries = (rows: readonly DoubtLogEntry[]) => rows.slice().sort((a,b)=>b.chat.updatedAt.localeCompare(a.chat.updatedAt))
export function orderedSessions(sessions: readonly DoubtLogSession[]) {
  return sessions.filter(s=>s.messages.some(m=>m.role==='USER')).slice().sort((a,b)=>questionTopic(a.question).localeCompare(questionTopic(b.question))||a.chat.createdAt.localeCompare(b.chat.createdAt))
}
export function validateLogConversation(entry:DoubtLogEntry, result:ConversationResult):DoubtLogSession {
  if(result.conversation.id!==entry.chat.id || result.conversation.questionId!==entry.question.id) throw new Error('Saved conversation no longer matches its question.')
  return { ...entry, messages:result.messages }
}
export function logMessageLabel(m:ConversationResult['messages'][number]) {
  return m.role==='USER'?'Your doubt':m.mode==='SUMMARY'?'Progress summary':'Cly explanation / revision notes'
}
