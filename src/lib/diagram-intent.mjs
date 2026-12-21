// Explicit display preference, not a general language or maths intent classifier.
const noun = '(?:diagram+m?|visuals?|figures?|sketch(?:es)?|graphs?|डायग्राम|डाइग्राम|डायग्रम|चित्र|आकृति|ग्राफ|नक्शा)'
const neg = new RegExp('(?:\\b(?:without|no)\\s+(?:(?:using|showing|drawing|the|a|any)\\s+){0,3}|(?:बिना|मत)\\s*|\\bbina\\s+(?:kisi\\s+)?)' + noun + '|' + noun + '\\s*(?:(?:ke|के)\\s*)?(?:bina|बिना|mat|मत|nahi|nahin|नहीं|नही|न\\s+दिखा)|(?:\\b(?:don[’\']t|do not|skip|hide|remove|unpin|stop showing)\\s+(?:(?:show|use|draw|display|the|a|any)\\s+){0,4}|(?:हटा|छुपा)\\s*)' + noun + '|' + noun + '\\s*(?:हटा|छुपा|hata|chhupa)', 'iu')
const positive = new RegExp('(?:\\b(?:show|draw|display|pin|use|with)\\s+(?:(?:me|the|a|any|using)\\s+){0,3}|(?:दिखाओ|बनाओ|साथ)\\s*)' + noun + '|' + noun + '\\s*(?:(?:ke|के)\\s*)?(?:dikhao|दिखाओ|banao|बनाओ|saath|साथ|again|दुबारा|दोबारा|wapas|वापस|chahiye|चाहिए)|^(?:' + noun + ')[.!?।]?$', 'iu')
export function diagramIntent(value) {
  const s = String(value ?? '').normalize('NFKC').toLowerCase().trim()
  if (neg.test(s)) return 'hide'
  if (positive.test(s)) return 'show'
  return null
}
