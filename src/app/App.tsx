import { Fragment, useEffect, useRef, useState } from 'react'
import { useApp, setPage, startScan, backupNow, autoBackup, saveSettings, currentRoom, RESUME_PAGE, type Page } from './store'
import { Icon, Toasts, Spinner, cx, toast } from '../shared/ui'
import { usePwa, APP_VERSION } from '../shared/pwa'
import { askFolder } from '../db/backup'
import { DEMO, TUTORIAL } from '../db/schema'
import { beep, unlockAudio } from '../shared/feedback'
import { StartPage } from './pages/StartPage'
import { ScanPage } from './pages/ScanPage'
import { ResultsPage } from './pages/ResultsPage'
import { useRoomTheme } from './components/RoomColor'
import { useSpan } from './components/useSpan'
import { Bone, Skeleton } from './components/Skeleton'
import { NavIcon } from './components/NavIcon'
import { ReturnPage } from './pages/ReturnPage'
import { ArrivalsPage } from './pages/ArrivalsPage'
import { SettingsDrawer } from './components/SettingsDrawer'
import { BenchPanel } from './components/BenchPanel'
import { Quests } from './components/Quests'

// 서가 점검(준비·스캔·결과)과 책 꽂기(신착·반납) 메뉴를 가르는 세로선
const DIVIDER = 'ml-5 xl:ml-7 before:absolute before:-left-3 xl:before:-left-4 before:inset-y-2.5 before:w-px before:bg-line-2 before:pointer-events-none'

