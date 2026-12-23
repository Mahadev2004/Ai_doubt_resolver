# Small pictures

A QA or DILR question about things that can be counted shows a small icon of each one with what the question gives: a chair with "13 × ₹100" under it. They are plain and small, like a teacher's quick sketch on the blackboard.

Gemini chooses at most three things, a second call checks each against the question, and the picture is kept for every student. A number the question does not give is never shown. A question where nothing simple fits (algebra, geometry, VARC) gets none.

## What is in the folder

| | |
| --- | --- |
| `ui/SmallPictures.tsx` | Draws a picture. Takes nothing from the app around it, so there is no `host.ts` |
| `server/things.mjs` | Which questions get one, from the words in them |
| `server/pictures.mjs` | Makes, checks and keeps a picture |
| `server/icons.mjs` | The list of icons, and the check of a picture's shape |
| `tests/` | Not for the website |

A picture is `{ "type": "objects", "items": [{ "icon": "chair", "label": "Chairs given", "count": "13", "each": "₹100" }] }`; `count` or `each` may be missing.

## Put it in the website

**With Cly from this repository's current version:** she already uses this package, above her first reply to a question and on her board in voice. Copy the folder to `packages/small-pictures` in the website, beside `src/`, because `ClyVisual.tsx` imports it from `../../../packages/`. Do step 1. Run the tutor service of the same version; nothing else.

**With an older Cly, or on a page without her:** do all the steps.

1. Add `packages/small-pictures/**/*.tsx` to Tailwind's `content`. The colours are `ink`, `ink-2`, `ink-muted`, `indigo` and `indigo-tint`. Install `lucide-react` if it is missing.
2. On a Node server, after signing the student in and checking they may open the question:

   ```js
   import { createPictures } from './packages/small-pictures/server/pictures.mjs'

   const pictureOf = createPictures({
     config: { provider: 'gemini', apiKey: process.env.GEMINI_API_KEY, textModel: 'the Gemini text model Cly uses' },
     // Any two functions that read and write JSON by a key in the website's database.
     store: { getCachedVisual: key => read(key), saveCachedVisual: (key, value) => write(key, value) },
   })
   // { section, stem, context, options, solution_steps }: the solution only helps the choice, it is never shown.
   const picture = await pictureOf(question)   // null when none fits or Gemini is busy
   ```

3. On the page:

   ```tsx
   import { SmallPictures } from '…/packages/small-pictures/ui/SmallPictures'

   {picture ? <figure aria-label="Things in the question"><SmallPictures picture={picture} /></figure> : null}
   ```

   Give `text={value => <MathText text={value} />}` if labels can hold LaTeX.

To have every picture made again after changing the instructions to Gemini, raise the number in `pictureKey`.

## Cost

Two short Gemini text calls for a question, four when the first picture is refused, once for all students. After that it is read from storage. If Gemini is busy the page goes on without the picture and the next opening tries again.

## Check it

Open a question about people, prices or distances and ask Cly to explain it. Each picture logs `cly_visual` with `drawn`, `none`, `refused` or `failed`.

Gemini chooses the things, so a label can still be clumsy now and then: look through the pictures of the website's own questions before students see them. Not checked in the real website.
