# Codex job K1: bring the approved kit into the real app

The owner approved your K0 kit on 2026-12-05, olive-grey console included. Now the real studio must look like the composite **and still work exactly as before, sound included**. A beautiful app that breaks playback, a shortcut or a control is a failed job.

## Where you are

- Folder `/home/binarybandit/dev/aetherstage-codex`, branch `codex/studio-kit`. It now also contains Claude's frame-time readout (`src/ui/frame-stats.ts`, `data-el="frame-time"`).
- Dependencies are installed. Do not install anything.
- Do not push, reset, merge, rebase or switch branches.

## Read first

1. `AGENTS.md`
2. `docs/design/studio-overhaul.md` (the brief; still the authority, including the 15px text floor and "Must not break")
3. Your kit: `src/kit/` and `kit.html`
4. The app: `src/main.ts`, `src/ui/` (all of it), `src/viewport/AcousticScene.ts`

Write the file-by-file plan `AGENTS.md` asks for, then continue without waiting.

## Scope of K1

Everything **except** the 3D renderer itself, which is K2.

1. **Shared design tokens.** Move the type scale, colours and fonts into app files under `src/ui/` (for example `src/ui/tokens.css`) and make both the app and the kit import them. One source of truth; the kit must keep working.
2. **Layout and console.** Restyle `index.html`/`src/main.ts`/`src/ui/studio.ts`/`src/ui/studio.css`/`src/ui/controls/hardware.css` to match the approved composite: header, left rail of channel strips, framed 3D window, right rail, bottom dock with the selected-source deck beside the timeline, status line.
3. **Meters.** Add the VU needles and the spectrum analyser to the app, driven by real audio from `engine.left` and `engine.right` (the existing `AnalyserNode`s; they exist only after Play unlocks audio). Keep the goniometer, phase correlation, peak bars and LUFS working. Preallocate every typed array; nothing allocates per frame. When stopped, meters fall back to rest.
4. **Timeline and canvas text.** In `src/ui/timeline.ts` and `src/ui/meters.ts`, replace hardcoded sizes (`9px`, `8px`, `rulerHeight = 22`, `maxRowHeight = 38`) with values read from the tokens. Lanes stay correct with 1 to 12 sources and with long names.
5. **3D labels only.** `.object-label` and the listener label reach the 15px floor in the real viewport. You may change `labelOffsets` and label CSS in `AcousticScene.ts` so labels don't collide. Do not change its camera, geometry, materials or render loop (K2).
6. **Frame-time readout.** Keep `data-el="frame-time"` visible and styled with the other engine readouts. Do not change `frame-stats.ts`.

## Fixes from Claude's K0 review

- Channel-strip level meters are too thin. Make them clearly visible (at least 8px wide, most of the strip's height) with peak hold.
- **1280x720 must work without page scrolling.** The real app sets `overflow: hidden` on `html` and `body`. Add a compact layout so everything is reachable: regions may scroll internally, but nothing is clipped or unreachable, and the acoustic card must not cover the room (move it below the window or into the right rail).
- Check 1880x880 (primary), 1600x900, 1366x768 and 1280x720.

## Must keep working

- Every `data-el`, aria attribute, title, keyboard shortcut and queried class listed in the brief. You may restructure the HTML in `studio.ts` (for example moving the inspector into the bottom dock), but every hook the code reads must still exist and still work.
- No edits to `src/audio/`, `src/acoustics/` or `src/studio/`. No new dependencies.
- Existing tests keep passing. Add tests for any new pure logic (meter ballistics, spectrum bin mapping).

## How to verify (do all of it, then report what you saw)

Run the app in the background with `npm run dev -- --port 5198 --strictPort`. Use the installed Chromium with SwiftShader as in K0, plus `--autoplay-policy=no-user-gesture-required` so audio can start.

1. Screenshots at the four sizes above, before and after pressing Play, with at least three fix rounds.
2. Text audit: run your `installSizeAudit` on the real app in dev only (for example behind `?audit` and `import.meta.env.DEV`). No text under 15px. Check canvas text by reading the code.
3. Behaviour, by script in Chromium:
   - Play and pause by button and Space. The status becomes "Playback running", the timecode advances, and the VU, spectrum, peak and LUFS move with real signal.
   - Stop returns to 01:01:01. Loop toggles.
   - Keys 1 to 5 switch cameras, F focuses, H opens and closes the shortcut sheet, and M/S mute and solo.
   - Turning a knob changes its value. Path mode, X/Y/Z entry, CENTER and OVERHEAD all work.
   - Selecting a channel updates the deck. Rename by double-click. Reorder by Alt+Up/Down.
   - Add a synth from the + menu, then remove it.
   - Clicking or dragging the timeline seeks. Room material and W/H/D work. Bounce starts and shows progress (you do not need to save the file).
4. `npx tsc --noEmit`, `npx vitest run` and `npm run build` all pass, and `dist/` has no `kit.html`.

You cannot judge frame rate here. Do not claim a frame-rate result.

Commit on `codex/studio-kit` in logical steps.

## Report back

1. Commits and files changed.
2. Results of the three checks, and the behaviour list item by item (pass, fail, or not testable and why).
3. The audit's smallest text size at each screen size.
4. Screenshot paths.
5. Anything you changed outside the scope above and why. What you are least satisfied with.
