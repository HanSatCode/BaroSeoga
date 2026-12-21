import type { Compare } from './callnumber/compare'
import { parseCallNumber } from './callnumber/parse'
import { judgeRoom } from './judge/neighbors'
import type { Book, Cell } from './types'

export interface BenchStep {
  label: string
  books: number
  ms: number
}

/** 목록이 적을 때 쓰는 가상의 책. 시드가 같으면 늘 같은 책이 나온다 */
export function syntheticBooks(n: number): Book[] {
  let s = 7
  const r = (m: number) => ((s = (s * 16807) % 2147483647), s % m)
  const heads = 'ㄱㄴㄷㄹㅁㅂㅅㅇㅈㅊㅋㅌㅍㅎ'
  return Array.from({ length: n }, (_, i) => {
    const callNumber = `${100 + r(900)}.${r(1000)} ${heads[r(14)]}${10 + r(990)}${heads[r(14)]}`
    return { barcode: `BENCH${String(i).padStart(7, '0')}`, callNumber, title: '', key: parseCallNumber(callNumber)!, source: 'list' }
  })
}

/**
 * 저장된 기록은 건드리지 않고, 책 목록으로 가상의 자료실을 메모리에 채워 판정 속도를 잰다.
 * 스캔 한 번마다 자료실 전체를 다시 판정하므로 판정 한 번의 시간이 곧 스캔 한 번의 계산 시간이다.
 */
export async function benchmark(all: Book[], cmp: Compare, onStep: (s: BenchStep) => void, perCell = 25): Promise<Cell[]> {
  const pause = () => new Promise((r) => setTimeout(r, 0)) // 단계 사이에 화면이 그려지게
  let t = performance.now()
  const sorted = [...all].sort((a, b) => cmp(a.key, b.key))
  onStep({ label: '전체 정렬', books: all.length, ms: performance.now() - t })
  await pause()

  // 3%는 옆 책과 바꾸고 1%는 멀리 옮겨 실제처럼 틀린 책을 섞는다
  let s = 11
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647
  const cells: Cell[] = []
  for (let i = 0; i < sorted.length; i += perCell) {
    const barcodes = sorted.slice(i, i + perCell).map((b) => b.barcode)
    for (let k = 0; k + 1 < barcodes.length; k++) if (rnd() < 0.03) [barcodes[k], barcodes[k + 1]] = [barcodes[k + 1], barcodes[k]]
    cells.push({ id: `bench:${cells.length}`, roomId: 'bench', shelfId: 'bench', face: 'A', row: 1, col: cells.length + 1, status: 'done', excludeSort: false, barcodes, updatedAt: 0 })
  }
  for (const c of cells)
    for (let k = c.barcodes.length - 1; k >= 0; k--)
      if (rnd() < 0.01) cells[Math.floor(rnd() * cells.length)].barcodes.push(c.barcodes.splice(k, 1)[0])

  const books = new Map(all.map((b) => [b.barcode, b]))
  for (const frac of [0.1, 0.5, 1]) {
    const part = cells.slice(0, Math.max(1, Math.round(cells.length * frac)))
    const n = part.reduce((a, c) => a + c.barcodes.length, 0)
    // 한 번 미리 돌려 데운 뒤 5번 중 가장 빠른 값. 평균·중앙값은 GC나 다른 작업에 끼여 흔들린다
    judgeRoom(part, books, cmp)
    const times = Array.from({ length: 5 }, () => {
      const t0 = performance.now()
      judgeRoom(part, books, cmp)
      return performance.now() - t0
    }).sort((a, b) => a - b)
    onStep({ label: `${Math.round(frac * 100)}% 찍었을 때 판정`, books: n, ms: times[0] })
    await pause()
  }
  return cells
}
