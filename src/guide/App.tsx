import { useRef, useState } from 'react'
import { useGuide, finishOnboarding, loadDbFile, chooseRoom, addBook, openItem, markDone, clearItems, titleOf, callOf, normalize, type Item } from './store'
import { verify, type Check, type DbCell } from '../core/guide/locate'
import { faceName } from '../core/layout/traverse'
import { Camera } from './Camera'
import { Icon, Spinner, Toasts, cx, nth, toast } from '../shared/ui'
import { vibrate } from '../shared/feedback'
import { useWakeLock } from '../shared/wakeLock'

const md = (iso: string) => {
  const [, m, d] = iso.split('-').map(Number)
  return `${m}월 ${d}일`
}

export function App() {
  useWakeLock() // FR-713
  const { ready, onboarded, db, roomId } = useGuide()
  if (!ready)
    return (
      <div className="min-h-dvh grid place-items-center text-primary">
        <Spinner className="w-8 h-8" />
      </div>
    )
  // 넓은 화면(PC)에서는 폰 폭 바깥 양옆을 검게 가린다. 그림자는 자리를 차지하지 않아 가로 스크롤이 생기지 않는다
  return (
    <div className="min-h-dvh flex flex-col max-w-lg mx-auto shadow-[0_0_0_100vmax_#000]">
      {!onboarded ? <Onboarding /> : !db ? <LoadDb /> : !roomId ? <RoomSelect /> : <Main />}
      <Toasts bottom="bottom-[calc(104px+env(safe-area-inset-bottom))]" />
    </div>
  )
}

/** 처음 실행하면 보여주는 3장 안내 (FR-712) */
function Onboarding() {
  const [i, setI] = useState(0)
  const pages = [
    { icon: 'barcode_scanner', title: '책 찍기', body: '반납된 책 뒤의 바코드를 카메라로 찍어요. 여러 권을 연달아 찍어도 돼요.' },
    { icon: 'grid_view', title: '칸 찾기', body: '몇 번 서가, 무슨 면, 몇 번째 단과 칸인지 그림으로 보여 드려요. 어느 책과 어느 책 사이인지도요.' },
    { icon: 'task_alt', title: '옆 책 확인', body: '꽂은 다음 바로 옆 책을 찍으면 맞는 자리인지 진동과 색으로 알려 드려요.' },
  ]
  const p = pages[i]
  return (
    <div className="flex-1 flex flex-col p-6 pb-[max(24px,env(safe-area-inset-bottom))]">
      <button className="self-end text-sm text-ink-2 font-semibold py-2" onClick={finishOnboarding}>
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

function LoadDb() {
  const ref = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  return (
    <div className="flex-1 flex flex-col p-6 gap-6 justify-center animate-rise">
      <div className="text-center">
        <span className="w-20 h-20 mx-auto rounded-[26px] bg-primary text-white grid place-items-center">
          <Icon name="shelves" className="!text-[40px]" />
        </span>
        <h1 className="text-2xl font-bold mt-5">위치 DB 불러오기</h1>
        <p className="text-ink-2 mt-2">서가정리 노트북에서 내보낸 위치 DB 파일(.json)을 골라 주세요. 한 번 불러오면 이 휴대폰에 저장돼요.</p>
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
          try {
            await loadDbFile(f)
          } catch (err) {
            toast(err instanceof Error ? err.message : String(err), 'bad')
          } finally {
            setBusy(false)
            e.target.value = ''
          }
        }}
      />
      <button className="btn-primary h-14 text-lg rounded-2xl" disabled={busy} onClick={() => ref.current?.click()}>
        {busy ? <Spinner /> : <Icon name="folder_open" />}
        파일 고르기
      </button>
    </div>
  )
}

function RoomSelect() {
  const db = useGuide((s) => s.db)!
  return (
    <div className="flex-1 flex flex-col p-6 gap-5">
      <BaseDate />
      <h1 className="text-2xl font-bold">어느 자료실인가요?</h1>
      <div className="flex flex-col gap-3 stagger">
        {db.rooms.map((r, i) => (
          <button key={r.id} style={nth(i)} onClick={() => chooseRoom(r.id)} className="lift tile p-5 flex items-center gap-4 text-left active:scale-[0.98]">
            <span className="w-12 h-12 rounded-2xl bg-white text-primary grid place-items-center">
              <Icon name="meeting_room" className="!text-[26px]" />
            </span>
            <span className="flex-1">
              <span className="block text-lg font-bold">{r.name}</span>
              <span className="block text-sm text-ink-2">
                {r.type === 'domestic' ? '국내도서' : '외국도서'} · 서가 {r.shelves.length}개
              </span>
            </span>
            <Icon name="chevron_right" className="text-muted" />
          </button>
        ))}
      </div>
      <button className="text-sm text-ink-2 font-semibold mt-auto py-3" onClick={() => useGuide.setState({ db: null })}>
        다른 위치 DB 불러오기
      </button>
    </div>
  )
}

