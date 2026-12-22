import type { Book, Cell } from '../types'
import type { Compare } from '../callnumber/compare'
import { lisIndices } from './lis'

export type Verdict =
  | { kind: 'ok' }
  | { kind: 'unknown' } // 목록에 없음
  | { kind: 'free' } // 정렬 제외 칸 (FR-411)
  | { kind: 'misordered' } // 이 칸 안에서 옮기면 됨
  | { kind: 'otherCell'; targetCellId: string; after?: string; before?: string } // FR-505

export interface Judgement {
  verdicts: Map<string, Verdict>
  incoming: Map<string, number> // 다른 칸에서 이 칸으로 와야 하는 책 수 (FR-508)
  ranges: Map<string, [string, string]> // 칸별 순서가 맞는 책의 첫·마지막 바코드
}

const OK: Verdict = { kind: 'ok' } // 수만 권이 같은 값이라 하나를 나눠 쓴다

/**
 * 자료실 전체를 칸 순서(seq)대로 이은 배열에서 최장 비감소 부분수열을 구한다.
 * 거기 든 책은 제자리, 빠진 책은 부분수열 안에서 들어갈 자리를 이분 탐색으로 찾는다.
 * 들어갈 자리의 앞·뒤 책 중 하나가 같은 칸이면 칸 안 이동, 아니면 다른 칸 책이다.
 * 앞 칸 끝과 뒤 칸 시작 사이(칸 경계)에 드는 책은 두 칸 어디에 있어도 같은 칸 판정이 되어 오류가 아니다 (FR-506).
 * 아직 찍지 않은 칸은 배열에 없으므로 비교에서 빠지고, 찍히는 순간 다시 계산된다.
 */
export function judgeRoom(cellsInOrder: Cell[], books: Map<string, Book>, cmp: Compare): Judgement {
  const verdicts = new Map<string, Verdict>()
  const seq: { b: string; cell: string; book: Book }[] = []
  for (const c of cellsInOrder) {
    for (const b of c.barcodes) {
      const book = books.get(b)
      if (!book) verdicts.set(b, { kind: 'unknown' })
      else if (c.excludeSort) verdicts.set(b, { kind: 'free' })
      else seq.push({ b, cell: c.id, book })
    }
  }

  const idx = lisIndices(seq, (x, y) => cmp(x.book.key, y.book.key))
  const inLis = new Uint8Array(seq.length)
  for (const i of idx) inLis[i] = 1
  const lis = idx.map((i) => seq[i])

  const ranges = new Map<string, [string, string]>()
  for (const x of lis) {
    const r = ranges.get(x.cell)
    if (r) r[1] = x.b
    else ranges.set(x.cell, [x.b, x.b])
  }

  const incoming = new Map<string, number>()
  seq.forEach((x, i) => {
    if (inLis[i]) return verdicts.set(x.b, OK)
    let lo = 0
    let hi = lis.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (cmp(lis[mid].book.key, x.book.key) <= 0) lo = mid + 1
      else hi = mid
    }
    const pred = lis[lo - 1]
    const succ = lis[lo]
    if (!pred && !succ) return verdicts.set(x.b, { kind: 'misordered' })
    if (pred?.cell === x.cell || succ?.cell === x.cell) return verdicts.set(x.b, { kind: 'misordered' })
    const target = (pred ?? succ).cell
    verdicts.set(x.b, { kind: 'otherCell', targetCellId: target, after: pred?.b, before: pred ? undefined : succ?.b })
    incoming.set(target, (incoming.get(target) ?? 0) + 1)
  })

  return { verdicts, incoming, ranges }
}
