# Token cost (Cly 1.17.0)

Cly will answer doubts on any CAT question of the website, not only the sample questions. The
controls below therefore do not depend on a question being known in advance. None of them changes
what Cly explains. Each can be switched back with one environment variable in the tutor service's
`.env`.

## Why voice costs most

The Live API bills the **whole session context again on every model turn**. That includes the
instructions, the question, earlier speech and all audio kept in the context. So in voice:

- every tool round trip (the model calls a tool, waits, then continues) is one more full-context
  turn;
- every second of audio streamed, silence included (about 25 tokens a second), is billed again on
  each later turn;
- a long session grows the context, and every later turn pays for all of it.

## Controls

| Setting | Default | What it does |
|---|---|---|
| `CLY_VOICE_TONE_TOOL` | off | Before, Cly called `get_teaching_tone` before every reply: one extra turn each time. Now the starting tone is in the instructions. A change, which happens at most twice per question (5 and 15 minutes), rides on the next `show_math`, `show_visual` or `point_at` response (`toneChanged: true`) or the next typed turn (`[Tone update: …]`). `1` restores the tool. |
| `CLY_VOICE_POINT_AT` | `named` | A part that Cly says aloud (side AB, angle PQR, chair 5, Bashir, step 2, a set or bar name) lights up from the caption. `point_at` is kept for parts not said by name: table cells, regions or marks described by value, lines not drawn yet, several sides at once. `every` restores a `point_at` before every sentence. |
| `CLY_VOICE_CONTEXT_TOKENS` | 32000 | Sliding window. When the session context reaches this many tokens, the oldest turns are dropped down to half of it. The instructions and the question always stay. `0` uses the provider default (close to the 128k limit). |
| `CLY_VOICE_SILENCE_MS` | 1500 | The panel's near-voice gate sends all-zero frames between speech. After this much silence the server stops forwarding them and sends `audioStreamEnd`. The next frame with sound resumes the stream. The hold is longer than the provider's 650 ms end-of-speech silence, so turns still end normally. `0` streams all silence again. |
| `CLY_DAILY_TOKENS` | 0 (off) | Tokens one learner may use per UTC day, text and voice together. Each voice usage report counts as billed. Once the limit is reached, new replies and voice sessions get `429 DAILY_LIMIT`. A session already running finishes. Progress summaries stay free. |

## Text

- **Prompt order.** Rules shared by every learner and question come first, then the section rules
  and the question, then what is personal (teaching style, learning profile, feedback, language).
  Gemini's implicit caching bills a repeated request prefix at the cached rate. Learners on the
  same question now share everything up to the end of the question data.
- **Section rules.** Only the current section's rules (QA, VARC kind or DILR) are sent.
  `tests/prompt-cost.test.mjs` fails if the shared rules grow past 20,000 characters, so a new
  rule is a deliberate cost decision.

## Diagrams: generate once, reuse for everyone

See `server/visual-cache.mjs`. When a learner asks for a question's diagram, the first diagram
that passes validation is stored in `cly_visual_cache`. It is keyed by the question's wording, so
an edited question starts fresh. Only whole figures are kept: geometry, arrangement, Venn and
bar charts. Step lists, focus steps and states such as "turn 3" are not kept, and nothing is
stored in hint mode or while a question's reference needs review.

The next learner who asks for that diagram:

- in text: sees the stored diagram above the reply. The model is told it is already shown, so it
  explains from it instead of writing it out again.
- in voice: gets the stored diagram whenever the model's own drawing fails validation.

Hand-reviewed visuals (`docs/REVIEWED_VISUALS.md`) always win over a stored one. Delete a stored
diagram with `store.deleteCachedVisual(fingerprint)`, for example after a review.

## Panel script (website)

KaTeX, the equation renderer, is about half of the panel's script. Since 1.16.2 the panel loads it
with a dynamic `import('katex')` (`src/components/ai-companion/katex-loader.ts`), so the Next.js
host bundles it as its own chunk and downloads it only when Cly first shows an equation. Until it
arrives an equation shows its source text for a moment. Keep importing `katex/dist/katex.min.css`
in the host as before. The service still checks every equation with KaTeX on the server.

## Measuring

Every `cly_usage` log line now carries `section` (`QA`, `VARC`, `DILR`, `general` or
`dashboard`), beside the prompt, output, cached, thinking and tool token counts. Compare cost per
section and per turn before and after changing a setting.
