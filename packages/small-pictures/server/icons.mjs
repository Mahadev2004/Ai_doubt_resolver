/** Things the panel has a small picture of (ui/SmallPictures.tsx); anything else is drawn as a plain shape. */
export const OBJECT_ICONS = Object.freeze(['chair', 'table', 'person', 'book', 'pen', 'fruit', 'box', 'coin', 'car', 'bus', 'truck', 'train', 'plane', 'boat', 'bike', 'house', 'shop', 'factory', 'machine', 'ticket', 'bottle', 'water', 'clock', 'day', 'shirt', 'phone', 'bag', 'animal', 'tree', 'bank', 'ball', 'trophy', 'letter', 'food', 'thing'])
const ICON_WORDS = { man: 'person', men: 'person', woman: 'person', women: 'person', boy: 'person', girl: 'person', people: 'person', student: 'person', worker: 'person', friend: 'person', customer: 'person', apple: 'fruit', mango: 'fruit', orange: 'fruit', pencil: 'pen', packet: 'box', carton: 'box', rupee: 'coin', money: 'coin', cow: 'animal', horse: 'animal', milk: 'bottle', tap: 'water', pipe: 'water', tank: 'water', store: 'shop', cycle: 'bike', bicycle: 'bike', hour: 'clock', loan: 'bank' }

const CONTROL = /[\x00-\x08\x0b-\x1f\x7f]/g
/** Short plain text without control characters or markup. */
export function cleanText(value, max, { required = false } = {}) {
  if (value === undefined || value === null || value === '') { if (required) throw new TypeError('Missing text.'); return undefined }
  if (typeof value !== 'string' && typeof value !== 'number') throw new TypeError('Invalid text.')
  const clean = String(value).replace(CONTROL, ' ').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim()
  if (!clean) { if (required) throw new TypeError('Missing text.'); return undefined }
  return clean.slice(0, max)
}

/** Countable things as small pictures: one chair with "13 × ₹100" under it. */
export function normalizeObjects(spec) {
  const icon = value => {
    const word = (cleanText(value, 24) ?? '').toLowerCase(); const one = word.replace(/s$/, '')
    return [word, one, ICON_WORDS[word], ICON_WORDS[one]].find(name => OBJECT_ICONS.includes(name))
  }
  if (!Array.isArray(spec.items) || spec.items.length < 1 || spec.items.length > 8) throw new TypeError('Invalid list.')
  const items = spec.items.slice(0, 4).map(item => {
    const name = cleanText(item.label, 32, { required: true })
    const facts = Object.fromEntries(['count', 'each', 'result'].flatMap(key => { const value = cleanText(item[key], 24); return value ? [[key, value]] : [] }))
    if (!Object.keys(facts).length) throw new TypeError('objects.items: count, each or result needed')
    return { icon: icon(item.icon) ?? icon(name.split(' ').at(-1)) ?? 'thing', label: name, ...facts }
  })
  return { type: 'objects', items, ...(cleanText(spec.total, 48) ? { total: cleanText(spec.total, 48) } : {}) }
}
