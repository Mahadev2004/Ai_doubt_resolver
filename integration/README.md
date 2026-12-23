# Connect Cly tutor 1.16.1 to Clymber

## AI_Tutor parity update (10 December 2026)

This integration build now matches the testing repository's approved cartoon-avatar renderer and 84 × 84 px advisor size (AI_Tutor commit `06991d55dd122df2d7fedeba7fef6cf6da7cd735`). Achernar, Puck and Charon retain their three original cartoons. The 64px liquid-glass header orb and closed launcher are unchanged. Photo deformation is not used.

- Copy the entire companion subtree, including `ClyDoubtLog.tsx`, and `src/lib/doubt-log.ts` into the host's matching `src/lib/doubt-log.ts` path. Copy the audio subtree and `public/audio/phoneme-worker.mjs` if supporting the opt-in experimental recognizer; default playback is acoustic and requires no model download. Preserve the scoped host styles and existing Next.js bridge mounts.
- Doubt log uses the existing authenticated `/session`, `/questions` and `/conversations` endpoints. It preserves question authorization and hint/explanation filtering. It shows saved text and voice transcripts with question, topic, equations and interruption flags and exports via browser Save as PDF. No additional audio storage. Existing history limit is 40 chats per question.
- **Product scope:** the dashboard bridge may have no authorized question IDs; in that case the learner must open an authorized question to export its log. A full account-wide cross-topic archive requires a separate host-authorized history contract; do not bypass question access or hint-mode filtering to imitate the demo.
- ADR-specific production Node service, signed host identity, database, lazy KaTeX loading, reviewed visuals and cost settings are retained. Do not replace these with the standalone review Worker or demo login.
- Run `npm ci`, `npm run typecheck`, `npm run typecheck:integration` and `npm run test:integration-regression` before shipping. Verify voice, all three avatars, 84px sizing, account switching, question access, Hindi/math PDF printing and existing host layout in staging.

## 1.16.1 integration update

- Deploy the Node service with `data/reviewed-visuals.json`; the reviewed diagram lookup matches exact question wording (independent of site IDs). Signed explain-mode questions can supply their own validated reviewed visuals. See [reviewed visuals](../docs/REVIEWED_VISUALS.md). Do not expose the data or reference solutions to the browser.
- Copy the updated audio and companion components together. The board session keeps validated saved visuals, automatic focus and reviewed state changes in one place. Visual revalidation preserves focus, hidden targets and Venn region indices.
- `CLY_VOICE_IDLE_SECONDS` defaults to 90 seconds of quiet, with a notice before closure; set 0 to disable. This is separate from package allowances and signed-session expiry. The global duration cap remains optional (`CLY_VOICE_MAX_SECONDS=0`). Audio bursts are dropped and only sustained flooding ends the session. Usage diagnostics stay server-side.
- The production Node service, website bridge and SQLite storage remain in place. The Cloudflare preview and standalone test infrastructure are not ported. Run the expanded regression suite and staging acceptance tests before production deployment.

## 1.15.0 integration update

Deploy the updated Node service and host companion together: voice protocol adds guided_cue, reply_stopped/reply_resumed, stop_reply and question_activity. Preserve the existing signed bridge, authorization, stable student identity, database and host mounts. The test-only page and Cloudflare review worker are not included.

- Copy the entire companion subtree (including ClyVisual and use-question-activity), `packages/half-board` and `packages/small-pictures` at the website's root (see [packages/](../packages/README.md)), and src/audio including guided-timeline.ts. The UI retains the existing mount props.
- The live board uses provider tool calls and approximate caption-aligned focus; the exact reviewed CAT seating set has validated state recovery. Other sets remain model-generated, subject to validation. No answer disclosure is permitted in hint-only mode.
- The service retains native Gemini audio/STT and browser echo cancellation. Recognized stop commands are deterministic; Stop reply clears queued playback without closing voice. Foreign caption handling is conservative, not speaker identification.
- Retain server-only secrets; do not place GEMINI_API_KEY or the signing secret in client code. Do not deploy this change to production until the host typecheck, regression checks and live microphone/visual acceptance tests pass.
- Run npm ci, npm run typecheck, npm run typecheck:integration and npm run test:integration-regression. Exercise the signed question and dashboard bridges, hints, logout, Hindi/Hinglish, interruption and diagram updates in staging.

