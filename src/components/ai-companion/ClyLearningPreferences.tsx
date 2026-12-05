'use client'

import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { api, errorMessage, EXPLANATION_APPROACHES, type ExplanationApproach, type LearningFeedback, type LearningPreferences, type LearningProfile, type TeachingStyle } from '@/lib/cly-api'

const field = 'mt-1.5 w-full min-w-0 rounded-lg border border-line-2 bg-paper px-3 py-2 text-sm text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo disabled:opacity-50'
const link = 'shrink-0 rounded-sm font-medium text-indigo underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo disabled:opacity-40'
const approachLabel = (value: ExplanationApproach) => EXPLANATION_APPROACHES.find(item => item.id === value)?.label ?? 'Small steps'

/** The voices a learner can choose since 1.13.0: Achernar by default, Charon or Puck instead. */
export const CLY_DEFAULT_VOICE = 'Achernar'
export const CLY_VOICES: readonly string[] = Object.freeze([CLY_DEFAULT_VOICE, 'Charon', 'Puck'])
export function voiceLabel(name: string, defaultVoice: string = CLY_DEFAULT_VOICE) {
  return name === defaultVoice ? `${name} (default)` : name
}
/** Only Achernar, Charon and Puck can be saved (the server rejects the rest), whatever the host lists. */
export function offeredVoices(hostVoices: readonly string[] = CLY_VOICES, hostDefault?: string) {
  const offered = hostVoices.filter(name => CLY_VOICES.includes(name))
  const voices = offered.length ? offered : CLY_VOICES
  const defaultVoice = hostDefault && voices.includes(hostDefault) ? hostDefault : voices.includes(CLY_DEFAULT_VOICE) ? CLY_DEFAULT_VOICE : voices[0]
  return { voices, defaultVoice }
}

export type TeachingOverrides = { language?: 'auto' | 'en' | 'hi'; teachingStyle?: TeachingStyle; voice?: string }
export type TeachingFallbacks = { fallbackTeachingStyle?: TeachingStyle; fallbackVoice?: string }

/**
 * Display only: requests send explicit choices/fallbacks, never cached account defaults.
 * Since 1.11.0 the tone is chosen by the server from time on the question ('auto' here) unless a
 * tester overrides it, and the voice never follows the tone.
 */
export function displayedTeachingChoices(profile: LearningProfile | null, overrides: TeachingOverrides, fallbacks: TeachingFallbacks, voices: readonly string[] = CLY_VOICES) {
  const preferences = profile?.enabled ? profile.preferences : null
  const style: 'auto' | TeachingStyle = overrides.teachingStyle ?? 'auto'
  const offered = (value?: string) => value && value !== 'auto' && voices.includes(value) ? value : undefined
  const voice = offered(overrides.voice)
    ?? offered(preferences?.voice)
    ?? offered(fallbacks.fallbackVoice)
    ?? voices[0]
    ?? CLY_DEFAULT_VOICE
  return { language: overrides.language ?? preferences?.language ?? 'auto', teachingStyle: style, voice }
}

