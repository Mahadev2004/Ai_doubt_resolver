import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { OBJECT_ICONS, normalizeObjects } from '../server/icons.mjs'
import { createPictures, drawPicture, readPicture } from '../server/pictures.mjs'
import { thingsIn } from '../server/things.mjs'

const question = { section: 'QA', stem: 'Arun and Varun, working alone, finish a task in 24 and 21 days. They charge Rs 2,160 and Rs 2,400 a day.' }
const reply = value => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ items: value }) }] } }] }))

test('money under a label about time is never shown', () => {
  assert.equal(readPicture([{ icon: 'person', label: 'Arun working days', each: '₹2160' }], question), null)
  assert.deepEqual(readPicture([{ icon: 'person', label: 'Arun alone', count: '24 days', each: 'Rs 2160 a day' }], question).items, [{ icon: 'person', label: 'Arun alone', count: '24 days', each: '₹2160 a day' }])
  assert.equal(readPicture([{ icon: 'person', label: 'Arun daily charge', each: '₹2160' }], question).items.length, 1)
})

test('a server without Cly draws a question once and keeps it', async () => {
  const kept = new Map()
  const store = { getCachedVisual: key => kept.get(key), saveCachedVisual: (key, value) => kept.set(key, value) }
  let calls = 0
  const draw = (config, asked) => drawPicture(config, asked, { fetchImpl: async () => reply(calls++ ? [{ note: 1, why: '', verdict: 'right' }] : [{ icon: 'person', label: 'Arun alone', count: '24 days' }]) })
  const options = { config: { provider: 'gemini', apiKey: 'k', textModel: 'm' }, store, draw }
  assert.equal((await createPictures(options)(question)).items[0].count, '24 days')
  assert.equal((await createPictures(options)(question)).items[0].count, '24 days')
  assert.equal(calls, 2)
  assert.equal(await createPictures(options)({ section: 'VARC', stem: 'The students read a book.' }), null)
})

test('every icon a question can get has a drawing', () => {
  const ui = readFileSync(new URL('../ui/SmallPictures.tsx', import.meta.url), 'utf8')
  for (const icon of OBJECT_ICONS.filter(name => name !== 'thing')) assert.match(ui, new RegExp(`\\b${icon}: [A-Z]|name === '${icon}'`))
  assert.deepEqual(thingsIn(question).filter(icon => !OBJECT_ICONS.includes(icon)), [])
  assert.throws(() => normalizeObjects({ items: [{ icon: 'chair', label: 'Chairs' }] }))
})
