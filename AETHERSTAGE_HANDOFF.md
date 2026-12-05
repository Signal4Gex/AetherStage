# AetherStage Engineering Handoff

**For ChatGPT browser Sol-Medium**  
**Snapshot date** 2026-11-28  
**Source workspace** `/home/binarybandit/dev/aetherstage`

AetherStage is a local, zero-cost, browser-native 6-DoF spatial audio studio and binaural digital audio workstation. The user places imported stems, procedural instruments, and live microphones as sound emitters in a 3D room, choreographs their motion, monitors the mix on headphones, and bounces it to a stereo WAV.

The working tree contains both completed builds. The original four phases delivered the acoustic engine, real-time DSP, offline WAV export, Three.js viewport, and four-emitter demo. The follow-up six-layer redesign turned that application into an edge-to-edge 2031 spatial mastering console. Keep the current interface and audio behavior as the baseline for the next request.

## Current direction (2026-12-05, overrides anything below)

The owner is overhauling the interface. `docs/design/studio-overhaul.md` is the authority on look, layout and text sizes. Wherever this handoff says to keep the current interface, its dense layout or its small type, ignore that. The audio behaviour remains the tested baseline.

## Read This First

- Read `AGENTS.md` and `SPEC.md` completely when source access is available. `AGENTS.md` defines engineering invariants and phase gates. `SPEC.md` describes the original product. This handoff records the later console workflow and exactly where the current implementation differs in scope from the original design brief.
- The source exists in the local working tree. At handoff, Git reported `master` with no commits and the project files were untracked. A Git clone or a branch name alone would therefore be insufficient to recover this build. For code-level work in a browser chat, provide the working-tree source along with this report.
- All three final checks passed on the current source with 21 unit tests and a warning-free build. Chromium also verified both worklet transports and WAV export. Sustained 60 fps, frame-time headroom, and audio performance on the physical Vega 8 and PipeWire system remain open measurements.
- No follow-on implementation task has been specified. Take the next change from the user's request and preserve the tested baseline.

## Run and Verify

Use Node.js 22.12 or newer. From the project root, run the following and open the localhost URL Vite prints.

```bash
npm ci
npm run dev
```

Press **Play** or **Space** to unlock Web Audio and start the demo. A fresh load starts with the demo in memory. The browser runs the application locally once dependencies are installed.

```bash
npx tsc --noEmit
npx vitest run
npm run build
npm run preview
```

The stack is strict TypeScript, Vite, Vitest, native DOM and Canvas 2D, Three.js with WebGL 2, and Web Audio. Use the lockfile for exact dependency versions. Vite serves `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` in both dev and preview. On a local server without those headers, the audio engine automatically uses recyclable transferable `Float32Array` packets over MessagePort.

## Studio Workflow

The chassis fills the browser viewport. A 40 px transport sits above a 280 px desktop emitter console, a central acoustic chamber, and a right-side Master Bus. A full-width waveform timeline fits in the bottom dock. The work surface uses matte obsidian `#06080C`, recessed bays `#0A0E15`, machined dividers `#19212E`, tabular monospace telemetry, and cyan `#00F5D4`, amber `#FF9E00`, and violet `#7B61FF` accents. The look draws on studio tools and hardware including Dolby Atmos Renderer, FabFilter Pro-Q, Bitwig Studio, and Teenage Engineering. Use the existing AetherStage design language for future additions.

