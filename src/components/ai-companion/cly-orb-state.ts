/**
 * `listening` and `speaking` are the voice states. Both are driven by the
 * real sound level, so a silent microphone looks silent — that is the point
 * of them over a canned loop.
 */
export type ClyOrbState = 'idle' | 'nudge' | 'thinking' | 'listening' | 'speaking'

export function getClyOrbStateTransition({
  previousState,
  nextState,
  nudgeStartedAt,
}: {
  previousState: ClyOrbState
  nextState: ClyOrbState
  nudgeStartedAt: number | null
}): { state: ClyOrbState; nudgeStartedAt: number | null } {
  return {
    state: nextState,
    nudgeStartedAt: nextState === 'nudge' && previousState === nextState ? nudgeStartedAt : null,
  }
}

/** Reduced motion skips the nudge's timed expansion, but it must still show
 * the settled invitation rather than an idle-looking first frame. */
export function getClyOrbReducedMotionPose(state: ClyOrbState): { nudgeElapsed: number } {
  return { nudgeElapsed: state === 'nudge' ? 1.7 : 0 }
}
