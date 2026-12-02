'use client'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ClyCompanion as TutorCompanion, useClyCompanion, type ClyCompanionHandle } from '@/components/cly-tutor/ClyCompanion'
import { ClyPanelBridge } from '@/components/cly-tutor/cly-panel'
import { useClyPanel } from '@/components/ai-companion/cly-panel'
import type { ClyAvailability } from '@/components/ai-companion/use-cly-availability'
import { ClyApiError, type DashboardResumeTarget, type TeachingStyle } from '@/lib/cly-api'
import { ClyConnectionError, connectClyForDashboard, connectClyForQuestion } from '@/lib/cly-tutor/connect-cly'
import type { ClyQuestionRequest } from '@/lib/cly-tutor/resolve-cly-question'

type Controls = { disabled: boolean; voiceActive: boolean }
type QuestionConnection = { questionId: string; mode: 'hint' | 'explain' }
type Connection = { scope: string } & ({ kind: 'dashboard'; voiceAvailable: boolean } | ({ kind: 'question' } & QuestionConnection))

/** Mount once on the signed-in Home view, inside the existing dashboard provider. */
export function ClyDashboardMount({
  handle: suppliedHandle, enabled = true, initialAvailability, refreshKey = '',
  renderHeaderActions, renderFooterActions, onResumeQuestion, defaultTeachingStyle, defaultVoice,
}: {
  handle?: ClyCompanionHandle
  enabled?: boolean
  initialAvailability?: ClyAvailability | null
  defaultTeachingStyle?: TeachingStyle
  defaultVoice?: string
  /** Change after login identity or authoritative dashboard state changes. */
  refreshKey?: string
  renderHeaderActions?: (state: Controls) => ReactNode
  renderFooterActions?: (state: Controls) => ReactNode
  /**
   * Optional host navigation after fresh authorization. The host owns its URL
   * mapping. Without this callback, Continue opens the question in this panel.
   */
  onResumeQuestion?: (request: ClyQuestionRequest, connection: QuestionConnection, signal: AbortSignal) => void | Promise<void>
}) {
  const localHandle = useClyCompanion()
  const handle = suppliedHandle ?? localHandle
  const hostPanel = useClyPanel()
  const [availability, setAvailability] = useState<ClyAvailability>(initialAvailability ?? { available: false, voiceAvailable: false })
  const [resumeRequest, setResumeRequest] = useState<ClyQuestionRequest | null>(null)
  const [connected, setConnected] = useState<Connection | null>(null)
  const [failure, setFailure] = useState<{ scope: string; message: string } | null>(null)
  const [retry, setRetry] = useState(0)
  const resumeCallback = useRef(onResumeQuestion)
  resumeCallback.current = onResumeQuestion
  const available = enabled && availability.available
  const locator = resumeRequest ? JSON.stringify(resumeRequest) : null
  const scope = `${locator ?? 'dashboard'}\n${refreshKey}`

  useEffect(() => {
    if (!enabled) { setAvailability({ available: false, voiceAvailable: false }); return }
    const controller = new AbortController()
    setAvailability(initialAvailability ?? { available: false, voiceAvailable: false })
    // This is the existing global availability endpoint. No QA/CAT domain is
    // invented, and no tutor session or microphone starts while Home is idle.
    void fetch('/api/ai-companion/usage', { credentials: 'same-origin', signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error('Availability unavailable.')
        const value = await response.json() as { available?: unknown; voiceAvailable?: unknown }
        if (!controller.signal.aborted) setAvailability({ available: value.available === true, voiceAvailable: value.voiceAvailable === true })
      })
      .catch(() => { if (!controller.signal.aborted) setAvailability({ available: false, voiceAvailable: false }) })
    return () => controller.abort()
  }, [enabled, refreshKey, initialAvailability?.available, initialAvailability?.voiceAvailable])

  useEffect(() => {
    if (handle.open && available) return
    setResumeRequest(null); setConnected(null); setFailure(null)
  }, [handle.open, available])

  useEffect(() => {
    if (!handle.open || !available) return
    // Continue already completed its signed exchange before changing the view.
    // Reopening or refreshKey changes still require a fresh connection.
    if (connected?.scope === scope) return
    const controller = new AbortController()
    setConnected(null); setFailure(null)
    const request = locator ? JSON.parse(locator) as ClyQuestionRequest : null
    const connect = async () => {
      if (request) {
        const result = await connectClyForQuestion(request, { signal: controller.signal })
        if (controller.signal.aborted) return
        setConnected({ scope, kind: 'question', questionId: result.questionId, mode: result.mode })
      } else {
        const result = await connectClyForDashboard({ signal: controller.signal })
        if (!controller.signal.aborted) setConnected({ scope, kind: 'dashboard', voiceAvailable: result.voiceAvailable })
      }
    }
    void connect().catch(error => {
      if (!controller.signal.aborted && !(error instanceof DOMException && error.name === 'AbortError')) {
        const message = error instanceof ClyConnectionError ? error.message
          : request ? 'Cly could not reopen this question with your current access. Return to progress or try again.'
            : 'Cly could not load your current progress. Please try again.'
        setFailure({ scope, message })
      }
    })
    return () => controller.abort()
  }, [handle.open, available, locator, scope, retry])

  const active = connected?.scope === scope ? connected : null
  const error = failure?.scope === scope ? failure.message : null
  const resume = async (target: DashboardResumeTarget, signal: AbortSignal) => {
    signal.throwIfAborted()
    if (target.kind !== 'site') throw new ClyApiError('This dashboard can only reopen authorized website questions.', 'UNSUPPORTED_RESUME')
    let result: Awaited<ReturnType<typeof connectClyForQuestion>>
    try { result = await connectClyForQuestion(target.request, { signal }) }
    catch (error) {
      if (error instanceof ClyConnectionError) throw new ClyApiError(error.message, error.code)
      throw error
    }
    signal.throwIfAborted()
    try {
      // Host navigation must honor this signal if it does further async work.
      await resumeCallback.current?.(target.request, { questionId: result.questionId, mode: result.mode }, signal)
      signal.throwIfAborted()
      handle.setSelection(null)
      setResumeRequest(target.request)
      setConnected({ scope: `${JSON.stringify(target.request)}\n${refreshKey}`, kind: 'question', questionId: result.questionId, mode: result.mode })
      setFailure(null)
    } catch (error) {
      if (!signal.aborted) {
        // The cookie already has question scope. Require reconnecting Home
        // instead of leaving its old overview interactive with that cookie.
        setConnected(null)
        setFailure({ scope, message: 'Cly verified the question, but the website could not open it. Reconnect to progress and try again.' })
      }
      throw error
    }
  }
  const back = () => { handle.setSelection(null); setResumeRequest(null) }
  const questionLabel = resumeRequest
    ? `Question ${resumeRequest.domain === 'QA' ? resumeRequest.questionIndex + 1 : resumeRequest.questionNumber}`
    : 'Your progress'
  return (
    <ClyPanelBridge value={hostPanel}>
      <TutorCompanion
        handle={handle}
        mode={resumeRequest ? 'question' : 'dashboard'}
        questionId={active?.kind === 'question' ? active.questionId : null}
        questionLabel={questionLabel}
        turnMode={active?.kind === 'question' ? active.mode : 'hint'}
        enabled={available}
        voiceAvailable={availability.voiceAvailable && (active?.kind !== 'dashboard' || active.voiceAvailable)}
        provider="gemini"
        defaultTeachingStyle={defaultTeachingStyle}
        defaultVoice={defaultVoice}
        connectionState={error ? 'failed' : handle.open && available && !active ? 'connecting' : 'idle'}
        connectionError={error}
        onRetryConnection={() => setRetry(value => value + 1)}
        onResumeLastDoubt={resume}
        resumeLastDoubtOnOpen={Boolean(resumeRequest)}
        onBackToDashboard={resumeRequest ? back : undefined}
        renderHeaderActions={renderHeaderActions}
        renderFooterActions={renderFooterActions}
        privacyPolicyHref="/privacy-policy#cly"
      />
    </ClyPanelBridge>
  )
}