- **Transport.** PLAY pauses and resumes, STOP returns to the first sixteenth, and LOOP toggles repeat versus stopping at the next loop boundary. The transport shows BPM, bar/beat/sixteenth, live sample rate, and binaural mode. The default session is 110 BPM and eight bars. BPM accepts 60–180 and loop length accepts 8–64 bars.
- **Room.** The top switch bank chooses Anechoic Foam, Studio Wood, Concrete Bunker, Cathedral Stone, or Glass Atrium. The W/H/D encoders use 0.5 m steps. Width and depth span 4–36 m and height spans 2.5–16 m.
- **Emitter console.** Add a synth, load a stem, or add a microphone. WAV, MP3, OGG, and FLAC imports decode locally. Dropping a file on the viewport places the new emitter at the projected point in the current view. Tracks have live RMS LEDs and peak holds, inline renaming by double-click, mute and solo switches, a drag grip for reordering, and a remove button in the inspector. The project supports up to 12 emitters.
- **Inspector.** Gain spans −48 to +12 dB, orbit speed 0.10× to 4.00×, orbit radius 0.50–8.00 m, Doppler intensity 0–150%, and early reflection send 0–100%. Set exact X/Y/Z values by clicking the coordinate pills. CENTER and OVERHEAD place the source at the current playhead beat. The mode bank selects Static, Orbit, Helix, Pendulum, or Figure-8. SVG encoders accept vertical drag, Shift for fine movement, wheel, arrow keys, double-click reset, and numeric entry through their value readouts. Switch banks and the scrub surface use custom controls in place of native range inputs and select menus.
- **Chamber.** PERSP is the orbit view. TOP maps XZ, SIDE maps YZ, FRONT maps XY, and EAR POV looks from the listener. Drag a source or listener within the camera's editing plane, or Shift-drag to change height. FOCUS frames the selected emitter and FIT restores room framing. The view draws metric grids and wall brackets, animated pressure rings, dashed trajectories, wall impacts, and collision-aware callouts with source name, distance, and head-relative elevation.
- **Arrangement.** Click or drag anywhere in the waveform or ruler to seek. Stems use in-memory peak mipmaps. A separate worker generates multiresolution synth previews from the existing synth code and caches them by instrument and tempo. Mic lanes display RMS history from monitoring. Muted and non-soloed lanes dim. Violet cycle markers show completed trajectories using the full period of eight beats divided by the speed multiplier.
- **Master Bus and bounce.** The right dock displays the post-mix Lissajous scope, phase correlation, stereo true-peak bars, momentary and short-term LUFS, active reflections, worklet load, and three absorption bands with estimated RT60. BOUNCE 24-BIT WAV reports progress in the transport and downloads one loop plus a reverb tail. The bounce includes stems and synths. Live mic is for monitoring and starts muted for feedback protection.

### Shortcuts

| Key | Action |
| --- | --- |
| Space | Play or pause |
| Enter or 0 | Return the playhead to the beginning. Enter also activates a keyboard-focused control. |
| M or S | Mute or solo the selected emitter |
| 1–5 | Perspective, top, side, front, or ear POV |
| F | Frame the selected emitter |
| H or ? | Toggle the shortcuts sheet |
| Alt+Up or Alt+Down | Reorder the focused channel |
| W, A, D, and Shift+S | Move the listener with the viewport focused. Shift+S moves backward so S stays Solo. |
| Q/E, arrow keys, and Z/C | Change listener height, yaw/pitch, and roll inside the focused viewport |

Global shortcuts are ignored while typing. In ear POV, dragging empty space changes the look direction.

## Default Demo

Studio Wood room at 14 × 6 × 12 m, 110 BPM, eight bars, and loop enabled. The listener starts at X 0, Y 1.65, Z 1.10 m with zero yaw, pitch, and roll.

| Emitter | Source | Path | Speed and radius |
| --- | --- | --- | --- |
| Sub-Bass Anchor | Sub-Bass Drone | Static at floor center, Y 0.32 m | Stationary |
| Harmonic Pad | Harmonic Pad | Horizontal orbit | 0.25× and 3.9 m |
| Euclidean Pluck | Euclidean Pluck | Overhead helix | 0.50× and 2.5 m |
| Granular Air | Granular Air Pulse | Figure-8 swarm | 0.75× and 5.4 m |

## Architecture and Entry Points

