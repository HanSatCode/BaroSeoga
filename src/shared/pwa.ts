import { registerSW } from 'virtual:pwa-register'
import { create } from 'zustand'

/** 배포 워크플로가 빌드할 때 넣는 커밋 해시·빌드 시각. 로컬 개발에서는 dev */
export const APP_VERSION: string = import.meta.env.VITE_APP_VERSION || 'dev'
export const BUILD_TIME: string | undefined = import.meta.env.VITE_BUILD_TIME || undefined

export type CheckResult = 'new' | 'latest' | 'offline' | 'error'

interface Pwa {
  needRefresh: boolean
  lastCheck: number | null // 마지막으로 서버에 확인한 시각. 오프라인이면 그대로 남는다
  update: () => void
  check: () => Promise<CheckResult>
}

const LAST_CHECK = 'lastUpdateCheck'

/** 새 버전을 언제 적용할지는 앱이 정한다(작업 중 강제로 새로고침하지 않는다, 설계 9장). 여기서는 확인과 적용 수단만 둔다 */
export const usePwa = create<Pwa>(() => ({
  needRefresh: false,
  lastCheck: Number(localStorage.getItem(LAST_CHECK)) || null,
  update: () => {},
  check: async () => 'error',
}))

export function setupPwa() {
  let reg: ServiceWorkerRegistration | undefined
  const check = async (): Promise<CheckResult> => {
    if (!navigator.onLine) return 'offline'
    if (!reg) return 'error'
    try {
      await reg.update()
    } catch {
      return navigator.onLine ? 'error' : 'offline'
    }
    const now = Date.now()
    localStorage.setItem(LAST_CHECK, String(now))
    usePwa.setState({ lastCheck: now })
    return reg.installing || reg.waiting ? 'new' : 'latest'
  }
  const update = registerSW({
    onNeedRefresh: () => usePwa.setState({ needRefresh: true }),
    onRegisteredSW: (_url, r) => {
      reg = r
      if (!r) return
      void check()
      // 하루 종일 켜 둔 탭, 오프라인으로 쓰다 다시 연결된 탭도 새 버전을 알아채게
      setInterval(() => void check(), 60 * 60_000)
      window.addEventListener('online', () => void check())
      document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && void check())
    },
  })
  usePwa.setState({ update: () => void update(true), check })
}
