import type { Book, RoomType, Settings } from '../types'
import type { RoomData } from './report'
import { makeSeq } from '../layout/traverse'
import { compare } from '../callnumber/compare'
import { judgeRoom } from '../judge/neighbors'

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
    cells: { shelf: number; face: 'A' | 'B'; row: number; col: number; seq: number; books: string[]; gap?: boolean }[] // gap: 앞 칸과 이 칸 사이에 아직 안 찍은 칸이 있다
  }[]
  books: Record<string, [string, string]> // 바코드 → [청구기호, 서명]. 이용자 정보는 넣지 않는다 (NFR-08)
}

/** 모바일 가이드용 위치 DB (설계 5.2, FR-906) */
export function buildLocationDb(rooms: RoomData[], books: Map<string, Book>, settings: Settings, baseDate: string): LocationDb {
  return {
    app: 'shelf-arranger',
    kind: 'location-db',
    schemaVersion: 1,
    baseDate,
    rooms: rooms.map(({ room, shelves, cells }) => {
      const seq = makeSeq(shelves, settings)
      const no = new Map(shelves.map((s) => [s.id, s.no]))
      // 제자리에 있는 책만 기준으로 보낸다. 잘못 꽂힌 책 옆으로 반납 책을 안내하지 않게
      const ordered = cells.flatMap((c) => (seq(c) === null ? [] : [{ ...c, seq: seq(c)! }])).sort((a, b) => a.seq - b.seq)
      const j = judgeRoom(ordered, books, compare)
      const known = new Set(ordered.filter((c) => c.barcodes.length || c.status === 'empty').map((c) => c.seq))
      const gap = (from: number, to: number) => {
        for (let s = from + 1; s < to; s++) if (!known.has(s)) return true
        return false
      }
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
    books: Object.fromEntries([...books.values()].map((b) => [b.barcode, [b.callNumber, b.title]])),
  }
}

/** 외부 연동 형식 (요구사항 6.2, FR-907): UTF-8 BOM CSV, 책 한 권이 한 행 */
export function externalCsv(rooms: RoomData[], books: Map<string, Book>, settings: Settings): string {
  const esc = (v: string | number) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v))
  const lines = [['barcode', 'callNumber', 'title', 'room', 'shelf', 'face', 'row', 'col', 'shelfSize', 'order', 'scannedAt'].join(',')]
  for (const { room, shelves, cells } of rooms) {
    const seq = makeSeq(shelves, settings)
    const byId = new Map(shelves.map((s) => [s.id, s]))
    for (const c of [...cells].sort((a, b) => (seq(a) ?? 0) - (seq(b) ?? 0))) {
      const s = byId.get(c.shelfId)
      if (!s || seq(c) === null) continue
      c.barcodes.forEach((b, i) => {
        const book = books.get(b)
        lines.push([b, book?.callNumber ?? '', book?.title ?? '', room.name, s.no, c.face, c.row, c.col, `${s.rows}x${s.cols}`, i + 1, new Date(c.updatedAt).toISOString()].map(esc).join(','))
      })
    }
  }
  return '\uFEFF' + lines.join('\r\n')
}
