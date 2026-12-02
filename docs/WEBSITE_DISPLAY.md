# How Cly appears on the real website · 1.4.0

Cly is available on the signed-in homepage and beside the question the learner has opened. The supplied screenshots—closed edge orb, empty panel and conversation—guide the component's presentation. The local Dashboard/Practice pages run that component before integration; they are not a replacement for the full Clymber dashboard.

## Homepage after student login

The homepage keeps the same curved right-edge rail and purple **Need help?** orb shown in the latest screenshot. It starts closed, with that label immediately visible. Opening it shows **Your progress**, the learner's recorded progress overview and their last doubt. No microphone or spoken response starts automatically.

The learner chooses **Continue last doubt**, **Summarize my progress**, **What should I work on next?**, or **Ask something else**. Continue rechecks question access and opens the existing conversation; **Back to progress** returns to the homepage flow. The opening view does not reveal a previous solution. Homepage chats have their own saved history, feedback, retry and Usage.

Without a site source, Cly reports only activity saved in Cly. On the real website, `ClyDashboardMount` can also use the host's authenticated overall-progress snapshot after `site-dashboard-source.ts` is bound. Missing measurements are not shown as zero, partial sources are labelled, and understanding marks remain self-reported. See [the homepage integration guide](DASHBOARD_INTEGRATION.md).

## What matches the screenshots

| Part | Version 1.4.0 behavior |
| --- | --- |
| Typography and color | Montserrat, the bright `#5036ff` violet, a white panel and pale learner-message bubbles. A local copy of the font is in `public/fonts/`. |
| Closed entry | The original orb asset and curved edge rail. Homepage shows “Need help?” immediately; the existing question-page nudge still appears after three minutes while closed and before the learner has asked. |
| Panel geometry | Existing panel widths, responsive breakpoints, desktop offsets, orb size, padding and compact composer. The screenshot's enlarged display scale is not used to inflate the component. |
| Header | Cly, `Your progress` on the homepage or a compact question label, Past chats, New chat and Close. The website supplies its own question label. |
| Empty explanation view | “What would you like help with?” and the three screenshot-aligned prompts listed below. |
| Conversation | Right-aligned learner bubbles, readable tutor text and symbolic equations, feedback, eligible Try again and follow-up chips. |
| Composer/footer | One compact text input, Enter-to-send, the violet voice button, the existing accuracy reminder and Usage. |

In explanation mode the three starters are **Take me through the solution step by step**, **Is there a faster way to solve this?**, and **What should I remember for questions like this?** Hint mode uses question-understanding and first-step hints instead. The bridge propagates the authorized mode; the website wrapper defaults to hint prompts before connection or when an older bridge omits the mode. The server still enforces which solution material is available.

The original desktop dock and inline mobile placement remain. On a narrow screen, the open panel hides the floating edge rail and keeps the idle orb in its header or the existing voice slot during voice. Compact headers keep the controls usable at small widths. Final rendering also depends on the complete host's theme and layout; the screenshots and partial source export do not establish a pixel-identical full-site deployment.

## Controls that use saved data

- **Past chats** lists the current learner's nonempty tutor conversations for this question. Selecting one restores it in the panel so the learner can continue.
- **Helpful / not helpful** feedback is saved per reply, can be changed or cleared, and is separate from marking a question understood.
- **Try again** appears only for the latest eligible completed text reply. A successful retry replaces that answer and clears its feedback without increasing the learner-message or doubt count. A failed retry leaves the existing reply intact. This control does not regenerate voice replies.
- **Usage** displays saved activity for the current question: conversations, learner/tutor messages and text/voice replies. It does not estimate API tokens, charges, remaining quota or full-site usage.

The host can replace the default Past chats and Usage controls through `renderHeaderActions` and `renderFooterActions`. Existing Clymber history and billing records are not automatically migrated or combined with the tutor service's records.

## How it fits the website

The learner opens an existing practice or review question, then clicks the closed Cly orb. The current selected-text **Ask Cly** action opens the same panel with the quote attached. The host supplies the signed-in learner, authorized question and allowed material; the learner does not select a demo profile or upload the question into chat.

The wrapper keeps the host's availability/entitlement checks, dashboard panel state and slots. Closing Cly, changing question or leaving the relevant view stops active voice. Saved tutor records remain scoped to the verified learner. Written mathematics uses the existing conversation, and real Gemini voice can call `show_math` to display exact symbolic equations while explaining them.

## Integration still required

Follow [the integration guide](../integration/README.md) in the complete website, including its real authentication, question loaders, notes source and proxy. Preserve the host's compatible Montserrat/theme tokens and copy Cly's scoped styles rather than replacing the entire site stylesheet.

Updating this repository does not deploy the tutor on clymber.in. The supported host contexts are QA practice and submitted CAT QA review.
