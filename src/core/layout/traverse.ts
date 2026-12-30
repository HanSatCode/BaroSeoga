import type { Cell, CellRef, Face, Shelf } from '../types'

export const cellId = (r: CellRef) => `${r.shelfId}:${r.face}:${r.row}:${r.col}`

export function parseCellId(id: string): CellRef {
  const [shelfId, face, row, col] = id.split(':')
  return { shelfId, face: face as Face, row: Number(row), col: Number(col) }
}

// 면이 이어지는 순서는 앞면 → 뒷면 → 다음 서가로 고정이다: 1A 1B 2A 2B…
export function faceSequence(shelves: Shelf[]): { shelf: Shelf; face: Face }[] {
  const sorted = [...shelves].sort((a, b) => a.no - b.no)
  const faces = (s: Shelf): Face[] => (s.faces === 2 ? ['A', 'B'] : ['A'])
  return sorted.flatMap((shelf) => faces(shelf).map((face) => ({ shelf, face })))
}

// 자료실 안 칸 순서 번호. 책은 한 칸 줄을 위에서 아래로 채운 뒤 오른쪽 줄로 이어진다(실제 서가에서 확인). 서가 크기가 바뀌어도 맞도록 저장하지 않고 그때그때 계산한다. 범위 밖 칸은 null.
export function makeSeq(shelves: Shelf[]): (r: CellRef) => number | null {
  const offset = new Map<string, number>()
  let acc = 0
  for (const { shelf, face } of faceSequence(shelves)) {
    offset.set(shelf.id + face, acc)
    acc += shelf.rows * shelf.cols
  }
  const byId = new Map(shelves.map((s) => [s.id, s]))
  return (r) => {
    const s = byId.get(r.shelfId)
    const o = offset.get(r.shelfId + r.face)
    if (!s || o === undefined || r.row > s.rows || r.col > s.cols) return null
    return o + (r.col - 1) * s.rows + (r.row - 1)
  }
}

// 자료실의 모든 칸을 스캔하는 순서대로
export const cellSequence = (shelves: Shelf[]): CellRef[] =>
  faceSequence(shelves).flatMap(({ shelf, face }) => Array.from({ length: shelf.rows * shelf.cols }, (_, i) => ({ shelfId: shelf.id, face, row: (i % shelf.rows) + 1, col: Math.floor(i / shelf.rows) + 1 })))

// 스캔했거나 빈 칸으로 표시해 남길 기록이 있는 칸인지
export const hasRecord = (c?: Cell) => !!c && (c.barcodes.length > 0 || c.status !== 'scanning' || !!c.fixed?.length)

// from[i] 칸의 기록을 to[i] 칸으로 옮길 때 칸마다 기록이 갈 칸 id. 받는 칸에 있던 기록은 swap이면 내용을 옮겨 비게 된 칸으로 가고, 아니면 지워진다(null).
// 덮어쓸 때 기록이 없는 칸은 옮기지 않는다. 옮기면 받는 칸의 기록만 지워진다 (FR-416)
export function planMove(cells: Map<string, Cell>, from: CellRef[], to: CellRef[], swap: boolean): Map<string, string | null> {
  const pairs = from.map((r, i) => [cellId(r), cellId(to[i])] as const).filter(([id]) => swap || hasRecord(cells.get(id)))
  const plan = new Map<string, string | null>(pairs)
  const taken = new Set(pairs.map(([, id]) => id))
  const free = pairs.flatMap(([id]) => (taken.has(id) ? [] : id))
  for (const [, id] of pairs) if (!plan.has(id)) plan.set(id, swap ? free.shift()! : null)
  return plan
}

