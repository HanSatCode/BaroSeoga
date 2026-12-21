import type { SortKey } from '../types'
import type { LocationDb } from '../export/locationDb'
import { parseCallNumber } from '../callnumber/parse'
import { makeCompare, type Compare } from '../callnumber/compare'

export type DbRoom = LocationDb['rooms'][number]
export type DbCell = DbRoom['cells'][number]

interface Placed {
  barcode: string
  key: SortKey
  cell: DbCell
}

export interface RoomIndex {
  room: DbRoom
  cmp: Compare
  sorted: Placed[] // 청구기호 순
  byBarcode: Map<string, Placed>
  books: LocationDb['books']
}

export function indexRoom(db: LocationDb, roomId: string): RoomIndex | null {
  const room = db.rooms.find((r) => r.id === roomId)
  if (!room) return null
  const cmp = makeCompare(db.rules)
  const placed: Placed[] = []
  for (const cell of room.cells) {
    for (const barcode of cell.books) {
      const key = db.books[barcode] && parseCallNumber(db.books[barcode][0])
      if (key) placed.push({ barcode, key, cell })
    }
  }
  placed.sort((a, b) => cmp(a.key, b.key))
  return { room, cmp, sorted: placed, byBarcode: new Map(placed.map((p) => [p.barcode, p])), books: db.books }
}

export type Located =
  | { kind: 'found' | 'insert'; barcode: string; cell: DbCell; left?: string; right?: string; alt?: DbCell; rank: number }
  | { kind: 'none'; barcode: string } // 이 자료실에서 찍힌 적 없는 책 (FR-711)

const upperBound = (idx: RoomIndex, key: SortKey) => {
  let lo = 0
  let hi = idx.sorted.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (idx.cmp(idx.sorted[mid].key, key) <= 0) lo = mid + 1
    else hi = mid
  }
  return lo
}

/** 반납 책 자리 찾기 (설계 4.12) */
export function locate(idx: RoomIndex, barcode: string): Located {
  const hit = idx.byBarcode.get(barcode)
  if (hit) {
    const i = hit.cell.books.indexOf(barcode)
    return { kind: 'found', barcode, cell: hit.cell, left: hit.cell.books[i - 1], right: hit.cell.books[i + 1], rank: idx.sorted.indexOf(hit) }
  }
  const info = idx.books[barcode]
  const key = info && parseCallNumber(info[0])
  if (!key) return { kind: 'none', barcode }
  const p = upperBound(idx, key)
  const pred = idx.sorted[p - 1]
  const succ = idx.sorted[p]
  // 자료실에 찍힌 범위 밖이면 다른 자료실 책으로 본다
  if (!pred || !succ) return { kind: 'none', barcode }
  if (pred.cell === succ.cell) return { kind: 'insert', barcode, cell: pred.cell, left: pred.barcode, right: succ.barcode, rank: p }
  // 앞뒤 책이 다른 칸이면 앞 책 칸 끝이나 뒤 책 칸 맨 앞, 둘 다 괜찮다
  return { kind: 'insert', barcode, cell: pred.cell, left: pred.barcode, alt: succ.cell, right: succ.barcode, rank: p }
}

// unknown: 찍은 옆 책이 위치 DB에 없어 판단할 수 없음. wrong.at: 찍은 옆 책이 원래 있어야 할 칸
export type Check = { kind: 'right' } | { kind: 'near' } | { kind: 'unknown' } | { kind: 'wrong'; at: DbCell }

/** 꽂은 뒤 바로 옆 책을 찍어 맞는 자리인지 확인 (설계 4.13) */
export function verify(idx: RoomIndex, target: Located, scanned: string): Check {
  if (target.kind === 'none') return { kind: 'unknown' }
  if (scanned === target.left || scanned === target.right) return { kind: 'right' }
  const p = idx.byBarcode.get(scanned)
  if (!p) return { kind: 'unknown' }
  // 위치 DB 이후 서가가 조금 바뀌었을 수 있으니 같은 칸이면 부드럽게 알린다
  if (p.cell === target.cell || p.cell === target.alt) return { kind: 'near' }
  return { kind: 'wrong', at: p.cell }
}
