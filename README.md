# AetherStage

Real-Time 6-DoF Ray-Traced Spatial Audio Studio & Binaural DAW.

## Quick Start

Use Node.js 22.12 or later. Run these commands from the project directory.

```bash
npm ci
npm run dev
```

Open the localhost URL that Vite prints and press **Play** to start the built-in four-emitter composition. Headphones reproduce the binaural cues. Drag an emitter or the listener to reposition it. Hold Shift to change elevation. Click the viewport to focus it, then use W/A/D and Shift+S to move the listener, Q/E to change height, the arrow keys to turn, or Z/C to roll. Keys 1–5 switch cameras, F frames the selected emitter, and H opens the shortcut sheet. Click or drag the arrangement ruler or waveforms to scrub playback.

Drop WAV, MP3, OGG, or FLAC stems on the viewport to place them in the room. **BOUNCE 24-BIT WAV** renders one loop and its reverb tail at 24-bit PCM, 48 kHz stereo. A live mic starts muted for feedback protection. Offline export includes procedural instruments and imported stems.

## Verification and production preview

```bash
npx tsc --noEmit
npx vitest run
npm run build
npm run preview
```

The app uses local browser audio and WebGL 2. Vite dev and preview enable cross-origin isolation for the shared-memory transport. When a local static server omits those headers, the audio engine uses its transferable MessagePort transport.
