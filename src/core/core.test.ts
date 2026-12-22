import { describe, expect, it } from 'vitest'
import { parseCallNumber } from './callnumber/parse'
import { compare } from './callnumber/compare'
import { lisIndices } from './judge/lis'
import { judgeRoom } from './judge/neighbors'
import { applyMove, applyMoves, cellMoves } from './judge/cell'
import { hangul2eng } from './input/hangul2eng'
import { parseCsv } from './input/readTable'
import { makeSeq, nextCell } from './layout/traverse'
import { DEFAULT_SETTINGS, type Book, type Cell, type Shelf } from './types'
import { buildLocationDb } from './export/locationDb'
import { benchRoom } from './bench'
import { diffById } from './diff'
import { fitColumns } from '../app/pages/mapFit'

const cmp = compare
const key = (c: string, vc = '') => parseCallNumber(c, vc)!
const sortCalls = (calls: string[]) => [...calls].sort((a, b) => cmp(key(a), key(b)))

describe('청구기호', () => {
  it('실제 목록 형식을 나눈다', () => {
    expect(key('516.3 L478w이 -2002')).toMatchObject({ classNo: 516.3, year: 2002, author: { script: 1, head: 'L', digits: '478', tail: 'w이' } })
    expect(key('619.08 ㅇ132 v.16', 'C2')).toMatchObject({ volume: '16', copy: 2, author: { head: 'ㅇ', digits: '132' } })
    expect(key('542 ㅅ746ㅅ', 'V4 . C4')).toMatchObject({ volume: '4', copy: 4 })
    expect(key('813.7-김84ㅈ').author).toMatchObject({ head: '김', digits: '84', tail: 'ㅈ' })
    expect(parseCallNumber('영남대 리모콘')).toBeNull()
  })

  it('분류번호는 숫자로, 한글 저자기호가 영문보다 먼저, 영문 숫자는 소수로 비교한다', () => {
    expect(sortCalls(['610.92 ㅈ462ㅅ', '610.9 ㅈ462ㅅ', '610.92 A12b'])).toEqual(['610.9 ㅈ462ㅅ', '610.92 ㅈ462ㅅ', '610.92 A12b'])
    expect(sortCalls(['500 R75a', '500 R743a'])).toEqual(['500 R743a', '500 R75a'])
    expect(sortCalls(['500 ㄱ462ㅅ', '500 ㄱ46ㅅ'])).toEqual(['500 ㄱ46ㅅ', '500 ㄱ462ㅅ'])
    expect(sortCalls(['500 ㄱ12ㄴㅅ', '500 ㄱ12ㅅ'])).toEqual(['500 ㄱ12ㄴㅅ', '500 ㄱ12ㅅ'])
  })

  it('복본·권차·연도는 숫자로 비교한다', () => {
    const a = key('500 ㄱ1ㅅ', 'C27')
    const b = key('500 ㄱ1ㅅ', 'C5')
    expect(cmp(b, a)).toBeLessThan(0)
    expect(cmp(key('500 ㄱ1ㅅ -1974'), key('500 ㄱ1ㅅ -2001'))).toBeLessThan(0)
    expect(cmp(key('500 ㄱ1ㅅ', 'V2'), key('500 ㄱ1ㅅ', 'V10'))).toBeLessThan(0)
  })

  it('별치기호 없는 책이 먼저, 별치기호끼리는 알파벳 순이다', () => {
    expect(sortCalls(['R 500 ㄱ1ㅅ', '500 ㄱ1ㅅ', 'CR 500 ㄱ1ㅅ'])).toEqual(['500 ㄱ1ㅅ', 'CR 500 ㄱ1ㅅ', 'R 500 ㄱ1ㅅ'])
  })

  it('한글 저자기호 숫자도 소수로 본다 (리재철 표: ㄱ=1, ㄴ=19, ㄷ=2)', () => {
    expect(sortCalls(['500 김47ㅅ', '500 김462ㅅ'])).toEqual(['500 김462ㅅ', '500 김47ㅅ'])
    expect(sortCalls(['500 이22ㅅ', '500 이192ㅅ', '500 이12ㅅ'])).toEqual(['500 이12ㅅ', '500 이192ㅅ', '500 이22ㅅ'])
  })
})