| Path | Responsibility |
| --- | --- |
| `src/main.ts` and `src/ui/studio.ts` | Mount the console, coordinate controls and transport, and connect the project, engine, viewport, timeline, and meters. |
| `src/ui/studio.css` and `src/ui/controls/` | Chassis and reusable rotary, switch-bank, and numeric-pill controls. |
| `src/ui/timeline.ts`, `waveforms.worker.ts`, and `meters.ts` | Canvas waveform timeline, cached synth previews, phosphor scope, and peak ballistics. |
| `src/studio/project.ts` | Project and emitter types, stable voice slots, demo defaults, trajectory placement, and Eyring decay estimates. |
| `src/acoustics/materials.ts`, `raytracer.ts`, and `trajectories.ts` | Surface absorption and scattering, rectangular image-source intersections, Doppler, head-relative cues, and analytic paths and velocities. |
| `src/viewport/AcousticScene.ts` and `visuals.ts` | Three.js renderer, camera and pointer interaction, dynamic geometry, chamber, rays, impacts, wavefronts, and callouts. |
| `src/audio/engine.ts` | User-gesture AudioContext lifecycle, stem decode and peak mipmaps, mic routing, shared control exchange, stereo analyser taps, and the main-thread view of telemetry. |
| `src/audio/parameters.ts`, `transport.ts`, and `wiring.ts` | Typed control and report layouts, single-producer/single-consumer float rings, fallback packets, and Vite worklet loading. |
| `src/audio/spatial-processor.ts` and `spatial-mixer.ts` | AudioWorklet entry point and the common real-time and offline sample renderer. |
| `src/audio/dsp.ts`, `fdn-reverb.ts`, and `synthesizers.ts` | Fractional delays and biquads, the eight-channel Hadamard feedback delay network, and the four procedural instruments. |
| `src/audio/loudness.ts`, `true-peak.ts`, and `load.worker.ts` | K-weighted loudness windows, 4× FIR intersample true peak, and active-voice load benchmarking. |
| `src/audio/exporter.ts` | Snapshot the project, compile choreography for OfflineAudioContext, render with the shared worklet, and encode stereo RIFF PCM WAV. |

### Acoustic and Audio Behavior

- World units are metres. The X/Z footprint is centered on the origin, the floor is Y = 0, and the default listener faces −Z. Listener-relative azimuth, elevation, and range include yaw, pitch, and roll. A moving emitter's UI coordinate is its evaluated position at the current beat. Its stored `center` is the trajectory anchor. Use `positionEmitter()` for exact placement and `emitterMotion()` for current position and analytical velocity.
- The shoebox image-source solver returns exact first-order wall hits and valid second-order paths, with path length, delay, air low-pass cutoff, and band-weighted reflection pressure. Speed of sound is 343 m/s. The six audible early taps are the first-order bounces. The **2 BOUNCES** control adds second-order visualization. Early send scales reflection energy and leaves the direct path and FDN send at their existing settings.
- The worklet generates or reads the source, applies fractional-delay Doppler, geometric attenuation, an air low-pass, binaural interaural delays, head-shadow shelving, and modeled elevation pinna filters. The binaural cues use a parametric head model with an 8.75 cm radius and a Woodworth ITD limited to ±0.75 ms. Doppler remains in the `[0.5, 2.0]` ratio range and uses 15 ms slewing.
- The instruments are a detuned oscillator and sub-octave drone, a four-voice saw/triangle pad, an E(5,16) Karplus–Strong pluck, and filtered noise bursts with resonant bandpass shimmer. Imported audio stays in memory as decoded float AudioBuffers with peak mipmaps. The engine sends a mono PCM copy to the worklet for spatial point-source playback. Mic input enters the worklet through a MediaStreamAudioSourceNode.
- The renderer mixes the direct paths, six early taps per emitter, and an eight-channel Hadamard FDN tail. Room size and material drive the FDN. New room settings crossfade between independent delay tanks, and per-band feedback gains cap at 0.979. A linked soft knee runs before stereo output and true-peak measurement. LUFS uses K-weighted 400 ms and 3 s windows. The DSP load display stays within 0–100% and uses a labeled local estimate when a worklet clock is unavailable.
- Emitter `slot` identifies the worklet input, stem, mic, and telemetry, even after channel reordering. The worklet owns transport time. Seeking changes the project epoch and resets DSP history at the new beat. The live UI reads worklet reports and estimates the playhead between reports. Offline rendering takes a project snapshot and uses a separate OfflineAudioContext and the same mixer, with a stationary listener pose and automated emitter trajectories. The file format is interleaved 24-bit signed little-endian PCM, two channels, at 48 kHz.

