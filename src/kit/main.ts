import '@fontsource/ibm-plex-mono/500.css'
import '@fontsource/ibm-plex-mono/600.css'
import '@fontsource/ibm-plex-sans-condensed/500.css'
import '@fontsource/ibm-plex-sans-condensed/600.css'
import '@fontsource/ibm-plex-sans-condensed/700.css'
import '../ui/controls/hardware.css'
import '../ui/tokens.css'
import './console.css'
import { mountComposite } from './composite'
import { mountSpecimens } from './specimens'
import { installSizeAudit, installTooltips } from './type'

const root = document.querySelector<HTMLElement>('#kit')!
if (new URLSearchParams(location.search).get('view') === 'composite') mountComposite(root)
else mountSpecimens(root)
installTooltips(root)
installSizeAudit(root, document.querySelector<HTMLOutputElement>('#audit')!)
