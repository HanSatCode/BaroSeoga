import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { useGuide, finishOnboarding, loadDb, loadDbFile, chooseRoom, addBook, openItem, markDone, clearItems, leaveArrivals, removeItem, barcodeOf, isIsbn, titleOf, callOf, type Item } from './store'
import type { DbCell } from '../core/guide/locate'
import type { LocationDb } from '../core/export/locationDb'
import { faceName } from '../core/layout/traverse'
import { Camera } from './Camera'
import { Receive } from './Receive'
import { HOLD_MS, HoldButton, Icon, Spinner, Toasts, cx, nth, toast, usePresence } from '../shared/ui'
import { vibrate } from '../shared/feedback'
import { useWakeLock } from '../shared/wakeLock'
import { applyDark } from '../shared/theme'
import { install, isIos, isStandalone, usePwa } from '../shared/pwa'

const md = (iso: string) => {
  const [, m, d] = iso.split('-').map(Number)
  return `${m}월 ${d}일`
}

// 안내·불러오기·자료실 고르기 화면의 틀. 노치와 홈 막대에 글씨와 버튼이 가리지 않게 띄운다
const PAGE = 'flex-1 flex flex-col px-6 pt-[max(24px,calc(env(safe-area-inset-top)+8px))] pb-[max(24px,env(safe-area-inset-bottom))]'

// 폰 맨 위 상태 표시줄 색
const isMint = (db: LocationDb | null) => !!db?.todo && !db.returned // 신착 책을 꽂는 동안
const barColor = (dark: boolean) => (isMint(useGuide.getState().db) ? (dark ? '#06231f' : '#00806b') : dark ? '#07142c' : '#0a66ff')

export function App() {
  useWakeLock() // FR-713
  const { ready, onboarded, db, roomId } = useGuide()
  // 신착 책을 꽂는 동안은 민트색 화면 (FR-716)
  useLayoutEffect(() => {
    document.body.classList.toggle('mint', isMint(db))
    document.querySelector<HTMLMetaElement>('meta[name=theme-color]')!.content = barColor(document.documentElement.classList.contains('dark'))
  }, [db])
  if (!ready)
    return (
      <div className="min-h-dvh grid place-items-center text-primary">
        <Spinner className="w-8 h-8" />
      </div>
    )
  // 넓은 화면(PC)에서는 폰 폭 바깥 양옆을 검게 가린다. 그림자는 자리를 차지하지 않아 가로 스크롤이 생기지 않는다
  return (
    <div className="min-h-dvh flex flex-col max-w-lg mx-auto shadow-[0_0_0_100vmax_#000]">
      {!onboarded ? <Onboarding /> : !db ? <LoadDb /> : !roomId && !db.todo ? <RoomSelect /> : <Main />}
      <Toasts bottom="bottom-[calc(max(16px,env(safe-area-inset-bottom))+72px)]" />
    </div>
  )
}

// 처음 실행하면 보여주는 3장 안내 (FR-712)
function Onboarding() {
  const [i, setI] = useState(0)
  const pages = [
    { icon: 'barcode_scanner', title: '책 스캔하기', body: '반납된 책 뒤의 바코드를 카메라로 스캔해요. 여러 권을 연달아 스캔해도 돼요.' },
    { icon: 'grid_view', title: '칸 찾기', body: '몇 번 서가, 무슨 면, 몇 번째 단과 칸인지 그림으로 보여 드려요. 어느 책과 어느 책 사이인지도요.' },
    { icon: 'format_list_numbered', title: '차례대로 꽂기', body: '서가를 따라 한 권씩 안내해요. 꽂고 나서 다음을 누르면 다음 책으로 넘어가요.' },
  ]
  const p = pages[i]
  return (
    <div className={PAGE}>
      <button className="self-end h-12 px-4 -mr-2 rounded-full text-base text-ink-2 font-semibold active:bg-tile" onClick={finishOnboarding}>
        건너뛰기
      </button>
      <div key={i} className="flex-1 flex flex-col items-center justify-center text-center gap-5">
        <span className="w-28 h-28 rounded-[32px] bg-soft text-primary grid place-items-center animate-pop-in">
          <Icon name={p.icon} className="!text-[56px]" />
        </span>
        <div className="animate-fade-up" style={{ animationDelay: '80ms' }}>
          <p className="text-sm font-bold text-primary">{i + 1} / 3</p>
          <h1 className="text-2xl font-bold mt-1">{p.title}</h1>
          <p className="text-ink-2 mt-2 leading-relaxed">{p.body}</p>
        </div>
      </div>
      <div className="flex justify-center gap-1.5 mb-6">
        {pages.map((_, k) => (
          <span key={k} className={cx('h-2 rounded-full transition-all duration-500 ease-[var(--ease-out)]', k === i ? 'w-6 bg-primary' : 'w-2 bg-line-2')} />
        ))}
      </div>
      <button className="btn-primary h-14 text-lg rounded-2xl" onClick={() => (i < 2 ? setI(i + 1) : finishOnboarding())}>
        {i < 2 ? '다음' : '시작하기'}
      </button>
    </div>
  )
}

