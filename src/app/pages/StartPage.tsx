import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { useApp, editRoom, importBooks, settledBooks, lastListFile, createRoom, selectRoom, setPage, startScan, currentRoom, deleteRoom, mergeRooms } from '../store'
import { ColorPicker, freshColor, roomColor } from '../components/RoomColor'
import { useSpan } from '../components/useSpan'
import { AutoHeight, ConfirmDialog, CountUp, Icon, Spinner, cx, nth, toast, usePresence } from '../../shared/ui'
import { useImport } from '../components/useImport'
import { cellId, describeCell, faceName, faceSequence, nextCell } from '../../core/layout/traverse'
import type { CellRef, Room, Shelf } from '../../core/types'
import { cellProblem } from '../../core/judge/cell'
import { fitFaces } from './mapFit'

export function StartPage() {
  const rooms = useApp((s) => s.rooms)
  const room = useApp(currentRoom)
  const books = useApp((s) => s.books)
  const shelves = useApp((s) => s.shelves)
  const cells = useApp((s) => s.cells)
  const current = useApp((s) => s.current)
  const size = useApp((s) => s.settings.defaultShelfSize)
  const { loading, setLoading, dragging, drop, pickFile, reopen, dialog } = useImport()
  const lock = loading ? 'opacity-50 transition-opacity duration-300' : 'transition-opacity duration-300'
  const [clearing, setClearing] = useState(false)
  const [settled, setSettled] = useState<string[]>([]) // 신착DB로 더한 책
  const [listFile, setListFile] = useState('') // 지금 도서 목록을 불러온 파일 이름
  useEffect(() => void lastListFile().then((f) => setListFile(f?.name ?? '')), [books])
  useEffect(() => void settledBooks().then(setSettled), [books, cells])
  const [adding, setAdding] = useState(rooms.length === 0)
  const form = usePresence(adding, 240) // 접히는 애니메이션이 끝날 때까지 폼을 남겨 둔다
  const [name, setName] = useState('')
  const [picked, setPicked] = useState('') // 새 자료실에 고른 색. 비어 있으면 아직 안 쓴 색을 권한다
  const color = picked || freshColor(rooms)
  const [removing, setRemoving] = useState<Room | null>(null)
  const [picks, setPicks] = useState<string[] | null>(null) // 합칠 자료실을 누른 순서대로 담는다. null이면 합치는 중이 아니다
  const [merging, setMerging] = useState({ open: false, names: '' })
  const [byCell, setByCell] = useState(false)
  const picking = usePresence(!!picks, 240)
  // 합치거나 지운 자료실도 접히는 애니메이션이 끝날 때까지 목록에 남겨 둔다
  const [shown, setShown] = useState(rooms)
  const gone = shown.filter((r) => !rooms.some((x) => x.id === r.id))
  useEffect(() => {
    const t = setTimeout(() => setShown(rooms), 240)
    return () => clearTimeout(t)
  }, [rooms])
  const [renaming, setRenaming] = useState<{ id: string; name: string; color: string } | null>(null)
  const cancelRename = useRef(false) // Esc로 닫을 때 뒤따르는 blur가 저장하지 않게
  const manual = useMemo(() => [...books.values()].filter((b) => b.source === 'manual').length, [books])
  // 신착DB로 더한 책도 도서 목록에 들어 있지만 권수는 따로 센다
  const listed = useMemo(() => [...books.values()].filter((b) => b.source === 'list').length - settled.length, [books, settled])
  const arrived = useMemo(() => [...books.values()].filter((b) => b.source === 'new').length + settled.length, [books, settled])
  const span = useSpan()

  async function add() {
    if (!name.trim()) return
    await createRoom(name, color)
    setName('')
    setPicked('')
    setAdding(false)
  }

  return (
    // 스캔 화면과 같은 배치: 왼쪽 한 열, 오른쪽 위아래 두 카드
    <div className="grid grid-cols-1 gap-4 lg:h-full lg:min-h-0 lg:grid-cols-[minmax(320px,28%)_minmax(0,1fr)]">
      {
        // 자료실: 한 열을 세로로 다 쓰고 길어지면 스크롤
      }
      <section inert={!!loading} className={cx('card p-4 flex flex-col gap-3 lg:min-h-0', lock)}>
        <div className="flex items-center justify-between">
          <Heading icon="meeting_room" title="자료실" />
          <div inert={adding || !!picks} className={cx('flex items-center gap-0.5 transition-opacity duration-300', (adding || picks) && 'opacity-0')}>
            {rooms.length > 1 && (
              <button className="btn-text h-8 px-2.5 text-xs" onClick={() => setPicks([])}>
                <Icon name="drive_file_move" className="!text-[16px]" />합치기
              </button>
            )}
            <button className="btn-text h-8 px-2.5 text-xs" onClick={() => setAdding(true)}>
              <Icon name="add" className="!text-[16px]" />새 자료실
            </button>
          </div>
        </div>
        <div className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto -m-2 p-2">
          <ul className="flex flex-col -mb-2 [&>li]:mb-2 stagger">
            {[...rooms, ...gone].sort((a, b) => a.createdAt - b.createdAt).map((r, i) => {
              const leaving = gone.includes(r)
              const at = picks ? picks.indexOf(r.id) : -1
              const on = picks ? at >= 0 : r.id === room?.id
              if (renaming?.id === r.id)
                return (
                  <li key={r.id}>
                    <form
                      className="flex flex-col gap-2 rounded-2xl px-4 py-3 border-2 bg-surface animate-pop-in transition-[border-color] duration-200"
                      style={{ borderColor: renaming.color }}
                      onSubmit={(e) => {
                        e.preventDefault()
                        ;(document.activeElement as HTMLElement | null)?.blur()
                      }}
                      onKeyDown={(e) => {
                        if (e.key !== 'Escape') return
                        e.preventDefault()
                        cancelRename.current = true
                        ;(document.activeElement as HTMLElement | null)?.blur()
                      }}
                      onBlur={async (e) => {
                        if (e.currentTarget.contains(e.relatedTarget)) return // 이름과 색깔 사이를 오가는 중이다
                        const name = renaming.name.trim()
                        if (!cancelRename.current && name && (name !== r.name || renaming.color !== roomColor(r))) {
                          await editRoom(r.id, name, renaming.color)
                          toast('자료실을 수정했어요', 'ok')
                        }
                        cancelRename.current = false
                        setRenaming(null)
                      }}
                    >
                      <div className="flex items-center gap-2">
                        <Icon name="edit" className="!text-[20px] text-ink-2" />
                        <input
                          className="flex-1 min-w-0 h-9 bg-transparent font-semibold outline-none"
                          autoFocus
                          aria-label="자료실 이름"
                          value={renaming.name}
                          onChange={(e) => setRenaming({ ...renaming, name: e.target.value })}
                          onFocus={(e) => e.currentTarget.select()}
                        />
                        <span className="text-[11px] text-muted shrink-0">Enter 저장 · Esc 취소</span>
                      </div>
                      <ColorPicker value={renaming.color} onChange={(color) => setRenaming({ ...renaming, color })} />
                    </form>
                  </li>
                )
              return (
                <li key={r.id} inert={leaving} style={leaving ? { animation: 'var(--animate-grow-out)' } : nth(i)} className="relative group">
                  <button
                    onClick={() => (picks ? setPicks(on ? picks.filter((id) => id !== r.id) : [...picks, r.id]) : selectRoom(r.id))}
                    aria-pressed={on}
                    className={cx('lift w-full flex items-center gap-3 text-left rounded-2xl pl-4 pr-20 py-4 border-2', on ? 'border-(--room) bg-[color-mix(in_srgb,var(--room)_14%,var(--color-surface))]' : 'border-transparent bg-tile hover:bg-surface')}
                    style={{ '--room': roomColor(r) } as CSSProperties}
                  >
                    {at >= 0 ? (
                      <span key={at} className="w-6 h-6 rounded-full bg-(--room) text-white grid place-items-center text-sm font-bold animate-pop-in">{at + 1}</span>
                    ) : (
                      <Icon name={on ? 'radio_button_checked' : 'radio_button_unchecked'} className="!text-[24px] text-(--room) animate-pop-in" />
                    )}
                    <span className="flex-1 min-w-0">
                      <span key={r.name} className="block text-lg leading-7 font-bold truncate animate-fade-in">{r.name}</span>
                      <SubLine show={at === 0}>이 자료실로 합쳐요</SubLine>
                      <SubLine show={on && !picks && !!span}>
                        <span className="block mono text-xs leading-5 font-medium text-ink truncate">{span}</span>
                      </SubLine>
                    </span>
                  </button>
                  <span className={cx('absolute top-1/2 -translate-y-1/2 right-2 flex gap-0.5', picks && 'hidden')}>
                    <button
                      className="w-8 h-8 rounded-full grid place-items-center text-muted hover:text-primary hover:bg-soft opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-[opacity,color,background-color] duration-200"
                      onClick={() => setRenaming({ id: r.id, name: r.name, color: roomColor(r) })}
                      aria-label={`${r.name} 자료실 이름·색깔 바꾸기`}
                      title="이름·색깔 바꾸기"
                    >
                      <Icon name="edit" className="!text-[18px]" />
                    </button>
                    <button
                      className="w-8 h-8 rounded-full grid place-items-center text-muted hover:text-bad hover:bg-bad-bg opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-[opacity,color,background-color] duration-200"
                      onClick={() => setRemoving(r)}
                      aria-label={`${r.name} 자료실 삭제`}
                      title="자료실 삭제"
                    >
                      <Icon name="delete" className="!text-[18px]" />
                    </button>
                  </span>
                </li>
              )
            })}
          </ul>
          {picking.mounted && (
            <div inert={picking.leaving} className={cx('tile p-4 mt-2 flex flex-col gap-3', picking.leaving ? 'animate-grow-out' : 'animate-grow-in')}>
              <div className="flex flex-col gap-1.5 text-sm leading-6 text-ink-2 break-keep">
                <p className="font-bold text-ink">합칠 자료실을 서가 순서대로 눌러 주세요</p>
                <p>먼저 누른 자료실의 서가가 앞에 오고, 다음에 누른 자료실이 그 뒤로 이어져요. 서가 번호는 1번부터 새로 붙여요.</p>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button className="btn-ghost h-10 text-sm" onClick={() => setPicks(null)}>
                  취소
                </button>
                <button className="btn-primary h-10 text-sm" disabled={!!picks && picks.length < 2} onClick={() => setMerging({ open: true, names: picks!.map((id) => rooms.find((r) => r.id === id)?.name).join(' → ') })}>
                  합치기
                </button>
              </div>
            </div>
          )}
          {form.mounted && (
            <form
              inert={form.leaving}
              className={cx('tile p-3 flex flex-col gap-2.5', form.leaving ? 'animate-grow-out' : 'animate-grow-in', rooms.length > 0 && 'mt-2')}
              onSubmit={(e) => {
                e.preventDefault()
                void add()
              }}
            >
              <input className="field bg-surface" autoFocus aria-label="자료실 이름" placeholder="자료실 이름 (예: 제1자료실)" value={name} onChange={(e) => setName(e.target.value)} />
              <ColorPicker value={color} onChange={setPicked} />
              <div className="flex items-center gap-2">
                {rooms.length > 0 && (
                  <button type="button" className="btn-text h-9 px-3 text-sm ml-auto" onClick={() => setAdding(false)}>
                    취소
                  </button>
                )}
                <button className={cx('btn-primary h-9 px-4 text-sm', rooms.length === 0 && 'ml-auto')} disabled={!name.trim()}>
                  만들기
                </button>
              </div>
            </form>
          )}
        </div>
      </section>

      <div className="flex flex-col gap-4 lg:min-h-0">
        {
          // 도서 목록
        }
        <section
          className={cx('card p-4 flex flex-col gap-3 shrink-0 outline-2 outline-dashed -outline-offset-2 transition-[outline-color] duration-300', dragging && listed > 0 ? 'outline-primary' : 'outline-transparent')}
          {...drop}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Heading icon="library_books" title="도서 목록" />
            {listed > 0 && (
              <button
                className={cx('btn h-9 px-4 text-sm', loading ? 'bg-soft text-primary disabled:opacity-100' : dragging ? 'bg-primary text-white' : 'btn-ghost')}
                onClick={pickFile}
                disabled={!!loading}
                aria-busy={!!loading}
                title="엑셀·CSV를 카드에 끌어다 놓아도 돼요. 신착DB는 신착 책 꽂기에서 불러와요."
              >
                {loading ? <Spinner className="w-4 h-4" /> : <Icon name={dragging ? 'download' : 'upload_file'} className="!text-[18px]" />}
                {loading ?? (dragging ? '놓으면 불러와요' : '새 목록 불러오기')}
              </button>
            )}
          </div>
          {
            // 숫자마다 그 책에 할 일을 같은 칸에 둔다. 좁은 화면에서는 줄을 바꾼다
          }
          <div className="flex flex-wrap gap-2.5">
            {listed > 0 ? (
              <Num label="목록에서 불러온 책" value={listed} sub={listFile} className="basis-full sm:basis-0 min-w-0 sm:min-w-48">
                <button
                  className="btn-text w-8 h-8 !rounded-full"
                  disabled={!!loading}
                  onClick={reopen}
                  aria-label="도서 목록 다시 설정하기 (열 지정·책 거르기)"
                  title="열 지정과 거를 책을 다시 정해요."
                >
                  <Icon name="tune" className="!text-[18px]" />
                </button>
                <ClearButton label="도서 목록 지우기" disabled={!!loading} onClick={() => setClearing(true)} />
              </Num>
            ) : (
              <button
                className={cx(
                  'rounded-2xl border-2 border-dashed px-4 py-2.5 min-h-20 grow basis-full sm:basis-0 min-w-0 flex items-center justify-center gap-3 text-left transition-[background-color,border-color,color] duration-300',
                  dragging ? 'border-primary bg-soft text-primary' : 'border-primary/60 bg-soft/50 text-primary hover:border-primary',
                )}
                onClick={pickFile}
                disabled={!!loading}
                aria-busy={!!loading}
              >
                {loading ? <Spinner className="w-7 h-7 shrink-0" /> : <Icon name={dragging ? 'download' : 'upload_file'} className={cx('!text-[28px] shrink-0', dragging && 'animate-bounce')} />}
                <span key={loading} className="text-sm leading-5 animate-fade-in">
                  <span className="block font-semibold">{loading ?? (dragging ? '놓으면 불러와요' : '목록 불러오기')}</span>
                  <span className="block text-xs opacity-80">{loading ? '책이 많으면 조금 걸려요.' : '엑셀·CSV를 끌어다 놓아도 돼요.'}</span>
                </span>
              </button>
            )}
            {listed + manual + arrived > 0 && (
              <>
                <Num label="직접 추가한 책" value={manual} className="sm:basis-0" />
                {
                  // 신착 책은 권수만 보여 주고 할 일은 신착 책 꽂기에서 한다
                }
                <Num label="새로 들어온 책" value={arrived} className="sm:basis-0">
                  {arrived > 0 && (
                    <button className="btn-text h-9 px-3 text-sm" disabled={!!loading || !room} onClick={() => setPage('arrivals')}>
                      신착 책 꽂기 <Icon name="arrow_forward" className="!text-[18px]" />
                    </button>
                  )}
                </Num>
              </>
            )}
          </div>
          {dialog}
        </section>

        {
          // 스캔: 미리보기(서가가 있으면 칸 상태) · 시작
        }
        <section inert={!!loading} className={cx('card p-4 flex flex-col gap-4 lg:flex-1 lg:min-h-0', lock)}>
          <Heading icon="barcode_scanner" title="스캔 현황" />
          <div className="flex-1 min-h-0 lg:overflow-y-auto">{shelves.length ? <RoomMap /> : <ShelfPreview rows={size.rows} cols={size.cols} />}</div>
          <div className="flex flex-wrap items-center gap-4 border-t border-line pt-4">
            <div key={room?.id} className="flex-1 min-w-[180px] text-sm animate-fade-up">
              {!room ? (
                <span className="text-muted">먼저 자료실을 만들거나 골라 주세요.</span>
              ) : current && shelves.length > 0 ? (
                <>
                  <div className="label">이어서 스캔할 곳</div>
                  <div className="font-bold mt-0.5">{describeCell(current, shelves)}</div>
                </>
              ) : (
                <span className="text-ink-2">1번 서가 앞면 1칸 1단부터 시작해요.</span>
              )}
            </div>
            <button data-quest="start" className="btn-primary h-12 px-8 text-base group" disabled={!room} onClick={() => void startScan()}>
              {shelves.length ? '이어서 스캔하기' : '스캔 시작하기'}
              <Icon name="arrow_forward" className="transition-transform duration-300 group-hover:translate-x-1" />
            </button>
          </div>
        </section>
      </div>

      <ConfirmDialog
        open={!!removing}
        title={`${removing?.name ?? ''} 자료실 삭제`}
        message="이 자료실의 서가 구성, 스캔 기록, 경계 조정 기록이 모두 지워지고 되돌릴 수 없어요. 도서 목록과 직접 추가한 책은 남아요."
        onConfirm={async () => {
          await deleteRoom(removing!.id)
          toast(`${removing!.name} 자료실을 지웠어요`, 'ok')
        }}
        onClose={() => setRemoving(null)}
      />
      <ConfirmDialog
        open={merging.open}
        title="자료실 합치기"
        message={
          <>
            {merging.names} 순서로 합쳐요. 어떻게 합칠지 골라 주세요.
            <span className="grid auto-rows-fr gap-2 my-3">
              {[
                { cell: false, label: '서가로 합치기', sub: '다음 자료실을 새 서가부터 시작해요.' },
                { cell: true, label: '칸으로 합치기', sub: '앞 자료실이 끝난 바로 다음 칸부터 이어요.\n끝에 남는 빈 서가는 지워요.' },
              ].map((o) => (
                <button
                  key={o.label}
                  type="button"
                  aria-pressed={byCell === o.cell}
                  onClick={() => setByCell(o.cell)}
                  className={cx('rounded-2xl px-4 py-3 flex items-center gap-4 text-left border-2 transition-colors duration-300', byCell === o.cell ? 'border-primary bg-soft' : 'border-transparent bg-tile hover:bg-soft')}
                >
                  <MergePreview byCell={o.cell} />
                  <span>
                    <span className="block font-bold text-ink">{o.label}</span>
                    <span className="block text-xs leading-5 whitespace-pre-line">{o.sub}</span>
                  </span>
                </button>
              ))}
            </span>
            서가 번호는 1번부터 새로 붙이고 스캔한 기록도 함께 옮겨요. 합친 뒤에는 다시 나눌 수 없어서 백업부터 저장해요.
          </>
        }
        action={{ label: '합치기', icon: 'drive_file_move' }}
        onConfirm={async () => {
          setLoading('자료실을 합치는 중이에요') // 합치는 도중에 자동 업데이트로 새로고침되지 않게 한다
          try {
            await mergeRooms(picks!, byCell)
          } finally {
            setLoading(null)
          }
          setPicks(null)
        }}
        onClose={() => setMerging({ ...merging, open: false })}
      />
      <ConfirmDialog
        open={clearing}
        title="도서 목록 지우기"
        message={`불러온 책 ${listed.toLocaleString()}권${settled.length ? `과 새로 들어온 책 ${settled.length.toLocaleString()}권` : ''}을 도서 목록에서 지워요. 모든 자료실이 같이 쓰는 목록이에요. 스캔한 기록과 직접 추가한 책은 그대로예요. 다시 쓰려면 목록 파일을 새로 불러와야 해요.`}
        onConfirm={async () => {
          await importBooks([])
          toast('도서 목록을 지웠어요', 'ok')
        }}
        onClose={() => setClearing(false)}
      />
    </div>
  )
}