### Room Material Coefficients

The three absorption columns describe energy at the named frequencies. Scattering is the fraction of surviving energy sent away from the specular reflection. The diagnostics use the room volume and total surface area to estimate RT60 for each band.

| Material | 125 Hz | 1 kHz | 8 kHz | Scattering |
| --- | ---: | ---: | ---: | ---: |
| Anechoic Foam | 0.32 | 0.88 | 0.97 | 0.36 |
| Studio Wood | 0.27 | 0.13 | 0.17 | 0.21 |
| Concrete Bunker | 0.01 | 0.02 | 0.05 | 0.07 |
| Cathedral Stone | 0.02 | 0.04 | 0.07 | 0.33 |
| Glass Atrium | 0.18 | 0.04 | 0.02 | 0.04 |

## Engineering Invariants

- Keep runtime execution completely local. Avoid cloud APIs, telemetry, CDN assets, and external model downloads. The target is Pop!_OS 24.04 with PipeWire on a Ryzen 7 5700U, Radeon Vega 8, and 30 GB DDR4.
- Keep the AudioWorklet render path allocation-free. Allocate delay lines, filters, FIR histories, meter scratch buffers, and transport packets outside `process()`. Keep both audio transport modes working. Change the control and report layouts in concert with their readers, worklet, and offline path.
- Keep the renderer at `Math.min(devicePixelRatio, 1.5)`. Reuse geometries and materials and update preallocated instanced ray endpoints and wall-hit attributes in place. Target steady 60 fps, under 12 ms frame time, and under 25% of an audio quantum. A 128-sample quantum at 48 kHz is about 2.67 ms.
- Preserve the dense instrument layout and stateful hardware controls. Before changing code, provide a concise file-by-file plan. Finish each phase with TypeScript and Vitest before moving on. Run the production build at the final gate and when the task requires it. Keep the UI fully functional.

## Verified Baseline and Remaining Measurements

| Check | Result |
| --- | --- |
| TypeScript, Vitest, and production build | All commands passed on 2026-11-28. Vitest ran 21 tests across acoustic and DSP suites. The production build emitted zero warnings. |
| Acoustic and DSP regression coverage | First- and second-order geometry, ITD/ILD symmetry, listener orientation, Doppler direction and clamping, trajectory continuity, WAV encoding, FDN orthogonality and decay, fractional interpolation, loudness windows, shared-ring backpressure, stereo rendering, seek and one-shot transport, independent reflection send, and intersample true peak. |
| Chromium studio checks | Dev and production preview, five cameras, focus, channel reorder and rename, numeric settings, shortcuts, waveform scrubbing, one-shot loop stop, file drops, live stereo telemetry, and bounce. Earlier Chromium checks also decoded MP3, OGG, and FLAC and exercised mic permission with a fake device. |
| SharedArrayBuffer and MessagePort | The same test scene produced byte-identical WAVs through the two browser paths. `ffprobe` reported `pcm_s24le`, 48,000 Hz, two channels, and 24 bits per sample. |
| Physical hardware targets | Browser verification used Chromium with software rendering. The Vega 8 frame-time budget and PipeWire playback under load still require measurements on the target machine. |

## Starter Message for Sol-Medium

> Continue AetherStage from the working-tree snapshot described in this handoff. Read AGENTS.md and SPEC.md when source is provided. Treat the existing mastering console, spatial DSP, audio routing, and WAV bounce as the tested baseline. Use my next request to set scope and preserve the local-only and real-time constraints. For code changes, map the affected files first, work phase by phase, and report the TypeScript, Vitest, and production build results. Keep physical Vega 8 and PipeWire performance claims tied to hardware measurements.
