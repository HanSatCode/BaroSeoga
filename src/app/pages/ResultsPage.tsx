import { useEffect, useMemo, useRef, useState } from 'react'
import { useApp, currentRoom, deleteManualBook } from '../store'
import { Icon, PAGE_GRID, Segmented, Spinner, cx, nth, toast, useCountUp } from '../../shared/ui'
import { db } from '../../db/schema'
import { restore } from '../../db/backup'
import { buildReport, type Report, type RoomData } from '../../core/export/report'
import { reportXlsx } from '../../core/export/xlsx'
import { buildLocationDb, externalCsv } from '../../core/export/locationDb'
import { describeCell, parseCellId } from '../../core/layout/traverse'
import { moveText } from '../../core/judge/text'
import { download, today } from '../../shared/download'
import { Heading } from './StartPage'

async function loadRooms(): Promise<RoomData[]> {
  const rooms = await db.rooms.toArray()
  return Promise.all(
    rooms
      .sort((a, b) => a.createdAt - b.createdAt)
      .map(async (room) => ({
        room,
        shelves: await db.shelves.where('roomId').equals(room.id).toArray(),
        cells: await db.cells.where('roomId').equals(room.id).toArray(),
        adjustments: await db.adjustments.where('roomId').equals(room.id).toArray(),
      })),
  )
}

type Tab = 'moves' | 'missing' | 'unknown' | 'manual'

