import 'server-only'
import { getCurrentUser } from '@/lib/auth'
import { getAiCompanionUsage } from '@/lib/ai-companion/server'
import { createClyDashboardBridgeHandler } from './dashboard-bridge'
import { resolveClySiteDashboard } from './site-dashboard-source'

/** Real global Cly policy; omit domain instead of pretending Home is QA. */
export const handleClyDashboardBridge = createClyDashboardBridgeHandler({
  getCurrentUser,
  getAvailability: user => getAiCompanionUsage({ user }),
  resolveSiteProgress: resolveClySiteDashboard,
  origin: () => process.env.CLY_SITE_ORIGIN,
  secret: () => process.env.CLY_SITE_SECRET,
})
