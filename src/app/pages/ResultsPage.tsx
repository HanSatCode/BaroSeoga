import { useEffect, useMemo, useRef, useState } from 'react'
import { useApp, currentRoom, backupNow, newInspection, deleteManualBook } from '../store'
import { Icon, Modal, PAGE_GRID, Segmented, Spinner, cx, nth, toast, useCountUp } from '../../shared/ui'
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
  const [confirm, setConfirm] = useState<0 | 1 | 2>(0)
  const [typed, setTyped] = useState('')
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
  const allMoves = r.ordered.flatMap((c) => (r.moves.get(c.id) ?? []).map((m, i) => ({ m, i, cell: c.id })))

  async function exportXlsx() {
    const buf = await reportXlsx(r!, books)
    download(`바로서가-${room!.name}-점검결과-${today()}.xlsx`, buf, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  }
  async function exportLocation() {
    const json = JSON.stringify(buildLocationDb(data!, books, settings, today()))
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
      {/* 왼쪽: 서가별 오배가율 */}
      <section className="card p-4 flex flex-col gap-3 no-print lg:min-h-0 lg:overflow-y-auto">
        <Heading icon="bar_chart" title="서가별 오배가율" />
        <ul className="flex flex-col gap-2.5">
          {r.shelves.map((s, i) => (
            <li key={s.shelf.id} className="grid grid-cols-[64px_1fr_92px] items-center gap-3 text-sm">
              <span className="font-semibold">{s.shelf.no}번 서가</span>
              <span className="h-3 rounded-full bg-tile overflow-hidden">
                <span className="block h-full rounded-full bg-gradient-to-r from-primary to-sky origin-left animate-grow-x" style={{ width: `${Math.max(2, s.rate * 100)}%`, animationDelay: `${i * 60}ms` }} />
              </span>
              <span className="mono text-xs text-ink-2 text-right">
                {(s.rate * 100).toFixed(1)}% · {s.books}권
              </span>
            </li>
          ))}
          {!r.shelves.length && <li className="text-sm text-muted">아직 서가가 없어요</li>}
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
          <StatCard i={0} icon="menu_book" label="찍은 책" value={r.total.books} unit="권" />
          <StatCard i={1} icon="percent" label="오배가율" value={r.total.rate * 100} unit="%" digits={1} tone="text-bad" />
          <StatCard i={2} icon="swap_horiz" label="순서 틀림" value={r.total.misordered} unit="권" tone="text-mis" />
          <StatCard i={3} icon="drive_file_move" label="다른 칸 책" value={r.total.otherCell} unit="권" tone="text-other" />
          <StatCard i={4} icon="search_off" label="서가에서 확인 안 됨" value={r.missing.length} unit="권" />
          <StatCard i={5} icon="help" label="목록에 없음" value={r.unknown.length} unit="권" />
        </section>
        <section className="card p-4 flex flex-col gap-3 lg:flex-1 lg:min-h-0">
          <div className="flex flex-col gap-2.5">
            <Heading icon="list_alt" title="목록" />
            <Segmented
              value={tab}
              onChange={setTab}
              options={[
                { value: 'moves', label: `옮길 책 ${allMoves.length}` },
                { value: 'missing', label: `확인 안 됨 ${r.missing.length}` },
                { value: 'unknown', label: `목록에 없음 ${r.unknown.length}` },
                { value: 'manual', label: `직접 추가 ${manual.length}` },
              ]}
            />
          </div>
          <div key={tab} className="rounded-2xl border border-line overflow-auto animate-fade-in lg:flex-1 lg:min-h-0">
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
                  r.unknown.map((u, i) => (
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
            {{ moves: allMoves.length, missing: r.missing.length, unknown: r.unknown.length, manual: manual.length }[tab] === 0 && <p className="py-8 text-center text-ink-2">해당하는 책이 없어요</p>}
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
        <div className="card p-4 flex flex-col gap-2.5">
          <Heading icon="backup" title="백업과 새 점검" />
          <div className="grid grid-cols-2 gap-2">
            <button className="btn-ghost h-10 text-sm" onClick={() => void backupNow()}>
              <Icon name="backup" className="!text-[16px]" /> 지금 백업
            </button>
            <button className="btn-ghost h-10 text-sm" onClick={() => restoreRef.current?.click()}>
              <Icon name="settings_backup_restore" className="!text-[16px]" /> 백업으로 복원
            </button>
          </div>
          <input ref={restoreRef} type="file" accept=".json" hidden onChange={(e) => e.target.files?.[0] && onRestore(e.target.files[0])} />
          <button className="btn h-10 text-sm text-bad bg-bad-bg hover:bg-bad hover:text-white" onClick={() => setConfirm(1)}>
            <Icon name="restart_alt" className="!text-[16px]" /> 새 점검 시작
          </button>
        </div>
      </section>

      <WorkOrder r={r} />

      <Modal open={confirm === 1} onClose={() => setConfirm(0)} title="새 점검을 시작할까요?" icon="warning"
        footer={<><button className="btn-text h-10 px-4 text-sm" onClick={() => setConfirm(0)}>그만두기</button><button className="btn-danger h-10 px-4 text-sm" onClick={() => { setTyped(''); setConfirm(2) }}>계속</button></>}>
        <p className="text-sm text-ink-2">
          <b className="text-ink">{room.name}</b>의 스캔 기록 {r.total.books.toLocaleString()}권과 경계 조정 기록을 백업한 뒤 비워요. 서가 구조와 설정은 남아요.
        </p>
      </Modal>
      <Modal open={confirm === 2} onClose={() => setConfirm(0)} title="한 번 더 확인할게요" icon="warning"
        footer={<><button className="btn-text h-10 px-4 text-sm" onClick={() => setConfirm(0)}>그만두기</button><button className="btn-danger h-10 px-4 text-sm" disabled={typed.trim() !== room.name} onClick={async () => { setConfirm(0); await newInspection() }}>백업하고 비우기</button></>}>
        <p className="text-sm text-ink-2 mb-3">
          실수를 막으려고 자료실 이름 <b className="text-ink">{room.name}</b>을(를) 그대로 입력해 주세요.
        </p>
        <input className="field" autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={room.name} />
      </Modal>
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
