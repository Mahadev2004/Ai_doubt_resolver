# Cly — Personalised AI study companion for Clymber

**Understand the concept, not just the answer.**

Cly is a question-aware, voice-enabled AI tutor built for Clymber's CAT preparation platform. It helps students resolve doubts while practising, understand the reasoning behind solutions, revisit previous explanations, and gradually personalise the way they receive help.

This repository, **Ai_doubt_resolver (ADR)**, is the website integration build: a reusable tutor interface, a Node.js backend, persistent learner storage and a signed Next.js integration kit. It is not a complete standalone learning platform, a newly trained foundation model, or a deployment of the production Clymber website.

**Current status:** Implemented application features are described below. Full product staging, integration regression results and educational effectiveness still require verification. The deeper self-improving learner intelligence system is a development roadmap, not an already shipped capability.

## Contents

- [What Cly does](#what-cly-does)
- [Student guide](#student-guide)
- [Personalisation and self-improvement](#personalisation-and-self-improvement)
- [Architecture and technology stack](#architecture-and-technology-stack)
- [Integration and setup](#integration-and-setup)
- [Data, privacy and operational safeguards](#data-privacy-and-operational-safeguards)
- [Verification and release checklist](#verification-and-release-checklist)
- [Development roadmap](#development-roadmap)
- [Documentation](#documentation)

## What Cly does

Cly is designed to intervene at the point of confusion rather than deliver a generic lecture. It receives the currently authorised question and teaching materials from the host website, then adapts its explanation to the learner's request and saved preferences.

| Capability | How it helps the learner | Implementation status |
| --- | --- | --- |
| Question-aware doubt resolution | Explains the exact question, selected text, concept or calculation rather than requiring the student to restate everything. | Implemented |
| Text and live voice | Lets students ask naturally in English, Hindi or Hinglish, using the microphone or keyboard. | Implemented; live provider access required |
| Hints and worked explanations | Gives the next useful hint when answers are restricted; provides complete permitted solutions when requested. | Implemented |
| Symbolic mathematics | Displays readable LaTeX equations, fractions and aligned calculations, including during spoken explanations. | Implemented |
| Guided visual teaching | Uses validated diagrams, tables, steps and highlighted visual elements to explain relationships and deductions. | Implemented; alignment is approximate |
| Voice interruption | Lets the learner stop a reply, interrupt with a follow-up or pause a guided explanation without starting over. | Implemented |
| Personalised teaching | Adapts explanation approach, language, pace and tone using explicit preferences and feedback. | Implemented |
| Saved conversations | Restores prior authorised conversations, feedback and equation cards. | Implemented |
| Doubt log and PDF | Organises saved text and voice doubts by topic and exports revision notes using the browser's Save as PDF dialog. | Implemented; current question-access scope applies |
| Progress companion | Shows recorded tutor activity, resumes an eligible last doubt, and incorporates authorised platform progress when connected. | Implemented; host progress adapter required for site-wide data |
| Animated characters | Three illustrated advisors with output-audio-driven mouth movement, while preserving the original liquid-glass launcher. | Implemented; not photorealistic animation |
| Adaptive tone | Adjusts instructional delivery using estimated active time on the question. | Implemented |
| Conduct and cost controls | Redirects clearly abusive or irrelevant typed input, limits runaway voice activity and supports usage budgeting. | Implemented; not comprehensive moderation |

### Subject coverage

The tutor engine contains section-specific teaching policies for Quantitative Aptitude (QA), Verbal Ability and Reading Comprehension (VARC), and Data Interpretation and Logical Reasoning (DILR). However, the **bundled production Next.js bridge currently supports QA practice and submitted CAT QA review**. Extending the host integration to VARC, DILR, other courses or new question formats requires appropriate authorisation and content adapters. Active CAT attempts and unsupported figure-dependent contexts are not automatically enabled.

Cly uses authorised question data, hints, solutions and available notes. It does not independently have access to the entire website, hidden answer keys or every student's performance records. Model outputs can be wrong; important mathematical steps should be checked.

## Student guide

### 1. Start a doubt session

Sign in to the integrated website, open an eligible practice or review question and click the Cly orb. You can type a doubt, select question text through the existing **Ask Cly** action, or tap **Talk to Cly** and grant microphone access.

Useful questions include:

- "What is this question asking me to find?"
- "Why can we substitute this expression?"
- "Give me just the first hint."
- "Explain the same concept with a simpler example."
- "Show the calculation with a diagram."
- "Explain the complete solution step by step."
- "Is there a shorter method for this type of question?"

Full answers remain subject to the website's hint/explanation permissions.

### 2. Learn conversationally

Cly responds in the selected language, displays important equations and, where relevant, presents a teaching board. You may interrupt, ask a follow-up, use **Stop reply**, or pause/resume the guided stage. When available, expand or unpin a visual, inspect its parts and replay local guided audio after the session. Local replay is bounded and temporary, not a permanent audio recording.

Tap **End voice** when finished. Closing the panel, changing the question or leaving the active tab ends the voice connection; inactivity and authenticated session limits also apply. Actual speech recognition and interruption quality depend on the microphone, browser, network and model.

### 3. Choose how Cly teaches

Open **Personalise** in the footer to configure the explanation approach, language, pace, teaching style and voice.

| Explanation approach | When to use it |
| --- | --- |
| Small steps | Work through a difficult calculation or unfamiliar method. |
| Example first | Understand an abstract rule through a small analogous problem. |
| Concept first | Learn the governing idea before applying it. |
| Concise | Get a short but complete explanation without unnecessary repetition. |
| Adapt from my feedback | Allow Cly to recommend an approach from eligible past explanation ratings. |

Teaching styles are **Soft** (patient), **Moderate** (balanced) and **Strict** (direct and structured, never humiliating). Automatic tone uses estimated active question time: under five minutes is soft, five through fifteen minutes is moderate, and over fifteen minutes is strict. This is a presentation heuristic, not a measure of intelligence or motivation. Explicit preferences and the current request can override it.

Available voice identities are **Achernar** (default, female illustrated character), **Puck** (dark-haired illustrated character; replaces the old Kore option) and **Charon** (white-haired illustrated character). Voice identity remains independent of instructional tone. End an active voice session before changing saved settings and reconnecting.

The advisor is an **84 × 84 px** cartoon above the composer at the bottom right while the panel is open. The 64px liquid-glass orb remains the header/closed launcher. Mouth animation follows reply playback, rests during silence or interruptions and respects reduced-motion settings. The experimental phoneme recogniser is opt-in; default animation uses a lightweight acoustic approximation.

### 4. Help Cly personalise future replies

Use **Explanation feedback** under an eligible completed reply, select its presentation approach and indicate whether it was helpful, unclear or possibly incorrect. A clearer answer may benefit from a different representation; a reported error requires a recheck, not just a different style.

Ordinary thumbs feedback and explicit method-specific feedback are different signals. Saving a method rating can influence future teaching recommendations. Stopping the conversation or giving a positive rating does not automatically establish mastery.

### 5. Build your revision notebook

Open **Past chats** to revisit an earlier conversation or use **New chat** to start a fresh one.

For a PDF:

1. Open **Doubt log** from the question panel.
2. Choose an available topic and select one or more saved sessions.
3. Click **Preview selected notes**.
4. Click **Save PDF**, then select **Save as PDF** in the browser print dialog.

The document includes the topic, question, timestamps, learner doubts, Cly's explanations, saved equations and supported visuals, and notices for interrupted answers. These are saved explanations for revision, not newly generated or independently verified notes. The archive currently lists up to 40 recent conversations per authorised question. If the homepage session has no authorised question IDs, open the relevant question first. A complete account-wide cross-topic export is planned.

### 6. Review your progress

From the signed-in homepage, open Cly to see recorded tutor activity, continue an eligible last doubt or ask what to work on next. Whole-platform practice and mock performance can appear when the host supplies the authorised progress source. Without it, Cly reports only its own recorded activity. Understanding marks remain the learner's self-assessment, not a test score.

## Personalisation and self-improvement

### What works today

Cly has persistent, account-scoped teaching memory implemented in [learner-memory.mjs](server/learner-memory.mjs), [personalization.mjs](server/personalization.mjs), [store.mjs](server/store.mjs) and [app.mjs](server/app.mjs).

It stores structured teaching preferences, topic-labelled method-specific feedback, conversation history, equations and recorded progress. For an answer or new voice connection, it can apply the current request, eligible saved preferences, relevant teaching recommendations and the latest eligible explanation feedback. Existing conversation history is used within the authorised conversation; learners can also explicitly restore saved chats.

Automatic approach selection considers up to 60 recent distinct answer ratings. For each approach, the smoothed helpfulness score is:

```text
(helpful + 1) / (helpful + notHelpful + 2)
```

An approach must have at least three helpful/not-helpful ratings, at least two helpful ratings, more helpful than not-helpful ratings and a score of at least 0.6. Sufficient topic-specific evidence takes priority over account-wide evidence; explicit saved preferences take priority over inferred recommendations. Possible-error ratings are excluded from helpfulness scoring.

The model's instructions are adapted at runtime. **Gemini's weights are not changed.** There is no per-student model training, automatic semantic recall across unrelated past sessions, mastery prediction or collective optimisation in the current release.

Students can inspect, edit, pause or reset teaching memory in **Personalise**. Reset removes saved teaching preferences and method ratings, not the underlying chats or progress. Pausing disables their use and new method ratings. The currently running voice session uses its initial preference snapshot.

### How deeper adaptive learning could work (planned)

The next-generation learner intelligence layer is intended to make Cly more useful over repeated sessions without requiring a separate foundation model for every student.

```mermaid
flowchart TD
    A[Authorised learner activity] --> B[Structured learner memory]
    B --> C[Relevant past-doubt retrieval]
    B --> D[Concept evidence and performance tracking]
    C --> E[Adaptive explanation selection]
    D --> E
    E --> F[Gemini reasoning and voice]
    F --> G[Feedback and later practice outcomes]
    G --> B
    G --> H[Privacy-preserving aggregate evaluation]
    H --> E
```

The diagram describes the proposed extension, not a deployed pipeline. For example, if a learner repeatedly struggles with translating word problems into equations, and later successfully solves comparable problems after an example-first explanation, Cly could retrieve that relevant evidence and choose a similar approach for a new doubt. A more experienced learner could receive less guidance.

Planned components include:

- **Episodic memory:** structured, consent-aware records of past doubts and resolved misconceptions.
- **Semantic retrieval:** retrieve a small number of relevant prior learning episodes for the present authorised topic, potentially using embeddings.
- **Concept-level tracking:** distinguish observed mistakes, learner-reported understanding and demonstrated performance; represent uncertainty instead of assigning unsupported mastery scores.
- **Performance integration:** connect authorised mock and practice attempts to learning evidence; avoid treating time spent, praise or the absence of questions as proof of understanding.
- **Adaptive teaching selection:** compare explanation methods using feedback and later practice outcomes; maintain fallback and rollback behaviour.
- **Collective improvement:** evaluate privacy-preserving cohort-level patterns and validated outcomes to improve teaching defaults, without exposing one learner's conversation to another.

These capabilities require new storage/retrieval logic, host data contracts, permission checks and evaluation. Embedding services, a vector database, knowledge tracing and training pipelines are possible future choices, not current dependencies. Individual and collective improvements must be measured against educational outcomes rather than assumed from engagement.

## Architecture and technology stack

### System architecture (current)

```mermaid
flowchart TD
    A[Signed-in Next.js website] --> B[Cly companion UI]
    A --> C[Server-side question and dashboard bridges]
    C --> D[Short-lived signed token exchange]
    D --> E[Node.js tutor API]
    B -->|HTTPS REST and WebSocket| E
    E --> F[Question access and teaching policy]
    F --> G[Gemini text and Live audio]
    F --> H[(SQLite learner store)]
    G --> I[Validated equations and guided visuals]
    I --> B
    G -->|Streaming audio and transcripts| B
    H --> J[Preferences and feedback context]
    J --> F
    H -->|Authorised saved chats| B
    B --> K[Browser PDF export]
```

### Stack

| Layer | Technology / implementation |
| --- | --- |
| Host integration | Next.js with existing Clymber authentication, question catalogue, panel and entitlement contracts; supplied TypeScript bridge and mount files. |
| UI | React 19, React DOM, TypeScript, Tailwind CSS 3, scoped CSS/CSS modules, Lucide icons, Montserrat typography. |
| Backend | Node.js 24–26 (24 recommended); ES modules, native HTTP server, REST API and `ws` WebSockets. |
| AI text | Gemini Developer API; default configured model `gemini-3.5-flash-lite`; alternative `gemini-3.8-flash`. |
| AI voice | Gemini Live API; default configured model `gemini-3.8-live`; alternative `gemini-3.1-flash-live-preview`. Native streaming audio and transcription, rather than separate paid STT/TTS providers. |
| Browser audio | MediaDevices, Web Audio API, AudioWorklet, PCM16 transport, playback queue, echo-cancellation support and reply audio analyser. |
| Math | KaTeX 0.19.1, shared transcript normalisation, validated math events and lazily loaded browser renderer. |
| Visuals | Validated structured visual data, SVG/React rendering, reviewed visual catalogue and question-fingerprint cache; AudioContext-driven guided cues. |
| Animation | Bundled illustrated WebP assets, SVG facial/mouth motion, acoustic speech-shape estimation; optional local Wav2Vec2 phoneme research worker using Transformers.js/ONNX WASM. |
| Storage | Node's built-in SQLite interface, durable database for learners, questions, chats, progress, preferences, ratings, cached diagrams and token usage. |
| Identity and access | Host-issued signed tokens, nonce/replay checks, scoped server sessions, opaque cookies, per-user ownership and hint-mode restrictions. |
| PDF | Browser print stylesheet and native Save as PDF; existing authorised transcripts, no separate PDF service. |
| Build and quality | npm lockfile, TypeScript, tsx, Node test runner, GitHub Actions integration checks; Vite/PostCSS/Tailwind/Playwright tooling in the development manifest. |
| Infrastructure | Node service behind the host HTTPS reverse proxy, persistent disk; optional private Cloudflare Gemini egress relay for applicable Worker deployments. |

Model names above are the repository's configured choices, not a guarantee that a particular Google project has access to them. Verify availability, quota, region and billing before release. The optional phoneme worker may download approximately 230 MB of model assets and has not been validated for production browser performance or Hindi/Hinglish alignment. Normal operation does not require that download.

### Important source directories

```text
Ai_doubt_resolver/
├── packages/                Half board, small pictures and hand cursor: one folder and README each
├── server/                  Node tutor, auth, Gemini, teaching policies, storage
│   ├── app.mjs              HTTP routes and voice session orchestration
│   ├── live.mjs             Streaming voice, tools and transcript handling
│   ├── provider.mjs         Text generation
│   ├── policy.mjs           Tutor instructions and bounded history
│   ├── learner-memory.mjs   Structured preferences and recommendation logic
│   ├── personalization.mjs  Teaching-memory prompt instructions
│   └── store.mjs            SQLite records and ownership checks
├── src/
│   ├── components/ai-companion/  Cly panel, avatars, math, visuals, logs
│   ├── audio/                    PCM transport, playback and timing
│   └── lib/                      API types, math and doubt-log helpers
├── integration/nextjs/      Production website mounts and signed bridges
├── integration/cly-styles.css
├── data/reviewed-visuals.json
├── public/                  Required assets, audio worklets and font
├── cloudflare/              Optional Gemini egress relay
├── tests/                   Integration regression tests
├── docs/                    Technical and operational guides
└── .env.example             Server configuration template
```

## Integration and setup

ADR is intended to be installed alongside an existing authenticated website. It does not bundle the full Clymber host, its private question database, a standalone demo UI or the AI_Tutor test site. A developer needs access to the host application to finish the integration.

### 1. Start the tutor backend

Install Node.js 24 (the package accepts major versions 24, 25 and 26), npm, a supported Gemini Developer API key and a persistent writable database directory.

```bash
git clone https://github.com/Mahadev2004/Ai_doubt_resolver.git
cd Ai_doubt_resolver
npm ci
cp .env.example .env
```

On Windows, use `Copy-Item .env.example .env` in PowerShell. The repository also includes `setup.sh`, `setup.bat` and start scripts.

Set the actual website origin and secret values on the server, never in frontend code:

```dotenv
CLY_MODE=site
CLY_PROVIDER=gemini
CLY_HOST=127.0.0.1
CLY_PORT=8787
CLY_PUBLIC_ORIGIN=https://clymber.in
GEMINI_API_KEY=<server-only Gemini key>
CLY_SITE_SECRET=<shared random signing secret of at least 32 characters>
CLY_TEXT_MODEL=gemini-3.5-flash-lite
CLY_LIVE_MODEL=gemini-3.8-live
CLY_VOICE=Achernar
CLY_TEACHING_STYLE=moderate
CLY_DB_PATH=runtime/cly.sqlite
```

Generate a strong secret once with:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Keep the same signing secret on the host server and tutor server; do not reuse the Gemini key. Then run:

```bash
npm run check:api
npm start
```

Check the service from the server with `curl http://127.0.0.1:8787/api/cly/health`. The health endpoint exposes configuration status and supported voices, not credentials. Starting the service alone does not create the host website or guarantee model connectivity.

### 2. Install the website integration

Follow [the complete integration guide](integration/README.md) for the exact host contracts and destination paths. In summary:

| Source in ADR | Destination / action in host |
| --- | --- |
| Entire `src/components/ai-companion/` subtree | `src/components/cly-tutor/`; keep the host's original companion modules and panel provider. |
| `ClyTutorMount.tsx`, `ClyDashboardMount.tsx` under `integration/nextjs/` | Copy into the host's Cly tutor component namespace. |
| Remaining Next.js bridge/helper files | Place under the documented `src/lib/cly-tutor/` paths and mount the two bridge routes. |
| `src/audio/` | Copy the shared audio modules. |
| `packages/half-board/` and `packages/small-pictures/` | Same paths at the website's root, beside `src/`: Cly's components and server import them. See their READMEs for `host.ts` and Tailwind. |
| `src/lib/cly-api.ts`, `doubt-log.ts`, `math-types.ts`, `math-transcript.mjs`, `math-transcript.d.mts` | Copy into the corresponding host library paths. Keep compatible host utilities and design tokens. |
| `public/ai-companion/cly-orb.png`, `public/audio/pcm16-worklet.js` | Copy to the identical public paths. Optional experimental recogniser also needs `phoneme-worker.mjs`. |
| `integration/cly-styles.css` | Merge scoped rules; include the component namespace in Tailwind scanning and load KaTeX CSS. |
| `server/`, reviewed visual data and backend dependencies | Deploy the matching Node tutor service. |

Use compatible host dependency versions rather than replacing the host package manifest. Connect `ClyTutorMount` on supported question pages and `ClyDashboardMount` on the signed-in homepage. Maintain one active panel/session owner per view.

On the Next.js server configure:

```dotenv
CLY_SITE_ORIGIN=https://clymber.in
CLY_SITE_SECRET=<same signing secret as the tutor>
CLY_REQUIRE_SITE_NOTES=true
```

Bind the real authenticated question and note sources, including the optional CMS adapter in `site-note-source.ts`. When strict notes are enabled, the bridge fails closed if that source is unconfigured. Bind `site-dashboard-source.ts` to authorised platform progress if site-wide progress is required. Neither adapter can be inferred from the partial host export.

Use the host's verified identity and entitlement checks; preserve the original hint/explanation policy. On logout, await `disconnectCly()` before navigation. Refresh connection state when learner identity or question context changes.

### 3. Configure network and persistence

Serve the website and tutor under a single HTTPS public origin. Forward `/api/cly/*`, including WebSocket upgrades on `/api/cly/live`, to the Node service. Keep `/api/cly-bridge` and `/api/cly-dashboard-bridge` on the Next.js host. Preserve cookies, origin checks and streaming/WebSocket behaviour in your reverse proxy.

Keep the SQLite database on durable storage and back it up before upgrades. Use the existing database rather than resetting it; the application contains additive schema migrations. Cross-device continuity requires the same backend and stable authenticated learner identity. Multiple independent SQLite installations do not automatically synchronise.

The optional [Cloudflare egress relay](cloudflare/README.md) is intended for applicable Worker deployments that encounter Gemini region restrictions. It is not a complete standalone production Worker for ADR. A Node deployment in a supported region normally does not need it.

### 4. Configure capacity and costs

Use a Gemini project with suitable model access, billing and quota for your expected learner traffic. Configure a per-learner daily token limit before a larger rollout, monitor actual usage and test provider failures.

| Setting | Repository default |
| --- | --- |
| `CLY_VOICE_IDLE_SECONDS` | 90 seconds of quiet |
| `CLY_VOICE_MAX_SECONDS` | 0 (no separate global duration cap; other session limits still apply) |
| `CLY_VOICE_CONTEXT_TOKENS` | 32000 |
| `CLY_VOICE_SILENCE_MS` | 1500 ms |
| `CLY_DAILY_TOKENS` | 0 (no daily limit until configured) |
| `CLY_TEXT_TIMEOUT_MS` | 60000 ms |

Cly reduces avoidable tool round trips, keeps shared instruction prefixes stable for provider caching, bounds history, avoids forwarding sustained silence, and reuses validated complete diagrams where permitted. KaTeX is loaded lazily in the UI. See [cost controls](docs/COST.md) for details. Cost savings and latency must be measured on real traffic; no fixed cost-per-student or accuracy guarantee is implied.

## Data, privacy and operational safeguards

- The host signs the authenticated learner identity and authorised question context; the browser cannot choose another student's account as authority.
- The tutor validates signed tokens, uses short-lived scoped sessions and checks ownership for conversation access. The signing token is not encryption; keep sensitive or unrevealed material out of disallowed contexts.
- Hint-only rules restrict answer material. Personalisation does not grant additional answer permissions.
- Voice input is transmitted to Gemini; the tutor saves text transcripts and associated mathematical content. Interrupted replies may contain words that did not play. Local audio replay is temporary.
- Teaching-memory controls are distinct from chat storage. Pausing or resetting teaching memory does not delete saved conversations.
- Current conduct checks cover limited typed abuse and obvious nonsense. Voice relies on model instructions and provider behaviour, not comprehensive local audio moderation or verified speaker identification.
- Microphone access is requested on explicit user action. End or stop voice when leaving a question or active tab; no always-listening background agent is included.
- Secrets remain server-only. Configure access controls, retention, deletion policies, backups and applicable privacy notices for the real product. Any future cross-session recall or collective learning must be permission-aware and should minimise personal data.

## Verification and release checklist

Run from ADR with Node.js 24:

```bash
npm ci
npm run typecheck
npm run typecheck:integration
npm run test:integration-regression
node --check server/app.mjs
```

The supplied [GitHub Actions workflow](.github/workflows/integration-checks.yml) runs these checks on pull requests to main and on manual dispatch. Passing source-level checks alone does not establish real-device quality, provider availability or learning outcomes.

Before product release, verify the complete host build, signed-out and unentitled access, hint-only restrictions, account switching and logout, saved-memory isolation, restored chats, voice connection and interruption, all three 84px cartoon avatars, mobile layout, Hindi/Hinglish transcription, mathematical accuracy, visual alignment and printable PDFs. Validate actual notes and dashboard adapters. Back up the existing database and confirm usage budgets.

Measure educational effectiveness separately: compare correctness on subsequent matched practice questions, repeated misconceptions, clarification burden and verified explanation errors. Track latency and token cost as engineering metrics, not as proxies for understanding. Use appropriate baselines and avoid claiming causal improvement from uncontrolled ratings or small cohorts.

## Development roadmap

| Stage | Planned extension |
| --- | --- |
| 1. Structured learning episodes | Add permission-aware, evidence-linked summaries of resolved doubts and recurring gaps. |
| 2. Relevant historical recall | Retrieve previous learning episodes for the current topic without injecting unrelated chats or inaccessible answers. |
| 3. Concept evidence | Build uncertainty-aware concept tracking using validated learning evidence. |
| 4. Platform performance | Connect authorised practice and mock attempt data, with explicit coverage and provenance. |
| 5. Adaptive explanation policy | Select and evaluate teaching approaches based on individual learning outcomes, not only preferences. |
| 6. Collective learning | Use privacy-preserving aggregate evaluation with adequate cohort sizes and validated outcomes to improve teaching defaults. |
| 7. Continuous quality improvement | Add benchmark sets, controlled comparisons, monitoring, review gates and rollback for teaching-policy changes. |

The goal is for Clymber to own the learner-memory and pedagogical decision layer while using an underlying AI model for reasoning and speech. These are proposed capabilities, not claims that ADR already trains itself or guarantees improved exam scores.

## Documentation

The following guides include historical release notes; use this README and the current source for active voice names, avatar sizing and capability status.

| Guide | Purpose |
| --- | --- |
| [Website integration](integration/README.md) | Exact file mapping, host bindings, authentication and release steps |
| [Dashboard integration](docs/DASHBOARD_INTEGRATION.md) | Homepage, progress source and last-doubt resume |
| [Personalisation](docs/PERSONALISATION.md) | Teaching memory, recommendation logic and student controls |
| [Adaptive tone](docs/ADAPTIVE_TONE.md) | Active-time-based instruction changes |
| [Voice and behaviour](docs/VOICE_AND_BEHAVIOUR.md) | Voice controls and conduct limits |
| [Guided visuals](docs/GUIDED_VISUAL.md) | Playback-aligned teaching board |
| [Reviewed visuals](docs/REVIEWED_VISUALS.md) | Validated diagram references and fallback |
| [Math and identity](docs/IDENTITY_AND_MATH.md) | Symbolic mathematical output |
| [Avatar](docs/CLY_AVATAR.md) | Cartoon avatar implementation and sizing |
| [Experimental lip-sync](docs/REALISTIC_LIP_SYNC.md) | Optional local phoneme research, not production neural animation |
| [Website display](docs/WEBSITE_DISPLAY.md) | Layout and styling |
| [Microphone permissions](docs/MICROPHONE_PERMISSIONS.md) | Device and browser requirements |
| [Gemini access diagnostics](docs/GEMINI_ACCESS_DIAGNOSTICS.md) | Provider access and errors |
| [Cost controls](docs/COST.md) | Token efficiency and usage budgets |
| [Cloudflare relay](cloudflare/README.md) | Optional private regional egress |
| [Third-party notices](THIRD_PARTY_NOTICES.md) | Dependency and asset notices |

## Repository boundary

ADR is Clymber's product integration codebase. [AI_Tutor](https://github.com/Mahadev2004/AI_Tutor) is a separate experimental repository and may evolve independently. Do not assume changes in one repository are automatically compatible with the other. Port approved changes deliberately, preserving host contracts, access rules, persistent data and integration tests.

For product context, visit [Clymber](https://clymber.in/). Access to this repository and permission to reuse its code or artwork are separate matters; consult the repository owner and the third-party notices before redistribution.