describe('판정', () => {
  it('최장 비감소 부분수열', () => {
    expect(lisIndices([1, 3, 2, 2, 5, 4], (a, b) => a - b)).toEqual([0, 2, 3, 5])
  })

  const book = (barcode: string, call: string): Book => ({ barcode, callNumber: call, title: barcode, key: key(call), source: 'list' })
  const cell = (id: string, barcodes: string[]): Cell => ({ id, roomId: 'r', shelfId: 's', face: 'A', row: 1, col: Number(id), status: 'done', excludeSort: false, barcodes, updatedAt: 0 })
  const books = new Map(
    [book('a', '100 ㄱ1'), book('b', '100 ㄱ2'), book('c', '100 ㄱ3'), book('d', '100 ㄱ4'), book('e', '100 ㄱ5'), book('f', '200 ㄱ1'), book('g', '200 ㄱ2'), book('h', '200 ㄱ3')].map((b) => [b.barcode, b]),
  )

  it('칸 안 오배가와 다른 칸 책을 나누고, 안내대로 옮기면 정렬된다', () => {
    const c1 = cell('1', ['a', 'd', 'b', 'c', 'g', 'e'])
    const c2 = cell('2', ['f', 'h'])
    const j = judgeRoom([c1, c2], books, cmp)
    expect(j.verdicts.get('d')).toEqual({ kind: 'misordered' })
    expect(j.verdicts.get('g')).toMatchObject({ kind: 'otherCell', targetCellId: '2', after: 'f' })
    expect(j.incoming.get('2')).toBe(1)
    const moves = cellMoves(c1, j, books, cmp)
    expect(applyMoves(c1.barcodes, moves)).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(moves.find((m) => m.barcode === 'd')).toMatchObject({ steps: 2, dir: '뒤', after: 'c' })
  })

  it('칸 경계에 걸친 책은 어느 칸에 있어도 오류가 아니다', () => {
    const j = judgeRoom([cell('1', ['a', 'b', 'c']), cell('2', ['d', 'e', 'f'])], books, cmp)
    expect([...j.verdicts.values()].every((v) => v.kind === 'ok')).toBe(true)
    const j2 = judgeRoom([cell('1', ['a', 'b', 'c', 'd']), cell('2', ['e', 'f'])], books, cmp)
    expect(j2.verdicts.get('d')).toEqual({ kind: 'ok' })
  })

  it('가이드용 위치 DB에는 제자리에 있는 책만 넣는다', () => {
    const shelf: Shelf = { id: 's', roomId: 'r', no: 1, rows: 1, cols: 2, faces: 1 }
    const data = [{ room: { id: 'r', name: '1', type: 'domestic' as const, createdAt: 0 }, shelves: [shelf], cells: [cell('1', ['a', 'd', 'b', 'c', 'g', 'e']), cell('2', ['f', 'h'])], adjustments: [] }]
    const db = buildLocationDb(data, books, DEFAULT_SETTINGS, '2026-12-21')
    expect(db.rooms[0].cells.map((c) => c.books)).toEqual([['a', 'b', 'c', 'e'], ['f', 'h']])
  })
})

describe('입력', () => {
  it('한글 상태로 깨진 바코드를 되돌린다', () => {
    expect(hangul2eng('ㅛ0060259')).toBe('Y0060259')
    expect(hangul2eng('뮤12')).toBe('AB12')
  })
  it('CSV 따옴표와 줄바꿈', () => {
    expect(parseCsv('a,"b,c","d""e"\r\n1,2,3')).toEqual([['a', 'b,c', 'd"e'], ['1', '2', '3']])
  })
})

describe('칸 순회', () => {
  const shelves: Shelf[] = [{ id: 's1', roomId: 'r', no: 1, rows: 2, cols: 2, faces: 2 }]
  const L = { skipBottomRow: false }
  it('가로 우선, A면 다음 B면, 끝나면 null', () => {
    expect(nextCell({ shelfId: 's1', face: 'A', row: 1, col: 2 }, shelves, L)).toEqual({ shelfId: 's1', face: 'A', row: 2, col: 1 })
    expect(nextCell({ shelfId: 's1', face: 'A', row: 2, col: 2 }, shelves, L)).toEqual({ shelfId: 's1', face: 'B', row: 1, col: 1 })
    expect(nextCell({ shelfId: 's1', face: 'B', row: 2, col: 2 }, shelves, L)).toBeNull()
    expect(makeSeq(shelves, L)({ shelfId: 's1', face: 'B', row: 1, col: 2 })).toBe(5)
  })
  it('맨 아랫단 비움', () => {
    const S = { ...L, skipBottomRow: true }
    expect(nextCell({ shelfId: 's1', face: 'A', row: 1, col: 2 }, shelves, S)).toEqual({ shelfId: 's1', face: 'B', row: 1, col: 1 })
  })
})