This repository is the website integration build of Cly: the tutor service, the companion UI and these Next.js connection files. The local test host (demo profiles, test papers and the test page) is kept in the separate AI_Tutor testing repository and is not part of this build. The files in `nextjs/` connect the tutor to the **complete, signed-in Clymber website**, using its current question and authorized teaching material. They retain the original Cly entry and layout rather than installing the standalone demo page inside the site.

The supplied Cly export contains the question/companion interfaces, but not the complete authentication, database, content catalogue or a separate notes/CMS implementation. The adapter uses the existing question interfaces directly. The separate notes source must be bound in the real website. This repository update is not a deployment to Clymber.

Version 1.3.0 follows the supplied screenshots for Montserrat typography, the `#5036ff` violet, starter prompts and header/footer presentation while retaining the original orb, rail and panel geometry. Past chats, reply feedback, latest-text retry and Usage now have working defaults backed by the tutor service. Host overrides remain available.

## 1. Install the files in the full website

For 1.6.0, the companion subtree also includes `ClyLearningPreferences.tsx`. Copy it with the updated API types/audio hook and Node backend. Personal teaching memory uses the stable signed `sub` already supplied by the host bridge; never use a browser-provided student ID to choose it. Every website/app client must reach the same durable tutor store with that identity for cross-device continuity. No native app client is added here. Keep the host's identity-driven `refreshKey`/bridge reauthorization and logout behavior: the companion clears cached preferences and transient overrides while reauthorizing. See [PERSONALISATION.md](../docs/PERSONALISATION.md).

For 1.5.0, copy the updated shared API types, companion/audio sources and **both** mounts with the Node service. `ClyTutorMount` and `ClyDashboardMount` now accept `defaultTeachingStyle="soft"`, `"moderate"` or `"strict"`, plus an independent `defaultVoice`. The default speaker is Achernar, and students may choose Charon or Kore in Personalise. Set any old host voice override and deployed CLY_VOICE to Achernar if present. These are delivery preferences, not answer permissions; existing hint/explanation authorization remains in effect. The production panel stays clean and does not expose the local testing controls. See [voice and conduct behavior](../docs/VOICE_AND_BEHAVIOUR.md), including the limits of speech moderation and the future sample-based voice integration.

Paths in the first column are relative to this repository. Keep the original host's `src/components/ai-companion/` modules: the wrapper still uses their availability and dashboard-panel contracts.

| Repository file or directory | Destination in the full Clymber app |
| --- | --- |
| `src/components/ai-companion/` — entire subtree, including `ClyHistoryControls`, CSS module and math renderer | `src/components/cly-tutor/` |
| `integration/nextjs/ClyTutorMount.tsx` | `src/components/cly-tutor/ClyTutorMount.tsx` |
| `integration/nextjs/resolve-cly-question.ts` | `src/lib/cly-tutor/resolve-cly-question.ts` |
| `integration/nextjs/question-bridge.ts` | `src/lib/cly-tutor/question-bridge.ts` |
| `integration/nextjs/site-materials.ts` | `src/lib/cly-tutor/site-materials.ts` |
| `integration/nextjs/website-question-materials.ts` | `src/lib/cly-tutor/website-question-materials.ts` |
| `integration/nextjs/site-note-source.ts` | `src/lib/cly-tutor/site-note-source.ts` |
| `integration/nextjs/connect-cly.ts` | `src/lib/cly-tutor/connect-cly.ts` |
| `integration/nextjs/bridge-route.ts` | `src/app/(app)/api/cly-bridge/route.ts` |
| `src/audio/` | `src/audio/` |
| `src/lib/cly-api.ts` and `src/lib/math-types.ts` | Same paths under the host's `src/lib/` |
| `public/audio/pcm16-worklet.js` | Same public path |
| `public/ai-companion/cly-orb.png` | Same public path |

Review existing destination files before merging. The copied components use relative imports within their own subtree, so the new namespace does not point the launcher back at the old panel. They still use the host's compatible `@/lib/utils` and `@/lib/brand-tokens`. Keep the existing host implementations where compatible.

Update the Node tutor service with the UI and bridge files. The new controls require its conversation-list, feedback, retry and usage endpoints; copying only the component would leave them disconnected.

Install any missing runtime dependencies used by these components: React/React DOM, `lucide-react` and `katex`, plus matching TypeScript types where needed. Use the versions supported by the complete app; do not replace its whole package manifest with the standalone manifest. The separate tutor Node service uses this repository's own manifest and lockfile.

