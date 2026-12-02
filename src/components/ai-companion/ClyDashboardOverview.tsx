import type { DashboardOverview } from '@/lib/cly-api'

export function ClyDashboardOverview({ overview, disabled, resuming, canResume, onResume, onSummary, onNextStep, onAsk }: {
  overview: DashboardOverview; disabled: boolean; resuming: boolean; canResume: boolean
  onResume: () => void; onSummary: () => void; onNextStep: () => void; onAsk: () => void
}) {
  const site = overview.siteProgress
  const doubt = overview.lastDoubt
  const tutor = overview.tutorProgress
  const metrics = site.status === 'included' ? [
    ['Questions attempted', site.questionsAttempted], ['Questions correct', site.questionsCorrect],
    ['Mocks completed', site.mocksCompleted], ['Study minutes', site.studyMinutes],
  ].filter((entry): entry is [string, number] => typeof entry[1] === 'number') : []
  return <section aria-label="Your progress overview" className="space-y-4">
    <div><p className="text-[11px] font-medium uppercase tracking-[0.1em] text-ink-muted">Your progress</p><h2 className="mt-1 text-[15px] font-semibold text-ink">{overview.greeting}</h2></div>
    {site.status === 'included' ? <div className="space-y-3 rounded-xl border border-line bg-paper-2 p-3.5">
      <p className="text-xs font-medium text-ink">{site.coverage === 'whole_site' ? 'Clymber progress · whole site' : `Clymber progress · ${site.scopeLabel}`}</p>
      {metrics.length ? <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-2 text-xs leading-5">{metrics.map(([label, value]) => <div key={label} className="contents"><dt className="text-ink-2">{label}</dt><dd className="font-medium tabular-nums text-ink">{value}</dd></div>)}</dl> : null}
      {site.latestMock ? <p className="text-xs leading-5 text-ink-2">Latest mock: {site.latestMock.label} · {site.latestMock.score} / {site.latestMock.maxScore}</p> : null}
      {site.focusTopics?.length ? <p className="text-xs leading-5 text-ink-2">Focus topics from Clymber: {site.focusTopics.join(', ')}</p> : null}
      <p className="text-[11px] leading-4 text-ink-muted">{site.coverage === 'partial' ? 'This covers the supplied part of your website activity. ' : ''}Updated {new Date(site.asOf).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}.</p>
    </div> : <p className="text-xs leading-5 text-ink-muted">This overview uses your saved Cly activity. Website-wide practice, mock scores and study time are not connected here.</p>}
    <div className="space-y-1 text-xs leading-5 text-ink-2"><p className="font-medium text-ink">Saved Cly activity</p><p>{tutor.discussed} {tutor.discussed === 1 ? 'question' : 'questions'} discussed · {tutor.understood} marked understood · {tutor.needsReview} {tutor.needsReview === 1 ? 'needs' : 'need'} review.</p><p className="text-ink-muted">Understanding is your own assessment.</p></div>
    {doubt ? <div className="space-y-2 rounded-xl border border-line bg-paper p-3.5"><p className="text-[11px] font-medium uppercase tracking-[0.1em] text-ink-muted">Last doubt</p><h3 className="text-sm font-semibold text-ink">{doubt.topic}</h3><p className="text-xs leading-5 text-ink-2">{doubt.label}</p><p className="text-[11px] leading-5 text-ink-muted">{doubt.status === 'understood' ? 'Marked understood' : doubt.status === 'needs_review' ? 'Needs review' : doubt.status === 'not_started' ? 'Not started' : 'In progress'}{doubt.interrupted ? ' · Last reply was interrupted' : ''} · {new Date(doubt.lastActivityAt).toLocaleDateString(undefined, { dateStyle: 'medium' })}</p>{canResume ? <button type="button" disabled={disabled || resuming} onClick={onResume} className="cly-chip">{resuming ? 'Opening your question…' : 'Continue last doubt'}</button> : <p className="text-xs leading-5 text-ink-muted">Open this question from practice to continue.</p>}</div> : <p className="rounded-xl border border-line p-3.5 text-sm leading-6 text-ink-2">No saved doubt yet. Open a practice question when you are ready, or ask Cly where to start.</p>}
    <div className="flex flex-wrap gap-2"><button type="button" onClick={onSummary} disabled={disabled} className="cly-chip">Summarize my progress</button><button type="button" onClick={onNextStep} disabled={disabled} className="cly-chip">What should I work on next?</button><button type="button" onClick={onAsk} disabled={disabled} className="cly-chip">Ask something else</button></div>
  </section>
}
