import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useApp, clearReturned, currentRoom, loadRooms, scanReturned } from '../store'
import { ConfirmDialog, Icon, cx, toast } from '../../shared/ui'
import { SendBubble } from '../components/SendDialog'
import { buildReport, type RoomData } from '../../core/export/report'
import { bookName, spotText } from '../../core/judge/text'
import { SpotLines } from '../components/SpotLines'
import { ClearButton, Heading } from './StartPage'

// 반납 책 꽂기: 돌아온 책을 스캔해 꽂을 자리를 찾고 그 자리만 휴대폰에 보낸다 (FR-510, FR-717)
export function ReturnPage() {
  const room = useApp(currentRoom)
  const books = useApp((s) => s.books)
  const settings = useApp((s) => s.settings)
  const cells = useApp((s) => s.cells)
  const returned = useApp((s) => s.returned)
  const [data, setData] = useState<RoomData[]>([])
  const [value, setValue] = useState('')
  const [last, setLast] = useState<{ barcode: string; fail?: string } | null>(null)
  const [sending, setSending] = useState(false)
  const [clearing, setClearing] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const busy = useRef<Promise<unknown>>(Promise.resolve())
  const closeSending = useCallback(() => setSending(false), [])

  useEffect(() => void loadRooms().then(setData), [cells])
  const reports = useMemo(() => data.map((d) => buildReport(d, books, settings)), [data, books, settings])

  // 서가를 따라 한 번에 돌 수 있게 칸 순서대로 늘어놓는다. 함께 반납된 책은 아직 안 꽂혀 있을 수 있어 기준으로 삼지 않는다
  const back = useMemo(() => {
    const mine = new Set(returned)
    return reports.flatMap((r) =>
      r.ordered.flatMap((c) =>
        c.barcodes.filter((b) => mine.has(b)).map((barcode) => {
          const move = r.moves.get(c.id)?.find((m) => m.barcode === barcode)
          const spot = spotText(barcode, c, move, (b) => !mine.has(b) && r.judgement.verdicts.get(b)?.kind === 'ok', books, r.data.shelves)
          return { barcode, spot: r.data.room.id === room?.id ? spot : `${r.data.room.name} / ${spot}` }
        }),
      ),
    )
  }, [reports, returned, books, room?.id])
  const todo = useMemo(() => back.map((x) => x.barcode), [back])
  const spot = last && back.find((x) => x.barcode === last.barcode)?.spot

  // 다른 곳을 눌러도 바로 이어서 스캔할 수 있게 입력 칸으로 돌아온다. 창이 열려 있으면 그냥 둔다
  useEffect(() => {
    const focus = () => setTimeout(() => !document.querySelector('[role=dialog]') && input.current?.focus({ preventScroll: true }), 250)
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && focus() // Esc로 창을 닫으면 창을 연 버튼에 커서가 남는다
    document.addEventListener('pointerup', focus)
    document.addEventListener('keyup', esc)
    return () => {
      document.removeEventListener('pointerup', focus)
      document.removeEventListener('keyup', esc)
    }
  }, [])

  const onEnter = () => {
    const v = value
    setValue('')
    if (!v.trim()) return
    // 스캐너는 아주 빠르게 연달아 들어오므로 저장이 끝난 뒤 다음 것을 처리한다
    busy.current = busy.current.then(async () => setLast(await scanReturned(v))).catch(() => toast('저장하지 못했어요. 저장 공간을 확인하고 다시 스캔해 주세요', 'bad'))
  }

  return (
    <section className="card p-4 flex flex-col gap-3 lg:h-full lg:min-h-0">
      <div className="flex flex-wrap items-center justify-between gap-3 min-h-10">
        <div className="flex items-center gap-3">
          <Heading icon="assignment_return" title="반납 책" />
          {back.length > 0 && <span className="text-sm text-ink-2"><b className="mono text-ink">{back.length.toLocaleString()}</b>권</span>}
        </div>
        {back.length > 0 && (
          <div className="flex items-center gap-2">
            <div className="relative">
              {
                // 누를 때 입력 칸의 커서를 빼앗지 않는다. 빼앗으면 다음 스캔의 Enter가 이 버튼을 누른다
              }
              <button className="btn-primary h-10 px-4 text-sm" aria-haspopup="dialog" aria-expanded={sending} onMouseDown={(e) => e.preventDefault()} onClick={() => setSending(!sending)}>
                <Icon name="qr_code_2" className="!text-[18px]" /> 휴대폰에 보내기
              </button>
              <SendBubble open={sending} todo={todo} returned onClose={closeSending} />
            </div>
            <ClearButton label="다 꽂은 책 비우기" disabled={false} onClick={() => setClearing(true)} />
          </div>
        )}
      </div>
      <span className="relative flex items-center shrink-0">
        <Icon name="barcode_scanner" className="!text-[20px] absolute left-3.5 text-primary" />
        <input
          ref={input}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.repeat) return
            e.preventDefault()
            onEnter()
          }}
          autoFocus
          autoComplete="off"
          spellCheck={false}
          aria-label="반납 책 바코드 입력"
          placeholder="반납된 책의 바코드를 스캔해 주세요"
          className="w-full h-11 rounded-xl bg-tile border-2 border-line-2 px-11 text-center mono text-base placeholder:font-sans placeholder:text-sm placeholder:text-muted focus:outline-none focus:bg-surface focus:border-primary"
        />
      </span>
      <p role="status" className="min-h-6 px-1">
        {last ? (
          <span key={last.barcode + last.fail} className={cx('flex items-start gap-1.5 font-semibold animate-fade-in', last.fail ? 'text-bad' : 'text-primary')}>
            <Icon name={last.fail ? 'error' : 'check_circle'} className="!text-[20px]" />
            {last.fail ?? (
              <span>
                {bookName(books, last.barcode)}
                {spot && <SpotLines text={spot} />}
              </span>
            )}
          </span>
        ) : (
          <span className="text-sm text-ink-2">스캔하면 꽂을 자리를 알려 드려요. 점검할 때 스캔하지 못한 책은 기록의 제자리에도 들어가요.</span>
        )}
      </p>
      <div className="rounded-2xl border border-line overflow-auto lg:flex-1 lg:min-h-0">
        {back.length ? (
          <table className="w-full text-sm text-left">
            <thead className="sticky top-0 z-10 bg-tile text-xs text-ink-2">
              <tr>
                {['서명', '청구기호', '꽂을 자리'].map((h) => (
                  <th key={h} className="px-4 py-2 font-semibold">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {back.map(({ barcode, spot }) => (
                <tr key={barcode} className={cx('transition-colors duration-300', barcode === last?.barcode && 'bg-soft')}>
                  <td className="px-4 py-2.5 font-bold">{books.get(barcode)?.title}</td>
                  <td className="px-4 py-2.5 mono text-xs">{books.get(barcode)?.callNumber}</td>
                  <td className="px-4 py-2.5 text-primary"><SpotLines text={spot} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="py-10 text-center text-ink-2">책을 스캔하면 꽂을 자리가 서가 순서대로 모여요</p>
        )}
      </div>
      <ConfirmDialog
        open={clearing}
        title="다 꽂은 책 비우기"
        message={`반납 책 ${back.length.toLocaleString()}권을 이 목록에서 비워요. 스캔한 기록은 그대로예요. 책을 모두 꽂은 뒤에 비워 주세요.`}
        action={{ label: '비우기', icon: 'delete' }}
        onConfirm={async () => {
          await clearReturned()
          setLast(null)
          toast('반납 목록을 비웠어요', 'ok')
        }}
        onClose={() => setClearing(false)}
      />
    </section>
  )
}