Load `katex/dist/katex.min.css` once in the host if it is not already present. Add the scoped `.cly-chip`, `.cly-icon-button`, `.cly-math-display`, `.cly-math-inline` and `.cly-reply` rules from `integration/cly-styles.css`, and ensure the host's Tailwind scan includes `src/components/cly-tutor/`. Preserve the website's theme, typography and layout. The math renderer is local to Cly; the host's shared `mock-test/MathText` does not need replacement.

A local copy of Montserrat is in `public/fonts/montserrat-latin-variable.woff2`, with its license in `docs/licenses/montserrat-OFL.txt`. Keep the complete website's existing Montserrat setup if present; only copy the font and its `@font-face` rule if the host needs them. Match Cly's existing violet token to `#5036ff` where needed without replacing unrelated global site tokens. Panel widths, breakpoints and orb/composer dimensions remain those of the original component. See [WEBSITE_DISPLAY.md](../docs/WEBSITE_DISPLAY.md) for the screenshot reference and responsive preview.

## 2. Read question material from the website

`resolve-cly-question.ts` binds the bridge to the functions present in the original export:

- `openAiCompanionConversation` keeps the host's learner availability and entitlement checks, and opens/creates its existing conversation record.
- `resolveQaAiCompanionContext` / `resolveCatAiCompanionContext` resolve the current question and attempt.
- `resolveAiCompanionTurnMode`, `aiCompanionModeSeesAnswer` and `buildAiCompanionProviderEvidencePacket` determine which answer material the learner may currently see.
- `getQaSubtopicForTrack` and `normalizeQaTrack` load the authored QA catalogue question. The adapter checks its fingerprint against the authorized context before using its extra hints.

The resulting tutor context includes the question, options and relevant passage/directions, the learner's recorded answer/verdict when available, and permitted teaching material. In hint mode, only the authorized first hint is included. In explanation mode, authored QA hints and solution steps are included; available CAT QA option explanations are included as well. These are loaded from the website's source, not copied into the demo question bank.

The adapter currently supports **QA practice and submitted CAT QA review**. It rejects active CAT tests, VARC/DILR, figure assets needing image interpretation and content beyond its reviewed size limits. A selected quote is learner input, not an answer key or authority to reveal a solution.

## 3. Bind the separate notes source

The exact extension point is `src/lib/cly-tutor/site-note-source.ts`:

```ts
export const resolveAdditionalClySiteNotes: ClySiteNoteResolver | undefined = undefined
```

That `undefined` is deliberate: the export contained no separate notes/CMS loader. Replace it with the website's real **server-side, authenticated** notes implementation. No imaginary endpoint or local substitute note bank is supplied.

The `ClySiteNoteResolver` contract is defined in `site-materials.ts`:

| Input | Meaning |
| --- | --- |
| `userId` | Verified user from the host login |
| `contentUnitId`, `contentFingerprint` | Authorized question identity/version |
| `topic` | Current resolved topic |
| `mode` | `hint` or `explain`, determined by the host |
| `request` | Validated QA or CAT question locator |

Return `{ status, materials }`. Each material is `{ id, title, content, access }`, where `access` is `hint` or `explain`. The loader must check the user's access to the actual note/course and return excerpts relevant to this question. Use `hint` only for material the learner may already see before answer reveal; otherwise use `explain`. The bridge filters explanation-only excerpts out of hint mode.

| Status | Meaning |
| --- | --- |
| `included` | Relevant authorized notes were returned |
| `question_only` | The source is connected, but has no relevant authorized note for this question |
| `not_configured` | A separate notes source is not installed |

On the **Next.js host**, set:

```dotenv
CLY_REQUIRE_SITE_NOTES=true
```

This prevents a question connection from succeeding with an unconfigured notes source. It does not require a note to exist for every question: a connected source can legitimately return `question_only`. With strict notes disabled, the authored question/hint/solution material still works while additional notes report `not_configured`. A configured loader that fails is an error, not a silent fallback.

The combined authored-material and notes budget is **six excerpts**, each at most **4,000 characters**, with at most **12,000 characters** total content. IDs are limited to 256 characters and titles to 160. Conflicting IDs and oversized content fail validation; equations are not silently cut in half. Select concise excerpts inside the host loader to stay within the combined budget.

The source is read when the question connection opens or refreshes. Source changes affect the signed question version; reopening Cly or changing `refreshKey` reloads the current material. This is not a continuous CMS subscription. New notes do not require model training, and the browser does not submit note text, crawl URLs or choose the authoritative source.

