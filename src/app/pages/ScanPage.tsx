import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type RefObject } from 'react'
import {
  useApp, currentRoom, scan, deleteShelf, removeFromCell, completeMove, completeAllMoves, moveBook, moveBooks, nextCellAction, markEmpty, undo, gotoCell, rescanCell, toggleExclude, addShelf, moveCells, moveOrphanHere,
  type ResultKind, type ScanResult,
} from '../store'
import { AutoHeight, CountUp, Icon, Progress, cx, nth, toast, usePresence } from '../../shared/ui'
import { useWakeLock } from '../../shared/wakeLock'
import { cellId, describeCell, faceName, hasRecord, makeSeq, nextCell, parseCellId } from '../../core/layout/traverse'
import { cellMoves, type Move } from '../../core/judge/cell'
import { compare } from '../../core/callnumber/compare'
import { moveText, plainTitle } from '../../core/judge/text'
import type { Cell, CellRef, Face } from '../../core/types'
import type { Verdict } from '../../core/judge/neighbors'
import { SpotLines } from '../components/SpotLines'
import { AddBookDialog, BoundaryDialog, cellLook, MoveCellsDialog, SearchDialog, ShelfDialog, ShelfPickerDialog } from '../components/ScanDialogs'

type Dialog = null | 'search' | 'add' | 'boundary' | 'shelf' | 'shelves' | 'move'

const TONE: Record<ResultKind, { bg: string; fg: string; solid: string; icon: string; border: string }> = {
  ok: { bg: 'bg-ok-bg', fg: 'text-ok', solid: 'bg-ok', icon: 'check_circle', border: 'border-ok/60' },
  free: { bg: 'bg-ok-bg', fg: 'text-ok', solid: 'bg-ok', icon: 'star', border: 'border-ok/60' },
  misordered: { bg: 'bg-mis-bg', fg: 'text-mis', solid: 'bg-mis', icon: 'swap_horiz', border: 'border-mis' },
  otherCell: { bg: 'bg-other-bg', fg: 'text-other', solid: 'bg-other', icon: 'drive_file_move', border: 'border-other' },
  unknown: { bg: 'bg-bad-bg', fg: 'text-bad', solid: 'bg-bad', icon: 'help', border: 'border-bad' },
  duplicate: { bg: 'bg-dup-bg', fg: 'text-dup', solid: 'bg-dup', icon: 'content_copy', border: 'border-dup' },
  info: { bg: 'bg-soft', fg: 'text-primary', solid: 'bg-primary', icon: 'arrow_forward', border: 'border-line-2' },
  error: { bg: 'bg-bad-bg', fg: 'text-bad', solid: 'bg-bad', icon: 'error', border: 'border-bad' },
}
const ALERT: ResultKind[] = ['misordered', 'otherCell', 'unknown', 'duplicate', 'error']
// 경고일 때 카드 바탕을 물들일 색
const TINT: Partial<Record<ResultKind, string>> = { misordered: 'mis', otherCell: 'other', unknown: 'bad', duplicate: 'dup', error: 'bad' }

