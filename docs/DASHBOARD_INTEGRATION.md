# Cly on the signed-in homepage · 1.4.0

## Student experience

Mount homepage Cly on the page students see after signing in. It uses the existing curved rail on the right edge and the original purple orb, with **Need help?** immediately visible. The panel starts closed. Opening it loads an overview of recorded progress, followed by the last doubt the student actually discussed. It does not open a microphone, start speech, resume a question or generate a model reply automatically.

The student can choose **Continue last doubt**, **Summarize my progress**, **What should I work on next?**, or **Ask something else**. Continue checks current access and opens the question in the same panel by default. **Back to progress** returns to the homepage view. An optional host callback can navigate to the real question page instead; the host supplies its own route mapping.

The overview is derived from records. It is not a generated prediction of the learner's ability. Explicit understanding marks remain self-reported. The last-doubt card shows its question label, topic, time, self-reported status and whether the previous reply was interrupted. It does not expose a stored solution, full question transcript or previous answer on the homepage.

## Install the homepage files

First install the shared component, service, question bridge, assets and styles described in [the main integration guide](../integration/README.md). Add these files in the complete Next.js application:

| Repository source | Host destination |
| --- | --- |
| `integration/nextjs/ClyDashboardMount.tsx` | `src/components/cly-tutor/ClyDashboardMount.tsx` |
| `integration/nextjs/dashboard-bridge.ts` | `src/lib/cly-tutor/dashboard-bridge.ts` |
| `integration/nextjs/resolve-cly-dashboard.ts` | `src/lib/cly-tutor/resolve-cly-dashboard.ts` |
| `integration/nextjs/site-dashboard-source.ts` | `src/lib/cly-tutor/site-dashboard-source.ts` |
| `integration/nextjs/dashboard-bridge-route.ts` | `src/app/(app)/api/cly-dashboard-bridge/route.ts` |

Also update the shared `connect-cly.ts`, `question-bridge.ts`, `src/lib/cly-api.ts` and entire Cly component subtree. The shared subtree now includes `ClyDashboardOverview.tsx`. Update the Node tutor service at the same time: the homepage needs its new dashboard endpoints and additive storage migration.

Keep the existing DashboardShell's `ClyPanelProvider`. The mount bridges that panel state; it does not create a second layout owner. Place one active Cly mount in the relevant page. Use `ClyDashboardMount` on the signed-in homepage and `ClyTutorMount` on question pages; do not keep two competing session owners mounted for one view.

```tsx
import { ClyDashboardMount } from '@/components/cly-tutor/ClyDashboardMount'

// Inside the authenticated homepage, using its existing verified user:
<ClyDashboardMount key={user.id} refreshKey={user.id} />
```

The key ensures that a changed login identity gets a new closed component. `refreshKey` may also include the host's authoritative activity version if an already-open overview should be reloaded after new progress arrives. Do not pass progress counters or a client-chosen user ID as authority: the bridge obtains identity from the host's server session.

Optional props include the existing Cly handle, `enabled`, `initialAvailability`, header/footer overrides and `onResumeQuestion(request, connection, signal)`. The connection argument contains the newly authorized question ID and hint/explanation mode. If a navigation callback is installed, it must use the real host route contract, honor the abort signal during asynchronous work and handle its own navigation. No guessed URL is included in this package.

## Bind overall website progress

The original partial export contains per-question loaders and a global availability gate, but no complete overall-progress aggregator or full attempt database schema. Therefore this binding is deliberately unconfigured:

```ts
export const resolveClySiteDashboard: ClySiteDashboardResolver | undefined = undefined
```

Replace that value in **`site-dashboard-source.ts`** with the complete website's authenticated server implementation. The resolver receives only `{ userId }`, obtained from `getCurrentUser()`. Read the same authorized progress records used by the student's dashboard. The resolver returns a `ClySiteProgress` snapshot with one of these shapes:

| Field | Meaning |
| --- | --- |
| `status: 'not_configured'` | No overall website source is installed. The UI explicitly shows activity saved in Cly. |
| `status: 'included'` | The following snapshot is supplied by an installed, authorized host loader. |
| `asOf` | Canonical ISO timestamp for this fresh snapshot, including milliseconds and `Z`. |
| `coverage` | `whole_site` or `partial`. Use partial when the supplied feed covers only some website activity. |
| `scopeLabel` | A short, truthful description of what the snapshot covers. |
| `questionsAttempted`, `questionsCorrect` | Optional nonnegative integer counters; correct cannot exceed attempted when both are supplied. |
| `mocksCompleted`, `studyMinutes` | Optional nonnegative integer counters. Omit measurements that the website does not track reliably. |
| `latestMock` | Optional `{ label, score, maxScore }` for an actual recorded test result. |
| `focusTopics` | Optional topics supported by the website's real progress records. This is not a model-generated mastery diagnosis. |

An included snapshot must contain at least one real fact. A recorded zero is valid; an unavailable measurement must be omitted. Do not sum tutor discussions and website attempts as though they were distinct populations. The overview keeps website and tutor activity separately labelled.

The bridge validates field names, types, bounds, coverage and freshness before signing. Counters must be safe integers from 0 to 1,000,000,000. Scope and mock labels are limited to 160 characters. A mock's maximum score must be finite, greater than zero and no more than 1,000,000; its score must be within plus or minus that maximum. At most eight focus topics are accepted, each up to 120 characters. Unknown fields are rejected.

