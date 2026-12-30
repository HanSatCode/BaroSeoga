import type { Book, RoomType } from '../types'
import type { RoomData } from './report'
import { makeSeq } from '../layout/traverse'
import { compare } from '../callnumber/compare'
import { judgeRoom } from '../judge/neighbors'
import { gapsIn } from '../judge/arrivals'
import { indexRoom, locate } from '../guide/locate'

export interface LocationDb {
  app: 'shelf-arranger'
  kind: 'location-db'
  schemaVersion: 1
  baseDate: string
  rooms: {
    id: string
    name: string
    type: RoomType
    shelves: { no: number; rows: number; cols: number; faces: 1 | 2 }[]
    cells: { shelf: number; face: 'A' | 'B'; row: number; col: number; seq: number; books: string[]; gap?: boolean }[] // gap: 앞 칸과 이 칸 사이에 아직 스캔하지 않은 칸이 있다
  }[]
  todo?: string[] // 꽂을 신착 책이나 반납 책. 있으면 이 책들과 옆 책만 담은 작은 위치 DB다 (FR-716, FR-717)
  returned?: boolean // todo가 반납 책이다. 노트북에서 이미 스캔했으므로 휴대폰은 받자마자 모두 목록에 담는다
  books: Record<string, [string, string, number?]> // 바코드 → [청구기호, 서명, 연도 기호 대신 비교할 출판년]. 이용자 정보는 넣지 않는다 (NFR-08)
}

// 모바일 가이드용 위치 DB (설계 5.2, FR-906)
export function buildLocationDb(rooms: RoomData[], books: Map<string, Book>, baseDate: string): LocationDb {
  return {
    app: 'shelf-arranger',
    kind: 'location-db',
    schemaVersion: 1,
    baseDate,
    rooms: rooms.map(({ room, shelves, cells }) => {
      const seq = makeSeq(shelves)
      const no = new Map(shelves.map((s) => [s.id, s.no]))
      // 제자리에 있는 책만 기준으로 보낸다. 잘못 꽂힌 책 옆으로 반납 책을 안내하지 않게
      const ordered = cells.flatMap((c) => (seq(c) === null ? [] : [{ ...c, seq: seq(c)! }])).sort((a, b) => a.seq - b.seq)
      const j = judgeRoom(ordered, books, compare)
      const gap = gapsIn(ordered)
      return {
        id: room.id,
        name: room.name,
        type: room.type,
        shelves: shelves.map(({ no, rows, cols, faces }) => ({ no, rows, cols, faces })),
        cells: cells
          .map((c) => ({ shelf: no.get(c.shelfId)!, face: c.face, row: c.row, col: c.col, seq: seq(c) ?? -1, books: c.barcodes.filter((b) => j.verdicts.get(b)?.kind === 'ok') }))
          .filter((c) => c.seq >= 0 && c.books.length)
          .sort((a, b) => a.seq - b.seq)
          .map((c, i, all) => (i && gap(all[i - 1].seq, c.seq) ? { ...c, gap: true } : c)),
      }
    }),
    books: Object.fromEntries([...books.values()].map((b) => [b.barcode, b.key.pubYear ? [b.callNumber, b.title, b.key.pubYear] : [b.callNumber, b.title]])),
  }
}

// 신착 책이나 반납 책을 꽂는 데 필요한 것만 남긴 위치 DB. 책마다 옆에 꽂혀 있는 책만 있으면 되므로 전체의 수십 분의 일로 줄어든다.
// 자리를 모르는 책도 휴대폰에서 스캔할 수 있게 청구기호와 서명은 담는다 (FR-716)
export function shelvingDb(db: LocationDb, todo: string[]): LocationDb {
  const index = db.rooms.map((r) => indexRoom(db, r.id)!)
  // 휴대폰도 모든 자료실에서 자리를 찾으므로 자료실마다 옆 책을 담는다. 자리를 모르는 책도 옆 책을 함께 담는다. 빼면 휴대폰은 그 사이에 스캔하지 않은 칸이 있는 줄 모르고 엉뚱한 자리를 알려 준다
  const near = index.flatMap((room) =>
    todo.flatMap((b) => {
      const at = locate(room, b)
      return at.kind === 'none' ? [] : [at.left, at.right].filter((x) => x !== undefined)
    }),
  )
  const keep = new Set([...todo, ...near])
  const rooms = db.rooms.map((r) => ({ ...r, cells: r.cells.map((c) => ({ ...c, books: c.books.filter((b) => keep.has(b)) })).filter((c) => c.books.length) }))
  return { ...db, rooms, todo, books: Object.fromEntries([...keep].map((b) => [b, db.books[b]])) }
}
