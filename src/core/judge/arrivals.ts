import type { Book, Cell } from '../types'
import type { Compare } from '../callnumber/compare'
import type { Judgement } from './neighbors'

type Ordered = Cell & { seq: number }

// 두 칸 사이에 아직 스캔하지 않은 칸이 있는지. 빈 칸으로 표시한 칸은 스캔한 것으로 본다
export function gapsIn(cells: Ordered[]) {
  const known = new Set(cells.filter((c) => c.barcodes.length || c.status === 'empty').map((c) => c.seq))
  return (from: number, to: number) => {
    for (let s = from + 1; s < to; s++) if (!known.has(s)) return true
    return false
  }
}

// 스캔한 칸의 제자리에 신착 책을 넣는다 (FR-113). 바뀌는 칸만 칸 id와 새 바코드 순서를 짝지어 돌려준다.
// 앞뒤 책 사이에 아직 스캔하지 않은 자리가 있으면 어느 칸인지 알 수 없어 넣지 않는다.
// 첫 책보다 앞이거나 마지막 책보다 뒤인 책도 다른 자료실 책일 수 있어 넣지 않는다.
export function placeArrivals(cells: Ordered[], j: Judgement, books: Map<string, Book>, arrivals: Book[], cmp: Compare): Map<string, string[]> {
  const line = cells.flatMap((cell) => cell.barcodes.filter((b) => j.verdicts.get(b)?.kind === 'ok').map((b) => ({ b, cell, key: books.get(b)!.key })))
  const gap = gapsIn(cells)
  const after = new Map<string, string[]>() // 앞 책 → 바로 뒤에 넣을 신착 책
  for (const a of [...arrivals].sort((x, y) => cmp(x.key, y.key))) {
    let lo = 0
    let hi = line.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (cmp(line[mid].key, a.key) <= 0) lo = mid + 1
      else hi = mid
    }
    const [pred, succ] = [line[lo - 1], line[lo]]
    if (!pred || !succ) continue
    if (pred.cell !== succ.cell && (pred.cell.status === 'scanning' || gap(pred.cell.seq, succ.cell.seq))) continue
    after.set(pred.b, [...(after.get(pred.b) ?? []), a.barcode])
  }
  return new Map(cells.filter((c) => c.barcodes.some((b) => after.has(b))).map((c) => [c.id, c.barcodes.flatMap((b) => [b, ...(after.get(b) ?? [])])]))
}
