import type { SpeechShape } from '../../audio/speech-shape'

/**
 * Lip sync for the bundled 168px avatar portraits (the images themselves are never altered).
 *
 * The upper lip lifts and the lower lip and jaw drop as rigid-ish layers (no stretching of the lip
 * itself), and the gap between them is drawn: a dark oral cavity, a hint of the upper teeth and
 * the tongue, all anti-aliased at full device resolution. Thin openings fade from the portrait's
 * own lip-seam colour, so a nearly closed mouth never shows a hard black line.
 */

/**
 * Where the lips meet (x, y) and half the lip width (w), as fractions of the portrait, measured on
 * the bundled 168px images. `h` is the vertical scale of the mouth (defaults to `w`) for wide,
 * thin cartoon mouths; `teeth` scales the drawn upper teeth (0 when the portrait already shows them).
 */
export const PHOTO_LANDMARKS = {
 female: { x: .473, y: .741, w: .0655, h: .06 },
 kore: { x: .503, y: .802, w: .11, h: .072 },
 charon: { x: .512, y: .848, w: .083, h: .062, teeth: 0 },
} as const
export type PhotoLandmark = { x: number; y: number; w: number; h?: number; teeth?: number }
/** Side length of the bundled portraits, in their own pixels. */
export const PORTRAIT_SIZE = 168
/** Largest lip opening, as a share of the mouth's vertical scale (a relaxed talking mouth, not a yawn). */
export const MAX_OPENING = .56

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v))
const smooth = (v: number) => { const t = clamp(v, 0, 1); return t * t * (3 - 2 * t) }
const finite = (v: number) => (Number.isFinite(v) ? clamp(v, 0, 1) : 0)

export type MouthGeometry = {
 /** Opening height at the centre, in output pixels. */ open: number
 /** Half-width of the opening, in output pixels. */ width: number
 /** Share of the opening taken by the upper lip lifting (the rest is the lower lip and jaw). */ upper: number
 /** Lip-corner pull: positive widens (spread vowels), negative narrows (rounded vowels). */ corner: number
 /** How visible the upper teeth are, 0 to 1. */ teeth: number
 /** Profile exponent: rounder mouths open in a fuller oval. */ fullness: number
}

/** The mouth shape for one speech frame. `half` is the lip half-width and `vertical` the mouth's vertical scale, in output pixels. */
export function mouthGeometry(shape: SpeechShape, half: number, vertical = half): MouthGeometry {
 const jaw = finite(shape.jaw), spread = finite(shape.spread), round = finite(shape.round), teeth = finite(shape.teeth)
 // Below this the lips stay sealed (rest, P/B/M closure).
 const amount = smooth((jaw - .04) / .96) ** .9
 return {
  open: vertical * MAX_OPENING * amount * (1 - .25 * teeth * (1 - jaw)),
  width: half * (.84 + .10 * spread - .20 * round),
  upper: .30 + .08 * teeth,
  corner: (.06 * spread - .10 * round) * smooth(jaw / .3),
  teeth: clamp(.45 + .55 * teeth - .65 * round, 0, 1),
  fullness: .55 + .45 * round,
 }
}

/** Opening profile across the mouth: 1 at the centre, 0 at the corners. */
export function openingProfile(t: number, fullness: number): number {
 const a = Math.abs(t)
 return a >= 1 ? 0 : (1 - a * a) ** fullness
}

/** Catmull-Rom cubic weights, bounded by the local 2x2 source range to prevent halos. */
export function cubicWeights(t: number): number[] {
 const t2 = t * t, t3 = t2 * t
 return [-.5 * t + t2 - .5 * t3, 1 - 2.5 * t2 + 1.5 * t3, .5 * t + 2 * t2 - 1.5 * t3, -.5 * t2 + .5 * t3]
}

function sample(source: Uint8ClampedArray, width: number, height: number, sx: number, sy: number, out: number[]) {
 sx = clamp(sx, 0, width - 1); sy = clamp(sy, 0, height - 1)
 const x0 = Math.floor(sx), y0 = Math.floor(sy), x1 = Math.min(width - 1, x0 + 1), y1 = Math.min(height - 1, y0 + 1)
 const wx = cubicWeights(sx - x0), wy = cubicWeights(sy - y0)
 const xs = [Math.max(0, x0 - 1), x0, x1, Math.min(width - 1, x0 + 2)]
 const ys = [Math.max(0, y0 - 1), y0, y1, Math.min(height - 1, y0 + 2)]
 for (let c = 0; c < 4; c++) {
  let value = 0
  for (let j = 0; j < 4; j++) for (let k = 0; k < 4; k++) value += source[(ys[j]! * width + xs[k]!) * 4 + c]! * wx[k]! * wy[j]!
  const a = source[(y0 * width + x0) * 4 + c]!, b = source[(y0 * width + x1) * 4 + c]!
  const d = source[(y1 * width + x0) * 4 + c]!, e = source[(y1 * width + x1) * 4 + c]!
  out[c] = clamp(value, Math.min(a, b, d, e), Math.max(a, b, d, e))
 }
}

export type DirtyRect = { x: number; y: number; width: number; height: number }

/** The region a frame may change, so a caller can redraw only that part of the canvas. */
export function mouthRegion(width: number, height: number, landmark: PhotoLandmark): DirtyRect {
 const half = landmark.w * width, vertical = (landmark.h ?? landmark.w) * height, cx = landmark.x * width, seam = landmark.y * height
 const x = Math.max(0, Math.floor(cx - half * 1.75)), y = Math.max(0, Math.floor(seam - vertical * 1.15))
 return { x, y, width: Math.min(width, Math.ceil(cx + half * 1.75)) - x, height: Math.min(height, Math.ceil(seam + vertical * 3)) - y }
}

