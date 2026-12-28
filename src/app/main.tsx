import { createRoot } from 'react-dom/client'
import '../index.css'
import { App } from './App'
import { init, onlyTab } from './store'
import { setupPwa } from '../shared/pwa'
import { unlockAudio } from '../shared/feedback'
import { DEMO, TUTORIAL, db } from '../db/schema'

setupPwa()
void onlyTab()
  .then(async () => {
    if (!TUTORIAL) return
    await Promise.all(db.tables.map((t) => t.clear()))
    await (await import('./demo')).seedDemo()
  })
  .then(init)
  .then(async () => DEMO && (await (await import('./demo')).seedDemo()) && location.reload()) // 빈 화면으로 먼저 그려진 것을 새로 그린다
// 소리는 첫 클릭·키 입력 뒤에만 낼 수 있다
for (const ev of ['pointerdown', 'keydown']) window.addEventListener(ev, unlockAudio, { once: true })

createRoot(document.getElementById('root')!).render(<App />)
