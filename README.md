# Ai_doubt_resolver: Cly tutor, website integration build

Cly answers a learner's doubt about the CAT question they have open, in text or live voice,
using Gemini. This repository holds only what the real website needs:

- the Node tutor service (`server/`),
- the Cly companion UI (`src/components/ai-companion/`, `src/audio/`, `src/lib/`),
- the Next.js connection kit (`integration/nextjs/`),
- the public assets the UI loads (`public/`),
- an optional Cloudflare relay for Gemini region errors (`cloudflare/`).

It does **not** contain the testing module: no standalone test app, test page, demo
profiles, test question papers, mock launchers, screenshots or test suite. Those stay in the
separate testing repository, [Mahadev2004/AI_Tutor](https://github.com/Mahadev2004/AI_Tutor),
where phase 2 development continues.

Same tutor behaviour as the phase 1 testing site (Cly 1.6.6: slower teaching pace, full
solutions in one reply, voice stops on tab switch, clear Gemini region errors). The service's
health endpoint still reports the package version, 1.6.0.

## How the pieces fit

```
Browser (website page)
  └─ ClyTutorMount / ClyDashboardMount  (copied into the Next.js app)
       ├─ /api/cly-bridge, /api/cly-dashboard-bridge  (Next.js routes: sign the
       │     logged-in learner and the authorised question with CLY_SITE_SECRET)
       └─ /api/cly/*  and  /api/cly/live (WebSocket)  ── reverse proxy ──┐
                                                                         ▼
                                              Node tutor service (server/index.mjs)
                                                 ├─ SQLite learner store
                                                 └─ Gemini text + Gemini Live voice
```

## Set up

1. **Tutor service** (Node.js 24, 25 or 26):

   ```bash
   npm ci
   cp .env.example .env      # then fill GEMINI_API_KEY, CLY_PUBLIC_ORIGIN, CLY_SITE_SECRET
   npm start
   ```

   `CLY_MODE=site` needs an `https://` public origin, the Gemini provider and a
   `CLY_SITE_SECRET` of at least 32 characters. `npm run check:api` checks the key and models.
   `setup.sh` / `setup.bat` save the key into `.env` interactively; `start-cly.sh` /
   `start-cly.bat` install dependencies and start the service.

2. **Website:** follow [integration/README.md](integration/README.md). It lists which file goes
   where in the Next.js app, the bridge routes, the notes and dashboard sources you must bind,
   the scoped styles ([integration/cly-styles.css](integration/cly-styles.css)) and the
   release checklist.

3. **Proxy:** serve `/api/cly/*` (including the WebSocket `/api/cly/live`) from the same public
   origin as the website and forward it to the tutor service.

4. **Gemini billing:** the free tier allows only a handful of requests per minute. Enable
   billing (Tier 1 or above) on the Google AI Studio project before real learners use it.

## Docs

| Topic | File |
| --- | --- |
| Install into the website | [integration/README.md](integration/README.md) |
| Homepage (after login) panel | [docs/DASHBOARD_INTEGRATION.md](docs/DASHBOARD_INTEGRATION.md) |
| Layout on the website | [docs/WEBSITE_DISPLAY.md](docs/WEBSITE_DISPLAY.md) |
| Voices, teaching styles, conduct | [docs/VOICE_AND_BEHAVIOUR.md](docs/VOICE_AND_BEHAVIOUR.md) |
| Personalisation and learner memory | [docs/PERSONALISATION.md](docs/PERSONALISATION.md) |
| Microphone permissions | [docs/MICROPHONE_PERMISSIONS.md](docs/MICROPHONE_PERMISSIONS.md) |
| Gemini access errors | [docs/GEMINI_ACCESS_DIAGNOSTICS.md](docs/GEMINI_ACCESS_DIAGNOSTICS.md) |
| Region relay on Cloudflare | [cloudflare/README.md](cloudflare/README.md) |
| Licences | [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md), `docs/licenses/` |

## Voices and teaching styles

3 student voice choices: Achernar (default), Charon and Kore.
3 independent teaching styles: strict, moderate (default), soft. The selected speaker stays fixed. Replies in
English, Hindi or Hinglish. Voice stops on its own when the learner switches tab or minimises
the window.

## Taking updates from the testing repository

The files here keep the same paths as in AI_Tutor, so a phase 2 change can be copied across
file by file. Only these files differ from AI_Tutor:

- `server/index.mjs`: no test-launcher import or test-page messages.
- `server/curriculum.mjs`: starts with an empty question bank when the test packs are absent.
- `package.json`: only service and typecheck scripts (dependencies unchanged, so
  `package-lock.json` still matches).
- `tsconfig.json`, `.env.example`, `start-cly.*`, `scripts/setup.mjs`, the docs and the
  Cloudflare relay name.
