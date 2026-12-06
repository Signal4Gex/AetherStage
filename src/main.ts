import '@fontsource-variable/inter/wght.css'
import '@fontsource-variable/jetbrains-mono/wght.css'
import '@fontsource-variable/space-grotesk/wght.css'
import './ui/controls/hardware.css'
import './ui/tokens.css'
import './ui/studio.css'
import { restoreSession, type RestoredSession } from './studio/session'
import { loadSessionJson } from './studio/storage'
import { mountStudio } from './ui/studio'
import { installTooltips } from './ui/tooltips'

// Canvas text is painted once per resize, so the faces must be ready before the first paint.
await Promise.all([
  document.fonts.load('500 14px "JetBrains Mono Variable"'),
  document.fonts.load('600 14px "Inter Variable"'),
  document.fonts.load('700 16px "Space Grotesk Variable"'),
]).catch(() => undefined)

const root = document.querySelector<HTMLElement>('#app')!
// Pick up the autosaved project, if any; anything unreadable falls back to the demo room with a notice.
let restored: RestoredSession | undefined
let restoreFailed = false
try {
  const json = await loadSessionJson()
  if (json) {
    restored = restoreSession(json)
    restoreFailed = !restored
  }
} catch {
  // IndexedDB can be unavailable (private windows, disabled storage); the studio still runs without autosave.
}
const dispose = mountStudio(root, restored, restoreFailed)
installTooltips(root)

if (import.meta.env.DEV && new URLSearchParams(location.search).has('audit')) {
  // Development only: writes the smallest rendered text size into <output id="audit">.
  const output = document.body.appendChild(document.createElement('output'))
  output.id = 'audit'
  output.hidden = true
  const { installSizeAudit } = await import('./ui/typography')
  installSizeAudit(root, output)
}
if (import.meta.hot) import.meta.hot.dispose(dispose)
