'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { History, X } from 'lucide-react'
import { api, errorMessage, type PastConversation, type QuestionUsage, type DashboardUsage } from '@/lib/cly-api'

const pill = 'inline-flex shrink-0 items-center gap-1.5 rounded-full border border-line-2 bg-paper px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-paper-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo disabled:cursor-not-allowed disabled:opacity-40'

function ClyDialog({ open, title, description, onClose, children }: { open: boolean; title: string; description: string; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement | null>(null)
  useEffect(() => {
    const node = dialog.current
    if (!open || !node) return
    node.showModal()
    return () => { if (node.open) node.close() }
  }, [open])
  if (!open) return null
  return <dialog ref={dialog} aria-label={title} onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation() }} onCancel={event => { event.preventDefault(); onClose() }} onClick={event => { if (event.target === event.currentTarget) onClose() }} className="m-auto max-h-[min(80dvh,720px)] w-[min(92vw,640px)] max-w-none overflow-hidden rounded-2xl border border-line bg-paper p-0 text-ink shadow-xl backdrop:bg-black/25">
    <div className="flex max-h-[min(80dvh,720px)] flex-col">
      <header className="flex shrink-0 items-start justify-between gap-3 border-b border-line px-5 py-4">
        <div className="min-w-0"><h2 className="text-[15px] font-semibold">{title}</h2><p className="mt-1 text-xs leading-5 text-ink-muted">{description}</p></div>
        <button type="button" autoFocus onClick={onClose} aria-label={`Close ${title.toLowerCase()}`} className="cly-icon-button"><X aria-hidden="true" className="size-4" /></button>
      </header>
      <div className="min-h-0 overflow-y-auto overscroll-contain">{children}</div>
    </div>
  </dialog>
}

/** A scope change, close, or unmount invalidates every in-flight read. */
function useScopedResource<T>(questionId: string | null, endpoint: string) {
  const [open, setOpen] = useState(false)
  const [data, setData] = useState<T | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [revision, setRevision] = useState(0)
  const generation = useRef(0)
  const abort = useRef<AbortController | null>(null)
  const question = useRef(questionId); question.current = questionId
  const close = useCallback(() => { ++generation.current; abort.current?.abort(); setOpen(false) }, [])
  useEffect(() => { close(); setData(null); setError(null); setLoading(false) }, [questionId, close])
  useEffect(() => {
    if (!open || !questionId) return
    const token = ++generation.current
    const controller = new AbortController(); abort.current = controller
    setLoading(true); setError(null); setData(null)
    void api<T>(endpoint, { signal: controller.signal })
      .then(result => { if (generation.current === token && question.current === questionId) setData(result) })
      .catch(error => { if (generation.current === token && !controller.signal.aborted) setError(errorMessage(error)) })
      .finally(() => { if (generation.current === token) setLoading(false) })
    return () => { ++generation.current; controller.abort() }
  }, [open, questionId, endpoint, revision])
  return { open, setOpen, close, data, loading, error, retry: () => setRevision(value => value + 1), generation }
}

