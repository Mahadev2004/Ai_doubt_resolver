import { useEffect, useRef } from 'react'
import type { VoiceState } from '@/audio/voice-session'

const IDLE_MS = 90_000
const MAX_SECONDS = 21600
/** Foreground activity estimate: counts reading grace, input and active explanations, not hidden tabs.
 * Keeps time across voice reconnects and chat changes within the mounted question. Resets on navigation.
 * Client data affects delivery only, never access control or learning records.
 */
export function useQuestionActivity(questionId: string | null, voiceState: VoiceState, report: (seconds: number) => void) {
  const elapsed = useRef(0)
  const currentVoice = useRef(voiceState)
  const reportRef = useRef(report)
  const activity = useRef(0)
  currentVoice.current = voiceState
  reportRef.current = report
  useEffect(() => {
    elapsed.current = 0
    if (!questionId) return
    let last = performance.now()
    activity.current = last
    let visible = document.visibilityState === 'visible'
    const tick = () => {
      const now = performance.now()
      const voiceWorking = currentVoice.current === 'speaking' || currentVoice.current === 'thinking'
      if (visible && (voiceWorking || now - activity.current <= IDLE_MS)) elapsed.current = Math.min(MAX_SECONDS, elapsed.current + Math.min(Math.max(now-last,0),2000)/1000)
      last = now
    }
    const touch = () => { tick(); activity.current = performance.now() }
    const visibility = () => { tick(); visible = document.visibilityState === 'visible'; if (visible) activity.current = performance.now() }
    const events = ['pointerdown','keydown','wheel','touchstart','scroll'] as const
    for (const event of events) window.addEventListener(event, touch, { capture: true, passive: true })
    document.addEventListener('visibilitychange', visibility)
    let count = 0
    const timer = window.setInterval(() => { tick(); if (++count % 5 === 0 && visible) reportRef.current(Math.floor(elapsed.current)) }, 1000)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', visibility)
      for (const event of events) window.removeEventListener(event, touch, true)
    }
  }, [questionId])
  useEffect(() => {
    if (questionId && (voiceState === 'thinking' || voiceState === 'speaking' || voiceState === 'listening')) {
      activity.current = performance.now()
      reportRef.current(Math.floor(elapsed.current))
    }
  }, [voiceState, questionId])
  return () => Math.floor(elapsed.current)
}