The snapshot timestamp must be no more than 15 minutes old and no more than 5 seconds ahead of token issuance. These are connection-time checks, not a continuous refresh subscription. Reopening Cly refreshes the host snapshot. A configured loader that fails or returns invalid/stale data causes a visible connection error; it does not silently show a fabricated complete summary.

Without a bound website source, the overview uses only the learner's saved tutor records, including an honest empty state for a new learner.

## Authentication, availability and scope

Keep both `/api/cly-bridge` and `/api/cly-dashboard-bridge` on Next.js. Proxy `/api/cly/*`, including its live WebSocket, to the Node service on the same public origin. The same `CLY_SITE_ORIGIN` and server-only `CLY_SITE_SECRET` setup from the main guide applies.

The dashboard bridge accepts only an empty request or `{}`. It checks the exact origin, calls `getCurrentUser()`, checks the existing `getAiCompanionUsage({ user })` global availability gate and reads the server loader. Browser-supplied identity, counters, topic lists and scores are rejected. Availability and usage entitlement are separate from learning progress.

The signed dashboard token has `context: 'dashboard'`, an empty question list and an explicit dashboard capability. Its signed `dashboard.voiceAvailable` flag is enforced by the service when issuing a voice ticket and accepting the WebSocket upgrade; an omitted flag does not grant voice. Question tokens retain their existing scope. A dashboard session can use the homepage namespace but cannot directly read a question conversation. A question-scoped session cannot silently become a dashboard session. Switching contexts makes a new authorized exchange through the shared serialized queue.

Call and await `disconnectCly()` during host logout before navigating away. It shares that queue, invalidates pending opens and clears the tutor session after an in-flight exchange settles. A closed panel is not logout. Mount/remount with the actual login identity so old visible messages disappear immediately when accounts change.

## Resuming the last doubt

The backend selects the most recent actual learner text/voice doubt. A progress-summary request, feedback, a retry, an understanding mark or simply opening a new chat does not move another question into that position. Initial overview retrieval does not create a fake learner message or an extra doubt count.

For future website questions, the existing question bridge now signs a normalized `resumeRequest` alongside the authorized reference. It stores only an allowed QA or CAT locator. A homepage Continue action passes that locator back through the **same authenticated question bridge**, which rechecks current access, mode and materials and returns a fresh question ID. The homepage does not treat an old question ID or previous entitlement as current authorization.

The existing question-ID hash cannot be reversed into a reliable website route. Older question records without a locator remain visible as last-doubt metadata but cannot be resumed automatically. Opening that question through its real website page after the upgrade supplies the new locator. If access has since been removed, Continue fails clearly; it does not show a saved explanation anyway.

The default in-place Continue flow opens the latest actual learner-doubt conversation for the freshly authorized question, even if the student subsequently created an empty New chat. Ordinary question opens and New chat retain their existing behavior. If the authorized content version has changed and no eligible conversation exists for that new version, Cly opens a fresh context rather than exposing an older version's answer history.

If a custom `onResumeQuestion` callback navigates to another page, that destination must arrange the one-time `resumeLastDoubt: true` conversation open after its own fresh authorization. The ordinary `ClyTutorMount` retains ordinary-open behavior; navigation alone does not carry this resumption preference. The shared `ClyCompanion` exposes `resumeLastDoubtOnOpen` for that explicit integration.

## Conversation and data behavior

The homepage has separate SQLite conversation/message/turn/retry storage. Its history and Usage dialogs report homepage records only. Question history and progress keep their existing tables and identifiers. Dashboard requests cannot mark a question understood or inflate question discussion counts. The database migration is additive; back up the existing database with the service stopped before upgrading.

All dashboard routes are under `/api/cly`:

| Route | Purpose |
| --- | --- |
| `GET /dashboard` | Current deterministic overview. |
| `POST /dashboard/conversations` | Open/resume homepage chat; `newChat` starts another. |
| `GET /dashboard/conversations` | Saved homepage conversations for this learner. |
| `GET /dashboard/conversations/:id` | Restore one owned homepage conversation. |
| `POST /dashboard/conversations/:id/turns` | A user-requested text turn. |
| `POST /dashboard/conversations/:id/feedback` | Save or clear feedback on an eligible reply. |
| `POST /dashboard/conversations/:id/retry` | Retry an eligible completed text response without duplicating the learner turn. |
| `POST /dashboard/conversations/:id/voice-ticket` | Start user-requested voice, subject to availability and provider policy. |
| `GET /dashboard/usage` | Homepage saved-activity counts, not billing or API token usage. |

The existing voice relay is reused with explicit dashboard context. Its progress tool preserves the separate source labels and available website facts. Voice still starts only on a student action, and exiting or switching context ends it. Real Gemini account access, speech quality and microphone behavior must be assessed with a live key and device.

## Validate in the complete site

The repository typechecks these real adapter files against declarations from the partial export. It does not build the complete Clymber website. After binding the loader and adding the mount, verify:

1. The homepage remains visible after login with Cly closed on the right. Open and close it on desktop and mobile; confirm no automatic microphone or speech.
2. The overview matches the signed-in learner's actual dashboard records. Try complete, partial, genuinely zero and unavailable data separately.
3. Discuss a question, return home, and continue it. Change or remove access and confirm resumption respects the new permission. Check an older record with no locator.
4. Ask a homepage follow-up, use history/feedback/retry, switch accounts and log out. Confirm isolation and that question progress counts have not changed from those homepage actions.
5. Try one real text and voice interaction after the API configuration has been verified. Check a spoken summary uses the same source limitations as the visible overview.

Publishing this repository does not deploy the live website or connect an absent host data source. The package provides the working flow and the explicit integration point for that data.
