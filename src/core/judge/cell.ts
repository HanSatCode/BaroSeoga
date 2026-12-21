import type { Book, Cell } from '../types'
import type { Compare } from '../callnumber/compare'
import type { Judgement } from './neighbors'

export interface Move {
  barcode: string
  kind: 'misordered' | 'otherCell'
  steps?: number // 몇 권 건너가는지
  dir?: '앞' | '뒤'
  after?: string // 이 책 다음에
  before?: string // (앞 책이 없으면) 이 책 앞에
  targetCellId?: string
}

/**
 * 위에서부터 하나씩 옮기기만 하면 맞도록 만든 이동 목록 (FR-502, FR-504).
 * 다른 칸 책을 먼저 빼고, 칸 안 책은 정렬 순서대로 "바로 앞 책 다음"에 넣는다.
 * 권수는 앞서 옮긴 책을 반영한 시뮬레이션 배열 기준이라 안내와 실제 서가가 어긋나지 않는다.
 */
export function cellMoves(cell: Cell, j: Judgement, books: Map<string, Book>, cmp: Compare): Move[] {
  const moves: Move[] = []
  const sim = [...cell.barcodes]
  for (const b of cell.barcodes) {
    const v = j.verdicts.get(b)
    if (v?.kind !== 'otherCell') continue
    moves.push({ barcode: b, kind: 'otherCell', targetCellId: v.targetCellId, after: v.after, before: v.before })
    sim.splice(sim.indexOf(b), 1)
  }

  const belong = sim.filter((b) => {
    const k = j.verdicts.get(b)?.kind
    return k === 'ok' || k === 'misordered'
  })
  const sorted = [...belong].sort((a, b) => cmp(books.get(a)!.key, books.get(b)!.key))
  sorted.forEach((b, i) => {
    if (j.verdicts.get(b)?.kind !== 'misordered') return
    const from = sim.indexOf(b)
    sim.splice(from, 1)
    const pred = sorted[i - 1]
    const to = pred ? sim.indexOf(pred) + 1 : 0
    sim.splice(to, 0, b)
    moves.push({
      barcode: b,
      kind: 'misordered',
      steps: Math.abs(to - from),
      dir: to >= from ? '뒤' : '앞',
      after: pred,
      before: pred ? undefined : sorted[i + 1],
    })
  })
  return moves
}

/** 이동 목록을 그대로 적용한 결과. 테스트와 미리보기용. */
export function applyMoves(barcodes: string[], moves: Move[]): string[] {
  const sim = [...barcodes]
  for (const m of moves) {
    sim.splice(sim.indexOf(m.barcode), 1)
    if (m.kind === 'otherCell') continue
    sim.splice(m.after ? sim.indexOf(m.after) + 1 : 0, 0, m.barcode)
  }
  return sim
}

/**
 * 사서가 실제로 옮긴 책 한 권을 칸 기록에도 반영한다 (옮길 책 "완료").
 * 칸 안 이동은 이 칸 순서만, 다른 칸 이동은 받는 칸의 맞는 자리에 넣는다.
 */
export function applyMove(from: string[], m: Move, to: string[] = []): { from: string[]; to: string[] } {
  const rest = from.filter((b) => b !== m.barcode)
  const at = (list: string[]) => {
    const a = m.after ? list.indexOf(m.after) : -1
    if (a >= 0) return a + 1
    const b = m.before ? list.indexOf(m.before) : -1
    if (b >= 0) return b
    // 기준 책이 다른 칸에 있으면: 앞 책이 앞 칸에 있음 → 맨 앞, 뒤 책만 있음 → 맨 뒤
    return m.kind === 'otherCell' && !m.after ? list.length : 0
  }
  if (m.kind === 'misordered') {
    rest.splice(at(rest), 0, m.barcode)
    return { from: rest, to }
  }
  const next = to.filter((b) => b !== m.barcode)
  next.splice(at(next), 0, m.barcode)
  return { from: rest, to: next }
}
