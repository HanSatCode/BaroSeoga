import { useCallback, useEffect, useMemo, useState } from 'react'
import { useApp, clearArrivals, settleArrivals, settledSpots, shelve } from '../store'
import { SpotPanel } from '../components/SpotTable'
import { ConfirmDialog, Icon, Spinner, cx, toast } from '../../shared/ui'
import { ArrivalIcon } from '../components/NavIcon'
import { SendBubble } from '../components/SendDialog'
import { useImport } from '../components/useImport'
import { ClearButton, Heading } from './StartPage'

// 신착 책 꽂기: 신착DB를 불러오면 바로 도서 목록에 넣고, 자리를 아는 책은 스캔 기록에도 넣는다. 꽂을 수 있는 책과 자리를 모르는 책을 나눠 보여 준다 (FR-113, FR-716)
export function ArrivalsPage() {
  const books = useApp((s) => s.books)
  const cells = useApp((s) => s.cells)
  const { loading, dragging, drop, pickFile, dialog } = useImport(true)
  const [settled, setSettled] = useState<Awaited<ReturnType<typeof settledSpots>>>([]) // 신착DB로 더한 책. 전체 삭제할 때까지 쌓인다
  const [clearing, setClearing] = useState(false)
  const [finding, setFinding] = useState(false)
  const [sending, setSending] = useState(false)
  const closeSending = useCallback(() => setSending(false), [])
  const todo = useMemo(() => settled.filter((x) => !x.shelved).map((x) => x.barcode), [settled])
  // 왼쪽은 자리를 찾아 스캔 기록에 넣은 책, 오른쪽은 자리를 모르는 책. 꽂고 스캔하면 양쪽 모두에서 빠지고, 새로고침으로 자리를 찾으면 왼쪽으로 옮겨 간다
  const known = useMemo(() => settled.filter((x) => !x.waiting && !x.shelved), [settled])
  const unknown = useMemo(() => settled.filter((x) => x.waiting), [settled])
  const shelved = settled.length - todo.length
  // 예전 버전에서 불러오기만 하고 반영하지 않은 책(new)도 새로고침하면 들어간다
  const waiting = useMemo(() => unknown.length + [...books.values()].filter((b) => b.source === 'new').length, [unknown, books])
  const total = known.length + waiting + shelved

  useEffect(() => {
    let stale = false
    void settledSpots().then((x) => !stale && setSettled(x))
    return () => void (stale = true)
  }, [books, cells])

  async function refresh() {
    setFinding(true)
    try {
      const { placed } = await settleArrivals()
      if (placed) toast(`${placed.toLocaleString()}권의 자리를 찾았어요`, 'ok')
      else toast('아직 자리를 찾은 책이 없어요. 책이 꽂힐 구간을 스캔한 뒤 다시 눌러 주세요')
    } catch (e) {
      toast(`저장하지 못했어요. 저장 공간을 확인해 주세요: ${e instanceof Error ? e.message : e}`, 'bad')
    } finally {
      setFinding(false)
    }
  }

  return (
    <section
      className={cx('card p-4 flex flex-col gap-3 lg:h-full lg:min-h-0 outline-2 outline-dashed -outline-offset-2 transition-[outline-color] duration-300', dragging ? 'outline-primary' : 'outline-transparent')}
      {...drop}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 min-h-10">
        <div className="flex items-center gap-3">
          <Heading icon={<ArrivalIcon className="inline-block text-[24px]" />} title="새로 들어온 책" />
          {total > 0 && <span className="text-sm text-ink-2"><b className="mono text-ink">{total.toLocaleString()}</b>권</span>}
          {shelved > 0 && <span className="text-sm text-ink-2">꽂은 책 <b className="mono text-ink">{shelved.toLocaleString()}</b>권</span>}
        </div>
        <div className="flex items-center gap-2">
          <button
            className="btn-text w-10 h-10 !rounded-full"
            disabled={!!loading || finding || !waiting}
            aria-busy={finding}
            onClick={() => void refresh()}
            aria-label="새로고침"
            title={waiting ? '스캔을 더 했으면 자리를 모르던 책의 자리를 다시 찾아요' : '자리를 모르는 책이 없어요'}
          >
            {finding ? <Spinner className="w-4 h-4" /> : <Icon name="refresh" />}
          </button>
          {total > 0 && <ClearButton label="신착 책 전체 삭제" disabled={!!loading || finding} onClick={() => setClearing(true)} />}
          <button
            className={cx('btn h-10 px-4 text-sm', loading ? 'bg-soft text-primary disabled:opacity-100' : dragging ? 'bg-primary text-white' : 'btn-ghost')}
            onClick={pickFile}
            disabled={!!loading}
            aria-busy={!!loading}
            title="엑셀·CSV를 화면에 끌어다 놓아도 돼요."
          >
            {loading ? <Spinner className="w-4 h-4" /> : <Icon name={dragging ? 'download' : 'upload_file'} className="!text-[18px]" />}
            {loading ?? (dragging ? '놓으면 불러와요' : '신착DB 불러오기')}
          </button>
          {known.length > 0 && (
            <div className="relative">
              <button className="btn-primary h-10 px-4 text-sm" disabled={!!loading} aria-haspopup="dialog" aria-expanded={sending} onClick={() => setSending(!sending)}>
                <Icon name="qr_code_2" className="!text-[18px]" /> 휴대폰으로 내보내기
              </button>
              <SendBubble open={sending} todo={todo} onClose={closeSending} />
            </div>
          )}
        </div>
      </div>
      <div className="grid lg:grid-cols-[7fr_3fr] gap-3 lg:flex-1 lg:min-h-0">
        <SpotPanel
          title="꽂을 수 있는 책"
          count={known.length}
          rows={known}
          spots
          empty={shelved ? '꽂을 수 있는 책을 모두 꽂았어요.' : total ? '아직 자리를 찾은 책이 없어요.' : '신착DB를 불러오면 모든 자료실에서 꽂을 자리를 찾아 드려요.'}
          onFinish={async () => {
            await shelve(...known.map((x) => x.barcode))
            setSettled(await settledSpots())
          }}
        />
        <SpotPanel title="자리를 모르는 책" count={waiting} rows={unknown} empty={waiting ? '새로고침을 누르면 꽂을 자리를 찾아 드려요.' : '아직 스캔하지 않은 구간의 책이 여기에 모여요.'} note="꽂힐 구간을 스캔한 뒤 새로고침을 누르면 왼쪽으로 옮겨 가요. 먼저 꽂고 스캔해도 돼요." />
      </div>
      {dialog}

      <ConfirmDialog
        open={clearing}
        title="신착 책 전체 삭제"
        message={`지금까지 신착DB로 더한 책 ${total.toLocaleString()}권을 도서 목록과 스캔 기록에서 모두 지워요. 도서 목록 파일에도 있는 책은 스캔 기록에서만 빼요. 이미 꽂은 책도 지워져서 나중에 스캔하면 목록에 없는 책으로 나와요. 되돌릴 수 없고, 다시 쓰려면 신착DB를 새로 불러와야 해요.`}
        onConfirm={async () => {
          await clearArrivals()
          toast('신착 책을 모두 지웠어요', 'ok')
        }}
        onClose={() => setClearing(false)}
      />
    </section>
  )
}
