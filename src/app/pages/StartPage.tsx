import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { fitColumns, MAX_CELL, trackWidth } from './mapFit'
import { useApp, saveSettings, renameRoom, importBooks, lastListFile, rememberListFile, createRoom, selectRoom, startScan, currentRoom, deleteRoom, mergeRooms, gotoCell, orderedCells, setPage } from '../store'
import { AutoHeight, ConfirmDialog, CountUp, Icon, Spinner, Switch, cx, nth, toast, usePresence } from '../../shared/ui'
import { ImportDialog, importDefaults, readInWorker, type Table } from '../components/ImportDialog'
import { analyze } from '../../core/input/importer'
import { cellId, describeCell, faceName, faceSequence, nextCell, usableRows } from '../../core/layout/traverse'
import type { Book, CellRef, Room, Shelf } from '../../core/types'
import { inRoom } from '../../core/export/report'
import { cellProblem } from '../../core/judge/cell'

const SIZES = [{ id: '6x6', rows: 6, cols: 6 }] as const

export function StartPage() {
  const rooms = useApp((s) => s.rooms)
  const room = useApp(currentRoom)
  const books = useApp((s) => s.books)
  const shelves = useApp((s) => s.shelves)
  const cells = useApp((s) => s.cells)
  const current = useApp((s) => s.current)
  const settings = useApp((s) => s.settings)
  const def = settings.defaultShelfSize
  const [importOpen, setImportOpen] = useState(false)
  const [table, setTable] = useState<(Table & { file: File; roomId?: string }) | null>(null) // 마지막으로 읽은 목록 파일
  // 읽기·저장 중 표시는 팝업 대신 도서 목록 카드에서. 앱 전체가 알도록 스토어에 둔다
  const loading = useApp((s) => s.busy)
  const setLoading = (busy: string | null) => useApp.setState({ busy })
  const lock = loading ? 'opacity-50 transition-opacity duration-300' : 'transition-opacity duration-300'
  const [dragging, setDragging] = useState(false)
  const [clearing, setClearing] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const forceDialog = useRef(false) // 톱니바퀴로 고른 파일은 바로 불러오지 않고 열 맞추기 창으로
  async function openFile(f?: File, stored = false) {
    if (!f || loading) return
    setLoading('목록을 읽는 중이에요')
    let rows: string[][]
    try {
      rows = await readInWorker(f)
      if (!stored) await rememberListFile(f)
    } catch (e) {
      setLoading(null)
      return toast(`읽지 못했어요: ${e instanceof Error ? e.message : e}`, 'bad')
    }
    const d = importDefaults(rows)
    const result = d.missing.length || forceDialog.current ? null : analyze(rows, d.headerRow, d.mapping, { types: d.types, locations: null })
    forceDialog.current = false
    setTable({ name: f.name, rows, file: f, roomId: room?.id })
    // 열을 다 찾았으면 창 없이 바로 불러온다. 못 찾은 열이 있거나 불러올 책이 없을 때만 열 맞추기 창을 띄운다
    if (!result?.books.length) {
      setLoading(null)
      setImportOpen(true)
      if (d.missing.length) toast('열 이름을 찾지 못했어요. 어느 열인지 골라 주세요')
      return
    }
    await saveList(result.books, result.errors.length)
  }
  async function saveList(list: Book[], skipped = 0) {
    setImportOpen(false)
    setLoading('저장하는 중이에요')
    try {
      await importBooks(list)
      toast(`${list.length.toLocaleString()}권을 불러왔어요${skipped ? ` (문제 있는 ${skipped.toLocaleString()}행은 뺐어요)` : ''}`, 'ok')
    } catch (e) {
      toast(`목록을 저장하지 못했어요. 저장 공간을 확인해 주세요: ${e instanceof Error ? e.message : e}`, 'bad')
    } finally {
      setLoading(null)
    }
  }
  const [adding, setAdding] = useState(rooms.length === 0)
  const form = usePresence(adding, 240) // 접히는 애니메이션이 끝날 때까지 폼을 남겨 둔다
  const [name, setName] = useState('')
  const presetId = SIZES.find((s) => s.rows === def.rows && s.cols === def.cols)?.id ?? 'custom'
  const [sizeId, setSizeId] = useState<string>(presetId)
  const [custom, setCustom] = useState(def)
  const size = sizeId === 'custom' ? custom : SIZES.find((s) => s.id === sizeId)!
  // 어느 버튼으로 시작해도 고른 크기로 만들도록 고르는 순간 저장한다 (FR-412)
  const saveSize = ({ rows, cols }: { rows: number; cols: number }) => void saveSettings({ defaultShelfSize: { rows, cols } })
  const editCustom = (patch: Partial<typeof custom>) => {
    const next = { ...custom, ...patch }
    setCustom(next)
    saveSize(next)
  }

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
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null)
  const cancelRename = useRef(false) // Esc로 닫을 때 뒤따르는 blur가 저장하지 않게
  const manual = useMemo(() => [...books.values()].filter((b) => b.source === 'manual').length, [books])
  const listed = useMemo(() => [...books.values()].filter((b) => b.source === 'list' && inRoom(b, room?.id ?? null)).length, [books, room])
  const scanned = useMemo(() => [...cells.values()].reduce((n, c) => n + c.barcodes.length, 0), [cells])

  async function add() {
    if (!name.trim()) return
    await createRoom(name)
    setName('')
    setAdding(false)
  }

  return (
    <div className="grid grid-cols-1 gap-4 lg:h-full lg:min-h-0 lg:grid-cols-[576px_minmax(0,1fr)] xl:grid-cols-[696px_minmax(0,1fr)]">
      <div className="flex flex-col gap-4 lg:min-h-0 lg:grid lg:grid-cols-[300px_minmax(0,1fr)] xl:grid-cols-[390px_minmax(0,1fr)]">
        {/* 자료실: 한 열을 세로로 다 쓰고 길어지면 스크롤 */}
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
                        className="flex items-center gap-2 rounded-2xl px-4 py-3 border-2 border-primary bg-surface shadow-[0_0_0_4px_rgb(0_170_202/0.15)] animate-pop-in"
                        onSubmit={(e) => {
                          e.preventDefault()
                          e.currentTarget.querySelector('input')?.blur()
                        }}
                      >
                        <Icon name="edit" className="!text-[20px] text-primary" />
                        <input
                          className="flex-1 min-w-0 h-9 bg-transparent font-semibold outline-none"
                          autoFocus
                          aria-label="자료실 이름"
                          value={renaming.name}
                          onChange={(e) => setRenaming({ ...renaming, name: e.target.value })}
                          onFocus={(e) => e.currentTarget.select()}
                          onKeyDown={(e) => {
                            if (e.key !== 'Escape') return
                            e.preventDefault()
                            cancelRename.current = true
                            e.currentTarget.blur()
                          }}
                          onBlur={async () => {
                            if (!cancelRename.current && renaming.name.trim() && renaming.name.trim() !== r.name) {
                              await renameRoom(r.id, renaming.name)
                              toast('자료실 이름을 바꿨어요', 'ok')
                            }
                            cancelRename.current = false
                            setRenaming(null)
                          }}
                        />
                        <span className="text-[11px] text-muted shrink-0">Enter 저장 · Esc 취소</span>
                      </form>
                    </li>
                  )
                return (
                  <li key={r.id} inert={leaving} style={leaving ? { animation: 'var(--animate-grow-out)' } : nth(i)} className="relative group">
                    <button
                      onClick={() => (picks ? setPicks(on ? picks.filter((id) => id !== r.id) : [...picks, r.id]) : selectRoom(r.id))}
                      aria-pressed={on}
                      className={cx('lift w-full flex items-center gap-3 text-left rounded-2xl pl-4 pr-20 py-4 border-2', on ? 'border-primary bg-soft' : 'border-transparent bg-tile hover:bg-surface')}
                    >
                      {at >= 0 ? (
                        <span key={at} className="w-6 h-6 rounded-full bg-primary text-white grid place-items-center text-sm font-bold animate-pop-in">{at + 1}</span>
                      ) : (
                        <Icon name={on ? 'radio_button_checked' : 'radio_button_unchecked'} className={cx('!text-[24px] transition-colors animate-pop-in', on ? 'text-primary' : 'text-muted')} />
                      )}
                      <span className="flex-1 min-w-0">
                        <span key={r.name} className="block text-lg leading-7 font-bold truncate animate-fade-in">{r.name}</span>
                        <SubLine show={at === 0}>이 자료실로 합쳐요</SubLine>
                        <SubLine show={on && !picks}>서가 {shelves.length}개 · {scanned.toLocaleString()}권 찍음</SubLine>
                      </span>
                    </button>
                    <span className={cx('absolute top-1/2 -translate-y-1/2 right-2 flex gap-0.5', picks && 'hidden')}>
                      <button
                        className="w-8 h-8 rounded-full grid place-items-center text-muted hover:text-primary hover:bg-soft opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-[opacity,color,background-color] duration-200"
                        onClick={() => setRenaming({ id: r.id, name: r.name })}
                        aria-label={`${r.name} 자료실 이름 바꾸기`}
                        title="이름 바꾸기"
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
              <div inert={picking.leaving} className={cx('tile p-3 mt-2 flex flex-col gap-2.5', picking.leaving ? 'animate-grow-out' : 'animate-grow-in')}>
                <p className="text-sm text-ink-2">서가 순서대로 자료실을 눌러 주세요. 누른 순서대로 1번 서가부터 번호를 붙여요.</p>
                <div className="flex items-center gap-2">
                  <button className="btn-text h-9 px-3 text-sm ml-auto" onClick={() => setPicks(null)}>
                    취소
                  </button>
                  <button className="btn-primary h-9 px-4 text-sm" disabled={!!picks && picks.length < 2} onClick={() => setMerging({ open: true, names: picks!.map((id) => rooms.find((r) => r.id === id)?.name).join(' → ') })}>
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

        <div className="flex flex-col gap-4 shrink-0 lg:min-h-0 lg:overflow-y-auto lg:-m-1 lg:p-1">
        {/* 서가 설정: 크기 · 맨 아랫단 */}
        <section inert={!!loading} className={cx('card p-4 flex flex-col gap-3 shrink-0', lock)}>
          <Heading icon="grid_view" title="서가 설정" />
          <div className="grid grid-cols-2 gap-2.5">
            {[...SIZES, { id: 'custom', rows: custom.rows, cols: custom.cols }].map((s) => {
              const on = sizeId === s.id
              return (
                <button key={s.id} onClick={() => (setSizeId(s.id), saveSize(s))} aria-pressed={on} className={cx('lift rounded-2xl p-3 border-2 flex flex-col items-center gap-2', on ? 'border-primary bg-soft' : 'border-transparent bg-tile hover:bg-surface')}>
                  <MiniGrid rows={Math.min(s.rows, 8)} cols={Math.min(s.cols, 8)} on={on} />
                  <span className="text-sm font-bold">{s.id === 'custom' ? '직접 입력' : `${s.rows}단 × ${s.cols}칸`}</span>
                </button>
              )
            })}
          </div>
          {/* 직접 입력 칸: 높이가 0↔제 높이로 접히고 펴지며 서서히 나타나고 사라진다. 접힐 때는 위 간격(gap-3)도 함께 없앤다 */}
          <div inert={sizeId !== 'custom'} className={cx('grid transition-[grid-template-rows,opacity,margin] duration-300 ease-[var(--ease-out)]', sizeId === 'custom' ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0 -mt-3')}>
            <div className="min-h-0 overflow-hidden -m-1">
              <div className="grid grid-cols-2 gap-2.5 p-1">
                <label className="flex flex-col gap-1">
                  <span className="label">단 수</span>
                  <input className="field" type="number" min={1} max={20} value={custom.rows} onChange={(e) => editCustom({ rows: Math.max(1, Number(e.target.value)) })} />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="label">칸 수</span>
                  <input className="field" type="number" min={1} max={20} value={custom.cols} onChange={(e) => editCustom({ cols: Math.max(1, Number(e.target.value)) })} />
                </label>
              </div>
            </div>
          </div>
          <div className="tile px-4 py-1 divide-y divide-line">
            <Row label="맨 아랫단 비우기" sub="찍을 때 맨 아랫단은 건너뛰어요.">
              <Switch label="맨 아랫단 비움" checked={settings.skipBottomRow} onChange={(v) => saveSettings({ skipBottomRow: v })} />
            </Row>
          </div>
        </section>

        {/* 도서 목록 */}
        <section
          className="card p-4 flex flex-col gap-3 shrink-0"
          onDragOver={(e) => {
            if (!e.dataTransfer.types.includes('Files')) return
            e.preventDefault()
            setDragging(true)
          }}
          onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDragging(false)}
          onDrop={(e) => {
            if (!e.dataTransfer.types.includes('Files')) return
            e.preventDefault()
            setDragging(false)
            forceDialog.current = false
            void openFile(e.dataTransfer.files[0])
          }}
        >
          <div className="flex items-center justify-between">
            <Heading icon="library_books" title="도서 목록" />
            <div className="flex items-center gap-0.5">
              {listed > 0 && (
                <button className="btn-text h-8 px-2.5 text-xs hover:!text-bad hover:!bg-bad-bg animate-fade-in" disabled={!!loading} onClick={() => setClearing(true)}>
                  <Icon name="delete" className="!text-[16px]" />목록 지우기
                </button>
              )}
              {/* 목록을 불러오기 전에는 맞출 열이 없어 숨긴다 */}
              {listed > 0 && (
              <button
                className="btn-text w-8 h-8 !rounded-full group animate-pop-in"
                disabled={!!loading}
                onClick={() => {
                  if (table && table.roomId === room?.id) return setImportOpen(true)
                  forceDialog.current = true
                  // 새로고침 뒤에는 저장해 둔 원본을 다시 읽는다. 없으면 파일을 고른다
                  void lastListFile().then((f) => (f ? openFile(f, true) : fileRef.current?.click()))
                }}
                aria-label="도서 목록 다시 설정하기 (열 지정·책 거르기)"
                title="열 지정과 거를 책을 다시 정해요."
              >
                <Icon name="settings" className="!text-[18px] transition-transform duration-500 ease-[var(--ease-out)] group-hover:rotate-90" />
              </button>
              )}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <Num label="목록에서 불러온 책" value={listed} />
            <Num label="직접 추가한 책" value={manual} />
          </div>
          <button
            className={cx(
              'rounded-xl border-2 border-dashed px-4 py-2.5 flex items-center gap-3 text-left transition-[background-color,border-color,color,transform,translate,scale] duration-300 ease-[var(--ease-spring)]',
              dragging ? 'border-primary bg-soft text-primary scale-[1.02]' : listed ? 'border-line-2 text-ink-2 hover:border-primary hover:text-primary' : 'border-primary/60 bg-soft/50 text-primary hover:border-primary',
            )}
            onClick={() => {
              forceDialog.current = false
              fileRef.current?.click()
            }}
            disabled={!!loading}
            aria-busy={!!loading}
          >
            {loading ? (
              <>
                <Spinner className="w-6 h-6 shrink-0" />
                <span key={loading} className="text-sm leading-5 animate-fade-in">
                  <span className="block font-semibold">{loading}</span>
                  <span className="block text-xs opacity-80">목록이 크면 몇 초 걸려요.</span>
                </span>
              </>
            ) : (
              <>
                <Icon name={dragging ? 'download' : 'upload_file'} className={cx('!text-[24px] shrink-0', dragging && 'animate-bounce')} />
                <span className="text-sm leading-5">
                  <span className="block font-semibold">{dragging ? '놓으면 불러와요' : listed ? '새 목록으로 바꾸기' : '목록 불러오기'}</span>
                  <span className="block text-xs opacity-80">엑셀·CSV를 끌어다 놓아도 돼요.</span>
                </span>
              </>
            )}
          </button>
          <input ref={fileRef} type="file" accept=".xlsx,.csv,.txt" hidden onChange={(e) => (void openFile(e.target.files?.[0]), (e.target.value = ''))} />
        </section>

        <section inert={!!loading} className={cx('card p-4 flex flex-col gap-3 shrink-0 lg:flex-1 lg:shrink lg:min-h-[150px]', lock)}>
          <Heading icon="list_alt" title="최근 찍은 칸" />
          <RecentCells />
        </section>
        </div>
      </div>

      {/* 스캔: 미리보기(서가가 있으면 칸 상태) · 시작 */}
      <section inert={!!loading} className={cx('card p-4 flex flex-col gap-4 lg:min-h-0', lock)}>
        <Heading icon="barcode_scanner" title="스캔" />
        <div className="flex-1 min-h-0">{shelves.length ? <RoomMap /> : <ShelfPreview rows={size.rows} cols={size.cols} skipBottomRow={settings.skipBottomRow} />}</div>
        <div className="flex flex-wrap items-center gap-4 border-t border-line pt-4">
          <div key={room?.id} className="flex-1 min-w-[180px] text-sm animate-fade-up">
            {!room ? (
              <span className="text-muted">먼저 자료실을 만들거나 골라 주세요.</span>
            ) : current && shelves.length > 0 ? (
              <>
                <div className="label">이어서 찍을 곳</div>
                <div className="font-bold mt-0.5">{describeCell(current, shelves)}</div>
              </>
            ) : (
              <span className="text-ink-2">1번 서가 앞면 1칸 1단부터 시작해요.</span>
            )}
          </div>
          <button className="btn-primary h-12 px-8 text-base group" disabled={!room} onClick={() => void startScan()}>
            {shelves.length ? '이어서 스캔하기' : '스캔 시작하기'}
            <Icon name="arrow_forward" className="transition-transform duration-300 group-hover:translate-x-1" />
          </button>
        </div>
      </section>

      <ConfirmDialog
        open={!!removing}
        title={`${removing?.name ?? ''} 자료실 삭제`}
        message="이 자료실의 서가 구성, 스캔 기록, 경계 조정 기록, 불러온 도서 목록이 모두 지워지고 되돌릴 수 없어요. 직접 추가한 책은 남아요."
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
            {merging.names} 순서로 합쳐요. 어떻게 이을지 골라 주세요.
            <span className="relative grid auto-rows-fr gap-2 my-3">
              {/* 고른 쪽으로 미끄러지는 선택 표시 */}
              <span aria-hidden className={cx('absolute z-10 inset-x-0 top-0 h-[calc(50%-4px)] rounded-2xl border-2 border-primary bg-primary/10 pointer-events-none transition-transform duration-300 ease-[var(--ease-out)]', byCell && 'translate-y-[calc(100%+8px)]')} />
              {[
                { cell: false, label: '서가로 잇기', sub: '다음 자료실을 새 서가부터 시작해요.' },
                { cell: true, label: '칸으로 잇기', sub: '앞 자료실이 끝난 바로 다음 칸부터 이어요.\n끝에 남는 빈 서가는 지워요.' },
              ].map((o) => (
                <button
                  key={o.label}
                  type="button"
                  aria-pressed={byCell === o.cell}
                  onClick={() => setByCell(o.cell)}
                  className="rounded-2xl px-4 py-3 flex items-center gap-4 text-left bg-tile hover:bg-soft transition-colors duration-200"
                >
                  <MergePreview byCell={o.cell} />
                  <span>
                    <span className="block font-bold text-ink">{o.label}</span>
                    <span className="block text-xs leading-5 whitespace-pre-line">{o.sub}</span>
                  </span>
                </button>
              ))}
            </span>
            서가 번호는 1번부터 새로 붙이고 찍은 기록과 도서 목록도 함께 옮겨요. 합친 뒤에는 다시 나눌 수 없어서 백업부터 저장해요.
          </>
        }
        action={{ label: '합치기', icon: 'drive_file_move' }}
        onConfirm={async () => {
          await mergeRooms(picks!, byCell)
          setPicks(null)
          setTable(null) // 합치기 전에 읽은 목록을 다시 적용하면 다른 자료실 책이 빠진다
        }}
        onClose={() => setMerging({ ...merging, open: false })}
      />
      <ImportDialog
        open={importOpen}
        table={table}
        onClose={() => setImportOpen(false)}
        onImport={(list) => void saveList(list)}
      />
      <ConfirmDialog
        open={clearing}
        title="도서 목록 지우기"
        message={`${room?.name ?? ''}에 불러온 책 ${listed.toLocaleString()}권을 목록에서 지워요. 찍은 기록과 직접 추가한 책은 그대로예요. 다시 쓰려면 목록 파일을 새로 불러와야 해요.`}
        onConfirm={async () => {
          await importBooks([])
          toast('도서 목록을 지웠어요', 'ok')
        }}
        onClose={() => setClearing(false)}
      />
    </div>
  )
}

