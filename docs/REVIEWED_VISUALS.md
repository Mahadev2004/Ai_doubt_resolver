# Reviewed visuals and the voice board — 1.16.0

## Reviewed visuals are data

Until 1.15.0 the CAT 2025 seating set (Q35–Q38) and the circle-chord question (Q49) had their
diagrams written into `server/visuals.mjs`. They now live in `data/reviewed-visuals.json` and are
used by one generic module, `server/reviewed-visuals.mjs`. Adding a checked diagram for another
question is a data change, with no new code.

Each entry is keyed by question id and carries a **fingerprint**: the first 32 hex characters of
the SHA-256 of the question's stem and context (spacing collapsed). An entry is used only when the
fingerprint matches, by id or by wording alone, so a site with its own ids gets the same diagrams
and a reworded question silently gets none. A stale diagram is never shown.

```json
{
  "version": 1,
  "questions": {
    "cat2025-slot1-q36": {
      "fingerprint": "…32 hex…",
      "reviewedVisuals": {
        "diagram": { "type": "arrangement", "layout": "circle", "items": [ … ] },
        "replace": true,
        "states": [
          { "turn": 0, "visual": { … } },
          { "turn": 7, "visual": { … } },
          { "turn": 7, "variant": "clockwise", "words": ["clockwise", "chair 1"], "exclude": ["counter clockwise"], "visual": { … } }
        ]
      }
    }
  }
}
```

| Field | Meaning |
| --- | --- |
| `diagram` | Shown when the learner asks for a diagram and Cly drew none this turn. |
| `replace` | A visual Cly draws of the same type (and layout) is replaced by the reviewed one, keeping its highlights. |
| `keepBoard` | A step list during the explanation never replaces the reviewed figure on the voice board. |
| `states` | Numbered states, up to 16, all of one type. Cly saying "turn 3", "turn three" or "टर्न तीन" switches the board to that state. A `variant` with `words` / `exclude` picks between two states of the same turn. |

Every visual is validated by `normalizeVisual` like any other. Reviewed visuals are never used in
hint mode or while the question's `reference_status` is `needs_review`. The whole set is limited to
32 KB per question.

### From the website

A signed question may carry its own `reviewed_visuals` (same shape as `reviewedVisuals` above, no
fingerprint needed because the website signs the question). It is accepted in explanation mode
only, validated by `normalizeQuestion`, and counts towards the 48 KB question limit. Malformed data
rejects the question, as any other malformed field does.

## The voice board session

`server/board-session.mjs` holds what is on the voice board and which parts are lit: the visual
from the saved conversation (validated again), reviewed state changes, caption-aligned focus,
`point_at`, focus steps and the requested-diagram fallback. `server/live.mjs` only wires provider
events to it. The board sends only `guided_cue` events; the unused `board` event of 1.14.0 is gone.

## Tolerance

- A geometry side, angle or circle naming a point that does not exist is dropped, not the whole
  figure. A point named in another case (`b` for `B`) resolves when unambiguous. A figure with
  nothing left but dots is still refused.
- `point_at` labels match exactly first; only when nothing matches does a looser reading apply
  (spacing and TeX ignored, containment of 3+ characters: `x+2` finds `= x + 2`, `2024` finds
  `Sales 2024`).

## Voice session limits

- **Idle:** `CLY_VOICE_IDLE_SECONDS` (default 90, `0` turns it off, at least 30). Silent microphone
  frames are not activity; learner speech, typed text and Cly's own speech are. A "Still there?"
  notice comes 15 s before the session ends with reason `idle`.
- **Audio bursts:** audio over the real-time budget and packets above 200 a second are dropped
  instead of ending the session. Only sustained flooding (about 6 s of excess audio, three
  consecutive seconds above the packet rate, or 1,000 packets in one second) ends it with
  `LIVE_INPUT_TOO_FAST`. Each burst logs one `cly_voice_input_dropped` line.
- **Prompt size:** the voice instructions were condensed (duplicated tool, retry and progress text
  removed) from about 26.9k to 24.5k characters for a DILR question, about 600 fewer prompt tokens a
  turn.
