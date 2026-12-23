# Half board

While Cly teaches by voice and has something on her board, the screen splits. The left half is the board, with the question folded into a strip at the top that opens on a click. The right half stays Cly's panel, so the transcript is never behind the board. When the board is empty the page comes back.

It needs Cly in the website: the board shows what her voice session draws. It has no server side and no cost of its own.

## What is in the folder

| | |
| --- | --- |
| `ui/ClyBoardPane.tsx` | The left half: the question strip and the space for the board. `useHeldPane` keeps it from flashing between two replies |
| `ui/ClyGuidedStage.tsx` | The board: the diagram, the pinned equations and the step buttons. `ClyStaticBoard` is the same for a saved diagram |
| `host.ts` | All it takes from the app around it |

## Put it in the website

**Cly copied from this repository's current version:** she already uses this package. Copy the folder to `packages/half-board` in the website, beside `src/`, because `ClyCompanion.tsx` imports it from `../../../packages/`. Then do steps 1 and 2.

**An older Cly in the website:** copy the folder to the same place and do all the steps.

1. In `host.ts`, change `@/components/ai-companion/` to where Cly's components are, `@/components/cly-tutor/`.
2. Add `packages/half-board/**/*.{ts,tsx}` to Tailwind's `content`. The colours are Cly's: `paper`, `paper-2`, `ink`, `ink-2`, `ink-muted`, `line`, `indigo`, `indigo-tint`.
3. In `ClyCompanion.tsx`, delete the old `ClyGuidedStage` import and use the package. Names not defined here are Cly's own:

   ```tsx
   import { ClyBoardPane, useHeldPane } from '../../../packages/half-board/ui/ClyBoardPane'
   import { ClyGuidedStage, ClyStaticBoard } from '../../../packages/half-board/ui/ClyGuidedStage'

   // With the other hooks, after useClyVoice:
   const [visualPinned, setVisualPinned] = useState(true)
   const heldPane = useHeldPane(voice.guided.steps.length > 0)
   useEffect(() => setVisualPinned(!voice.hiddenBoard), [voice.guided.steps[0]?.id, voice.hiddenBoard?.revision])

   // Before the return. docked: Cly is the side panel of a wide screen (1024 px and up), not the inline one of a phone.
   const askAbout = (label: string) => { setDraft(`Can you explain this part: ${label.slice(0, 240)}?`); inputRef.current?.focus() }
   const beside = docked && visualPinned
   const boardProps = { pinned: visualPinned, onPinnedChange: setVisualPinned, fill: beside }
   const board = dashboard ? null
     : voice.hiddenBoard ? voice.hiddenBoard.visual ? <ClyStaticBoard key={voice.hiddenBoard.revision} visual={voice.hiddenBoard.visual} {...boardProps} /> : null
     : voice.guided.steps.length > 0 ? <ClyGuidedStage steps={voice.guided.steps} index={voice.guided.index} voiceActive={voiceActive} paused={voice.guided.paused} finished={voice.guided.finished} pause={voice.pausePlayback} resume={voice.resumePlayback} onAsk={askAbout} {...boardProps} /> : null

   // Inside the panel, where the board was, above the transcript:
   {beside ? null : board}

   // In the return, beside the panel:
   {open && beside && (board || heldPane) && questionId ? <ClyBoardPane questionId={questionId} questionLabel={questionLabel}>{board}</ClyBoardPane> : null}
   ```

4. The panel on the right must be at most half the screen wide, fixed at `top-8 bottom-8`, or change the same classes in `ClyBoardPane.tsx`.

## Check it

On a screen at least 1024 px wide, start Cly's voice and ask for a diagram. The board opens on the left with the question strip above it. Click the strip: the whole question opens. Press **Hide board**: the page comes back and the board folds into Cly's panel. On a phone the board stays inside the panel.

Not checked in the real website.
