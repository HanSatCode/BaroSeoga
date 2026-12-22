import { useEffect, useMemo, useState } from 'react'
import { Icon, Modal, cx, nth, toast } from '../../shared/ui'
import { useApp, addManualBook, announce, scan, adjustBoundary, undoAdjustment, updateShelf } from '../store'
import { parseCallNumber } from '../../core/callnumber/parse'
import { normalize } from '../../core/input/hangul2eng'
import { cellId, describeCell, nextCell, parseCellId } from '../../core/layout/traverse'
import { db } from '../../db/schema'
import type { Adjustment, Shelf } from '../../core/types'

/** 목록에 없는 책 등록 (FR-108, FR-109). barcode가 있으면 이미 칸에 들어간 미등록 바코드다. */
export function AddBookDialog({ open, barcode, onClose }: { open: boolean; barcode: string | null; onClose: () => void }) {
  const [code, setCode] = useState('')
  const [call, setCall] = useState('')
  const [title, setTitle] = useState('')
  useEffect(() => {
    if (open) {
      setCode(barcode ?? '')
      setCall('')
      setTitle('')
    }
  }, [open, barcode])
  const key = call.trim() ? parseCallNumber(call) : null
  const books = useApp((s) => s.books)
  const exists = !barcode && books.has(normalize(code))

  async function save() {
    try {
      const book = await addManualBook({ barcode: code, callNumber: call, title })
      if (barcode) announce(book.barcode) // 이미 칸에 있으니 판정만 다시
      else await scan(book.barcode) // 지금 칸에 꽂혀 있는 책으로 추가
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
          <button className="btn-primary h-10 px-5 text-sm" disabled={!key || !title.trim() || exists} onClick={save}>
            추가하고 판정하기
          </button>
        </>
      }
    >
      <form
        className="flex flex-col gap-3 stagger"
        onSubmit={(e) => {
          e.preventDefault()
          if (key && title.trim() && !exists) void save()
        }}
      >
        <label className="flex flex-col gap-1" style={nth(0)}>
          <span className="label">바코드</span>
          <input className="field mono" value={code} disabled={!!barcode} placeholder="비워 두면 TMP-0001처럼 임시 번호를 붙여요" onChange={(e) => setCode(e.target.value)} />
          {exists && <span className="text-xs text-bad">이미 목록에 있는 바코드예요</span>}
        </label>
        <label className="flex flex-col gap-1" style={nth(1)}>
          <span className="label">청구기호</span>
          <input className="field mono" autoFocus placeholder="예: 813.7 ㄱ462ㅅ -2020 C2" value={call} onChange={(e) => setCall(e.target.value)} />
          <span className={cx('text-xs min-h-4 transition-colors', !call.trim() ? 'text-muted' : key ? 'text-ok' : 'text-bad')}>
            {!call.trim()
              ? '분류번호 · 저자기호 · 연도 · 권차 · 복본 순으로 적어 주세요'
              : key
                ? `분류 ${key.classNo} · 저자기호 ${key.author.head}${key.author.digits}${key.author.tail}${key.year ? ` · ${key.year}년` : ''}${key.volume ? ` · ${key.volume}권` : ''} · 복본 ${key.copy}`
                : '분류번호(숫자)가 없어요'}
          </span>
        </label>
        <label className="flex flex-col gap-1" style={nth(2)}>
          <span className="label">서명</span>
          <input className="field" value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <button hidden />
      </form>
    </Modal>
  )
}

/** 바코드가 훼손된 책을 서명·청구기호로 찾아 지금 칸에 넣는다 (FR-410) */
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

/** 칸 경계 조정 (FR-507) */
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
  const nextRef = nextCell(s.current, s.shelves, s.settings)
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
          <li className="text-muted">아직 찍은 책이 없어요</li>
        )}
      </ol>
    </div>
  )
}

/** 서가 크기 고치기 (FR-413) */
export function ShelfDialog({ open, shelf, onClose }: { open: boolean; shelf: Shelf | undefined; onClose: () => void }) {
  const [draft, setDraft] = useState(shelf)
  useEffect(() => void (open && setDraft(shelf)), [open, shelf])
  if (!draft) return null
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`${draft.no}번 서가`}
      icon="grid_on"
      footer={
        <button
          className="btn-primary h-10 px-5 text-sm"
          onClick={async () => {
            try {
              await updateShelf(draft)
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
      <p className="text-xs text-ink-2 mt-3">크기를 줄여도 찍은 칸은 지우지 않아요.</p>
    </Modal>
  )
}
