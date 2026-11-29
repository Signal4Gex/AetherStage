import './ui/studio.css'
import { mountStudio } from './ui/studio'

const dispose = mountStudio(document.querySelector<HTMLElement>('#app')!)
if (import.meta.hot) import.meta.hot.dispose(dispose)
