# Experimental phoneme and facial motion

ADR port of the AI_Tutor experimental lip-sync implementation; existing cartoon assets retained. Default is acoustic fallback with subtle portrait motion. Add `?phonemeLipSync=1` to the review URL to explicitly enable the experimental local Wav2Vec2 phoneme worker. The q4 model is approximately 230 MB; no model is downloaded for standard users. Inference uses a single worker, one in-flight job, and absolute Web Audio clock timestamps. Late results are discarded rather than delaying speech. English/Hindi accuracy, model loading under the deployed CSP, timing coverage, memory, frame rate and browser performance are NOT validated. The current avatars are illustrations; the lower-face warp and eye overlay are not a photorealistic rig. Charon's eyes are covered and are not animated. Do not label this production-ready until measured on representative English/Hindi speech and low-end devices.

## Natural mouth (port of AI_Tutor #25)
The SVG mouth path (dark fill + teeth shape drawn over the face) is replaced by the same canvas lip renderer as AI_Tutor (`portrait-warp.ts`). The bundled avatar images (`avatar-images.ts`) are unchanged; only lip landmarks were measured on them.

- The upper lip lifts and the lower lip and jaw drop as layers of the avatar's own pixels; the gap between them gets a soft, warm cavity, an upper-teeth hint and a muted tongue. Edges are as soft as the image, so nothing looks pasted on.
- A barely parted mouth starts from the avatar's own lip-seam colour and darkens gradually: no hard dark line.
- Rest and P/B/M closure show the exact original image.
- Landmarks have a vertical scale `h` for the wide, thin cartoon mouths, and `teeth: 0` for Charon, whose grin already shows teeth: his mouth opens between his own upper and lower teeth.
- The canvas renders at device pixel ratio (capped at 3x) and redraws only the mouth's dirty rectangle. The blink overlay and ring are kept as before.

Still a 2D image rig, not a neural talking head; needs live acceptance on real devices.
