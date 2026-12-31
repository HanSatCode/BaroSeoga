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

// 도서 목록을 새 목록으로 바꾼 뒤의 책. 직접 추가한 책과 신착 책은 남긴다. 도서 목록에 반영한 신착 책은 목록을 지울 때(빈 목록)만 함께 지운다 (FR-110, FR-113)
export function replaceList(books: Map<string, Book>, list: Book[], scanned = new Set<string>()): Map<string, Book> {
  const out = new Map<string, Book>()
  for (const [k, b] of books) if (b.source !== 'list' || (b.arrived && list.length)) out.set(k, b.listed ? { ...b, listed: undefined } : b)
  for (const b of list) {
    // 반영하지 않은 신착 책은 새 목록에 있어도 신착으로 둔다. 새 목록에 있고 이미 스캔했으면 넣을 자리를 찾을 일이 없어 목록 책이 된다
    const waiting = out.get(b.barcode)?.source === 'new' && !scanned.has(b.barcode)
    out.set(b.barcode, waiting ? { ...b, source: 'new', listed: true } : b)
  }
  return out
}

// 신착DB를 지금 목록에 더한 뒤의 책. 이미 목록에 있는 책은 아직 스캔되지 않았을 때만 신착으로 보고 정보는 목록 것을 쓴다. 직접 추가한 책과 겹치면 신착DB의 정보를 쓴다 (FR-113)
export function addArrivals(books: Map<string, Book>, list: Book[], scanned = new Set<string>()): Map<string, Book> {
  const out = new Map(books)
  for (const b of list) {
    const old = books.get(b.barcode)
    if (old?.source === 'list' && scanned.has(b.barcode)) continue
    const known = old?.source === 'list' || old?.listed ? old : undefined
    out.set(b.barcode, { ...(known ?? b), source: 'new', listed: (known && !known.arrived) || undefined })
  }
  return out
}

// 신착 책을 도서 목록에 반영한 뒤의 책 (FR-113)
export const mergeArrivals = (books: Map<string, Book>) =>
  new Map([...books].map(([k, b]): [string, Book] => [k, b.source === 'new' ? { ...b, source: 'list', listed: undefined, arrived: b.listed ? undefined : true } : b]))

// 신착 책(gone)을 지운 뒤의 책. 도서 목록 파일에도 있는 책은 목록 책으로 남긴다 (FR-113)
export const dropArrivals = (books: Map<string, Book>, gone: Set<string>) =>
  new Map([...books].flatMap(([k, b]): [string, Book][] => (!gone.has(k) ? [[k, b]] : b.arrived || (b.source === 'new' && !b.listed) ? [] : [[k, { ...b, source: 'list', listed: undefined }]])))

// elsewhere: 다른 자료실에서 스캔한 바코드. 도서 목록은 모든 자료실이 같이 쓴다
export function buildReport(data: RoomData, books: Map<string, Book>, settings: Settings, elsewhere: string[] = []): Report {
  const seq = makeSeq(data.shelves)
  const withSeq = data.cells.map((c) => ({ ...c, seq: seq(c) }))
  const ordered = withSeq.filter((c): c is Cell & { seq: number } => c.seq !== null).sort((a, b) => a.seq - b.seq)
  const orphans = withSeq.filter((c) => c.seq === null && c.barcodes.length)
  const stray = new Set([...orphans.flatMap((c) => c.barcodes), ...elsewhere])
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
    // 다른 자료실에서 스캔한 책, 스캔했지만 서가 크기 밖에 남은 책, 아직 꽂는 중일 수 있는 신착 책은 "확인 안 됨"으로 세지 않는다
    missing: findMissing(ordered, judgement, books, cmp).filter((b) => !stray.has(b.barcode) && b.source !== 'new'),
    unknown: ordered.flatMap((cell) => cell.barcodes.filter(unlisted).map((barcode) => ({ barcode, cell }))),
    shelves: [...data.shelves].sort((a, b) => a.no - b.no).map((shelf) => ({ shelf, ...stat(ordered.filter((c) => c.shelfId === shelf.id)) })),
    total: stat(ordered),
  }
}
