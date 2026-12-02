# Microphone permission requirement

Recorded 2026-12-02 for Cly's website and future mobile-app integration.

## Required student experience

When a student taps **Talk to Cly**, Cly must request microphone access through the browser's real media API. A student who has not made a permission decision should receive the browser's own Allow/Block prompt where the browser permits it. Do not replace this first request with a message telling the student to find site settings manually.

The request belongs to the student's explicit voice action. Opening the tutor, signing in, loading a question or viewing a progress summary must not activate the microphone or prompt for access. This applies to the homepage and question tutor on laptops, phones and tablets.

| Permission situation | Required behavior |
| --- | --- |
| No previous decision | Request audio-only access on the voice tap. Let the browser display its native permission prompt. Continue that voice-start attempt if access is granted. |
| Already allowed | Start capture for the explicit voice action without demanding another permission dialog. |
| Prompt unanswered | Keep a cancellable waiting state. Do not call the model or claim microphone access was granted. |
| Prompt dismissed or access denied | Keep voice off and text chat usable. Offer another explicit attempt, letting the browser decide whether a new prompt is available. Do not retry repeatedly in the background. |
| Site permission persistently blocked | Offer a retry and short, relevant guidance within Cly. Explain that the browser may require its site-permission control. Do not promise that retry resets the stored decision. |
| Browser/OS restriction or host embedding policy | Explain the relevant limitation where it can be detected. Do not label every failure as a Gemini key problem or tell students they denied access when a host policy is responsible. |
| Student stops, closes Cly, signs out or switches question | Stop the active capture. If an outstanding browser request grants access later, immediately stop that late stream. |

**Browser boundary:** ordinary website code has no universal, cross-browser API that forces a persisted denial back to a prompt, changes the permission to Allow, or opens the browser/OS settings panel. A retry can request access again; the browser controls whether it asks or rejects. A Cly help dialog can explain the steps but must not pretend to be the browser's permission dialog. An actual native app may use platform-supported permission and settings APIs; those require implementation in that app.

## Current implementation and scope

Version 1.4.3 already uses the same voice-start path on mobile and desktop:

- `ClyCompanion` handles the voice button and calls `useClyVoice.start()`.
- `ClyVoiceSession.start()` calls `navigator.mediaDevices.getUserMedia()` with audio-only constraints before requesting the voice ticket or opening the voice WebSocket.
- There is no permission-status query or cached denial that substitutes for the media request. Each new explicit start attempts the request again.
- The existing cancellation test releases a microphone stream if permission is granted after Stop.

The request currently follows audio-context resume. Its pending label is **Connecting voice…**, and its denial message is generic. A dedicated permission-waiting label and more specific recovery guidance are UX acceptance requirements for a later UI change; this documentation update does not claim they have been implemented. The repo does not contain a native mobile-app permission bridge.

## Host integration requirements

1. Use HTTPS on the real website. Localhost development is a separate supported secure-context exception.
2. Preserve microphone access in `Permissions-Policy`. A host header that disables it can prevent the browser from showing any prompt. The standalone tutor allows its own origin with `microphone=(self)` and disables camera access.
3. If the tutor is embedded in an iframe, permit microphone use for the intended tutor origin in both the parent policy and the iframe's `allow` attribute. Do not broaden unrelated origins or camera permissions.
4. Do not require `navigator.permissions.query({name: 'microphone'})` to succeed before requesting access. Permission-query support varies, and querying permission does not itself request it.
5. A native app or WebView needs the host application's microphone permissions and media-request handling. Test that separately from a mobile browser.

## Integration acceptance checks

These are manual checks in the integrated host, not completed device certifications:

- Test a fresh site permission on Android Chrome, iPhone/iPad Safari, desktop Chrome/Edge and macOS Safari. Tap voice and confirm that the browser requests access.
- Allow access and confirm the same attempt enters voice chat. Test an already-allowed session too.
- Dismiss or deny the prompt, then explicitly retry. Check that Cly stays usable and reports the browser's actual result.
- Test a stored block and an OS-level microphone block. Guidance must be truthful about the browser-controlled recovery step.
- Leave the prompt unanswered, stop voice, then grant access. Verify no capture remains active.
- Test the final embedded/hosted placement. End voice, close, sign out and change questions to check capture cleanup.

## Platform references

- [MDN: MediaDevices.getUserMedia](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia)
- [MDN: Permissions API, requesting permission](https://developer.mozilla.org/en-US/docs/Web/API/Permissions_API#requesting_permission)
- [MDN: Permissions-Policy microphone directive](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Permissions-Policy/microphone)

These document the permission request, secure-context and embedding requirements. The browser controls its prompt and saved permission decisions.
