import type { Adjustment, Book, Cell, Room, Settings, Shelf } from '../types'
import { compare } from '../callnumber/compare'
import { makeSeq } from '../layout/traverse'
import { judgeRoom, type Judgement } from '../judge/neighbors'
import { roomMoves, type Move } from '../judge/cell'
import { findMissing } from '../judge/missing'

export interface RoomData {
  room: Room
  shelves: Shelf[]
  cells: Cell[]
  adjustments: Adjustment[]
}

export interface ShelfStat {
  shelf: Shelf
  cells: number
  books: number
  misordered: number
  otherCell: number
  rate: number // 오배가율 (FR-904)
}

export interface Report {
  data: RoomData
  ordered: (Cell & { seq: number })[]
  orphans: Cell[]
  judgement: Judgement
  moves: Map<string, Move[]>
  done: Map<string, Move[]> // 이미 옮긴 책. 누적으로 볼 때만 채운다
  missing: Book[]
  unknown: { barcode: string; cell: Cell }[]
  shelves: ShelfStat[]
  total: Omit<ShelfStat, 'shelf'>
}

const roomsOf = (b: Book) => b.roomIds ?? (b.roomId ? [b.roomId] : [])

// 이 자료실 몫의 책: 이 자료실 목록 + 여기서 직접 추가한 책. 자료실 표시가 없는 옛 책은 목록이면 모든 자료실 몫, 직접 추가한 책이면 알 수 없어 뺀다
export const inRoom = (b: Book, roomId: string | null) => (roomsOf(b).length ? roomsOf(b).includes(roomId!) : b.source !== 'manual')

// 자료실 하나를 지운 뒤의 책. 다른 자료실도 쓰는 책과 직접 추가한 책은 남긴다. 바뀌지 않은 책은 같은 객체다
export function leaveRoom(books: Map<string, Book>, roomId: string | undefined): Map<string, Book> {
  const out = new Map<string, Book>()
  for (const [k, b] of books) {
    const rooms = roomsOf(b)
    if (b.source === 'manual' || !roomId || !rooms.includes(roomId)) out.set(k, b)
    else if (rooms.length > 1) out.set(k, { ...b, roomIds: rooms.filter((r) => r !== roomId) })
  }
  return out
}

// 자료실을 합친 뒤의 책. from 몫이던 책을 to 몫으로 바꾼다. 바뀌지 않은 책은 같은 객체다
export const joinRooms = (books: Map<string, Book>, from: string[], to: string) =>
  new Map([...books].map(([k, b]) => [k, roomsOf(b).some((r) => from.includes(r)) ? { ...b, roomIds: [...new Set(roomsOf(b).map((r) => (from.includes(r) ? to : r)))] } : b]))

// 이 자료실 목록을 새 목록으로 바꾼 뒤의 책. 다른 자료실 목록, 직접 추가한 책, 신착 책은 남긴다. 도서 목록에 반영한 신착 책은 목록을 지울 때(빈 목록)만 함께 지운다 (FR-110, FR-112, FR-113)
export function replaceList(books: Map<string, Book>, list: Book[], roomId: string | undefined, scanned = new Set<string>()): Map<string, Book> {
  const out = new Map([...leaveRoom(books, roomId)].filter(([, b]) => b.source === 'manual' || roomsOf(b).length))
  for (const [k, b] of books) if (b.source === 'new' || (b.arrived && list.length)) out.set(k, b.listed && inRoom(b, roomId ?? null) ? { ...b, listed: undefined } : b)
  for (const b of list) {
    const old = out.get(b.barcode)
    const others = old && old.source !== 'manual' ? roomsOf(old).filter((r) => r !== roomId) : []
    // 반영하지 않은 신착 책은 새 목록에 있어도 신착으로 둔다. 새 목록에 있고 이미 스캔했으면 넣을 자리를 찾을 일이 없어 목록 책이 된다
    const waiting = old?.source === 'new' && !scanned.has(b.barcode)
    out.set(b.barcode, { ...b, roomIds: roomId ? [...others, roomId] : others, ...(waiting && { source: 'new', listed: true }) })
  }
  return out
}

