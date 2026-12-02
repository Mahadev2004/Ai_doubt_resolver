import 'server-only'
import type { ClySiteDashboardResolver } from './dashboard-bridge'

/**
 * Bind the complete website's authenticated progress loader here. The partial
 * Cly export has per-question/attempt interfaces, but no dashboard aggregator
 * or complete attempt schema. Do not substitute guessed database queries.
 *
 * The supplied userId comes only from getCurrentUser(). Return a fresh,
 * bounded snapshot, label partial coverage explicitly, and omit unknown
 * metrics. A missing binding gives the explicit tutor-only fallback. A bound
 * loader that throws or returns stale data fails the connection visibly.
 */
export const resolveClySiteDashboard: ClySiteDashboardResolver | undefined = undefined
