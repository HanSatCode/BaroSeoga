import type { SortKey } from '../types'
import type { LocationDb } from '../export/locationDb'
import { parseCallNumber } from '../callnumber/parse'
import { compare, type Compare } from '../callnumber/compare'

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
  todo: Set<string> // 이제 꽂을 신착 책
}

// 숫자만 직접 입력해도 "Y1904523"처럼 앞글자가 붙은 책을 찾아 준다. 숫자가 같은 책이 둘 이상이면 어느 책인지 알 수 없어 입력한 그대로 둔다
export function fullBarcode(books: LocationDb['books'], barcode: string): string {
  if (!/^\d+$/.test(barcode) || books[barcode]) return barcode
  const same = Object.keys(books).filter((b) => b.replace(/^\D+/, '') === barcode)
  return same.length === 1 ? same[0] : barcode
}

// 앱과 같은 순서가 되게 출판년도 넣어 정렬 키를 만든다
export const keyOf = (book?: LocationDb['books'][string]): SortKey | null => {
  const key = book ? parseCallNumber(book[0]) : null
  return key && { ...key, pubYear: book![2] ?? 0 }
}

export function indexRoom(db: LocationDb, roomId: string): RoomIndex | null {
  const room = db.rooms.find((r) => r.id === roomId)
  if (!room) return null
  const cmp = compare
  const placed: Placed[] = []
  for (const cell of room.cells) {
    for (const barcode of cell.books) {
      const key = keyOf(db.books[barcode])
      if (key) placed.push({ barcode, key, cell })
    }
  }
  placed.sort((a, b) => cmp(a.key, b.key))
  return { room, cmp, sorted: placed, byBarcode: new Map(placed.map((p) => [p.barcode, p])), books: db.books, todo: new Set(db.todo) }
}

export type Located =
  | { kind: 'found' | 'insert'; barcode: string; cell: DbCell; left?: string; right?: string; alt?: DbCell; gap?: boolean; rank: number }
  | { kind: 'none'; barcode: string } // 이 자료실에서 스캔된 적 없는 책 (FR-711). 신착 책이면 아직 스캔하지 않은 구간의 책이다 (FR-716)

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

// 반납 책 자리 찾기 (설계 4.12)
export function locate(idx: RoomIndex, barcode: string): Located {
  const hit = idx.byBarcode.get(barcode)
  if (hit) {
    const i = hit.cell.books.indexOf(barcode)
    // 옆의 신착 책은 아직 안 꽂혀 있을 수 있어 건너뛰고 이미 꽂혀 있는 책을 알려 준다
    const shelved = (b: string) => !idx.todo.has(b)
    return { kind: 'found', barcode, cell: hit.cell, left: hit.cell.books.slice(0, i).findLast(shelved), right: hit.cell.books.slice(i + 1).find(shelved), rank: idx.sorted.indexOf(hit) }
  }
  const key = keyOf(idx.books[barcode])
  if (!key) return { kind: 'none', barcode }
  const p = upperBound(idx, key)
  const pred = idx.sorted.slice(0, p).findLast((x) => !idx.todo.has(x.barcode))
  const succ = idx.sorted.slice(p).find((x) => !idx.todo.has(x.barcode))
  // 자료실에 스캔된 범위 밖이면 다른 자료실 책으로 본다
  if (!pred || !succ) return { kind: 'none', barcode }
  // 신착 책은 앞뒤 책 사이에 스캔하지 않은 칸이 있으면 자리를 어림해 알려 주지 않고 직접 꽂게 한다
  if (idx.todo.has(barcode) && pred.cell !== succ.cell && succ.cell.gap) return { kind: 'none', barcode }
  if (pred.cell === succ.cell) return { kind: 'insert', barcode, cell: pred.cell, left: pred.barcode, right: succ.barcode, rank: p }
  // 앞뒤 책이 다른 칸이면 앞 책 칸 끝이나 뒤 책 칸 맨 앞, 둘 다 괜찮다. 단 사이에 스캔하지 않은 칸이 있으면(gap) 그 칸 자리일 수 있다
  return { kind: 'insert', barcode, cell: pred.cell, left: pred.barcode, alt: succ.cell, right: succ.barcode, gap: succ.cell.gap, rank: p }
}

// 여러 자료실에서 자리를 찾는다. 칸 기록에 이미 들어 있는 자료실이 먼저다
export function locateIn(rooms: RoomIndex[], barcode: string): { loc: Located; room: DbRoom } {
  const all = rooms.map((r) => ({ loc: locate(r, barcode), room: r.room }))
  return all.find((x) => x.loc.kind === 'found') ?? all.find((x) => x.loc.kind === 'insert') ?? all[0]
}