## 4. Keep the original access and panel

Use `ClyTutorMount` in the existing question view. It accepts the original `handle`, `context`, `questionLabel`, `refreshKey`, `enabled`, `initialAvailability` and `section` shapes. It also exports the name `ClyCompanion` and the `useClyCompanion` hook for callers retaining their original JSX name.

For an existing mount, keep its current values and change the import:

```tsx
import {
  ClyCompanion,
  useClyCompanion,
} from '@/components/cly-tutor/ClyTutorMount'

// Inside the existing question component:
const cly = useClyCompanion()

// Keep the host's existing AiCompanionSelectable around its question content,
// using the same cly.askAboutSelection handoff.
<ClyCompanion
  handle={cly}
  context={context}
  questionLabel={questionLabel}
  refreshKey={refreshKey}
  enabled={enabled}
  initialAvailability={initialAvailability}
  section={section}
/>
```

`context`, availability and the other values above are the existing host values, not new client-provided answers or identities. The wrapper supports the original context type and applies the narrower QA/CAT QA support described above.

Keep the DashboardShell's existing `ClyPanelProvider`. `ClyPanelBridge` forwards its value to the copied tutor components; it does not create a second layout owner. Do not wrap this mount in an unrelated new provider.

Default behavior remains the original closed edge orb, selected-text “Ask Cly” handoff, “Asking about” chip, Cly header, Past chats/New chat pills, one-line composer, Enter-to-send and voice controls. The panel uses the original desktop dock/inline mobile behavior. Opening the orb starts the signed question connection. Changing question or review state refreshes it; obsolete results cannot take over the current panel. Closing or switching the question stops active voice.

The bridge response includes `{ token, questionId, mode }`, where mode is `hint` or `explain`. `connect-cly.ts` passes that mode to `ClyTutorMount`, which forwards it as `turnMode` to the tutor. Until the current connection completes, or if an older bridge omits the mode, the wrapper uses `hint`. Explanation mode shows the screenshot's three review prompts; hint mode shows safe question-understanding/first-step prompts. This presentation setting does not grant solution access: the signed question context and server checks remain authoritative.

The open mobile panel hides the floating edge rail to prevent it from overlapping the inline conversation. Its orb appears in the header when idle and in the existing voice slot during voice. The closed entry and desktop travel retain the original behavior; check the result in the full host theme rather than assuming pixel-identical output.

`showProgressControls`, `showPreferences` and `showSendButton` are false by default and are not enabled by the site wrapper. Only the separate testing repository's local host turns them on.

### Saved chats, reply controls, Usage and host overrides

When no override is supplied, **Past chats** loads this learner's nonempty conversations for the current question from the tutor service. Choosing one restores it in the main panel and allows the learner to continue. Records and previews are filtered to the current authorized mode.

Helpful/not-helpful feedback is saved per reply and can be toggled or cleared; it does not mark a question understood. **Try again** appears only for the latest eligible completed text reply identified by the server. The server uses that reply's stored prompt, mode and context, replaces the answer on success and clears its feedback. It does not add another learner message or doubt count, and a failed retry leaves the old answer intact. Voice replies are not regenerated through this control.

The default **Usage** dialog reports saved conversation/message counts for this learner and question, including text/voice reply counts. Empty chats are excluded. It is not token accounting, a billing page, a remaining-quota estimate or a full-site activity report. A Gemini retry can use provider quota even though it replaces an answer and leaves these saved message counts unchanged.

The wrapper exposes `renderHeaderActions` and `renderFooterActions`; both receive `{ disabled, voiceActive }`. Each supplied slot replaces the corresponding default, so the host can retain its actual Past chats and Usage controls without duplicate buttons. Their dependencies and callbacks must still be wired to the complete host.

The tutor service stores its own conversations and activity is not automatically reconciled with the old host's history or billing. Passing an old history button does not make new tutor chats appear in that history. An integration that needs one history view must explicitly connect the two storage contracts.

`onAttemptChanged` is accepted for compatibility with existing callers, but this tutor does not reveal or end an active website attempt. The original access/layout contract is preserved; legacy history, billing and attempt mutations are not automatically migrated.

### Connection and logout lifecycle

Mount one active question owner per browser session. `connect-cly.ts` serializes cookie-changing question exchanges so a slow old connection cannot overwrite a newer question's session. It discards superseded results; this is not support for simultaneous independent question sessions sharing one cookie.

