import type { Cell, CellRef, Face, Settings, Shelf } from '../types'

type Layout = Pick<Settings, 'skipBottomRow'>

export const cellId = (r: CellRef) => `${r.shelfId}:${r.face}:${r.row}:${r.col}`

export function parseCellId(id: string): CellRef {
  const [shelfId, face, row, col] = id.split(':')
  return { shelfId, face: face as Face, row: Number(row), col: Number(col) }
}

// 맨 아랫단 비움이 켜져 있으면 스캔하는 단은 하나 적다 (FR-405).
export const usableRows = (s: Shelf, l: Layout) => (l.skipBottomRow && s.rows > 1 ? s.rows - 1 : s.rows)

// 면이 이어지는 순서는 앞면 → 뒷면 → 다음 서가로 고정이다: 1A 1B 2A 2B…
export function faceSequence(shelves: Shelf[]): { shelf: Shelf; face: Face }[] {
  const sorted = [...shelves].sort((a, b) => a.no - b.no)
  const faces = (s: Shelf): Face[] => (s.faces === 2 ? ['A', 'B'] : ['A'])
  return sorted.flatMap((shelf) => faces(shelf).map((face) => ({ shelf, face })))
}

// 자료실 안 칸 순서 번호. 책은 한 칸 줄을 위에서 아래로 채운 뒤 오른쪽 줄로 이어진다(실제 서가에서 확인). 서가 크기·설정이 바뀌어도 맞도록 저장하지 않고 그때그때 계산한다. 범위 밖 칸은 null.
export function makeSeq(shelves: Shelf[], l: Layout): (r: CellRef) => number | null {
  const offset = new Map<string, number>()
  let acc = 0
  for (const { shelf, face } of faceSequence(shelves)) {
    offset.set(shelf.id + face, acc)
    acc += usableRows(shelf, l) * shelf.cols
  }
  const byId = new Map(shelves.map((s) => [s.id, s]))
  return (r) => {
    const s = byId.get(r.shelfId)
    const o = offset.get(r.shelfId + r.face)
    if (!s || o === undefined || r.row > usableRows(s, l) || r.col > s.cols) return null
    return o + (r.col - 1) * usableRows(s, l) + (r.row - 1)
  }
}

// 앞 자료실이 끝난 바로 다음 칸부터 뒤 자료실 칸을 이어 붙인다. 서가는 앞에서부터 채우고 끝에 남는 빈 서가는 뺀다. moveId는 원래 칸 id를 받아 옮겨 간 칸 id를 돌려준다
export function chainCells(rooms: { shelves: Shelf[]; cells: Cell[] }[], l: Layout) {
  const shelves = rooms.flatMap((r) => r.shelves).map((s, i) => ({ ...s, no: i + 1 }))
  const slots = faceSequence(shelves).flatMap(({ shelf, face }) => {
    const rows = usableRows(shelf, l)
    return Array.from({ length: rows * shelf.cols }, (_, i): CellRef => ({ shelfId: shelf.id, face, row: (i % rows) + 1, col: Math.floor(i / rows) + 1 }))
  })
  const out = new Map<string, Cell>()
  const moved = new Map<string, string>()
  let start = 0
  rooms.forEach(({ shelves, cells }, n) => {
    const seq = makeSeq(shelves, l)
    const used = cells.filter((c) => c.barcodes.length || c.status !== 'scanning' || c.fixed?.length).flatMap((c) => seq(c) ?? [])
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
export function rowwiseCell<T extends CellRef>(r: T, s: Shelf, l: Layout): T {
  const k = (r.col - 1) * usableRows(s, l) + r.row - 1
  return { ...r, row: Math.floor(k / s.cols) + 1, col: (k % s.cols) + 1 }
}

// 다음 칸. 위 → 아래로 간 뒤 오른쪽 칸 맨 위로. 스캔 순서와 책이 이어지는 순서(makeSeq)가 같다. 마지막 면의 끝이면 null → 스캔할 때는 호출한 쪽이 새 서가를 만든다 (FR-403, FR-412, FR-507).
export function nextCell(r: CellRef, shelves: Shelf[], l: Layout): CellRef | null {
  const s = shelves.find((x) => x.id === r.shelfId)
  if (!s) return null
  if (r.row < usableRows(s, l)) return { ...r, row: r.row + 1 }
  if (r.col < s.cols) return { ...r, row: 1, col: r.col + 1 }
  const seq = faceSequence(shelves)
  const i = seq.findIndex((f) => f.shelf.id === r.shelfId && f.face === r.face)
  const n = seq[i + 1]
  return n ? { shelfId: n.shelf.id, face: n.face, row: 1, col: 1 } : null
}

// 크기 밖이나 건너뛰는 단에 서 있으면 스캔해도 판정에서 빠지므로 쓸 수 있는 칸으로 옮긴다.
// 건너뛰는 단이면 이어서 스캔할 다음 칸, 그 밖에는 그 서가 첫 칸. 쓸 수 있는 칸이면 그대로 돌려준다.
export function usableCell(r: CellRef, shelves: Shelf[], l: Layout): CellRef {
  const s = shelves.find((x) => x.id === r.shelfId)
  if (!s || makeSeq(shelves, l)(r) !== null) return r
  const skipped = r.row <= s.rows && r.col <= s.cols && (r.face === 'A' || s.faces === 2)
  return (skipped && nextCell(r, shelves, l)) || { shelfId: s.id, face: 'A', row: 1, col: 1 }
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
