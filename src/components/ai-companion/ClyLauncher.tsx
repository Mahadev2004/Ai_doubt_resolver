'use client'

import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'

import { ClyOrb } from './ClyOrb'
import type { ClyOrbState } from './cly-orb-state'
import { CLY_PANEL_WIDTHS, CLY_TAB_BULGE_PX, useClyPanel } from './cly-panel'
import { cn } from '@/lib/utils'

/**
 * The Cly entry point: a rail down the right edge of the viewport with the orb
 * held in it, halfway down.
 *
 * Deliberately not a corner bubble. The band outboard of the orb is paper, so
 * the orb reads as part of the page's edge rather than as a widget floating on
 * top of it — a handle on a drawer that was always there. Pulling it opens the
 * panel; the orb travels to the panel's edge and stays at the same height
 * throughout, so the thing the student grabbed is the thing that opened.
 *
 * Idle is silent. After three minutes on one exercise the orb switches to the
 * "Need help?" nudge and stays there, because a student who has been on one
 * question that long is the one worth offering help to. Asking retires the
 * nudge for the rest of the page; opening and closing without asking does not.
 *
 * The orb is portalled to `<body>`. Its callers sit inside the dashboard
 * shell's `@container` wrapper, and `container-type` makes an element the
 * containing block for its `position: fixed` descendants — so rendered in
 * place, the rail would anchor to that wrapper and scroll away with the page
 * instead of staying against the viewport edge. The same is true of any
 * transform/filter/backdrop-filter ancestor a surface might add later, so the
 * portal keeps this correct regardless of where it is mounted.
 */

/** Rendered diameter of the orb held in the seam. */
const ORB_SIZE = 64
/** Matches the orb's travel transition, so the ring starts once it lands. */
const ORB_TRAVEL_MS = 500
/** How far the band bows out around the orb: its radius plus breathing room.
 *  Owned by `cly-panel` so a page can reserve room for the tab's full reach. */
const BULGE_RADIUS = CLY_TAB_BULGE_PX
/** Height of each S-bend that carries the edge out to the orb and back. */
const SHOULDER_HEIGHT = 94
/** How much of the orb's circle the edge wraps, in degrees. */
const ARC_SWEEP_DEGREES = 90
/** Where each S-bend's control points sit along its height. */
const SHOULDER_TENSION = 0.5
/** The rail's own top and bottom corners. */
const CORNER_RADIUS = 16
/** Drawn past the viewport edge so the outline's right side is never seen. */
const EDGE_BLEED = 4
/** The rail clears the top and bottom by the same 32px the window does, so
 *  neither state ever touches the edge of the screen. Matches `main`'s p-8. */
const RAIL_INSET = 32
/**
 * Open, the orb moves to the window's top left — above the conversation, with
 * the title beside it. Same size in both states: it is one object, not two.
 */
const ORB_TOP_OPEN = RAIL_INSET + 16 + ORB_SIZE / 2
/** The orb's inset from the open window's left edge, plus its own radius. */
function orbRightOpen(panelWidth: number): number {
  return panelWidth - (16 + ORB_SIZE / 2)
}
/** Time on one exercise before Cly offers help. */
const NUDGE_AFTER_MS = 3 * 60 * 1000
/** The orb's diameter in voice, and how far its centre sits above the
 *  viewport's bottom edge — clear of the composer, low in the panel. */
export const VOICE_ORB_SIZE = 72
/** Clearance between the orb's bottom edge and the composer above it. */
export const VOICE_ORB_GAP = 20

/**
 * The strip at the bottom of the conversation the orb sits over.
 *
 * The orb is fixed, so it does not push the transcript around — the panel has
 * to keep this much clear underneath it, or the last thing said ends up
 * behind it. Exported so the reserve and the orb cannot drift apart: it is
 * the orb's own height and gap, plus a little air so the last line does not
 * touch it.
 */
export const VOICE_ORB_RESERVE = VOICE_ORB_SIZE + VOICE_ORB_GAP + 24
/** Only until the panel reports where its composer is. */
const VOICE_ORB_FALLBACK_BOTTOM = 260


/**
 * The rail's outline, traversed anticlockwise from the top right.
 *
 * The inner edge runs straight down, an S-bend carries it out, it wraps the
 * orb on a circle concentric with it, and a second S-bend carries it back.
 *
 * The bends exist because a circle centred on the straight edge meets that
 * edge running horizontally, which is a corner. Each bend leaves the edge
 * travelling straight down and arrives at the circle along the circle's own
 * tangent, so both joins are smooth and the wrap stays round.
 */