Call and await `disconnectCly()` from the host logout flow before navigating away. It waits for a pending exchange and invalidates queued opens before clearing the tutor session. Closing the panel or tab alone is not logout. Site sessions last 15 minutes; reopening Cly from the signed-in question page renews the scoped session.

## 5. Run the tutor behind the website's origin

Use Node.js 24 for the tutor service. Keep one public origin: reverse-proxy `/api/cly/*`, including the WebSocket `/api/cly/live`, to the Node service. Keep `/api/cly-bridge` on Next.js. HTTPS is required outside localhost. Demo mode is a loopback-only test host.

Configure the tutor service:

```dotenv
CLY_MODE=site
CLY_PROVIDER=gemini
CLY_PUBLIC_ORIGIN=https://clymber.in
CLY_SITE_SECRET=<same random signing secret as the Next.js host>
GEMINI_API_KEY=<Gemini Developer API key>
```

Configure the Next.js host:

```dotenv
CLY_SITE_ORIGIN=https://clymber.in
CLY_SITE_SECRET=<same random signing secret as the tutor service>
CLY_REQUIRE_SITE_NOTES=true
```

Use the actual production origin if it differs. Generate the signing secret once with:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Keep both secrets server-only; neither belongs in `NEXT_PUBLIC_`. The signing secret is separate from the Gemini key. The service binds `127.0.0.1` by default; use `CLY_HOST=0.0.0.0` only when the deployment's network/proxy configuration requires it.

The bridge accepts only a small question locator, checks the exact configured origin and obtains identity through `getCurrentUser()`. It issues a short-lived, one-use signed token. The tutor validates that token and exchanges it for an opaque `HttpOnly`, `SameSite=Strict` session cookie, with `Secure` in site mode. Tokens are readable, not encrypted, so unrevealed answers stay out of hint contexts. Do not put tokens in URLs, storage or logs.

### Microphone access on phones and laptops

**Voice permission requirement:** preserve the native microphone request when the student taps voice on a phone, tablet or laptop. Do not replace the first request with a settings-only notice. Follow [MICROPHONE_PERMISSIONS.md](../docs/MICROPHONE_PERMISSIONS.md) for permission states, embedding/HTTPS requirements, browser limitations and the device acceptance checks. The current tutor already requests audio access; this requirement must survive host and app integration.

## 6. Symbolic equations and saved conversations

`ClyMarkdown`, `ClyMathText` and `cly-math-segments` preserve multiline expressions and render LaTeX with KaTeX inside the existing message rows. Inline `\(...\)`, display `\[...\]`, dollar delimiters and math-specific code fences are supported. The renderer handles a conservative subset of obvious undelimited expressions; ordinary prose and currency are not rewritten into guessed mathematics.

During Gemini Live voice, `show_math` lets the model send exact LaTeX and an optional short caption. The server validates it and emits a `math` event for the current assistant turn. Cly displays the equation while speech stays natural. Up to four bounded equations are allowed per turn. A real model/tool test is needed to assess whether the selected Gemini model reliably uses it.

Transcript records carry the displayed equations as `math` snippets. SQLite stores them in `cly_messages.math_json`; an older database gets that column when the store opens. Restored conversations show the same equation cards. Tool cancellations remove pending cards, and interrupted turns remain marked as interrupted. Equation display does not certify that the response is mathematically correct or fully heard.

From 1.4.3, include `src/lib/math-transcript.mjs` and its `math-transcript.d.mts` declaration when copying the tutor components. This shared normalizer recovers explicit function-like equation payloads accidentally emitted as transcript text before Markdown splits the response. The Live service uses it for assistant transcript updates and persistence; the UI also repairs the display of older saved replies. It validates a small known format without evaluating code, bounds the expression size, and leaves ordinary prose/code intact. Rebuild the host as well as the tutor service when applying this fix.

Version 1.3.0 also adds `cly_messages.feedback` if missing and creates `cly_reply_retries` when opening the store. This is an additive migration: existing conversations, math and progress remain. Stop the service and back up its SQLite database before upgrading. No database reset or old host-history import is required for the new default controls.

## 7. Validate the complete host before release

`npm run typecheck` checks the companion sources. `npm run typecheck:integration` checks the actual wrapper/bridge against declared contracts from the partial export. Those declarations are test fixtures, not replacements to copy into production.

