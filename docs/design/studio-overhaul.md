# AetherStage studio overhaul: design brief

Status: approved for the K0 kit. Direction chosen: Flagship Console hardware around a Holographic Lab 3D room.

This brief replaces the instruction in `AETHERSTAGE_HANDOFF.md` to keep the current interface and its dense layout. `AGENTS.md` invariants still apply.

## The idea

A machined console with a window into a room where sound is visible. Controls are solid hardware. Everything inside the window is light.

## Signature features

1. **Visible sound.** Sources emit wavefronts when their level jumps. The wall lights softly where the existing ray tracer reports a first-order hit. Propagation is slowed so the eye can follow it. Visuals must not suggest more audible reflections than the engine produces (six first-order taps per source).
2. **One colour per sound.** The same colour runs through channel strip, knob LED rings, 3D emitter, trail, timeline lane and a pool of light on the floor.
3. **Past and future paths.** A fading trail behind each source and its upcoming path ahead of it.
4. **The window.** A machined bezel frames the 3D view. Its inner edge picks up the selected source's colour.

## Layout at 1880x880 (the owner's browser viewport)

| Region | Size | Contents |
|---|---|---|
| Header | 72 high | Brand, play/stop/loop, large timecode, BPM, room material, room dimensions, EAR POV, help, bounce |
| Left rail | 300 wide | Channel strips (56 high each, scrolls past 8), add menu, import button |
| Centre | about 1260x522 | 3D window. Spectrum analyser across its bottom edge. Acoustic readouts (rays, worklet load, absorption and RT60) as a corner card |
| Right rail | 320 wide | Two VU needles, peak bars and LUFS digits, goniometer filling the remaining height |
| Bottom dock | 260 high | Selected-source deck (760 wide) beside the arrangement timeline |
| Status line | 26 high | Unchanged content |

Measured on 2026-12-05 by injecting sizes into the running app:

- The inspector does **not** fit in the left rail at the new sizes. It moves to the bottom dock.
- Stacked, the deck is too tall for 260px. CENTER/OVERHEAD beside X/Y/Z fit it with 1px to spare at 15px text, so at the real sizes it needs more height or two columns.
- The right rail is the tightest region. The goniometer takes whatever height is left.
- The header fit in 72px at 15px text.
- 1280x720 has not been tested. Check it at the K1 review. At smaller sizes, rails and dock scroll. Nothing may be clipped or unreachable.

## Type and size

- Labels: Inter. Headings and brand: Space Grotesk. Digits: JetBrains Mono. All self-hosted from `@fontsource-variable`, no CDN (changed from IBM Plex on 2026-12-06 at the owner's request).
**The owner's main complaint is that text is far too small to read. This is a hard requirement.**

Update 2026-12-06: after seeing K1 the owner asked for text "a bit smaller". `--ui-scale` is now 0.875, so the floor is about 13px and the other sizes below scale with it.

| Use | Size |
|---|---|
| Absolute floor for any text, anywhere | 15px |
| Buttons, labels, channel names | 16px |
| Panel headings | 18px |
| Value readouts | 20px or larger |
| Timecode | 32px |

- The floor includes the small things: units, scale ticks on meters and the goniometer, timeline ruler and lane labels, 3D object labels, room axis letters, keyboard hints, tooltips, toasts, status line, secondary descriptions and anything drawn on canvas or SVG (measured as rendered on screen).
- If something does not fit at 15px, change the layout or remove decoration. Never shrink the text, abbreviate it into a puzzle, or clip it.
- Weight 500 or heavier below 20px. No light grey on dark grey. No letter-spacing wider than 0.06em.
- Main knobs 60px, compact header knobs 40px. Buttons at least 36px high.
- Put sizes in CSS custom properties with one `--ui-scale` multiplier (default 1, never used to go below the floor). Canvas code reads them with `getComputedStyle`.
- Tested on 2026-12-05 with most text forced to a uniform 15px: header, left rail, deck and timeline did not overflow at 1880x880. The larger sizes in this table have **not** been tested and will need more room, especially in the deck.
- The designer may change region proportions (dock height, rail widths, header or deck arrangement) to make these sizes fit. The 3D window must stay the largest region, and nothing may scroll or clip at 1880x880.

## Materials and colour

- Console: charcoal anodised and brushed metal, engraved labels, small screws at panel corners only, lit square buttons, LED-ring knobs. Static CSS and SVG, no image files.
- VU faces: warm cream with a black needle. Digits: amber.
- Room: near-black with luminous edges.
- Accents: cyan `#00f5d4`, amber `#ff9e00`, violet `#7b61ff`.
- Text contrast at least 4.5:1. Text never glows. State is never shown by colour alone.

## Hardcoded sizes that CSS cannot reach

- `src/ui/timeline.ts`: `9px` canvas font, `rulerHeight = 22`, `maxRowHeight = 38`.
- `src/ui/meters.ts`: `8px` scope font and its label offsets.
- `src/viewport/AcousticScene.ts`: `labelOffsets` (will collide at larger label sizes).
- `.object-label` in `studio.css`: 10px.

The timeline will later show full-length uploads, so do not style it around a fixed 8-bar loop.

## 3D and performance

- Bloom through an EffectComposer. The scene itself renders at **full** resolution (pixel ratio capped at 1.5) into a half-float target with `samples: 4`, because the renderer's `antialias` does not apply inside a composer. Only the bloom blur chain runs at half resolution. Finish with `OutputPass`.
- Add a quality switch: High (bloom) and Performance (no bloom).
- Room edges and trajectories use `Line2`/`LineMaterial`, because plain WebGL lines are 1px. Keep the instanced reflection rays.
- Pixel ratio stays capped at 1.5. Reuse geometries and materials. No per-frame allocation in new render code.
- No `backdrop-filter`. Do not animate `box-shadow` or `filter`.
- No more than three flashes per second. Honour `prefers-reduced-motion`.
- Target: 60fps and under 12ms per frame on the Vega 8, measured in the owner's real browser. Headless or software-rendered numbers do not count.

## Must not break

- No edits to `src/audio/`, `src/acoustics/` or `src/studio/`.
- Keep every control, shortcut, `data-el` value and aria attribute. The EAR POV button may stay in both places.
- Keep these queried classes and their inner structure: `.emitter-row`, `.emitter-select`, `.channel-meter i`, `.channel-meter b`, `.rename-entry`, `.track-grip`, `.peak-fill`, `.peak-tick`, `.wave-label`, `.wave-track`, `.playhead`, `.lane-labels`, `.arrangement-scroll`, `.dial`, `.dial-arc`, `.dial-needle`, `.knob-label`, `.knob-value`, `.knob-entry`, `.switch-bank`, `.number-pill`, `.object-label`, and state classes `.selected`, `.dragging`, `.playing`, `.running`.
- `npx tsc --noEmit`, `npx vitest run` and `npm run build` pass after every phase.

## Phases

| Phase | Owner | Output |
|---|---|---|
| K0 Kit | Codex | `kit.html` with type, knob, buttons, VU, panel finish, 3D room sample, and a full 1880x880 composite. No app files change. **Owner approves before K1.** |
| M | Claude | Frame-time readout in the app (done 2026-12-05). Baseline read by the owner in Brave |
| K1 App | Codex | Layout, hardware styling, VU needles and spectrum analyser on real audio, canvas text sizes, compact 1280x720 layout |
| K2 Room | Codex | Holographic room, signature features, bloom, quality switch in the real `AcousticScene` |

K0 was approved by the owner on 2026-12-05, including the olive-grey console colour.

Audio fixes (full-length uploads, stereo, project saving, more formats) follow the visual work.