/** 자료실 이름 아래 한 줄. 나타날 때는 펴지고 사라질 때는 접힌다 */
function SubLine({ show, children }: { show: boolean; children: ReactNode }) {
  const last = useRef(children)
  if (show) last.current = children // 접히는 동안 다른 자료실의 숫자로 바뀌지 않게 마지막 내용을 둔다
  return (
    <span aria-hidden={!show} className={cx('grid transition-[grid-template-rows,opacity] duration-300 ease-[var(--ease-out)]', show ? 'grid-rows-[1fr]' : 'grid-rows-[0fr] opacity-0')}>
      <span className="min-h-0 overflow-hidden text-sm text-ink-2">{last.current}</span>
    </span>
  )
}

export function Heading({ icon, title, sub }: { icon: string; title: string; sub?: string }) {
  return (
    <div className="flex items-center gap-2.5">
      <span className="w-9 h-9 rounded-[11px] bg-soft text-primary inline-flex items-center justify-center shrink-0">
        <Icon name={icon} />
      </span>
      <div>
        <h2 className="font-bold">{title}</h2>
        {sub && <p className="text-xs text-ink-2">{sub}</p>}
      </div>
    </div>
  )
}

function Row({ label, sub, children }: { label: string; sub?: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 py-3">
      <div>
        <div className="text-sm font-semibold">{label}</div>
        {sub && <div className="text-xs text-ink-2">{sub}</div>}
      </div>
      {children}
    </div>
  )
}