// 위치 DB 파일을 불러온다. 잘못된 파일이면 알리고 false
async function openDb(loading: Promise<void>) {
  try {
    await loading
    return true
  } catch (err) {
    toast(err instanceof Error ? err.message : String(err), 'bad')
    return false
  }
}

function LoadDb() {
  const ref = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [receiving, setReceiving] = useState(false)
  return (
    <div className={cx(PAGE, 'gap-6 justify-center animate-rise')}>
      <div className="text-center">
        <span className="w-20 h-20 mx-auto rounded-[26px] bg-primary text-white grid place-items-center animate-pop-in">
          <Icon name="shelves" className="!text-[40px]" />
        </span>
        <h1 className="text-2xl font-bold mt-5">위치 DB 불러오기</h1>
        <p className="text-ink-2 mt-2">노트북에서 ‘QR로 휴대폰으로 내보내기’를 열고 QR을 스캔해 주세요. 한 번 받으면 이 휴대폰에 저장돼요.</p>
      </div>
      <input
        ref={ref}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={async (e) => {
          const f = e.target.files?.[0]
          if (!f) return
          setBusy(true)
          await openDb(loadDbFile(f))
          setBusy(false)
          e.target.value = ''
        }}
      />
      <button className="btn-primary h-14 text-lg rounded-2xl" disabled={busy} onClick={() => setReceiving(true)}>
        <Icon name="qr_code_scanner" /> QR로 받기
      </button>
      <button className="btn-ghost h-14 text-lg rounded-2xl" disabled={busy} onClick={() => ref.current?.click()}>
        {busy ? <Spinner /> : <Icon name="folder_open" />}
        파일로 불러오기
      </button>
      {receiving && createPortal(<Receive onDone={async (db, summary) => (await openDb(loadDb(db))) ? toast(summary, 'ok') : setReceiving(false)} onPickFile={() => ref.current?.click()} onClose={() => setReceiving(false)} />, document.body)}
      <InstallButton />
    </div>
  )
}

function RoomSelect() {
  const db = useGuide((s) => s.db)!
  return (
    <div className={cx(PAGE, 'gap-5 animate-rise')}>
      <BaseDate />
      <h1 className="text-2xl font-bold">어느 자료실인가요?</h1>
      <div className="flex flex-col gap-3 stagger">
        {db.rooms.map((r, i) => (
          <button key={r.id} style={nth(i)} onClick={() => chooseRoom(r.id)} className="lift tile p-5 flex items-center gap-4 text-left active:scale-[0.98]">
            <span className="w-12 h-12 rounded-2xl bg-surface text-primary grid place-items-center">
              <Icon name="meeting_room" className="!text-[26px]" />
            </span>
            <span className="flex-1">
              <span className="block text-lg font-bold">{r.name}</span>
              <span className="block text-sm text-ink-2">
                서가 {r.shelves.length}개
              </span>
            </span>
            <Icon name="chevron_right" className="text-muted" />
          </button>
        ))}
      </div>
      <button className="btn-ghost w-full h-14 text-base rounded-2xl mt-auto" onClick={() => useGuide.setState({ db: null })}>
        다른 위치 DB 불러오기
      </button>
    </div>
  )
}

// 위치 DB의 기준 날짜 (FR-703)
function BaseDate() {
  const db = useGuide((s) => s.db)!
  return (
    <span className="self-start inline-flex items-center gap-1.5 text-sm font-semibold text-primary bg-soft rounded-full px-3 py-1.5">
      <Icon name="event_available" className="!text-[16px]" />
      {md(db.baseDate)} 점검 기준
    </span>
  )
}

type Cam = null | 'add'

