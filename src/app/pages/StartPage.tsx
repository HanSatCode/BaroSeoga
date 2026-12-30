import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useApp, saveSettings, renameRoom, importBooks, importArrivals, clearArrivals, settleArrivals, settledBooks, clearSettled, lastListFile, rememberListFile, rememberArrivalsFile, createRoom, selectRoom, startScan, currentRoom, deleteRoom, mergeRooms } from '../store'
import { AutoHeight, ConfirmDialog, CountUp, Icon, Spinner, cx, nth, toast, usePresence } from '../../shared/ui'
import { ImportDialog, importDefaults, readInWorker, type Table } from '../components/ImportDialog'
import { SendDialog } from '../components/SendDialog'
import { analyze } from '../../core/input/importer'
import { cellId, describeCell, faceName, faceSequence, nextCell } from '../../core/layout/traverse'
import type { Book, CellRef, Room, Shelf } from '../../core/types'
import { inRoom } from '../../core/export/report'
import { cellProblem } from '../../core/judge/cell'
import { TUTORIAL } from '../../db/schema'
import { fitFaces } from './mapFit'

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
  const [clearingArrivals, setClearingArrivals] = useState(false)
  const [settling, setSettling] = useState(false)
  const [settled, setSettled] = useState<string[]>([]) // 도서 목록에 반영한 신착 책. 꽂을 자리를 QR로 보낸다
  const [sending, setSending] = useState(false)
  const [clearingSettled, setClearingSettled] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const forceDialog = useRef(false) // 톱니바퀴로 고른 파일은 바로 불러오지 않고 열 맞추기 창으로
  // 도서 목록이면 지금 목록을 바꾸고 신착DB면 신착 책만 더한다. 어느 쪽인지는 머리글을 보고 안다. stored: 저장해 둔 목록 원본을 다시 읽는다
  async function openFile(f?: File, stored = false) {
    if (!f || loading) return
    setLoading('목록을 읽는 중이에요')
    let rows: string[][]
    try {
      rows = await readInWorker(f)
    } catch (e) {
      setLoading(null)
      return toast(`읽지 못했어요: ${e instanceof Error ? e.message : e}`, 'bad')
    }
    const d = importDefaults(rows)
    const arrivals = !stored && d.arrivals
    const result = d.missing.length || forceDialog.current ? null : analyze(rows, d.headerRow, d.mapping, { types: d.types, locations: null })
    // 신착DB를 도서 목록으로 잘못 알아보면 목록이 통째로 바뀐다. 책이 너무 적으면 바꾸기 전에 묻는다
    const few = !!result?.books.length && !arrivals && result.books.length < listed / 2
    forceDialog.current = false
    setTable({ name: f.name, rows, file: f, roomId: room?.id, arrivals })
    // 열을 다 찾았으면 창 없이 바로 불러온다. 못 찾은 열이 있거나 불러올 책이 없거나 너무 적을 때만 열 맞추기 창을 띄운다
    if (!result?.books.length || few) {
      setLoading(null)
      setImportOpen(true)
      if (d.missing.length) toast('열 이름을 찾지 못했어요. 어느 열인지 골라 주세요')
      else if (few) toast('지금 목록보다 책이 훨씬 적어요. 도서 목록인지 신착DB인지 골라 주세요')
      return
    }
    await saveList(f, result.books, arrivals, result.errors.length)
  }
  async function saveList(file: File, list: Book[], arrivals: boolean, skipped = 0) {
    setImportOpen(false)
    setLoading('저장하는 중이에요')
    try {
      let added = list.length
      if (arrivals) added = await importArrivals(list, await rememberArrivalsFile(file))
      else {
        await rememberListFile(file)
        await importBooks(list)
      }
      const left = [list.length > added && `이미 있는 ${(list.length - added).toLocaleString()}권`, skipped && `문제 있는 ${skipped.toLocaleString()}행`].filter(Boolean).join('과 ')
      toast(`${arrivals ? '신착 책 ' : ''}${added.toLocaleString()}권을 ${arrivals ? '더했어요' : '불러왔어요'}${left && ` (${left}은 뺐어요)`}`, 'ok')
    } catch (e) {
      toast(`목록을 저장하지 못했어요. 저장 공간을 확인해 주세요: ${e instanceof Error ? e.message : e}`, 'bad')
    } finally {
      setLoading(null)
    }
  }
  const [listFile, setListFile] = useState('') // 지금 도서 목록을 불러온 파일 이름
  useEffect(() => void lastListFile().then((f) => setListFile(f?.name ?? '')), [room?.id, books])
  useEffect(() => void settledBooks().then(setSettled), [room?.id, books, cells])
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
  const listed = useMemo(() => [...books.values()].filter((b) => (b.source === 'list' || b.listed) && inRoom(b, room?.id ?? null)).length, [books, room])
  const arrived = useMemo(() => [...books.values()].filter((b) => b.source === 'new' && inRoom(b, room?.id ?? null)).length, [books, room])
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
                        <SubLine show={on && !picks}>서가 {shelves.length}개 · {scanned.toLocaleString()}권 스캔</SubLine>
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
        {
          // 서가 크기
        }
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
          {
            // 직접 입력 칸: 높이가 0↔제 높이로 접히고 펴지며 서서히 나타나고 사라진다. 접힐 때는 위 간격(gap-3)도 함께 없앤다
          }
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
        </section>

        {
          // 도서 목록
        }
        <section
          className="card p-4 flex flex-col gap-3 shrink-0 lg:grow"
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
            {
              // 목록을 불러오기 전에는 맞출 열이 없어 숨긴다
            }
            {listed > 0 && (
              <button
                className="btn-text w-8 h-8 !rounded-full group animate-pop-in"
                disabled={!!loading}
                onClick={() => {
                  if (table && !table.arrivals && table.roomId === room?.id) return setImportOpen(true)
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
          {listed + manual + arrived > 0 && (
            <div className="flex flex-col gap-2.5 animate-fade-in">
              <div className="tile p-4 pr-2 [@media(max-height:760px)]:py-2.5 flex items-start">
                <div className="flex-1 min-w-0">
                  <div className="text-xs text-ink-2">목록에서 불러온 책</div>
                  <div className="text-[32px] leading-10 [@media(max-height:760px)]:text-[26px] [@media(max-height:760px)]:leading-8 font-bold mono">
                    <CountUp value={listed} />
                    <span className="text-base font-semibold text-ink-2 ml-0.5 font-sans">권</span>
                  </div>
                  {listed > 0 && listFile && <div className="text-xs text-ink-2 truncate [@media(max-height:760px)]:hidden" title={listFile}>{listFile}</div>}
                </div>
                {listed > 0 && <ClearButton label="도서 목록 지우기" disabled={!!loading} onClick={() => setClearing(true)} />}
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <Num label="직접 추가한 책" value={manual} />
                <Num label="신착 책" value={arrived} on={arrived > 0} />
              </div>
              {
                // 반영할 책이 있으면 반영하기, 없으면 반영해 둔 책의 자리 보내기. 반영하면 QR이 바로 뜨니 단추는 하나만 둔다
              }
              {arrived > 0 ? (
                <div key="settle" className="flex items-center gap-1 animate-fade-in">
                  <button className="btn flex-1 h-10 text-sm bg-soft text-primary hover:bg-soft-2" disabled={!!loading} onClick={() => setSettling(true)}>
                    <Icon name="library_add" className="!text-[18px]" /> 도서 목록에 반영
                  </button>
                  <ClearButton label="신착 책 지우기" disabled={!!loading} onClick={() => setClearingArrivals(true)} />
                </div>
              ) : settled.length > 0 && (
                <div key="send" className="flex items-center gap-1 animate-fade-in">
                  <button className="btn flex-1 h-10 text-sm bg-soft text-primary hover:bg-soft-2" disabled={!!loading} onClick={() => setSending(true)}>
                    <Icon name="grid_view" className="!text-[18px]" /> 신착 책 {settled.length.toLocaleString()}권 꽂을 자리 보내기
                  </button>
                  <ClearButton label="다 꽂은 책 비우기" disabled={!!loading} onClick={() => setClearingSettled(true)} />
                </div>
              )}
            </div>
          )}
          <button
            className={cx(
              'rounded-2xl border-2 border-dashed p-3 lg:grow min-h-24 [@media(max-height:760px)]:min-h-14 [@media(max-height:760px)]:py-1.5 flex flex-col [@media(max-height:760px)]:flex-row items-center justify-center gap-1.5 [@media(max-height:760px)]:gap-3 text-center transition-[background-color,border-color,color,transform,translate,scale] duration-300 ease-[var(--ease-spring)]',
              dragging ? 'border-primary bg-soft text-primary ' : listed ? 'border-line-2 text-ink-2 hover:border-primary hover:text-primary' : 'border-primary/60 bg-soft/50 text-primary hover:border-primary',
            )}
            onClick={() => {
              forceDialog.current = false
              fileRef.current?.click()
            }}
            disabled={!!loading}
            aria-busy={!!loading}
          >
            {loading ? <Spinner className="w-7 h-7" /> : <Icon name={dragging ? 'download' : 'upload_file'} className={cx('!text-[28px]', dragging && 'animate-bounce')} />}
            <span key={loading} className="text-sm leading-5 animate-fade-in">
              <span className="block font-semibold">{loading ?? (dragging ? '놓으면 불러와요' : listed ? '새 목록·신착DB 불러오기' : '목록 불러오기')}</span>
              <span className="block text-xs opacity-80 mt-0.5">{loading ? '책이 많으면 조금 걸려요.' : '엑셀·CSV를 끌어다 놓아도 돼요.'}</span>
              {listed > 0 && !loading && <span className="block text-xs opacity-80 [@media(max-height:760px)]:hidden">어느 파일인지 앱이 알아서 구분해요.</span>}
            </span>
          </button>
          <input ref={fileRef} type="file" accept=".xlsx,.csv,.txt" hidden onChange={(e) => (void openFile(e.target.files?.[0]), (e.target.value = ''))} />
        </section>

        {!TUTORIAL && (
          <a href="?tutorial" inert={!!loading} className={cx('card lift p-4 flex items-center gap-3 shrink-0', lock)}>
            <span className="w-9 h-9 rounded-[11px] bg-mis-bg text-mis inline-flex items-center justify-center shrink-0">
              <Icon name="star" fill />
            </span>
            <span className="flex-1">
              <span className="block font-bold">튜토리얼</span>
              <span className="block text-xs text-ink-2">연습용 책을 직접 스캔해 보며 사용법을 익혀요.</span>
            </span>
            <Icon name="chevron_right" className="text-ink-2" />
          </a>
        )}
        </div>
      </div>

      {
        // 스캔: 미리보기(서가가 있으면 칸 상태) · 시작
      }
      <section inert={!!loading} className={cx('card p-4 flex flex-col gap-4 lg:min-h-0', lock)}>
        <Heading icon="barcode_scanner" title="스캔" />
        <div className="flex-1 min-h-0">{shelves.length ? <RoomMap /> : <ShelfPreview rows={size.rows} cols={size.cols} />}</div>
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
              {
                // 고른 쪽으로 미끄러지는 선택 표시
              }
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
            서가 번호는 1번부터 새로 붙이고 스캔한 기록과 도서 목록도 함께 옮겨요. 합친 뒤에는 다시 나눌 수 없어서 백업부터 저장해요.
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
          setTable(null) // 합치기 전에 읽은 목록을 다시 적용하면 다른 자료실 책이 빠진다
        }}
        onClose={() => setMerging({ ...merging, open: false })}
      />
      <ImportDialog
        open={importOpen}
        table={table}
        onClose={() => setImportOpen(false)}
        onImport={(list, arrivals) => void saveList(table!.file, list, arrivals)}
      />
      <ConfirmDialog
        open={clearing}
        title="도서 목록 지우기"
        message={`${room?.name ?? ''}에 불러온 책 ${listed.toLocaleString()}권을 목록에서 지워요. 스캔한 기록과 직접 추가한 책, 신착 책은 그대로예요. 다시 쓰려면 목록 파일을 새로 불러와야 해요.`}
        onConfirm={async () => {
          await importBooks([])
          toast('도서 목록을 지웠어요', 'ok')
        }}
        onClose={() => setClearing(false)}
      />
      <ConfirmDialog
        open={clearingArrivals}
        title="신착 책 지우기"
        message={`${room?.name ?? ''}에 더한 신착 책 ${arrived.toLocaleString()}권을 지워요. 도서 목록과 스캔한 기록은 그대로예요. 다시 쓰려면 신착DB 파일을 새로 불러와야 해요.`}
        onConfirm={async () => {
          await clearArrivals()
          toast('신착 책을 지웠어요', 'ok')
        }}
        onClose={() => setClearingArrivals(false)}
      />
      <ConfirmDialog
        open={settling}
        title="도서 목록에 반영"
        message={`신착 책 ${arrived.toLocaleString()}권을 ${room?.name ?? ''} 도서 목록에 반영하고, 이미 스캔한 칸의 기록에도 청구기호 순서에 맞게 넣어요. 반영하면 꽂을 자리를 휴대폰으로 보내는 QR이 떠요. 아직 스캔하지 않은 구간의 책은 자리를 안내할 수 없어 직접 꽂아야 해요. 실제로 꽂았는지는 확인하지 않으니 QR을 받아 빠짐없이 꽂아 주세요. 반영한 뒤에는 신착 책만 따로 지울 수 없어요.`}
        action={{ label: '반영', icon: 'library_books' }}
        onConfirm={async () => {
          const { unknown } = await settleArrivals()
          toast(`신착 책 ${arrived.toLocaleString()}권을 반영했어요${unknown ? `. ${unknown.toLocaleString()}권은 아직 스캔하지 않은 구간이라 직접 꽂아야 해요` : ''}`, 'ok')
          setSettled(await settledBooks())
          setSending(true)
        }}
        onClose={() => setSettling(false)}
      />
      <ConfirmDialog
        open={clearingSettled}
        title="다 꽂은 책 비우기"
        message={`꽂을 책 ${settled.length.toLocaleString()}권을 QR로 보낼 목록에서 비워요. 도서 목록과 스캔한 기록은 그대로예요. 비운 목록은 되돌릴 수 없으니 책을 모두 꽂은 뒤에 비워 주세요.`}
        action={{ label: '비우기', icon: 'delete' }}
        onConfirm={async () => {
          await clearSettled()
          setSettled([])
          toast('꽂을 책 목록을 비웠어요', 'ok')
        }}
        onClose={() => setClearingSettled(false)}
      />
      <SendDialog open={sending} todo={settled} onClose={() => setSending(false)} />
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

function Num({ label, value, on }: { label: string; value: number; on?: boolean }) {
  return (
    <div className={cx('rounded-[14px] px-3.5 py-2.5 transition-colors duration-300', on ? 'bg-soft text-primary' : 'bg-tile')}>
      <div className={cx('text-xs', !on && 'text-ink-2')}>{label}</div>
      <div className="text-xl font-bold mono mt-0.5">
        <CountUp value={value} />
        <span className={cx('text-sm font-semibold ml-0.5 font-sans', !on && 'text-ink-2')}>권</span>
      </div>
    </div>
  )
}

function ClearButton({ label, disabled, onClick }: { label: string; disabled: boolean; onClick: () => void }) {
  return (
    <button className="btn-text w-8 h-8 !rounded-full hover:!text-bad hover:!bg-bad-bg" disabled={disabled} onClick={onClick} aria-label={label} title={label}>
      <Icon name="delete" className="!text-[17px]" />
    </button>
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
        <span className="text-xs text-ink-2">동그라미는 면 순서, 칸 숫자는 스캔 순서예요.</span>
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
    <div className="tile p-5 flex flex-col gap-4 lg:min-h-0 h-full">
      <div className="grid grid-cols-4 gap-2.5">
        <MapStat label="서가" value={<><CountUp value={shelves.length} />개</>} />
        <MapStat label="스캔한 칸" value={<><CountUp value={done} /> / <CountUp value={total} /></>} />
        <MapStat label="스캔한 책" value={<><CountUp value={books} />권</>} />
        <MapStat label="옮길 책" value={<><CountUp value={moves} />권</>} tone={moves ? 'text-mis' : undefined} />
      </div>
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
      <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-ink-2">
        {Object.values(CELL_LOOK).map(([look, label]) => (
          <Legend key={label} look={look} label={label} />
        ))}
        <Legend look="bg-surface outline-2 outline-sky -outline-offset-2" label="지금 위치" />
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
