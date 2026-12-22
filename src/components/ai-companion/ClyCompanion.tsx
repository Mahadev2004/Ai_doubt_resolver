'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeft, ArrowUp, AudioLines, ChartNoAxesColumnIncreasing, Check, Mic, MicOff, RotateCcw, Square, ThumbsDown, ThumbsUp, X } from 'lucide-react'
import { api, ClyApiError, errorMessage, newTurnId, TEACHING_STYLE_PRESETS, type TeachingStyle, type TeachingStylePreset, type LearningFeedback, type LearningProfile, type ConversationResult, type DashboardResumeTarget, type Message, type Progress, type Provider } from '@/lib/cly-api'
import { cn } from '@/lib/utils'
import { ClyLauncher, VOICE_ORB_SIZE } from './ClyLauncher'
import { ClyAvatar } from './ClyAvatar'
import { ClyOrb } from './ClyOrb'
import { ClyMarkdown } from './ClyMarkdown'
import { ClyBoardPane } from './ClyBoardPane'
import { ClyGuidedStage, ClyStaticBoard } from './ClyGuidedStage'
import { ClyPastChatsButton, ClyUsageButton } from './ClyHistoryControls'
import { ClyDoubtLogButton } from './ClyDoubtLog'
import { ClyDashboardOverview } from './ClyDashboardOverview'
import { ClyExplanationFeedback, ClyLearningPreferencesButton, CLY_VOICES, offeredVoices, voiceLabel, displayedTeachingChoices, useLearningProfile, type TeachingOverrides } from './ClyLearningPreferences'
import { CLY_PANEL_WIDTHS, resolveClyPanelWidth, useClyPanel, useClyPanelRoom } from './cly-panel'
import { CLY_SELECTION_PROMPT, selectedQuestionMessage, type ClyCompanionHandle, type ClySelection } from './cly-companion-contract'
import { useClyVoice } from './use-cly-voice'
import { useQuestionActivity } from './use-question-activity'
import { useDictation } from './use-dictation'

export type { ClyCompanionHandle, ClySelection } from './cly-companion-contract'

/** Same closed-first handle and selected-text entry point as the original Cly. */
export function useClyCompanion(): ClyCompanionHandle {
  const [open, setOpen] = useState(false)
  const [selection, setSelection] = useState<ClySelection | null>(null)
  const askAboutSelection = useCallback((next: ClySelection) => { setSelection(next); setOpen(true) }, [])
  return useMemo(() => ({ open, setOpen, selection, setSelection, askAboutSelection }), [open, selection, askAboutSelection])
}

type Equation = { id: string; latex: string; caption?: string }
type ControlState = { disabled: boolean; voiceActive: boolean }

export type ClyCompanionProps = {
  questionId: string | null
  questionLabel: string
  provider: Provider
  handle?: ClyCompanionHandle
  enabled?: boolean
  voiceAvailable?: boolean
  voices?: string[]
  defaultVoice?: string
  defaultTeachingStyle?: TeachingStyle
  teachingStyles?: readonly TeachingStylePreset[]
  onProgress?: (progress: Progress) => void
  /** Original host controls can be retained without inventing usage/history. */
  renderHeaderActions?: (state: ControlState) => ReactNode
  renderFooterActions?: (state: ControlState) => ReactNode
  /** Testing controls are deliberately opt-in, not part of the deployed shell. */
  showProgressControls?: boolean
  showPreferences?: boolean
  showSendButton?: boolean
  connectionState?: 'idle' | 'connecting' | 'failed'
  connectionError?: string | null
  onRetryConnection?: () => void
  privacyPolicyHref?: string
  /** Display policy supplied by the authorized host; the server enforces it. */
  turnMode?: 'hint' | 'explain'
  mode?: 'question' | 'dashboard'
  /** One explicit Continue action; ordinary reopening and New chat stay unchanged. */
  resumeLastDoubtOnOpen?: boolean
  onResumeLastDoubt?: (resume: DashboardResumeTarget, signal: AbortSignal) => void | Promise<void>
  onBackToDashboard?: () => void
  /** On a wide screen the teaching board takes the page's half and the question shrinks above it. */
  boardBeside?: boolean
}