function Main() {
  const { db, roomId, items, active } = useGuide()
  const roomName = manyRooms() ? '모든 자료실' : (db!.rooms.find((r) => r.id === roomId) ?? db!.rooms[0]).name
  const [cam, setCam] = useState<Cam>(null)
  const shownCam = useRef<Cam>(null)
  if (cam) shownCam.current = cam
  const camPresence = usePresence(cam !== null, 260)
  const item = items.find((i) => i.loc.barcode === active)
  const [confirmClear, setConfirmClear] = useState(false)
  const [confirmLeave, setConfirmLeave] = useState(false)
  const dbRef = useRef<HTMLInputElement>(null)
  const [receiving, setReceiving] = useState(false) // 위치 DB를 QR이나 파일로 받는 창
  // 자동 업데이트: 스캔한 책이 없고 카메라나 안내 창도 닫혀 있을 때만 새 버전으로 바꾼다
  const { needRefresh, update } = usePwa()
  const canUpdate = needRefresh && !items.length
  useEffect(() => {
    if (!canUpdate) return
    const t = setInterval(() => !document.querySelector('[aria-modal]') && update(), 5_000)
    return () => clearInterval(t)
  }, [canUpdate, update])
  // 정리 차례: 목록 순서(서가를 따라 한 방향)대로 한 권씩. 자리를 못 찾은 책은 꽂을 수 없으니 뺀다
  const queue = items.filter((i) => i.loc.kind !== 'none')
  const pos = item ? queue.indexOf(item) : -1
  const prev = pos > 0 ? queue[pos - 1] : null
  const next = pos >= 0 ? (queue[pos + 1] ?? null) : null
  const firstTodo = queue.find((i) => !i.done) ?? null
  const kind = isMint(db) ? '신착' : '반납'
  const byHand = !!db!.todo && items.some((i) => !i.done && i.loc.kind === 'none') // 자리를 몰라 직접 꽂을 신착 책이 남았는지
  const goTo = (it: Item | null) => {
    openItem(it?.loc.barcode ?? null)
    scrollTo({ top: 0 })
  }
  const showBack = !!item && item.loc.kind !== 'none'
  // 다크 모드 고른 값은 guide/index.html 머리 스크립트가 다음에 열 때 읽는다
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'))
  const flipTheme = () => {
    const d = !dark
    localStorage.setItem('guide-theme', d ? 'dark' : 'light')
    applyDark(d, barColor(d), () => flushSync(() => setDark(d))) // 버튼 아이콘도 바뀐 뒤 화면을 캡처해야 같이 페이드된다
  }
  const onNext = () => {
    vibrate(30)
    markDone(item!.loc.barcode)
    goTo(next)
  }


  const onAdd = (text: string) => {
    const todo = db!.todo
    if (todo && !isIsbn(barcodeOf(text)) && !todo.includes(barcodeOf(text))) return toast(`${tag(barcodeOf(text))}은(는) 신착 목록에 없는 책이에요`, 'bad')
    const it = addBook(text)
    if (!it) {
      const b = barcodeOf(text)
      if (isIsbn(b)) return toast('책 뒤의 ISBN이에요. 도서관 바코드를 스캔해 주세요')
      if (b && useGuide.getState().items.some((i) => i.loc.barcode === b)) toast(`${tag(b)}은(는) 이미 담았어요`)
      return
    }
    vibrate(30)
    const loc = it.loc
    if (loc.kind === 'none' && todo) toast(`${tag(loc.barcode)} 담았어요 → 스캔 전 구간이라 직접 꽂아 주세요`)
    else if (loc.kind === 'none') toast(`${tag(loc.barcode)}은(는) 이 자료실에서 스캔된 적 없는 책이에요`, 'bad')
    else toast(`${tag(loc.barcode)} 담았어요 → ${roomOf(it)}${loc.cell.shelf}번 서가 ${faceName(loc.cell.face)} ${loc.cell.col}칸 ${loc.cell.row}단`, 'ok')
  }


  return (
    <>
      <header className="sticky top-0 z-20 bg-surface/95 px-5 pt-[max(14px,calc(env(safe-area-inset-top)+8px))] pb-3 flex items-center gap-2 border-b border-line">
        {
          // 뒤로가기는 꽂을 책을 보고 있을 때만. 폭이 0↔48px로 줄고 늘며 옆 글자도 부드럽게 밀린다
        }
        {
          // 양옆을 같은 폭으로 둬서 제목이 화면 가운데에 온다
        }
        <div className="flex-1 basis-0 flex items-center">
        <div inert={!showBack} className={cx('-ml-2 grid transition-[grid-template-columns,opacity] duration-300 ease-[var(--ease-out)]', showBack ? 'grid-cols-[1fr] opacity-100' : 'grid-cols-[0fr] opacity-0')}>
          <div className="overflow-hidden min-w-0">
            <button className={cx('w-12 h-12 rounded-full grid place-items-center active:bg-tile transition-transform duration-300 ease-[var(--ease-out)]', showBack ? 'translate-x-0' : '-translate-x-3')} onClick={() => goTo(null)} aria-label="목록으로">
              <Icon name="arrow_back" className="!text-[26px]" />
            </button>
          </div>
        </div>
        {
          // 다크 모드 전환은 스캔하기 전에만
        }
        {!items.length && (
          <button className="w-11 h-11 ml-1 rounded-full bg-surface ring-1 ring-line-2 grid place-items-center text-ink-2 active:bg-tile animate-pop-in" onClick={flipTheme} aria-label={dark ? '밝은 화면으로' : '어두운 화면으로'} title={dark ? '밝은 화면으로' : '어두운 화면으로'}>
            <Icon name={dark ? 'light_mode' : 'dark_mode'} className="!text-[20px]" />
          </button>
        )}
        </div>
        <div className="min-w-0 text-center">
          <div className="text-xs font-semibold text-primary">{md(db!.baseDate)} 점검 기준</div>
          {
            // 자료실이 여러 개면 눌러서 바꿀 수 있다는 걸 바로 알게 '바꾸기'를 붙인다
          }
          {db!.rooms.length > 1 && !db!.todo ? (
            <button className="mt-1 h-11 max-w-full pl-3 pr-1.5 rounded-full bg-soft inline-flex items-center gap-1.5 active:scale-[0.97] transition-transform" onClick={() => chooseRoom(null)} aria-label={`${roomName}, 자료실 바꾸기`}>
              <Icon name="meeting_room" className="text-primary !text-[24px]" />
              <span className="text-[21px] font-bold truncate">{roomName}</span>
              <span className="ml-0.5 h-8 px-2.5 rounded-full bg-surface text-primary text-sm font-semibold inline-flex items-center gap-0.5 shrink-0">
                바꾸기 <Icon name="swap_horiz" className="!text-[16px]" />
              </span>
            </button>
          ) : (
            <p className="mt-1 h-11 flex items-center justify-center gap-1.5 text-[21px] font-bold">
              <Icon name="meeting_room" className="text-primary !text-[24px]" />
              {roomName}
            </p>
          )}
        </div>
        <div className="flex-1 basis-0 flex justify-end">
        {
          // 스캔하기 전에는 위치 DB 바꾸기, 스캔한 뒤에는 모두 지우기
        }
        {!items.length && (
          <>
            <button className="w-11 h-11 mr-1 rounded-full bg-surface ring-1 ring-line-2 grid place-items-center text-ink-2 active:bg-tile animate-pop-in" onClick={() => setReceiving(true)} aria-label="위치 DB 바꾸기" title="위치 DB 바꾸기">
              <Icon name="upload_file" className="!text-[20px]" />
            </button>
            <input
              ref={dbRef}
              type="file"
              accept=".json,application/json"
              hidden
              onChange={async (e) => {
                const f = e.target.files?.[0]
                e.target.value = ''
                if (!f) return
                if (await openDb(loadDbFile(f))) toast('위치 DB를 바꿨어요', 'ok')
                setReceiving(false)
              }}
            />
          </>
        )}
        {items.length > 0 && (
          <button className="w-11 h-11 mr-1 rounded-full bg-surface ring-1 ring-line-2 grid place-items-center text-ink-2 active:bg-tile animate-pop-in" onClick={() => setConfirmClear(true)} aria-label="모두 지우기" title="모두 지우기">
            <Icon name="delete_sweep" className="!text-[20px]" />
          </button>
        )}
        </div>
      </header>

      <main className="flex-1 flex flex-col">
        {item ? <Detail key={item.loc.barcode} item={item} step={`${pos + 1} / ${queue.length}`} /> : <List items={items} onLeave={() => setConfirmLeave(true)} />}
      </main>

      <div className="sticky bottom-0 p-4 pb-[max(16px,env(safe-area-inset-bottom))] bg-gradient-to-t from-(--sky-end) via-(--sky-end)/90 to-transparent">
        {item ? (
          item.loc.kind === 'none' ? (
            <div key="back" className="flex gap-2 animate-fade-up">
              <button className="btn-ghost flex-1 h-16 text-lg rounded-2xl" onClick={() => goTo(null)}>
                목록으로
              </button>
              {db!.todo && (
                <button className="btn-primary flex-1 h-16 text-lg rounded-2xl" onClick={() => (vibrate(30), markDone(item.loc.barcode), goTo(null))}>
                  <Icon name="check" /> 꽂았어요
                </button>
              )}
            </div>
          ) : (
            // 다음을 누르면 지금 책은 꽂은 것으로 치고 넘어간다. 마지막 책이면 목록으로
            <div key="steps" className="flex gap-2 animate-fade-up">
              <button className="btn-ghost h-16 px-5 text-lg rounded-2xl shrink-0" disabled={!prev} onClick={() => goTo(prev)}>
                <Icon name="arrow_back" /> 이전
              </button>
              <button className="btn-primary flex-1 h-16 text-lg rounded-2xl" onClick={onNext}>
                {next ? (
                  <>
                    다음 책 <Icon name="arrow_forward" />
                  </>
                ) : (
                  <>
                    <Icon name="task_alt" /> 정리 끝
                  </>
                )}
              </button>
            </div>
          )
        ) : items.length ? (
          // 버튼 두 개가 좁은 폰(360px)에서도 한 줄에 들어가게 글자를 한 단계 줄인다
          <div key="list" className="flex gap-2 animate-fade-up">
            {!db!.returned && (
              <button className="btn-ghost h-16 px-4 text-base rounded-2xl shrink-0" onClick={() => setCam('add')}>
                <Icon name="add" /> 추가 스캔
              </button>
            )}
            <button className="btn-primary flex-1 min-w-0 h-16 px-3 text-base rounded-2xl" disabled={!firstTodo} onClick={() => goTo(firstTodo)}>
              {!firstTodo ? (byHand ? '안내할 책이 없어요' : '모두 정리했어요') : items.some((i) => i.done) ? '이어서 정리하기' : '정리 시작하기'} {firstTodo && <Icon name="arrow_forward" />}
            </button>
          </div>
        ) : (
          <button key="add" className="btn-primary w-full h-16 text-lg rounded-2xl animate-fade-up" onClick={() => setCam('add')}>
            <Icon name="barcode_scanner" /> {kind} 책 스캔하기
          </button>
        )}
      </div>

      {camPresence.mounted && shownCam.current === 'add' && <Camera leaving={camPresence.leaving} title={`${kind} 책 스캔하기`} hint="여러 권을 연달아 스캔해도 돼요" continuous count={items.length} onResult={onAdd} onClose={() => setCam(null)} />}
      {receiving && <Receive onDone={async (db, summary) => ((await openDb(loadDb(db))) && toast(summary, 'ok'), setReceiving(false))} onPickFile={() => dbRef.current?.click()} onClose={() => setReceiving(false)} />}
      <ClearSheet open={confirmClear} title={`${kind} 목록을 지울까요?`} body={`${db!.returned ? '받은' : '스캔한'} ${items.length}권과 정리한 기록이 모두 사라져요. 되돌릴 수 없어요.`} label="지우기" onClear={() => (goTo(null), clearItems())} onClose={() => setConfirmClear(false)} />
      <ClearSheet open={confirmLeave} title="신착 책 정리를 끝낼까요?" body="받아 둔 신착 책 자리가 사라져요. 다시 보려면 노트북에서 QR을 다시 받아야 해요." label="끝내기" onClear={() => void leaveArrivals()} onClose={() => setConfirmLeave(false)} />
    </>
  )
}