/** 마지막에 손댄 칸부터. 누르면 그 칸에서 이어 찍는다 */
function RecentCells() {
  const shelves = useApp((s) => s.shelves)
  const cells = useApp((s) => s.cells)
  const settings = useApp((s) => s.settings)
  const recent = useMemo(
    () => orderedCells({ shelves, cells, settings }).filter((c) => c.barcodes.length).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 20),
    [shelves, cells, settings],
  )
  if (!recent.length) return <p className="text-xs text-ink-2">책을 찍으면 여기에 모여요. 누르면 그 칸에서 이어 찍을 수 있어요.</p>
  const today = new Date().toDateString()
  return (
    <ul className="flex flex-col gap-1.5 max-h-60 lg:max-h-none lg:flex-1 lg:min-h-0 overflow-y-auto">
      {recent.map((c) => {
        const at = new Date(c.updatedAt)
        return (
          <li key={c.id}>
            <button className="w-full tile px-3 py-2 flex items-center gap-2 text-left hover:bg-soft transition-colors duration-200" onClick={() => void gotoCell(c).then(() => setPage('scan'))}>
              <span className="flex-1 min-w-0 truncate text-[13px] font-semibold">{describeCell(c, shelves)}</span>
              <span className="mono text-xs text-primary font-bold shrink-0">{c.barcodes.length}권</span>
              <span className="text-[11px] text-ink-2 shrink-0">
                {at.toDateString() === today ? at.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false }) : `${at.getMonth() + 1}/${at.getDate()}`}
              </span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}

function Num({ label, value }: { label: string; value: number }) {
  return (
    <div className="tile px-3.5 py-2">
      <div className="text-xs text-ink-2">{label}</div>
      <div className="text-xl font-bold mono mt-0.5">
        <CountUp value={value} />
        <span className="text-sm font-semibold text-ink-2 ml-0.5">권</span>
      </div>
    </div>
  )
}

function MiniGrid({ rows, cols, on }: { rows: number; cols: number; on: boolean }) {
  return (
    <span className="grid gap-[2px] w-10 h-10" style={{ gridTemplateColumns: `repeat(${cols}, 1fr)` }}>
      {Array.from({ length: rows * cols }, (_, i) => (
        <span
          key={i}
          className={cx('rounded-[2px] transition-colors duration-300', on ? 'bg-primary' : 'bg-line-2')}
          style={{ transitionDelay: on ? `${(Math.floor(i / cols) + (i % cols)) * 25}ms` : '0ms' }}
        />
      ))}
    </span>
  )
}

/** 합치기 방식을 보여 주는 그림. 서가 두 개에서 앞 자료실(파란 칸)이 끝난 뒤 다음 자료실(보라 칸)이 어디부터 차는지 되풀이해 보여 준다 */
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

/** 고른 크기·설정대로 서가 2개를 어떤 순서로 찍는지 보여 준다. 실제 이동(nextCell)을 그대로 따라간다 */
function ShelfPreview({ rows, cols, skipBottomRow }: { rows: number; cols: number; skipBottomRow: boolean }) {
  const layout = { skipBottomRow }
  const shelves: Shelf[] = [1, 2].map((no) => ({ id: `p${no}`, roomId: '', no, rows, cols, faces: 2 }))
  const perFace = usableRows(shelves[0], layout) * cols
  const order = new Map<string, number>() // 칸 → 그 면에서 몇 번째로 찍는지
  for (let r: CellRef | null = { shelfId: 'p1', face: 'A', row: 1, col: 1 }; r; r = nextCell(r, shelves, layout)) order.set(cellId(r), (order.size % perFace) + 1)
  const faceNo = new Map(faceSequence(shelves).map((f, i) => [f.shelf.id + f.face, i + 1]))
  const small = cols > 8 || rows > 8
  return (
    <div className="tile p-5 flex flex-col gap-4 min-h-[260px]">
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-semibold">찍는 순서 미리보기</span>
        <span className="text-xs text-ink-2">동그라미는 면 순서, 칸 숫자는 찍는 순서예요.</span>
      </div>
      <div className="flex-1 min-h-0 grid grid-cols-2 gap-5 content-center">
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
                      const delay = { transitionDelay: `${(i % cols) * 30}ms` }
                      return (
                        <span
                          key={i}
                          style={delay}
                          className={cx('relative overflow-hidden aspect-square rounded-[4px] grid place-items-center mono text-[10px] leading-none transition-colors duration-300', !n ? 'bg-transparent' : 'bg-soft text-primary')}
                        >
                          <Hatch on={!n} style={delay} />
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

const HATCH = 'bg-[repeating-linear-gradient(45deg,var(--color-line-2)_0_3px,transparent_3px_6px)]'
/** 건너뛰는 단의 빗금. 그라데이션은 색 전환이 안 돼서 늘 깔아 두고 투명도로 켜고 끈다(맨 아랫단 비움을 누를 때 왼쪽부터 번진다) */
function Hatch({ on, style }: { on: boolean; style?: CSSProperties }) {
  return <span aria-hidden="true" style={style} className={cx('absolute inset-0 transition-opacity duration-300', HATCH, on ? 'opacity-100' : 'opacity-0')} />
}

/** 스캔 화면 칸 그림과 같은 분류. 칸이 작고 글자가 없어 색은 진하게 쓴다 */
const CELL_LOOK = {
  done: ['bg-cell-ok', '완료'],
  misordered: ['bg-cell-mis', '순서'],
  otherCell: ['bg-cell-other', '다른 칸'],
  unknown: ['bg-cell-bad', '미등록'],
  scanning: ['bg-surface border border-dashed border-primary', '찍는 중'],
  empty: ['bg-cell-empty', '빈칸·제외'],
  none: ['bg-line', '안 찍음'],
} as const

/** 지금 자료실에 저장된 서가·칸 상태를 한눈에 보여 준다 */
function RoomMap() {
  const shelves = useApp((s) => s.shelves)
  const cells = useApp((s) => s.cells)
  const current = useApp((s) => s.current)
  const verdicts = useApp((s) => s.judgement.verdicts)
  const settings = useApp((s) => s.settings)
  const layout = { skipBottomRow: settings.skipBottomRow }
  const faces = (s: Shelf) => (s.faces === 2 ? (['A', 'B'] as const) : (['A'] as const))
  const total = shelves.reduce((n, s) => n + faces(s).length * usableRows(s, layout) * s.cols, 0)
  const done = [...cells.values()].filter((c) => c.status !== 'scanning').length
  const books = [...cells.values()].reduce((n, c) => n + c.barcodes.length, 0)
  const moves = [...verdicts.values()].filter((v) => v.kind === 'misordered' || v.kind === 'otherCell').length
  const curId = current ? cellId(current) : ''
  // 상자 크기를 재서, 서가가 적으면 크게·많으면 작게 다 보이도록 한 줄에 놓을 개수를 정한다(mapFit.ts)
  const maxCols = Math.max(1, ...shelves.map((s) => s.cols))
  const maxRows = Math.max(1, ...shelves.map((s) => s.rows))
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
    const el = box.current!
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const perLine = fitColumns(size.w, size.h, shelves.length, maxRows, maxCols)

  return (
    <div className="tile p-5 flex flex-col gap-4 lg:min-h-0 h-full">
      <div className="grid grid-cols-4 gap-2.5">
        <MapStat label="서가" value={<><CountUp value={shelves.length} />개</>} />
        <MapStat label="찍은 칸" value={<><CountUp value={done} /> / <CountUp value={total} /></>} />
        <MapStat label="찍은 책" value={<><CountUp value={books} />권</>} />
        <MapStat label="옮길 책" value={<><CountUp value={moves} />권</>} tone={moves ? 'text-mis' : undefined} />
      </div>
      <div ref={box} className="flex-1 min-h-0 overflow-y-auto">
        {/* 칸이 MAX_CELL보다 커지지 않게 서가 폭에 상한을 두고 가운데로 모은다 */}
        <div className="grid gap-3 justify-center stagger" style={{ gridTemplateColumns: `repeat(${perLine}, minmax(0, ${trackWidth(MAX_CELL, maxCols)}px))` }}>
          {shelves.map((s, i) => (
            <div key={s.id} style={nth(Math.min(i, 10))} className="flex flex-col gap-1.5">
              <span className="text-xs font-bold text-ink-2">{s.no}번 서가</span>
              <div className="grid grid-cols-2 gap-2">
                {faces(s).map((face) => (
                  <div key={face} className="bg-surface rounded-lg p-1.5 ring-1 ring-line flex flex-col gap-1">
                    <span className="text-[10px] font-semibold text-ink-2 leading-none">{faceName(face)}</span>
                    <div className="grid gap-[2px]" style={{ gridTemplateColumns: `repeat(${s.cols}, minmax(0, 1fr))` }}>
                      {Array.from({ length: s.rows * s.cols }, (_, i) => {
                        const row = Math.floor(i / s.cols) + 1
                        const id = cellId({ shelfId: s.id, face, row, col: (i % s.cols) + 1 })
                        const c = cells.get(id)
                        const skip = row > usableRows(s, layout)
                        const kind = c?.excludeSort || c?.status === 'empty' ? 'empty' : (cellProblem(c, verdicts) ?? (c?.status === 'done' ? 'done' : c?.barcodes.length ? 'scanning' : 'none'))
                        const [look, name] = CELL_LOOK[kind]
                        const delay = { transitionDelay: `${(i % s.cols) * 20}ms` }
                        return (
                          <span key={i} style={delay} title={`${s.no}번 서가 ${faceName(face)} ${(i % s.cols) + 1}칸 ${row}단 · ${skip ? '비움' : name}${c?.barcodes.length ? ` ${c.barcodes.length}권` : ''}`} className={cx('relative overflow-hidden aspect-square rounded-[3px] transition-colors duration-300', skip ? 'bg-transparent' : look, id === curId && 'outline-2 outline-sky outline-offset-1')}>
                            <Hatch on={skip} style={delay} />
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
      <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-ink-2">
        {Object.values(CELL_LOOK).map(([look, label]) => (
          <Legend key={label} look={look} label={label} />
        ))}
        <Legend look="bg-surface outline-2 outline-sky -outline-offset-2" label="지금 위치" />
        {settings.skipBottomRow && <Legend look={HATCH} label="건너뛰는 단" />}
      </div>
    </div>
  )
}

function MapStat({ label, value, tone }: { label: string; value: ReactNode; tone?: string }) {
  return (
    <div className="bg-surface rounded-xl px-3 py-2.5 ring-1 ring-line">
      <div className="text-[11px] text-ink-2">{label}</div>
      <div className={cx('font-bold mono mt-0.5', tone)}>{value}</div>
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
