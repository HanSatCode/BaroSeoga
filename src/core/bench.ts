import type { Compare } from './callnumber/compare'
import { cellId, nextScanCell } from './layout/traverse'
import type { Book, Cell, CellRef, Shelf } from './types'

/** 책을 청구기호 순서대로 꽂은 가상의 자료실(양면 서가). 3%는 옆 책과 바꾸고 1%는 멀리 옮겨 실제처럼 틀린 책을 섞는다. 칸은 찍는 순서(위 → 아래)로 돌려준다 */
export function benchRoom(all: Book[], cmp: Compare, { rows, cols }: { rows: number; cols: number }, perCell = 25) {
  const sorted = [...all].sort((a, b) => cmp(a.key, b.key))
  let s = 11
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647
  const shelves: Shelf[] = []
  const cells: Cell[] = []
  for (let i = 0; i < sorted.length; i += perCell) {
    const barcodes = sorted.slice(i, i + perCell).map((b) => b.barcode)
    for (let k = 0; k + 1 < barcodes.length; k++) if (rnd() < 0.03) [barcodes[k], barcodes[k + 1]] = [barcodes[k + 1], barcodes[k]]
    const n = cells.length % (rows * cols * 2)
    if (n === 0) shelves.push({ id: `bench${shelves.length}`, roomId: 'bench', no: shelves.length + 1, rows, cols, faces: 2 })
    const ref: CellRef = { shelfId: shelves[shelves.length - 1].id, face: n < rows * cols ? 'A' : 'B', row: (Math.floor(n / cols) % rows) + 1, col: (n % cols) + 1 }
    cells.push({ ...ref, id: cellId(ref), roomId: 'bench', status: 'done', excludeSort: false, barcodes, updatedAt: 0 })
  }
  for (const c of cells)
    for (let k = c.barcodes.length - 1; k >= 0; k--)
      if (rnd() < 0.01) cells[Math.floor(rnd() * cells.length)].barcodes.push(c.barcodes.splice(k, 1)[0])
  const byId = new Map(cells.map((c) => [c.id, c]))
  const scan: Cell[] = []
  for (let r: CellRef | null = cells[0] ?? null; r; r = nextScanCell(r, shelves, { skipBottomRow: false })) {
    const c = byId.get(cellId(r)) // 마지막 면은 덜 찼을 수 있다
    if (c) scan.push(c)
  }
  return { shelves, cells: scan }
}