export function App() {
  const ready = useApp((s) => s.ready)
  const otherTab = useApp((s) => s.otherTab)
  const page = useApp((s) => s.page)
  const room = useApp(currentRoom)
  const many = useApp((s) => s.rooms.length > 1)
  const locked = useApp((s) => s.ready && !s.rooms.length) // 자료실이 하나도 없는 첫 접속에는 자료실 준비하기와 설정만 연다. 불러오는 중에도 잠그면 메뉴가 깜빡인다
  const volume = useApp((s) => s.settings.volume)
  const autoCfg = useApp((s) => s.settings.autoBackup)
  const busy = useApp((s) => s.busy)
  const { needRefresh, updating, update } = usePwa()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [bench, setBench] = useState<File | null>(null) // 성능 테스트에 쓰는 목록 파일

  // 10·30·60분 주기 자동 백업 (FR-805). 바뀐 것이 없으면 건너뛴다.
  useEffect(() => {
    if (!autoCfg.enabled || autoCfg.interval === 'cell') return
    const t = setInterval(() => void autoBackup(), autoCfg.interval * 60_000)
    return () => clearInterval(t)
  }, [autoCfg.enabled, autoCfg.interval])

  // 브라우저를 다시 열면 백업 폴더 권한이 풀린다. 권한 창은 클릭 안에서만 뜨므로 첫 클릭 때 다시 묻는다 (설계 8.2)
  useEffect(() => {
    if (!ready || !autoCfg.enabled) return
    const ask = () => void askFolder().catch(() => {})
    window.addEventListener('click', ask, { once: true })
    return () => window.removeEventListener('click', ask)
  }, [ready, autoCfg.enabled])

  // 자동 업데이트: 새 버전이 준비되면 조용한 순간(목록 작업 중이 아니고 1분 동안 입력이 없거나 탭이 안 보일 때)에 적용한다.
  // 스캔은 스캔할 때마다 저장되므로 새로고침해도 잃는 것이 없고, 보던 화면으로 돌아온다
  const autoUpdate = useApp((s) => s.settings.autoUpdate)
  useEffect(() => {
    if (!needRefresh || !autoUpdate) return
    let last = Date.now()
    const touch = () => (last = Date.now())
    const tryApply = () => {
      if (useApp.getState().busy || document.querySelector('[role=dialog]')) return // QR을 보내는 말풍선처럼 열어 둔 것이 있으면 기다린다
      if (document.visibilityState === 'visible' && Date.now() - last < 60_000) return
      sessionStorage.setItem(RESUME_PAGE, useApp.getState().page)
      update()
    }
    const evs = ['pointerdown', 'keydown', 'wheel'] as const
    for (const e of evs) window.addEventListener(e, touch, { passive: true })
    document.addEventListener('visibilitychange', tryApply)
    const t = setInterval(tryApply, 5_000)
    return () => {
      for (const e of evs) window.removeEventListener(e, touch)
      document.removeEventListener('visibilitychange', tryApply)
      clearInterval(t)
    }
  }, [needRefresh, autoUpdate, update])

  // 새 버전으로 열렸으면 한 번 알린다
  useEffect(() => {
    if (!ready) return
    const prev = localStorage.getItem('appVersion')
    localStorage.setItem('appVersion', APP_VERSION)
    if (prev && prev !== APP_VERSION) toast(`새 버전(${APP_VERSION})으로 업데이트했어요`, 'ok')
  }, [ready])

  // 목록을 읽거나 저장하는 동안 새로고침·창 닫기를 하면 브라우저가 한 번 더 묻게 한다
  useEffect(() => {
    if (!busy) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [busy])

  const everyRoom = many && (page === 'returns' || page === 'arrivals') // 반납 책과 신착 책은 고른 자료실과 상관없이 모든 자료실에서 자리를 찾는다
  const span = useSpan()
  useRoomTheme(everyRoom ? undefined : room?.color)
  const landed = useRef<Page | null>(page) // 처음 열린 화면. 스켈레톤 자리에 그대로 나타나야 해서, 화면을 옮길 때처럼 떠오르지 않게 한다
  if (landed.current !== page) landed.current = null
  const go = (p: Page) => (p === 'scan' ? void startScan() : setPage(p))

  return (
    <div className="app-shell min-h-dvh flex flex-col lg:h-dvh lg:overflow-hidden">
      <header inert={!!busy || !ready} className={cx('sticky top-0 z-30 bg-surface border-b border-line no-print transition-opacity duration-300', busy && 'opacity-50')}>
        <div className="px-6 h-14 grid grid-cols-[1fr_auto_1fr] items-center gap-4">
          <div className="min-w-0 flex items-center gap-2.5">
            {!ready && !otherTab && <Bone className="hidden md:block w-32 h-5" />}
            {ready && room && (
              // 이름 옆에 자리가 모자라면 청구기호 범위는 이름 아래로 내려간다
              <div className="hidden md:flex min-w-0 flex-wrap items-baseline gap-x-2.5">
                <button key={everyRoom ? 'all' : room.id + room.name} title="첫 화면으로" onClick={() => setPage('start')} className="max-w-full truncate rounded-lg text-lg leading-6 font-bold tracking-tight animate-fade-up">
                  {everyRoom ? '모든 자료실' : room.name}
                </button>
                {!everyRoom && span && (
                  // 자료실을 바꾸면 이름을 뒤따라 떠오르고, 스캔하다 범위가 늘면 바뀐 쪽만 떠오른다
                  <span key={room.id} className="max-w-full truncate mono text-xs leading-4 text-ink-2">
                    {span.split(' ~ ').map((end, i) => (
                      <Fragment key={i}>
                        {i > 0 && ' ~ '}
                        <span key={end} className="inline-block animate-fade-up" style={{ animationDelay: `${(i + 1) * 70}ms` }}>{end}</span>
                      </Fragment>
                    ))}
                  </span>
                )}
              </div>
            )}
            {DEMO && <span className="px-2 py-0.5 rounded-full bg-mis-bg text-mis text-xs font-bold whitespace-nowrap">연습용 · 실제 기록 아님</span>}
          </div>

          {
            // 이동 버튼은 따로 떨어진 버튼으로. 지금 화면만 옅은 파랑으로 채운다. 화면을 옮기면 아이콘이 그 일에 맞게 한 번 움직인다
          }
          <nav className="flex items-center gap-1.5">
            {(
              [
                ['start', 'library_books', '자료실 준비하기'],
                ['scan', 'barcode_scanner', '책 스캔하기'],
                ['results', 'list_alt', '결과 확인하기'],
                ['arrivals', 'arrival', '신착 책 꽂기'],
                ['returns', 'assignment_return', '반납 책 꽂기'],
              ] as const
            ).map(([value, icon, text]) => (
              <button
                key={value}
                aria-current={page === value ? 'page' : undefined}
                data-quest={`nav-${value}`}
                disabled={locked && value !== 'start'}
                onClick={() => go(value)}
                className={cx('relative h-10 px-3 xl:px-4 rounded-xl text-sm font-semibold transition-colors duration-200', value === 'arrivals' && DIVIDER, page === value ? 'bg-soft text-primary' : 'text-ink-2 enabled:hover:bg-tile enabled:hover:text-ink disabled:opacity-45')}
              >
                <span className="inline-flex items-center gap-1.5">
                  <NavIcon name={icon} active={page === value} />
                  {text}
                </span>
              </button>
            ))}
          </nav>

          <div className="justify-self-end flex items-center gap-1.5">
            <button className="btn-ghost h-9 px-3.5 text-xs" disabled={locked} onClick={() => void backupNow()}>
              <Icon name="backup" className="!text-[16px]" />
              지금 백업
            </button>
            <button
              className="btn-text w-9 h-9 !rounded-full"
              aria-label={volume > 0 ? '알림음 끄기' : '알림음 켜기'}
              title={volume > 0 ? '알림음 끄기' : '알림음 켜기'}
              onClick={() => {
                if (volume <= 0) (unlockAudio(), beep('soundOn', 0.7)) // 켰다는 걸 소리로 알린다. 판정음과 다른 소리
                void saveSettings({ volume: volume > 0 ? 0 : 0.7 })
              }}
            >
              <Icon key={volume > 0 ? 'on' : 'off'} name={volume > 0 ? 'volume_up' : 'volume_off'} className="animate-pop-in" />
            </button>
            <button className="btn-text w-9 h-9 !rounded-full" aria-label="설정" title="설정" onClick={() => setSettingsOpen(true)}>
              <Icon name="settings" className="transition-transform duration-500 ease-[var(--ease-out)] hover:rotate-90" />
            </button>
          </div>
        </div>
      </header>

      {needRefresh && (
        <div className="bg-soft text-primary text-sm font-semibold no-print animate-grow-in">
          <div className="px-6 py-2 flex items-center gap-3">
            <Icon name="system_update" />
            {autoUpdate ? '새 업데이트가 있어요. 잠시 손을 멈추면 자동으로 업데이트할게요.' : '새 업데이트가 있어요. 작업을 마친 뒤 업데이트해 주세요.'}
            <button className="btn-primary h-8 px-3 text-xs ml-auto" disabled={updating || !!busy} aria-busy={updating} onClick={() => (sessionStorage.setItem(RESUME_PAGE, page), update())}>
              {updating ? <><Spinner /> 업데이트하는 중이에요</> : '지금 업데이트하기'}
            </button>
          </div>
        </div>
      )}

      {TUTORIAL && ready && !otherTab && <Quests />}

      <main inert={!!bench} className="flex-1 w-full px-6 py-4 lg:min-h-0">
        {otherTab ? (
          <div className="h-[60vh] flex flex-col items-center justify-center gap-2 text-center animate-fade-in">
            <p className="text-lg font-bold">바로서가가 다른 탭이나 창에 열려 있어요</p>
            <p className="text-sm text-ink-2">두 곳에서 같이 스캔하면 기록이 지워질 수 있어요. 그쪽을 닫으면 여기서 바로 열려요.</p>
          </div>
        ) : !ready ? (
          <Skeleton />
        ) : (
          <div key={page} className={cx('lg:h-full', landed.current ? 'animate-fade-in' : 'animate-rise')}>
            {page === 'start' && <StartPage />}
            {page === 'scan' && <ScanPage />}
            {page === 'results' && <ResultsPage />}
            {page === 'returns' && <ReturnPage />}
            {page === 'arrivals' && <ArrivalsPage />}
          </div>
        )}
      </main>
      {bench && <BenchPanel file={bench} onClose={() => setBench(null)} />}

      <SettingsDrawer open={settingsOpen} onClose={() => setSettingsOpen(false)} onBench={(f) => (setSettingsOpen(false), setBench(f))} />
      <Toasts />
    </div>
  )
}
