'use client'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ClyCompanion as TutorCompanion, useClyCompanion, type ClyCompanionHandle } from '@/components/cly-tutor/ClyCompanion'
import { ClyPanelBridge } from '@/components/cly-tutor/cly-panel'
// Reuse the deployed website's state and feature switches, not a second shell.
import { useClyPanel } from '@/components/ai-companion/cly-panel'
import { useClyAvailability, type ClyAvailability, type ClySection } from '@/components/ai-companion/use-cly-availability'
import type { ClyContextRequest } from '@/components/ai-companion/cly-api'
import { connectClyForQuestion } from '@/lib/cly-tutor/connect-cly'
import type { ClyQuestionRequest } from '@/lib/cly-tutor/resolve-cly-question'
import type { TeachingStyle } from '@/lib/cly-api'

export { useClyCompanion }
export type { ClyCompanionHandle }

type Controls = { disabled: boolean; voiceActive: boolean }

/**
 * Upgrade one existing host mount. Preserve its original handle, context,
 * question label, feature gating and selected-text Ask Cly callback.
 * The host's ClyPanelProvider remains the single owner of dashboard spacing.
 */
export function ClyTutorMount({
  handle: suppliedHandle, context, questionLabel, refreshKey = '', enabled = true,
  initialAvailability, section = null, renderHeaderActions, renderFooterActions, defaultTeachingStyle, defaultVoice,
}: {
  handle?: ClyCompanionHandle
  context: ClyContextRequest
  questionLabel: string
  refreshKey?: string
  enabled?: boolean
  initialAvailability?: ClyAvailability | null
  section?: ClySection | null
  defaultTeachingStyle?: TeachingStyle
  defaultVoice?: string
  /** The host owns attempts; this tutor does not reveal/end an active attempt. */
  onAttemptChanged?: () => void
  /** Pass the host's actual history/usage controls when retaining them. */
  renderHeaderActions?: (state: Controls) => ReactNode
  renderFooterActions?: (state: Controls) => ReactNode
}) {
  const localHandle = useClyCompanion()
  const handle = suppliedHandle ?? localHandle
  const hostPanel = useClyPanel()
  const supported = context.domain === 'QA' || (context.domain === 'CAT' && (section === null || section === 'QA'))
  const availability = useClyAvailability(context.domain, enabled && supported, initialAvailability, section)
  const available = enabled && supported && availability.available
  const locator = JSON.stringify(context)
  const scope = `${locator}\n${refreshKey}`
  const previousLocator = useRef(locator)
  const [connected, setConnected] = useState<{ scope: string; questionId: string; mode: 'hint' | 'explain' } | null>(null)
  const [failure, setFailure] = useState<{ scope: string; message: string } | null>(null)
  const [connecting, setConnecting] = useState<string | null>(null)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    if (previousLocator.current !== locator) handle.setSelection(null)
    previousLocator.current = locator
  }, [locator, handle.setSelection])
  useEffect(() => {
    setConnected(null); setFailure(null); setConnecting(null)
  }, [scope])
  useEffect(() => {
    if (!handle.open || !available) return
    const controller = new AbortController()
    setConnected(null); setFailure(null); setConnecting(scope)
    void connectClyForQuestion(JSON.parse(locator) as ClyQuestionRequest, { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setConnected({ scope, questionId: result.questionId, mode: result.mode }) })
      .catch(error => {
        if (!controller.signal.aborted && !(error instanceof DOMException && error.name === 'AbortError')) {
          setFailure({ scope, message: 'Cly could not verify this question. Reopen it from your signed-in practice page.' })
        }
      })
      .finally(() => { if (!controller.signal.aborted) setConnecting(current => current === scope ? null : current) })
    return () => controller.abort()
  }, [scope, locator, handle.open, available, retry])
  const questionId = connected?.scope === scope ? connected.questionId : null
  const error = failure?.scope === scope ? failure.message : null
  return (
    <ClyPanelBridge value={hostPanel}>
      <TutorCompanion
        handle={handle}
        questionId={questionId}
        questionLabel={questionLabel}
        turnMode={connected?.scope === scope ? connected.mode : 'hint'}
        enabled={available}
        voiceAvailable={availability.voiceAvailable}
        provider="gemini"
        defaultTeachingStyle={defaultTeachingStyle}
        defaultVoice={defaultVoice}
        connectionState={error ? 'failed' : connecting === scope ? 'connecting' : 'idle'}
        connectionError={error}
        onRetryConnection={() => setRetry(value => value + 1)}
        renderHeaderActions={renderHeaderActions}
        renderFooterActions={renderFooterActions}
        privacyPolicyHref="/privacy-policy#cly"
      />
    </ClyPanelBridge>
  )
}

// An existing mount can change only its import and keep the original JSX name.
export { ClyTutorMount as ClyCompanion }
