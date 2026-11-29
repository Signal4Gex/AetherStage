# SPEC.md — AetherStage Technical Specification (v1.0)

## 1. Acoustic Ray-Tracing & Room Engine (`src/acoustics/`)
- **Parametric 3D Room:** Configurable room dimensions (`Width x Height x Depth` in meters) with selectable surface materials (`Anechoic Foam`, `Studio Wood`, `Concrete Bunker`, `Cathedral Stone`, `Glass Atrium`), each defining frequency-dependent absorption coefficients (Low, Mid, High).
- **First-Order & Second-Order Image-Source Raytracer:** Computes real-time specular reflections from the 6 room walls/ceiling/floor to the Listener Head position, calculating exact path distance, air-absorption low-pass cutoff, and wall material damping per reflection ray.
- **Visual Acoustic Rays:** Renders live glowing acoustic bounce lines from each emitter to the walls to the listener's ears, color-coded by frequency energy and attenuation.

## 2. Binaural 6-DoF Spatial Audio Engine (`src/audio/`)
- **Listener Rig:** Movable & rotatable 3D listener head (`X, Y, Z, Yaw, Pitch`) controlled via WASD + mouse orbit or "Head-Locked / Free-Roam" toggle.
- **Per-Emitter Spatial DSP Chain:**
  1. **Doppler Pitch-Shift Delay Line:** Fractional-delay interpolation driven by relative radial velocity between emitter and listener.
  2. **Distance Attenuation & Air Absorption:** Inverse-square roll-off + distance-mapped biquad low-pass filter.
  3. **Binaural ITD/ILD + Elevation Pinna Filter:** Sub-millisecond Interaural Time Difference (head-radius delay), Interaural Level Difference shadow filter, and vertical elevation spectral notch filter so sounds above/below feel genuinely 3D on headphones.
  4. **8-Channel Feedback Delay Network (FDN) Late Reverb:** Lush, metallic-free algorithmic room tail driven by room volume and material absorption.

## 3. Studio & Choreography Features (`src/studio/`)
- **Multi-Track Emitter Lanes:** Drag-and-drop local `.wav`/`.mp3`/`.ogg`/`.flac` stems OR launch built-in procedural spatial synths (Sub-Bass Drone, Granular Pulse, Harmonic Pad, Live Mic Input).
- **3D Flight-Path Choreographer:** Assign autonomous 3D motion trajectories to any sound emitter (`Static`, `Horizontal Orbit`, `Helix Spiral`, `Pendulum Overhead`, `Figure-8 Swarm`) synced to project BPM.
- **Offline Spatial Master Bounce:** Renders the entire 3D spatial mix at faster-than-realtime speed using `OfflineAudioContext` directly to a downloadable 24-bit/48kHz stereo binaural `.wav` file.

## 4. Visual Studio Aesthetic (`src/ui/`)
- **Design Language:** Futuristic obsidian mastering console (`#080A0F` void black, `#00F5D4` acoustic cyan, `#FF9E00` reflection amber, `#7B61FF` elevation violet) with crisp monospace telemetry readouts (LUFS meter, stereo phase correlation scope, CPU/AudioWorklet load gauge).
