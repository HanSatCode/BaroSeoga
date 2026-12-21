import { registerSW } from 'virtual:pwa-register'
import { create } from 'zustand'

/** 새 버전이 있으면 알리기만 하고 작업 중 강제로 새로고침하지 않는다 (설계 9장). */
export const usePwa = create<{ needRefresh: boolean; update: () => void }>(() => ({ needRefresh: false, update: () => {} }))

export function setupPwa() {
  const update = registerSW({
    onNeedRefresh: () => usePwa.setState({ needRefresh: true }),
    // 페이지를 열 때만 확인하면 하루 종일 켜 둔 탭은 새 버전을 모른다. 1시간마다 다시 확인한다
    onRegisteredSW: (_url, r) => r && setInterval(() => navigator.onLine && void r.update(), 60 * 60_000),
  })
  usePwa.setState({ update: () => void update(true) })
}