function railPath(height: number, railWidth: number): string {
  const W = railWidth + BULGE_RADIUS + EDGE_BLEED
  const near = BULGE_RADIUS
  const cy = height / 2
  const R = BULGE_RADIUS
  const C = CORNER_RADIUS
  const theta = (ARC_SWEEP_DEGREES / 2) * (Math.PI / 180)
  // Where the wrap starts and ends on the orb's circle, and the circle's
  // tangent there — the direction each bend has to arrive and leave on.
  const wrapX = near - R * Math.cos(theta)
  const wrapRise = R * Math.sin(theta)
  const k = SHOULDER_HEIGHT * SHOULDER_TENSION
  // The handle leaving the circle points back along its tangent, which has a
  // rightward component. Left unchecked it lands right of the straight edge
  // and the bend leans inward before it turns out, so it is clamped to keep
  // every control point at or left of that edge: x then never increases.
  const reach = Math.min(k, (0.85 * (near - wrapX)) / Math.sin(theta))
  const tx = reach * Math.sin(theta)
  const ty = reach * Math.cos(theta)
  const topWrapY = cy - wrapRise
  const bottomWrapY = cy + wrapRise
  const bendStart = topWrapY - SHOULDER_HEIGHT
  const bendEnd = bottomWrapY + SHOULDER_HEIGHT
  return [
    `M ${W} 0`,
    `L ${near + C} 0`,
    `A ${C} ${C} 0 0 0 ${near} ${C}`,
    `L ${near} ${bendStart}`,
    `C ${near} ${bendStart + k}, ${wrapX + tx} ${topWrapY - ty}, ${wrapX} ${topWrapY}`,
    `A ${R} ${R} 0 0 0 ${wrapX} ${bottomWrapY}`,
    `C ${wrapX + tx} ${bottomWrapY + ty}, ${near} ${bendEnd - k}, ${near} ${bendEnd}`,
    `L ${near} ${height - C}`,
    `A ${C} ${C} 0 0 0 ${near + C} ${height}`,
    `L ${W} ${height}`,
    'Z',
  ].join(' ')
}

