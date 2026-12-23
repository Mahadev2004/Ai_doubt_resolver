/** How Cly uses the small pictures of packages/small-pictures: which questions, and where in a reply. */
import { diagramIntent } from '../src/lib/diagram-intent.mjs'
import { createPictures as create } from '../packages/small-pictures/server/pictures.mjs'
import { isIdentityQuestion } from './conduct.mjs'
import { thingsIn } from './visual-cache.mjs'
import { VISUAL_FENCE, visualFence } from './visuals.mjs'

export { drawPicture } from '../packages/small-pictures/server/pictures.mjs'
export const createPictures = options => create({ ...options, fits: question => thingsIn(question).length > 0 })

/** Whether one of these saved replies already shows small pictures. */
export const showsObjects = texts => texts.some(text => typeof text === 'string' && new RegExp('```' + VISUAL_FENCE + '[^\\n]*\\n\\s*\\{\\s*"type"\\s*:\\s*"objects"').test(text))

/** A text reply with the picture above it, the first time the question is discussed. */
export function withPicture(answer, picture, message, history = []) {
  if (!picture || diagramIntent(message) === 'hide' || isIdentityQuestion(message) || showsObjects([answer, ...history.map(item => item?.contentMarkdown)])) return answer
  return `${visualFence(picture)}\n\n${answer}`
}
