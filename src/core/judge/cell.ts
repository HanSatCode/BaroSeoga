import type { Book, Cell } from '../types'
import type { Compare } from '../callnumber/compare'
import type { Judgement } from './neighbors'

export type Problem = 'otherCell' | 'misordered' | 'unknown'
// 칸 색을 정하는 문제 종류. 목록에 없음 > 다른 칸 책 > 순서 틀림 순으로 하나만. 스캔 화면과 시작 화면이 같이 쓴다
export function cellProblem(c: Cell | undefined, verdicts: Judgement['verdicts']): Problem | null {
  const kinds = new Set(c?.barcodes.map((b) => verdicts.get(b)?.kind ?? 'unknown'))
  return (['unknown', 'otherCell', 'misordered'] as const).find((k) => kinds.has(k)) ?? null
}

export interface Move {
  barcode: string
  kind: 'misordered' | 'otherCell'
  steps?: number // 몇 권 건너가는지
  dir?: '앞' | '뒤'
  after?: string // 이 책 다음에
  before?: string // (앞 책이 없으면) 이 책 앞에
  targetCellId?: string
}

// 위에서부터 하나씩 옮기기만 하면 맞도록 만든 이동 목록 (FR-502, FR-504).
// 다른 칸 책을 먼저 빼고(같은 책 다음에 여러 권이 가면 뒤 책부터 꽂아야 순서가 맞는다), 칸 안 책은 제자리에 있는 책만 기준으로 삼아 뒤 책부터 넣는다.
// 아직 안 옮긴 책을 기준으로 삼으면, 아래 줄부터 완료했을 때 틀린 자리에 꽂혀 목록에 그대로 남는다.
// 권수는 앞서 옮긴 책을 반영한 시뮬레이션 배열 기준이라 안내와 실제 서가가 어긋나지 않는다.
export function cellMoves(cell: Cell, j: Judgement, books: Map<string, Book>, cmp: Compare): Move[] {
  const key = (b: string) => books.get(b)!.key
  const others = cell.barcodes
    .flatMap((b): Move[] => {
      const v = j.verdicts.get(b)
      return v?.kind === 'otherCell' ? [{ barcode: b, kind: 'otherCell', targetCellId: v.targetCellId, after: v.after, before: v.before }] : []
    })
    .sort((a, b) => cmp(key(a.barcode), key(b.barcode)))
  const moves = [...others.filter((m) => !m.after), ...others.filter((m) => m.after).reverse()]
  const sim = cell.barcodes.filter((b) => j.verdicts.get(b)?.kind !== 'otherCell')

  const belong = sim.filter((b) => {
    const k = j.verdicts.get(b)?.kind
    return k === 'ok' || k === 'misordered'
  })
  const sorted = [...belong].sort((a, b) => cmp(key(a), key(b)))
  for (let i = sorted.length - 1; i >= 0; i--) {
    const b = sorted[i]
    if (j.verdicts.get(b)?.kind !== 'misordered') continue
    const from = sim.indexOf(b)
    sim.splice(from, 1)
    const pred = sorted.slice(0, i).reverse().find((x) => j.verdicts.get(x)?.kind === 'ok')
    const to = pred ? sim.indexOf(pred) + 1 : 0
    sim.splice(to, 0, b)
    moves.push({
      barcode: b,
      kind: 'misordered',
      steps: Math.abs(to - from),
      dir: to >= from ? '뒤' : '앞',
      after: pred,
    })
  }
  return moves
}

// 자료실 전체 작업지시서(인쇄·엑셀). 칸마다 위에서부터 차례로 옮긴다고 보고, 앞서 꽂은 책까지 넣어 다음 책의 자리를 judgeRoom과 같은 규칙으로 정한다.
// 스캔 화면은 한 권 끝날 때마다 다시 계산하고 아무 책이나 먼저 끝낼 수 있어서 cellMoves를 그대로 쓴다.
export function roomMoves(cells: Cell[], j: Judgement, books: Map<string, Book>, cmp: Compare): Map<string, Move[]> {
  const now = new Map(cells.map((c) => [c.id, [...c.barcodes]]))
  const line = cells.flatMap((c) => c.barcodes.filter((b) => j.verdicts.get(b)?.kind === 'ok').map((b) => ({ b, cell: c.id })))
  const follow = (cell: string, barcode: string): Move => {
    const { key } = books.get(barcode)!
    let lo = 0
    let hi = line.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (cmp(books.get(line[mid].b)!.key, key) <= 0) lo = mid + 1
      else hi = mid
    }
    const pred = line[lo - 1]
    const succ = line[lo]
    const target = pred?.cell === cell || succ?.cell === cell ? cell : (pred ?? succ)!.cell // 옮길 책이 있으면 제자리 책도 한 권은 있다
    const after = pred?.cell === target ? pred.b : undefined
    const before = after ? undefined : succ?.cell === target ? succ.b : undefined
    line.splice(lo, 0, { b: barcode, cell: target })

    const src = now.get(cell)!
    const from = src.indexOf(barcode)
    src.splice(from, 1)
    const dst = now.get(target)!
    const to = after ? dst.indexOf(after) + 1 : before && target !== cell ? dst.indexOf(before) : 0
    dst.splice(to, 0, barcode)
    return target === cell
      ? { barcode, kind: 'misordered', steps: Math.abs(to - from), dir: to >= from ? '뒤' : '앞', after, before }
      : { barcode, kind: 'otherCell', targetCellId: target, after, before }
  }
  return new Map(cells.map((c) => [c.id, cellMoves(c, j, books, cmp).map((m) => follow(c.id, m.barcode))]))
}

// 이동 목록을 그대로 적용한 결과. 테스트와 미리보기용.
export function applyMoves(barcodes: string[], moves: Move[]): string[] {
  const sim = [...barcodes]
  for (const m of moves) {
    sim.splice(sim.indexOf(m.barcode), 1)
    if (m.kind === 'otherCell') continue
    sim.splice(m.after ? sim.indexOf(m.after) + 1 : 0, 0, m.barcode)
  }
  return sim
}

// 사서가 실제로 옮긴 책 한 권을 칸 기록에도 반영한다 (옮길 책 "완료").
// 칸 안 이동은 이 칸 순서만, 다른 칸 이동은 받는 칸의 맞는 자리에 넣는다.
export function applyMove(from: string[], m: Move, to: string[] = []): { from: string[]; to: string[] } {
  const rest = from.filter((b) => b !== m.barcode)
  const at = (list: string[]) => {
    const a = m.after ? list.indexOf(m.after) : -1
    if (a >= 0) return a + 1
    if (m.kind === 'misordered') return 0 // 화면에서도 "칸 맨 앞에"로 안내한다
    const b = m.before ? list.indexOf(m.before) : -1
    if (b >= 0) return b
    // 기준 책이 다른 칸에 있으면: 앞 책이 앞 칸에 있음 → 맨 앞, 뒤 책만 있음 → 맨 뒤
    return m.after ? 0 : list.length
  }
  if (m.kind === 'misordered') {
    rest.splice(at(rest), 0, m.barcode)
    return { from: rest, to }
  }
  const next = to.filter((b) => b !== m.barcode)
  next.splice(at(next), 0, m.barcode)
  return { from: rest, to: next }
}
