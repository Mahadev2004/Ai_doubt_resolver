import { useEffect, useSyncExternalStore } from 'react'
import { setLatexEngine } from '../../lib/math-transcript.mjs'

type Katex = typeof import('katex').default

/**
 * KaTeX is about 45% of the panel's script, and most turns show no equation. It is loaded once,
 * on the first render that shows an equation (or earlier through loadKatex), as its own chunk. Until then
 * an equation shows its source text; every equation re-renders when KaTeX arrives.
 */
let loaded: Katex | null = null
let loading: Promise<Katex> | null = null
const listeners = new Set<() => void>()

export function loadKatex(): Promise<Katex> {
  loading ??= import('katex').then(module => {
    loaded = module.default
    // Recovered equations in transcripts are checked from now on, as on the server.
    setLatexEngine(loaded)
    for (const listener of listeners) listener()
    return loaded
  }, error => {
    // A failed chunk download (offline, a deploy in between) may succeed on a later render.
    loading = null
    throw error
  })
  return loading
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
const snapshot = () => loaded

/** KaTeX when loaded, otherwise null; re-renders when it arrives. Server rendering sees the same. */
export function useKatexEngine(): Katex | null {
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}

/** Starts the download only once something on screen actually needs an equation rendered. */
export function useLoadKatex(needed: boolean): void {
  const katex = useKatexEngine()
  useEffect(() => { if (needed && !katex) loadKatex().catch(() => undefined) }, [needed, katex])
}

/** Text that may hold an equation: TeX, a dollar sign or a power. Plain prose has none of these. */
export const mayHoldMath = (value: string) => /[\\$^]/.test(value)
