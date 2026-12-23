import type { CellRef, Face, Settings, Shelf } from '../types'

type Layout = Pick<Settings, 'skipBottomRow'>

export const cellId = (r: CellRef) => `${r.shelfId}:${r.face}:${r.row}:${r.col}`

export function parseCellId(id: string): CellRef {
  const [shelfId, face, row, col] = id.split(':')
  return { shelfId, face: face as Face, row: Number(row), col: Number(col) }
}

/** 맨 아랫단 비움이 켜져 있으면 스캔하는 단은 하나 적다 (FR-405). */
export const usableRows = (s: Shelf, l: Layout) => (l.skipBottomRow && s.rows > 1 ? s.rows - 1 : s.rows)

/** 면이 이어지는 순서는 앞면 → 뒷면 → 다음 서가로 고정이다: 1A 1B 2A 2B… */
export function faceSequence(shelves: Shelf[]): { shelf: Shelf; face: Face }[] {
  const sorted = [...shelves].sort((a, b) => a.no - b.no)
  const faces = (s: Shelf): Face[] => (s.faces === 2 ? ['A', 'B'] : ['A'])
  return sorted.flatMap((shelf) => faces(shelf).map((face) => ({ shelf, face })))
}

/** 자료실 안 칸 순서 번호. 서가 크기·설정이 바뀌어도 맞도록 저장하지 않고 그때그때 계산한다. 범위 밖 칸은 null. */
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
    return o + (r.row - 1) * s.cols + (r.col - 1)
  }
}

/** 책이 이어지는 다음 칸(가로 우선, makeSeq와 같은 순서). 경계 조정에 쓴다. 마지막 면의 끝이면 null (FR-507). */
export function nextCell(r: CellRef, shelves: Shelf[], l: Layout): CellRef | null {
  const s = shelves.find((x) => x.id === r.shelfId)
  if (!s) return null
  if (r.col < s.cols) return { ...r, col: r.col + 1 }
  if (r.row < usableRows(s, l)) return { ...r, row: r.row + 1, col: 1 }
  return nextFace(r, shelves)
}

/** 찍을 때 넘어가는 다음 칸. 한 자리에 서서 찍게 위 → 아래로 간 뒤 오른쪽 칸 맨 위로. 마지막 면의 끝이면 null → 호출한 쪽이 새 서가를 만든다 (FR-403, FR-412). */
export function nextScanCell(r: CellRef, shelves: Shelf[], l: Layout): CellRef | null {
  const s = shelves.find((x) => x.id === r.shelfId)
  if (!s) return null
  if (r.row < usableRows(s, l)) return { ...r, row: r.row + 1 }
  if (r.col < s.cols) return { ...r, row: 1, col: r.col + 1 }
  return nextFace(r, shelves)
}

function nextFace(r: CellRef, shelves: Shelf[]): CellRef | null {
  const seq = faceSequence(shelves)
  const i = seq.findIndex((f) => f.shelf.id === r.shelfId && f.face === r.face)
  const n = seq[i + 1]
  return n ? { shelfId: n.shelf.id, face: n.face, row: 1, col: 1 } : null
}

/**
 * 크기 밖이나 건너뛰는 단에 서 있으면 찍어도 판정에서 빠지므로 쓸 수 있는 칸으로 옮긴다.
 * 건너뛰는 단이면 이어서 찍을 다음 칸, 그 밖에는 그 서가 첫 칸. 쓸 수 있는 칸이면 그대로 돌려준다.
 */
export function usableCell(r: CellRef, shelves: Shelf[], l: Layout): CellRef {
  const s = shelves.find((x) => x.id === r.shelfId)
  if (!s || makeSeq(shelves, l)(r) !== null) return r
  const skipped = r.row <= s.rows && r.col <= s.cols && (r.face === 'A' || s.faces === 2)
  return (skipped && nextScanCell(r, shelves, l)) || { shelfId: s.id, face: 'A', row: 1, col: 1 }
}

/** 화면에는 A/B 대신 앞면/뒷면으로 보여 준다. 저장·내보내기 값은 A/B 그대로. */
export const faceName = (f: Face) => (f === 'A' ? '앞면' : '뒷면')

/** 칸 → 단 순으로 적는다. 찍는 방향(위 → 아래)으로 번호가 1-1, 1-2로 이어진다 */
export function describeCell(r: CellRef, shelves: Shelf[], long = false): string {
  const no = shelves.find((x) => x.id === r.shelfId)?.no ?? '?'
  return long
    ? `${no}번 서가, ${faceName(r.face)}, 위에서 ${r.row}번째 단, 왼쪽에서 ${r.col}번째 칸`
    : `${no}번 서가 ${faceName(r.face)} ${r.col}칸 ${r.row}단`
}
