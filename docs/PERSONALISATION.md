# How Cly personalises explanations

Cly now saves teaching preferences and explanation feedback for the authenticated learner. It supplies those settings when answering a new doubt, generating a retry or opening a voice session. This changes the context and delivery instructions used by the application; it does **not** retrain Gemini or create a separate model for every student.

The implementation is in [learner-memory.mjs](../server/learner-memory.mjs), [store.mjs](../server/store.mjs), [personalization.mjs](../server/personalization.mjs) and [app.mjs](../server/app.mjs).

## What is remembered

The account profile contains explicit choices for:

- **Explanation approach:** adapt from feedback, small logical steps, a small example first, the governing concept first, or a concise explanation.
- **Language:** match the request, English, or Hindi/Hinglish.
- **Pace:** normal, or slower with smaller chunks.
- **Teaching style:** the site default, Strict, Moderate or Soft.
- **Voice:** follow the teaching style/site default, or a supported explicit voice.

Method-specific feedback records the learner's chosen presentation label and assessment against an owned answer. Memory stores structured preferences, reply references, topic labels, ratings and timestamps. It adds no raw transcript summaries, medical information, personality labels, ability classifications or fixed “learning type”. Existing conversation storage still operates normally.

The profile is keyed by the server's authenticated user ID. A browser cannot choose another learner by sending a profile ID with a memory request. Prompt instructions use fixed mappings and bounded counts, not free-text memories copied from conversations. Existing question access, hint restrictions and conduct rules still apply.

## How the next explanation is chosen

The current explicit request has priority over remembered presentation defaults. A learner can ask for a shorter explanation, an example, another language or a slower pace in the conversation. That request does not silently rewrite the saved account preferences.

For the default explanation approach, the order is:

1. An explicitly saved approach.
2. A sufficiently supported approach from the learner's method-specific feedback.
3. Neutral short logical steps, adapted to the present doubt.

Language, teaching style and voice similarly respect current selections, then enabled saved choices, then host/server defaults. An explicit voice can override a style's automatic voice. Teaching style changes delivery, never permission to reveal an answer.

There is also an immediate feedback loop. A label on the **most recent eligible answer** can guide the next response, retry or new voice session before enough evidence exists for a durable recommendation:

- **Helpful:** a similar presentation may be useful if it fits the next doubt.
- **Needs a clearer explanation:** try a different representation, a small example or one focused clarification instead of repeating the same explanation with synonyms.
- **Possible mistake:** recheck the authorised evidence and working. Correct an actual error, or explain why the supported step holds. The report is not automatically treated as a verified error.

This feedback guides generation; it does not guarantee that the model follows every instruction or produces a correct answer.

## Evidence and its limits

Automatic recommendations consider at most the **60 most recently updated distinct answer ratings** for the account. Repeating the same rating does not add votes or refresh its timestamp. Editing or clearing a rating changes that answer's contribution. A successful retry removes its previous method rating because the answer has changed.

An approach becomes eligible only with at least **three helpful/not-helpful ratings**, including at least **two helpful ratings**, more helpful than not-helpful ratings, and a score of at least **0.6** using:

`(helpful + 1) / (helpful + notHelpful + 2)`

The strongest eligible approach wins, with a deterministic tie order. Sufficient evidence for the current question's topic is preferred; otherwise Cly uses account evidence. Explicit preferences still win. These thresholds are an initial engineering heuristic, **not a validated measure of learning gain**.

Possible-error reports remain visible in the evidence summary but are excluded from presentation scoring. Ordinary thumbs-up/down, chat volume and time spent chatting do not become positive method evidence. A helpful explanation rating never marks a question understood, proves correctness or raises an inferred mastery score.

Passive extraction of durable preferences from natural-language conversation is not implemented. Neither is objective mastery verification. Cly should not claim that every chat improves it, that it now knows the learner completely, or that a saved preference is permanent.

## Student controls

Open **Personalise** in Cly's footer to inspect the current recommendation and evidence, edit preferences, pause personalisation or reset teaching memory. The panel is implemented in [ClyLearningPreferences.tsx](../src/components/ai-companion/ClyLearningPreferences.tsx).

**Pause** stops applying saved preferences, recommendations and the latest explanation-feedback guidance. It also stops new method ratings, while allowing an existing rating to be cleared. Saved information remains inspectable. Chats and progress continue working.

**Reset teaching memory** removes saved preferences and method ratings, without deleting chats, ordinary thumbs feedback or progress. If personalisation was paused, it stays paused. Old history and thumbs are not automatically imported again after reset.

Under a complete question reply, **Explanation feedback** lets the learner identify the method used and choose helpful, unclear or possibly incorrect. It is optional. Interrupted replies, summaries and dashboard replies do not accept these ratings.

## Persistence and voice

Profiles persist in the tutor's SQLite database across logout and restart. Website, phone-browser and future app access can share them only when they use the **same backend and stable authenticated identity**. This release adds no native mobile-app integration. Separate local installations or different databases remain separate.

A new voice connection loads the current profile and relevant feedback. The running voice session uses that snapshot: end voice before saving/resetting preferences, then start a new session. A spoken request can change the present explanation without changing persistent preferences. Keep the existing runtime database when upgrading if you want to retain memory and chats.

## Five manual tests

1. **Persistence:** save Soft, Hindi/Hinglish and slower pace for one signed-in learner. Restart with the same database and check that the choices remain and reach a new voice session.
2. **Account separation:** sign in as a second learner. The first learner's choices, method ratings and recommendation must not appear. Signing back in as the first learner must restore their profile.
3. **Feedback loop:** label a complete reply unclear, then ask the same doubt more specifically. Check a useful change of representation. Rate three distinct replies that actually used one approach and inspect the recommendation.
4. **Current request:** save an example-first preference, then ask for a concise conceptual explanation without an example. The current request should govern that response while the saved preference remains unchanged.
5. **Control and accuracy:** flag a possible error and check the working is re-examined. Pause, reset and confirm the pause remains, method evidence clears, and chats/progress survive. End voice before making changes.

Before claiming better learning, measure answer correctness, learner-rated clarity, repeated unresolved doubts, and success on independent check or transfer questions. Compare personalised and baseline explanations with the same question difficulty and access rules. Track speech latency and interruption quality separately. None of those learning gains has been established by the software tests alone.