export function ResultsPage() {
  const room = useApp(currentRoom)
  const books = useApp((s) => s.books)
  const settings = useApp((s) => s.settings)
  const cells = useApp((s) => s.cells)
  const [data, setData] = useState<RoomData[] | null>(null)
  const [tab, setTab] = useState<Tab>('moves')
  const [picks, setPicks] = useState<Set<string>>(new Set()) // 왼쪽에서 체크한 서가. 비어 있으면 자료실 전체
  const restoreRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    void loadRooms().then(setData)
  }, [cells])

  const reports = useMemo(() => data?.map((d) => buildReport(d, books, settings)) ?? null, [data, books, settings])
  const r = reports?.find((x) => x.data.room.id === room?.id)
  const manual = useMemo(() => [...books.values()].filter((b) => b.source === 'manual'), [books])

  // 새 기기에서는 자료실이 없다. 백업으로 시작할 수 있게 여기서도 복원을 연다
  if (!room)
    return (
      <div className="card p-10 flex flex-col items-center gap-3 text-center text-ink-2">
        자료실을 먼저 골라 주세요.
        <button className="btn-ghost h-10 px-4 text-sm" onClick={() => restoreRef.current?.click()}>
          <Icon name="settings_backup_restore" className="!text-[16px]" /> 백업 파일로 시작하기
        </button>
        <input ref={restoreRef} type="file" accept=".json" hidden onChange={(e) => e.target.files?.[0] && onRestore(e.target.files[0])} />
      </div>
    )
  if (!reports || !r)
    return (
      <div className="h-[50vh] grid place-items-center text-primary">
        <Spinner className="w-8 h-8" />
      </div>
    )

  const where = (id: string) => describeCell(parseCellId(id), r.data.shelves)
  // 체크한 서가가 이 자료실에 없으면(자료실을 바꿨을 때) 빼고 본다. 서가 위치가 있는 옮길 책·목록에 없음만 거른다
  const picked = r.shelves.filter((s) => picks.has(s.shelf.id))
  const all = !picked.length
  const pickedIds = new Set(picked.map((s) => s.shelf.id))
  const sum = (k: 'books' | 'misordered' | 'otherCell') => picked.reduce((n, s) => n + s[k], 0)
  const stat = all ? r.total : { books: sum('books'), misordered: sum('misordered'), otherCell: sum('otherCell'), rate: sum('books') ? (sum('misordered') + sum('otherCell')) / sum('books') : 0 }
  const onShelf = (id: string) => all || pickedIds.has(parseCellId(id).shelfId)
  const toggle = (id: string) =>
    setPicks((p) => {
      const n = new Set(p)
      if (!id) return new Set() // '모든 서가'는 체크를 모두 푼다
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  const allMoves = r.ordered.filter((c) => onShelf(c.id)).flatMap((c) => (r.moves.get(c.id) ?? []).map((m, i) => ({ m, i, cell: c.id })))
  const unknown = r.unknown.filter((u) => onShelf(u.cell.id))

  async function exportXlsx() {
    const buf = await reportXlsx(r!, books)
    download(`바로서가-${room!.name}-점검결과-${today()}.xlsx`, buf, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  }
  async function exportLocation() {
    // 기준 날짜는 내보낸 날이 아니라 마지막으로 찍은 날
    const last = data!.flatMap((d) => d.cells).reduce((t, c) => Math.max(t, c.updatedAt), 0)
    const json = JSON.stringify(buildLocationDb(data!, books, settings, today(last ? new Date(last) : undefined)))
    download(`location-db-${today()}.json`, json)
    toast('위치 DB를 내보냈어요. 휴대폰 가이드에서 불러와 주세요', 'ok')
  }

  async function onRestore(file: File) {
    try {
      const text = await file.text()
      await restore(JSON.parse(text))
      toast('복원했어요. 다시 불러올게요', 'ok')
      setTimeout(() => location.reload(), 600)
    } catch (e) {
      toast(`복원하지 못했어요: ${e instanceof Error ? e.message : e}`, 'bad')
    }
  }

  return (
    <div className={PAGE_GRID}>
      {/* 왼쪽: 서가 고르기. 고른 서가의 수치·목록이 가운데에 나온다 */}
      <section className="card p-4 flex flex-col gap-3 no-print lg:min-h-0 lg:overflow-y-auto">
        <Heading icon="shelves" title="서가" />
        <ul className="flex flex-col gap-1.5">
          {[{ id: '', name: '모든 서가', s: r.total }, ...r.shelves.map((s) => ({ id: s.shelf.id, name: `${s.shelf.no}번 서가`, s }))].map(({ id, name, s }, i) => {
            const on = id ? pickedIds.has(id) : all
            return (
              <li key={id || 'all'}>
                <button
                  role="checkbox"
                  aria-checked={on}
                  onClick={() => toggle(id)}
                  className={cx('lift w-full grid grid-cols-[20px_76px_1fr_92px] items-center gap-2.5 rounded-xl px-3 py-2.5 border-2 text-sm text-left', on ? 'border-primary bg-soft' : 'border-transparent bg-tile hover:bg-surface')}
                >
                  {/* 체크 상자: 켜지면 파랗게 차고 체크가 톡 튀어나온다 */}
                  <span className={cx('w-5 h-5 rounded-[6px] grid place-items-center transition-[background-color,box-shadow] duration-200', on ? 'bg-primary shadow-[0_2px_6px_-2px_rgb(5_53_132/0.6)]' : 'bg-surface ring-[1.5px] ring-inset ring-line-2')}>
                    <Icon name="check" className={cx('!text-[16px] text-white [font-variation-settings:"wght"_700] transition-[scale,opacity] duration-300 ease-[var(--ease-spring)]', on ? 'scale-100 opacity-100' : 'scale-50 opacity-0')} />
                  </span>
                  <span className="font-semibold">{name}</span>
                  <span className="h-2.5 rounded-full bg-line overflow-hidden" title="오배가율">
                    <span className="block h-full rounded-full bg-gradient-to-r from-primary to-sky origin-left animate-grow-x" style={{ width: `${Math.max(2, s.rate * 100)}%`, animationDelay: `${i * 60}ms` }} />
                  </span>
                  <span className="mono text-xs text-ink-2 text-right">
                    {(s.rate * 100).toFixed(1)}% · {s.books}권
                  </span>
                </button>
              </li>
            )
          })}
          {!r.shelves.length && <li className="text-sm text-muted">아직 서가가 없어요.</li>}
        </ul>
        {reports.length > 1 && (
          <>
            <h3 className="label mt-2">자료실별</h3>
            <table className="w-full text-sm">
              <tbody className="divide-y divide-line">
                {reports.map((x) => (
                  <tr key={x.data.room.id}>
                    <td className="py-2 font-semibold">{x.data.room.name}</td>
                    <td className="py-2 mono text-xs text-ink-2">{x.total.books}권</td>
                    <td className="py-2 mono text-xs text-right">{(x.total.rate * 100).toFixed(1)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </section>

      {/* 가운데: 숫자 요약 · 목록 */}
      <div className="flex flex-col gap-4 no-print lg:min-h-0">
        <section className="grid grid-cols-2 md:grid-cols-3 gap-3 stagger shrink-0">
          <StatCard i={0} icon="menu_book" label="찍은 책" value={stat.books} unit="권" />
          <StatCard i={1} icon="percent" label="오배가율" value={stat.rate * 100} unit="%" digits={1} tone="text-bad" />
          <StatCard i={2} icon="swap_horiz" label="순서 틀림" value={stat.misordered} unit="권" tone="text-mis" />
          <StatCard i={3} icon="drive_file_move" label="다른 칸 책" value={stat.otherCell} unit="권" tone="text-other" />
          {/* 확인 안 된 책은 어느 서가에 있어야 하는지 모르니 늘 자료실 전체 */}
          <StatCard i={4} icon="search_off" label={all ? '서가에서 확인 안 됨' : '확인 안 됨 (자료실 전체)'} value={r.missing.length} unit="권" />
          <StatCard i={5} icon="help" label="목록에 없음" value={unknown.length} unit="권" />
        </section>
        <section className="card p-4 flex flex-col gap-3 lg:flex-1 lg:min-h-0">
          <div className="flex flex-col gap-2.5">
            <Heading icon="list_alt" title={all ? '목록' : picked.length === 1 ? `${picked[0].shelf.no}번 서가 목록` : `서가 ${picked.length}개 목록`} />
            <Segmented
              value={tab}
              onChange={setTab}
              options={[
                { value: 'moves', label: `옮길 책 ${allMoves.length}` },
                { value: 'missing', label: `확인 안 됨 ${r.missing.length}` },
                { value: 'unknown', label: `목록에 없음 ${unknown.length}` },
                { value: 'manual', label: `직접 추가 ${manual.length}` },
              ]}
            />
          </div>
          <div key={tab + [...pickedIds].join()} className="rounded-2xl border border-line overflow-auto animate-fade-in lg:flex-1 lg:min-h-0">
            <table className="w-full text-sm text-left">
              <tbody className="divide-y divide-line stagger">
                {tab === 'moves' &&
                  allMoves.slice(0, 300).map(({ m, cell }, i) => (
                    <tr key={m.barcode} style={nth(Math.min(i, 15))}>
                      <td className="px-4 py-2.5 text-xs text-ink-2 whitespace-nowrap">{where(cell)}</td>
                      <td className="px-4 py-2.5">
                        <span className={cx('px-2 py-1 rounded-md text-xs font-bold whitespace-nowrap', m.kind === 'otherCell' ? 'bg-other-bg text-other' : 'bg-mis-bg text-mis')}>{m.kind === 'otherCell' ? '다른 칸' : '순서'}</span>
                      </td>
                      <td className="px-4 py-2.5 font-semibold">{books.get(m.barcode)?.title}</td>
                      <td className="px-4 py-2.5 text-primary font-semibold">{moveText(m, books, r.data.shelves)}</td>
                    </tr>
                  ))}
                {tab === 'missing' &&
                  r.missing.slice(0, 300).map((b, i) => (
                    <tr key={b.barcode} style={nth(Math.min(i, 15))}>
                      <td className="px-4 py-2.5 mono text-xs">{b.barcode}</td>
                      <td className="px-4 py-2.5 mono text-xs text-ink-2">{b.callNumber}</td>
                      <td className="px-4 py-2.5 font-semibold">{b.title}</td>
                    </tr>
                  ))}
                {tab === 'unknown' &&
                  unknown.map((u, i) => (
                    <tr key={u.barcode} style={nth(Math.min(i, 15))}>
                      <td className="px-4 py-2.5 mono text-xs">{u.barcode}</td>
                      <td className="px-4 py-2.5 text-ink-2">{where(u.cell.id)}</td>
                    </tr>
                  ))}
                {tab === 'manual' &&
                  manual.map((b, i) => (
                    <tr key={b.barcode} style={nth(Math.min(i, 15))}>
                      <td className="px-4 py-2.5 mono text-xs">{b.barcode}</td>
                      <td className="px-4 py-2.5 mono text-xs text-ink-2">{b.callNumber}</td>
                      <td className="px-4 py-2.5 font-semibold">{b.title}</td>
                      <td className="px-2 py-1 w-10">
                        <button
                          className="w-8 h-8 rounded-full grid place-items-center text-muted hover:text-bad hover:bg-bad-bg transition-colors"
                          onClick={async () => {
                            await deleteManualBook(b.barcode)
                            toast(`'${b.title}'을(를) 지웠어요`, 'ok')
                          }}
                          aria-label={`${b.title} 삭제`}
                          title="삭제"
                        >
                          <Icon name="delete" className="!text-[18px]" />
                        </button>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
            {{ moves: allMoves.length, missing: r.missing.length, unknown: unknown.length, manual: manual.length }[tab] === 0 && <p className="py-8 text-center text-ink-2">해당하는 책이 없어요</p>}
            {!all && (tab === 'missing' || tab === 'manual') && <p className="px-4 py-2.5 text-xs text-muted bg-tile">서가 위치가 없는 목록이라 자료실 전체를 보여요.</p>}
            {tab === 'missing' && r.missing.length > 0 && <p className="px-4 py-2.5 text-xs text-muted bg-tile">분실로 단정하지 않아요. 대출 중이거나 다른 곳에 있을 수 있어요.</p>}
          </div>
        </section>
      </div>

      {/* 오른쪽: 내보내기 · 백업 */}
      <section className="flex flex-col gap-4 no-print lg:min-h-0 lg:overflow-y-auto">
        <div className="card p-4 flex flex-col gap-2.5">
          <Heading icon="ios_share" title="내보내기" />
          <ExportRow icon="table_view" title="결과 엑셀" onClick={exportXlsx} />
          <ExportRow icon="print" title="작업지시서 인쇄" onClick={() => window.print()} />
          <ExportRow
            icon="smartphone"
            title="모바일 가이드용 위치 DB"
            onClick={exportLocation}
          />
          <ExportRow icon="dataset" title="외부 연동 CSV" onClick={() => download(`locations-${today()}.csv`, externalCsv(data!, books, settings), 'text/csv;charset=utf-8')} />
        </div>
      </section>

      <WorkOrder r={r} />

    </div>
  )
}

function StatCard({ i, icon, label, value, unit, digits = 0, tone }: { i: number; icon: string; label: string; value: number; unit: string; digits?: number; tone?: string }) {
  const v = useCountUp(value)
  return (
    <div style={nth(i)} className="card lift px-4 py-3 flex flex-col gap-1">
      <span className="flex items-center gap-1.5 text-xs font-semibold text-ink-2">
        <Icon name={icon} className="!text-[16px] text-primary" />
        {label}
      </span>
      <span className={cx('text-[22px] leading-7 font-bold mono', tone)}>
        {v.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits })}
        <span className="text-sm text-ink-2 ml-0.5 font-sans">{unit}</span>
      </span>
    </div>
  )
}

function ExportRow({ icon, title, onClick }: { icon: string; title: string; onClick: () => Promise<void> | void }) {
  const [busy, setBusy] = useState(false)
  return (
    <div className="tile p-3 flex items-center gap-3 group">
      <span className="w-9 h-9 rounded-[11px] bg-surface text-primary grid place-items-center shrink-0 transition-transform duration-300 ease-[var(--ease-spring)] group-hover:scale-110">
        <Icon name={icon} />
      </span>
      <span className="flex-1 min-w-0">
        <span className="block text-sm font-bold">{title}</span>
      </span>
      <button
        className="btn-primary h-9 px-3 text-xs"
        disabled={busy}
        onClick={async () => {
          setBusy(true)
          try {
            await onClick()
          } catch (e) {
            toast(`내보내지 못했어요: ${e instanceof Error ? e.message : e}`, 'bad')
          } finally {
            setBusy(false)
          }
        }}
      >
        {busy ? <Spinner className="w-4 h-4" /> : <Icon name="download" className="!text-[16px]" />}
      </button>
    </div>
  )
}

/** 인쇄용 작업지시서 (FR-905). 화면에는 안 보이고 인쇄할 때만 나온다. */
function WorkOrder({ r }: { r: Report }) {
  const books = useApp((s) => s.books)
  const cells = r.ordered.filter((c) => r.moves.get(c.id)?.length)
  return (
    <section className="print-only lg:col-span-full text-[12px]">
      <h1 className="text-xl font-bold">
        {r.data.room.name} 서가정리 작업지시서 · {today()}
      </h1>
      <p className="mb-3">옮길 책 {cells.reduce((n, c) => n + r.moves.get(c.id)!.length, 0)}권</p>
      {cells.map((c) => (
        <div key={c.id} className="mb-3 break-inside-avoid">
          <h2 className="font-bold border-b border-ink py-1">{describeCell(c, r.data.shelves)}</h2>
          <table className="w-full">
            <tbody>
              {r.moves.get(c.id)!.map((m, i) => (
                <tr key={m.barcode} className="border-b border-line">
                  <td className="w-6 py-1 align-top">☐ {i + 1}</td>
                  <td className="py-1 align-top w-[38%]">
                    {books.get(m.barcode)?.title}
                    <br />
                    <span className="mono">{books.get(m.barcode)?.callNumber}</span>
                  </td>
                  <td className="py-1 align-top">{moveText(m, books, r.data.shelves)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </section>
  )
}