// 자료실 이름 아래 한 줄. 나타날 때는 펴지고 사라질 때는 접힌다
function SubLine({ show, children }: { show: boolean; children: ReactNode }) {
  const last = useRef(children)
  if (show) last.current = children // 접히는 동안 다른 자료실의 숫자로 바뀌지 않게 마지막 내용을 둔다
  return (
    <span aria-hidden={!show} className={cx('grid transition-[grid-template-rows,opacity] duration-300 ease-[var(--ease-out)]', show ? 'grid-rows-[1fr]' : 'grid-rows-[0fr] opacity-0')}>
      <span className="min-h-0 overflow-hidden text-sm text-ink-2">{last.current}</span>
    </span>
  )
}

export function Heading({ icon, title, sub }: { icon: ReactNode; title: string; sub?: string }) {
  return (
    <div className="flex items-center gap-2.5">
      <span className="w-9 h-9 rounded-[11px] bg-soft text-primary inline-flex items-center justify-center shrink-0">
        {typeof icon === 'string' ? <Icon name={icon} /> : icon}
      </span>
      <div>
        <h2 className="font-bold">{title}</h2>
        {sub && <p className="text-xs text-ink-2">{sub}</p>}
      </div>
    </div>
  )
}

// 권수 한 칸. sub는 숫자 옆에 작게, children은 오른쪽 끝에 버튼으로 붙는다
function Num({ label, value, sub, className, children }: { label: string; value: number; sub?: string; className?: string; children?: ReactNode }) {
  return (
    <div className={cx('rounded-[14px] bg-tile px-3.5 py-2.5 grow flex items-center gap-3 animate-fade-in', className)}>
      <div className="flex-1 min-w-0">
        <div className="text-xs whitespace-nowrap text-ink-2">{label}</div>
        <div className="flex items-baseline gap-2 mt-0.5">
          <span className={cx('text-xl font-bold mono whitespace-nowrap', !value && 'text-muted')}>
            <CountUp value={value} />
            <span className={cx('text-sm font-semibold ml-0.5 font-sans', value > 0 && 'text-ink-2')}>권</span>
          </span>
          {sub && <span className="text-xs text-ink-2 truncate" title={sub}>{sub}</span>}
        </div>
      </div>
      {children && <div className="flex items-center gap-0.5 -mr-1.5">{children}</div>}
    </div>
  )
}

