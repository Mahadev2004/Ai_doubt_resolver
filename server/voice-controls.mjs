/** Exact conversational control phrases, not arbitrary academic text. */
export function isStopCommand(value){
 const s=String(value??'').normalize('NFKC').toLowerCase().replace(/[.!?,।…]+/gu,' ').replace(/\s+/g,' ').trim()
 if(!s||s.length>75)return false
 return /^(?:please\s+)?(?:stop(?:\s+(?:it|speaking|talking|now|please|stop))*|wait(?:\s+(?:a second|a moment|please|wait))*|pause(?:\s+please)?|bas(?:\s+(?:karo|kar|bas))?|ruk(?:\s+(?:jao|ja|iye|jaiye|ruk))?|ruko|chup(?:\s+(?:karo|ho jao|ho))?|चुप(?:\s+(?:करो|हो जाओ|हो))?|रुको|रुक(?:\s+(?:जाओ|जाइए|जा))?|बस(?:\s+(?:करो|कर|बस))?|स्टॉप(?:\s+(?:करो|स्टॉप))?|ठहरो)(?:\s+please)?$/iu.test(s)
}

/** High-precision known cross-language misrecognitions. No blanket rejection of a language.
 * Preserve the original caption; suppress only the response, not microphone input.
 */
export function isUncertainForeignCaption(value){
 const s=String(value??'').normalize('NFKC').toLowerCase().replace(/[.!?,¿¡।…]+/gu,' ').replace(/\s+/g,' ').trim()
 return /^(?:está lleno|esta lleno|de iniciar|qué|ateşli öpücükü hindi mi yapıyorsun|hm)$/u.test(s) && (s==='de iniciar'||/[¿áéşüı]/u.test(String(value??'').toLowerCase()))
}