/** Cookie-authenticated tutor in the deployed Cly launcher and panel layout. */
export function ClyCompanion({
  questionId, questionLabel, provider, handle: externalHandle, enabled = true,
  voiceAvailable = true, voices: hostVoices, defaultVoice, defaultTeachingStyle, teachingStyles = TEACHING_STYLE_PRESETS, onProgress,
  renderHeaderActions, renderFooterActions, showProgressControls = false,
  showPreferences = false, showSendButton = false, connectionState = 'idle',
  connectionError = null, onRetryConnection, privacyPolicyHref, turnMode = 'explain',
  mode = 'question', resumeLastDoubtOnOpen = false, onResumeLastDoubt, onBackToDashboard, boardBeside = true,
}: ClyCompanionProps) {
  const localHandle = useClyCompanion()
  const { open, setOpen, selection, setSelection } = externalHandle ?? localHandle
  const [docked, setDocked] = useState(false)
  const panel = useClyPanel()
  const room = useClyPanelRoom()
  const width = resolveClyPanelWidth('wide', room)
  const dashboard = mode === 'dashboard'
  const conversationBase = dashboard ? '/dashboard/conversations' : '/conversations'
  const canLoad = connectionState === 'idle' && (dashboard || Boolean(questionId))
  const [data, setData] = useState<ConversationResult | null>(null)
  const [draft, setDraft] = useState('')
  const [visualPinned,setVisualPinned]=useState(true)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [sending, setSending] = useState(false)
  const [feedbackPending, setFeedbackPending] = useState<string | null>(null)
  const [retryingId, setRetryingId] = useState<string | null>(null)
  const [resuming, setResuming] = useState(false)
  const [pending, setPending] = useState<string | null>(null)
  const [teachingOverrides, setTeachingOverrides] = useState<TeachingOverrides>({})
  const learningScope = mode + ':' + (questionId ?? '')
  const learning = useLearningProfile(learningScope, open && enabled && canLoad)
  const voiceOptions = offeredVoices(hostVoices ?? CLY_VOICES, defaultVoice)
  const voices = voiceOptions.voices
  const teachingFallbacks = { fallbackTeachingStyle: defaultTeachingStyle, fallbackVoice: voiceOptions.defaultVoice }
  const displayedChoices = displayedTeachingChoices(learning.profile, teachingOverrides, teachingFallbacks, voices)
  const teachingStyle = displayedChoices.teachingStyle
  const voiceName = displayedChoices.voice
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const contentRef = useRef<HTMLDivElement | null>(null)
  const inlinePanelRef = useRef<HTMLElement | null>(null)
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const generation = useRef(0)
  const textAbort = useRef<AbortController | null>(null)
  const feedbackAbort = useRef<AbortController | null>(null)
  const feedbackInFlight = useRef(false)
  const resumeInFlight = useRef(false)
  const resumedContext = useRef<string | null>(null)
  const wasOpen = useRef(false)
  const stickToBottom = useRef(true)
  const dashboardInteracted = useRef(false)
  const progressCallback = useRef(onProgress)
  progressCallback.current = onProgress
  const reportProgress = useCallback((progress: Progress) => { setData(current => current ? { ...current, progress } : current); progressCallback.current?.(progress) }, [])
  const reload = useCallback(async () => {
    if (!data?.conversation.id) return
    const currentGeneration = generation.current
    try {
      const updated = await api<ConversationResult>(`${conversationBase}/${encodeURIComponent(data.conversation.id)}`)
      if (generation.current !== currentGeneration) return
      setData(updated); progressCallback.current?.(updated.progress)
    } catch (error) { if (generation.current === currentGeneration) setError(errorMessage(error)) }
  }, [data?.conversation.id, conversationBase])
  const voice = useClyVoice({ conversationId: data?.conversation.id ?? null, conversationBase, onEnded: () => { void reload() }, onProgress: reportProgress })
  // Speech typed into the message box by the browser; the learner reads it and presses Enter.
  const dictation = useDictation(text => setDraft(text.slice(0, 2000)), setError)
  const endVoice = useRef(voice.end)
  endVoice.current = voice.end
  const voiceActive = voice.state !== 'idle'
  // The next reply clears the board a moment before it draws: the pane waits that long, so the page does not flash through.
  const onBoard = voice.guided.steps.length > 0
  const [heldPane, setHeldPane] = useState(false)
  useEffect(() => {
    if (onBoard) { setHeldPane(true); return }
    const timer = window.setTimeout(() => setHeldPane(false), 1200)
    return () => clearTimeout(timer)
  }, [onBoard])
  // A new board shows itself; one the learner asked to hide stays folded until they open it.
  useEffect(() => setVisualPinned(!voice.hiddenBoard), [voice.guided.steps[0]?.id, voice.hiddenBoard?.revision])
  const voiceBusy = voice.state === 'starting' || voice.state === 'ending'
  const activeSeconds = useQuestionActivity(dashboard || !enabled || !canLoad ? null : questionId, voice.state, voice.reportActivity)
  const questionActivity = () => dashboard ? {} : { activeSeconds: activeSeconds() }
  const busy = loading || sending || resuming || feedbackPending !== null || learning.mutating || connectionState === 'connecting'
  const status = data?.progress.items.find(item => item.questionId === questionId)?.status ?? 'not_started'

  useEffect(() => {
    const query = window.matchMedia('(min-width: 1024px)')
    const sync = () => setDocked(query.matches)
    sync(); query.addEventListener('change', sync)
    return () => query.removeEventListener('change', sync)
  }, [])
  useEffect(() => { panel.setOpen(open && docked && enabled); return () => panel.setOpen(false) }, [open, docked, enabled, panel.setOpen])
  useEffect(() => { panel.setWidth(width); return () => panel.setWidth('wide') }, [width, panel.setWidth])

  const load = useCallback(async (newChat = false) => {
    if (!dashboard && !questionId) return
    const context = `${mode}:${questionId ?? ''}`
    const resumeLastDoubt = !dashboard && !newChat && resumeLastDoubtOnOpen && resumedContext.current !== context
    const token = ++generation.current
    textAbort.current?.abort()
    feedbackAbort.current?.abort(); feedbackInFlight.current = false
    const abort = new AbortController(); textAbort.current = abort
    dashboardInteracted.current = false; stickToBottom.current = !dashboard
    if (dashboard && bodyRef.current) bodyRef.current.scrollTop = 0
    setLoading(true); setError(null); setPending(null); setSending(false); setFeedbackPending(null); setRetryingId(null)
    if (dashboard) setData(null)
    try {
      const result = await api<ConversationResult>(conversationBase, { method: 'POST', body: dashboard ? { newChat } : { questionId, newChat, ...(resumeLastDoubt ? { resumeLastDoubt: true } : {}) }, signal: abort.signal })
      if (generation.current !== token) return
      // Consume only a successful current request. An aborted opening can be
      // retried without falling back to a newer, empty conversation.
      if (!dashboard && (resumeLastDoubt || newChat)) resumedContext.current = context
      setData(result); progressCallback.current?.(result.progress)
    } catch (error) { if (generation.current === token && !abort.signal.aborted) setError(errorMessage(error)) }
    finally { if (generation.current === token) setLoading(false) }
  }, [questionId, mode, dashboard, conversationBase, resumeLastDoubtOnOpen])

  useEffect(() => {
    ++generation.current; textAbort.current?.abort(); feedbackAbort.current?.abort(); endVoice.current()
    feedbackInFlight.current = false; resumeInFlight.current = false
    resumedContext.current = null
    setTeachingOverrides({})
    dashboardInteracted.current = false
    setData(null); setDraft(''); setError(null); setPending(null); setLoading(false); setSending(false); setFeedbackPending(null); setRetryingId(null); setResuming(false)
    return () => { ++generation.current; textAbort.current?.abort(); feedbackAbort.current?.abort() }
  }, [questionId, mode])
  useEffect(() => {
    if (open && enabled && canLoad) void load()
    if (!open || !enabled || !canLoad) { setTeachingOverrides({}); endVoice.current(); ++generation.current; textAbort.current?.abort(); feedbackAbort.current?.abort(); feedbackInFlight.current = false; resumeInFlight.current = false; setLoading(false); setSending(false); setPending(null); setFeedbackPending(null); setRetryingId(null); setResuming(false); if (!canLoad) setData(null) }
  }, [open, enabled, canLoad, load])
  useEffect(() => {
    const previous = wasOpen.current; wasOpen.current = open
    if (!open) {
      if (previous) window.requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('[data-cly-launcher]')?.focus())
      return
    }
    if (!docked) inlinePanelRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    const timer = window.setTimeout(() => inputRef.current?.focus(), 60)
    return () => window.clearTimeout(timer)
  }, [open, docked])
  useEffect(() => { if (open && selection && !dashboard) setDraft(current => current || CLY_SELECTION_PROMPT) }, [open, selection, questionId, dashboard])
  useEffect(() => {
    const node = inputRef.current
    if (node) { node.style.height = 'auto'; node.style.height = `${node.scrollHeight}px` }
  }, [draft, open])
  useEffect(() => {
    const viewport = bodyRef.current; const content = contentRef.current
    if (!viewport || !content) return
    let lastTop = viewport.scrollTop
    const onScroll = () => {
      const nextTop = viewport.scrollTop
      if (dashboard && !dashboardInteracted.current && nextTop < 2) { stickToBottom.current = false; lastTop = nextTop; return }
      if (viewport.scrollHeight - nextTop - viewport.clientHeight <= 80) stickToBottom.current = true
      // Content can grow again before a programmatic scroll event arrives.
      // Only an upward move should detach a reader from the latest turn.
      else if (nextTop < lastTop - 1) stickToBottom.current = false
      lastTop = nextTop
    }
    const observer = new ResizeObserver(() => { if (stickToBottom.current) viewport.scrollTop = viewport.scrollHeight })
    // Voice changes the footer height as well as the transcript. Keep the
    // latest turn above the reserved orb area when either dimension changes.
    observer.observe(content); observer.observe(viewport); viewport.addEventListener('scroll', onScroll, { passive: true })
    stickToBottom.current = !dashboard; viewport.scrollTop = dashboard ? 0 : viewport.scrollHeight
    return () => { observer.disconnect(); viewport.removeEventListener('scroll', onScroll) }
  }, [open, docked, dashboard])

  async function send(message: string, intent: 'ask' | 'summary' = 'ask', mode?: 'explain' | 'hint') {
    if (!data || busy || voiceBusy || !message.trim()) return
    dictation?.cancel()
    const attached = intent === 'ask' && !dashboard ? selection : null
    let content: string
    try { content = selectedQuestionMessage(message, attached) }
    catch (error) { setError(error instanceof Error ? error.message : 'Please shorten your message.'); return }
    setError(null); panel.markAsked(); dashboardInteracted.current = true; stickToBottom.current = true
    if (voiceActive) {
      if (voice.sendText(content)) { setDraft(''); if (attached) setSelection(current => current === attached ? null : current) }
      else setError('Wait for voice to connect, or end voice and send your question again.')
      return
    }
    if (!dashboard) voice.applyDiagramPreference(message)
    // A new action supersedes a slow transcript refresh from the ended voice
    // session, so that refresh cannot later replace this action's response.
    const token = ++generation.current
    const abort = new AbortController(); textAbort.current = abort
    setSending(true); setPending(content)
    try {
      const result = await api<Pick<ConversationResult, 'messages' | 'progress' | 'retryableMessageId' | 'overview'>>(`${conversationBase}/${encodeURIComponent(data.conversation.id)}/turns`, { method: 'POST', body: { message: content, clientTurnId: newTurnId(), intent, teachingStyle: teachingOverrides.teachingStyle, ...teachingFallbacks, ...questionActivity(), ...(mode && !dashboard ? { mode } : {}) }, signal: abort.signal })
      if (generation.current !== token) return
      setData(current => current ? { ...current, ...result } : current)
      progressCallback.current?.(result.progress)
      setDraft(''); voice.clearTurns()
      if (attached) setSelection(current => current === attached ? null : current)
    } catch (error) { if (generation.current === token && !abort.signal.aborted) setError(errorMessage(error)) }
    finally { if (generation.current === token) { setSending(false); setPending(null) } }
  }

  async function restoreConversation(id: string, signal: AbortSignal): Promise<boolean> {
    if (!canLoad || busy || voiceActive || signal.aborted) return false
    const token = ++generation.current
    textAbort.current?.abort(); feedbackAbort.current?.abort()
    feedbackInFlight.current = false
    const abort = new AbortController(); textAbort.current = abort
    const cancel = () => abort.abort()
    signal.addEventListener('abort', cancel, { once: true })
    setLoading(true); setError(null); setFeedbackPending(null); setRetryingId(null)
    try {
      const result = await api<ConversationResult>(`${conversationBase}/${encodeURIComponent(id)}`, { signal: abort.signal })
      if (generation.current !== token || abort.signal.aborted) return false
      if (dashboard ? result.conversation.kind !== 'dashboard' || result.conversation.questionId !== null : result.conversation.questionId !== questionId) throw new ClyApiError('That conversation belongs to a different context. Open it from its own question or your progress page.')
      setData(result); setDraft(''); setSelection(null); voice.clearTurns()
      dashboardInteracted.current = true; stickToBottom.current = true; progressCallback.current?.(result.progress)
      return true
    } catch (error) {
      if (generation.current === token && !abort.signal.aborted) setError(errorMessage(error))
      return false
    } finally {
      signal.removeEventListener('abort', cancel)
      if (generation.current === token) setLoading(false)
    }
  }

  async function giveFeedback(message: Message, rating: 'up' | 'down') {
    if (!data || busy || voiceActive || feedbackInFlight.current || message.role !== 'ASSISTANT') return
    feedbackInFlight.current = true
    const token = ++generation.current
    const abort = new AbortController(); feedbackAbort.current = abort
    setFeedbackPending(message.id); setError(null)
    try {
      const result = await api<{ messageId: string; feedback: 'up' | 'down' | null }>(`${conversationBase}/${encodeURIComponent(data.conversation.id)}/feedback`, { method: 'POST', body: { messageId: message.id, rating: message.feedback === rating ? null : rating }, signal: abort.signal })
      if (generation.current !== token || abort.signal.aborted) return
      setData(current => current ? { ...current, messages: current.messages.map(item => item.id === result.messageId ? { ...item, feedback: result.feedback } : item) } : current)
    } catch (error) { if (generation.current === token && !abort.signal.aborted) setError(errorMessage(error)) }
    finally { if (generation.current === token) { feedbackInFlight.current = false; setFeedbackPending(null) } }
  }

  async function giveLearningFeedback(message: Message, feedback: LearningFeedback | null): Promise<boolean> {
    if (dashboard || !data || busy || voiceActive || feedbackInFlight.current || message.role !== 'ASSISTANT' || message.mode === 'SUMMARY' || message.interrupted) return false
    feedbackInFlight.current = true
    const token = ++generation.current
    const abort = new AbortController(); feedbackAbort.current = abort
    setFeedbackPending(message.id); setError(null)
    try {
      const result = await api<{ messageId: string; learningFeedback: LearningFeedback | null; profile: LearningProfile }>(`${conversationBase}/${encodeURIComponent(data.conversation.id)}/learning-feedback`, { method: 'POST', body: { messageId: message.id, feedback }, signal: abort.signal })
      if (generation.current !== token || abort.signal.aborted) return false
      setData(current => current ? { ...current, messages: current.messages.map(item => item.id === result.messageId ? { ...item, learningFeedback: result.learningFeedback } : item) } : current)
      learning.accept(result.profile)
      return true
    } catch (reason) {
      if (generation.current === token && !abort.signal.aborted) setError(errorMessage(reason))
      return false
    } finally { if (generation.current === token) { feedbackInFlight.current = false; setFeedbackPending(null) } }
  }

  async function tryAgain(messageId: string) {
    if (!data || busy || voiceActive || data.retryableMessageId !== messageId) return
    const token = ++generation.current
    const abort = new AbortController(); textAbort.current = abort
    setSending(true); setRetryingId(messageId); setError(null); dashboardInteracted.current = true; stickToBottom.current = true
    try {
      const result = await api<ConversationResult>(`${conversationBase}/${encodeURIComponent(data.conversation.id)}/retry`, { method: 'POST', body: { messageId, clientTurnId: newTurnId(), teachingStyle: teachingOverrides.teachingStyle, ...teachingFallbacks, ...questionActivity() }, signal: abort.signal })
      if (generation.current !== token || abort.signal.aborted) return
      setData(result); voice.clearTurns(); learning.reload(); progressCallback.current?.(result.progress)
    } catch (error) { if (generation.current === token && !abort.signal.aborted) setError(errorMessage(error)) }
    finally { if (generation.current === token) { setSending(false); setRetryingId(null) } }
  }

  async function resumeLastDoubt() {
    const target = data?.overview?.lastDoubt?.resume
    if (!dashboard || !target || !onResumeLastDoubt || busy || voiceActive || resumeInFlight.current) return
    const token = ++generation.current
    const abort = new AbortController(); textAbort.current = abort
    resumeInFlight.current = true; setResuming(true); setError(null)
    try { await onResumeLastDoubt(target, abort.signal) }
    catch (error) { if (generation.current === token && !abort.signal.aborted) setError(errorMessage(error)) }
    finally { if (generation.current === token) { resumeInFlight.current = false; setResuming(false) } }
  }

  async function mark(status: 'understood' | 'needs_review') {
    if (dashboard || !questionId || busy || voiceActive) return
    const token = generation.current
    setError(null)
    try {
      const result = await api<{ progress: Progress }>('/progress', { method: 'POST', body: { questionId, status } })
      if (generation.current === token) reportProgress(result.progress)
    } catch (error) { if (generation.current === token) setError(errorMessage(error)) }
  }
  function close() { dictation?.cancel(); voice.end(); setOpen(false) }
  function keyboard(event: KeyboardEvent<HTMLTextAreaElement>) { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send(draft) } }
  function closeOnEscape(event: KeyboardEvent<HTMLElement>) { if (event.key === 'Escape' && event.currentTarget.contains(event.target as Node)) close() }
  const equation = (item: Equation) => <div key={item.id} className="rounded-xl bg-paper-2 px-3 py-2"><ClyMarkdown content={`\\[${item.latex}\\]`} className="text-sm text-ink" />{item.caption ? <p className="mt-1 text-[12px] leading-5 text-ink-2">{item.caption}</p> : null}</div>
  const row = (role: 'USER' | 'ASSISTANT', text: string, key: string, interrupted = false, live = false, math?: Equation[], final = true) => role === 'USER' ? (
    <div key={key} className="flex justify-end"><div className="max-w-[88%] break-words rounded-2xl rounded-br-md bg-indigo-tint px-3.5 py-2.5 text-sm leading-6 text-ink"><p className="whitespace-pre-wrap">{text}</p></div></div>
  ) : (
    <div key={key} className="cly-reply min-w-0 space-y-2 text-sm leading-6 text-ink"><ClyMarkdown content={text} final={final} knownMath={math} suppressVisuals={!dashboard && live && (voice.hiddenBoard!==null || (visualPinned && voice.guided.steps.length>0))} onVisualAsk={!dashboard && data && !busy && !voiceBusy ? label => { setDraft(`Can you explain this part of the visual: ${label.slice(0, 240)}?`); inputRef.current?.focus() } : undefined} />{!(!dashboard && live && visualPinned && !voice.hiddenBoard && voice.guided.steps.length>0) ? math?.map(equation) : null}{interrupted ? <p className="mt-1 text-xs text-ink-muted">Interrupted. The transcript may include words that did not play.</p> : null}{live ? <span className="sr-only">Live transcript</span> : null}</div>
  )
  const liveIds = new Set(voice.turns.filter(turn => turn.final).map(turn => turn.id))
  const shownMessages = data?.messages.filter(message => !voiceActive || !liveIds.has(message.id)) ?? []
  const currentVoiceTurns = voiceActive ? voice.turns : []
  const controls = { disabled: !data || busy || voiceActive, voiceActive }
  const hostFooter = renderFooterActions ? renderFooterActions(controls) : <ClyUsageButton questionId={questionId} mode={mode} disabled={controls.disabled} />
  const lastAssistant = shownMessages.reduce<Message | null>((latest, message) => message.role === 'ASSISTANT' ? message : latest, null)
  const starters = turnMode === 'hint'
    ? ['I don’t understand this question.', 'Give me a hint for the first step.', 'What information should I use first?']
    : ['Take me through the solution step by step.', 'Is there a faster way to solve this?', 'What should I remember for questions like this?']
  const followUps = dashboard ? ['What should I focus on next?', 'Help me plan my next practice session.'] : lastAssistant?.mode === 'SUMMARY'
    ? ['What should I focus on next?', 'How can I check my understanding?']
    : turnMode === 'hint' ? ['Can you give me a smaller hint?', 'Can you explain the question more simply?']
      : ['Can you explain that more simply?', 'What should I remember from this?']
  const visibleError = connectionError ?? error ?? voice.error
  const compactHeader = docked && width === 'compact'
  if (!enabled) return null
  const askAbout = (label: string) => { setDraft(`Can you explain this part: ${label.slice(0, 240)}?`); inputRef.current?.focus() }
  const beside = boardBeside && docked && visualPinned
  const boardProps = { pinned: visualPinned, onPinnedChange: setVisualPinned, fill: beside }
  const board = dashboard ? null : voice.hiddenBoard ? voice.hiddenBoard.visual ? <ClyStaticBoard key={voice.hiddenBoard.revision} visual={voice.hiddenBoard.visual} {...boardProps} /> : null
    : voice.guided.steps.length > 0 ? <ClyGuidedStage steps={voice.guided.steps} index={voice.guided.index} voiceActive={voiceActive} paused={voice.guided.paused} finished={voice.guided.finished} pause={voice.pausePlayback} resume={voice.resumePlayback} onAsk={askAbout} {...boardProps} /> : null
  const panelBody = (
    <div className="relative flex h-full min-h-0 flex-col bg-paper">
      <header className={cn('relative grid min-h-[88px] shrink-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-4 py-3 sm:flex sm:py-0 sm:pl-[92px]', compactHeader ? 'sm:gap-2' : 'sm:gap-3')}>
        {!docked ? <button type="button" data-cly-inline-orb onClick={close} aria-label="Close Cly" className="absolute left-4 top-3 grid size-16 place-items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo focus-visible:ring-offset-2"><ClyOrb size={64} state="idle" voice={voiceName} /></button> : null}
        <div className="col-start-1 row-start-1 flex min-h-16 min-w-0 flex-1 flex-col justify-center pl-[76px] sm:min-h-0 sm:pl-0"><p className="text-[15px] font-semibold leading-5 text-ink">Cly</p><p className="truncate text-xs leading-4 text-ink-muted">{dashboard ? 'Your progress' : questionLabel}</p></div>
        <div className="col-span-2 row-start-2 flex min-w-0 flex-wrap items-center justify-end gap-2 sm:contents">
          {renderHeaderActions ? renderHeaderActions(controls) : <ClyPastChatsButton questionId={questionId} mode={mode} disabled={controls.disabled} compact={compactHeader} onSelect={restoreConversation} />}
          <ClyDoubtLogButton questionId={questionId} disabled={controls.disabled} />
          {showProgressControls ? <button type="button" onClick={() => void send('Summarize my progress so far.', 'summary')} disabled={!data || busy || voiceBusy} className="cly-icon-button" title="My progress" aria-label="My progress"><ChartNoAxesColumnIncreasing size={17} /></button> : null}
          <button type="button" onClick={() => { voice.clearTurns(); void load(true) }} disabled={!data || busy || voiceActive || !data.messages.length} className={cn('inline-flex shrink-0 items-center gap-1.5 rounded-full border border-line-2 bg-paper px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-paper-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo disabled:cursor-not-allowed disabled:opacity-40', compactHeader && '!px-2')}><RotateCcw aria-hidden="true" className="size-3.5" />New chat</button>
        </div>
        <button type="button" onClick={close} className="col-start-2 row-start-1 inline-flex size-8 shrink-0 items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-paper-2 hover:text-ink-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo" aria-label="Close Cly"><X aria-hidden="true" className="size-4" /></button>
      </header>
      {onBackToDashboard && !dashboard ? <div className="shrink-0 px-4 pb-3"><button type="button" onClick={() => { if (!busy && !voiceActive) onBackToDashboard() }} disabled={busy || voiceActive} className="cly-chip !py-1 !text-xs"><ArrowLeft aria-hidden="true" className="size-3.5" />Back to progress</button></div> : null}
      {beside ? null : board}
      <div ref={bodyRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4 pt-1" style={{ overflowAnchor: 'none' }} role="log" aria-label="Conversation with Cly" aria-live="polite" aria-relevant="additions text">
        <div ref={contentRef} className="space-y-5">
          {loading || connectionState === 'connecting' ? <div role="status" aria-label="Opening Cly" className="space-y-3 px-1 pt-2" aria-busy="true"><div className="h-4 w-3/4 animate-pulse rounded bg-paper-2 motion-reduce:animate-none" /><div className="h-4 w-1/2 animate-pulse rounded bg-paper-2 motion-reduce:animate-none" /><span className="sr-only">Opening Cly…</span></div> : null}
          {!busy && !data && visibleError ? <button type="button" className="cly-chip" onClick={() => canLoad ? void load() : onRetryConnection?.()}>Try opening Cly again</button> : null}
          {dashboard && data?.overview ? <ClyDashboardOverview overview={data.overview} disabled={busy || voiceActive} resuming={resuming} canResume={Boolean(data.overview.lastDoubt?.resume && onResumeLastDoubt)} onResume={() => void resumeLastDoubt()} onSummary={() => void send('Summarize my progress so far.', 'summary')} onNextStep={() => void send('What should I work on next?')} onAsk={() => { dashboardInteracted.current = true; inputRef.current?.focus() }} /> : null}
          {!dashboard && data && !shownMessages.length && !pending && !currentVoiceTurns.length ? <div className="flex flex-col gap-4"><div><p className="text-[11px] font-medium uppercase tracking-[0.1em] text-ink-muted">Ask Cly</p><h2 className="mt-1 text-[15px] font-semibold text-ink">What would you like help with?</h2><p className="mt-1 text-sm leading-6 text-ink-2">Ask in your own words, in English or Hindi.{externalHandle ? ' You can also select text in the question and choose Ask Cly.' : ''}</p></div><div className="flex flex-wrap gap-2">{starters.map(prompt => <button key={prompt} type="button" className="cly-chip" onClick={() => void send(prompt, 'ask', turnMode)} disabled={busy || voiceBusy}>{prompt.replace(/\.$/, '')}</button>)}</div></div> : null}
          {shownMessages.map(message => <div key={message.id} data-cly-message={message.id} className="min-w-0 space-y-3" aria-busy={retryingId === message.id || undefined}>
            {row(message.role, message.contentMarkdown, message.id, message.interrupted, false, message.math)}
            {message.role === 'ASSISTANT' ? <>
              <div className="flex flex-wrap items-center gap-0.5">
                {message.feedback ? <span className="mr-1 text-xs text-ink-muted">Thanks for the feedback.</span> : null}
                <button type="button" aria-label="This reply helped" aria-pressed={message.feedback === 'up'} disabled={busy || voiceActive} onClick={() => void giveFeedback(message, 'up')} className={cn('grid size-7 place-items-center rounded-full text-ink-muted transition-colors hover:bg-paper-2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo disabled:opacity-40', message.feedback === 'up' && 'text-indigo')}><ThumbsUp aria-hidden="true" className="size-3.5" /></button>
                <button type="button" aria-label="This reply did not help" aria-pressed={message.feedback === 'down'} disabled={busy || voiceActive} onClick={() => void giveFeedback(message, 'down')} className={cn('grid size-7 place-items-center rounded-full text-ink-muted transition-colors hover:bg-paper-2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo disabled:opacity-40', message.feedback === 'down' && 'text-indigo')}><ThumbsDown aria-hidden="true" className="size-3.5" /></button>
                {message.mode === 'TEXT' && data?.retryableMessageId === message.id ? <button type="button" disabled={busy || voiceActive} onClick={() => void tryAgain(message.id)} title="Ask again for a new reply." className="ml-1 inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium text-ink-muted transition-colors hover:bg-paper-2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo disabled:opacity-40"><RotateCcw aria-hidden="true" className="size-3.5" />Try again</button> : null}
              </div>
              {!dashboard && message.mode !== 'SUMMARY' && !message.interrupted ? <ClyExplanationFeedback feedback={message.learningFeedback} enabled={learning.profile?.enabled === true} disabled={busy || voiceActive} onSave={feedback => giveLearningFeedback(message, feedback)} /> : null}
              {lastAssistant?.id === message.id && !pending && !sending && !voiceActive ? <div className="flex flex-wrap gap-2">{followUps.map(prompt => <button key={prompt} type="button" onClick={() => void send(prompt, 'ask', turnMode)} disabled={busy} className="cly-chip">{prompt}</button>)}</div> : null}
            </> : null}
          </div>)}
          {currentVoiceTurns.map(turn => row(turn.role, turn.text, turn.id, turn.interrupted, true, turn.math, turn.final))}
          {pending ? row('USER', pending, 'pending-user') : null}
          {sending ? <div className="flex items-center gap-2 pl-3" role="status"><ClyOrb size={28} state="thinking" voice={voiceName} glow={false} /><span className="sr-only">Cly is thinking</span></div> : null}
        </div>
      </div>
      <div data-cly-advisor aria-hidden="true" className="pointer-events-none flex shrink-0 justify-end px-5 pb-3" style={{minHeight:VOICE_ORB_SIZE+12}}>
        <ClyAvatar size={VOICE_ORB_SIZE} state={voiceActive ? voice.state === 'speaking' ? 'speaking' : voice.state === 'thinking' || voice.state === 'starting' || voice.state === 'ending' ? 'thinking' : 'listening' : sending ? 'thinking' : 'idle'} levelRef={voice.playbackLevelRef} speechShapeRef={voice.speechShapeRef} voice={voiceActive ? voice.activeVoice ?? voiceName : voiceName} paused={voice.guided.paused} />
      </div>
      <footer className="shrink-0 space-y-3 border-t border-line bg-paper px-4 pb-4 pt-3">
        {visibleError ? <p role="alert" className="rounded-xl bg-rose/50 px-3 py-2 text-[13px] leading-5 text-rose-ink">{visibleError}</p> : null}
        {showProgressControls && !dashboard ? <div className="flex flex-wrap items-center gap-2"><span className="text-xs text-ink-muted">Your understanding:</span><button className={cn('cly-chip !py-1 !text-xs', status === 'understood' && '!border-indigo/40 !bg-indigo-tint')} aria-pressed={status === 'understood'} disabled={!data || busy || voiceActive} onClick={() => void mark('understood')}><Check size={13} />Understood</button><button className={cn('cly-chip !py-1 !text-xs', status === 'needs_review' && '!border-indigo/40 !bg-indigo-tint')} aria-pressed={status === 'needs_review'} disabled={!data || busy || voiceActive} onClick={() => void mark('needs_review')}>Needs review</button></div> : null}
        {selection && !dashboard ? <div className="flex items-start gap-2 rounded-xl border border-indigo/20 bg-indigo-tint px-3 py-2"><p className="line-clamp-2 min-w-0 flex-1 text-[13px] leading-5 text-ink-2"><span className="font-medium text-ink">Asking about: </span>{selection.quote}</p><button type="button" onClick={() => setSelection(null)} aria-label="Remove the selected text" className="grid size-6 shrink-0 place-items-center rounded-full text-ink-2 hover:bg-paper focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo"><X aria-hidden="true" className="size-3.5" /></button></div> : null}
        <div className="flex items-end gap-2 rounded-2xl border border-line-2 bg-paper py-1.5 pl-3.5 pr-1.5 focus-within:border-indigo/50 focus-within:ring-2 focus-within:ring-indigo/15">
          <textarea ref={inputRef} value={draft} onChange={event => setDraft(event.target.value)} onKeyDown={keyboard} rows={1} maxLength={2000} disabled={!data || busy || voiceBusy} placeholder={dictation?.listening ? 'Listening… speak your question' : dashboard ? "Ask Cly about your progress" : "Ask Cly about this question"} aria-label="Message for Cly" style={{ overflowY: draft ? 'auto' : 'hidden' }} className="max-h-40 min-h-[36px] min-w-0 flex-1 resize-none overflow-y-auto border-0 bg-transparent px-0 py-1.5 text-sm leading-6 text-ink shadow-none outline-none ring-0 placeholder:text-ink-muted focus:outline-none focus:ring-0 focus-visible:ring-0 disabled:cursor-not-allowed" />
          {dictation && !voiceActive ? <button type="button" onClick={() => { if (dictation.listening) dictation.stop(); else { setError(null); dictation.start(draft); inputRef.current?.focus() } }} disabled={!data || busy || voiceBusy} aria-label={dictation.listening ? 'Stop dictation' : 'Dictate your question'} aria-pressed={dictation.listening} title={dictation.listening ? 'Stop dictation' : 'Dictate: speak and Cly types it for you'} className={cn('grid size-9 shrink-0 place-items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo disabled:cursor-not-allowed disabled:opacity-40', dictation.listening ? 'bg-rose text-rose-ink animate-pulse motion-reduce:animate-none' : 'text-ink-2 hover:bg-paper-2 hover:text-ink')}>{dictation.listening ? <MicOff aria-hidden="true" className="size-4" /> : <Mic aria-hidden="true" className="size-4" />}</button> : null}
          {showSendButton ? <button type="button" onClick={() => void send(draft)} disabled={!data || busy || voiceBusy || !draft.trim()} aria-label="Send message" className="cly-icon-button"><ArrowUp size={18} /></button> : null}
          <button type="button" onClick={() => { if (voiceActive) voice.end(); else { dictation?.cancel(); setError(null); panel.markAsked(); dashboardInteracted.current = true; stickToBottom.current = true; voice.start(teachingOverrides.voice, 'auto', teachingOverrides.teachingStyle, { ...teachingFallbacks, ...questionActivity() }) } }} disabled={voiceActive ? voice.state === 'ending' : !data || busy || !voiceAvailable || provider === 'mock'} title={provider === 'mock' ? 'Live voice is available in Gemini mode. The mock demo does not synthesize speech.' : !voiceAvailable ? 'Cly voice is not switched on here.' : undefined} aria-label={voiceActive ? 'End voice' : 'Talk to Cly'} aria-pressed={voiceActive} className="grid size-9 shrink-0 place-items-center rounded-full bg-indigo text-paper transition-colors hover:bg-indigo-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-40">{voiceActive ? <Square aria-hidden="true" className="size-3.5 fill-current" /> : <AudioLines aria-hidden="true" className="size-4" />}</button>
        </div>
        {voiceActive ? <p role="status" aria-live="polite" className="flex items-center justify-center gap-2 text-center text-xs text-ink-muted">{voice.state === 'ending' ? 'Microphone closed. Saving the conversation…' : voice.state === 'starting' ? 'Connecting voice…' : voice.guided.paused ? 'Cly is paused.' : voice.state === 'speaking' ? 'Cly is speaking. Speak to interrupt.' : voice.state === 'thinking' ? 'Cly is thinking…' : 'Listening. Ask your question.'}</p> : null}
        {voiceActive && (voice.state==='speaking'||voice.state==='thinking') ? <button type="button" onClick={voice.stopReply} className="cly-chip mx-auto !py-1 !text-xs" aria-label="Stop current explanation, keep voice connected">Stop reply</button> : null}
        {voiceActive ? <p className="text-center text-[11px] leading-4 text-ink-muted">Your voice is sent to Google to run this conversation. Clymber saves the text of what was said.{privacyPolicyHref ? <> <a href={privacyPolicyHref} target="_blank" rel="noopener noreferrer" className="font-medium text-indigo underline-offset-2 hover:underline">Privacy policy</a></> : null}</p> : null}
        {!voiceActive && showPreferences ? <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted"><label>Tone <select aria-label="Tone" value={teachingStyle} onChange={event => { const next = teachingStyles.find(item => item.id === event.target.value); setTeachingOverrides(current => { const rest = { ...current }; delete rest.teachingStyle; return next ? { ...rest, teachingStyle: next.id } : rest }) }} disabled={busy} className="max-w-[150px] rounded border border-line bg-paper px-1 py-1 text-ink"><option value="auto">Auto (time on question)</option>{teachingStyles.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>{provider === 'gemini' ? <label>Voice <select aria-label="Cly voice" value={voiceName} onChange={event => setTeachingOverrides(current => ({ ...current, voice: event.target.value }))} disabled={busy} className="max-w-[140px] rounded border border-line bg-paper px-1 py-1 text-ink">{voices.map(name => <option key={name} value={name}>{voiceLabel(name, voiceOptions.defaultVoice)}</option>)}</select></label> : <span>Demo: live voice unavailable</span>}</div> : null}
        {!voiceActive && showPreferences && Object.keys(teachingOverrides).length ? <button type="button" onClick={() => setTeachingOverrides({})} disabled={busy} className="text-xs font-medium text-indigo underline-offset-2 hover:underline">Use saved defaults</button> : null}
        <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11px] leading-4 text-ink-muted"><p className="min-w-0">Cly can make mistakes. Check important steps.</p>{hostFooter ? <><span aria-hidden="true" className="h-3 w-px shrink-0 bg-line-2" />{hostFooter}</> : null}<span aria-hidden="true" className="h-3 w-px shrink-0 bg-line-2" /><ClyLearningPreferencesButton resource={learning} scope={learningScope} disabled={busy || voiceActive || !canLoad} voiceActive={voiceActive} voices={voices} defaultVoice={voiceOptions.defaultVoice} onChanged={reset => { setTeachingOverrides({}); if (reset) { setData(current => current ? { ...current, messages: current.messages.map(item => ({ ...item, learningFeedback: null })) } : current); void reload() } }} /></div>
      </footer>
    </div>
  )
  return <>
    <ClyLauncher open={open} docked={docked} showHelpLabel={dashboard} voiceState={voiceActive ? voice.state === 'speaking' ? 'speaking' : voice.state === 'thinking' || voice.state === 'starting' || voice.state === 'ending' ? 'thinking' : 'listening' : null} voiceConnecting={voice.state === 'starting'} voiceLevelRef={voice.playbackLevelRef} voiceName={voiceActive ? voice.activeVoice ?? voiceName : voiceName} voicePaused={voice.guided.paused} onClick={() => open ? close() : setOpen(true)} />
    {open && beside && (board || heldPane) && questionId ? <ClyBoardPane questionId={questionId} questionLabel={questionLabel}>{board}</ClyBoardPane> : null}
    {open ? docked ? createPortal(<aside aria-label="Cly" data-ai-companion-panel onKeyDown={closeOnEscape} style={{ boxShadow: 'var(--shadow-sm)' }} className={cn('fixed right-0 top-8 bottom-8 z-50 flex flex-col overflow-hidden rounded-l-2xl border-l border-line bg-paper', 'animate-in slide-in-from-right duration-300 ease-out motion-reduce:animate-none', CLY_PANEL_WIDTHS[width].widthClass)}>{panelBody}</aside>, document.body) : <aside ref={inlinePanelRef} aria-label="Cly" data-ai-companion-panel onKeyDown={closeOnEscape} style={{ boxShadow: 'var(--shadow-sm)' }} className="relative z-10 mt-4 flex h-[min(40rem,calc(100dvh-7rem))] w-full flex-col overflow-hidden rounded-[18px] border border-line bg-paper">{panelBody}</aside> : null}
  </>
}
