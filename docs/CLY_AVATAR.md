# Cly avatar prototype (1.17.1)

AI_Tutor only. The Achernar default uses a small female illustrated face; other voices use a neutral placeholder until their character designs are approved. The closed launcher is fixed to the bottom-right safe area. During voice it is positioned above the composer with reserved transcript space; the text-only open panel retains its existing header position.

The avatar uses inline SVG and three mouth paths, with no assets downloaded during speech, no video, no provider request and no added audio processing pipeline. The existing reply analyser is sampled at 20 Hz; the board still ticks at its existing cadence. The playback-only ref is reset on pause, stop, interruption, last source ending and disconnect. Microphone amplitude cannot drive the mouth. No animation timer runs when not speaking or when reduced motion is enabled; hidden tabs stop it too. Amplitude is not phoneme-level lip sync. Real browser and device acceptance tests should cover natural pauses, interruption, slow network, mobile positioning and resumed voice. No changes to the production integration repository.

## 1.17.2
The default female portrait uses the exact supplied reference image cropped to the face, compressed to a 160px WebP (2,566 bytes before base64). Only the mouth overlay moves; the original mouth remains visible in the closed pose. No animation files or requests during speech. Floating launcher 96px and speaking advisor 84px (both +50%); header remains 64px to preserve controls. The existing reserve grows with the speaking advisor. Prototype use only: confirm rights or replace with an original character before commercial release.

## 1.17.3
Restore the original liquid-glass orb for navigation and header; separate noninteractive 168px voice advisor at bottom-right above composer. New supplied portrait, bundled WebP. Existing amplitude-driven mouth animation retained. Browser acceptance pending; verify on small screens. Prototype image only.

## 1.17.4
Three approved face crops: Achernar (front-facing neutral expression), Puck (illustrated male portrait), Charon (white-haired supplied character). Advisor persists for entire open panel, using an in-flow reserved area above composer, with the original header orb retained on mobile and desktop. Mouth motion is playback amplitude only. Testing assets require rights clearance before commercial release.

## Production parity
Restored the approved cartoon renderer from AI_Tutor and its 84px advisor sizing. Photographic warp code is not used by the active avatar. Voice IDs: Achernar, Puck and Charon; original orb retained. Browser validation pending.
