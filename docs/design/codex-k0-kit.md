# Codex job K0: design kit for AetherStage

You are the visual designer and builder. Claude Code reviews your work, then the owner approves it. Nothing in the real app is restyled until that approval.

## The one thing the owner cares about most

The current app's text is tiny and hard to read, and it looks like every other generic dark dashboard. Your work must be **large, effortless to read, and unlike a generic web app**. A beautiful result with small text is a failed job.

## Where you are

- Folder `/home/binarybandit/dev/aetherstage-codex`, branch `codex/studio-kit`.
- Dependencies and fonts are already installed. Do not install anything.
- Do not push, reset, merge, rebase or switch branches.

## Read first, in this order

1. `AGENTS.md`
2. `docs/design/studio-overhaul.md` (the design brief; it is the authority on look, layout and sizes)
3. `src/ui/studio.ts`, `src/ui/studio.css`, `src/ui/controls/`, `src/ui/timeline.ts`, `src/ui/meters.ts`
4. `src/viewport/AcousticScene.ts`, `src/viewport/visuals.ts`, `src/studio/project.ts`

Where `AETHERSTAGE_HANDOFF.md` says to keep the current interface, the brief wins. `AGENTS.md` asks for a file-by-file plan before coding: write it, then continue without waiting for a reply.

## Build

A standalone page, `kit.html` in the project root, with all its code in new files under `src/kit/`. Vite serves it in dev. The production build must not include it.

Import fonts like this (weights 400, 500, 600, 700 exist):

```ts
import '@fontsource/ibm-plex-mono/500.css'
import '@fontsource/ibm-plex-sans-condensed/600.css'
```

### Reuse the real code (import it, never edit it)

This kit becomes the real app next, so it must fit the app's existing structure.

- Build knobs, switch banks and number fields with `RotaryKnob`, `SwitchBank` and `NumericPill` from `src/ui/controls/`, and restyle their existing DOM with new CSS (override `hardware.css`).
- Use the class names listed in the brief's "Must not break" section for channel strips, meters, timeline and labels.
- Feed the 3D scene and its numbers from `createDemo()` and `emitterMotion()` (`src/studio/project.ts`) and `headRelative()` and `traceReflections()` (`src/acoustics/raytracer.ts`), so positions, labels and rays are real.

It has two views.

### View 1: `/kit.html?view=composite` (build and perfect this first)

The whole studio, filling the window, designed for exactly 1880x880 with no page scrolling. It uses the layout table in the brief and shows all of this:

- **Header:** AETHERSTAGE brand; PLAY, STOP, LOOP; BPM 110; timecode 01:01:01; 48.0 kHz BINAURAL HRTF; ANECHOIC, WOOD (selected), CONCRETE, CATHEDRAL, GLASS; W 14.0, H 6.0, D 12.0; EAR POV; ?; BOUNCE 24-BIT WAV.
- **Left rail:** "Emitter console 04", add button, four channel strips (name, source type, level meter, M, S, drag grip): Sub-Bass Anchor (selected, cyan), Harmonic Pad (violet), Euclidean Pluck (amber), Granular Air (blue `#57a7ff`); IMPORT STEMS, WAV / MP3 / OGG / FLAC.
- **3D window:** machined bezel; PERSP, TOP, SIDE, FRONT, EAR POV, FOCUS, RAYS, 1 BOUNCE, FIT; room name and "14 × 6 × 12 m"; listener head; four labelled sources (name, distance, elevation); trails and future paths; reflection rays and wall hits; one or more wavefronts; floor light; axis marker; drag hint; spectrum analyser along the bottom edge; corner card with reflection rays 24, worklet load, and 125 Hz / 1 kHz / 8 kHz absorption and RT60.
- **Right rail:** two VU needle meters, L/R peak bars with scale, momentary and short-term LUFS, true peak, goniometer, phase correlation.
- **Bottom deck:** selected source name and remove button; knobs GAIN, SPEED, RADIUS, DOPPLER, REFLECT; STATIC, ORBIT, HELIX, PENDULUM, FIG-8; X, Y, Z; CENTER, OVERHEAD.
- **Timeline:** heading, loop length 8 bars, ruler, four coloured lanes with waveforms, playhead, trajectory-cycle marks. It must be built to scroll and zoom later.
- **Status line:** "Ready to play", "Binaural stereo".

