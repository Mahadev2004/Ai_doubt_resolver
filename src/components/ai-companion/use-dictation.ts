'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

type Result = { isFinal?: boolean; 0?: { transcript?: string } }
export type Recognition = {
  lang: string; continuous: boolean; interimResults: boolean
  onresult: ((event: { results: ArrayLike<Result> }) => void) | null
  onerror: ((event: { error?: string }) => void) | null
  onend: (() => void) | null
  start(): void; stop(): void; abort(): void
}
export type RecognitionConstructor = new () => Recognition

/** The browser's own speech recognition, or null (Firefox has none; Brave has the API but blocks its speech service). */
export function speechRecognition(): RecognitionConstructor | null {
  if (typeof window === 'undefined' || 'brave' in navigator) return null
  const scope = window as unknown as { SpeechRecognition?: RecognitionConstructor; webkitSpeechRecognition?: RecognitionConstructor }
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null
}

/**
 * Starts dictation: what the learner says is written after `prefix`, words still being heard
 * included, and replaced as they firm up. Runs in the browser; nothing is sent to Cly's server.
 */
export function startDictation(Ctor: RecognitionConstructor, prefix: string, { onText, onError, onEnd }: { onText: (text: string) => void; onError: (message: string, unavailable?: boolean) => void; onEnd: () => void }) {
  const recognition = new Ctor()
  // Indian English also writes Hinglish in Roman letters, which Cly reads as well as English.
  recognition.lang = 'en-IN'; recognition.continuous = true; recognition.interimResults = true
  const lead = prefix.trim() ? `${prefix.trimEnd()} ` : ''
  recognition.onresult = event => onText(lead + Array.from(event.results, result => result[0]?.transcript ?? '').join('').replace(/\s+/g, ' ').trim())
  recognition.onerror = event => {
    if (event.error === 'no-speech' || event.error === 'aborted') return
    // The browser's speech service is unreachable or blocked (as in Brave): dictation cannot work here.
    if (event.error === 'network' || event.error === 'language-not-supported') return onError('Dictation is not available in this browser. Type your question instead.', true)
    onError(event.error === 'not-allowed' || event.error === 'service-not-allowed' ? 'Allow microphone access to dictate your question.' : 'Dictation stopped. Tap the microphone to try again.')
  }
  recognition.onend = onEnd
  recognition.start()
  return recognition
}

/** Dictation into Cly's message box, or null where the browser cannot do it. */
export function useDictation(onText: (text: string) => void, onError: (message: string) => void) {
  const [supported, setSupported] = useState(false)
  const [listening, setListening] = useState(false)
  const recognition = useRef<Recognition | null>(null)
  const handlers = useRef({ onText, onError })
  handlers.current = { onText, onError }
  useEffect(() => { setSupported(Boolean(speechRecognition())); return () => recognition.current?.abort() }, [])
  /** Stops listening; the last words still being recognised are written in. */
  const stop = useCallback(() => { recognition.current?.stop() }, [])
  /** Stops at once and ignores anything heard after (the message was sent or voice started). */
  const cancel = useCallback(() => { recognition.current?.abort(); recognition.current = null; setListening(false) }, [])
  const start = useCallback((prefix: string) => {
    const Ctor = speechRecognition()
    if (!Ctor || recognition.current) return
    let mine: Recognition | null = null
    try {
      mine = recognition.current = startDictation(Ctor, prefix, {
        onText: text => { if (recognition.current === mine) handlers.current.onText(text) },
        onError: (message, unavailable) => { if (recognition.current !== mine) return; if (unavailable) setSupported(false); handlers.current.onError(message) },
        onEnd: () => { if (recognition.current === mine) { recognition.current = null; setListening(false) } },
      })
      setListening(true)
    } catch { recognition.current = null; handlers.current.onError('Dictation could not start. Tap the microphone to try again.') }
  }, [])
  return supported ? { listening, start, stop, cancel } : null
}