export function ScanPage() {
  useWakeLock() // FR-604
  const room = useApp(currentRoom)
  const { shelves, cells, current, judgement, books, result, pendingUnknown } = useApp()
  const inputRef = useRef<HTMLInputElement>(null)
  const [value, setValue] = useState('')
  const [dialog, setDialog] = useState<Dialog>(null)
  const [pick, setPick] = useState<CellRef | null>(null) // F3 칸 고르기
  const [picked, setPicked] = useState<string[]>([]) // 다른 칸으로 옮기려고 고른 책
  const busy = useRef<Promise<unknown>>(Promise.resolve())
  const page = useRef<HTMLDivElement>(null)
  const shownOnMount = useRef(result?.id) // 다른 화면에서 돌아왔을 때 지난 경고가 다시 물들지 않게
  // 잘못된 책을 스캔하면 카드 바탕이 경고 색으로 5초 머문 뒤 서서히 원래 카드 색(--color-surface)으로 돌아온다. 다크 모드면 어두운 색
  const tints = useRef<Animation[]>([])
  useEffect(() => {
    if (!result || result.id === shownOnMount.current || !page.current || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    // 다음 결과가 뜨면 남은 경고 색은 지금 색에서 바로 빠르게 뺀다. 정상 책을 스캔했는데 앞 경고 색이 남아 있으면 헷갈린다
    const prev = tints.current.map((a) => {
      const el = (a.effect as KeyframeEffect).target as HTMLElement
      const now = getComputedStyle(el).backgroundColor
      a.cancel()
      return { el, now }
    })
    const surface = getComputedStyle(page.current).getPropertyValue('--color-surface')
    const tint = TINT[result.kind]
    if (!tint) {
      tints.current = prev.map(({ el, now }) => el.animate([{ backgroundColor: now }, { backgroundColor: surface }], { duration: 600, easing: 'ease-out' }))
      return
    }
    // 목록에 없는 책은 결과 알림과 바코드 입력 칸을 살짝 흔든다
    if (result.kind === 'unknown')
      for (const el of [page.current.querySelector('[role=status]'), inputRef.current?.parentElement]) el?.animate({ transform: [0, -6, 5, -4, 2, 0].map((x) => `translateX(${x}px)`) }, { duration: 420, easing: 'ease-out' })
    const color = getComputedStyle(page.current).getPropertyValue(`--color-${tint}-bg`)
    const HOLD = 5000
    const FADE = 1200
    tints.current = [...page.current.querySelectorAll<HTMLElement>('.card')].map((el) =>
      el.animate([{ backgroundColor: color }, { backgroundColor: color, offset: HOLD / (HOLD + FADE), easing: 'ease-out' }, { backgroundColor: surface }], { duration: HOLD + FADE }),
    )
  }, [result])

  const shelf = shelves.find((s) => s.id === current?.shelfId)
  const [view, setView] = useState<{ shelfId: string; face: Face } | null>(current ? { shelfId: current.shelfId, face: current.face } : null)
  useEffect(() => setView(current ? { shelfId: current.shelfId, face: current.face } : null), [current?.shelfId, current?.face, shelves.length]) // eslint-disable-line react-hooks/exhaustive-deps
  const viewShelf = shelves.find((s) => s.id === view?.shelfId) ?? shelf

  const cmp = compare
  const curCell: Cell | undefined = current ? cells.get(cellId(current)) : undefined
  const moves = useMemo(() => (curCell ? cellMoves(curCell, judgement, books, cmp) : []), [curCell, judgement, books, cmp])
  const seq = useMemo(() => makeSeq(shelves), [shelves])
  const orphans = useMemo(() => [...cells.values()].filter((c) => seq(c) === null && c.barcodes.length), [cells, seq])
  const issues = (c?: Cell) => c?.barcodes.filter((b) => ['misordered', 'otherCell'].includes(judgement.verdicts.get(b)?.kind ?? '')).length ?? 0
  const look = (c?: Cell) => cellLook(c, judgement.verdicts)

  // 서가별 진행 현황. 위쪽 위치 칸은 스캔 중인 서가, 점검 요약은 보고 있는 서가의 것을 쓴다
  const [stats, viewStats] = useMemo(() => [shelf, viewShelf].map((shelf) => {
    if (!shelf) return null
    const total = shelf.rows * shelf.cols * shelf.faces
    const mine = [...cells.values()].filter((c) => c.shelfId === shelf.id && seq(c) !== null)
    const done = mine.filter((c) => c.status !== 'scanning').length
    const scanned = mine.reduce((n, c) => n + c.barcodes.length, 0)
    const count = (k: Verdict['kind']) => mine.reduce((n, c) => n + c.barcodes.filter((b) => judgement.verdicts.get(b)?.kind === k).length, 0)
    // 이 서가의 첫 책과 끝 책. 잘못 꽂힌 책은 칸 범위에 들지 않으므로 여기서도 빠진다
    const ranges = mine.sort((a, b) => seq(a)! - seq(b)!).flatMap((c) => judgement.ranges.get(c.id) ?? [])
    return { total, done, scanned, mis: count('misordered'), other: count('otherCell'), first: ranges[0], last: ranges.at(-1) }
  }), [shelf, viewShelf, cells, judgement, seq])

  // 입력창은 작업 중 커서가 빠지지 않게 한다. 다른 입력칸이나 창이 열려 있으면 두고 본다 (FR-401, 설계 4.11)
  useEffect(() => {
    const back = () =>
      setTimeout(() => {
        const a = document.activeElement
        if (document.querySelector('[role=dialog]') || (a && a !== inputRef.current && a.matches('input, select, textarea'))) return
        inputRef.current?.focus({ preventScroll: true })
      }, 250)
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && back() // Esc로 창을 닫으면 창을 연 버튼에 커서가 남는다
    document.addEventListener('pointerup', back)
    document.addEventListener('focusout', back)
    document.addEventListener('keyup', esc)
    back()
    return () => {
      document.removeEventListener('pointerup', back)
      document.removeEventListener('focusout', back)
      document.removeEventListener('keyup', esc)
    }
  }, [])

  useEffect(() => {
    if (pendingUnknown) setDialog('add')
  }, [pendingUnknown])

  // 스캐너는 아주 빠르게 연달아 들어오므로 저장이 끝난 뒤 다음 것을 처리한다
  const queue = (fn: () => Promise<unknown>) => (busy.current = busy.current.then(fn).catch(() => {}))

  useEffect(() => setPicked([]), [current && cellId(current)]) // eslint-disable-line react-hooks/exhaustive-deps
  const chosen = curCell?.barcodes.filter((b) => picked.includes(b)) ?? []
  const next = current && nextCell(current, shelves)
  // 마지막 칸에 오면 서가 추가 버튼을 5초만 강조한다. 다른 칸에 갔다가 다시 오면 또 알린다
  const lastId = !next && current ? cellId(current) : null
  const [hinted, setHinted] = useState<string | null>(null) // 강조를 끝낸 칸
  useEffect(() => {
    if (!lastId) return setHinted(null)
    const t = setTimeout(() => setHinted(lastId), 5000)
    return () => clearTimeout(t)
  }, [lastId])
  const hinting = !!lastId && hinted !== lastId
  const lastHint = usePresence(hinting, 240) // 서가를 추가하면 칸 그림이 새로 그려지므로 여기서 들고 있어야 말풍선이 접히는 모습이 보인다
  const goTo = (r: CellRef) => queue(() => gotoCell(r)) // 떠나는 칸도 저장하므로 앞선 스캔이 저장된 뒤에 이동한다
  // 서가나 면을 바꾸면 그 면의 1-1칸부터 스캔한다. 고른 책을 옮길 칸을 찾는 중이면 고른 책이 풀리지 않게 보기만 한다
  const openShelf = (v: { shelfId: string; face: Face }) => {
    setView(v)
    if (!chosen.length && !pick && (v.shelfId !== current?.shelfId || v.face !== current.face)) void goTo({ ...v, row: 1, col: 1 })
  }
  const sendTo = (id: string) =>
    queue(async () => {
      await moveBooks(chosen, id)
      setPicked([])
    })

  // 단축키 (설계 6.3)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('[role=dialog]')) return
      if (pick && viewShelf) {
        const mv: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }
        if (mv[e.key]) {
          e.preventDefault()
          setPick({ ...pick, row: Math.min(viewShelf.rows, Math.max(1, pick.row + mv[e.key][0])), col: Math.min(viewShelf.cols, Math.max(1, pick.col + mv[e.key][1])) })
          return
        }
        if (e.key === 'Enter') {
          e.preventDefault()
          setPick(null)
          void goTo(pick)
          return
        }
        if (e.key === 'Escape') return setPick(null)
      }
      const k = e.key
      if (k === 'Escape') setPicked([])
      else if (k === 'F2') e.preventDefault(), queue(markEmpty)
      else if (k === 'F3') e.preventDefault(), setPick(pick ? null : current), current && setView({ shelfId: current.shelfId, face: current.face }) // 다른 서가를 보고 있었으면 지금 서가로 돌아와 고른다
      else if (k === 'F4') e.preventDefault(), setDialog('boundary')
      else if (k === 'F6') e.preventDefault(), setDialog('search')
      else if (k === 'F7') {
        e.preventDefault()
        // 이 칸에 목록에 없는 책이 있으면 마지막 것부터 등록한다
        const s = useApp.getState()
        const unknown = s.current && s.cells.get(cellId(s.current))?.barcodes.filter((b) => !s.books.has(b)).at(-1)
        if (unknown) useApp.setState({ pendingUnknown: unknown })
        else setDialog('add')
      }
      else if (k === 'F8') e.preventDefault(), queue(toggleExclude)
      else if (k === 'F9') e.preventDefault(), setDialog('move')
      else if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 'z') e.preventDefault(), queue(undo)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pick, viewShelf, current])

  if (!room || !current || !shelf || !stats || !viewShelf || !viewStats) {
    return <div className="card p-10 text-center text-ink-2">자료실을 고르고 "스캔 시작하기"를 눌러 주세요.</div>
  }

  const onEnter = () => {
    const v = value
    setValue('')
    if (pick && !v.trim()) return
    setPick(null)
    // 빈 입력창에서 Enter = 다음 칸. 스캐너는 값 뒤에 Enter를 보내므로 섞이지 않는다 (설계 6.3)
    queue(v.trim() ? () => scan(v) : nextCellAction)
  }

  const tone = result ? TONE[result.kind] : null
  const unknownHere = curCell?.barcodes.filter((b) => !books.has(b)) ?? []
  // 옮길 책 창은 할 일이 있을 때만 오른쪽에서 밀려 나온다. 가운데 폭과 창이 같은 시간·속도로 움직여야 사이가 벌어지지 않는다
  const open = moves.length + unknownHere.length > 0
  const slide = 'duration-400 ease-[var(--ease-out)]'

  return (
    <div ref={page} className={cx('grid grid-cols-1 gap-4 lg:h-full lg:min-h-0 lg:grid-rows-[minmax(0,1fr)_auto] lg:transition-[grid-template-columns]', slide, open ? 'lg:grid-cols-[minmax(320px,28%)_minmax(0,1fr)_minmax(320px,28%)]' : 'lg:grid-cols-[minmax(320px,28%)_minmax(0,1fr)_minmax(0px,0%)]')}>
      {
        // ───── 왼쪽: 위치 · 칸 그림 · 요약 ─────
      }
      <aside className="card p-4 flex flex-col gap-3 lg:col-start-1 lg:row-start-1 lg:min-h-0 lg:overflow-y-auto">
        <section className="flex flex-col gap-2.5">
          <div className="tile px-3 py-2 flex flex-col gap-0.5">
            <h1 key={cellId(current)} className="text-base leading-6 font-bold tracking-tight animate-fade-up">
              {shelf.no}번 서가 · {faceName(current.face)} · {current.col}칸 {current.row}단
            </h1>
            {stats.first && stats.last && (
              <p className="text-xs text-ink-2 truncate animate-grow-in">
                이 서가 <span className="mono text-ink font-medium">{books.get(stats.first)?.callNumber}</span> ~ <span className="mono text-ink font-medium">{books.get(stats.last)?.callNumber}</span>
              </p>
            )}
            {curCell?.excludeSort && (
              <span className="self-start text-xs font-semibold bg-beige text-ink-2 rounded-full px-2.5 py-0.5 animate-pop-in">
                <Icon name="star" className="!text-[14px]" /> 정렬 제외 칸
              </span>
            )}
          </div>

        </section>

        {viewShelf && view && (
          <ShelfMap
            key={viewShelf.id}
            shelfNo={viewShelf.no}
            shelfIdx={shelves.indexOf(viewShelf)}
            shelvesCount={shelves.length}
            view={view}
            rows={viewShelf.rows}
            cols={viewShelf.cols}
            faces={viewShelf.faces}
            current={current}
            pick={pick}
            chosen={chosen.map((b) => spineColor(curCell!.barcodes.indexOf(b)))}
            cells={cells}
            issues={issues}
            look={look}
            onFace={(face) => openShelf({ ...view, face })}
            onShelf={(d) => {
              const s = shelves[shelves.indexOf(viewShelf) + d]
              if (s) openShelf({ shelfId: s.id, face: 'A' })
            }}
            onPick={(r) => {
              setPick(null)
              if (chosen.length && cellId(r) !== cellId(current)) void sendTo(cellId(r))
              else void goTo(r)
            }}
            onDropMany={(id) => void sendTo(id)}
            onMoveCell={(from, to) => void queue(() => moveCells([parseCellId(from)], [to], true))} // 받는 칸에 기록이 있으면 서로 바꾼다
            onShelves={() => setDialog('shelves')}
            onEdit={() => setDialog('shelf')}
            onDelete={async () => {
              const no = viewShelf!.no
              await deleteShelf(viewShelf!.id)
              toast(`${no}번 서가를 지웠어요. Ctrl+Z로 되돌릴 수 있어요`, 'ok')
            }}
            last={!next}
            hinting={hinting}
            lastHint={lastHint}
            onAdd={() => void queue(!next && curCell?.barcodes.length ? nextCellAction : addShelf)} // 마지막 칸을 다 스캔하고 누르면 그 칸도 완료로 남긴다
          />
        )}

        {orphans.length > 0 && (
          <section className="rounded-2xl bg-mis-bg p-3.5 flex flex-col gap-2 animate-grow-in">
            <div className="text-sm font-bold text-mis flex items-center gap-1.5">
              <Icon name="warning" /> 위치 확인 필요 {orphans.length}칸
            </div>
            {orphans.map((o) => (
              <div key={o.id} className="flex items-center gap-2 text-xs">
                <span className="flex-1">
                  {describeCell(o, shelves)} · {o.barcodes.length}권
                </span>
                <button className="btn-ghost h-7 px-2 text-xs" onClick={() => moveOrphanHere(o)}>
                  지금 칸으로
                </button>
              </div>
            ))}
          </section>
        )}

        {
          // 성능 테스트 중(main이 inert)에는 아래 창에 자리를 내준다. 낮은 화면에서만 요약을 숨긴다
        }
        <section className="tile p-3 flex flex-col gap-2 [@media(max-height:820px)]:in-[[inert]]:hidden">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold">{viewShelf.no}번 서가 점검 요약</span>
            <span className="mono text-xs text-primary font-bold">{Math.round((viewStats.done / viewStats.total) * 100)}%</span>
          </div>
          <Progress value={viewStats.done / viewStats.total} label={`${viewShelf.no}번 서가 점검 진행률`} />
          <div className="grid grid-cols-3 gap-2 text-center">
            <Mini label="스캔 도서" value={viewStats.scanned} />
            <Mini label="순서 틀림" value={viewStats.mis} tone="text-mis" />
            <Mini label="다른 칸" value={viewStats.other} tone="text-other" />
          </div>
        </section>
      </aside>

      {
        // ───── 오른쪽: 입력 · 결과 · 책등 · 옮길 책 ─────
      }
      <section className={cx('flex flex-col gap-4 lg:col-start-2 lg:row-start-1 lg:min-h-0 lg:transition-[margin]', slide, !open && 'lg:-mr-4')}>
        <div className="card p-4 flex flex-col gap-3">
          <div className="flex flex-col sm:flex-row sm:items-end gap-2.5">
            <label className="flex-1 flex flex-col gap-1.5">
              <span className="text-xs font-bold">바코드 / 등록번호</span>
              <span className="relative flex items-center">
                <Icon name="barcode_scanner" className={cx('!text-[20px] absolute left-3.5 transition-colors duration-300', tone?.fg ?? 'text-primary')} />
                <input
                  ref={inputRef}
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      if (e.repeat) return // 누르고 있으면 빈 칸이 줄줄이 생긴다
                      if (value.trim()) e.stopPropagation() // 칸 고르기 중에 책을 스캔하면 칸을 옮기지 않고 그 책을 기록한다
                      onEnter()
                    }
                  }}
                  autoFocus
                  autoComplete="off"
                  spellCheck={false}
                  aria-label="바코드 입력"
                  placeholder="바코드를 스캔해 주세요"
                  className={cx(
                    'w-full h-11 rounded-xl bg-tile border-2 px-11 text-center mono text-base placeholder:font-sans placeholder:text-sm placeholder:text-muted focus:outline-none focus:bg-surface transition-[background-color,border-color,box-shadow] duration-300',
                    tone && ALERT.includes(result!.kind) ? tone.border : 'border-line-2 focus:border-primary',
                    'focus:shadow-[0_0_0_4px_color-mix(in_srgb,var(--focus,#00aaca)_15%,transparent)]',
                  )}
                />
              </span>
            </label>
            <button className="btn-ghost h-11 px-3.5 text-sm" onClick={() => setDialog('search')}>
              <Icon name="search" /> 직접 검색 <kbd className="font-mono text-xs opacity-60">F6</kbd>
            </button>
          </div>
          <AutoHeight pad>
            <ResultBanner result={result} onGo={goTo} />
          </AutoHeight>
        </div>

        <section className="card p-4 flex flex-col gap-3 lg:flex-1 lg:min-h-0">
          {
            // 고른 책 막대는 제목 줄 위에 겹쳐 띄운다. 자리를 따로 내주면 막대가 접히는 동안 모든 책의 높이를 매번 다시 계산해 끊긴다
          }
          <div className="grid items-center min-h-12 -my-2">
            <header inert={chosen.length > 0} className="[grid-area:1/1] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="w-8 h-8 rounded-[10px] bg-soft text-primary inline-flex items-center justify-center">
                  <Icon name="menu_book" />
                </span>
                <h2 className="text-lg font-bold">현재 칸 책 배치</h2>
                <span className="h-[22px] px-2 rounded-full bg-soft inline-flex items-center mono text-xs text-primary font-bold">
                  <CountUp value={curCell?.barcodes.length ?? 0} />권
                </span>
              </div>
              <div className="flex gap-1">
                <button className="btn-text h-8 px-3 text-xs" onClick={() => queue(toggleExclude)}>
                  <Icon name={curCell?.excludeSort ? 'star' : 'star_outline'} className="!text-[16px]" fill={curCell?.excludeSort} />
                  {curCell?.excludeSort ? '정렬 제외 해제' : '정렬 제외 칸'} <kbd className="font-mono opacity-60">F8</kbd>
                </button>
                <button className="btn-text h-8 px-3 text-xs" disabled={!curCell?.barcodes.length} onClick={() => queue(rescanCell)}>
                  <Icon name="restart_alt" className="!text-[16px]" /> 이 칸 다시 스캔
                </button>
              </div>
            </header>
            <PickBar
              count={chosen.length}
              canSend={!!next}
              onCancel={() => setPicked([])}
              onRest={() => setPicked(curCell!.barcodes.slice(curCell!.barcodes.indexOf(chosen[0])))}
              onSend={() => sendTo(cellId(next!))}
            />
          </div>
          <SpineTray barcodes={curCell?.barcodes ?? []} picked={chosen} onPicked={setPicked} />
        </section>

      </section>

      <section inert={!open} className={cx('card p-4 flex flex-col gap-3 lg:[grid-area:1/1/2/-1] lg:justify-self-end lg:w-[max(320px,28%)] lg:min-h-0 transition-[translate,opacity,visibility]', slide, !open && 'max-lg:hidden lg:translate-x-[calc(100%+1rem)] lg:opacity-0 lg:invisible')}>
          <header className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="w-8 h-8 rounded-[10px] bg-[#DAF5FF] text-[#003641] inline-flex items-center justify-center">
                <Icon name="swap_vert" />
              </span>
              <div>
                <h2 className="text-lg font-bold">옮길 책</h2>
              </div>
            </div>
          </header>
          <MoveTable moves={moves} order={curCell?.barcodes ?? []} onDone={(m) => queue(() => completeMove(m))} onDoneAll={() => queue(() => completeAllMoves(cellId(current)))} unknown={unknownHere} onAddUnknown={(b) => useApp.setState({ pendingUnknown: b })} />
        </section>

      <footer className="hidden lg:flex in-[[inert]]:!hidden lg:col-span-3 items-center gap-x-4 px-1 text-xs text-ink-2 whitespace-nowrap overflow-hidden no-print">
        {
          // 화면에 버튼이 없는 동작만 적는다. 나머지 단축키(설계 6.3)는 버튼으로도 할 수 있다
        }
        {[
          ['Enter', '다음 칸'],
          ['F2', '빈 칸'],
          ['Ctrl+Z', '되돌리기'],
        ].map(([k, l]) => (
          <span key={k}>
            <kbd className="mono bg-surface border border-line-2 rounded-md px-1.5 py-0.5 mr-1">{k}</kbd>
            {l}
          </span>
        ))}
      </footer>

      <AddBookDialog
        open={dialog === 'add'}
        barcode={pendingUnknown}
        onClose={() => {
          setDialog(null)
          useApp.setState({ pendingUnknown: null })
        }}
      />
      <SearchDialog open={dialog === 'search'} onClose={() => setDialog(null)} onNew={() => setDialog('add')} />
      <BoundaryDialog open={dialog === 'boundary'} onClose={() => setDialog(null)} />
      <ShelfDialog open={dialog === 'shelf'} shelf={viewShelf} onClose={() => setDialog(null)} onBoundary={() => setDialog('boundary')} onMove={() => setDialog('move')} />
      <ShelfPickerDialog open={dialog === 'shelves'} view={view} onClose={() => setDialog(null)} onPick={(v) => (openShelf(v), setDialog(null))} />
      <MoveCellsDialog open={dialog === 'move'} view={view} onClose={() => setDialog(null)} />
    </div>
  )
}

