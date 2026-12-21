import { createRoot } from 'react-dom/client'
import '../index.css'
import { App } from './App'
import { initGuide } from './store'
import { setupPwa } from '../shared/pwa'

setupPwa()
void initGuide()
createRoot(document.getElementById('root')!).render(<App />)
