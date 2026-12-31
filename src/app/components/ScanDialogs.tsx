import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Icon, Modal, Segmented, cx, nth, toast } from '../../shared/ui'
import { useApp, addManualBook, announce, scan, adjustBoundary, undoAdjustment, updateShelf, fixRowScan, moveCells, addShelfTo, loadRooms, saveSettings } from '../store'
import { composeCallNumber } from '../../core/callnumber/parse'
import { normalize } from '../../core/input/hangul2eng'
import { cellId, cellSequence, describeCell, faceName, faceSequence, hasRecord, nextCell, parseCellId, planMove } from '../../core/layout/traverse'
import { cellProblem, type Problem } from '../../core/judge/cell'
import type { Judgement } from '../../core/judge/neighbors'
import { db } from '../../db/schema'
import type { Adjustment, Cell, CellRef, Face, Shelf } from '../../core/types'
import type { RoomData } from '../../core/export/report'

const NO_CALL = { prefix: '', classNo: '', author: '', year: '', volume: '', copy: '' }
// 책 라벨에 적힌 순서. drop에 걸리는 글자는 입력에서 뺀다
const CALL_FIELDS: { id: keyof typeof NO_CALL; label: string; hint: string; drop?: RegExp }[] = [
  { id: 'prefix', label: '별치기호', hint: '예: R', drop: /\d/g },
  { id: 'classNo', label: '분류번호', hint: '예: 813.7' },
  { id: 'author', label: '저자기호', hint: '예: ㄱ462ㅅ' },
  { id: 'year', label: '연도', hint: '예: 2020', drop: /\D/g },
  { id: 'volume', label: '권차·부록', hint: '예: 3, 상, 부록' },
  { id: 'copy', label: '복본', hint: '예: 2', drop: /\D/g },
]

// 목록에 없는 책 등록 (FR-108, FR-109). barcode가 있으면 이미 칸에 들어간 미등록 바코드다.
export function AddBookDialog({ open, barcode, onClose }: { open: boolean; barcode: string | null; onClose: () => void }) {
  const [code, setCode] = useState('')
  const [parts, setParts] = useState(NO_CALL)
  const [title, setTitle] = useState('')
  useEffect(() => {
    if (open) {
      setCode(barcode ?? '')
      setParts(NO_CALL)
      setTitle('')
    }
  }, [open, barcode])
  const call = composeCallNumber(parts)
  const problem = !/^\d+([.,]\d*)?$/.test(parts.classNo.trim()) ? '분류번호를 숫자로 적어 주세요 (예: 813.7)' : parts.year && parts.year.length !== 4 ? '연도를 네 자리로 적어 주세요 (예: 2020)' : null
  const books = useApp((s) => s.books)
  const exists = !barcode && books.has(normalize(code))

  async function save() {
    try {
      const book = await addManualBook({ barcode: code, callNumber: call, title })
      if (!barcode) await scan(book.barcode) // 지금 칸에 꽂혀 있는 책으로 추가
      else if (useApp.getState().page === 'scan') announce(book.barcode) // 이미 칸에 있으니 판정만 다시. 결과 확인하기에서는 다른 칸 책일 수 있어 알리지 않는다
      toast(`'${book.title}'을(를) 직접 추가했어요`, 'ok')
      onClose()
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'bad')
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={barcode ? '목록에 없는 책 추가' : '새 책 등록'}
      icon="library_add"
      footer={
        <>
          <button className="btn-text h-10 px-4 text-sm" onClick={onClose}>
            {barcode ? '추가하지 않고 닫기' : '닫기'}
          </button>
          <button className="btn-primary h-10 px-5 text-sm" disabled={!!problem || !title.trim() || exists} onClick={save}>
            추가하고 판정하기
          </button>
        </>
      }
    >
      <form
        className="flex flex-col gap-3 stagger"
        onSubmit={(e) => {
          e.preventDefault()
          if (!problem && title.trim() && !exists) void save()
        }}
      >
        <label className="flex flex-col gap-1" style={nth(0)}>
          <span className="label">바코드</span>
          <input className="field mono" value={code} disabled={!!barcode} placeholder="비워 두면 TMP-0001처럼 임시 번호를 붙여요" onChange={(e) => setCode(e.target.value)} />
          {exists && <span className="text-xs text-bad">이미 목록에 있는 바코드예요</span>}
        </label>
        <fieldset className="flex flex-col gap-1" style={nth(1)}>
          <legend className="sr-only">청구기호</legend>
          <div className="grid grid-cols-3 gap-2.5">
            {CALL_FIELDS.map((f) => (
              <label key={f.id} className="flex flex-col gap-1">
                <span className="label">{f.label}</span>
                <input
                  className="field mono"
                  autoFocus={f.id === 'classNo'}
                  placeholder={f.hint}
                  value={parts[f.id]}
                  onChange={(e) => setParts({ ...parts, [f.id]: f.drop ? e.target.value.replace(f.drop, '') : e.target.value })}
                />
              </label>
            ))}
          </div>
          <span className={cx('text-xs min-h-4 transition-colors', parts === NO_CALL ? 'text-muted' : problem ? 'text-bad' : 'text-ok')}>
            {parts === NO_CALL ? '책 라벨에 없는 칸은 비워 두세요' : (problem ?? `청구기호 ${call}`)}
          </span>
        </fieldset>
        <label className="flex flex-col gap-1" style={nth(2)}>
          <span className="label">서명</span>
          <input className="field" value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <button hidden />
      </form>
    </Modal>
  )
}