// 홈 화면에 설치하는 버튼. 이미 설치한 앱이나 설치할 수 없는 브라우저에서는 보이지 않는다.
// iPhone은 버튼으로 설치 창을 띄울 수 없어 방법을 알려 준다
function InstallButton() {
  const canInstall = usePwa((s) => !!s.installEvent)
  const [guide, setGuide] = useState(false)
  if (isStandalone() || !(canInstall || isIos())) return null
  return (
    <>
      <button className="btn-ghost self-center h-12 px-5 text-base rounded-2xl mt-2" onClick={() => (canInstall ? void install() : setGuide(true))}>
        <Icon name="download" /> 앱으로 설치하기
      </button>
      <Sheet open={guide} label="앱으로 설치하기" onClose={() => setGuide(false)}>
        <h2 className="text-2xl font-bold text-left">홈 화면에 추가해 주세요</h2>
        <ol className="mt-4 flex flex-col gap-3 text-left text-[17px] leading-relaxed list-decimal pl-6">
          <li>
            Safari의 공유 버튼 <Icon name="ios_share" className="!text-[20px] align-text-bottom text-primary" />을 눌러요. 안 보이면 ⋯ 버튼 안에 있어요.
          </li>
          <li>
            <b>홈 화면에 추가</b>를 고르고 <b>추가</b>를 눌러요.
          </li>
          <li>홈 화면에 생긴 앱을 열고 위치 DB를 불러와요. Safari에서 불러온 것은 앱으로 옮겨지지 않아요.</li>
        </ol>
        <button className="btn-primary w-full h-16 text-lg rounded-2xl mt-6" onClick={() => setGuide(false)}>
          알겠어요
        </button>
      </Sheet>
    </>
  )
}