/** Scoped to the authenticated mounted companion; no browser-persisted identity or preferences. */
export function useLearningProfile(scope: string, active: boolean) {
  const [snapshot, setSnapshot] = useState<{ scope: string; profile: LearningProfile } | null>(null)
  const [loading, setLoading] = useState(false)
  const [mutating, setMutating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [revision, setRevision] = useState(0)
  const generation = useRef(0)
  const current = useRef({ scope, active }); current.current = { scope, active }
  const abort = useRef<AbortController | null>(null)
  const mutationInFlight = useRef(false)
  useEffect(() => {
    const token = ++generation.current
    abort.current?.abort(); mutationInFlight.current = false
    setMutating(false); setError(null)
    if (!active) { setSnapshot(null); setLoading(false); return }
    const controller = new AbortController(); abort.current = controller
    setLoading(true)
    void api<{ profile: LearningProfile }>('/learning-profile', { signal: controller.signal })
      .then(result => { if (generation.current === token && current.current.scope === scope && current.current.active) setSnapshot({ scope, profile: result.profile }) })
      .catch(reason => { if (generation.current === token && !controller.signal.aborted) setError(errorMessage(reason)) })
      .finally(() => { if (generation.current === token) setLoading(false) })
    return () => { ++generation.current; controller.abort() }
  }, [scope, active, revision])
  const accept = useCallback((profile: LearningProfile) => {
    if (!current.current.active || current.current.scope !== scope) return
    ++generation.current; abort.current?.abort(); setLoading(false); setError(null)
    setSnapshot({ scope, profile })
  }, [scope])
  const mutate = useCallback(async (path: string, body: unknown) => {
    if (!current.current.active || current.current.scope !== scope || mutationInFlight.current) return null
    mutationInFlight.current = true
    const token = ++generation.current
    abort.current?.abort()
    const controller = new AbortController(); abort.current = controller
    setMutating(true); setLoading(false); setError(null)
    try {
      const result = await api<{ profile: LearningProfile }>(path, { method: 'POST', body, signal: controller.signal })
      if (generation.current !== token || current.current.scope !== scope || !current.current.active || controller.signal.aborted) return null
      setSnapshot({ scope, profile: result.profile })
      return result.profile
    } catch (reason) {
      if (generation.current === token && !controller.signal.aborted) setError(errorMessage(reason))
      return null
    } finally {
      if (generation.current === token) { mutationInFlight.current = false; setMutating(false) }
    }
  }, [scope])
  return {
    profile: active && snapshot?.scope === scope ? snapshot.profile : null, loading, mutating, error, accept,
    reload: () => { if (!mutationInFlight.current) setRevision(value => value + 1) },
    save: (patch: { enabled: boolean; preferences: LearningPreferences }) => mutate('/learning-profile', patch),
    reset: () => mutate('/learning-profile/reset', {}),
  }
}

type LearningResource = ReturnType<typeof useLearningProfile>

export function ClyLearningSummary({ profile }: { profile: LearningProfile }) {
  return <div className="space-y-2 rounded-xl bg-paper-2 p-3 text-xs leading-5 text-ink-2">
    <p className="font-medium text-ink">{profile.enabled ? 'Current approach: ' + approachLabel(profile.recommendation.approach) : 'Personalisation is paused'}</p>
    <p>{!profile.enabled ? 'Cly uses your current request and default settings. Saved preferences and feedback stay available until you reset them.' : profile.recommendation.source === 'preference' ? 'This is your saved choice. A different request in the conversation takes priority.' : profile.recommendation.source === 'feedback' ? 'Suggested from ' + profile.recommendation.evidenceCount + ' specific explanation ratings. You can change this at any time.' : 'There is not enough specific feedback yet. Cly starts with short steps and follows your current request.'}</p>
    <p>{profile.evidence.ratedReplies} rated replies · {profile.evidence.helpful} helpful · {profile.evidence.notHelpful} needing clearer explanation · {profile.evidence.incorrect} flagged for possible mistakes</p>
    <p>These are explanation preferences, not a score or proof of mastery. A mistake report does not count as evidence that an approach helped.</p>
  </div>
}

export function ClyLearningPreferencesButton({ resource, scope, disabled, voiceActive, voices: hostVoices, defaultVoice: hostDefault, onChanged }: {
  resource: LearningResource; scope: string; disabled: boolean; voiceActive: boolean; voices: readonly string[]; defaultVoice?: string; onChanged: (reset: boolean) => void
}) {
  const { voices, defaultVoice } = offeredVoices(hostVoices, hostDefault)
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<{ enabled: boolean; preferences: LearningPreferences } | null>(null)
  const [draftSource, setDraftSource] = useState<LearningProfile | null>(null)
  const [confirmReset, setConfirmReset] = useState(false)
  const [saved, setSaved] = useState(false)
  const dialog = useRef<HTMLDialogElement | null>(null)
  const titleId = useId()
  useEffect(() => { setOpen(false); setDraft(null); setDraftSource(null); setConfirmReset(false); setSaved(false) }, [scope])
  useEffect(() => {
    setDraftSource(resource.profile)
    // A voice saved before 1.13.0 that is no longer offered shows (and saves) as the default.
    setDraft(resource.profile ? { enabled: resource.profile.enabled, preferences: { ...resource.profile.preferences, ...(voices.includes(resource.profile.preferences.voice) ? {} : { voice: 'auto' }) } } : null)
    if (!resource.profile) setSaved(false)
    setConfirmReset(false)
  }, [resource.profile])
  useEffect(() => {
    const node = dialog.current
    if (!open || !node) return
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    node.showModal()
    return () => { if (node.open) node.close(); if (previous?.isConnected) previous.focus() }
  }, [open])
  const close = () => { setOpen(false); setConfirmReset(false); setSaved(false) }
  const setPreference = <K extends keyof LearningPreferences>(key: K, value: LearningPreferences[K]) => {
    setSaved(false); setDraft(current => current ? { ...current, preferences: { ...current.preferences, [key]: value } } : current)
  }
  async function save() {
    if (!draft || draftSource !== resource.profile || disabled || resource.mutating) return
    const result = await resource.save(draft)
    if (result) { setSaved(true); setConfirmReset(false); onChanged(false) }
  }
  async function reset() {
    if (disabled || resource.mutating) return
    const result = await resource.reset()
    if (result) { setSaved(true); setConfirmReset(false); onChanged(true) }
  }
  return <>
    <button type="button" onClick={() => { resource.reload(); setOpen(true); setSaved(false) }} className={link}>Personalise</button>
    {open ? <dialog ref={dialog} aria-labelledby={titleId} onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation() }} onCancel={event => { event.preventDefault(); close() }} onClick={event => { if (event.target === event.currentTarget) close() }} className="m-auto max-h-[min(86dvh,780px)] w-[min(92vw,560px)] max-w-none overflow-hidden rounded-2xl border border-line bg-paper p-0 text-ink shadow-xl backdrop:bg-black/25">
      <div className="flex max-h-[min(86dvh,780px)] flex-col">
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div><h2 id={titleId} className="text-[15px] font-semibold">How Cly teaches me</h2><p className="mt-1 text-xs leading-5 text-ink-muted">Saved for your signed-in account. Your current request always takes priority.</p></div>
          <button type="button" autoFocus onClick={close} aria-label="Close learning preferences" className="cly-icon-button"><X aria-hidden="true" className="size-4" /></button>
        </header>
        <div className="min-h-0 space-y-4 overflow-y-auto overscroll-contain p-5 text-sm">
          {resource.loading ? <p role="status" className="text-ink-muted">Loading your teaching preferences…</p> : null}
          {resource.error ? <div role="alert" className="space-y-2"><p className="text-rose-ink">{resource.error}</p><button type="button" onClick={resource.reload} disabled={resource.mutating} className="cly-chip">Load preferences again</button></div> : null}
          {resource.profile ? <ClyLearningSummary profile={resource.profile} /> : null}
          {draft && resource.profile && draftSource === resource.profile ? <>
            {voiceActive ? <p role="status" className="rounded-lg bg-paper-2 p-3 text-xs leading-5 text-ink-muted">End voice before saving or resetting preferences. The next voice session will use the updated settings.</p> : null}
            <fieldset disabled={disabled || resource.mutating || resource.loading} className="min-w-0 space-y-4">
              <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={draft.enabled} onChange={event => { setSaved(false); setDraft({ ...draft, enabled: event.target.checked }) }} className="mt-1 accent-indigo" /><span>Use my teaching preferences and learn from my explanation feedback<span className="mt-1 block text-xs leading-5 text-ink-muted">Pausing stops applying preferences and recording new explanation feedback. Chats and progress still work normally.</span></span></label>
              <div className="grid min-w-0 gap-4 sm:grid-cols-2">
                <label className="min-w-0 text-xs font-medium">Explanation approach<select className={field} value={draft.preferences.approach} onChange={event => setPreference('approach', event.target.value as LearningPreferences['approach'])}><option value="auto">Adapt from my feedback</option>{EXPLANATION_APPROACHES.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
                <label className="min-w-0 text-xs font-medium">Reply language<select className={field} value={draft.preferences.language} onChange={event => setPreference('language', event.target.value as LearningPreferences['language'])}><option value="auto">Match my request</option><option value="en">English</option><option value="hi">Hindi / Hinglish</option></select></label>
                <label className="min-w-0 text-xs font-medium">Explanation pace<select className={field} value={draft.preferences.pace} onChange={event => setPreference('pace', event.target.value as LearningPreferences['pace'])}><option value="normal">Normal pace</option><option value="slow">Slower, smaller chunks</option></select></label>
                <label className="min-w-0 text-xs font-medium sm:col-span-2">Voice<select className={field} value={draft.preferences.voice === defaultVoice ? 'auto' : draft.preferences.voice} onChange={event => setPreference('voice', event.target.value)}><option value="auto">Default ({defaultVoice})</option>{voices.filter(name => name !== defaultVoice).map(name => <option key={name} value={name}>{name}</option>)}</select></label>
              </div>
              <p className="text-xs leading-5 text-ink-muted">Cly sets its tone by itself: gentle for your first 5 minutes on a question, balanced from 5 to 15 minutes, and more direct after that. The voice stays the same.</p>
              <p className="text-xs leading-5 text-ink-muted">Preferences apply to the next response or new voice session. Cly does not infer a fixed learning type or mark a question understood from these choices.</p>
              <button type="button" onClick={() => void save()} className="cly-chip !border-indigo !bg-indigo !text-paper">{resource.mutating ? 'Saving…' : 'Save preferences'}</button>
            </fieldset>
            {saved ? <p role="status" className="text-xs text-ink-muted">Saved for this account. Your next response or new voice session will use these settings.</p> : null}
            <div className="space-y-2 border-t border-line pt-4">
              <p className="text-xs leading-5 text-ink-muted">Reset removes your saved preferences and explanation feedback. Your chats and progress stay. If personalisation is paused, it stays paused.</p>
              {confirmReset ? <div className="flex flex-wrap gap-2"><button type="button" onClick={() => void reset()} disabled={disabled || resource.mutating} className="cly-chip">Confirm reset</button><button type="button" onClick={() => setConfirmReset(false)} disabled={resource.mutating} className="cly-chip">Keep my preferences</button></div> : <button type="button" onClick={() => setConfirmReset(true)} disabled={disabled || resource.mutating || resource.loading} className={link}>Reset teaching memory</button>}
            </div>
          </> : null}
        </div>
      </div>
    </dialog> : null}
  </>
}

