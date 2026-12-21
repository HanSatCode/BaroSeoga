import type { Adjustment, Book, Cell, Room, Settings, Shelf } from '../types'
import { makeCompare } from '../callnumber/compare'
import { makeSeq } from '../layout/traverse'
import { judgeRoom, type Judgement } from '../judge/neighbors'
import { cellMoves, type Move } from '../judge/cell'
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

/** 이 자료실 몫의 책: 이 자료실 목록 + 직접 추가한 책 (+ 자료실 표시 전에 불러온 옛 목록) */
export const inRoom = (b: Book, roomId: string | null) => b.source === 'manual' || !b.roomId || b.roomId === roomId

export function buildReport(data: RoomData, books: Map<string, Book>, settings: Settings): Report {
  const seq = makeSeq(data.shelves, settings)
  const withSeq = data.cells.map((c) => ({ ...c, seq: seq(c) }))
  const ordered = withSeq.filter((c): c is Cell & { seq: number } => c.seq !== null).sort((a, b) => a.seq - b.seq)
  const orphans = withSeq.filter((c) => c.seq === null && c.barcodes.length)
  const cmp = makeCompare(settings)
  const judgement = judgeRoom(ordered, books, cmp)
  const moves = new Map(ordered.map((c) => [c.id, cellMoves(c, judgement, books, cmp)]))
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
    // 다른 자료실 목록의 책은 이 자료실에서 "확인 안 됨"으로 세지 않는다
    missing: findMissing(ordered, judgement, new Map([...books].filter(([, b]) => inRoom(b, data.room.id))), cmp),
    unknown: ordered.flatMap((cell) => cell.barcodes.filter((b) => !books.has(b)).map((barcode) => ({ barcode, cell }))),
    shelves: [...data.shelves].sort((a, b) => a.no - b.no).map((shelf) => ({ shelf, ...stat(ordered.filter((c) => c.shelfId === shelf.id)) })),
    total: stat(ordered),
  }
}
