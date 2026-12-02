# Gemini access and session reliability investigation

The public Cloudflare review deployment reported LIVE_CONFIG_REJECTED, WebSocket 1007 during setup, with zero input audio frames. Successful sessions used the same configured model. A separate typed request was rejected. These observations do not establish that the account tier is the root cause.

This source change preserves separate text and voice paths, adds bounded parsing of provider errors, records only allowlisted error categories/status/field names, and distinguishes explicit billing/tier restrictions, invalid keys, model access, quota, and request/precondition errors. Unknown 1007/400 responses remain ambiguous. Never log raw Google messages, keys, URLs, question text, learner profiles, or audio. It does not change the model, tier, credentials, or automatically spend additional quota.

## Operator checks
- `npm run check:api`: metadata only, no generation.
- `npm run check:api -- --generate`: opt-in minimal and structured synthetic text generation. These two requests consume project quota and contain no learner data.
- In AI Studio inspect the project linked to the configured key, its Billing and Rate Limits pages, and the configured models' availability. Never copy the API key into an issue or repository.
- For HTTP 400 or 403 and WebSocket 1007, do not blindly retry or switch to a paid model. Distinguish explicit error facts from generic rejection.
- Run the test suite in the AI_Tutor testing repository on the supported Node version before copying a change here.

Cloudflare 1.6.2's deployment-specific adapters and ticket persistence were previously packaged separately; this change is based on repository 1.6.0. Integrate the provider change with the deployed source package (server/live-core.mjs on Cloudflare), then run deployment acceptance tests before updating the public version. No production deployment is implied by this commit.

## Root cause found (2026-12-02)

The Cloudflare failures came from **where the request was sent from**, not from the tier, key or model.
Every Gemini call in the review Worker is made inside the `ClyReviewer` Durable Object. The failing
reviewer's Durable Object had been created in Cloudflare's Hong Kong (HKG) data center, and the Gemini
Developer API doesn't serve requests from Hong Kong. Google answers with HTTP 400 `FAILED_PRECONDITION`
for text and closes the Live socket with code 1007 during setup. Sessions whose Durable Object was in a
supported location worked with the same model and key.

Fix: Gemini traffic now goes through the `cly-gemini-egress` Worker, which is pinned to `gcp:asia-south1`
(see [cloudflare/README.md](../cloudflare/README.md)). The `unsupported_location` category in
`server/gemini-errors.mjs` identifies this failure directly from now on.