export function ClyExplanationFeedback({ feedback, enabled, disabled, onSave }: {
  feedback?: LearningFeedback | null; enabled: boolean; disabled: boolean; onSave: (feedback: LearningFeedback | null) => Promise<boolean>
}) {
  const [open, setOpen] = useState(false)
  const [approach, setApproach] = useState<ExplanationApproach | ''>(feedback?.approach ?? '')
  const [outcome, setOutcome] = useState<LearningFeedback['outcome'] | ''>(feedback?.outcome ?? '')
  const [saved, setSaved] = useState(false)
  const id = useId()
  useEffect(() => { setApproach(feedback?.approach ?? ''); setOutcome(feedback?.outcome ?? ''); setSaved(false) }, [feedback?.approach, feedback?.outcome])
  async function save(value: LearningFeedback | null) {
    if (disabled || (value && !enabled)) return
    if (await onSave(value)) setSaved(true)
  }
  return <div className="text-xs leading-5">
    <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(value => !value)} className="rounded-sm text-ink-muted underline-offset-2 hover:text-indigo hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo">{feedback ? 'Edit explanation feedback' : 'Explanation feedback'}</button>
    {open ? <div id={id} className="mt-2 space-y-3 rounded-xl border border-line bg-paper-2 p-3">
      <p>Rate how it was explained; this does not mark the question understood.</p>
      {!enabled ? <p>Personalisation is paused. Turn it on in Personalise to save new explanation feedback.</p> : null}
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <label className="min-w-0">Method used in this reply<select value={approach} disabled={disabled || !enabled} onChange={event => { setApproach(event.target.value as ExplanationApproach | ''); setSaved(false) }} className={field}><option value="">Choose the method</option>{EXPLANATION_APPROACHES.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
        <label className="min-w-0">Your assessment<select value={outcome} disabled={disabled || !enabled} onChange={event => { setOutcome(event.target.value as LearningFeedback['outcome'] | ''); setSaved(false) }} className={field}><option value="">Choose an assessment</option><option value="helpful">This helped me understand</option><option value="not_helpful">Needs a clearer explanation</option><option value="incorrect">The answer may be incorrect</option></select></label>
      </div>
      <div className="flex flex-wrap gap-2"><button type="button" disabled={disabled || !enabled || !approach || !outcome} onClick={() => { if (approach && outcome) void save({ approach, outcome }) }} className="cly-chip !py-1 !text-xs">Save explanation feedback</button>{feedback ? <button type="button" disabled={disabled} onClick={() => void save(null)} className="cly-chip !py-1 !text-xs">Clear feedback</button> : null}</div>
      {saved ? <p role="status">Explanation feedback saved.</p> : null}
    </div> : null}
  </div>
}
