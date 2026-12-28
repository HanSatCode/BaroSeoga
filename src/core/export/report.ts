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
  missing: Book[]
  unknown: { barcode: string; cell: Cell }[]
  shelves: ShelfStat[]
  total: Omit<ShelfStat, 'shelf'>
}

const roomsOf = (b: Book) => b.roomIds ?? (b.roomId ? [b.roomId] : [])

/** 이 자료실 몫의 책: 이 자료실 목록 + 여기서 직접 추가한 책. 자료실 표시가 없는 옛 책은 목록이면 모든 자료실 몫, 직접 추가한 책이면 알 수 없어 뺀다 */
export const inRoom = (b: Book, roomId: string | null) => (roomsOf(b).length ? roomsOf(b).includes(roomId!) : b.source === 'list')

/** 자료실 하나를 지운 뒤의 책. 다른 자료실도 쓰는 책과 직접 추가한 책은 남긴다. 바뀌지 않은 책은 같은 객체다 */
export function leaveRoom(books: Map<string, Book>, roomId: string | undefined): Map<string, Book> {
  const out = new Map<string, Book>()
  for (const [k, b] of books) {
    const rooms = roomsOf(b)
    if (b.source === 'manual' || !roomId || !rooms.includes(roomId)) out.set(k, b)
    else if (rooms.length > 1) out.set(k, { ...b, roomIds: rooms.filter((r) => r !== roomId) })
  }
  return out
}

/** 자료실을 합친 뒤의 책. from 몫이던 책을 to 몫으로 바꾼다. 바뀌지 않은 책은 같은 객체다 */
export const joinRooms = (books: Map<string, Book>, from: string[], to: string) =>
  new Map([...books].map(([k, b]) => [k, roomsOf(b).some((r) => from.includes(r)) ? { ...b, roomIds: [...new Set(roomsOf(b).map((r) => (from.includes(r) ? to : r)))] } : b]))

/** 이 자료실 목록을 새 목록으로 바꾼 뒤의 책. 다른 자료실 목록과 직접 추가한 책은 남긴다 (FR-110, FR-112) */
export function replaceList(books: Map<string, Book>, list: Book[], roomId: string | undefined): Map<string, Book> {
  const out = new Map([...leaveRoom(books, roomId)].filter(([, b]) => b.source === 'manual' || roomsOf(b).length))
  for (const b of list) {
    const old = out.get(b.barcode)
    const others = old?.source === 'list' ? roomsOf(old) : []
    out.set(b.barcode, { ...b, roomIds: roomId ? [...others, roomId] : others })
  }
  return out
}

export function buildReport(data: RoomData, books: Map<string, Book>, settings: Settings): Report {
  const seq = makeSeq(data.shelves, settings)
  const withSeq = data.cells.map((c) => ({ ...c, seq: seq(c) }))
  const ordered = withSeq.filter((c): c is Cell & { seq: number } => c.seq !== null).sort((a, b) => a.seq - b.seq)
  const orphans = withSeq.filter((c) => c.seq === null && c.barcodes.length)
  const stray = new Set(orphans.flatMap((c) => c.barcodes))
  const cmp = compare
  const judgement = judgeRoom(ordered, books, cmp)
  const moves = roomMoves(ordered, judgement, books, cmp)
  const kindOf = (b: string) => judgement.verdicts.get(b)?.kind

  const stat = (cells: Cell[]) => {
    const all = cells.flatMap((c) => c.barcodes)
    const misordered = all.filter((b) => kindOf(b) === 'misordered').length
    const otherCell = all.filter((b) => kindOf(b) === 'otherCell').length
    return { cells: cells.length, books: all.length, misordered, otherCell, rate: all.length ? (misordered + otherCell) / all.length : 0 }
  }

  return {
    data,
    ordered,
    orphans,
    judgement,
    moves,
    // 다른 자료실 목록의 책과, 찍었지만 서가 크기 밖에 남은 책은 "확인 안 됨"으로 세지 않는다
    missing: findMissing(ordered, judgement, new Map([...books].filter(([k, b]) => inRoom(b, data.room.id) && !stray.has(k))), cmp),
    unknown: ordered.flatMap((cell) => cell.barcodes.filter((b) => !books.has(b)).map((barcode) => ({ barcode, cell }))),
    shelves: [...data.shelves].sort((a, b) => a.no - b.no).map((shelf) => ({ shelf, ...stat(ordered.filter((c) => c.shelfId === shelf.id)) })),
    total: stat(ordered),
  }
}
