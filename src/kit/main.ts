import '@fontsource-variable/inter/wght.css'
import '@fontsource-variable/jetbrains-mono/wght.css'
import '@fontsource-variable/space-grotesk/wght.css'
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