// 아래에서 올라오는 큰 창. 움직이는 요소 안에서는 fixed가 화면에 붙지 않으므로 body에 띄운다
function Sheet({ open, label, onClose, children }: { open: boolean; label: string; onClose: () => void; children: ReactNode }) {
  const { mounted, leaving } = usePresence(open, 260)
  if (!mounted) return null
  return createPortal(
    <div className="fixed inset-0 z-50 flex flex-col justify-end">
      <div className={cx('absolute inset-0 bg-black/40', leaving ? 'animate-scrim-out' : 'animate-scrim-in')} onClick={onClose} />
      <section
        role="dialog"
        aria-modal="true"
        aria-label={label}
        className={cx('relative mx-auto w-full max-w-lg bg-surface rounded-t-[28px] px-5 pt-3 pb-[max(20px,env(safe-area-inset-bottom))]', leaving ? 'animate-sheet-out' : 'animate-sheet-in')}
      >
        <span className="block mx-auto w-10 h-1.5 rounded-full bg-line-2 mb-5" />
        {children}
      </section>
    </div>,
    document.body,
  )
}

// 목록 지우기와 신착 책 정리 끝내기: 엄지로 누르기 쉬운 큰 단추를 꾹 눌러야 지워진다
function ClearSheet({ open, title, body, label, onClear, onClose }: { open: boolean; title: string; body: string; label: string; onClear: () => void; onClose: () => void }) {
  return (
    <Sheet open={open} label={title} onClose={onClose}>
      <span className="w-14 h-14 rounded-2xl bg-surface ring-1 ring-line-2 text-bad grid place-items-center">
        <Icon name="delete_sweep" className="!text-[30px]" />
      </span>
      <h2 className="text-2xl font-bold mt-4">{title}</h2>
      <p className="text-ink-2 mt-2 leading-relaxed">{body}</p>
      <div className="flex flex-col gap-2.5 mt-6">
        <HoldButton className="btn w-full h-16 text-lg rounded-2xl" label={label} onHold={() => (onClear(), onClose())}>
          <Icon name="delete" /> {HOLD_MS / 1000}초 동안 눌러서 {label}
        </HoldButton>
        <button className="btn-ghost w-full h-16 text-lg rounded-2xl" onClick={onClose}>
          그만두기
        </button>
      </div>
    </Sheet>
  )
}

