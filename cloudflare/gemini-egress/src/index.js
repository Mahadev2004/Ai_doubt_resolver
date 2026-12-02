// Cly Gemini egress Worker.
//
// Durable Objects are pinned to the Cloudflare data center where they were
// first created. For learners in India that is often Hong Kong (HKG), and the
// Gemini Developer API refuses requests from Hong Kong ("User location is not
// supported for the API use" -> HTTP 400 for text, close code 1007 for Live).
//
// This Worker has an explicit placement hint (see wrangler.jsonc) so it always
// runs in a Gemini-supported region. The main `cly` Worker reaches it only via
// the GEMINI_EGRESS service binding; it has no public route.

const GOOGLE_HOST = 'generativelanguage.googleapis.com'

export default {
  async fetch(request) {
    const url = new URL(request.url)
    if (url.protocol !== 'https:' || url.hostname !== GOOGLE_HOST) {
      return new Response('Not found', { status: 404 })
    }
    const placement = request.headers.get('cf-placement') || 'unknown'
    const upgrade = request.headers.get('upgrade')?.toLowerCase() === 'websocket'
    // Never log the URL: the Live endpoint carries the API key in its query.
    console.info(JSON.stringify({ event: 'cly_gemini_egress', kind: upgrade ? 'live' : 'text', placement, colo: request.cf?.colo ?? null }))

    // WebSocket upgrade: pass the request straight through so the socket is
    // proxied end to end back to the Durable Object.
    if (upgrade) return fetch(request)

    const response = await fetch(request)
    const headers = new Headers(response.headers)
    headers.set('x-cly-egress', placement)
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
  },
}