function Mini({ label, value, tone }: { label: string; value: number; tone?: string }) {
  return (
    <div className="rounded-[10px] bg-surface px-2 py-1.5">
      <div className="text-[11px] text-ink-2">{label}</div>
      <div className={cx('mono text-sm font-bold', tone)}>
        {value.toLocaleString()}권
      </div>
    </div>
  )
}

// 판정 결과. 멀리서도 보이게 크게, 다음 스캔 전까지 남겨 둔다 (설계 6.2)
function ResultBanner({ result, onGo }: { result: ScanResult | null; onGo: (r: CellRef) => void }) {
  const current = useApp((s) => s.current)
  const order = useApp((s) => s.current && s.cells.get(cellId(s.current))?.barcodes)
  if (!result)
    return (
      <div className="rounded-2xl p-4 bg-tile text-ink-2 flex items-center gap-3">
        <Icon name="barcode_reader" className="!text-[28px] text-primary" />
        <span className="text-lg font-semibold">바코드를 스캔해 주세요</span>
      </div>
    )
  const t = TONE[result.kind]
  return (
    <div key={result.id} role="status" aria-live="polite" className={cx('rounded-2xl p-3.5 flex items-center gap-3.5 animate-banner-in transition-colors', t.bg)}>
      <span className={cx('inline-flex items-center justify-center w-12 h-12 rounded-[14px] text-white shrink-0 animate-pop-in', t.solid, ALERT.includes(result.kind) && 'animate-nudge')}>
        <Icon name={t.icon} className="!text-[26px]" fill />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 flex-wrap">
          <span className={cx('text-sm font-bold', t.fg)}>{result.label}</span>
          {result.code && <span className={cx('mono text-sm opacity-80', t.fg)}>{result.code}</span>}
        </div>
        <p className="text-xl leading-7 font-bold text-ink truncate" title={result.title}>{result.title}</p>
        {result.message && <p className={cx('text-base font-semibold leading-6', t.fg)}><SpotLines text={result.message} color={nearColor(order ?? [], result.near)} /></p>}
      </div>
      {result.at && result.at !== (current && cellId(current)) && (
        <button className="btn-ghost h-10 px-3.5 text-sm shrink-0 self-center" onClick={() => onGo(parseCellId(result.at!))}>
          <Icon name="near_me" className="!text-[18px]" />
          해당 칸으로 이동
        </button>
      )}
    </div>
  )
}