export function ClyPastChatsButton({ questionId, disabled, compact = false, mode = 'question', onSelect }: { questionId: string | null; disabled: boolean; compact?: boolean; mode?: 'question' | 'dashboard'; onSelect: (id: string, signal: AbortSignal) => Promise<boolean> }) {
  const dashboard = mode === 'dashboard'
  const resource = useScopedResource<{ conversations: PastConversation[] }>(dashboard ? 'dashboard' : questionId, dashboard ? '/dashboard/conversations' : `/conversations?questionId=${encodeURIComponent(questionId ?? '')}`)
  const [selecting, setSelecting] = useState<string | null>(null)
  const selectionAbort = useRef<AbortController | null>(null)
  const close = useCallback(() => { selectionAbort.current?.abort(); resource.close() }, [resource.close])
  useEffect(() => { if (!resource.open) setSelecting(null) }, [resource.open])
  useEffect(() => () => { selectionAbort.current?.abort() }, [questionId, mode])
  async function select(id: string) {
    if (selecting || disabled) return
    const token = resource.generation.current
    const controller = new AbortController(); selectionAbort.current = controller
    setSelecting(id)
    await onSelect(id, controller.signal)
    if (resource.generation.current !== token) return
    setSelecting(null)
    // The main panel owns request errors and keeps the previous conversation
    // intact when a saved chat cannot be restored.
    resource.close()
  }
  return <>
    <button type="button" onClick={() => resource.setOpen(true)} disabled={disabled || (!dashboard && !questionId)} className={`${pill}${compact ? ' !px-2' : ''}`}><History aria-hidden="true" className="size-3.5" />Past chats</button>
    <ClyDialog open={resource.open} onClose={close} title="Past chats" description={dashboard ? "Your saved progress conversations. Select one to continue." : "Your saved conversations for this question. Select one to continue."}>
      {resource.loading ? <p role="status" className="px-5 py-8 text-center text-sm text-ink-muted">Loading past chats…</p> : null}
      {resource.error ? <div role="alert" className="space-y-3 p-5"><p className="text-sm text-rose-ink">{resource.error}</p><button type="button" onClick={resource.retry} className="cly-chip">Try loading again</button></div> : null}
      {resource.data && !resource.data.conversations.length ? <p className="px-5 py-8 text-center text-sm text-ink-muted">No past chats yet. Your saved {dashboard ? 'progress conversations' : 'conversations for this question'} will appear here.</p> : null}
      {resource.data?.conversations.length ? <ul className="divide-y divide-line">{resource.data.conversations.map(chat => <li key={chat.id}><button type="button" disabled={Boolean(selecting) || disabled} onClick={() => void select(chat.id)} className="flex w-full flex-col gap-2 px-5 py-4 text-left transition-colors hover:bg-paper-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo disabled:cursor-wait disabled:opacity-50"><span className="line-clamp-2 break-words text-sm leading-6">{chat.preview || 'Conversation without messages'}</span><span className="text-xs leading-5 text-ink-muted">{new Date(chat.updatedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })} · {chat.messageCount} messages{selecting === chat.id ? ' · Opening…' : ''}</span></button></li>)}</ul> : null}
    </ClyDialog>
  </>
}

export function ClyUsageButton({ questionId, disabled, mode = 'question' }: { questionId: string | null; disabled: boolean; mode?: 'question' | 'dashboard' }) {
  const dashboard = mode === 'dashboard'
  const resource = useScopedResource<{ usage: QuestionUsage | DashboardUsage }>(dashboard ? 'dashboard' : questionId, dashboard ? '/dashboard/usage' : `/usage?questionId=${encodeURIComponent(questionId ?? '')}`)
  const usage = resource.data?.usage
  return <>
    <button type="button" disabled={disabled || (!dashboard && !questionId)} onClick={() => resource.setOpen(true)} className="shrink-0 rounded-sm font-medium text-indigo underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo disabled:opacity-40">Usage</button>
    <ClyDialog open={resource.open} onClose={resource.close} title="Usage" description={dashboard ? "Recorded activity in Cly home" : "Recorded activity for this question"}>
      {resource.loading ? <p role="status" className="px-5 py-8 text-center text-sm text-ink-muted">Loading usage…</p> : null}
      {resource.error ? <div role="alert" className="space-y-3 p-5"><p className="text-sm text-rose-ink">{resource.error}</p><button type="button" onClick={resource.retry} className="cly-chip">Try loading again</button></div> : null}
      {usage ? <div className="space-y-4 p-5"><dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-3 text-sm"><dt>Saved conversations</dt><dd className="text-right font-semibold tabular-nums">{usage.conversations}</dd><dt>Your messages</dt><dd className="text-right font-semibold tabular-nums">{usage.learnerMessages}</dd><dt>Text replies</dt><dd className="text-right font-semibold tabular-nums">{usage.textReplies}</dd><dt>Voice replies</dt><dd className="text-right font-semibold tabular-nums">{usage.voiceReplies}</dd></dl><p className="border-t border-line pt-4 text-xs leading-5 text-ink-muted">These counts show saved activity in this tutor. They do not show API charges, remaining credits or your Clymber plan allowance.</p></div> : null}
    </ClyDialog>
  </>
}