export function ClyLauncher({
  onClick,
  open = false,
  docked = true,
  voiceState = null,
  voiceConnecting = false,
  composerTop = null,
  voiceLevelRef,
  showHelpLabel = false,
  className,
}: {
  onClick: () => void
  /** The panel's own state. The rail stays mounted either way. */
  open?: boolean
  /**
   * The panel docks on the right (from 1024 px) rather than opening in the
   * page flow. Only a docked panel has an edge for the orb to travel to. An
   * inline panel renders the same orb in its own header, so the fixed rail
   * cannot cover the conversation or controls on a narrow screen.
   */
  docked?: boolean
  /**
   * Set while a voice session is running. The orb leaves the seam, grows,
   * and takes the centre of the panel above the composer — one orb doing the
   * talking, rather than a second one appearing in the conversation.
   */
  voiceState?: ClyOrbState | null
  /**
   * The voice session is still opening. The orb's place is held by a ring
   * that plainly reads as waiting, and the orb itself arrives when the
   * session is ready to be spoken to.
   */
  voiceConnecting?: boolean
  voiceLevelRef?: { current: number }
  /** Viewport y of the composer's top edge, measured by the panel. */
  composerTop?: number | null
  className?: string
  /** Home offers the original invitation immediately, without opening Cly. */
  showHelpLabel?: boolean
}) {
  const { hasAsked, width } = useClyPanel()
  // Both measurements the rail and the orb are placed against: how wide the
  // panel docks, and how far in from the right edge the seam sits.
  const { px: panelWidth, rail: railWidth } = CLY_PANEL_WIDTHS[width]
  const railSpan = railWidth + BULGE_RADIUS + EDGE_BLEED
  const [mounted, setMounted] = useState(false)
  const [dwellReached, setDwellReached] = useState(false)
  const [viewportHeight, setViewportHeight] = useState<number | null>(null)

  useEffect(() => setMounted(true), [])

  useEffect(() => {
    const measure = () => setViewportHeight(window.innerHeight)
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [])

  useEffect(() => {
    if (hasAsked) return
    const timer = setTimeout(() => setDwellReached(true), NUDGE_AFTER_MS)
    return () => clearTimeout(timer)
  }, [hasAsked])

  /**
   * The ring waits for the orb to arrive.
   *
   * Starting voice moves the orb from the seam down to its place above the
   * composer, over half a second. Showing the ring straight away meant the
   * orb never travelled — a ring simply appeared somewhere new. So the orb
   * makes the journey, and only then does it become the ring.
   */
  const [arrived, setArrived] = useState(false)
  useEffect(() => {
    if (!voiceConnecting) {
      setArrived(false)
      return
    }
    const timer = window.setTimeout(() => setArrived(true), ORB_TRAVEL_MS)
    return () => window.clearTimeout(timer)
  }, [voiceConnecting])

  if (!mounted) return null

  // An open inline text panel owns a header orb; its portalled launcher is
  // hidden below. A docked panel keeps the original edge-to-header journey.
  // Closed, the orb is the handle on the right edge. Open, it travels to the
  // window's top left and becomes its mark.
  const sidePanelOpen = open && docked
  const seamRight = sidePanelOpen ? orbRightOpen(panelWidth) : railWidth
  const nudging = !open && (showHelpLabel || (dwellReached && !hasAsked))
  const travel = 'transition-[top,right,width,height] duration-500 ease-out motion-reduce:transition-none'

  // In voice the orb is the conversation's centrepiece, so it is sized and
  // placed against the panel rather than the seam.
  const talking = Boolean(voiceState) && open
  const orbSize = talking ? VOICE_ORB_SIZE : ORB_SIZE
  // An inline panel spans the screen, so its centre is the screen's.
  const orbRight = talking
    ? (docked ? panelWidth / 2 - orbSize / 2 : `calc(50% - ${orbSize / 2}px)`)
    : seamRight - orbSize / 2
  // Sit the orb clear above the composer, from its measured edge.
  const orbTop = talking && composerTop !== null
    ? composerTop - VOICE_ORB_GAP - orbSize / 2
    : talking && viewportHeight !== null
      ? viewportHeight - VOICE_ORB_FALLBACK_BOTTOM
      : sidePanelOpen
        ? ORB_TOP_OPEN
        : '50%'

  return createPortal(
    <>
      {/* The rail is a surface of its own, not a gap: the band outboard of the
          seam is paper, so the seam reads as the join between the page and a
          tab rather than as a line drawn on the page. */}
      {/* The rail is the closed state's tab surface: one paper shape down the
          right edge, clear of the top and bottom, whose inner edge runs
          straight, eases out around the orb and eases back.

          One path rather than a stack of boxes, for two reasons: a shadow on
          separate boxes would fall on the seams between them, and the join
          between the straight edge and the circle needs a fillet, which a
          border-radius cannot express. That costs a measured height, hence the
          resize listener.

          Hidden while the panel is open: it is the same paper as the panel, so
          a full-height band beside an inset window reads as one shape running
          the whole height of the screen, which is the opposite of a window. */}
      {open || viewportHeight === null ? null : (
        <svg
          aria-hidden
          data-cly-rail
          width={railSpan}
          height={Math.max(SHOULDER_HEIGHT * 2 + BULGE_RADIUS * 2 + CORNER_RADIUS * 2, viewportHeight - RAIL_INSET * 2)}
          className="pointer-events-none fixed z-[49]"
          style={{
            right: -EDGE_BLEED,
            top: RAIL_INSET,
            filter: 'drop-shadow(0 1px 3px rgba(0, 0, 0, 0.08)) drop-shadow(0 1px 2px rgba(0, 0, 0, 0.06))',
          }}
        >
          <path
            d={railPath(
              Math.max(SHOULDER_HEIGHT * 2 + BULGE_RADIUS * 2 + CORNER_RADIUS * 2, viewportHeight - RAIL_INSET * 2),
              railWidth,
            )}
            className="fill-paper stroke-line"
            fill="var(--paper, #ffffff)"
            stroke="var(--line, rgba(44, 32, 143, 0.10))"
            strokeWidth={1}
          />
        </svg>
      )}

      {/* An inline text panel owns its header orb. Voice still uses this
          positioned orb above the composer, with transcript space reserved. */}
      {open && !docked && !talking ? null : <button
        type="button"
        data-cly-launcher
        onClick={onClick}
        aria-expanded={open}
        aria-label={open ? 'Close Cly' : nudging ? 'Need help? Chat with Cly' : 'Chat with Cly'}
        className={cn(
          'fixed z-[52] grid place-items-center rounded-full',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-clymber-600 focus-visible:ring-offset-2',
          travel,
          className,
        )}
        // While Cly is listening or talking the orb is a display, not a
        // control: the composer's own button ends the session.
        disabled={talking}
        style={{
          width: orbSize,
          height: orbSize,
          right: orbRight,
          top: orbTop,
          transform: 'translateY(-50%)',
        }}
      >
        {voiceConnecting && arrived ? (
          <span
            aria-hidden="true"
            className="animate-spin rounded-full border-[3px] border-line-2 border-t-indigo motion-reduce:animate-none"
            style={{ width: orbSize * 0.72, height: orbSize * 0.72 }}
          />
        ) : (
          <ClyOrb
            size={orbSize}
            state={voiceState ?? (nudging ? 'nudge' : 'idle')}
            levelRef={voiceLevelRef}
          />
        )}
      </button>}
    </>,
    document.body,
  )
}
