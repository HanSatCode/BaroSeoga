import { useEffect, useMemo, useRef, useState } from 'react'
import { useApp, currentRoom, deleteManualBook, exportLocation, listFiles, loadRooms, saveSettings, showInCell } from '../store'
import { CountUp, Icon, Segmented, Spinner, cx, toast } from '../../shared/ui'
import { restore } from '../../db/backup'
import { buildReport, type Report, type RoomData } from '../../core/export/report'
import { listRows, reportXlsx } from '../../core/export/xlsx'
import { readInWorker } from '../components/ImportDialog'
import { SendDialog } from '../components/SendDialog'
import { AddBookDialog } from '../components/ScanDialogs'
import { describeCell, parseCellId } from '../../core/layout/traverse'
import { moveText } from '../../core/judge/text'
import type { Book } from '../../core/types'
import { download, today } from '../../shared/download'
import { Heading } from './StartPage'

const SHOWN = 300 // shortcut: 화면에는 300권까지만 그린다. 더 봐야 하면 스크롤하며 이어 그린다

type Tab = 'moves' | 'missing' | 'unknown' | 'manual'

export function ResultsPage() {
  const room = useApp(currentRoom)
  const books = useApp((s) => s.books)
  const settings = useApp((s) => s.settings)
  const cells = useApp((s) => s.cells)
  const [data, setData] = useState<RoomData[] | null>(null)
  const [tab, setTab] = useState<Tab>('moves')
  const [sending, setSending] = useState(false)
  const [adding, setAdding] = useState<string | null>(null) // 도서 추가 창에 띄운 미등록 바코드
  const [picks, setPicks] = useState<Set<string>>(new Set()) // 왼쪽에서 체크한 서가. 비어 있으면 자료실 전체
  const restoreRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    void loadRooms().then(setData)
  }, [cells])

  const reports = useMemo(() => data?.map((d) => buildReport(d, books, settings, data.filter((o) => o !== d).flatMap((o) => o.cells.flatMap((c) => c.barcodes)))) ?? null, [data, books, settings])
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
  const allMoves = r.ordered.filter((c) => onShelf(c.id)).flatMap((c) => [...(r.moves.get(c.id) ?? []).map((m) => ({ m, cell: c.id, done: false })), ...(r.done.get(c.id) ?? []).map((m) => ({ m, cell: c.id, done: true }))])
  const movesLabel = settings.cumulative ? '잘못 꽂힌 책' : '옮길 책'
  const unknown = r.unknown.filter((u) => onShelf(u.cell.id))

  async function exportXlsx() {
    // 원본을 못 읽어도 결과는 내보낸다
    const tables = (await Promise.all((await listFiles()).map((f) => readInWorker(f).catch(() => [])))).filter((t) => t.length)
    if (!tables.length) toast('목록 원본이 없어 저자명 같은 열은 비워 뒀어요. 도서 목록을 다시 불러오면 채워져요')
    const buf = reportXlsx(r!, books, listRows(tables))
    download(`바로서가-${room!.name}-점검결과${settings.cumulative ? '-누적' : ''}-${today()}.xlsx`, buf, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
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

  const tabs: { value: Tab; icon: string; label: string; n: number; sub: string; tone?: string }[] = [
    { value: 'moves', icon: 'swap_horiz', label: movesLabel, n: allMoves.length, sub: `순서 틀림 ${stat.misordered} · 다른 칸 ${stat.otherCell}`, tone: 'text-mis' },
    { value: 'missing', icon: 'search_off', label: '확인 안 됨', n: r.missing.length, sub: reports.length > 1 ? '목록에는 있는데 어느 자료실에서도 스캔되지 않은 책' : '목록에는 있는데 스캔되지 않은 책' },
    { value: 'unknown', icon: 'help', label: '목록에 없음', n: unknown.length, sub: '스캔했는데 목록에 없는 책' },
    { value: 'manual', icon: 'edit', label: '직접 추가', n: manual.length, sub: '직접 입력해 넣은 책' },
  ]
  const count = tabs.find((t) => t.value === tab)!.n
  const heads = { moves: ['스캔한 곳', '구분', movesLabel, '할 일'], missing: ['서명', '청구기호', '등록번호'], unknown: ['스캔한 곳', '등록번호', ''], manual: ['서명', '청구기호', '등록번호', ''] }[tab]

  return (
    <div className="grid grid-cols-1 gap-4 lg:h-full lg:min-h-0 lg:grid-cols-[300px_minmax(0,1fr)]">
      {
        // 왼쪽: 서가 고르기(고른 서가만 오른쪽에 나온다) · 내보내기
      }
      <div className="flex flex-col gap-4 no-print lg:min-h-0">
        <section className="card p-4 flex flex-col gap-3 lg:flex-1 lg:min-h-0">
          <Heading icon="shelves" title="서가" />
          <div className="flex flex-col gap-3 lg:flex-1 lg:min-h-0 lg:overflow-y-auto">
            <ul className="flex flex-col gap-1.5">
              {[{ id: '', name: '모든 서가', s: r.total }, ...r.shelves.map((s) => ({ id: s.shelf.id, name: `${s.shelf.no}번 서가`, s }))].map(({ id, name, s }) => {
                const on = id ? pickedIds.has(id) : all
                const wrong = s.misordered + s.otherCell
                return (
                  <li key={id || 'all'}>
                    <button
                      role={id ? 'checkbox' : undefined}
                      aria-checked={id ? on : undefined}
                      aria-pressed={id ? undefined : on}
                      onClick={() => toggle(id)}
                      className={cx('w-full flex items-center gap-2.5 rounded-xl px-3 py-2.5 border-2 text-left transition-colors duration-200', on ? 'border-primary bg-soft' : 'border-transparent bg-tile hover:bg-surface')}
                    >
                      {
                        // 서가는 체크 상자로 여러 개 고른다. '모든 서가'는 체크를 모두 푸는 버튼이라 상자 대신 아이콘을 둔다
                        // 체크 상자는 켜지면 파랗게 차고 체크가 톡 튀어나온다
                      }
                      {id ? (
                        <span className={cx('w-5 h-5 rounded-[6px] grid place-items-center shrink-0 transition-[background-color,box-shadow] duration-200', on ? 'bg-primary shadow-[0_2px_6px_-2px_rgb(5_53_132/0.6)]' : 'bg-surface ring-[1.5px] ring-inset ring-line-2')}>
                          <Icon name="check" className={cx('!text-[16px] text-white [font-variation-settings:"wght"_700] transition-[scale,opacity] duration-300 ease-[var(--ease-spring)]', on ? 'scale-100 opacity-100' : 'scale-50 opacity-0')} />
                        </span>
                      ) : (
                        <Icon name="grid_view" className="!text-[20px] text-primary shrink-0" />
                      )}
                      <span className="flex-1 min-w-0">
                        <span className="block text-sm font-bold">{name}</span>
                        <span className="block text-xs text-ink-2">{s.books ? `${s.books.toLocaleString()}권 중 ${(s.rate * 100).toFixed(1)}%` : '아직 스캔 전'}</span>
                      </span>
                      {s.books > 0 && <span className={cx('text-sm font-bold shrink-0', wrong ? 'text-mis' : 'text-ok')}>{wrong ? `${movesLabel} ${wrong.toLocaleString()}` : '정상'}</span>}
                    </button>
                  </li>
                )
              })}
              {!r.shelves.length && <li className="text-sm text-muted">아직 서가가 없어요.</li>}
            </ul>
            {reports.length > 1 && (
              <div>
                <h3 className="label">자료실별 오배가율</h3>
                <table className="w-full text-sm">
                  <tbody className="divide-y divide-line">
                    {reports.map((x) => (
                      <tr key={x.data.room.id}>
                        <td className="py-2 font-semibold">{x.data.room.name}</td>
                        <td className="py-2 mono text-xs text-ink-2">{x.total.books.toLocaleString()}권</td>
                        <td className="py-2 mono text-xs text-right">{(x.total.rate * 100).toFixed(1)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
        <section className="card p-4 flex flex-col gap-2 shrink-0">
          <Heading icon="ios_share" title="내보내기" />
          <ExportRow icon="print" title="작업지시서 인쇄하기" onClick={() => window.print()} />
          <ExportRow icon="table_view" title="서가 정보 시트로 내보내기" onClick={exportXlsx} />
          <ExportRow icon="smartphone" title="폰 가이드용 위치 DB" onClick={exportLocation} />
          <ExportRow icon="grid_view" title="QR로 휴대폰에 보내기" onClick={() => setSending(true)} />
          <SendDialog open={sending} onClose={() => setSending(false)} />
        </section>
      </div>

      {
        // 오른쪽: 숫자를 누르면 그 목록이 아래에 나온다
      }
      <section className="card p-4 flex flex-col gap-3 no-print lg:min-h-0">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <div className="flex flex-wrap items-center gap-3">
            <Heading icon="list_alt" title={all ? '점검 결과' : picked.length === 1 ? `${picked[0].shelf.no}번 서가 점검 결과` : `서가 ${picked.length}개 점검 결과`} />
            <span data-quest="cumulative"><Segmented value={settings.cumulative ? 'all' : 'now'} onChange={(v) => saveSettings({ cumulative: v === 'all' })} options={[{ value: 'now', label: '현재' }, { value: 'all', label: '누적' }]} /></span>
            <span className="text-xs text-ink-2">{settings.cumulative ? '이미 옮기거나 추가한 책까지 모두 보여줘요' : '아직 처리하지 않은 책만 보여줘요'}</span>
          </div>
          <p className="text-sm text-ink-2">
            스캔한 책 <b className="mono text-ink">{stat.books.toLocaleString()}</b>권 · 잘못 꽂힌 비율 <b className="mono text-ink">{(stat.rate * 100).toFixed(1)}</b>%
          </p>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 shrink-0">
          {tabs.map((t) => (
            <button
              key={t.value}
              aria-pressed={tab === t.value}
              onClick={() => setTab(t.value)}
              className={cx('rounded-2xl px-4 py-3 border-2 text-left transition-colors duration-200', tab === t.value ? 'border-primary bg-soft' : 'border-transparent bg-tile hover:bg-soft')}
            >
              <span className="flex items-center gap-1.5 text-sm font-semibold">
                <Icon name={t.icon} className="!text-[18px] text-primary" />
                {t.label}
              </span>
              <span className={cx('block text-[26px] leading-9 font-bold mono', t.n ? t.tone : 'text-muted')}>
                <CountUp value={t.n} />
                <span className="text-sm text-ink-2 ml-0.5 font-sans">권</span>
              </span>
              <span className="block text-xs text-ink-2">{t.sub}</span>
            </button>
          ))}
        </div>
        <div key={tab + settings.cumulative + [...pickedIds].join()} className="rounded-2xl border border-line overflow-auto animate-fade-in lg:flex-1 lg:min-h-0">
          {count > 0 && (
            <table className="w-full text-sm text-left">
              <thead className="sticky top-0 z-10 bg-tile text-xs text-ink-2">
                <tr>
                  {heads.map((h) => (
                    <th key={h} className="px-4 py-2 font-semibold">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {tab === 'moves' &&
                  allMoves.slice(0, SHOWN).map(({ m, cell, done }) => (
                    <tr key={m.barcode}>
                      <td className="px-4 py-2 font-semibold lg:whitespace-nowrap">{where(cell)}</td>
                      <td className="px-4 py-2">
                        <span className={cx('px-2 py-1 rounded-md text-xs font-bold whitespace-nowrap', m.kind === 'otherCell' ? 'bg-other-bg text-other' : 'bg-mis-bg text-mis')}>{m.kind === 'otherCell' ? '다른 칸' : '순서'}</span>
                      </td>
                      <td className="px-4 py-2">
                        <button className="text-left group" onClick={() => void showInCell(parseCellId(cell), m.barcode)} title="누르면 스캔하기에서 이 책이 있는 칸을 볼 수 있어요">
                          <span className="block font-bold group-hover:text-primary group-hover:underline underline-offset-4">{books.get(m.barcode)?.title}</span>
                          <span className="block mono text-xs text-ink-2">{books.get(m.barcode)?.callNumber}</span>
                        </button>
                      </td>
                      <td className={cx('px-4 py-2', done ? 'text-ink-2' : 'text-primary font-semibold')}>
                        {done && <span className="mr-2 px-2 py-1 rounded-md text-xs font-bold bg-soft text-primary whitespace-nowrap">완료</span>}
                        {moveText(m, books, r.data.shelves)}
                      </td>
                    </tr>
                  ))}
                {tab === 'unknown' &&
                  unknown.slice(0, SHOWN).map((u) => (
                    <tr key={u.barcode + u.cell.id}>
                      <td className="px-4 py-2.5 font-semibold">{where(u.cell.id)}</td>
                      <td className="px-4 py-2.5">
                        <span className="mono">{u.barcode}</span>
                        {books.has(u.barcode) && <span className="ml-2 px-2 py-1 rounded-md text-xs font-bold bg-soft text-primary whitespace-nowrap">추가함</span>}
                      </td>
                      <td className="px-4 py-1.5 text-right">
                        {!books.has(u.barcode) && (
                          <button className="btn-ghost h-8 px-2.5 text-xs" onClick={() => setAdding(u.barcode)} aria-label={`${u.barcode} 추가`}>
                            추가
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                {(tab === 'missing' || tab === 'manual') &&
                  (tab === 'missing' ? r.missing : manual).slice(0, SHOWN).map((b) => (
                    <tr key={b.barcode}>
                      <td className="px-4 py-2.5 font-bold">{b.title}</td>
                      <td className="px-4 py-2.5 mono text-xs">{b.callNumber}</td>
                      <td className="px-4 py-2.5 mono text-xs text-ink-2">{b.barcode}</td>
                      {tab === 'manual' && (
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
                      )}
                    </tr>
                  ))}
              </tbody>
            </table>
          )}
          {count === 0 && <p className="py-10 text-center text-ink-2">{tab === 'moves' && stat.books > 0 ? '모두 제자리에 있어요' : '해당하는 책이 없어요'}</p>}
          {count > SHOWN && <p className="px-4 py-2.5 text-xs text-ink-2 bg-tile">{count.toLocaleString()}권 중 {SHOWN}권만 보여요. 전체는 "서가 정보 시트로 내보내기"로 볼 수 있어요.</p>}
          {!all && (tab === 'missing' || tab === 'manual') && <p className="px-4 py-2.5 text-xs text-ink-2 bg-tile">서가 위치가 없는 목록이라 자료실 전체를 보여요.</p>}
          {tab === 'missing' && count > 0 && <p className="px-4 py-2.5 text-xs text-ink-2 bg-tile">분실로 단정하지 않아요. 대출 중이거나 다른 곳에 있을 수 있어요.</p>}
        </div>
      </section>

      <AddBookDialog open={!!adding} barcode={adding} onClose={() => setAdding(null)} />
      <WorkOrder r={r} />

    </div>
  )
}

function ExportRow({ icon, title, onClick }: { icon: string; title: string; onClick: () => Promise<void> | void }) {
  const [busy, setBusy] = useState(false)
  return (
    <button
      className="tile w-full px-3 py-2 flex items-center gap-2.5 text-left hover:bg-soft transition-colors duration-200"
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
      <Icon name={icon} className="text-primary !text-[20px]" />
      <span className="flex-1 text-sm font-semibold">{title}</span>
      {busy ? <Spinner className="w-4 h-4" /> : <Icon name={icon === 'print' ? 'chevron_right' : 'download'} className="!text-[18px] text-ink-2" />}
    </button>
  )
}

// 인쇄용 작업지시서 (FR-905). 화면에는 안 보이고 인쇄할 때만 나온다.
// 흑백 프린터와 어두운 테마에서도 똑같이 나오게 색은 테마 변수 대신 검정과 회색으로 직접 적는다
function WorkOrder({ r }: { r: Report }) {
  const books = useApp((s) => s.books)
  const shelves = r.data.shelves
  const cells = r.ordered.filter((c) => r.moves.get(c.id)?.length)
  const moves = cells.flatMap((c) => r.moves.get(c.id)!)
  const other = moves.filter((m) => m.kind === 'otherCell').length
  return (
    <section className="print-only lg:col-span-full text-[12px] leading-snug text-black [print-color-adjust:exact]">
      <header className="flex items-end justify-between gap-6 border-b-[3px] border-black pb-2.5">
        <div>
          <p className="text-[13px] font-semibold text-[#555]">{r.data.room.name}</p>
          <h1 className="text-[24px] leading-tight font-bold">서가정리 작업지시서</h1>
        </div>
        <dl className="grid grid-cols-[auto_120px] gap-x-3 gap-y-1.5">
          <dt className="text-[#555]">인쇄한 날</dt>
          <dd className="font-semibold">{today()}</dd>
          <dt className="text-[#555]">작업자</dt>
          <dd className="border-b border-[#888]" />
        </dl>
      </header>
      <div className="flex items-baseline justify-between gap-6 py-2.5">
        <p>
          옮길 책 <b className="text-[17px]">{moves.length.toLocaleString()}</b>권 <span className="text-[#555]">(순서 틀림 {moves.length - other} · 다른 칸 {other}) · 들를 칸 {cells.length}개</span>
        </p>
        {moves.length > 0 && <p className="font-semibold">번호 순서대로 옮기고, 옮긴 책은 네모에 표시해 주세요.</p>}
      </div>
      {!moves.length && <p className="py-10 text-center text-[14px]">옮길 책이 없어요.</p>}
      {moves.length > 0 && (
        <table className="w-full table-fixed border-collapse">
          <colgroup>
            <col className="w-[58px]" />
            <col className="w-[44%]" />
            <col />
          </colgroup>
          {
            // 머리글은 쪽이 넘어갈 때마다 다시 인쇄된다
          }
          <thead className="text-[11px] text-left text-[#555]">
            <tr>
              <th className="py-1 font-semibold">순서</th>
              <th className="py-1 font-semibold">옮길 책</th>
              <th className="py-1 font-semibold">꽂을 자리</th>
            </tr>
          </thead>
          {cells.map((c) => (
            <tbody key={c.id} className="break-inside-avoid">
              <tr className="break-after-avoid">
                <th colSpan={3} className="border-t-2 border-black bg-[#eee] px-2 py-1 text-left text-[14px] font-bold">
                  {describeCell(c, shelves)} <span className="ml-1 text-[12px] font-medium text-[#555]">{r.moves.get(c.id)!.length}권</span>
                </th>
              </tr>
              {r.moves.get(c.id)!.map((m, i) => {
                const near = m.after ?? (m.kind === 'otherCell' ? m.before : undefined)
                return (
                  <tr key={m.barcode} className="break-inside-avoid border-b border-[#bbb] align-top">
                    <td className="py-1.5 pl-2">
                      <span className="flex items-center gap-2">
                        <span className="w-[15px] h-[15px] border-[1.5px] border-black rounded-[3px]" />
                        <b className="mono">{i + 1}</b>
                      </span>
                    </td>
                    <td className="py-1.5 pr-4">
                      <BookLine book={books.get(m.barcode)} />
                    </td>
                    <td className="py-1.5">
                      {m.kind === 'otherCell' && <span className="inline-block mb-0.5 px-1.5 border-[1.5px] border-black rounded-[4px] text-[13px] font-bold">→ {describeCell(parseCellId(m.targetCellId!), shelves)}</span>}
                      <span className="flex gap-2.5">
                        {m.kind === 'misordered' && <span className="w-[74px] shrink-0 whitespace-nowrap text-[13px] leading-[19px] font-bold">{m.steps ? `${m.steps}권 ${m.dir === '앞' ? '앞으로' : '뒤로'}` : '이 칸'}</span>}
                        <span className="min-w-0">{near ? <BookLine book={books.get(near)} tail={m.after ? '다음에' : '앞에'} /> : <b className="text-[14px]">칸 맨 앞에</b>}</span>
                      </span>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          ))}
        </table>
      )}
    </section>
  )
}

// 서가에서는 책등의 청구기호로 책을 찾으므로 서명보다 크게 적는다
function BookLine({ book, tail }: { book?: Book; tail?: string }) {
  return (
    <>
      <span className="block mono text-[14px] font-bold">
        {book?.callNumber} {tail && <span className="text-[12px] font-semibold">{tail}</span>}
      </span>
      <span className="line-clamp-2 text-[#333]">{book?.title}</span>
    </>
  )
}