// 칸 안 n번째 책의 색. 황금각으로 돌려서 이웃한 책끼리 색이 겹치지 않게 한다. 책등과 옮길 책 목록이 같은 색을 쓴다.
const spineColor = (i: number) => `hsl(${Math.round((i * 137.508 + 215) % 360)} 62% 52%)`

// 옮길 자리의 기준이 되는 책이 지금 칸에 있으면 그 책등의 색. 같은 색 책등을 찾으면 된다
const nearColor = (order: string[], near?: string) => (near && order.includes(near) ? spineColor(order.indexOf(near)) : undefined)

function hash(s: string) {
  let h = 0
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0
  return Math.abs(h)
}

// 칸 안 책을 서가처럼 세운다. 옮길 책은 색을 바꾸고 조금 튀어나오게 (설계 6.2)
// 끌어 놓기로 옮기는 책의 바코드를 담는 형식
const DRAG = 'text/x-barcode'
// 고른 책 여러 권을 끌 때의 형식. 칸 그림에만 놓을 수 있다
const DRAG_MANY = 'text/x-barcodes'
// 칸 그림에서 칸을 통째로 끌 때의 형식
const DRAG_CELL = 'text/x-cell'

// 여러 권을 끌 때 보여 주는 책 묶음. 책은 세 권까지만 겹쳐 그리고 권수는 따로 적는다
function Bundle({ colors }: { colors: string[] }) {
  return (
    <div aria-hidden="true" className="relative w-[90px] h-[88px]">
      {colors.slice(0, 3).map((c, i) => (
        <span key={c} className="absolute top-3 w-9 h-[68px] rounded-[7px] border-[3px] bg-surface" style={{ left: 16 + i * 13, rotate: `${(i - 1) * 6}deg`, borderColor: c }} />
      ))}
      <span className="absolute right-0 bottom-0 h-6 px-2 rounded-full bg-primary text-white text-xs font-bold inline-flex items-center">{colors.length}권</span>
    </div>
  )
}

// 고른 책으로 할 일을 고르는 막대. 사라진 뒤 치울 때 책 배치까지 다시 그리지 않게 따로 둔다
function PickBar({ count, canSend, onCancel, onRest, onSend }: { count: number; canSend: boolean; onCancel: () => void; onRest: () => void; onSend: () => void }) {
  const { mounted, leaving } = usePresence(count > 0, 240)
  const last = useRef(0)
  if (count) last.current = count // 사라지는 동안 0권으로 바뀌지 않게 마지막 권수를 둔다
  if (!mounted) return null
  return (
    <div inert={leaving} className={cx('[grid-area:1/1] relative rounded-xl bg-soft px-3.5 py-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 animate-fade-in transition-opacity duration-200', leaving && 'opacity-0')}>
      <span className="text-sm font-bold text-primary mr-auto">{last.current}권 고름</span>
      <span className="text-xs text-ink-2 flex-1 min-w-40 whitespace-pre-line [@media(max-height:760px)]:hidden">{'왼쪽 그림에서 옮길 칸을 눌러 주세요.\n끌어다 놓아도 돼요.'}</span>
      <button className="btn-text h-8 px-2.5 text-xs" onClick={onCancel}>
        취소
      </button>
      <button className="btn-ghost h-8 px-2.5 text-xs" onClick={onRest}>
        끝까지 고르기
      </button>
      <button data-quest="send" className="btn-primary h-8 px-3 text-xs" disabled={!canSend} onClick={onSend}>
        다음 칸으로
      </button>
    </div>
  )
}

// 책등에 세로로 쓴 제목. 한글이든 영문이든 한 글자씩 세우고, 두세 자리 숫자는 한 칸에 모아 쓴다. 제목을 몰라 바코드를 적을 때(code)만 끝까지 보이게 눕힌다. 세운 글자는 빈칸도 한 글자만큼 넓어져 간격을 좁힌다
function SpineTitle({ text, code }: { text: string; code?: boolean }) {
  return (
    <span className="flex-1 min-h-0 overflow-hidden text-[15px] leading-tight font-semibold text-ink whitespace-nowrap text-ellipsis" style={{ writingMode: 'vertical-rl', ...(!code && { textOrientation: 'upright', letterSpacing: '-0.12em', wordSpacing: '-0.6em' }) }}>
      {!code ? plainTitle(text).split(/(?<!\d)(\d{2,3})(?!\d)/).map((s, i) => (i % 2 ? <span key={i} style={{ textCombineUpright: 'all' }}>{s}</span> : s)) : text}
    </span>
  )
}

