import { REST_SHAPE, type SpeechShape } from '@/audio/speech-shape'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ClyVoiceSession, type VoiceEvent, type VoiceState } from '@/audio/voice-session'
import { updateTranscript, updateMathTranscript, cancelPendingMath, type Transcript } from '@/audio/pcm'
import { api, type Progress, type TeachingStyle } from '@/lib/cly-api'
import type { GuidedStep } from '@/audio/guided-timeline'
import { diagramIntent } from '@/lib/diagram-intent.mjs'
import type { ClyVisualSpec } from './ClyVisual'
import { readMathSnippets } from '@/lib/math-types'

export function useClyVoice({ conversationId, conversationBase = '/conversations', onEnded, onProgress }: { conversationId: string | null; conversationBase?: '/conversations' | '/dashboard/conversations'; onEnded: () => void; onProgress: (progress: Progress) => void }) {
  const [state, setState] = useState<VoiceState>('idle')
  const [turns, setTurns] = useState<Transcript[]>([])
  const [error, setError] = useState<string | null>(null)
  const [guided, setGuided] = useState<{ steps: GuidedStep[]; index:number; paused:boolean; finished:boolean }>({steps:[],index:-1,paused:false,finished:false})
  const [hiddenBoard, setHiddenBoard] = useState<{visual:ClyVisualSpec|null; revision:number}|null>(null)
  const levelRef = useRef(0)
  const playbackLevelRef = useRef(0)
  const speechShapeRef = useRef<SpeechShape>(REST_SHAPE)
  const [activeVoice, setActiveVoice] = useState<string | null>(null)
  const controller = useRef<ClyVoiceSession | null>(null)
  const callbacks = useRef({ onEnded, onProgress })
  callbacks.current = { onEnded, onProgress }
  const lifetime = useRef(0)
  useEffect(() => {
    const generation = ++lifetime.current
    setHiddenBoard(null); setState('idle'); setTurns([]); setError(null); setActiveVoice(null); setGuided({steps:[],index:-1,paused:false,finished:false})
    const valid = () => lifetime.current === generation
    const session = new ClyVoiceSession({
      level: levelRef,
      playbackLevel: playbackLevelRef,
      speechShape: speechShapeRef,
      onState: next => { if (valid()) setState(next) },
      onError: message => { if (valid()) setError(message) },
      onEnd: () => { if (valid()) callbacks.current.onEnded() },
      onEvent: (event: VoiceEvent) => {
        if (!valid()) return
        if (event.type === 'ready' && typeof event.voice === 'string') setActiveVoice(event.voice)
        if (event.type === 'board_mode') {
          if (event.mode === 'hidden') {
            const visual = [...session.guided.steps.slice(0,session.guided.active+1)].reverse().find(step=>step.visual && (step.visual as ClyVisualSpec).type !== 'highlight')?.visual ?? (event.visual && (event.visual as ClyVisualSpec).type !== 'highlight' ? event.visual : null)
            setHiddenBoard(current=>({visual:(visual as ClyVisualSpec | undefined) ?? current?.visual ?? null,revision:(current?.revision??0)+1}))
          } else if (event.mode === 'guided') setHiddenBoard(null)
        } else if (event.type === 'guided_reset') setGuided({steps:[],index:-1,paused:false,finished:false})
        else if (event.type === 'guided_active' && typeof event.index === 'number') setGuided(current=>({...current,steps:session.guided.steps.slice(0,(event.index as number)+1),index:event.index as number,finished:false}))
        else if (event.type === 'guided_finished') setGuided(current=>({...current,steps:session.guided.steps.slice(0,session.guided.active+1),finished:true}))
        else if (event.type === 'guided_pause') setGuided(current=>({...current,paused:event.paused===true}))
        else if (event.type === 'transcript' && (event.role === 'USER' || event.role === 'ASSISTANT') && typeof event.text === 'string') {
          const role = event.role
          const math = role === 'ASSISTANT' ? readMathSnippets(event.math) : undefined
          setTurns(current => updateTranscript(current, { role, text: event.text as string, final: event.final === true, id: typeof event.id === 'string' ? event.id : undefined, interrupted: event.interrupted === true, ...(math ? { math } : {}) }))
        } else if (event.type === 'math') {
          const items = readMathSnippets([{ id: event.id, latex: event.latex, ...(typeof event.caption === 'string' ? { caption: event.caption } : {}) }])
          if (items?.[0]) setTurns(current => updateMathTranscript(current, items[0]!))
        } else if (event.type === 'math_cancelled' && Array.isArray(event.ids)) {
          const ids = new Set(event.ids.filter(id => typeof id === 'string'))
          setTurns(current => cancelPendingMath(current, ids))
        } else if (event.type === 'interrupted') {
          setTurns(current => current.map((turn, index) => index === current.length - 1 && turn.role === 'ASSISTANT' ? { ...turn, interrupted: true } : turn))
        } else if (event.type === 'progress' && event.progress && typeof event.progress === 'object') callbacks.current.onProgress(event.progress as Progress)
      },
    })
    controller.current = session
    return () => { ++lifetime.current; session.stop(false); if (controller.current === session) controller.current = null }
  }, [conversationId, conversationBase])
  const start = useCallback((voice?: string, language?: string, teachingStyle?: TeachingStyle, fallbacks?: { fallbackTeachingStyle?: TeachingStyle; fallbackVoice?: string; activeSeconds?: number }) => {
    if (!conversationId) return
    setHiddenBoard(null); setTurns([]); setError(null); setActiveVoice(null)
    void controller.current?.start(() => api<{ wsPath: string }>(`${conversationBase}/${encodeURIComponent(conversationId)}/voice-ticket`, { method: 'POST', body: { voice, language, teachingStyle, ...fallbacks } }))
  }, [conversationId, conversationBase])
  function applyDiagramPreference(text:string) {
    const intent=diagramIntent(text)
    const session=controller.current
    if(intent==='hide' && session) {
      const visual=[...session.guided.steps.slice(0,session.guided.active+1)].reverse().find(step=>step.visual && (step.visual as ClyVisualSpec).type !== 'highlight')?.visual as ClyVisualSpec|undefined
      setHiddenBoard(current=>({visual:visual??current?.visual??null,revision:(current?.revision??0)+1}))
      session.guided.setBoardHidden(true)
    } else if(intent==='show' && session) {
      setHiddenBoard(null);session.guided.setBoardHidden(false)
    }
  }
  return { hiddenBoard, applyDiagramPreference, state, turns, error, levelRef, playbackLevelRef, speechShapeRef, activeVoice, start, guided, stopReply:()=>controller.current?.stopCurrentReply(), pausePlayback:()=>controller.current?.pausePlayback(), resumePlayback:()=>controller.current?.resumePlayback(), end: () => controller.current?.stop(), sendText: (text: string) => { setError(null); return controller.current?.sendText(text) ?? false }, reportActivity: (seconds: number) => controller.current?.reportActivity(seconds), clearTurns: () => { setTurns([]); controller.current?.guided.reset() }, clearError: () => setError(null) }
}