// 알림에 넣는 긴 제목은 줄이고 청구기호를 붙인다: '제목…'(004.5 ㄱ123)
const short = (t: string) => (t.length > 10 ? t.slice(0, 9) + '…' : t)
const tag = (b: string) => `'${short(titleOf(b))}'${callOf(b) ? `(${callOf(b)})` : ''}`

// 신착 책은 여러 자료실에 나누어 꽂을 수 있어 어느 자료실인지 앞에 붙인다
const manyRooms = () => !!useGuide.getState().db?.todo && useGuide.getState().db!.rooms.length > 1
const roomOf = (it: Item) => (manyRooms() ? `${it.room.name} ` : '')

const group = (it?: Item) => (!it ? '' : it.loc.kind === 'none' ? (useGuide.getState().db?.todo ? '직접 꽂을 책' : '자리를 못 찾은 책') : `${roomOf(it)}${it.loc.cell.shelf}번 서가`)

function List({ items, onLeave }: { items: Item[]; onLeave: () => void }) {
  const todo = useGuide((s) => s.db?.todo)
  const arrivals = !!todo
  if (!items.length)
    return (
      <div className="flex-1 flex flex-col items-center justify-center text-center gap-3 p-8 animate-fade-in">
        <span className="w-20 h-20 rounded-[26px] bg-soft text-primary grid place-items-center animate-pop-in">
          <Icon name="menu_book" className="!text-[40px]" />
        </span>
        <p className="text-lg font-bold">{todo ? '꽂을 신착 책을 스캔해 주세요' : '반납된 책을 스캔해 주세요'}</p>
        <p className="text-ink-2 text-sm">{todo && `신착 책 ${todo.length.toLocaleString()}권을 받아 뒀어요. 스캔한 책만 꽂을 자리를 알려 드려요. `}여러 권을 스캔하면 서가를 따라 한 방향으로 돌 수 있게 순서대로 정리해 드려요.</p>
        {todo && (
          <button className="btn-ghost h-12 px-5 text-base rounded-2xl mt-2" onClick={onLeave}>
            신착 책 정리 끝내기
          </button>
        )}
        <InstallButton />
      </div>
    )
  const left = items.filter((i) => !i.done && i.loc.kind !== 'none').length // 자리를 못 찾은 책은 꽂을 수 없으니 세지 않는다
  const byHand = arrivals ? items.filter((i) => !i.done && i.loc.kind === 'none').length : 0
  return (
    <div className="p-5 flex flex-col gap-3">
      <p className="text-sm text-ink-2 animate-fade-in">
        {(left > 0 || !byHand) && (
          <>
            <b key={left} className="text-ink inline-block animate-pop-in">{left}권</b> 남았어요{byHand > 0 && ' · '}
          </>
        )}
        {byHand > 0 && `직접 꽂을 책 ${byHand}권`}
      </p>
      <ul className="flex flex-col gap-2.5 stagger">
        {items.map((it, i) => (
          <li key={it.loc.barcode} style={nth(i)}>
            {
              // 서가가 바뀌는 곳에 머리글: 한 서가씩 돌며 꽂으면 된다
            }
            {group(it) !== group(items[i - 1]) && <p className={cx('text-sm font-bold text-ink px-1 mb-2', i > 0 && 'mt-3')}>{group(it)}</p>}
            <div className="flex items-center gap-1">
            <button disabled={it.loc.kind === 'none' && !arrivals} onClick={() => openItem(it.loc.barcode)} className={cx('flex-1 min-w-0 text-left tile p-4 flex items-center gap-3 enabled:active:scale-[0.98] transition-[transform,translate,scale,opacity] duration-300', it.done && 'opacity-50')}>
              <span className={cx('w-10 h-10 rounded-xl grid place-items-center font-bold shrink-0 transition-colors duration-500', it.done ? 'bg-ok text-white' : it.loc.kind === 'none' && !arrivals ? 'bg-bad-bg text-bad' : 'bg-surface text-primary')}>
                {it.done ? <Icon name="check" className="animate-pop-in" /> : it.loc.kind === 'none' ? <Icon name={arrivals ? 'menu_book' : 'help'} /> : i + 1}
              </span>
              <span className="flex-1 min-w-0">
                <span className="block font-bold truncate">{titleOf(it.loc.barcode)}</span>
                {it.loc.kind === 'none' && !arrivals ? (
                  <span className="block text-sm text-ink-2 truncate">이 자료실에서 스캔된 적 없는 책이에요</span>
                ) : (
                  <>
                    <span className="block mono font-bold truncate">{callOf(it.loc.barcode)}</span>
                    <span className="block text-sm text-ink-2 truncate">
                      {it.loc.kind === 'none' ? '스캔 전 구간이에요' : `${it.loc.cell.shelf}번 서가 ${faceName(it.loc.cell.face)} ${it.loc.cell.col}칸 ${it.loc.cell.row}단`}
                    </span>
                  </>
                )}
              </span>
              {(it.loc.kind !== 'none' || arrivals) && <Icon name="chevron_right" className="text-muted" />}
            </button>
            <button className="w-11 h-11 -mr-2 rounded-full grid place-items-center text-ink-2 active:bg-tile shrink-0" onClick={() => removeItem(it.loc.barcode)} aria-label={`'${titleOf(it.loc.barcode)}' 목록에서 빼기`}>
              <Icon name="close" className="!text-[20px]" />
            </button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}

function Detail({ item, step }: { item: Item; step: string }) {
  const loc = item.loc
  const arrivals = useGuide((s) => !!s.db?.todo)
  if (loc.kind === 'none' && arrivals)
    return (
      <div className="flex-1 flex flex-col items-center justify-center text-center gap-3 p-8 animate-rise">
        <span className="w-20 h-20 rounded-[26px] bg-soft text-primary grid place-items-center animate-pop-in">
          <Icon name="menu_book" className="!text-[40px]" />
        </span>
        <p className="text-xl font-bold">직접 꽂아 주세요</p>
        <p className="mono text-[26px] leading-8 font-bold text-primary">{callOf(loc.barcode)}</p>
        <p className="font-bold">{titleOf(loc.barcode)}</p>
        <p className="text-ink-2 text-sm">아직 스캔하지 않은 구간의 책이라 자리를 안내할 수 없어요. 청구기호 순서를 보고 꽂아 주세요.</p>
      </div>
    )
  if (loc.kind === 'none')
    return (
      <div className="flex-1 flex flex-col items-center justify-center text-center gap-3 p-8 animate-rise">
        <span className="w-20 h-20 rounded-[26px] bg-bad-bg text-bad grid place-items-center animate-pop-in">
          <Icon name="search_off" className="!text-[40px]" />
        </span>
        <p className="text-xl font-bold">이 자료실에서 스캔된 적 없는 책이에요</p>
        <p className="text-ink-2 text-sm">
          '{titleOf(loc.barcode)}' {callOf(loc.barcode)}
          <br />
          다른 자료실 책인지 확인하거나 사서 선생님께 맡겨 주세요.
        </p>
      </div>
    )
  const c = loc.cell
  const shelf = item.room.shelves.find((s) => s.no === c.shelf)
  return (
    <div className="px-5 py-4 flex flex-col gap-3">
      <div className="card p-4 animate-rise">
        <div className="flex items-center gap-2">
          <span className="mono shrink-0 text-xs font-bold text-primary bg-soft rounded-full px-2.5 py-1">{step}</span>
          <p className="text-sm text-ink-2 truncate">
            <b className="mono text-ink">{callOf(loc.barcode)}</b> {titleOf(loc.barcode)}
          </p>
        </div>
        {
          // "3번 서가, 앞면, 위에서 2번째 단, 왼쪽에서 4번째 칸" (FR-706)
        }
        {manyRooms() && <p className="text-lg font-bold mt-2 truncate">{item.room.name}</p>}
        <h1 className={cx('text-[26px] leading-8 font-bold tracking-tight', !manyRooms() && 'mt-2')}>
          {c.shelf}번 서가 <span className="text-primary">{faceName(c.face)}</span>
        </h1>
        <p className="text-xl font-bold leading-7">
          위에서 <span className="text-primary">{c.row}번째</span> 단
          <br />
          왼쪽에서 <span className="text-primary">{c.col}번째</span> 칸
        </p>
        {
          // 어느 책 옆인지가 가장 중요하니 칸 그림보다 먼저, 아래 단추에 가리지 않는 곳에 둔다
        }
        <div className="border-t border-line mt-3 pt-3">
          <Place loc={loc} />
        </div>
      </div>

      {shelf && <MiniShelf rows={shelf.rows} cols={shelf.cols} cell={c} />}


    </div>
  )
}

// 어디에 꽂을지: 서가에서 눈으로 찾는 건 책등의 청구기호라서 청구기호를 크게, 제목은 짧게 덧붙인다
function Place({ loc }: { loc: Extract<Item['loc'], { cell: DbCell }> }) {
  const { left, right, alt, gap } = loc
  const head = gap ? '이 책 뒤에서 맞는 자리를 찾아 주세요' : alt ? '이 책 뒤, 칸 맨 끝에 꽂아 주세요' : left && right ? '이 두 책 사이에 꽂아 주세요' : left ? '이 책 바로 오른쪽에 꽂아 주세요' : right ? '이 책 바로 왼쪽에 꽂아 주세요' : '칸 안 아무 곳에나 꽂아 주세요'
  const here = (
    <div className="flex items-center gap-2 px-1 text-primary font-bold text-sm">
      <Icon name="south" className="!text-[18px]" /> 여기에 꽂기
    </div>
  )
  return (
    <div className="flex flex-col gap-1.5">
      <p className="font-bold">{head}</p>
      {left && <BookTag barcode={left} />}
      {(left || right) && !gap && here}
      {right && !alt && <BookTag barcode={right} />}
      {gap && alt && right && (
        <p className="text-sm text-ink-2 mt-1">
          여기와 {alt.shelf}번 서가 {faceName(alt.face)} {alt.col}칸 {alt.row}단(<b className="mono text-ink">{callOf(right) || short(titleOf(right))}</b>) 사이에 아직 스캔하지 않은 칸이 있어 자리를 정확히 몰라요. 청구기호 순서를 보고 꽂아 주세요.
        </p>
      )}
      {alt && right && !gap && (
        <p className="text-sm text-ink-2 mt-1">
          또는 {alt.shelf}번 서가 {faceName(alt.face)} {alt.col}칸 {alt.row}단 맨 앞, <b className="mono text-ink">{callOf(right) || short(titleOf(right))}</b> 왼쪽도 괜찮아요.
        </p>
      )}
    </div>
  )
}

function BookTag({ barcode }: { barcode: string }) {
  return (
    <div className="tile px-4 py-2">
      <p className="mono text-lg font-bold tracking-tight">{callOf(barcode) || barcode}</p>
      <p className="text-sm text-ink-2 truncate">{titleOf(barcode)}</p>
    </div>
  )
}

// 서가 크기에 맞는 칸 그림에서 꽂을 칸을 색칠한다 (FR-706)
function MiniShelf({ rows, cols, cell }: { rows: number; cols: number; cell: DbCell }) {
  return (
    <div className="tile p-3 animate-fade-up" style={{ animationDelay: '120ms' }}>
      <div className="flex justify-between text-xs font-semibold text-ink-2 mb-2">
        <span>{faceName(cell.face)}</span>
        <span>
          {rows}단 × {cols}칸
        </span>
      </div>
      <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${cols}, 1fr)` }}>
        {Array.from({ length: rows * cols }, (_, i) => {
          const r = Math.floor(i / cols) + 1
          const k = (i % cols) + 1
          const on = r === cell.row && k === cell.col
          return (
            <span
              key={i}
              style={{ animationDelay: `${(r + k) * 30}ms` }}
              className={cx('relative h-6 rounded-md animate-pop-in', on ? 'bg-primary shadow-lg' : r === cell.row || k === cell.col ? 'bg-soft-2' : 'bg-surface')}
            >
              {on && (
                <>
                  <span className="absolute inset-0 rounded-lg animate-ring [animation-iteration-count:3] [animation-delay:.5s]" />
                  <Icon name="arrow_downward" className="absolute inset-0 m-auto text-white !text-[18px]" />
                </>
              )}
            </span>
          )
        })}
      </div>
    </div>
  )
}
