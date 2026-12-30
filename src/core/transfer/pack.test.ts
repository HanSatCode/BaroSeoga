import { expect, it } from 'vitest'
import type { LocationDb } from '../export/locationDb'
import { pack, unpack } from './pack'

it('작게 줄였다가 되돌리면 서명만 잘리고 나머지는 그대로다', () => {
  const cell = { shelf: 1, face: 'A' as const, row: 1, col: 1, seq: 0 }
  const db: LocationDb = {
    app: 'shelf-arranger',
    kind: 'location-db',
    schemaVersion: 1,
    baseDate: '2026-12-29',
    rooms: [
      {
        id: 'r1',
        name: '제1자료실',
        type: 'domestic',
        shelves: [{ no: 1, rows: 5, cols: 5, faces: 2 }],
        cells: [
          { ...cell, books: ['Y0000100', 'Y0000099'] },
          { ...cell, row: 2, seq: 1, gap: true, books: ['0', '12345678901234567890', 'D0000000001'] },
        ],
      },
      { id: 'r2', name: '제2자료실', type: 'domestic', shelves: [], cells: [{ ...cell, books: ['Y0000007'] }] },
    ],
    books: {
      Y0000100: ['413.5 ㄱ100ㄱ v.1', '통계학'],
      Y0000099: ['413.5 ㄱ100ㄱ v.2', '통계학', 2020],
      Y0000007: ['005 ㄱ1ㄱ', '열다섯 글자보다 훨씬 더 긴 서명이에요'],
      '0': ['999.9 ㅎ999ㅎ', ''],
      '12345678901234567890': ['', '청구기호가 없는 책'],
      D0000000001: ['999.9 ㅎ999ㅎ\n별치', '줄바꿈이 든 책', 1999],
    },
  }
  const got = unpack(pack(db))
  expect(got.books.Y0000007[1]).toBe('열다섯 글자보다 훨씬 더 긴…')
  expect({ ...got, books: { ...got.books, Y0000007: db.books.Y0000007 } }).toEqual(db)
})
