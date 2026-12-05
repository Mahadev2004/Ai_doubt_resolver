'use client'

import { useEffect, useRef } from 'react'

import { CLY_ORB_COLORS } from '@/lib/brand-tokens'
import { cn } from '@/lib/utils'
import { getClyOrbReducedMotionPose, getClyOrbStateTransition, type ClyOrbState } from './cly-orb-state'
import styles from './ClyOrb.module.css'

/**
 * The animated Cly orb, ported from the "Animated Orb for Chatbot" handoff.
 *
 * Two of the handoff's three states are implemented: `idle` (the resting
 * presence) and `thinking` (the heartbeat + ripples shown while a reply is in
 * flight). The "Need help?" nudge is not built — it depends on per-task
 * "time stuck" state the orb has no access to.
 *
 * Motion is authored against a 600px orb; every value below is scaled by
 * `size / 600` so the same component serves the launcher and the smaller
 * in-chat indicator.
 *
 * Frames are written straight to the DOM through refs rather than React
 * state — this runs at 60fps and must not re-render the tree. Only
 * transform/opacity/filter are touched, so no layout is invalidated.
 */

const AUTHORED_DIAMETER = 600
/**
 * Surface- and float-intensity factors from the handoff. Both scale only the
 * deltas, so 0 lands on a clean static orb. Ship at 1; 0.6-0.8 is the useful
 * range if it ever reads as too busy.
 */
const LIFE = 1
const FLOAT = 1

/** Heartbeat period for the thinking pulse, in seconds. */
const BEAT = 1.5

