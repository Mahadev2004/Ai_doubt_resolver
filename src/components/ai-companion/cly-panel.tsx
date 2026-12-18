'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'

/**
 * Lets the dashboard shell reserve space for the Cly side panel instead of
 * letting it float over the page. Cly mounts deep inside each runner surface
 * (QA / VARC / DILR / CAT) and owns its own open state, so it reports that
 * state upward through this context and `DashboardShell` shifts `<main>`.
 *
 * The default value is an inert no-op so Cly still renders (as a plain
 * overlay) on any surface that is not wrapped in a provider.
 */
export type ClyPanelValue = {
  isOpen: boolean
  setOpen: (open: boolean) => void
  /**
   * Which width the surface Cly is mounted on asks for. Reported upward the
   * same way `isOpen` is, because the panel, the margin the shell reserves for
   * it and the rail the orb sits on are three places that must agree.
   */
  width: ClyPanelWidth
  setWidth: (width: ClyPanelWidth) => void
  /** True once the student has sent at least one message on this page. */
  hasAsked: boolean
  markAsked: () => void
}

const ClyPanelContext = createContext<ClyPanelValue>({
  isOpen: false,
  setOpen: () => {},
  width: 'wide',
  setWidth: () => {},
  hasAsked: false,
  markAsked: () => {},
})

export function ClyPanelProvider({ children }: { children: React.ReactNode }) {
  const [isOpen, setOpen] = useState(false)
  const [width, setWidth] = useState<ClyPanelWidth>('wide')
  // Sticky for the life of the page: once a student has asked something, the
  // "Need help?" nudge has done its job and must not re-arm.
  const [hasAsked, setHasAsked] = useState(false)
  const markAsked = useCallback(() => setHasAsked(true), [])
  const value = useMemo(
    () => ({ isOpen, setOpen, width, setWidth, hasAsked, markAsked }),
    [isOpen, width, hasAsked, markAsked],
  )
  return <ClyPanelContext.Provider value={value}>{children}</ClyPanelContext.Provider>
}

/** Share the deployed dashboard's existing panel state with an isolated copy.
 * This bridge owns no state and must not replace the host's shell provider.
 */
export function ClyPanelBridge({ value, children }: { value: ClyPanelValue; children: React.ReactNode }) {
  return <ClyPanelContext.Provider value={value}>{children}</ClyPanelContext.Provider>
}

export function useClyPanel(): ClyPanelValue {
  return useContext(ClyPanelContext)
}

/**
 * The two widths the docked panel comes in.
 *
 * `wide` is the default, for a page that is one column of question: QA, VARC,
 * a mock analysis. Cly takes the other half and has room for worked lines.
 *
 * `narrow` is for a page that is already two columns. DILR puts the set's
 * data beside the question, so a panel at the wide width leaves neither of
 * them enough to read; narrow keeps Cly legible and gives the set the space
 * back. The rail is slimmer with it, because a two-column page runs closer to
 * the right edge and the tab was reaching across the question card.
 *
 * Every measurement of one width lives on one line here, so the panel, the
 * margin the shell reserves for it, the rail the orb sits on and the padding a
 * page keeps clear for that rail can never drift apart.
 */
export type ClyPanelWidth = 'wide' | 'narrow' | 'compact'

/** What a surface asks for; the screen decides how much of it it gets. */
export type ClyRequestedPanelWidth = Exclude<ClyPanelWidth, 'compact'>

/**
 * How far the rail's paper bows out around the orb, measured from the seam:
 * the orb's own radius plus breathing room. Owned here rather than by the
 * launcher because a page reserving room for the tab has to know its full
 * reach, which is the seam plus this.
 */
export const CLY_TAB_BULGE_PX = 56

/**
 * The docked panel covers half the screen, so equations and diagrams have room to read
 * (asked for on 18 Dec 2026). Every width below shares it; they differ only in their rail.
 */
export const CLY_PANEL_SIZE = '50vw'

export const CLY_PANEL_WIDTHS: Record<
  ClyPanelWidth,
  {
    /** The panel's own width, applied to the `<aside>`. */
    widthClass: string
    /** The margin the dashboard shell holds open for it. */
    marginClass: string
    /** Distance of the seam — the orb's centre — from the right edge, closed. */
    rail: number
    /**
     * Right padding a page adds so the closed tab never lands on its content.
     * Must equal `rail + CLY_TAB_BULGE_PX`; stated as a literal class because
     * Tailwind reads these files for the classes it generates.
     */
    railReserveClass: string
  }
> = {
  wide: {
    widthClass: '!w-[50vw] !max-w-[50vw]',
    marginClass: 'lg:mr-[50vw]',
    rail: 72,
    railReserveClass: 'lg:pr-[128px]',
  },
  narrow: {
    widthClass: '!w-[50vw] !max-w-[50vw]',
    marginClass: 'lg:mr-[50vw]',
    rail: 44,
    railReserveClass: 'lg:pr-[100px]',
  },
  compact: {
    widthClass: '!w-[50vw] !max-w-[50vw]',
    marginClass: 'lg:mr-[50vw]',
    rail: 44,
    railReserveClass: 'lg:pr-[100px]',
  },
}

/**
 * Screen widths at which a surface's requested width applies. The panel itself is always half the
 * screen (CLY_PANEL_SIZE); these now pick only the closed tab's rail and the panel header's density.
 */
export const CLY_PANEL_ROOM_QUERIES = {
  /** Wide screens, from 1680 px. */
  wide: '(min-width: 1680px)',
  /** From 1440 px. */
  narrow: '(min-width: 1440px)',
} as const

export function resolveClyPanelWidth(
  requested: ClyRequestedPanelWidth,
  room: { wide: boolean; narrow: boolean },
): ClyPanelWidth {
  if (requested === 'wide' && room.wide) return 'wide'
  return room.narrow ? 'narrow' : 'compact'
}

/**
 * Which of those widths this screen has room for. Read with matchMedia, never
 * window.innerWidth: mobile browsers stretch innerWidth to the page's width
 * once anything overflows (see CLAUDE.md, Known Quirks).
 */
export function useClyPanelRoom(): { wide: boolean; narrow: boolean } {
  // Read at once in the browser, so a wide screen does not dock at the
  // compact width for a frame and then jump. Nothing that depends on it is
  // server-rendered: the panel docks, and the shell holds a margin for it,
  // only after the page is interactive.
  const [room, setRoom] = useState(() =>
    typeof window === 'undefined'
      ? { wide: false, narrow: false }
      : { wide: window.matchMedia(CLY_PANEL_ROOM_QUERIES.wide).matches, narrow: window.matchMedia(CLY_PANEL_ROOM_QUERIES.narrow).matches },
  )
  useEffect(() => {
    const wide = window.matchMedia(CLY_PANEL_ROOM_QUERIES.wide)
    const narrow = window.matchMedia(CLY_PANEL_ROOM_QUERIES.narrow)
    const sync = () => setRoom({ wide: wide.matches, narrow: narrow.matches })
    sync()
    wide.addEventListener('change', sync)
    narrow.addEventListener('change', sync)
    return () => {
      wide.removeEventListener('change', sync)
      narrow.removeEventListener('change', sync)
    }
  }, [])
  return room
}

/** The width in pixels the panel docks at (half the page), or 0 when it is not taking up space. */
export function clyDockedWidth(isOpen: boolean, _width: ClyPanelWidth = 'wide'): number {
  return isOpen && typeof document !== 'undefined' ? Math.round(document.documentElement.clientWidth / 2) : 0
}