// 신착DB를 지금 목록에 더한 뒤의 책. 이미 목록에 있는 책은 아직 스캔되지 않았을 때만 신착으로 보고 정보는 목록 것을 쓴다. 직접 추가한 책과 겹치면 신착DB의 정보를 쓴다 (FR-113)
export function addArrivals(books: Map<string, Book>, list: Book[], roomId: string | undefined, scanned = new Set<string>()): Map<string, Book> {
  const out = new Map(books)
  for (const b of list) {
    const old = books.get(b.barcode)
    if (old?.source === 'list' && (scanned.has(b.barcode) || !inRoom(old, roomId ?? null))) continue
    const known = old?.source === 'list' || old?.listed ? old : undefined
    out.set(b.barcode, { ...(known ?? b), source: 'new', listed: (known && !known.arrived) || undefined, roomIds: [...new Set([...(old ? roomsOf(old) : []), ...(roomId ? [roomId] : [])])] })
  }
  return out
}

// 이 자료실의 신착 책을 도서 목록에 반영한 뒤의 책 (FR-113)
export const mergeArrivals = (books: Map<string, Book>, roomId: string | null) =>
  new Map([...books].map(([k, b]): [string, Book] => [k, b.source === 'new' && inRoom(b, roomId) ? { ...b, source: 'list', listed: undefined, arrived: b.listed ? undefined : true } : b]))

// 이 자료실의 신착 책만 지운 뒤의 책. 도서 목록에도 있는 책은 목록 책으로 되돌리고, 같은 신착 책을 쓰는 다른 자료실 몫은 남긴다 (FR-113)
export function dropArrivals(books: Map<string, Book>, roomId: string | undefined): Map<string, Book> {
  const out = new Map([...books].filter(([, b]) => b.source !== 'new'))
  for (const [k, b] of leaveRoom(books, roomId)) if (b.source === 'new' && roomsOf(b).length) out.set(k, b)
  for (const [k, b] of books) if (b.source === 'new' && b.listed && inRoom(b, roomId ?? null)) out.set(k, { ...b, source: 'list', listed: undefined })
  return out
}

export function buildReport(data: RoomData, books: Map<string, Book>, settings: Settings): Report {
  const seq = makeSeq(data.shelves)
  const withSeq = data.cells.map((c) => ({ ...c, seq: seq(c) }))
  const ordered = withSeq.filter((c): c is Cell & { seq: number } => c.seq !== null).sort((a, b) => a.seq - b.seq)
  const orphans = withSeq.filter((c) => c.seq === null && c.barcodes.length)
  const stray = new Set(orphans.flatMap((c) => c.barcodes))
  const cmp = compare
  const judgement = judgeRoom(ordered, books, cmp)
  const moves = roomMoves(ordered, judgement, books, cmp)
  const kindOf = (b: string) => judgement.verdicts.get(b)?.kind
  // 임시 번호는 바코드를 스캔해서 나온 오류가 아니므로 누적에서도 뺀다
  const unlisted = (b: string) => !books.has(b) || (settings.cumulative && books.get(b)!.source === 'manual' && !b.startsWith('TMP-'))
  // 옮긴 뒤 다시 틀렸거나 여러 칸에서 옮긴 책도 한 번만 센다
  const seen = new Set([...moves.values()].flat().map((m) => m.barcode))
  const done = new Map(ordered.map((c) => [c.id, settings.cumulative ? (c.fixed ?? []).filter((m) => !seen.has(m.barcode) && seen.add(m.barcode)) : []]))

  const stat = (cells: Cell[]) => {
    const all = cells.flatMap((c) => c.barcodes)
    const fixed = cells.flatMap((c) => done.get(c.id) ?? [])
    const count = (kind: Move['kind']) => all.filter((b) => kindOf(b) === kind).length + fixed.filter((m) => m.kind === kind).length
    const [misordered, otherCell] = [count('misordered'), count('otherCell')]
    return { cells: cells.length, books: all.length, misordered, otherCell, rate: all.length ? (misordered + otherCell) / all.length : 0 }
  }

  return {
    data,
    ordered,
    orphans,
    judgement,
    moves,
    done,
    // 다른 자료실 목록의 책, 스캔했지만 서가 크기 밖에 남은 책, 아직 꽂는 중일 수 있는 신착 책은 "확인 안 됨"으로 세지 않는다
    missing: findMissing(ordered, judgement, books, cmp).filter((b) => inRoom(b, data.room.id) && !stray.has(b.barcode) && b.source !== 'new'),
    unknown: ordered.flatMap((cell) => cell.barcodes.filter(unlisted).map((barcode) => ({ barcode, cell }))),
    shelves: [...data.shelves].sort((a, b) => a.no - b.no).map((shelf) => ({ shelf, ...stat(ordered.filter((c) => c.shelfId === shelf.id)) })),
    total: stat(ordered),
  }
}