Show the studio **mid-playback**, consistently: the play button reads PAUSE and is lit, the timecode is around 03:02:01, the status reads "Playback running", and the playhead is in bar 3. Use realistic non-zero meter values and gently animate meters, sources and waves. Honour `prefers-reduced-motion`. No audio is needed.

You may change region proportions to fit the text sizes (see the brief). The 3D window stays the largest region and nothing scrolls.

### View 2: `/kit.html` (specimens, after the composite is right)

Type scale with sizes labelled; LED-ring knob; lit buttons off, on, disabled, focused; switch bank; channel strip; panel finishes; bezel; VU meter; colour tokens with contrast ratios.

Every control must react to mouse and keyboard (`AGENTS.md` forbids dead buttons). A visual state change (pressed, selected, hover, focus, knob turning) is enough. Do not rebuild audio or project logic in the kit.

## Design direction

Flagship studio hardware wrapped around a holographic window.

- The console is physical: dark brushed and anodised metal, believable depth from edges and light, engraved labels, deliberate grouping, generous alignment, one clear light direction.
- The window is light: near-black space, thick luminous room edges, colour that spills from each source.
- Hierarchy: the 3D window first, then transport and timecode, then the selected source, then everything else. Not every panel gets the same weight.
- Avoid: identical bordered boxes everywhere, flat grey rectangles, tiny uppercase captions, decorative text, emoji, glowing text, gradients used as filler.
- Original work. Do not copy any commercial plugin or console artwork. No image files; use CSS, SVG, canvas and shaders.

## Hard rules

- New files only. Do not change any existing file.
- No network calls, CDN assets or image files.
- No text under **15px** anywhere, including canvas, SVG and 3D labels as rendered. Follow the brief's size table. Define sizes once and use them from both CSS and canvas code.
- Text contrast at least 4.5:1.
- Follow the brief's "3D and performance" section. It specifies thick lines with `Line2`, bloom settings and the quality switch (include a working High / Performance toggle in the window).
- You cannot judge frame rate on this setup. Do not claim any frame-rate target.

## Look at your own work

Do not judge the design from code. Start the dev server **in the background** (it does not exit on its own), wait until the port answers, screenshot, and stop it when you finish:

```bash
npm run dev -- --port 5198 --strictPort
```

```bash
mkdir -p ~/snap/chromium/common/aether-kit && /snap/bin/chromium --headless=new --no-first-run --user-data-dir="$HOME/snap/chromium/common/aether-kit/profile" --use-angle=swiftshader --enable-unsafe-swiftshader --window-size=1880,880 --timeout=8000 --screenshot="$HOME/snap/chromium/common/aether-kit/composite.png" "http://localhost:5198/kit.html?view=composite"
```

These likely need your approval to run outside the sandbox; ask. Snap warnings about mount namespaces are harmless. Open the PNG and inspect it. If screenshots are impossible, say so plainly in your report; do not describe a look you have not seen.

Make **at least three** screenshot-and-fix rounds. In each, check:

1. Can every word and number be read at a glance?
2. Is anything clipped, overlapping, colliding (especially 3D labels) or scrolling?
3. Is everything in the composite list present?
4. Does it still look like a generic dashboard anywhere? Fix that area.
5. Would this pass as a premium product's hero screenshot?

### Built-in size audit

On load, the page finds the smallest computed font size of all visible HTML and SVG text (allowing for transforms and viewBox scaling) and writes it, with any offenders, into `<output id="audit" hidden>`. Read it by running the command above with `--dump-dom` in place of `--screenshot=...`. It must report no text under 15px. Canvas text is not covered, so check it by reading your code.

## Finish

Run these; all must pass:

```bash
npx tsc --noEmit
npx vitest run
npm run build
```

Confirm `dist/` has no `kit.html`. Commit on `codex/studio-kit`.

## Report back

1. Files and commits.
2. Results of the three checks.
3. The smallest text size the audit found.
4. Contrast ratios for each text colour on its background.
5. Screenshot path and number of fix rounds.
6. What you could not do, what you would change in the brief, and what you are least satisfied with.
