import { registerSW } from 'virtual:pwa-register'
import { create } from 'zustand'

// 배포 워크플로가 빌드할 때 넣는 커밋 해시·빌드 시각. 로컬 개발에서는 dev
export const APP_VERSION: string = import.meta.env.VITE_APP_VERSION || 'dev'
export const BUILD_TIME: string | undefined = import.meta.env.VITE_BUILD_TIME || undefined

export type CheckResult = 'new' | 'latest' | 'offline' | 'error'

// 아직 표준이 아니라 TypeScript에 없는 이벤트. 안드로이드와 PC의 크롬 계열 브라우저만 보낸다
type InstallEvent = Event & { prompt: () => Promise<unknown> }

interface Pwa {
  installEvent: InstallEvent | null // 있으면 설치 창을 띄울 수 있다
  needRefresh: boolean
  updating: boolean // 새 버전으로 바꾸는 중. 화면이 새로 열리면 끝난다
  lastCheck: number | null // 마지막으로 서버에 확인한 시각. 오프라인이면 그대로 남는다
  update: () => void
  check: () => Promise<CheckResult>
}

const LAST_CHECK = 'lastUpdateCheck'

// 새 버전을 언제 적용할지는 앱이 정한다(작업 중 강제로 새로고침하지 않는다, 설계 9장). 여기서는 확인과 적용 수단만 둔다
export const usePwa = create<Pwa>(() => ({
  installEvent: null,
  needRefresh: false,
  updating: false,
  lastCheck: Number(localStorage.getItem(LAST_CHECK)) || null,
  update: () => {},
  check: async () => 'error',
}))

export const isStandalone = () => matchMedia('(display-mode: standalone)').matches || !!(navigator as { standalone?: boolean }).standalone
// iPad는 스스로를 Mac이라고 알리므로 터치가 되는지로 가린다
export const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)

// 설치 창은 이벤트 하나로 한 번만 띄울 수 있다. 취소하면 브라우저가 이벤트를 다시 보낼 때 버튼이 돌아온다
export async function install() {
  const e = usePwa.getState().installEvent
  usePwa.setState({ installEvent: null })
  await e?.prompt()
}

// 앱 파일이 저장돼 있어 인터넷 없이도 열리는지. 서비스 워커는 파일을 다 저장한 뒤에야 켜진다. HTTPS가 아니면 서비스 워커가 없다.
// AdGuard 같은 차단 프로그램이 저장한 파일만 지우기도 한다. 그러면 등록을 풀어 다음에 열 때 처음부터 다시 저장하게 한다
export async function savedOffline(): Promise<boolean> {
  const reg = await navigator.serviceWorker?.ready
  if (!reg) return false
  if (await caches.match(`${reg.scope}index.html`, { ignoreSearch: true })) return true
  if (navigator.onLine) await reg.unregister()
  return false
}

export function setupPwa() {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault() // 브라우저가 띄우는 설치 안내 대신 앱의 버튼을 쓴다
    usePwa.setState({ installEvent: e as InstallEvent })
  })
  window.addEventListener('appinstalled', () => usePwa.setState({ installEvent: null }))
  void savedOffline()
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
  const skipWaiting = registerSW({
    onNeedRefresh: () => usePwa.setState({ needRefresh: true }),
    onRegisteredSW: (_url, r) => {
      reg = r
      if (!r) return
      void check()
      // 하루 종일 켜 둔 탭, 오프라인으로 쓰다 다시 연결된 탭도 새 버전을 알아채게
      setInterval(() => void check(), 10 * 60_000)
      window.addEventListener('online', () => void check())
      document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && void check())
    },
  })
  // 서비스 워커가 바뀌었다는 신호는 첫 접속이나 강력 새로고침으로 연 화면에는 오지 않는다. 그래서 새 버전이 켜지는 것을 직접 보고 새로 연다
  const update = () => {
    if (usePwa.getState().updating) return
    usePwa.setState({ updating: true })
    const next = reg?.waiting
    if (!next) return location.reload() // 다른 탭에서 이미 바꿨다
    next.addEventListener('statechange', () => next.state === 'activated' && location.reload())
    setTimeout(() => location.reload(), 4000) // 켜지는 데 오래 걸려도 버튼이 멈춘 채로 남지 않게
    void skipWaiting()
  }
  usePwa.setState({ update, check })
}