/**
 * Writes one frame into `target` (same size as `source`) and returns the region that differs from
 * the source portrait. At rest the target is exactly the source.
 */
export function warpPortrait(source: Uint8ClampedArray, target: Uint8ClampedArray, width: number, height: number, landmark: PhotoLandmark, shape: SpeechShape): DirtyRect {
 target.set(source)
 const region = mouthRegion(width, height, landmark)
 const half = landmark.w * width, vertical = (landmark.h ?? landmark.w) * height, cx = landmark.x * width, seam = landmark.y * height
 const unit = width / PORTRAIT_SIZE
 const g = mouthGeometry(shape, half, vertical)
 const teethScale = landmark.teeth ?? 1
 if (g.open < .2 * unit && Math.abs(g.corner) < .005) return region

 const lowerShare = 1 - g.upper
 // Vertical influence: lips move as a layer near the seam; the chin follows the jaw and the
 // movement fades out before the nose and the neck.
 const upperShift = (x: number, y: number) => {
  const d = (seam - y) / vertical
  return g.open * g.upper * openingProfile((x - cx) / g.width, g.fullness) * (1 - smooth((d - .3) / .75))
 }
 const jawSide = (x: number) => 1 - smooth((Math.abs(x - cx) / half - .6) / 1.1)
 const lowerShift = (x: number, y: number) => {
  const t = (y - seam) / vertical
  const lip = g.open * lowerShare * openingProfile((x - cx) / g.width, g.fullness)
  const jaw = g.open * lowerShare * .6 * jawSide(x)
  return (lip + (jaw - lip) * smooth((t - .35) / .8)) * (1 - smooth((t - 1.2) / 1.6))
 }
 const cornerScale = (x: number, y: number) => {
  const envelope = (1 - smooth(Math.abs(x - cx) / (half * 1.6))) * (1 - smooth(Math.abs(y - seam) / (vertical * .9)))
  return 1 - g.corner * envelope
 }

 const px = [0, 0, 0, 0], seamPx = [0, 0, 0, 0]
 for (let y = region.y; y < region.y + region.height; y++) {
  for (let x = region.x; x < region.x + region.width; x++) {
   const fx = x + .5, fy = y + .5
   const profile = openingProfile((fx - cx) / g.width, g.fullness)
   const top = seam - g.open * g.upper * profile, bottom = seam + g.open * lowerShare * profile
   // Lip and skin: inverse map with a few fixed-point steps (displacements are small and smooth).
   let sy = fy
   if (fy < seam) for (let k = 0; k < 3; k++) sy = fy + upperShift(fx, sy)
   else for (let k = 0; k < 3; k++) sy = fy - lowerShift(fx, sy)
   const sx = cx + (fx - cx) * cornerScale(fx, sy)
   sample(source, width, height, sx - .5, sy - .5, px)

   // Mouth interior. Its edges are as soft as the photo itself (about one portrait pixel), so it
   // never looks pasted on top of a softer image.
   const h = bottom - top, soft = .9 * unit
   const coverage = h > 0 ? clamp((fy - top) / soft + .5, 0, 1) * clamp((bottom - fy) / soft + .5, 0, 1) : 0
   if (coverage > 0) {
    const u = (fx - cx) / g.width, depth = fy - top, v = clamp(depth / Math.max(h, 1e-6), 0, 1)
    sample(source, width, height, fx - .5, seam - .5, seamPx)
    // Warm, dim cavity: deepest towards the corners and just under the upper lip.
    const side = 1 - u * u
    const shade = (.5 + .5 * side) * (.82 + .18 * smooth(v / .6))
    let r = 86 * shade, gr = 38 * shade, b = 40 * shade
    // Tongue: low in a wide-open mouth, muted so it reads as depth rather than a shape.
    const tongue = smooth((h / unit - 2.4) / 3) * smooth((v - .5) / .4) * smooth((.8 - Math.abs(u)) / .35) * .55
    r += (160 * shade - r) * tongue; gr += (78 * shade - gr) * tongue; b += (82 * shade - b) * tongue
    // Upper teeth: a soft ivory band tucked under the upper lip, shaded towards the sides.
    const teethHeight = Math.min(h * .5, g.width * .3) * g.teeth * teethScale * smooth((h / unit - 1.2) / 2.2)
    if (teethHeight > .2 * unit) {
     const inBand = clamp((teethHeight - depth) / (.7 * unit) + .5, 0, 1) * smooth((.82 - Math.abs(u)) / .3)
     const lit = (.55 + .45 * side) * (.8 + .2 * smooth(depth / (.8 * unit)))
     r += (204 * lit - r) * inBand * .9; gr += (190 * lit - gr) * inBand * .9; b += (178 * lit - b) * inBand * .9
    }
    // Soft shadow inside the lower lip.
    const rim = 1 - .3 * (1 - smooth((bottom - fy) / (1.3 * unit)))
    r *= rim; gr *= rim; b *= rim
    // A barely parted mouth keeps the photo's own seam colour; the cavity fades in as it opens.
    const depthMix = smooth((h / unit - .4) / 1.8)
    r = seamPx[0]! + (r - seamPx[0]!) * depthMix; gr = seamPx[1]! + (gr - seamPx[1]!) * depthMix; b = seamPx[2]! + (b - seamPx[2]!) * depthMix
    px[0] = px[0]! + (r - px[0]!) * coverage; px[1] = px[1]! + (gr - px[1]!) * coverage; px[2] = px[2]! + (b - px[2]!) * coverage
   }
   const i = (y * width + x) * 4
   target[i] = px[0]!; target[i + 1] = px[1]!; target[i + 2] = px[2]!; target[i + 3] = px[3]!
  }
 }
 return region
}
