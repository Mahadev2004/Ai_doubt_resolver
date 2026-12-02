# Gemini region relay (only if the tutor runs on Cloudflare)

Google's Gemini Developer API rejects requests that come from an unsupported location
(for example Hong Kong). Text calls fail with HTTP 400 `FAILED_PRECONDITION`, and the Live
voice WebSocket closes with code 1007. Cly shows these as `GEMINI_REGION` and
`LIVE_REGION_UNAVAILABLE`.

**When you need this:** only when the tutor service's Gemini calls run on Cloudflare, for
example inside a Durable Object. Cloudflare has no Durable Object locations in India, so
sessions from India are often created in Hong Kong. A normal Node server in India or another
Gemini-supported region does not need the relay.

## What it does

[`gemini-egress/`](gemini-egress/) is a small Worker with a placement hint for
`gcp:asia-south1` (Mumbai). It forwards only requests to `generativelanguage.googleapis.com`,
passes WebSocket upgrades straight through, and has no public URL. Your Worker reaches it
through a `GEMINI_EGRESS` service binding.

The Worker is named `ai-doubt-resolver-gemini-egress` so it never overwrites the testing
site's `cly-gemini-egress`.

## Wiring it into your Worker

```jsonc
// wrangler.jsonc of the Worker that runs the tutor
"services": [{ "binding": "GEMINI_EGRESS", "service": "ai-doubt-resolver-gemini-egress" }]
```

```js
// Where the tutor is constructed (for example a Durable Object constructor)
this.egress = env.GEMINI_EGRESS ?? null

// Text: route generateContent through the relay
textProvider: (config, args) => generateText(config, args, {
  fetchImpl: (url, init) => this.egress
    ? this.egress.fetch(new Request(url, { ...init, redirect: 'manual' }))
    : fetch(url, { ...init, redirect: 'manual' }),
}),

// Live voice: open the upstream WebSocket through the relay
// (convert the wss:// URL to https:// and send Upgrade: websocket)
const init = { headers: { Upgrade: 'websocket' }, signal, redirect: 'manual' }
const response = await (this.egress ? this.egress.fetch(new Request(httpsUrl, init)) : fetch(httpsUrl, init))
```

## Deploy

```bash
cd cloudflare/gemini-egress && npx wrangler deploy
```

Deploy the relay before the Worker that binds to it. In its logs, the `cly_gemini_egress`
event's `placement` should show a supported location such as `remote-BOM`, not `HKG`.
