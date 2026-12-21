import type { Book, Cell } from '../types'
import type { Compare } from '../callnumber/compare'
import type { Judgement } from './neighbors'

/**
 * 서가에서 확인 안 됨 (FR-509). 칸 순서가 끊기지 않고 이어서 끝난 칸 묶음마다
 * 첫 책~마지막 책 범위를 만들고, 그 범위에 드는데 어디서도 찍히지 않은 책을 모은다.
 * 사이에 아직 찍지 않은 칸이 있으면 묶음이 끊겨 그 구간은 누락으로 잡히지 않는다.
 */
export function findMissing(
  cells: (Cell & { seq: number })[],
  j: Judgement,
  books: Map<string, Book>,
  cmp: Compare,
): Book[] {
  const done = cells.filter((c) => c.status !== 'scanning').sort((a, b) => a.seq - b.seq)
  const scanned = new Set(cells.flatMap((c) => c.barcodes))
  const intervals: [Book, Book][] = []
  let run: [Book, Book] | null = null
  let prevSeq = -2
  for (const c of done) {
    if (c.seq !== prevSeq + 1 && run) {
      intervals.push(run)
      run = null
    }
    prevSeq = c.seq
    const r = j.ranges.get(c.id)
    if (!r) continue
    const [first, last] = [books.get(r[0])!, books.get(r[1])!]
    run = run ? [run[0], last] : [first, last]
  }
  if (run) intervals.push(run)

  const out: Book[] = []
  for (const book of books.values()) {
    if (scanned.has(book.barcode)) continue
    if (intervals.some(([a, z]) => cmp(a.key, book.key) <= 0 && cmp(book.key, z.key) <= 0)) out.push(book)
  }
  return out.sort((a, b) => cmp(a.key, b.key))
}