export function ClearButton({ label, disabled, onClick }: { label: string; disabled: boolean; onClick: () => void }) {
  return (
    <button className="btn-text w-8 h-8 !rounded-full hover:!text-bad hover:!bg-bad-bg" disabled={disabled} onClick={onClick} aria-label={label} title={label}>
      <Icon name="delete" className="!text-[17px]" />
    </button>
  )
}

// 합치기 방식을 보여 주는 그림. 서가 두 개에서 앞 자료실(파란 칸)이 끝난 뒤 다음 자료실(보라 칸)이 어디부터 차는지 되풀이해 보여 준다
function MergePreview({ byCell }: { byCell: boolean }) {
  const [used, size, more] = [7, 12, 5]
  const from = byCell ? used : size
  return (
    <span aria-hidden className="flex gap-1.5 shrink-0">
      {[0, size].map((start) => (
        <span key={start} className={cx('grid grid-rows-3 grid-flow-col gap-[3px] p-1.5 rounded-lg bg-surface ring-1 ring-line', byCell && start > 0 && 'opacity-40')}>
          {Array.from({ length: size }, (_, i) => start + i).map((n) => (
            <span key={n} className={cx('w-2.5 h-2.5 rounded-[3px]', n < used ? 'bg-primary' : 'bg-line-2')}>
              {n >= from && n < from + more && <span className="block w-full h-full rounded-[3px] bg-cell-other animate-chain" style={{ animationDelay: `${(n - from) * 0.22}s` }} />}
            </span>
          ))}
        </span>
      ))}
    </span>
  )
}

