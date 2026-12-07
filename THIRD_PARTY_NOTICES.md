# Third-party notices

AetherStage bundles the following open-source software.

## LAME MP3 encoder (via @breezystack/lamejs)

- Used for: MP3 export (`src/audio/mp3.ts`, run in its own worker chunk `mp3.worker`).
- Package: [`@breezystack/lamejs`](https://www.npmjs.com/package/@breezystack/lamejs) 1.2.7, a JavaScript port of [LAME](https://lame.sourceforge.io/).
- Source: https://github.com/shijinyu/lamejs
- License: GNU Lesser General Public License v3.0 (LGPL-3.0). The full text ships in `node_modules/@breezystack/lamejs/LICENSE` and at https://www.gnu.org/licenses/lgpl-3.0.html.

The library is used unmodified and is loaded as a separate script (the `mp3.worker` chunk), so it can be replaced with another build of the same library without changing the rest of AetherStage.

## Fonts

Inter, Space Grotesk and JetBrains Mono are bundled from the `@fontsource-variable` packages under the SIL Open Font License 1.1.