function osc(t: number, period: number, phase: number): number {
  return Math.sin((t / period) * 2 * Math.PI + phase)
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

/** The slight overshoot is the point — it reads as "offering". */
function easeOutBack(x: number): number {
  const c1 = 1.70158
  const c3 = c1 + 1
  return 1 + c3 * (x - 1) ** 3 + c1 * (x - 1) ** 2
}

function easeOutCubic(x: number): number {
  return 1 - (1 - x) ** 3
}

/** Raised-cosine bump: 0 at both edges of the window, 1 in the middle. */
function bump(t: number, from: number, len: number): number {
  const u = (t - from) / len
  if (u <= 0 || u >= 1) return 0
  return Math.sin(Math.PI * u) ** 2
}

export function ClyOrb({
  size,
  state = 'idle',
  levelRef,
  glow = true,
  className,
}: {
  /** Rendered diameter in px. Everything else scales from this. */
  size: number
  state?: ClyOrbState
  /**
   * The halo and bloom around the sphere. On at the launcher's size, where
   * they are the orb's presence; off inline in the thread, where at 28px they
   * are just a smudge behind a small mark.
   */
  glow?: boolean
  /**
   * Live loudness, 0 to 1, for the two voice states. A ref rather than a
   * prop: this changes every frame and must never re-render the tree.
   */
  levelRef?: { current: number }
  className?: string
  voice?: string
  paused?: boolean
}) {
  const stageRef = useRef<HTMLDivElement | null>(null)
  const haloRef = useRef<HTMLDivElement | null>(null)
  const bloomRef = useRef<HTMLDivElement | null>(null)
  const ringRefs = useRef<Array<HTMLDivElement | null>>([null, null])
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const surfaceRef = useRef<HTMLDivElement | null>(null)
  const iridescentRef = useRef<HTMLDivElement | null>(null)
  const iridescentBRef = useRef<HTMLDivElement | null>(null)
  const artRef = useRef<HTMLImageElement | null>(null)
  const blobRefs = useRef<Array<HTMLDivElement | null>>([null, null, null])
  const specularRef = useRef<HTMLDivElement | null>(null)
  // Read inside the frame loop so every frame uses the committed visual state.
  const labelRef = useRef<HTMLDivElement | null>(null)
  const stateRef = useRef<ClyOrbState>(state)
  // Timestamp the entry into `nudge` so the expand plays from 0 rather than
  // snapping to wherever the shared clock happens to be.
  const nudgeStartRef = useRef<number | null>(null)
  const prefersReducedMotionRef = useRef(false)
  /** The level, eased. Raw amplitude is jittery and reads as a twitch. */
  const smoothLevelRef = useRef(0)
  // Held indirectly so a new ref object never restarts the frame loop, which
  // would reset the float clock and snap the orb.
  const levelSourceRef = useRef(levelRef)
  levelSourceRef.current = levelRef
  const drawStaticFrameRef = useRef<(() => void) | null>(null)

  useEffect(() => {
    const next = getClyOrbStateTransition({
      previousState: stateRef.current,
      nextState: state,
      nudgeStartedAt: nudgeStartRef.current,
    })
    stateRef.current = next.state
    nudgeStartRef.current = next.nudgeStartedAt
  }, [state])

  useEffect(() => {
    const k = size / AUTHORED_DIAMETER
    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    prefersReducedMotionRef.current = prefersReducedMotion

    let raf = 0
    const start = performance.now()

    const draw = (now: number) => {
      // Frozen clock under reduced motion still renders a finished-looking orb.
      const T = prefersReducedMotion ? 3 : (now - start) / 1000
      const thinking = stateRef.current === 'thinking'
      const listening = stateRef.current === 'listening'
      const speaking = stateRef.current === 'speaking'
      const boosted = thinking || speaking || listening || stateRef.current === 'nudge'

      // Rises quickly so a word lands on the beat, falls slowly so the orb
      // settles instead of flickering between syllables.
      const raw = listening || speaking ? clamp01(levelSourceRef.current?.current ?? 0) : 0
      const prev = smoothLevelRef.current
      const level = prev + (raw - prev) * (raw > prev ? 0.35 : 0.08)
      smoothLevelRef.current = level

      // --- idle float, shared by every state ---
      const y = (osc(T, 6, 0) * 15 + osc(T, 12, 0.9) * 6) * k * FLOAT
      const x = (osc(T, 12, 0) * 7 + osc(T, 4, 1.4) * 2.5) * k * FLOAT
      const breathe = 1 + osc(T, 6, 1.2) * 0.011 * FLOAT
      const rot = osc(T, 12, 0) * 1.4 * FLOAT

      // --- surface life ---
      const shimmer = bump(T % 12, 6, 6)
      const saturate = 1 + (osc(T, 6, 0.4) * 0.09 + osc(T, 3, 1.8) * 0.04 + shimmer * 0.07) * LIFE
      const brightness = 1 + (osc(T, 4, 2.1) * 0.03 + shimmer * 0.035) * LIFE
      const hue = (osc(T, 12, 0.5) * 7 + osc(T, 4, 2.2) * 3) * LIFE

      // --- expand: driven by the nudge's one-shot in-transition, or by the
      //     thinking heartbeat (envelope held at 1.0, per the handoff's
      //     production simplification) ---
      const nudging = stateRef.current === 'nudge'
      if (nudging && nudgeStartRef.current === null) nudgeStartRef.current = T
      if (!nudging) nudgeStartRef.current = null

      const wave = thinking ? ((1 - Math.cos((T / BEAT) * 2 * Math.PI)) / 2) ** 1.4 : 0
      const nudgeElapsed = prefersReducedMotion
        ? getClyOrbReducedMotionPose(stateRef.current).nudgeElapsed
        : nudging && nudgeStartRef.current !== null ? T - nudgeStartRef.current : 0
      // The invitation holds at full expand for as long as the student stays.
      const nudgeExpand = nudging ? easeOutBack(clamp01(nudgeElapsed / 1.7)) : 0
      // Cly's voice swells the orb; the student's draws it inward and taut,
      // so the two are never mistaken for each other.
      const voiceExpand = speaking ? level * 0.85 : listening ? -level * 0.3 : 0
      const expand = nudging ? nudgeExpand : wave * 0.55 + voiceExpand
      const scale = breathe * (1 + expand * 0.14)
      const lift = y - expand * 10 * k

      if (labelRef.current) {
        // Reveal starts 0.45s into the expand and runs 1.05s. The letter-spacing
        // settling inward is most of the character — do not drop it.
        const reveal = nudging ? easeOutCubic(clamp01((nudgeElapsed - 0.45) / 1.05)) : 0
        labelRef.current.style.opacity = String(reveal)
        labelRef.current.style.letterSpacing = `${(1 - reveal) * 3}px`
        labelRef.current.style.transform =
          `translate(${x}px, ${lift}px) scale(${(1 + expand * 0.14) * (0.94 + reveal * 0.06)}) translateY(${(1 - reveal) * 14 * k}px)`
      }


      if (bodyRef.current) {
        bodyRef.current.style.transform = `translate(${x}px, ${lift}px) scale(${scale}) rotate(${rot}deg)`
      }
      if (surfaceRef.current) {
        // Cly's voice lights the surface; the student's cools it slightly.
        const voiceBrightness = speaking ? level * 0.16 : listening ? -level * 0.05 : 0
        const voiceSaturate = speaking ? level * 0.2 : listening ? level * 0.1 : 0
        surfaceRef.current.style.filter =
          `saturate(${saturate + voiceSaturate}) brightness(${brightness + voiceBrightness}) hue-rotate(${hue}deg)`
      }
      if (haloRef.current) {
        const haloBase = boosted ? 0.7 : 0.55
        const haloShimmer = boosted ? 0.25 : 0.2
        haloRef.current.style.opacity = String(haloBase + shimmer * haloShimmer + expand * 0.35)
        haloRef.current.style.transform = `translate(${x}px, ${lift}px) scale(${1 + (y / (15 * k || 1)) * -0.03 + shimmer * 0.05 + expand * 0.14})`
      }
      if (bloomRef.current) {
        bloomRef.current.style.opacity = String(0.5 + shimmer * 0.18 + expand * 0.3)
        // Parallax: the bloom tracks the orb at 0.6x its own drift.
        bloomRef.current.style.transform = `translate(${x * 0.6}px, ${lift * 0.6}px) scale(${1 + expand * 0.12})`
      }
      // The artwork counter-rotates against the body's own rotation, which reads
      // as the sphere turning rather than tilting.
      if (artRef.current) {
        artRef.current.style.transform = `rotate(${osc(T, 12, 0) * -2}deg) scale(1.02)`
      }
      if (iridescentRef.current) {
        // Two turns per 12s loop.
        iridescentRef.current.style.transform = `rotate(${(T / 12) * 720}deg) scale(${1 + osc(T, 4, 0.4) * 0.06})`
        iridescentRef.current.style.opacity = String(0.36 + osc(T, 6, 1.3) * 0.08)
      }
      if (iridescentBRef.current) {
        // One turn per 12s loop, the other way.
        iridescentBRef.current.style.transform = `rotate(${(T / 12) * -360}deg)`
      }

      // Each blob is a wide slow arc plus a faster smaller one, so the surface
      // never settles into a readable rhythm. Size and opacity swell too — that
      // is what makes colour well up through the surface rather than slide
      // across it. Size is driven by scale() rather than width/height so no
      // layout is animated.
      const blobs = [
        {
          x: 52 + (osc(T, 12, 0) * 22 + osc(T, 4, 0.8) * 7) * LIFE,
          y: 46 + (osc(T, 6, 1.6) * 18 + osc(T, 3, 2.1) * 6) * LIFE,
          base: 78, grow: osc(T, 6, 0.7) * 10 * LIFE,
          opacity: 0.5 + osc(T, 4, 1.9) * 0.12 * LIFE,
        },
        {
          x: 36 + (osc(T, 6, 2.2) * 16 + osc(T, 4, 0.3) * 6) * LIFE,
          y: 30 + (osc(T, 12, 1.1) * 13 + osc(T, 3, 1.7) * 5) * LIFE,
          base: 56, grow: osc(T, 4, 2.4) * 9 * LIFE,
          opacity: 0.55 + osc(T, 6, 0.2) * 0.14 * LIFE,
        },
        {
          x: 32 + (osc(T, 4, 1.5) * 18 + osc(T, 12, 2.9) * 8) * LIFE,
          y: 68 + (osc(T, 12, 2.4) * 15 + osc(T, 6, 0.5) * 6) * LIFE,
          base: 66, grow: osc(T, 12, 1.4) * 12 * LIFE,
          opacity: 0.32 + osc(T, 3, 2.6) * 0.09 * LIFE,
        },
      ]
      blobs.forEach((blob, index) => {
        const node = blobRefs.current[index]
        if (!node) return
        const dx = ((blob.x - 50) / 100) * size
        const dy = ((blob.y - 50) / 100) * size
        node.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(${(blob.base + blob.grow) / blob.base})`
        node.style.opacity = String(blob.opacity)
      })

      if (specularRef.current) {
        // Moves least of anything on the surface — that is what fixes the light
        // source and keeps the orb reading as a solid sphere.
        const sx = 40 + (osc(T, 12, 0.6) * 7 + osc(T, 4, 2.5) * 3) * LIFE
        const sy = 26 + (osc(T, 6, 2.8) * 5 + osc(T, 3, 1.2) * 2) * LIFE
        const dx = ((sx - 50) / 100) * size
        const dy = ((sy - 50) / 100) * size
        specularRef.current.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) rotate(-18deg)`
        specularRef.current.style.opacity = String((0.5 + osc(T, 6, 1.1) * 0.12 + shimmer * 0.15) * (0.4 + 0.6 * LIFE))
      }

      // --- ripple rings: one leaves every half-beat, only while thinking ---
      ringRefs.current.forEach((node, index) => {
        if (!node) return
        if (!thinking && !listening && !speaking) {
          node.style.opacity = '0'
          return
        }
        const p = (((T % BEAT) / BEAT) + index * 0.5) % 1
        if (listening) {
          // Rings travel inward and only exist while there is sound to show,
          // so silence is visibly silence.
          const gather = 1.38 - p * 0.38
          node.style.transform = `translate(${x * 0.7}px, ${lift * 0.7}px) scale(${gather})`
          node.style.opacity = String(p ** 2 * 0.5 * level)
          return
        }
        const reach = speaking ? 0.42 + level * 0.5 : 0.42
        const strength = speaking ? 0.2 + level * 0.5 : 0.45
        node.style.transform = `translate(${x * 0.7}px, ${lift * 0.7}px) scale(${1 + p * reach})`
        node.style.opacity = String((1 - p) ** 2 * strength)
      })

      if (!prefersReducedMotion) raf = requestAnimationFrame(draw)
    }

    function drawStaticFrame() {
      draw(performance.now())
    }

    drawStaticFrameRef.current = drawStaticFrame

    raf = requestAnimationFrame(draw)

    // Don't burn frames on a tab nobody is looking at.
    const onVisibility = () => {
      cancelAnimationFrame(raf)
      if (!document.hidden && !prefersReducedMotion) raf = requestAnimationFrame(draw)
    }
    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      cancelAnimationFrame(raf)
      document.removeEventListener('visibilitychange', onVisibility)
      if (drawStaticFrameRef.current === drawStaticFrame) drawStaticFrameRef.current = null
    }
  }, [size])

  // The normal RAF loop reads stateRef on its next frame; restarting it would
  // reset the float clock and visibly snap the orb. Reduced-motion mode has no
  // follow-up RAF, so redraw exactly one static frame when the state commits.
  useEffect(() => {
    if (prefersReducedMotionRef.current) drawStaticFrameRef.current?.()
  }, [size, state])

  // Blur radii are authored at 600px; below roughly 120px several of them round
  // toward zero and the orb loses its softness, so each gets a 1px floor.
  const blur = (authored: number) => `${Math.max(1, (authored / AUTHORED_DIAMETER) * size).toFixed(2)}px`

  return (
    <div
      ref={stageRef}
      aria-hidden="true"
      className={cn(styles.stage, className)}
      style={
        {
          position: 'relative',
          width: size,
          height: size,
          '--d': `${size}px`,
          '--halo-color': state === 'idle' || state === 'listening' ? CLY_ORB_COLORS.haloIdle : CLY_ORB_COLORS.haloActive,
          '--bloom-color': CLY_ORB_COLORS.bloom,
          '--ring-stroke': `${Math.max(1, (2 / AUTHORED_DIAMETER) * size).toFixed(2)}px`,
          '--blur-3': blur(3),
          '--blur-10': blur(10),
          '--blur-30': blur(30),
          '--blur-34': blur(34),
          '--blur-42': blur(42),
          '--blur-46': blur(46),
          '--blur-60': blur(60),
          '--blur-70': blur(70),
        } as React.CSSProperties
      }
    >
      {glow ? <div ref={haloRef} className={styles.halo} /> : null}
      {glow && state !== 'idle' ? <div ref={bloomRef} className={styles.bloom} /> : null}
      {state === 'thinking' || state === 'listening' || state === 'speaking' ? (
        <>
          <div ref={(node) => { ringRefs.current[0] = node }} className={styles.ring} />
          <div ref={(node) => { ringRefs.current[1] = node }} className={styles.ring} />
        </>
      ) : null}
      <div ref={bodyRef} className={styles.body}>
        <div ref={surfaceRef} className={styles.surface}>
          {/* The geometry is inline as well as in the stylesheet: a CSS module
              arrives with its JavaScript chunk, and for the frame before it
              lands this image would otherwise paint at its natural size — a
              violet slab across the page. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            ref={artRef}
            src="/ai-companion/cly-orb.png"
            alt=""
            width={size}
            height={size}
            className={styles.art}
            style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }}
          />
          <div ref={iridescentRef} className={styles.iridescent} />
          <div ref={iridescentBRef} className={styles.iridescentB} />
          <div ref={(node) => { blobRefs.current[0] = node }} className={cn(styles.blob, styles.blobA)} />
          <div ref={(node) => { blobRefs.current[1] = node }} className={cn(styles.blob, styles.blobB)} />
          <div ref={(node) => { blobRefs.current[2] = node }} className={cn(styles.blob, styles.blobC)} />
          <div ref={specularRef} className={styles.specular} />
          <div className={styles.rim} />
        </div>
      </div>
      {/* Sits outside the orb's clip and filter so the type is not blurred or
          blended with the surface. Font size tracks the diameter (10.3%), per
          the handoff. */}
      {state === 'nudge' ? (
        <div
          ref={labelRef}
          className={styles.label}
          style={{ fontSize: `${(size * 0.103).toFixed(1)}px` }}
        >
          Need help?
        </div>
      ) : null}
    </div>
  )
}