// 앞 자료실이 끝난 바로 다음 칸부터 뒤 자료실 칸을 이어 붙인다. 서가는 앞에서부터 채우고 끝에 남는 빈 서가는 뺀다. moveId는 원래 칸 id를 받아 옮겨 간 칸 id를 돌려준다
export function chainCells(rooms: { shelves: Shelf[]; cells: Cell[] }[]) {
  const shelves = rooms.flatMap((r) => r.shelves).map((s, i) => ({ ...s, no: i + 1 }))
  const slots = cellSequence(shelves)
  const out = new Map<string, Cell>()
  const moved = new Map<string, string>()
  let start = 0
  rooms.forEach(({ shelves, cells }, n) => {
    const seq = makeSeq(shelves)
    const used = cells.filter(hasRecord).flatMap((c) => seq(c) ?? [])
    const first = n ? Math.min(...used) : 0 // 첫 자료실은 자리를 그대로 두고 뒤 자료실은 앞쪽에 스캔하지 않은 칸을 건너뛴다
    const last = Math.max(...used)
    for (const c of cells) {
      const s = seq(c)
      if (s === null ? !c.barcodes.length : s < first || s > last) continue
      const { shelfId, face, row, col } = s === null ? c : slots[start + s - first] // 서가 크기 밖 칸은 옮길 자리를 알 수 없어 그대로 둔다
      const id = cellId({ shelfId, face, row, col })
      moved.set(c.id, id)
      out.set(id, { ...c, id, shelfId, face, row, col })
    }
    if (used.length) start += last - first + 1
  })
  const moveId = (id: string) => moved.get(id)
  const cells = [...out.values()].map((c) => (c.fixed ? { ...c, fixed: c.fixed.map((m) => ({ ...m, targetCellId: m.targetCellId && (moveId(m.targetCellId) ?? m.targetCellId) })) } : c))
  const end = Math.max(0, ...cells.map((c) => shelves.findIndex((s) => s.id === c.shelfId)))
  return { shelves: shelves.slice(0, end + 1), cells, moveId }
}

// 가로로 스캔한 면에서 책이 실제로 있는 칸. 앱은 세로로 칸을 넘기므로, 앱에서 세로 k번째 칸에 적힌 책은 가로 k번째 칸에 있다
export function rowwiseCell<T extends CellRef>(r: T, s: Shelf): T {
  const k = (r.col - 1) * s.rows + r.row - 1
  return { ...r, row: Math.floor(k / s.cols) + 1, col: (k % s.cols) + 1 }
}

// 다음 칸. 위 → 아래로 간 뒤 오른쪽 칸 맨 위로. 스캔 순서와 책이 이어지는 순서(makeSeq)가 같다. 마지막 면의 끝이면 null → 스캔할 때는 호출한 쪽이 새 서가를 만든다 (FR-403, FR-412, FR-507).
export function nextCell(r: CellRef, shelves: Shelf[]): CellRef | null {
  const s = shelves.find((x) => x.id === r.shelfId)
  if (!s) return null
  if (r.row < s.rows) return { ...r, row: r.row + 1 }
  if (r.col < s.cols) return { ...r, row: 1, col: r.col + 1 }
  const seq = faceSequence(shelves)
  const i = seq.findIndex((f) => f.shelf.id === r.shelfId && f.face === r.face)
  const n = seq[i + 1]
  return n ? { shelfId: n.shelf.id, face: n.face, row: 1, col: 1 } : null
}

// 크기 밖에 서 있으면 스캔해도 판정에서 빠지므로 그 서가 첫 칸으로 옮긴다. 쓸 수 있는 칸이면 그대로 돌려준다.
export function usableCell(r: CellRef, shelves: Shelf[]): CellRef {
  const s = shelves.find((x) => x.id === r.shelfId)
  return !s || makeSeq(shelves)(r) !== null ? r : { shelfId: s.id, face: 'A', row: 1, col: 1 }
}

// 화면에는 A/B 대신 앞면/뒷면으로 보여 준다. 저장·내보내기 값은 A/B 그대로.
export const faceName = (f: Face) => (f === 'A' ? '앞면' : '뒷면')

// 칸 → 단 순으로 적는다. 스캔 방향(위 → 아래)으로 번호가 1-1, 1-2로 이어진다
export function describeCell(r: CellRef, shelves: Shelf[], long = false): string {
  const no = shelves.find((x) => x.id === r.shelfId)?.no ?? '?'
  return long
    ? `${no}번 서가, ${faceName(r.face)}, 위에서 ${r.row}번째 단, 왼쪽에서 ${r.col}번째 칸`
    : `${no}번 서가 ${faceName(r.face)} ${r.col}칸 ${r.row}단`
}