// 바코드가 훼손된 책을 서명·청구기호로 찾아 지금 칸에 넣는다 (FR-410)
export function SearchDialog({ open, onClose, onNew }: { open: boolean; onClose: () => void; onNew: () => void }) {
  const books = useApp((s) => s.books)
  const [q, setQ] = useState('')
  useEffect(() => void (open && setQ('')), [open])
  const hits = useMemo(() => {
    const t = q.trim().toLowerCase()
    if (t.length < 2) return []
    const out = []
    for (const b of books.values()) {
      if (b.title.toLowerCase().includes(t) || b.callNumber.toLowerCase().includes(t) || b.barcode.toLowerCase().includes(t)) out.push(b)
      if (out.length >= 50) break
    }
    return out
  }, [q, books])

  return (
    <Modal open={open} onClose={onClose} title="책 검색해서 추가" icon="search" wide>
      <input className="field h-11 text-base" autoFocus placeholder="서명, 청구기호, 바코드 두 글자 이상" value={q} onChange={(e) => setQ(e.target.value)} />
      <ul className="mt-3 flex flex-col divide-y divide-line max-h-[50vh] overflow-y-auto stagger">
        {hits.map((b, i) => (
          <li key={b.barcode} style={nth(Math.min(i, 12))}>
            <button
              className="w-full text-left px-3 py-2.5 rounded-xl hover:bg-tile flex items-center gap-3 transition-colors"
              onClick={async () => {
                onClose()
                await scan(b.barcode)
              }}
            >
              <span className="flex-1 min-w-0">
                <span className="block font-semibold truncate">{b.title}</span>
                <span className="block mono text-xs text-ink-2">{b.callNumber}</span>
              </span>
              <span className="mono text-xs text-muted">{b.barcode}</span>
              <Icon name="add_circle" className="text-primary" />
            </button>
          </li>
        ))}
      </ul>
      {q.trim().length >= 2 && !hits.length && <p className="text-sm text-ink-2 py-6 text-center animate-fade-in">일치하는 책이 없어요.</p>}
      <button
        className="btn-text h-10 px-3 text-sm mt-2"
        onClick={() => {
          onClose()
          onNew()
        }}
      >
        <Icon name="library_add" className="!text-[16px]" />
        목록에 없는 책 새로 등록 (F7)
      </button>
    </Modal>
  )
}