/** 위치 DB의 기준 날짜 (FR-703) */
function BaseDate() {
  const db = useGuide((s) => s.db)!
  return (
    <span className="self-start inline-flex items-center gap-1.5 text-sm font-semibold text-primary bg-soft rounded-full px-3 py-1.5">
      <Icon name="event_available" className="!text-[16px]" />
      {md(db.baseDate)} 점검 기준
    </span>
  )
}

type Cam = null | 'add' | 'verify'

function Main() {
  const { db, roomId, items, active } = useGuide()
  const room = db!.rooms.find((r) => r.id === roomId)!
  const [cam, setCam] = useState<Cam>(null)
  const [flash, setFlash] = useState<{ id: number; ok: boolean } | null>(null)
  const [check, setCheck] = useState<Check | null>(null)
  const item = items.find((i) => i.loc.barcode === active)

  const signal = (ok: boolean) => {
    // 맞음: 짧게 1번, 틀림: 길게 2번. 진동이 안 되는 iPhone도 보이도록 화면 번쩍임은 늘 함께 (FR-709)
    vibrate(ok ? 80 : [400, 150, 400])
    setFlash({ id: Date.now(), ok })
  }

  const onAdd = (text: string) => {
    const it = addBook(text)
    if (!it) return
    vibrate(30)
    if (it.loc.kind === 'none') toast(`'${titleOf(it.loc.barcode)}'은(는) 이 자료실에서 찍힌 적 없는 책이에요`, 'bad')
  }

  const onVerify = (text: string) => {
    setCam(null)
    if (!item) return
    const c = verify(useGuide.getState().index!, item.loc, normalize(text))
    setCheck(c)
    scrollTo({ top: 0, behavior: 'smooth' }) // 결과는 화면 맨 위에 뜬다. 아래 단추에 가리지 않게
    if (c.kind === 'unknown') return void vibrate([60, 80, 60])
    signal(c.kind !== 'wrong')
    if (c.kind !== 'wrong') markDone(item.loc.barcode)
  }

  return (
    <>
      <header className="sticky top-0 z-20 bg-white/90 backdrop-blur px-5 pt-[max(14px,env(safe-area-inset-top))] pb-3 flex items-center gap-2 border-b border-line">
        {item ? (
          <button className="w-10 h-10 -ml-2 rounded-full grid place-items-center active:bg-tile" onClick={() => (openItem(null), setCheck(null))} aria-label="목록으로">
            <Icon name="arrow_back" />
          </button>
        ) : null}
        <div className="flex-1 min-w-0">
          <div className="text-xs font-semibold text-primary">{md(db!.baseDate)} 점검 기준</div>
          <button className="font-bold flex items-center gap-0.5" onClick={() => chooseRoom(null)}>
            {room.name}
            <Icon name="expand_more" className="text-muted" />
          </button>
        </div>
        {!item && items.length > 0 && (
          <button className="text-sm text-ink-2 font-semibold px-2 py-2" onClick={clearItems}>
            모두 지우기
          </button>
        )}
      </header>

      <main className="flex-1 flex flex-col">
        {item ? <Detail key={item.loc.barcode} item={item} check={check} shelves={room.shelves} /> : <List items={items} />}
      </main>

      <div className="sticky bottom-0 p-4 pb-[max(16px,env(safe-area-inset-bottom))] bg-gradient-to-t from-[#dff1ff] via-[#dff1ff]/90 to-transparent">
        {item ? (
          item.loc.kind === 'none' ? (
            <button className="btn-ghost w-full h-14 text-lg rounded-2xl" onClick={() => openItem(null)}>
              목록으로
            </button>
          ) : (
            <button className="btn-primary w-full h-14 text-lg rounded-2xl" onClick={() => (setCheck(null), setCam('verify'))}>
              <Icon name="photo_camera" /> 꽂았어요, 옆 책 찍기
            </button>
          )
        ) : (
          <button className="btn-primary w-full h-14 text-lg rounded-2xl" onClick={() => setCam('add')}>
            <Icon name="barcode_scanner" /> 반납 책 찍기
          </button>
        )}
      </div>

      {cam === 'add' && <Camera title="반납 책 찍기" hint="여러 권을 연달아 찍어도 돼요" continuous count={items.length} onResult={onAdd} onClose={() => setCam(null)} />}
      {cam === 'verify' && <Camera title="옆 책 찍기" hint="방금 꽂은 책 바로 옆 책의 바코드를 찍어 주세요" onResult={onVerify} onClose={() => setCam(null)} />}
      {flash && <div key={flash.id} className={cx('fixed inset-0 z-50 pointer-events-none animate-flash', flash.ok ? 'bg-ok' : 'bg-bad')} onAnimationEnd={() => setFlash(null)} />}
    </>
  )
}

