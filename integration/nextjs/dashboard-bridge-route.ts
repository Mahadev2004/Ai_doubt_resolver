import 'server-only'
import { handleClyDashboardBridge } from '@/lib/cly-tutor/resolve-cly-dashboard'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Install as src/app/(app)/api/cly-dashboard-bridge/route.ts in the full host. */
export async function POST(request: Request) { return handleClyDashboardBridge(request) }
