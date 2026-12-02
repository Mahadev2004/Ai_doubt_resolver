import 'server-only'
import { createHmac, randomBytes } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/auth'
import { parseQuestionRequest, resolveClyBridgeQuestion } from '@/lib/cly-tutor/resolve-cly-question'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Install as src/app/(app)/api/cly-bridge/route.ts in the FULL host app. */
export async function POST(request: NextRequest) {
  const headers = { 'cache-control': 'no-store' }
  // Configure the public origin; do not infer trust from caller-controlled
  // forwarded headers. Browser POSTs must come from this exact origin.
  const trustedOrigin = process.env.CLY_SITE_ORIGIN
  if (!trustedOrigin || request.headers.get('origin') !== trustedOrigin) {
    return NextResponse.json({ error: 'Untrusted request origin.' }, { status: 403, headers })
  }
  const user = await getCurrentUser()
  if (!user?.id) return NextResponse.json({ error: 'Please sign in.' }, { status: 401, headers })
  const secret = process.env.CLY_SITE_SECRET ?? ''
  if (Buffer.byteLength(secret, 'utf8') < 32 || Buffer.byteLength(secret, 'utf8') > 4096) {
    return NextResponse.json({ error: 'Cly connection is not configured.' }, { status: 503, headers })
  }
  // Question locators are tiny; reject oversized bodies before parsing them.
  const reader = request.body?.getReader()
  const chunks: Uint8Array[] = []
  let bytes = 0
  if (!reader) return NextResponse.json({ error: 'Question context is required.' }, { status: 400, headers })
  try {
    while (true) {
      const part = await reader.read()
      if (part.done) break
      bytes += part.value.byteLength
      if (bytes > 4096) { await reader.cancel(); return NextResponse.json({ error: 'Question locator is too large.' }, { status: 413, headers }) }
      chunks.push(part.value)
    }
    const locator = parseQuestionRequest(JSON.parse(Buffer.concat(chunks).toString('utf8')))
    if (!locator) return NextResponse.json({ error: 'Invalid question locator.' }, { status: 400, headers })
    const question = await resolveClyBridgeQuestion(user, locator)
    const profile = user as { name?: unknown; displayName?: unknown }
    const candidate = typeof profile.displayName === 'string' ? profile.displayName : typeof profile.name === 'string' ? profile.name : 'Learner'
    const name = candidate.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim().slice(0, 80) || 'Learner'
    const now = Math.floor(Date.now() / 1000)
    const payload = { sub: user.id, name, iat: now, exp: now + 60, nonce: randomBytes(24).toString('base64url'), questions: [question] }
    const json = JSON.stringify(payload)
    if (Buffer.byteLength(json, 'utf8') > 64 * 1024) return NextResponse.json({ error: 'Question context is too large.' }, { status: 413, headers })
    const encoded = Buffer.from(json, 'utf8').toString('base64url')
    const signature = createHmac('sha256', secret).update(`cly-site-v1.${encoded}`).digest('base64url')
    return NextResponse.json({ token: `cly-site-v1.${encoded}.${signature}`, questionId: question.id, mode: question.mode }, { headers })
  } catch {
    // Never echo a host record, signing secret, provider exception or token.
    return NextResponse.json({ error: 'Cly could not open this question. Check host access and the adapter limits.' }, { status: 403, headers })
  } finally {
    reader.releaseLock()
  }
}