describe('반납 가이드', async () => {
  const { indexRoom, locate } = await import('./guide/locate')
  const db = {
    app: 'shelf-arranger', kind: 'location-db', schemaVersion: 1, baseDate: '2026-12-21',
    rooms: [{ id: 'r', name: '제1자료실', type: 'domestic', shelves: [{ no: 1, rows: 5, cols: 5, faces: 2 }],
      cells: [{ shelf: 1, face: 'A', row: 1, col: 1, seq: 0, books: ['a', 'b'] }, { shelf: 1, face: 'A', row: 1, col: 2, seq: 1, books: ['d', 'e'] }] }],
    books: { a: ['100 ㄱ1', 'A'], b: ['100 ㄱ2', 'B'], c: ['100 ㄱ3', 'C'], d: ['100 ㄱ4', 'D'], e: ['100 ㄱ5', 'E'], x: ['900 ㄱ1', 'X'] },
  } as const
  const idx = indexRoom(db as never, 'r')!
  it('찍힌 책은 그 자리, 안 찍힌 책은 들어갈 자리, 범위 밖은 없음', () => {
    expect(locate(idx, 'a')).toMatchObject({ kind: 'found', right: 'b' })
    const c = locate(idx, 'c')
    expect(c).toMatchObject({ kind: 'insert', left: 'b', right: 'd', cell: { col: 1 }, alt: { col: 2 } })
    expect(locate(idx, 'x').kind).toBe('none')
  })
})

it('옮길 책 완료: 칸 기록에 반영', () => {
  expect(applyMove(['a', 'c', 'b'], { barcode: 'b', kind: 'misordered', after: 'a' }).from).toEqual(['a', 'b', 'c'])
  expect(applyMove(['b', 'a'], { barcode: 'b', kind: 'misordered', before: 'c' }).from).toEqual(['b', 'a']) // 기준 책이 없으면 맨 앞
  const r = applyMove(['x', 'm'], { barcode: 'm', kind: 'otherCell', targetCellId: 't', after: 'l', before: 'n' }, ['k', 'l', 'n'])
  expect(r).toEqual({ from: ['x'], to: ['k', 'l', 'm', 'n'] })
  expect(applyMove(['m'], { barcode: 'm', kind: 'otherCell', targetCellId: 't', after: 'z' }, ['p', 'q']).to).toEqual(['m', 'p', 'q'])
  expect(applyMove(['m'], { barcode: 'm', kind: 'otherCell', targetCellId: 't', before: 'z' }, ['p', 'q']).to).toEqual(['p', 'q', 'm'])
})

/** 가상의 책. 시드가 같으면 늘 같은 책이 나온다 */
function syntheticBooks(n: number): Book[] {
  let s = 7
  const r = (m: number) => ((s = (s * 16807) % 2147483647), s % m)
  const heads = 'ㄱㄴㄷㄹㅁㅂㅅㅇㅈㅊㅋㅌㅍㅎ'
  return Array.from({ length: n }, (_, i) => {
    const callNumber = `${100 + r(900)}.${r(1000)} ${heads[r(14)]}${10 + r(990)}${heads[r(14)]}`
    return { barcode: `BENCH${String(i).padStart(7, '0')}`, callNumber, title: '', key: parseCallNumber(callNumber)!, source: 'list' }
  })
}

it('되돌리기: 바뀐 것만 다시 쓰고 새로 생긴 것은 지운다', () => {
  const [a, b, c] = ['a', 'b', 'c'].map((id) => ({ id }))
  expect(diffById([a, { id: 'b' }, { id: 'd' }], [a, b, c])).toEqual({ put: [b, c], del: ['d'] })
})

describe('성능 테스트', () => {
  it('가상 자료실에 책이 빠지거나 겹치지 않고, 칸이 순서대로 이어진다', () => {
    const { shelves, cells } = benchRoom(syntheticBooks(2000), cmp, { rows: 3, cols: 5 })
    const all = cells.flatMap((c) => c.barcodes)
    expect(all).toHaveLength(2000)
    expect(new Set(all).size).toBe(2000)
    expect(cells.map(makeSeq(shelves, { skipBottomRow: false }))).toEqual(cells.map((_, i) => i))
  })
})

describe('자료실 지도 배치', () => {
  it('상자에 다 들어가는 배치 중 칸이 가장 큰 것을 고른다', () => {
    expect(fitColumns(900, 600, 1, 6, 6)).toBe(1)
    expect(fitColumns(900, 300, 4, 6, 6)).toBeGreaterThan(1) // 한 줄씩 쌓으면 높이가 넘친다
    expect(fitColumns(300, 100, 40, 6, 6)).toBeGreaterThanOrEqual(1) // 안 들어가면 스크롤하되 깨지지 않는다
    expect(fitColumns(4000, 200, 40, 6, 6)).toBe(4) // 아무리 넓어도 한 줄에 4개까지
  })
})