After installing into the complete website:

- Run its own typecheck/build with the real auth, content and panel modules.
- Verify signed-out, unavailable and unentitled learners cannot bootstrap a question; confirm hint mode does not expose answer-only material.
- Open the original orb from QA and submitted CAT QA, select text through the existing Ask Cly action, switch questions quickly, close/reopen, and log out.
- Check authored hints/solutions and the bound notes source. With strict notes enabled, deliberately leave the source unconfigured once and confirm bootstrap fails; then bind it and check an authorized note and a legitimate `question_only` result.
- Check the desktop dock and mobile inline layout in the host theme, including header/composer usability at 320 px. Keep the default panel clean.
- Restore and continue a saved conversation through Past chats, change/clear feedback, retry the latest eligible text reply without increasing saved learner-message/doubt counts, and inspect Usage's recorded-activity scope. If host slots override these controls, check the real host callbacks as well.
- Make a real Gemini text and voice request, render fractions/aligned equations, interrupt playback and confirm the microphone closes. Reopen a saved conversation to check persisted equations.

Automated tests and simulated browser voice do not establish real Gemini account access, teaching quality, pronunciation or a successful live Clymber deployment.

## Homepage after student login

Version 1.4.0 adds **`ClyDashboardMount`** for the signed-in homepage. It uses the same closed curved rail and purple **Need help?** orb, then opens an actual progress overview and last-doubt card. The student decides whether to continue that question, ask for a summary or make another request. The mount does not open the panel, microphone or a model reply automatically.

Follow [DASHBOARD_INTEGRATION.md](../docs/DASHBOARD_INTEGRATION.md) for its additional installation table and source contract. Install the new dashboard bridge at **`/api/cly-dashboard-bridge`** on Next.js, alongside the existing question bridge. Bind **`site-dashboard-source.ts`** to the real authenticated overall-progress loader. That source is deliberately `undefined` in this partial export; unconfigured mode is explicitly labelled as tutor-only activity, and an installed loader failure is reported.

Both context types use the updated shared **`connect-cly.ts`** queue and the same logout function. Mount one active Cly owner per view. The new question bridge saves an authorized `resumeRequest`; Continue rechecks it through the existing question authorization flow and uses the fresh question ID. The mount supports in-place resumption with **Back to progress**, or a host-owned navigation callback. Old records without a safe locator cannot be resumed automatically.

Update the Node service as well as the UI and bridges. Dashboard conversations have their own scoped endpoints and storage; they do not create fake questions or increase question-doubt counts. The existing question-mode wrapper and its selected-text flow remain available.

## Data and progress scope

The service keys questions, messages, transcripts and progress to the verified learner. Tutor activity covers discussions and explicit progress choices, not automatic mastery. Homepage Cly can additionally use a separately labelled website snapshot from the new authorized server-only loader. This is not an automatic import of all Clymber records: the complete host must bind that loader, identify its coverage and omit measurements it does not have.

Keep `runtime/cly.sqlite` on a persistent volume. The pilot is a single-process service; multiple replicas need coordinated persistence and sessions. Raw microphone recordings and the Gemini key are not written to SQLite. Text, authorized context and microphone audio are sent to Google in real Gemini mode.

The store provides `deleteUserData(userId)` for a trusted account-erasure task. Connect it only through the host's authorized deletion workflow. It removes the learner's tutor records and sessions; it does not delete unrelated website records.


### Voice duration and private telemetry

Version 1.15.0 removes the fixed three-minute product cap. By default CLY_VOICE_MAX_SECONDS=0; a positive server-side value can set a temporary global cap. Existing deployments must remove the old 180-second environment override or set it to 0. Authenticated session expiry and provider/safety limits remain enforced. Future package allowances must be calculated and enforced by the authenticated backend, not by a client-supplied duration. Provider token counts, modality usage and disconnect diagnostics stay in server logs; student Usage shows only saved activity counts, not API charges or plan credit. Requested geometry uses labeled vertices, lengths and angle arcs with symbolic math. Caption-based highlighting continues after explicit pointing; speech timing is approximate without provider word timestamps. The reviewed CAT chord diagram and seating set have deterministic recovery; other diagrams remain model-generated and validated. Deploy the matching UI and backend together and verify in staging before rollout.

When updating the teaching board, also copy `src/lib/diagram-intent.mjs` and `src/lib/diagram-intent.d.mts` to the host alongside the other shared tutor library files.