function SpineTray({ barcodes, picked, onPicked }: { barcodes: string[]; picked: string[]; onPicked: (b: string[]) => void }) {
  const { books, judgement, current } = useApp()
  const tray = useRef<HTMLDivElement>(null)
  const bundle = useRef<HTMLDivElement>(null)
  const [lifted, setLifted] = useState(false) // 고른 책들을 끌고 있는 동안
  const [over, setOver] = useState<number | null>(null) // 이 번호의 책 앞에 넣는다 (count면 맨 뒤)
  const drop = (e: DragEvent) => {
    e.preventDefault()
    const b = e.dataTransfer.getData(DRAG)
    if (b && current && over !== null) void moveBook(b, cellId(current), over)
    setOver(null)
  }
  const anchor = useRef(0) // 마지막으로 누른 책. Shift를 누르고 고르면 여기서부터 한꺼번에 고른다
  const choose = (i: number, range: boolean) => {
    const b = barcodes[i]
    if (range) onPicked([...new Set([...picked, ...barcodes.slice(Math.min(anchor.current, i), Math.max(anchor.current, i) + 1)])])
    else onPicked(picked.includes(b) ? picked.filter((x) => x !== b) : [...picked, b])
    anchor.current = i
  }
  const count = barcodes.length
  const added = useRef(0) // 책 수가 마지막으로 바뀐 시각
  const focus = useRef({ book: useApp.getState().focusBook, count }) // 결과 확인하기에서 누른 책과 그때 칸에 있던 책 수
  // 옮길 책 창이 열리고 닫히며 폭이 바뀌어도 보던 책이 가려지지 않게 오른쪽 끝을 붙잡는다. 방금 스캔했으면 끝 책을 보여 준다
  useEffect(() => {
    const el = tray.current!
    let width = el.clientWidth
    const ro = new ResizeObserver(() => {
      if (el.clientWidth === width) return
      el.scrollLeft = performance.now() - added.current < 700 ? el.scrollWidth : el.scrollLeft + width - el.clientWidth
      width = el.clientWidth
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  useEffect(() => {
    const { book } = focus.current
    if (book && focus.current.count === count) return showSpine(book)
    focus.current.book = null // 책을 스캔하거나 옮긴 뒤에는 평소처럼 끝 책을 보여 준다
    added.current = performance.now()
    setLifted(false) // 놓은 책은 바로 사라져서 dragend가 오지 않는다
    tray.current?.scrollTo({ left: tray.current.scrollWidth, behavior: 'smooth' })
  }, [count])
  return (
    <div className="tile px-1 pb-3 lg:flex-1 lg:min-h-0 flex flex-col">
    <div ref={tray} className="no-bar overflow-x-auto flex-1 min-h-0 flex flex-col justify-end px-3 pt-5">
      <div
        className="flex items-end gap-2 w-max min-w-full min-h-[176px] lg:flex-1 border-b-[6px] border-beige pr-3" // 책이 많아 넘쳐도 받침대가 끝까지 이어지게
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes(DRAG)) return
          e.preventDefault()
          if (e.target === e.currentTarget) setOver(count) // 책 사이 빈 곳 = 맨 뒤
        }}
        onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOver(null)}
        onDrop={drop}
      >
        {!count && <p className="self-center mx-auto text-sm text-muted animate-fade-in">아직 스캔한 책이 없어요</p>}
        {barcodes.map((b, i) => {
          const book = books.get(b)
          const kind = judgement.verdicts.get(b)?.kind ?? 'unknown'
          const bad = kind === 'misordered' || kind === 'otherCell' || kind === 'unknown'
          // 테두리는 책마다 다른 색이라, 옮길 책은 바탕색·이름표·튀어나온 높이로 알린다
          const look =
            kind === 'misordered' ? 'bg-mis-bg' : kind === 'otherCell' ? 'bg-other-bg' : kind === 'unknown' ? 'bg-bad-bg' : kind === 'free' ? 'bg-beige/60' : 'bg-surface shadow-[0_2px_6px_color-mix(in_srgb,var(--shade,#053584)_5%,transparent)]'
          const tag = { misordered: '순서', otherCell: '다른칸', unknown: '미등록' }[kind as string]
          const [cls, ...rest] = (book?.callNumber ?? b).split(' ')
          return (
            <div
              key={b}
              data-quest={`spine-${b}`}
              draggable
              onDragStart={(e) => {
                const many = picked.length > 1 && picked.includes(b)
                e.dataTransfer.setData(many ? DRAG_MANY : DRAG, b)
                setLifted(many)
                if (many) e.dataTransfer.setDragImage(bundle.current!, 12, 12) // 놓을 칸이 가려지지 않게 커서의 오른쪽 아래에 둔다
                e.dataTransfer.effectAllowed = 'move'
              }}
              onClick={(e) => choose(i, e.shiftKey)}
              onDragOver={(e) => {
                if (!e.dataTransfer.types.includes(DRAG)) return
                const r = e.currentTarget.getBoundingClientRect()
                setOver(e.clientX < r.left + r.width / 2 ? i : i + 1)
              }}
              onDragEnd={() => {
                setOver(null)
                setLifted(false)
              }}
              className="animate-spine-in shrink-0 self-stretch flex items-end group relative cursor-grab active:cursor-grabbing select-none"
              style={{ animationDelay: i === count - 1 ? '0ms' : `${Math.min(i, 10) * 20}ms` }}
            >
              {
                // 놓을 자리 표시
              }
              {(over === i || (over === count && i === count - 1)) && (
                <span className={cx('absolute top-2 bottom-0 w-[3px] rounded-full bg-primary animate-fade-in pointer-events-none', over === i ? '-left-[5.5px]' : '-right-[5.5px]')} />
              )}
              <div
                title={`${book?.title ?? b}\n${book?.callNumber ?? '목록에 없는 바코드'}`}
                className={cx('relative w-[62px] min-h-[150px] rounded-[9px] border-[3px] px-[3px] pb-1.5 flex flex-col items-center justify-between gap-1.5 outline-2 outline-offset-2 transition-[transform,translate,scale,opacity,background-color,box-shadow,height,outline-color] duration-500 ease-[var(--ease-spring)]', look, bad && '-translate-y-2.5', picked.includes(b) ? 'outline-primary' : 'outline-transparent', lifted && picked.includes(b) && 'opacity-35 scale-90')}
                style={{ height: `${80 + (hash(b) % 14)}%`, borderColor: spineColor(i) }} // 영역 높이에 맞춰 늘어나고, 책마다 높이를 조금씩 다르게
              >
                {
                  // 이름표는 책 위에 띄워 번호와 제목 자리를 차지하지 않게 한다
                }
                {tag && <span className={cx('absolute -top-[22px] inset-x-0 mx-auto w-fit px-1.5 py-[3px] rounded-[5px] text-white text-[11px] leading-none font-bold whitespace-nowrap animate-pop-in', TONE[kind as ResultKind].solid)}>{tag}</span>}
                <button
                  className="absolute -top-2 -right-2 z-10 w-6 h-6 rounded-full bg-surface text-ink-2 shadow-md ring-1 ring-line grid place-items-center opacity-0 scale-75 group-hover:opacity-100 group-hover:scale-100 focus-visible:opacity-100 hover:text-bad hover:bg-bad-bg transition-[opacity,transform,translate,scale,color,background-color] duration-200"
                  onClick={(e) => {
                    e.stopPropagation()
                    void removeFromCell(i)
                  }}
                  aria-label={`${book?.title ?? b} 이 칸에서 빼기`}
                  title="이 칸에서 빼기"
                >
                  <Icon name="close" className="!text-[14px]" />
                </button>
                <span className="self-stretch -mx-[3px]">
                  {
                    // 위 테두리에 이어 붙인 번호 칸. 흰 숫자가 밝은 색에서도 보이게 테두리보다 어둡게 칠한다
                  }
                  <button
                    className={cx('h-[22px] w-full rounded-t-[5px] mono text-[13px] leading-none font-bold text-white grid place-items-center transition-colors duration-200', picked.includes(b) && 'bg-primary')}
                    style={picked.includes(b) ? undefined : { background: `oklch(from ${spineColor(i)} 0.5 c h)` }}
                    aria-pressed={picked.includes(b)}
                    aria-label={`${book?.title ?? b} 고르기`}
                  >
                    {picked.includes(b) ? <Icon name="check" className="!text-[14px] animate-pop-in" /> : <span className="animate-pop-in">#{i + 1}</span>}
                  </button>
                </span>
                <SpineTitle text={book?.title || b} code={!book?.title} />
                {
                  // 청구기호를 크게: 분류번호 / 저자기호 / 권차
                }
                <span className="mono text-[13px] leading-[1.2] font-bold text-ink text-center break-all">
                  <span className="block">{cls}</span>
                  <span className="block">{rest[0]}</span>
                  {rest[1] && <span className="block text-[11px] font-semibold text-ink-2">{rest.slice(1).join(' ')}</span>}
                </span>
              </div>
            </div>
          )
        })}
      </div>
    </div>
    <div className="px-3"><HScrollBar target={tray} /></div>
    {
      // 여러 권을 끌 때 커서를 따라다니는 책 묶음. 브라우저가 이 모습을 그림으로 떠 쓰므로 화면 밖에 미리 그려 둔다
    }
    {picked.length > 1 && (
      <div ref={bundle} className="fixed top-0 -left-[999px] pointer-events-none">
        <Bundle colors={picked.map((b) => spineColor(barcodes.indexOf(b)))} />
      </div>
    )}
    </div>
  )
}

// 책 배치에서 그 책이 가운데 오게 스크롤한다
function showSpine(barcode: string) {
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
  document.querySelector(`[data-quest="${CSS.escape(`spine-${barcode}`)}"]`)?.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', inline: 'center', block: 'nearest' })
}

// 줄 왼쪽 띠는 책등 테두리와 같은 색이라 어느 책인지 찾을 수 있다. 줄을 누르면 책 배치가 그 책으로 옮겨 간다
function MoveTable({ moves, order, unknown, onAddUnknown, onDone, onDoneAll }: { moves: ReturnType<typeof cellMoves>; order: string[]; unknown: string[]; onAddUnknown: (b: string) => void; onDone: (m: Move) => Promise<unknown>; onDoneAll: () => Promise<unknown> }) {
  const { books, shelves } = useApp()
  const [leaving, setLeaving] = useState(new Map<string, number>()) // 완료를 눌러 밀려나는 줄과 늦게 출발할 시간(ms). 여러 권을 연달아 누를 수 있다
  // 줄이 밀려나는 걸 보여 준 뒤 기록에 반영한다. 일괄 완료면 위에서부터 차례로 밀려난다
  const leave = (list: Move[], save: () => Promise<unknown>) => {
    const delays = list.map((m, i): [string, number] => [m.barcode, Math.min(i, 8) * 50])
    setLeaving((l) => new Map([...l, ...delays]))
    setTimeout(async () => {
      await save()
      setLeaving((l) => new Map([...l].filter(([b]) => !list.some((m) => m.barcode === b))))
    }, 200 + delays.at(-1)![1])
  }
  // 줄이 빠지면 남은 줄이 원래 있던 높이에서 위부터 차례로 올라온다
  const rows = useRef<HTMLOListElement>(null)
  const tops = useRef(new Map<string, number>())
  useLayoutEffect(() => {
    const prev = tops.current
    const items = [...(rows.current?.children ?? [])] as HTMLElement[]
    tops.current = new Map(items.map((el) => [el.dataset.row!, el.offsetTop]))
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    let n = 0
    for (const el of items) {
      const gap = (prev.get(el.dataset.row!) ?? el.offsetTop) - el.offsetTop
      // 올라오는 중에 또 완료해도 튀지 않게 앞 움직임에 더한다
      if (gap) el.animate([{ transform: `translateY(${gap}px)` }, { transform: 'translateY(0)' }], { duration: 320, delay: Math.min(n++, 8) * 45, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'backwards', composite: 'add' })
    }
  }, [moves, unknown.length])
  // 일괄 완료 버튼은 두 권부터 뜬다. 접히는 동안에는 마지막 권수를 그대로 보여 준다
  const bulk = usePresence(moves.length > 1, 240)
  const count = useRef(0)
  if (moves.length > 1) count.current = moves.length
  const bulkButton = bulk.mounted && (
    <div key="bulk" inert={bulk.leaving} className={cx('pt-3 shrink-0', bulk.leaving ? 'animate-grow-out' : 'animate-grow-in')}>
      <button
        className="btn-ghost w-full h-10 px-4 text-sm hover:!bg-ok-bg hover:!text-ok"
        disabled={moves.every((m) => leaving.has(m.barcode))}
        onClick={() => leave(moves, onDoneAll)}
        title="목록의 책을 모두 옮겼으면 눌러 주세요"
      >
        <Icon name="check" className="!text-[18px]" /> {count.current}권 일괄 완료
      </button>
    </div>
  )
  if (!moves.length && !unknown.length)
    return (
      <div className="flex flex-col lg:flex-1 lg:min-h-0">
        <div className="rounded-2xl border border-line py-8 flex flex-col items-center gap-2 text-sm text-ink-2 animate-fade-in lg:flex-1">
          <span className="w-11 h-11 rounded-full bg-ok-bg text-ok grid place-items-center animate-pop-in">
            <Icon name="check" className="!text-[24px]" />
          </span>
          이 칸은 청구기호 순서대로 꽂혀 있어요
        </div>
        {bulkButton}
      </div>
    )
  return (
    <div className="flex flex-col lg:flex-1 lg:min-h-0">
    <ol ref={rows} className="flex flex-col gap-2 overflow-y-auto overflow-x-hidden lg:flex-1 lg:min-h-0 -mr-1 pr-1 stagger">
      {moves.map((m, i) => {
        const book = books.get(m.barcode)!
        const other = m.kind === 'otherCell'
        return (
          <li
            key={m.barcode}
            data-row={m.barcode}
            style={{ ...nth(i), borderLeftColor: spineColor(order.indexOf(m.barcode)), transitionDelay: `${leaving.get(m.barcode) ?? 0}ms` }}
            className={cx('tile relative p-3 flex gap-2.5 border-l-4 transition-[opacity,transform,translate,scale] duration-200 ease-[var(--ease-in)]', leaving.has(m.barcode) && 'opacity-0 translate-x-6')}
          >
            {
              // after로 누르는 영역을 줄 전체로 넓힌다. 완료 버튼은 그 위에 있다
            }
            <button className="min-w-0 flex-1 text-left after:absolute after:inset-0" onClick={() => showSpine(m.barcode)} title="책 배치에서 이 책을 보여 줘요">
              <span className="flex items-center gap-1.5 pr-18">
                <span className={cx('px-1.5 py-0.5 rounded-md text-[11px] font-bold shrink-0', other ? 'bg-other-bg text-other' : 'bg-mis-bg text-mis')}>{other ? '다른 칸' : '순서'}</span>
                <span className="text-[15px] font-bold truncate">{plainTitle(book.title)}</span>
              </span>
              <span className="block mono text-xs text-ink-2 truncate mt-0.5 pr-18">{book.callNumber}</span>
              <span className="block text-sm leading-5 mt-1.5 text-primary"><SpotLines text={moveText(m, books, shelves)} color={nearColor(order, m.after ?? m.before)} /></span>
            </button>
            <button
              data-quest="done"
              className="absolute top-3 right-3 z-10 btn-ghost h-8 px-2.5 text-xs hover:!bg-ok-bg hover:!text-ok"
              disabled={leaving.has(m.barcode)}
              onClick={() => leave([m], () => onDone(m))}
              title="옮겼으면 눌러 주세요. 칸 기록도 옮긴 대로 바뀌어요"
            >
              <Icon name="check" className="!text-[16px]" /> 완료
            </button>
          </li>
        )
      })}
      {unknown.map((b, i) => (
        <li key={b} data-row={b} style={{ ...nth(moves.length + i), borderLeftColor: spineColor(order.indexOf(b)) }} className="tile relative p-3 flex items-center gap-2.5 border-l-4">
          <span className="px-1.5 py-0.5 rounded-md text-[11px] font-bold bg-bad-bg text-bad shrink-0">목록에 없음</span>
          <button className="mono text-sm text-left flex-1 min-w-0 truncate after:absolute after:inset-0" onClick={() => showSpine(b)} title="책 배치에서 이 책을 보여 줘요">
            {b}
          </button>
          <button className="relative z-10 btn-ghost h-8 px-2.5 text-xs" onClick={() => onAddUnknown(b)}>
            추가
          </button>
        </li>
      ))}
    </ol>
    {bulkButton}
    </div>
  )
}

interface MapProps {
  shelfNo: number
  shelfIdx: number
  shelvesCount: number
  view: { shelfId: string; face: Face }
  rows: number
  cols: number
  faces: 1 | 2
  current: CellRef
  pick: CellRef | null
  chosen: string[] // 고른 책들의 책등 색
  cells: Map<string, Cell>
  issues: (c?: Cell) => number
  look: (c?: Cell) => string
  onFace: (f: Face) => void
  onShelf: (d: number) => void
  onShelves: () => void
  onPick: (r: CellRef) => void
  onDropMany: (cellId: string) => void
  onMoveCell: (from: string, to: CellRef) => void
  onEdit: () => void
  onDelete: () => void
  last: boolean // 마지막 서가의 마지막 칸을 스캔 중
  hinting: boolean // 마지막 칸이라고 알리는 중
  lastHint: { mounted: boolean; leaving: boolean }
  onAdd: () => void
}

const CELL = 'flex flex-col items-center justify-center rounded-[9px]'

// 서가 크기에 맞게 그린 칸 그림 (FR-406)
function ShelfMap(p: MapProps) {
  const curId = cellId(p.current)
  const [dropId, setDropId] = useState<string | null>(null) // 책이나 칸을 끌어다 놓을 칸
  const [dragId, setDragId] = useState<string | null>(null) // 끌고 있는 칸
  const [landed, setLanded] = useState<{ id: string; colors: string[] } | null>(null) // 방금 책 묶음을 놓은 칸
  // 같은 서가에서 면만 바뀌면 칸을 왼쪽 열부터 차례로 뒤집고(출발 시각이 여러 개로 갈릴수록 화면이 끊긴다), 서가가 바뀌면 칸이 차례로 나타난다
  const [shown, setShown] = useState({ ...p.view, flip: false })
  if (shown.shelfId !== p.view.shelfId || shown.face !== p.view.face) setShown({ ...p.view, flip: shown.shelfId === p.view.shelfId })
  // 한 칸의 모양과 내용. 뒤집을 때는 이전 면도 같이 그린다
  const tile = (ref: CellRef) => {
    const id = cellId(ref)
    const c = p.cells.get(id)
    const isCur = id === curId
    const bad = p.issues(c)
    const look = isCur ? 'bg-primary text-white shadow-md scale-[1.04] [.themed_&]:outline-2 [.themed_&]:outline-ink' : p.look(c)
    const label = c?.excludeSort ? '제외' : c?.status === 'empty' ? '빈칸' : c?.barcodes.length ? `${c.barcodes.length}권` : isCur ? '스캔 중' : ''
    const body = (
      <>
        {isCur && <span className="absolute inset-0 rounded-[9px] animate-ring pointer-events-none" />}
        <span className="mono text-[11px] leading-tight opacity-80">
          {ref.col}-{ref.row}
        </span>
        <span className="text-[11px] leading-tight font-semibold inline-flex items-center gap-0.5">
          {c?.status === 'done' && !isCur && !bad && <Icon name="check" className="!text-[12px]" />}
          {label}
        </span>
        {
          // 뒤집을 때 배지까지 따로 움직이면 화면이 끊겨서 그때는 끈다
        }
        {bad > 0 && !isCur && (
          <span className={cx('absolute -top-1 -right-1 min-w-4 h-4 px-1 rounded-full text-[10px] font-bold text-white grid place-items-center bg-bad', !shown.flip && 'animate-pop-in')} title={`옮길 책 ${bad}권`}>
            {bad}
          </span>
        )}
      </>
    )
    return { id, isCur, look, label, body }
  }
  return (
    <section className="flex flex-col gap-2.5 lg:flex-1 lg:min-h-0">
      <div className="relative">
      <header className="flex flex-wrap items-center justify-between gap-x-1 xl:gap-x-2 gap-y-1">
        <div className="flex items-center">
          <button className="btn-text w-6 xl:w-7 h-7 !rounded-full" disabled={p.shelfIdx <= 0} onClick={() => p.onShelf(-1)} aria-label="앞 서가">
            <Icon name="chevron_left" />
          </button>
          <div className="text-center">
            {
              // 앞면·뒷면은 옆 전환 버튼에 보이므로 적지 않는다. 같이 적으면 서가 번호가 두 자리일 때 두 줄이 된다
            }
            <h2 key={p.shelfNo} className="font-bold whitespace-nowrap animate-fade-in">
              <button className="rounded-lg px-1 -mx-0.5 underline decoration-dotted decoration-muted decoration-1 underline-offset-4 hover:bg-soft hover:text-primary transition-colors duration-200" aria-haspopup="dialog" title="눌러서 다른 서가로 바로 가기" onClick={p.onShelves}>
                {p.shelfNo}번 서가
              </button>
            </h2>
          </div>
          <button className="btn-text w-6 xl:w-7 h-7 !rounded-full" disabled={p.shelfIdx >= p.shelvesCount - 1} onClick={() => p.onShelf(1)} aria-label="다음 서가">
            <Icon name="chevron_right" />
          </button>
        </div>
        {p.faces === 2 && (
          <button className="btn h-7 px-2.5 text-xs gap-1 bg-soft text-primary hover:bg-soft-2" onClick={() => p.onFace(p.view.face === 'A' ? 'B' : 'A')} aria-label={`${faceName(p.view.face)}, 누르면 ${faceName(p.view.face === 'A' ? 'B' : 'A')}`} title={`${faceName(p.view.face === 'A' ? 'B' : 'A')} 보기`}>
            <span key={p.view.face} className="animate-fade-in">{faceName(p.view.face)}</span>
            <Icon name="swap_horiz" className={cx('!text-[16px] transition-transform duration-500 ease-[var(--ease-out)]', p.view.face === 'B' && 'rotate-180')} />
          </button>
        )}
        <div className="flex items-center ml-auto">
          <button className="btn-text w-6 xl:w-7 h-7 !rounded-full" onClick={p.onEdit} aria-label="서가 설정 (크기, 칸 옮기기, 칸 경계 조정)" title="서가 설정: 크기 · 칸 옮기기 · 칸 경계 조정">
            <Icon name="edit" className="!text-[16px]" />
          </button>
          <button className="btn-text w-6 xl:w-7 h-7 !rounded-full hover:!text-bad hover:!bg-bad-bg" onClick={p.onDelete} aria-label="서가 삭제" title="서가 삭제">
            <Icon name="delete" className="!text-[17px]" />
          </button>
          <button data-quest={p.last ? 'add-shelf' : undefined} className={cx(p.hinting ? 'btn-primary relative' : 'btn-text', 'w-6 xl:w-7 h-7 !rounded-full')} onClick={p.onAdd} aria-label="서가 추가" title="서가 추가">
            {p.hinting && <span className="absolute inset-0 rounded-full animate-ring [animation-duration:1.4s] [animation-iteration-count:3] pointer-events-none" />}
            <Icon name="add" className="!text-[18px]" />
          </button>
        </div>
      </header>

      {
        // Enter로 새 서가가 생기는 것을 모르고 멈추는 일이 많아 + 버튼 아래에 말풍선으로 알린다. 칸 그림이 작아지지 않게 그 위에 겹쳐 띄우고, 가려진 칸도 누를 수 있게 클릭은 통과시킨다
      }
      {p.lastHint.mounted && (
        <p role="note" className={cx('absolute right-0 top-full mt-2 z-20 pointer-events-none shadow-lg rounded-xl bg-primary text-white text-xs font-semibold leading-5 px-3 py-1.5 origin-[calc(100%-14px)_-4px] transition-[scale,opacity] duration-200', p.lastHint.leaving ? 'scale-75 opacity-0' : 'animate-bubble-in')}>
          <span aria-hidden="true" className="absolute -top-1 right-[9px] w-2.5 h-2.5 rotate-45 rounded-[2px] bg-primary" />
          마지막 칸이에요. +나 Enter로 서가를 추가해 주세요.
        </p>
      )}
      </div>

      {
        // 칸이 정사각형에 가깝게: 그림 전체를 칸 수 비율(cols:rows)로 두고, 넓은 화면에서는 남는 상자에 맞게 줄여 가운데 놓는다
      }
      <div className="grid place-items-center lg:flex-1 lg:min-h-[160px] lg:max-h-[420px] lg:[container-type:size]">
      <div key={p.view.shelfId + p.view.face} role="grid" aria-label={`${p.shelfNo}번 서가 ${faceName(p.view.face)} 배치도`} className="grid gap-1.5 w-full lg:w-[min(100cqw,calc(100cqh*var(--ar)))]" style={{ gridTemplateColumns: `repeat(${p.cols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${p.rows}, minmax(0, 1fr))`, aspectRatio: `${p.cols} / ${p.rows}`, '--ar': p.cols / p.rows, '--flip': p.view.face === 'B' ? '180deg' : '-180deg' } as CSSProperties}>
        {Array.from({ length: p.rows * p.cols }, (_, i) => {
          const ref: CellRef = { shelfId: p.view.shelfId, face: p.view.face, row: Math.floor(i / p.cols) + 1, col: (i % p.cols) + 1 }
          const { id, isCur, look, label, body } = tile(ref)
          const isPick = p.pick && cellId(p.pick) === id
          const back = shown.flip && tile({ ...ref, face: ref.face === 'A' ? 'B' : 'A' })
          const delay = { animationDelay: `${(ref.row + ref.col) * 22}ms` }
          return (
            <div key={id} style={{ animationDelay: `${(ref.col - 1) * 40}ms` }} className={cx('relative grid grid-cols-1 grid-rows-1 h-11 lg:h-auto lg:min-h-0', back && 'transform-3d animate-flip-in')}>
              <button
                role="gridcell"
                aria-selected={isCur}
                aria-label={`${ref.col}칸 ${ref.row}단 ${label}`}
                onClick={() => p.onPick(ref)}
                draggable={hasRecord(p.cells.get(id))}
                onDragStart={(e) => {
                  e.dataTransfer.setData(DRAG_CELL, id)
                  e.dataTransfer.effectAllowed = 'move'
                  setDragId(id)
                }}
                onDragEnd={() => setDragId(null)}
                onDragOver={(e) => {
                  if (id === dragId || ![DRAG, DRAG_MANY, DRAG_CELL].some((t) => e.dataTransfer.types.includes(t))) return
                  e.preventDefault()
                  setDropId(id)
                }}
                onDragLeave={() => setDropId(null)}
                onDrop={(e) => {
                  e.preventDefault()
                  setDropId(null)
                  const b = e.dataTransfer.getData(DRAG)
                  const cell = e.dataTransfer.getData(DRAG_CELL)
                  if (b) void moveBook(b, id) // 그 칸에서 청구기호 순서에 맞는 자리로
                  else if (cell) p.onMoveCell(cell, ref)
                  else if (e.dataTransfer.types.includes(DRAG_MANY) && !isCur) {
                    setLanded({ id, colors: p.chosen })
                    p.onDropMany(id)
                  }
                }}
                style={delay}
                className={cx(
                  CELL,
                  'relative transition-[background-color,color,transform,translate,scale,box-shadow] duration-300 ease-[var(--ease-spring)]',
                  back ? 'backface-hidden' : 'animate-pop-in',
                  look,
                  isPick && 'outline-2 outline-offset-2 outline-sky',
                  dropId === id && 'outline-2 outline-offset-2 outline-primary scale-[1.06]',
                  dragId === id && 'opacity-40',
                  dragId && '[&_*]:pointer-events-none', // 칸 안 글자가 대상으로 잡히면 놓기가 끊긴다
                )}
              >
                {body}
              </button>
              {back && (
                <div aria-hidden="true" className={cx(CELL, 'absolute inset-0 rotate-y-180 backface-hidden pointer-events-none [&_*]:!animate-none', back.look)}>
                  {back.body}
                </div>
              )}
              {landed?.id === id && (
                <div className="absolute inset-0 z-10 grid place-items-center pointer-events-none">
                  <div className="animate-land" onAnimationEnd={() => setLanded(null)}>
                    <Bundle colors={landed.colors} />
                  </div>
                </div>
              )}
            </div>
          )
        })}
      </div>
      </div>

      <div className="flex items-center gap-x-2 text-[11px] text-ink-2 whitespace-nowrap overflow-hidden">
        {[
          ['bg-cell-ok', '완료'],
          ['bg-surface border border-line', '스캔 전'],
          ['bg-cell-mis', '순서'],
          ['bg-cell-other', '다른 칸'],
          ['bg-cell-bad', '미등록'],
          ['bg-cell-empty', '빈칸'],
        ].map(([c, l]) => (
          <span key={l} className="inline-flex items-center gap-1 shrink-0">
            <span className={cx('w-2.5 h-2.5 rounded-sm', c)} />
            {l}
          </span>
        ))}
      </div>
    </section>
  )
}

// 전체에서 스크롤 막대를 숨겼으므로, 책이 넘칠 때 쓰는 가로 막대. 끌기·누르기·세로 휠로 좌우 이동
function HScrollBar({ target }: { target: RefObject<HTMLDivElement | null> }) {
  const track = useRef<HTMLDivElement>(null)
  const [bar, setBar] = useState({ w: 1, x: 0 }) // 보이는 폭과 왼쪽 위치, 전체 대비 비율
  const drag = useRef<{ x: number; left: number } | null>(null)
  useEffect(() => {
    const el = target.current
    if (!el) return
    const sync = () => setBar({ w: Math.min(1, el.clientWidth / el.scrollWidth), x: el.scrollLeft / el.scrollWidth })
    const wheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || el.scrollWidth <= el.clientWidth) return
      e.preventDefault()
      el.scrollLeft += e.deltaY
    }
    const ro = new ResizeObserver(sync)
    ro.observe(el)
    if (el.firstElementChild) ro.observe(el.firstElementChild)
    el.addEventListener('scroll', sync, { passive: true })
    el.addEventListener('wheel', wheel, { passive: false })
    sync()
    return () => {
      ro.disconnect()
      el.removeEventListener('scroll', sync)
      el.removeEventListener('wheel', wheel)
    }
  }, [target])
  const ratio = () => (target.current?.scrollWidth ?? 0) / (track.current?.clientWidth || 1)
  return (
    <div
      ref={track}
      className={cx('group relative h-3.5 mt-3 rounded-full bg-line-2/70 cursor-pointer transition-opacity duration-200 shrink-0', bar.w >= 1 && 'opacity-0 pointer-events-none')}
      onPointerDown={(e) => {
        const el = target.current
        const r = track.current?.getBoundingClientRect()
        if (!el || !r || e.target !== e.currentTarget) return
        el.scrollTo({ left: ((e.clientX - r.left) / r.width) * el.scrollWidth - el.clientWidth / 2, behavior: 'smooth' })
      }}
      aria-hidden
    >
      <div
        className="absolute inset-y-0 rounded-full bg-primary/60 group-hover:bg-primary/80 active:bg-primary cursor-grab active:cursor-grabbing transition-colors duration-200"
        style={{ left: `${bar.x * 100}%`, width: `${bar.w * 100}%` }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = { x: e.clientX, left: target.current?.scrollLeft ?? 0 }
        }}
        onPointerMove={(e) => {
          if (drag.current && target.current) target.current.scrollLeft = drag.current.left + (e.clientX - drag.current.x) * ratio()
        }}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
      />
    </div>
  )
}
