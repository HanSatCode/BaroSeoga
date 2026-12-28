import type { Book, Shelf } from '../types'
import type { Report } from './report'
import { describeCell, parseCellId } from '../layout/traverse'
import { moveText } from '../judge/text'

const KIND: Record<string, string> = { ok: '정상', misordered: '순서 틀림', otherCell: '다른 칸 책', unknown: '목록에 없음', free: '정렬 제외 칸' }

/** 결과 엑셀 (설계 5.3). exceljs는 커서 내보낼 때만 불러온다. */
export async function reportXlsx(r: Report, books: Map<string, Book>): Promise<ArrayBuffer> {
  const { default: ExcelJS } = await import('exceljs')
  const wb = new ExcelJS.Workbook()
  const shelves: Shelf[] = r.data.shelves
  const where = (id: string) => describeCell(parseCellId(id), shelves)
  const date = (t?: number) => (t ? new Date(t).toLocaleString('ko-KR') : '')

  const sheet = (name: string, cols: [string, number][], rows: (string | number)[][], textCols: number[] = []) => {
    const ws = wb.addWorksheet(name)
    ws.columns = cols.map(([header, width]) => ({ header, width }))
    // 바코드는 텍스트 서식으로 → 엑셀에서 열어도 앞자리 0이 사라지지 않는다
    for (const c of textCols) ws.getColumn(c).numFmt = '@'
    ws.addRows(rows)
    ws.getRow(1).font = { bold: true }
    ws.views = [{ state: 'frozen', ySplit: 1 }]
  }

  const moveOf = new Map([...r.moves.values()].flat().map((m) => [m.barcode, m]))
  sheet(
    '칸별 결과',
    [['칸 위치', 26], ['칸 안 순서', 10], ['바코드', 14], ['청구기호', 28], ['서명', 40], ['판정', 12], ['조치', 60]],
    r.ordered.flatMap((c) =>
      c.barcodes.map((b, i) => {
        const m = moveOf.get(b)
        return [where(c.id), i + 1, b, books.get(b)?.callNumber ?? '', books.get(b)?.title ?? '', KIND[r.judgement.verdicts.get(b)?.kind ?? 'unknown'], m ? moveText(m, books, shelves) : '']
      }),
    ),
    [3],
  )
  sheet(
    '옮길 책',
    [['칸 위치', 26], ['순번', 6], ['구분', 12], ['바코드', 14], ['청구기호', 28], ['서명', 40], ['안내', 70], ['상태', 8]],
    r.ordered.flatMap((c) => {
      const left = r.moves.get(c.id) ?? []
      return [...left, ...(r.done.get(c.id) ?? [])].map((m, i) => [where(c.id), i + 1, KIND[m.kind], m.barcode, books.get(m.barcode)?.callNumber ?? '', books.get(m.barcode)?.title ?? '', moveText(m, books, shelves), i < left.length ? '남음' : '완료'])
    }),
    [4],
  )
  sheet('확인 안 됨', [['바코드', 14], ['청구기호', 28], ['서명', 40]], r.missing.map((b) => [b.barcode, b.callNumber, b.title]), [1])
  sheet('목록에 없음', [['바코드', 14], ['찍은 칸', 26], ['상태', 8]], r.unknown.map((u) => [u.barcode, where(u.cell.id), books.has(u.barcode) ? '추가함' : '남음']), [1])
  const placed = new Map(r.ordered.flatMap((c) => c.barcodes.map((b) => [b, c.id] as const)))
  sheet(
    '직접 추가',
    [['바코드', 14], ['청구기호', 28], ['서명', 40], ['추가한 시각', 22], ['칸 위치', 26]],
    [...books.values()].filter((b) => b.source === 'manual').map((b) => [b.barcode, b.callNumber, b.title, date(b.addedAt), placed.has(b.barcode) ? where(placed.get(b.barcode)!) : '']),
    [1],
  )
  sheet(
    '경계 조정',
    [['시각', 22], ['보낸 칸', 26], ['받은 칸', 26], ['권수', 6], ['바코드', 50]],
    r.data.adjustments.sort((a, b) => a.at - b.at).map((a) => [date(a.at), where(a.fromCellId), where(a.toCellId), a.barcodes.length, a.barcodes.join(', ')]),
  )
  sheet(
    '통계',
    [['구분', 20], ['칸 수', 8], ['권수', 8], ['순서 틀림', 10], ['다른 칸', 10], ['오배가율(%)', 12]],
    [
      ...r.shelves.map((s) => [`${s.shelf.no}번 서가 (${s.shelf.rows}×${s.shelf.cols})`, s.cells, s.books, s.misordered, s.otherCell, +(s.rate * 100).toFixed(1)]),
      [`${r.data.room.name} 전체`, r.total.cells, r.total.books, r.total.misordered, r.total.otherCell, +(r.total.rate * 100).toFixed(1)],
    ],
  )
  return wb.xlsx.writeBuffer() as Promise<ArrayBuffer>
}