function placeText(loc: Item['loc']) {
  if (loc.kind === 'none') return ''
  const [l, r] = [loc.left && `'${titleOf(loc.left)}'`, loc.right && `'${titleOf(loc.right)}'`]
  if (loc.alt) return `${l} 뒤, 칸 맨 끝에 꽂아 주세요`
  if (l && r) return `${l}와(과) ${r} 사이에 꽂아 주세요`
  if (l) return `${l} 바로 오른쪽에 꽂아 주세요`
  if (r) return `${r} 바로 왼쪽에 꽂아 주세요`
  return '칸 안 아무 곳에나 꽂아 주세요'
}

const group = (it?: Item) => (!it ? '' : it.loc.kind === 'none' ? '자리를 못 찾은 책' : `${it.loc.cell.shelf}번 서가`)

function List({ items }: { items: Item[] }) {
  if (!items.length)
    return (
      <div className="flex-1 flex flex-col items-center justify-center text-center gap-3 p-8 animate-fade-in">
        <span className="w-20 h-20 rounded-[26px] bg-soft text-primary grid place-items-center animate-pop-in">
          <Icon name="menu_book" className="!text-[40px]" />
        </span>
        <p className="text-lg font-bold">반납된 책을 찍어 주세요</p>
        <p className="text-ink-2 text-sm">여러 권을 찍으면 서가를 따라 한 방향으로 돌 수 있게 순서대로 정리해 드려요.</p>
      </div>
    )
  const left = items.filter((i) => !i.done).length
  return (
    <div className="p-5 flex flex-col gap-3">
      <p className="text-sm text-ink-2">
        <b className="text-ink">{left}권</b> 남았어요
      </p>
      <ul className="flex flex-col gap-2.5 stagger">
        {items.map((it, i) => (
          <li key={it.loc.barcode} style={nth(i)}>
            {/* 서가가 바뀌는 곳에 머리글: 한 서가씩 돌며 꽂으면 된다 */}
            {group(it) !== group(items[i - 1]) && <p className={cx('text-sm font-bold text-ink px-1 mb-2', i > 0 && 'mt-3')}>{group(it)}</p>}
            <button onClick={() => openItem(it.loc.barcode)} className={cx('w-full text-left tile p-4 flex items-center gap-3 active:scale-[0.98] transition-[transform,translate,scale,opacity] duration-300', it.done && 'opacity-50')}>
              <span className={cx('w-10 h-10 rounded-xl grid place-items-center font-bold shrink-0 transition-colors duration-500', it.done ? 'bg-ok text-white' : it.loc.kind === 'none' ? 'bg-bad-bg text-bad' : 'bg-white text-primary')}>
                {it.done ? <Icon name="check" className="animate-pop-in" /> : it.loc.kind === 'none' ? <Icon name="help" /> : i + 1}
              </span>
              <span className="flex-1 min-w-0">
                <span className="block font-bold truncate">{titleOf(it.loc.barcode)}</span>
                <span className="block text-sm text-ink-2 truncate">
                  {it.loc.kind === 'none' ? '이 자료실에서 찍힌 적 없는 책이에요' : `${it.loc.cell.shelf}번 서가 ${faceName(it.loc.cell.face)} · ${it.loc.cell.row}단 ${it.loc.cell.col}칸`}
                </span>
              </span>
              <Icon name="chevron_right" className="text-muted" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

function Detail({ item, check, shelves }: { item: Item; check: Check | null; shelves: { no: number; rows: number; cols: number; faces: 1 | 2 }[] }) {
  const loc = item.loc
  if (loc.kind === 'none')
    return (
      <div className="flex-1 flex flex-col items-center justify-center text-center gap-3 p-8 animate-rise">
        <span className="w-20 h-20 rounded-[26px] bg-bad-bg text-bad grid place-items-center animate-pop-in">
          <Icon name="search_off" className="!text-[40px]" />
        </span>
        <p className="text-xl font-bold">이 자료실에서 찍힌 적 없는 책이에요</p>
        <p className="text-ink-2 text-sm">
          '{titleOf(loc.barcode)}' {callOf(loc.barcode)}
          <br />
          다른 자료실 책인지 확인하거나 사서 선생님께 맡겨 주세요.
        </p>
      </div>
    )
  const c = loc.cell
  const shelf = shelves.find((s) => s.no === c.shelf)
  return (
    <div className="p-5 flex flex-col gap-4">
      {check && <CheckBanner check={check} />}
      <div className="card p-5 animate-rise">
        <p className="text-sm text-ink-2 truncate">
          '{titleOf(loc.barcode)}' <span className="mono">{callOf(loc.barcode)}</span>
        </p>
        {/* "3번 서가, 앞면, 위에서 2번째 단, 왼쪽에서 4번째 칸" (FR-706) */}
        <h1 className="text-[30px] leading-10 font-bold tracking-tight mt-2">
          {c.shelf}번 서가 <span className="text-primary">{faceName(c.face)}</span>
        </h1>
        <p className="text-2xl font-bold leading-9">
          위에서 <span className="text-primary">{c.row}번째</span> 단
          <br />
          왼쪽에서 <span className="text-primary">{c.col}번째</span> 칸
        </p>
        {/* 어느 책 옆인지가 가장 중요하니 칸 그림보다 먼저, 아래 단추에 가리지 않는 곳에 둔다 */}
        <div className="border-t border-line mt-4 pt-4">
          <p className="text-lg font-bold leading-7">{placeText(loc)}</p>
          {loc.alt && <AltText alt={loc.alt} right={loc.right} />}
        </div>
      </div>

      {shelf && <MiniShelf rows={shelf.rows} cols={shelf.cols} cell={c} />}


    </div>
  )
}

function CheckBanner({ check }: { check: Check }) {
  const [tone, icon, title, sub] =
    check.kind === 'right'
      ? ['bg-ok-bg text-ok', 'check_circle', '맞는 자리예요!', '']
      : check.kind === 'near'
        ? ['bg-mis-bg text-mis', 'error', '맞는 것 같아요', '같은 칸이에요. 양옆 책을 한 번만 더 봐 주세요.']
        : check.kind === 'unknown'
          ? ['bg-mis-bg text-mis', 'help', '이 옆 책은 확인할 수 없어요', '위치 DB에 없는 책이에요. 반대쪽 옆 책을 찍어 주세요.']
          : ['bg-bad-bg text-bad', 'cancel', '자리가 달라요', `찍은 옆 책은 ${check.at.shelf}번 서가 ${faceName(check.at.face)} ${check.at.row}단 ${check.at.col}칸 책이에요. 아래 안내한 자리로 옮겨 꽂아 주세요.`]
  return (
    <div role="status" className={cx('rounded-2xl p-4 flex items-center gap-3 animate-banner-in shadow-sm', tone)}>
      <Icon name={icon} fill className={cx('!text-[32px] shrink-0 animate-pop-in', check.kind === 'wrong' && 'animate-nudge')} />
      <div>
        <p className="font-bold text-lg leading-6">{title}</p>
        {sub && <p className="text-sm font-medium mt-0.5 opacity-90">{sub}</p>}
      </div>
    </div>
  )
}

function AltText({ alt, right }: { alt: DbCell; right?: string }) {
  return (
    <p className="text-sm text-ink-2 mt-1.5">
      또는 {alt.shelf}번 서가 {faceName(alt.face)} {alt.row}단 {alt.col}칸 맨 앞, '{titleOf(right)}' 왼쪽도 괜찮아요.
    </p>
  )
}

/** 서가 크기에 맞는 칸 그림에서 꽂을 칸을 색칠한다 (FR-706) */
function MiniShelf({ rows, cols, cell }: { rows: number; cols: number; cell: DbCell }) {
  return (
    <div className="tile p-4">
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
              className={cx('relative h-9 rounded-lg animate-pop-in', on ? 'bg-primary shadow-lg' : r === cell.row || k === cell.col ? 'bg-soft-2' : 'bg-white')}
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