// 고른 크기대로 서가 2개를 어떤 순서로 스캔하는지 보여 준다. 실제 이동(nextCell)을 그대로 따라간다
function ShelfPreview({ rows, cols }: { rows: number; cols: number }) {
  const shelves: Shelf[] = [1, 2].map((no) => ({ id: `p${no}`, roomId: '', no, rows, cols, faces: 2 }))
  const perFace = rows * cols
  const order = new Map<string, number>() // 칸 → 그 면에서 몇 번째로 스캔하는지
  for (let r: CellRef | null = { shelfId: 'p1', face: 'A', row: 1, col: 1 }; r; r = nextCell(r, shelves)) order.set(cellId(r), (order.size % perFace) + 1)
  const faceNo = new Map(faceSequence(shelves).map((f, i) => [f.shelf.id + f.face, i + 1]))
  const small = cols > 8 || rows > 8
  return (
    <div className="tile p-5 flex flex-col gap-4 min-h-[260px]">
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-semibold">스캔 순서 미리보기</span>
        <span className="text-xs text-ink-2">동그라미는 면 순서, 칸 숫자는 스캔 순서예요. 서가 크기는 책 스캔하기의 서가 설정에서 바꿀 수 있어요.</span>
      </div>
      <div className="flex-1 min-h-0 w-full max-w-3xl [@media(max-height:760px)]:max-w-lg mx-auto grid grid-cols-2 gap-5 content-center">
        {shelves.map((s) => (
          <div key={s.id} className="flex flex-col gap-2">
            <span className="text-xs font-bold text-ink-2">{s.no}번 서가</span>
            <div className="grid grid-cols-2 gap-2">
              {(['A', 'B'] as const).map((face) => (
                <div key={face} className="bg-surface rounded-xl p-2 flex flex-col gap-1.5 ring-1 ring-line">
                  <span className="flex items-center gap-1.5 text-xs font-semibold">
                    <span className="w-5 h-5 rounded-full bg-primary text-white grid place-items-center text-[11px]">{faceNo.get(s.id + face)}</span>
                    {faceName(face)}
                  </span>
                  <div className="grid gap-[3px]" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
                    {Array.from({ length: rows * cols }, (_, i) => {
                      const n = order.get(cellId({ shelfId: s.id, face, row: Math.floor(i / cols) + 1, col: (i % cols) + 1 }))
                      return (
                        <span
                          key={i}
                          className="aspect-square rounded-[4px] grid place-items-center mono text-[10px] leading-none bg-soft text-primary"
                        >
                          {small ? '' : n}
                        </span>
                      )
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

// 스캔 화면 칸 그림과 같은 분류. 칸이 작고 글자가 없어 색은 진하게 쓴다
const CELL_LOOK = {
  done: ['bg-cell-ok', '완료'],
  misordered: ['bg-cell-mis', '순서'],
  otherCell: ['bg-cell-other', '다른 칸'],
  unknown: ['bg-cell-bad', '미등록'],
  scanning: ['bg-surface border border-dashed border-primary', '스캔 중'],
  empty: ['bg-cell-empty', '빈칸·제외'],
  none: ['bg-line', '스캔 전'],
} as const

// 지금 자료실에 저장된 칸 상태를 한눈에 보여 준다. 서가 한 면을 실제 서가 모양의 덩어리로 그리고 덩어리를 서가 순서대로 빈틈없이 이어 붙인다. 어느 칸인지는 블럭에 마우스를 올리면 보여 준다
function RoomMap() {
  const shelves = useApp((s) => s.shelves)
  const cells = useApp((s) => s.cells)
  const current = useApp((s) => s.current)
  const verdicts = useApp((s) => s.judgement.verdicts)
  const faces = useMemo(
    () => faceSequence(shelves).map(({ shelf: s, face }) => ({ cols: s.cols, blocks: Array.from({ length: s.rows * s.cols }, (_, i): CellRef => ({ shelfId: s.id, face, row: Math.floor(i / s.cols) + 1, col: (i % s.cols) + 1 })) })),
    [shelves],
  )
  const total = faces.reduce((n, f) => n + f.blocks.length, 0)
  const cols = Math.max(...shelves.map((s) => s.cols))
  // 상자 크기를 재서 모든 덩어리가 한눈에 들어오는 크기로 맞춘다
  const box = useRef<HTMLDivElement>(null)
  const [area, setArea] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const ro = new ResizeObserver(([e]) => setArea(e.contentRect))
    ro.observe(box.current!)
    return () => ro.disconnect()
  }, [])
  const { perLine, size } = fitFaces(area.width, area.height, faces.length, Math.max(...shelves.map((s) => s.rows)), cols)
  const done = [...cells.values()].filter((c) => c.status !== 'scanning').length
  const books = [...cells.values()].reduce((n, c) => n + c.barcodes.length, 0)
  const moves = [...verdicts.values()].filter((v) => v.kind === 'misordered' || v.kind === 'otherCell').length
  const curId = current ? cellId(current) : ''

  return (
    <div className="tile p-4 flex flex-col lg:flex-row gap-5 lg:min-h-0 h-full">
      {
        // contain-size: 안의 그림이 커져도 상자 크기는 그대로여야 크기를 다시 재는 일이 되풀이되지 않는다
      }
      <div ref={box} className="flex-1 min-h-60 lg:min-h-0 overflow-auto p-1 [contain:size]">
        <div className="flex flex-wrap gap-px mx-auto animate-fade-in" style={{ width: perLine * cols * size - 1 }}>
          {faces.map((f) => (
            <div key={f.blocks[0].shelfId + f.blocks[0].face} className="grid gap-px content-start" style={{ gridTemplateColumns: `repeat(${f.cols}, ${size - 1}px)`, gridAutoRows: size - 1 }}>
              {f.blocks.map((r) => {
                const id = cellId(r)
                const c = cells.get(id)
                const kind = c?.excludeSort || c?.status === 'empty' ? 'empty' : (cellProblem(c, verdicts) ?? (c?.status === 'done' ? 'done' : c?.barcodes.length ? 'scanning' : 'none'))
                const [look, name] = CELL_LOOK[kind]
                return <span key={id} title={`${describeCell(r, shelves)} · ${name}${c?.barcodes.length ? ` ${c.barcodes.length}권` : ''}`} className={cx('rounded-[2px] transition-colors duration-300', look, id === curId && 'relative z-10 outline-2 outline-sky outline-offset-1')} />
              })}
            </div>
          ))}
        </div>
      </div>
      <div className="lg:w-52 shrink-0 flex flex-col justify-between gap-4 [@media(max-height:760px)]:gap-2">
        <dl className="bg-surface rounded-xl px-3.5 py-1 ring-1 ring-line divide-y divide-line">
          <MapStat label="서가" value={<><CountUp value={shelves.length} />개</>} />
          <MapStat label="스캔한 칸" value={<><CountUp value={done} /> / <CountUp value={total} /></>} />
          <MapStat label="스캔한 책" value={<><CountUp value={books} />권</>} />
          <MapStat label="옮길 책" value={<><CountUp value={moves} />권</>} tone={moves ? 'text-mis' : undefined} />
        </dl>
        <div className="grid grid-cols-4 lg:grid-cols-2 gap-x-4 gap-y-1.5 [@media(max-height:760px)]:gap-y-0.5 text-xs text-ink-2">
          {Object.values(CELL_LOOK).map(([look, label]) => (
            <Legend key={label} look={look} label={label} />
          ))}
          <Legend look="bg-surface outline-2 outline-sky -outline-offset-2" label="지금 위치" />
        </div>
      </div>
    </div>
  )
}

function MapStat({ label, value, tone }: { label: string; value: ReactNode; tone?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-2 py-1.5 [@media(max-height:760px)]:py-0.5">
      <dt className="text-xs text-ink-2">{label}</dt>
      <dd className={cx('font-bold mono text-sm', tone)}>{value}</dd>
    </div>
  )
}

function Legend({ look, label }: { look: string; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className={cx('w-3.5 h-2.5 rounded-[3px]', look)} />
      {label}
    </span>
  )
}
