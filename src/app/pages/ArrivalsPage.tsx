import { useCallback, useEffect, useMemo, useState } from 'react'
import { useApp, clearArrivals, clearSettled, settleArrivals, settledBooks, settledSpots } from '../store'
import { SpotLines } from '../components/SpotLines'
import { ConfirmDialog, Icon, Spinner, cx, toast } from '../../shared/ui'
import { SendBubble } from '../components/SendDialog'
import { useImport } from '../components/useImport'
import { ClearButton, Heading, Num } from './StartPage'
import { SHOWN } from './ResultsPage'

// 신착 책 꽂기: 신착DB를 불러와 도서 목록에 반영하고, 꽂을 자리를 보여 주며 휴대폰에 보낸다 (FR-113, FR-716)
export function ArrivalsPage() {
  const books = useApp((s) => s.books)
  const cells = useApp((s) => s.cells)
  const { loading, dragging, drop, pickFile, dialog } = useImport(true)
  const [spots, setSpots] = useState<Awaited<ReturnType<typeof settledSpots>>>([]) // 반영했지만 아직 다 꽂았다고 하지 않은 책
  const [settling, setSettling] = useState(false)
  const [shelvedAll, setShelvedAll] = useState(false) // 앞서 반영한 책을 다 꽂았는지. 반영하는 창에서 고른다
  const [clearing, setClearing] = useState(false)
  const [clearingSettled, setClearingSettled] = useState(false)
  const [sending, setSending] = useState(false)
  const closeSending = useCallback(() => setSending(false), [])
  const arrived = useMemo(() => [...books.values()].filter((b) => b.source === 'new').length, [books])
  const todo = useMemo(() => spots.map((x) => x.barcode), [spots])

  useEffect(() => {
    let stale = false
    void settledSpots().then((x) => !stale && setSpots(x))
    return () => void (stale = true)
  }, [books, cells])

  return (
    <div className="flex flex-col gap-4 lg:h-full lg:min-h-0">
      {
        // 불러오기와 반영
      }
      <section className={cx('card p-4 flex flex-col gap-3 shrink-0 outline-2 outline-dashed -outline-offset-2 transition-[outline-color] duration-300', dragging ? 'outline-primary' : 'outline-transparent')} {...drop}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Heading icon="library_add" title="신착 책" />
          <button
            className={cx('btn h-9 px-4 text-sm', loading ? 'bg-soft text-primary disabled:opacity-100' : dragging ? 'bg-primary text-white' : 'btn-ghost')}
            onClick={pickFile}
            disabled={!!loading}
            aria-busy={!!loading}
            title="엑셀·CSV를 카드에 끌어다 놓아도 돼요."
          >
            {loading ? <Spinner className="w-4 h-4" /> : <Icon name={dragging ? 'download' : 'upload_file'} className="!text-[18px]" />}
            {loading ?? (dragging ? '놓으면 불러와요' : '신착DB 불러오기')}
          </button>
        </div>
        <Num label="반영을 기다리는 책" value={arrived} on={arrived > 0}>
          {arrived > 0 && (
            <>
              <button className="btn-primary h-9 px-3.5 text-sm" disabled={!!loading} onClick={() => (setShelvedAll(false), setSettling(true))}>
                <Icon name="library_books" className="!text-[18px]" /> 도서 목록에 반영
              </button>
              <ClearButton label="신착 책 지우기" disabled={!!loading} onClick={() => setClearing(true)} />
            </>
          )}
        </Num>
        {dialog}
      </section>

      {
        // 반영한 책과 꽂을 자리
      }
      <section className="card p-4 flex flex-col gap-3 lg:flex-1 lg:min-h-0">
        <div className="flex flex-wrap items-center justify-between gap-3 min-h-10">
          <div className="flex items-center gap-3">
            <Heading icon="shelves" title="꽂을 신착 책" />
            {spots.length > 0 && <span className="text-sm text-ink-2"><b className="mono text-ink">{spots.length.toLocaleString()}</b>권</span>}
          </div>
          {spots.length > 0 && (
            <div className="flex items-center gap-2">
              <div className="relative">
                <button className="btn-primary h-10 px-4 text-sm" disabled={!!loading} aria-haspopup="dialog" aria-expanded={sending} onClick={() => setSending(!sending)}>
                  <Icon name="qr_code_2" className="!text-[18px]" /> 휴대폰에 보내기
                </button>
                <SendBubble open={sending} todo={todo} onClose={closeSending} />
              </div>
              <ClearButton label="다 꽂은 책 비우기" disabled={!!loading} onClick={() => setClearingSettled(true)} />
            </div>
          )}
        </div>
        <div className="rounded-2xl border border-line overflow-auto lg:flex-1 lg:min-h-0">
          {spots.length ? (
            <table className="w-full text-sm text-left">
              <thead className="sticky top-0 z-10 bg-tile text-xs text-ink-2">
                <tr>
                  {['서명', '청구기호', '꽂을 자리'].map((h) => (
                    <th key={h} className="px-4 py-2 font-semibold">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {spots.slice(0, SHOWN).map(({ barcode, spot }) => (
                  <tr key={barcode}>
                    <td className="px-4 py-2.5 font-bold">{books.get(barcode)?.title}</td>
                    <td className="px-4 py-2.5 mono text-xs">{books.get(barcode)?.callNumber}</td>
                    <td className={cx('px-4 py-2.5', spot ? 'text-primary font-semibold' : 'text-ink-2')}>{spot ? <SpotLines text={spot} /> : '아직 스캔하지 않은 구간이에요. 직접 꽂아 주세요.'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="py-10 text-center text-ink-2">신착 책을 도서 목록에 반영하면 꽂을 자리가 여기에 모여요</p>
          )}
          {spots.length > SHOWN && <p className="px-4 py-2.5 text-xs text-ink-2 bg-tile">{spots.length.toLocaleString()}권 중 {SHOWN}권만 보여요. 휴대폰에는 모두 보내요.</p>}
        </div>
      </section>

      <ConfirmDialog
        open={clearing}
        title="신착 책 지우기"
        message={`신착 책 ${arrived.toLocaleString()}권을 지워요. 도서 목록과 스캔한 기록은 그대로예요. 다시 쓰려면 신착DB 파일을 새로 불러와야 해요.`}
        onConfirm={async () => {
          await clearArrivals()
          toast('신착 책을 지웠어요', 'ok')
        }}
        onClose={() => setClearing(false)}
      />
      <ConfirmDialog
        open={settling}
        title="도서 목록에 반영"
        message={
          <>
            {`신착 책 ${arrived.toLocaleString()}권을 도서 목록에 반영하고, 이미 스캔한 칸의 기록에도 청구기호 순서에 맞게 넣어요. 반영하면 꽂을 자리를 휴대폰으로 보내는 QR이 떠요. 아직 스캔하지 않은 구간의 책은 자리를 안내할 수 없어 직접 꽂아야 해요. 실제로 꽂았는지는 확인하지 않으니 QR을 받아 빠짐없이 꽂아 주세요. 반영한 뒤에는 신착 책만 따로 지울 수 없어요.`}
            {spots.length > 0 && (
              <label className="mt-4 tile p-3.5 flex items-start gap-2.5 cursor-pointer">
                <input type="checkbox" className="w-4 h-4 mt-1 accent-primary shrink-0" checked={shelvedAll} onChange={(e) => setShelvedAll(e.target.checked)} />
                <span>
                  <b className="block text-ink">전에 반영한 {spots.length.toLocaleString()}권은 다 꽂았어요</b>
                  체크하면 새 책만 QR로 보내고, 그대로 두면 함께 보내요.
                </span>
              </label>
            )}
          </>
        }
        action={{ label: '반영', icon: 'library_books' }}
        onConfirm={async () => {
          const { unknown } = await settleArrivals(shelvedAll)
          toast(`신착 책 ${arrived.toLocaleString()}권을 반영했어요${unknown ? `. ${unknown.toLocaleString()}권은 아직 스캔하지 않은 구간이라 직접 꽂아야 해요` : ''}`, 'ok')
          setSending((await settledBooks()).length > 0) // 모두 이미 스캔한 책이면 보낼 것이 없다
        }}
        onClose={() => setSettling(false)}
      />
      <ConfirmDialog
        open={clearingSettled}
        title="다 꽂은 책 비우기"
        message={`꽂을 책 ${spots.length.toLocaleString()}권을 QR로 보낼 목록에서 비워요. 도서 목록과 스캔한 기록은 그대로예요. 비운 목록은 되돌릴 수 없으니 책을 모두 꽂은 뒤에 비워 주세요.`}
        action={{ label: '비우기', icon: 'delete' }}
        onConfirm={async () => {
          await clearSettled()
          setSpots([])
          toast('꽂을 책 목록을 비웠어요', 'ok')
        }}
        onClose={() => setClearingSettled(false)}
      />
    </div>
  )
}
