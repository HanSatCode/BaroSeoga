import { useRef, useState, type DragEvent } from 'react'
import { useApp, importArrivals, importBooks, lastListFile, rememberArrivalsFile, rememberListFile, setPage, settleArrivals } from '../store'
import { toast } from '../../shared/ui'
import { analyze } from '../../core/input/importer'
import type { Book } from '../../core/types'
import { ImportDialog, importDefaults, readInWorker, type Table } from './ImportDialog'

// 도서 목록이나 신착DB 파일을 불러온다. 자료실 준비하기와 신착 책 꽂기가 함께 쓴다. arrivalsOnly: 신착 책 꽂기에서 고른 파일은 신착DB로 읽는다
export function useImport(arrivalsOnly = false) {
  const [open, setOpen] = useState(false)
  const [table, setTable] = useState<(Table & { file: File }) | null>(null) // 마지막으로 읽은 목록 파일
  const [dragging, setDragging] = useState(false)
  // 읽기·저장 중 표시는 팝업 대신 카드에서. 앱 전체가 알도록 스토어에 둔다
  const loading = useApp((s) => s.busy)
  const setLoading = (busy: string | null) => useApp.setState({ busy })
  const fileRef = useRef<HTMLInputElement>(null)
  const forceDialog = useRef(false) // 목록 설정 버튼으로 고른 파일은 바로 불러오지 않고 열 맞추기 창으로
  const pickFile = () => {
    forceDialog.current = false
    fileRef.current?.click()
  }
  // 도서 목록이면 지금 목록을 바꾸고 신착DB면 신착 책만 더한다. 자료실 준비하기에서는 어느 쪽인지 머리글을 보고 안다. stored: 저장해 둔 목록 원본을 다시 읽는다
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
    const arrivals = arrivalsOnly || (!stored && d.arrivals)
    const result = d.missing.length || forceDialog.current ? null : analyze(rows, d.headerRow, d.mapping, { types: d.types, locations: null })
    // 신착DB를 도서 목록으로 잘못 알아보면 목록이 통째로 바뀐다. 책이 너무 적으면 바꾸기 전에 묻는다
    const listed = [...useApp.getState().books.values()].filter((b) => b.source === 'list' || b.listed).length
    const few = !!result?.books.length && !arrivals && result.books.length < listed / 2
    const odd = arrivalsOnly && !d.arrivals // 신착 책 꽂기에서 도서 목록처럼 생긴 파일을 골랐다
    forceDialog.current = false
    setTable({ name: f.name, rows, file: f, arrivals })
    // 열을 다 찾았으면 창 없이 바로 불러온다. 못 찾은 열이 있거나 불러올 책이 없거나 다른 파일로 보일 때만 열 맞추기 창을 띄운다
    if (!result?.books.length || few || odd) {
      setLoading(null)
      setOpen(true)
      if (d.missing.length) toast('열 이름을 찾지 못했어요. 어느 열인지 골라 주세요')
      else if (few) toast('지금 목록보다 책이 훨씬 적어요. 도서 목록인지 신착DB인지 골라 주세요')
      else if (odd) toast('신착DB가 아니라 도서 목록 같아요. 맞는 파일인지 확인해 주세요')
      return
    }
    await saveList(f, result.books, arrivals, result.errors.length)
  }
  async function saveList(file: File, list: Book[], arrivals: boolean, skipped = 0) {
    setOpen(false)
    setLoading('저장하는 중이에요')
    try {
      let added = list.length
      if (arrivals) {
        added = await importArrivals(list, await rememberArrivalsFile(file))
        await settleArrivals()
      }
      else {
        await rememberListFile(file)
        await importBooks(list)
      }
      const left = [list.length > added && `이미 있는 ${(list.length - added).toLocaleString()}권`, skipped && `문제 있는 ${skipped.toLocaleString()}행`].filter(Boolean).join('과 ')
      toast(`${arrivals ? '신착 책 ' : ''}${added.toLocaleString()}권을 ${arrivals ? '도서 목록에 넣었어요' : '불러왔어요'}${left && ` (${left}은 뺐어요)`}`, 'ok')
      // 자료실 준비하기에서 신착DB를 불러왔으면 꽂을 자리가 보이는 신착 책 꽂기로 간다. 자료실이 없으면 아직 잠긴 메뉴다
      if (arrivals && useApp.getState().rooms.length) setPage('arrivals')
    } catch (e) {
      toast(`목록을 저장하지 못했어요. 저장 공간을 확인해 주세요: ${e instanceof Error ? e.message : e}`, 'bad')
    } finally {
      setLoading(null)
    }
  }
  // 불러온 도서 목록의 열과 거를 책을 다시 정한다
  function reopen() {
    if (table && !table.arrivals) return setOpen(true)
    forceDialog.current = true
    // 새로고침 뒤에는 저장해 둔 원본을 다시 읽는다. 없으면 파일을 고른다
    void lastListFile().then((f) => (f ? openFile(f, true) : fileRef.current?.click()))
  }
  // 파일을 끌어다 놓을 카드에 붙인다
  const drop = {
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes('Files')) return
      e.preventDefault()
      setDragging(true)
    },
    onDragLeave: (e: DragEvent) => !e.currentTarget.contains(e.relatedTarget as Node) && setDragging(false),
    onDrop: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes('Files')) return
      e.preventDefault()
      setDragging(false)
      forceDialog.current = false
      void openFile(e.dataTransfer.files[0])
    },
  }
  const dialog = (
    <>
      <input ref={fileRef} type="file" accept=".xlsx,.csv,.txt" hidden onChange={(e) => (void openFile(e.target.files?.[0]), (e.target.value = ''))} />
      <ImportDialog open={open} table={table} onClose={() => setOpen(false)} onImport={(list, arrivals) => void saveList(table!.file, list, arrivals)} />
    </>
  )
  return { loading, setLoading, dragging, drop, pickFile, reopen, dialog }
}
