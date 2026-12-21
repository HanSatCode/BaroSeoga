import { useEffect } from 'react'

/** 화면이 열려 있는 동안 꺼지지 않게 한다. 탭이 가려지면 풀리므로 다시 보일 때 다시 요청한다 (FR-604, FR-713). */
export function useWakeLock(active = true) {
  useEffect(() => {
    if (!active || !('wakeLock' in navigator)) return
    let lock: WakeLockSentinel | null = null
    const request = () => {
      if (document.visibilityState === 'visible') navigator.wakeLock.request('screen').then((l) => (lock = l), () => {})
    }
    request()
    document.addEventListener('visibilitychange', request)
    return () => {
      document.removeEventListener('visibilitychange', request)
      void lock?.release()
    }
  }, [active])
}
