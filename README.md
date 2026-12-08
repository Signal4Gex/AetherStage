# AetherStage

Real-Time 6-DoF Ray-Traced Spatial Audio Studio & Binaural DAW.

## Quick Start

Use Node.js 22.12 or later. Run these commands from the project directory.

```bash
npm ci
npm run dev
```

Open the localhost URL that Vite prints and press **Play** to start the built-in four-emitter composition. Headphones reproduce the binaural cues. Drag an emitter or the listener to reposition it. Hold Shift to change elevation. Click the viewport to focus it, then use W/A/D and Shift+S to move the listener, Q/E to change height, the arrow keys to turn, or Z/C to roll. Keys 1–5 switch cameras, F frames the selected emitter, and H opens the shortcut sheet. Click or drag the arrangement ruler or waveforms to scrub playback.

Drop MP3, WAV, FLAC, M4A/AAC, OGG, OPUS or WEBM songs on the viewport to place them in the room. **BOUNCE** renders the arrangement and its reverb tail as a binaural 320 kbps MP3 or 24-bit / 48 kHz WAV, or as **AMBI**: a 4-channel first-order AmbiX WAV (ACN W, Y, Z, X; SN3D) for 360° video and head-tracked players (switch beside the button). AmbiX leaves out the binaural cues and binaural beats; the room reverb goes to W and Y as a diffuse field. A live mic starts muted for feedback protection. Offline export includes procedural instruments and imported stems.

Songs follow the **BPM** knob: each plays at its own speed at the tempo it was added at and varispeeds with it (pitch follows, like a turntable), so it never drifts from the grid. The project autosaves in the browser (IndexedDB, including the original song files) and comes back after a reload; **NEW** clears it and starts over. Live mics are not saved.

## Verification and production preview

```bash
npx tsc --noEmit
npx vitest run
npm run build
npm run preview
```

The app uses local browser audio and WebGL 2. Vite dev and preview enable cross-origin isolation for the shared-memory transport. When a local static server omits those headers, the audio engine uses its transferable MessagePort transport.