// 칸 경계 조정 (FR-507)
export function BoundaryDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const s = useApp()
  const [n, setN] = useState(1)
  const [history, setHistory] = useState<Adjustment[]>([])
  const load = async () => {
    if (s.roomId) setHistory(await db.adjustments.where('roomId').equals(s.roomId).reverse().sortBy('at'))
  }
  useEffect(() => {
    if (open) void load()
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!s.current) return null
  const here = s.cells.get(cellId(s.current))?.barcodes ?? []
  const nextRef = nextCell(s.current, s.shelves)
  const there = nextRef ? (s.cells.get(cellId(nextRef))?.barcodes ?? []) : []
  const title = (b: string) => s.books.get(b)?.title ?? b

  const run = async (toNext: boolean) => {
    await adjustBoundary(n, toNext)
    void load()
  }

  return (
    <Modal open={open} onClose={onClose} title="칸 경계 조정" icon="move_down" wide>
      <div className="grid grid-cols-2 gap-3">
        <Edge label={`이 칸 · ${describeCell(s.current, s.shelves)}`} items={here.slice(-4).map(title)} highlight={here.length >= n ? n : 0} end />
        <Edge label={nextRef ? `다음 칸 · ${describeCell(nextRef, s.shelves)}` : '다음 칸이 없어요'} items={there.slice(0, 4).map(title)} highlight={there.length >= n ? n : 0} />
      </div>
      <div className="flex flex-wrap items-center gap-2 mt-4">
        <label className="flex items-center gap-2 text-sm font-semibold">
          옮길 권수
          <input className="field w-20 mono" type="number" min={1} value={n} onChange={(e) => setN(Math.max(1, Number(e.target.value)))} />
        </label>
        <button className="btn-primary h-10 px-4 text-sm ml-auto" disabled={!nextRef || here.length < n} onClick={() => run(true)}>
          이 칸 마지막 {n}권 → 다음 칸
        </button>
        <button className="btn-ghost h-10 px-4 text-sm" disabled={!nextRef || there.length < n} onClick={() => run(false)}>
          다음 칸 첫 {n}권 → 이 칸
        </button>
      </div>
      {history.length > 0 && (
        <section className="mt-5">
          <h3 className="label mb-2">조정 기록 (내보내기에 함께 들어가요)</h3>
          <ul className="flex flex-col gap-1.5 stagger">
            {history.map((a, i) => (
              <li key={a.id} style={nth(i)} className="tile px-3 py-2 flex items-center gap-2 text-sm">
                <span className="flex-1">
                  {describeCell(parseCellId(a.fromCellId), s.shelves)} → {describeCell(parseCellId(a.toCellId), s.shelves)} · {a.barcodes.length}권
                  <span className="text-xs text-muted ml-2">{new Date(a.at).toLocaleString()}</span>
                </span>
                <button className="btn-text h-8 px-2.5 text-xs" onClick={() => undoAdjustment(a).then(load)}>
                  되돌리기
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Modal>
  )
}

function Edge({ label, items, highlight, end }: { label: string; items: string[]; highlight: number; end?: boolean }) {
  return (
    <div className="tile p-3">
      <div className="label mb-2 truncate">{label}</div>
      <ol className="flex flex-col gap-1 text-sm">
        {items.length ? (
          items.map((t, i) => {
            const on = end ? i >= items.length - highlight : i < highlight
            return (
              <li key={i} className={cx('px-2 py-1 rounded-lg truncate transition-colors duration-300', on ? 'bg-primary text-white' : 'bg-surface')}>
                {t}
              </li>
            )
          })
        ) : (
          <li className="text-muted">아직 스캔한 책이 없어요</li>
        )}
      </ol>
    </div>
  )
}

const PROBLEM_LOOK: Record<Problem, string> = { otherCell: 'cell-other', misordered: 'cell-mis', unknown: 'cell-bad' }
// 칸 그림의 색. 스캔 화면과 칸 내용 옮기기가 같이 쓴다. 판정이 없는 자료실의 칸은 스캔했는지만 보여 준다
export function cellLook(c: Cell | undefined, verdicts?: Judgement['verdicts']) {
  if (c?.excludeSort || c?.status === 'empty') return 'cell-empty'
  const problem = verdicts && cellProblem(c, verdicts)
  if (problem) return PROBLEM_LOOK[problem]
  if (c?.status === 'done') return 'cell-ok'
  return c?.barcodes.length ? 'bg-surface border border-dashed border-primary/50 text-ink' : 'bg-surface border border-line text-muted hover:bg-tile'
}

// 서가 한 면을 칸 색만으로 작게 그린 그림.
export function FaceCells({ shelf, face }: { shelf: Shelf; face: Face }) {
  const { cells, current, judgement } = useApp()
  const curId = current && cellId(current)
  return (
    <span aria-hidden="true" className="w-full grid gap-[2px]" style={{ gridTemplateColumns: `repeat(${shelf.cols}, minmax(0, 1fr))` }}>
      {Array.from({ length: shelf.rows * shelf.cols }, (_, i) => {
        const id = cellId({ shelfId: shelf.id, face, row: Math.floor(i / shelf.cols) + 1, col: (i % shelf.cols) + 1 })
        return <span key={id} className={cx('aspect-square rounded-[3px]', id === curId ? 'bg-primary' : cellLook(cells.get(id), judgement.verdicts))} />
      })}
    </span>
  )
}

// 모든 서가의 면을 작게 그려 놓고, 누른 면으로 바로 넘어간다 (FR-406)
export function ShelfPickerDialog({ open, view, onClose, onPick }: { open: boolean; view: { shelfId: string; face: Face } | null; onClose: () => void; onPick: (view: { shelfId: string; face: Face }) => void }) {
  const { shelves, cells } = useApp()
  return (
    <Modal open={open} onClose={onClose} title="서가 고르기" icon="shelves" wide>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-3">
        {[...shelves].sort((a, b) => a.no - b.no).map((s) => (
          <section key={s.id} className="tile p-3 flex flex-col gap-2">
            <h3 className="text-sm font-bold">{s.no}번 서가</h3>
            <div className="grid grid-cols-2 gap-2">
              {faceSequence([s]).map(({ face }) => {
                const on = view?.shelfId === s.id && view.face === face
                const refs = Array.from({ length: s.rows * s.cols }, (_, i): CellRef => ({ shelfId: s.id, face, row: Math.floor(i / s.cols) + 1, col: (i % s.cols) + 1 }))
                const done = refs.filter((r) => ['done', 'empty'].includes(cells.get(cellId(r))?.status ?? '')).length
                return (
                  <button
                    key={face}
                    autoFocus={on} // 서가가 많아도 보던 면이 보이는 곳까지 스크롤된다
                    aria-current={on || undefined}
                    aria-label={`${s.no}번 서가 ${faceName(face)}, ${refs.length}칸 중 ${done}칸 스캔`}
                    onClick={() => onPick({ shelfId: s.id, face })}
                    className={cx('rounded-xl p-2 flex flex-col gap-1.5 bg-surface ring-1 transition-shadow duration-200', on ? 'ring-2 ring-primary' : 'ring-line hover:ring-2 hover:ring-primary/50')}
                  >
                    <span className="flex justify-between text-xs">
                      <b className={cx(on && 'text-primary')}>{faceName(face)}</b>
                      <span className="mono text-ink-2">{done}/{refs.length}</span>
                    </span>
                    <FaceCells shelf={s} face={face} />
                  </button>
                )
              })}
            </div>
          </section>
        ))}
      </div>
    </Modal>
  )
}

type Side = { room: string; face: number } // 고른 자료실과 그 자료실에서 몇 번째 면인지

// 여러 칸의 기록을 통째로 다른 칸에 옮긴다. 면이나 자료실을 잘못 골라 스캔했을 때 쓴다 (FR-416).
// 칸은 자료실 전체를 스캔하는 순서로 매긴 번호로 다룬다. 그래서 면을 바꿔 끝 칸을 고르면 여러 면을 한 번에 옮길 수 있다
export function MoveCellsDialog({ open, view, onClose }: { open: boolean; view: { shelfId: string; face: Face } | null; onClose: () => void }) {
  const { rooms, roomId, shelves, cells: here, judgement } = useApp()
  const [others, setOthers] = useState<Pick<RoomData, 'room' | 'shelves' | 'cells'>[]>([]) // 열어 두지 않은 자료실. 창을 열 때 읽어 온다
  const layouts = useMemo(() => {
    const layout = (own: Shelf[]) => {
      const slots = cellSequence(own)
      return { shelves: own, slots, faces: faceSequence(own).map((f) => ({ ...f, start: slots.findIndex((r) => r.shelfId === f.shelf.id && r.face === f.face) })) }
    }
    return new Map([[roomId, layout(shelves)], ...others.map((d) => [d.room.id, layout(d.shelves)] as const)])
  }, [roomId, shelves, others])
  const cells = useMemo(() => new Map([...here, ...others.flatMap((d) => d.cells.map((c) => [c.id, c] as const))]), [here, others])
  const [src, setSrc] = useState<Side>({ room: '', face: 0 })
  const [dst, setDst] = useState<Side>({ room: '', face: 0 })
  const [[first, last], setRange] = useState([0, 0])
  const [picking, setPicking] = useState(false) // 첫 칸을 누르고 끝 칸을 기다리는 중
  const [start, setStart] = useState(0) // 받을 첫 칸
  const dragFrom = useRef(0) // 끌어서 고를 때 처음 누른 칸
  const [mode, setMode] = useState<'swap' | 'over'>('swap')
  // 그 면에서 기록이 있는 칸의 번호
  const usedIn = ({ room, face }: Side) => {
    const { slots, faces } = layouts.get(room)!
    const f = faces[face]
    return slots.flatMap((r, k) => (f && r.shelfId === f.shelf.id && r.face === f.face && hasRecord(cells.get(cellId(r))) ? k : []))
  }

  // 보던 면에서 스캔한 칸을 모두 고르고 같은 서가의 반대 면 같은 자리로 보내게 해 둔다. 보던 면이 비어 있으면 반대 면에서 가져온다
  useEffect(() => {
    if (!open || !view || !roomId) return
    setOthers([])
    if (rooms.length > 1) void loadRooms().then((data) => setOthers(data.filter((d) => d.room.id !== roomId)))
    const { faces } = layouts.get(roomId)!
    const used = (face: number) => usedIn({ room: roomId, face })
    const here = faces.findIndex((f) => f.shelf.id === view.shelfId && f.face === view.face)
    const other = faces.findIndex((f) => f.shelf.id === view.shelfId && f.face !== view.face)
    const from = !used(here).length && used(other).length ? other : here
    const to = from === here ? (other >= 0 ? other : (here + 1) % faces.length) : here
    const list = used(from).length ? used(from) : [faces[from].start]
    setSrc({ room: roomId, face: from })
    setDst({ room: roomId, face: to })
    setRange([list[0], list.at(-1)!])
    setStart(faces[to].start + (other >= 0 ? list[0] - faces[from].start : 0))
    setPicking(false)
    setMode('swap')
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const a = layouts.get(src.room)
  const b = layouts.get(dst.room)
  const from = a?.slots.slice(first, last + 1) ?? []
  if (!a?.faces[src.face] || !b || !from.length) return null // 창을 닫은 사이 서가를 지우면 고른 칸이 없을 수 있다
  const to = b.slots.slice(start, start + from.length)

  // 옮길 자료실을 바꾸면 기록이 있는 첫 면을 골라 둔다
  const pickSource = (room: string) => {
    const { faces } = layouts.get(room)!
    const face = Math.max(0, faces.findIndex((_, i) => usedIn({ room, face: i }).length))
    const list = usedIn({ room, face })
    setSrc({ room, face })
    setRange(list.length ? [list[0], list.at(-1)!] : [faces[face].start, faces[face].start])
    setPicking(false)
  }
  const pickTarget = (room: string) => {
    setDst({ room, face: 0 })
    setStart(0)
  }
  const fits = to.length === from.length
  const count = (list: { shelfId: string; face: Face; row: number; col: number }[]) => list.reduce((n, r) => n + (cells.get(cellId(r))?.barcodes.length ?? 0), 0)
  // 받을 칸에 이미 있어 자리를 내줘야 하는 기록
  const source = new Set(from.map(cellId))
  const plan = fits ? planMove(cells, from, to, mode === 'swap') : new Map<string, string | null>()
  const pushed = [...plan.keys()].filter((id) => !source.has(id) && hasRecord(cells.get(id))).map(parseCellId)
  const pushedText = `받을 칸에 이미 있는 ${pushed.length}칸 ${count(pushed).toLocaleString()}권`
  const ready = fits && (src.room !== dst.room || start !== first) && from.some((r) => hasRecord(cells.get(cellId(r))))
  const clash = pushed.length > 0 || mode === 'over' // 덮어쓰기를 고른 뒤 겹치는 칸이 없어져도 고르는 단추가 사라지지 않게

  const textOf = (c?: Cell) => (c?.barcodes.length ? `${c.barcodes.length}권` : c?.status === 'empty' ? '빈칸' : '')
  // 고른 칸의 처음과 끝. 같은 면이면 끝 칸은 자리만 적는다
  const span = (list: CellRef[], own: Shelf[]) => {
    const [p, q] = [list[0], list.at(-1)!]
    if (list.length < 2) return p ? describeCell(p, own) : ''
    return `${describeCell(p, own)} ~ ${p.shelfId === q.shelfId && p.face === q.face ? `${q.col}칸 ${q.row}단` : describeCell(q, own)}`
  }

  // pick은 고른 칸이면 옮기는 순서(n)와 그 자리에 그릴 칸을 돌려준다. 받을 칸에는 옮겨 올 칸을 그대로 그린다. taken은 받을 칸에 이미 기록이 있는지
  const grid = (label: string, side: Side, setRoom: (room: string) => void, setFace: (face: number) => void, pick: (k: number) => { n: number; cell?: Cell; taken?: boolean } | null, onPick: (k: number) => void, note: ReactNode, onDrag?: (k: number) => void) => {
    const { shelves, slots, faces } = layouts.get(side.room)!
    const f = faces[side.face]
    return (
      <section className="tile p-3 flex flex-col gap-2.5 min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-bold shrink-0">{label}</span>
          {rooms.length > 1 && (
            <select className="field !h-9 flex-1 min-w-0" aria-label={`${label}이 있는 자료실`} value={side.room} onChange={(e) => setRoom(e.target.value)}>
              {rooms.filter((r) => layouts.has(r.id)).map((r) => (
                // 서가가 없는 자료실에서는 가져올 칸이 없다
                <option key={r.id} value={r.id} disabled={side === src && !layouts.get(r.id)!.faces.length}>
                  {r.name}
                </option>
              ))}
            </select>
          )}
          {f && (
            <select className={cx('field !h-9 min-w-0', rooms.length > 1 ? 'basis-full' : 'flex-1')} aria-label={`${label}이 있는 면`} value={side.face} onChange={(e) => setFace(Number(e.target.value))}>
              {faces.map((x, i) => (
                <option key={i} value={i}>
                  {x.shelf.no}번 서가 {faceName(x.face)}
                </option>
              ))}
            </select>
          )}
        </div>
        {f && (
          <div role="grid" aria-label={`${label} 고르기`} className="grid gap-1 select-none text-[11px]" style={{ gridTemplateColumns: `auto repeat(${f.shelf.cols}, minmax(0, 1fr))` }}>
            <span />
            {Array.from({ length: f.shelf.cols }, (_, i) => (
              <span key={i} aria-hidden="true" className="text-center text-ink-2">{i + 1}칸</span>
            ))}
            {Array.from({ length: f.shelf.rows * f.shelf.cols }, (_, i) => {
              const k = f.start + (i % f.shelf.cols) * f.shelf.rows + Math.floor(i / f.shelf.cols) // 그림은 가로로, 번호는 세로로 이어진다
              const c = cells.get(cellId(slots[k]))
              const on = pick(k)
              const show = on ? on.cell : c
              return (
                <Fragment key={k}>
                  {i % f.shelf.cols === 0 && <span aria-hidden="true" className="self-center pr-0.5 text-ink-2">{i / f.shelf.cols + 1}단</span>}
                  <button
                    role="gridcell"
                    aria-selected={!!on}
                    aria-label={`${describeCell(slots[k], shelves)} ${c?.barcodes.length ?? 0}권`}
                    onClick={() => onPick(k)}
                    onPointerDown={() => (dragFrom.current = k)}
                    onPointerEnter={(e) => e.buttons === 1 && onDrag?.(k)}
                    className={cx('relative h-10 rounded-lg font-semibold', cellLook(show, show?.roomId === roomId ? judgement.verdicts : undefined), on ? 'outline-2 -outline-offset-2 outline-primary' : hasRecord(c) && 'opacity-45 hover:opacity-100', on && side === dst && 'outline-dashed')}
                  >
                    {on && <span className="absolute top-0 left-0 min-w-4 h-4 px-1 rounded-tl-lg rounded-br-lg bg-primary text-white text-[10px] leading-4">{on.n}</span>}
                    {on?.taken && <Icon name={mode === 'swap' ? 'swap_horiz' : 'delete'} className="absolute top-0.5 right-0.5 !text-[13px]" />}
                    <span className={cx(on && 'relative top-1')}>{textOf(show)}</span>
                  </button>
                </Fragment>
              )
            })}
          </div>
        )}
        <p className="text-xs text-center text-ink-2">{note}</p>
      </section>
    )
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="칸 내용 옮기기"
      icon="drive_file_move"
      wide
      footer={
        <button
          className="btn-primary h-10 px-5 text-sm"
          disabled={!ready}
          onClick={async () => {
            if (await moveCells(from, to, mode === 'swap')) onClose()
          }}
        >
          {from.length}칸 {count(from).toLocaleString()}권 옮기기
        </button>
      }
    >
      <p className="text-sm text-ink-2 mb-3">옮길 칸을 끌어서 고르고, 받을 첫 칸을 눌러 주세요. 같은 번호 자리로 옮겨져요.</p>
      <div className="grid items-center gap-2 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
        {grid(
          '옮길 칸',
          src,
          pickSource,
          (face) => setSrc({ ...src, face }),
          (k) => (k >= first && k <= last ? { n: k - first + 1, cell: cells.get(cellId(a.slots[k])) } : null),
          (k) => {
            setRange(picking ? [Math.min(first, k), Math.max(first, k)] : [k, k])
            setPicking(!picking)
          },
          picking ? <b className="text-primary">여러 칸이면 끝 칸도 눌러 주세요</b> : span(from, a.shelves),
          (k) => {
            setRange([Math.min(dragFrom.current, k), Math.max(dragFrom.current, k)])
            setPicking(false)
          },
        )}
        <Icon name="arrow_forward" className="justify-self-center text-primary !text-[28px] rotate-90 sm:rotate-0" />
        {grid(
          '받을 칸',
          dst,
          pickTarget,
          (face) => setDst({ ...dst, face }),
          (k) => {
            const cell = from[k - start]
            if (!cell || (fits && !plan.has(cellId(cell)))) return null // 덮어쓸 때 기록이 없는 칸은 옮기지 않는다
            return { n: k - start + 1, cell: cells.get(cellId(cell)), taken: pushed.some((r) => cellId(r) === cellId(b.slots[k])) }
          },
          setStart,
          span(to, b.shelves),
        )}
      </div>
      {!fits && dst.room === roomId && <p className="text-sm text-bad mt-2">받을 칸이 모자라요. 더 앞 칸을 고르거나 서가를 추가해 주세요.</p>}
      {!fits && dst.room !== roomId && (
        <div className="flex items-center gap-3 mt-2">
          <p className="text-sm text-bad flex-1">{b.slots.length ? `받을 칸이 ${from.length - to.length}칸 모자라요.` : '이 자료실에는 아직 서가가 없어요.'} 서가를 추가하면 끝에 이어져요.</p>
          <button
            className="btn-ghost h-9 px-3 text-xs"
            onClick={async () => {
              const shelf = await addShelfTo(dst.room)
              setOthers((list) => list.map((d) => (d.room.id === dst.room ? { ...d, shelves: [...d.shelves, shelf] } : d)))
            }}
          >
            <Icon name="add" className="!text-[16px]" /> 서가 추가
          </button>
        </div>
      )}
      {fits && clash && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 mt-3">
          <Segmented value={mode} onChange={setMode} options={[{ value: 'swap', label: '서로 바꾸기' }, { value: 'over', label: '덮어쓰기' }]} />
          <span className={cx('text-sm flex-1 min-w-52', mode === 'over' && pushed.length ? 'text-bad' : 'text-ink-2')}>
            {!pushed.length ? '받을 칸에 지워질 기록이 없어요.' : mode === 'swap' ? `${pushedText}은 옮기고 비는 칸으로 보내요.` : `${pushedText}의 기록은 지워져요. Ctrl+Z로 되돌릴 수 있어요.`}
          </span>
        </div>
      )}
    </Modal>
  )
}

// 서가 크기 고치기 (FR-413). 칸 경계 조정과 칸 내용 옮기기도 여기서 연다
export function ShelfDialog({ open, shelf, onClose, onBoundary, onMove }: { open: boolean; shelf: Shelf | undefined; onClose: () => void; onBoundary: () => void; onMove: () => void }) {
  const [draft, setDraft] = useState(shelf)
  const [forNext, setForNext] = useState(false) // 앞으로 추가할 서가도 이 크기로 만든다 (FR-412)
  const only = useApp((s) => s.shelves.length === 1)
  useEffect(() => {
    if (!open) return
    setDraft(shelf)
    setForNext(only) // 첫 서가의 크기를 고치면 나머지 서가도 대개 같은 크기다
  }, [open, shelf])
  if (!draft) return null
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`${draft.no}번 서가 설정`}
      icon="grid_on"
      footer={
        <button
          className="btn-primary h-10 px-5 text-sm"
          onClick={async () => {
            try {
              await updateShelf(draft)
              if (forNext) await saveSettings({ defaultShelfSize: { rows: draft.rows, cols: draft.cols } })
              toast('서가를 고쳤어요', 'ok')
              onClose()
            } catch (e) {
              toast(e instanceof Error ? e.message : String(e), 'bad')
            }
          }}
        >
          저장
        </button>
      }
    >
      <div className="grid grid-cols-3 gap-2.5">
        {(
          [
            ['서가 번호', 'no'],
            ['단 수', 'rows'],
            ['칸 수', 'cols'],
          ] as const
        ).map(([label, k]) => (
          <label key={k} className="flex flex-col gap-1">
            <span className="label">{label}</span>
            <input className="field mono" type="number" min={1} max={k === 'no' ? 999 : 20} value={draft[k]} onChange={(e) => setDraft({ ...draft, [k]: Math.max(1, Number(e.target.value)) })} />
          </label>
        ))}
      </div>
      <label className="flex items-center gap-2 mt-3 text-sm font-semibold">
        <input type="checkbox" className="w-4 h-4 accent-primary" checked={draft.faces === 2} onChange={(e) => setDraft({ ...draft, faces: e.target.checked ? 2 : 1 })} />
        양면 서가 (앞면·뒷면)
      </label>
      <label className="flex items-center gap-2 mt-2 text-sm font-semibold">
        <input type="checkbox" className="w-4 h-4 accent-primary" checked={forNext} onChange={(e) => setForNext(e.target.checked)} />
        앞으로 추가할 서가도 {draft.rows}단 × {draft.cols}칸으로 만들기
      </label>
      <p className="text-xs text-ink-2 mt-3">크기를 줄여도 스캔한 칸은 지우지 않아요.</p>
      <div className="tile mt-4 p-3.5 flex items-center gap-3">
        <div className="flex-1">
          <p className="text-sm font-bold">가로로 스캔했나요?</p>
          <p className="text-xs text-ink-2 mt-0.5">{draft === shelf ? '왼쪽에서 오른쪽으로 스캔한 면을 고르면, 스캔한 순서대로 칸을 다시 놓아요.' : '서가 크기를 먼저 저장해 주세요.'}</p>
        </div>
        {(draft.faces === 2 ? (['A', 'B'] as const) : (['A'] as const)).map((face) => (
          <button
            key={face}
            className="btn-ghost h-9 px-3 text-xs"
            disabled={draft !== shelf}
            onClick={async () => {
              await fixRowScan(draft.id, face)
              onClose()
            }}
          >
            {faceName(face)}
          </button>
        ))}
      </div>
      <div className="tile mt-2.5 p-3.5 flex items-center gap-3">
        <div className="flex-1">
          <p className="text-sm font-bold">다른 칸에 스캔했나요?</p>
          <p className="text-xs text-ink-2 mt-0.5">{draft === shelf ? '면이나 자료실을 잘못 골라 스캔했다면 여러 칸의 내용을 한 번에 옮길 수 있어요. 한 칸이면 칸 그림에서 끌어다 놓아도 돼요.' : '서가 크기를 먼저 저장해 주세요.'}</p>
        </div>
        <button className="btn-ghost h-9 px-3 text-xs" disabled={draft !== shelf} onClick={onMove}>
          옮기기
        </button>
      </div>
      <div className="tile mt-2.5 p-3.5 flex items-center gap-3">
        <div className="flex-1">
          <p className="text-sm font-bold">칸 경계 조정</p>
          <p className="text-xs text-ink-2 mt-0.5">{draft === shelf ? '스캔 중인 칸의 끝 책과 다음 칸의 첫 책을 서로 넘겨요.' : '서가 크기를 먼저 저장해 주세요.'}</p>
        </div>
        <button className="btn-ghost h-9 px-3 text-xs" disabled={draft !== shelf} onClick={onBoundary}>
          조정하기
        </button>
      </div>
    </Modal>
  )
}
