# AGENTS.md — AetherStage Engineering Constitution

## Project Identity
AetherStage is a 100% local, zero-cost, browser-native 6-DoF (Six Degrees of Freedom) Ray-Traced Spatial Audio Studio and Binaural DAW. Users place stems, procedural synths, and live mic inputs as physical sound emitters inside a 3D architectural room, choreograph their flight paths in 3D space, and mix in real-time binaural HRTF surround sound on standard headphones.

## Target Machine & OS Environment
- **Hardware:** AMD Ryzen 7 5700U (8C/16T) + AMD Radeon Vega 8 iGPU (Mesa RADV Vulkan/OpenGL) + 30GB DDR4 (~2666–2777 MT/s shared memory bandwidth).
- **OS & Audio:** Pop!_OS 24.04 Linux with PipeWire low-latency audio backend.
- **Zero External Dependencies / Zero Cost:** 100% offline-capable execution. Zero cloud APIs, zero external model weights, zero CDN font/script dependencies, zero telemetry.

## Hard Technical Invariants (Do Not Violate)
1. **AudioWorklet Real-Time Safety:**
   - NEVER allocate objects, arrays, strings, or closures inside `AudioWorkletProcessor.prototype.process()`. Pre-allocate all `Float32Array` delay lines, filter states, and mixing buffers in the constructor.
   - Support `SharedArrayBuffer` lock-free ring buffers when `crossOriginIsolated === true`, AND include an automatic `MessagePort` `Float32Array` transferable fallback so audio never crashes even if a browser disables `SharedArrayBuffer`.
   - Load worklet modules in Vite using `new URL('./spatial-processor.ts', import.meta.url)` or Vite's `?worker&url` pattern, verified cleanly with both `npm run dev` and `npm run build`.
2. **Binaural & Acoustic Math Precision:**
   - Speed of sound `c = 343.0 m/s`. Head radius `r = 0.0875 m` (Woodworth spherical head ITD formula: `Δt = (r / c) * (θ + sin(θ))`, clamped strictly to `[-0.00075s, +0.00075s]`).
   - Doppler pitch ratio clamped to `[0.5, 2.0]` with smooth one-pole parameter slewing (`tau = 15ms`) to prevent zipper noise or runaway delay-pointer discontinuities.
   - All feedback delay networks (8-channel FDN reverb) MUST use unitary Hadamard/Householder feedback matrices with frequency-dependent damping gains strictly `< 0.98` so the reverb tail is unconditionally stable and never self-oscillates.
3. **Vega 8 Integrated GPU Performance Budget:**
   - Cap renderer pixel ratio at `Math.min(window.devicePixelRatio, 1.5)`.
   - Reuse geometries and materials; update acoustic reflection ray vertex positions in-place via `BufferAttribute.needsUpdate = true` instead of recreating `THREE.Line` meshes per frame.
   - Target steady 60fps with `< 12ms` frame time and `< 25%` AudioWorklet render quantum budget (`128 samples @ 48kHz = 2.67ms`).
4. **30GB RAM Advantage:**
   - Decode imported audio stems (`.wav`, `.mp3`, `.ogg`, `.flac`) into uncompressed 32-bit float `AudioBuffer`s in memory with precomputed waveform peak mipmaps for instant zero-lag scrubbing and visual rendering.

## Execution & Verification Discipline
- Work strictly phase-by-phase.
- Before writing code in any phase, output a concise file-by-file plan.
- After completing each phase, run `npx tsc --noEmit` and `npx vitest run` (and `npm run build` in Phase 4). Fix every compiler warning, type error, or failing test before proceeding to the next phase.
- Zero `TODO`s, zero placeholder stubs, zero dead UI buttons.
