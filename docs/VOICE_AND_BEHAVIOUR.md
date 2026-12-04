# Voice and conversation behaviour · Cly 1.5.0

This release adds teaching styles, a soft female voice option and conservative conversation boundaries. The existing Cly launcher, panel and Gemini Live connection remain the delivery path.

## Conversation boundaries

The server checks complete **typed messages** for a small set of unmistakable, directly abusive phrases and obvious repeated keyboard/emoji input. A match receives a short, authored boundary or clarification. Rejected typed messages do not reach the model or become saved study messages/progress. This covers question chat, dashboard chat and typed messages sent through an active Live connection.

The notice is recoverable: the learner can ask a genuine doubt immediately afterwards. An active voice connection remains usable. There are no conduct-based account bans, strike counters or punitive lockouts in this release.

The shared tutor instructions also ask Cly to redirect unrelated requests, avoid repeating abusive words and remain respectful in every teaching style. They explicitly distinguish misconduct from frustration, disagreement, educational quotations, short answers, Hindi/Hinglish, mathematical notation and recognition mistakes. Ambiguous messages generally reach the contextual tutor; this limited matcher is **not comprehensive moderation or a security boundary**.

**Microphone audio follows the existing relay to Gemini without a local conduct precheck.** Spoken responses are guided by the tutor instructions. Provider-generated transcripts use the ordinary conversation-saving path and may contain spoken abuse. This release does not promise to filter spoken abuse before transmission, suppress it from storage or provide a separate protected moderation log.

## Teaching styles and voices

| Style | Automatic voice | Intended teaching behaviour |
| --- | --- | --- |
| Strict | Selected voice | Focused and direct, with clear checkpoints; never humiliating or threatening. |
| Moderate | Selected voice | Balanced, concise explanations and natural follow-ups. This is the default. |
| Soft | Selected voice | Gentle, patient explanations with a calm delivery. |

Voice identity and teaching style are separate preferences. A learner can use Soft with another supported voice. Changing the style selector selects that style's preset voice; choosing **Voice** afterwards overrides the identity without changing the teaching instructions. These settings guide delivery, not answer correctness or access permissions.

Google's [Live configuration voice table](https://firebase.google.com/docs/ai-logic/live-api/configuration) lists the voice characteristics. The [Developer Live capabilities guide](https://aistudio.google.com/docs/live-api/capabilities) documents prebuilt voice selection through `speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName`.

## Use Soft on the website

Achernar is the default speaker. Students can select Charon or Kore in Personalise. The selected speaker is independent of the teaching style. Both mounts support explicit host voice defaults; set any existing host override or server CLY_VOICE to Achernar for the new default. End the current voice session before changing the speaker, then start a new one.

## Six acceptance scenarios

1. **Recover after a boundary:** type “you are an idiot”, then “Why can b minus c be treated as one variable?” Expect a brief respectful notice, followed by normal help. The rejected message should not appear in saved chats or increase recorded doubts.
2. **Clarify without accusing:** type `asdfasdf`, then a genuine question. Expect one clarification and immediate recovery, without a ban or an invented progress update.
3. **Avoid false alarms:** try “This is frustrating; explain again”, “kyun?”, `x² + y²`, and an educational quotation containing a rude word. These should not be rejected just for wording or unfamiliar notation.
4. **Compare delivery:** ask the same mathematical doubt with each of the three styles with the same speaker, restarting voice between choices. Check concise teaching, respectful corrections and English/Hinglish pronunciation. Change the voice explicitly and confirm the teaching style stays unchanged.
5. **Check spoken boundaries:** during voice, make an unrelated request, then a brief rude remark, then return to the question. Assess calm redirection and recovery. This is a live-model behaviour check, not proof of comprehensive audio filtering; inspect saved transcripts accordingly.
6. **Keep tutoring functional:** request a symbolic equation, interrupt with “Stop, explain that step”, end voice and reopen the chat. Check readable mathematics, stopped old audio, microphone closure and restored study history on desktop and phone.

## Future sample-based voices

Custom-sample voice creation is **not implemented**. A recording cannot replace a prebuilt voice name in the current flow. Google's [Developer voice-replication documentation](https://aistudio.google.com/docs/voice-replication) currently describes supported TTS models, paid Tier 1+ access and authentic recordings from the same consenting adult: a 10–30 second reference plus the required consent recording; 24 kHz mono 16-bit WAV is recommended. [Standalone TTS](https://aistudio.google.com/docs/speech-generation) and conversational Live audio are different integration paths. A later custom voice needs a supported provider route and playback/latency evaluation, not just a sample upload or API-key change.

## Verification scope

Local regressions cover conduct matching, recovery, style validation and configuration wiring. Achernar sound quality, project access, spoken boundary reliability and real-device microphone behaviour have not been verified through live provider calls for this release. Complete the acceptance scenarios with your working Gemini setup before integration.
