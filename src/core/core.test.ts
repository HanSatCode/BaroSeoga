import { describe, expect, it } from 'vitest'
import { composeCallNumber, parseCallNumber } from './callnumber/parse'
import { compare, fillPubYears } from './callnumber/compare'
import { lisIndices } from './judge/lis'
import { judgeRoom } from './judge/neighbors'
import { applyMove, applyMoves, cellMoves, cellProblem, roomMoves, type Move } from './judge/cell'
import { moveText, plainTitle } from './judge/text'
import { hangul2eng, normalize } from './input/hangul2eng'
import { parseCsv, readXlsx } from './input/readTable'
import { zipSync, strToU8 } from 'fflate'
import { describeCell, makeSeq, nextCell, usableCell } from './layout/traverse'
import { DEFAULT_SETTINGS, type Book, type Cell, type Shelf, type SortKey } from './types'
import { buildLocationDb } from './export/locationDb'
import { buildReport } from './export/report'
import { listRows, reportXlsx } from './export/xlsx'
import { benchRoom } from './bench'
import { diffById } from './diff'
import { analyze, autoMap, isArrivals } from './input/importer'
import { fitFaces } from '../app/pages/mapFit'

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

  it('칸마다 나눠 적은 값이 섞이지 않고 그대로 읽힌다', () => {
    const none = { prefix: '', classNo: '813.7', author: 'ㄱ462ㅅ', year: '', volume: '', copy: '' }
    const read = (p: Partial<typeof none>) => {
      const k = key(composeCallNumber({ ...none, ...p }))
      return [k.prefix, k.classNo, k.author.head + k.author.digits + k.author.tail, k.year, k.volume, k.extra, k.copy]
    }
    expect(composeCallNumber({ ...none, prefix: 'R', year: '2020', volume: '3', copy: '2' })).toBe('R 813.7 ㄱ462ㅅ -2020 V3 C2')
    expect(read({ prefix: 'R', year: '2020', volume: '3', copy: '2' })).toEqual(['R', 813.7, 'ㄱ462ㅅ', 2020, '3', '', 2])
    expect(read({ copy: '2' })).toEqual(['', 813.7, 'ㄱ462ㅅ', 0, '', '', 2])
    expect(read({ volume: '2' })).toEqual(['', 813.7, 'ㄱ462ㅅ', 0, '2', '', 1])
    expect(['상', 'v.3', '부록', 'Pt.2'].map((volume) => read({ volume }).slice(4, 6))).toEqual([['상', ''], ['3', ''], ['', '부록'], ['', 'pt.2']])
    expect(read({ author: '', volume: '3', copy: '2' })).toEqual(['', 813.7, '', 0, '3', '', 2]) // 저자기호가 없는 책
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

  it('연도 기호가 없으면 출판년으로 비교하되, 같은 전집은 권차 순서를 지킨다', () => {
    const inYearOrder = (list: [string, number?][]) => {
      const books = new Map(list.map(([c, pubYear]): [string, Book] => [c, { barcode: c, callNumber: c, title: c, pubYear, key: key(c), source: 'list' }]))
      expect([...fillPubYears(books).values()].reverse().sort((a, b) => cmp(a.key, b.key)).map((b) => b.barcode)).toEqual(list.map(([c]) => c))
    }
    inYearOrder([['404 ㄱ433ㄱㄴ -2023', 2023], ['404 ㄱ433ㄱㄴ v.2', 2023], ['404 ㄱ433ㄱㄴ v.2 C2', 2024], ['404 ㄱ433ㄱㄴ v.3', 2024]])
    inYearOrder([['500 ㄱ1ㅅ v.1', 2005], ['500 ㄱ1ㅅ v.2', 2001], ['500 ㄱ1ㅅ v.3'], ['500 ㄱ1ㅅ -2010 v.1', 2010], ['500 ㄱ1ㅅ -2010 v.2', 2012], ['500 ㄱ1ㅅ -2015', 2015]])
    inYearOrder([['500 ㄱ1ㅅ -2018'], ['500 ㄱ1ㅅ -2019 v.1'], ['500 ㄱ1ㅅ -2019 v.2'], ['500 ㄱ1ㅅ -2020']])
  })

  it('별치기호 없는 책이 먼저, 별치기호끼리는 알파벳 순이다', () => {
    expect(sortCalls(['R 500 ㄱ1ㅅ', '500 ㄱ1ㅅ', 'CR 500 ㄱ1ㅅ'])).toEqual(['500 ㄱ1ㅅ', 'CR 500 ㄱ1ㅅ', 'R 500 ㄱ1ㅅ'])
  })

  // 실제 목록에서 본 표기를 따랐다
  const inOrder = (calls: string[]) => {
    for (let r = 0; r < calls.length; r++) expect(sortCalls([...calls.slice(r), ...calls.slice(0, r)])).toEqual(calls)
  }

  it('판차: 서명기호 → 판차 → 번역자 순. 판차가 없으면 초판이라 먼저다', () => {
    expect(key('433 S628p3박').author).toMatchObject({ digits: '628', tail: 'p3박', edition: 3 })
    inOrder(['433 S628a7분', '433 S628p박', '433 S628p3박', '433 S628p4박', '433 S628p7명', '433 S628p7명ㅅ'])
    inOrder(['530.1 K92a7김', '530.1 K92a8권', '530.1 K92a10범', '530.1 K92a10서', '530.1 K92as범'])
    inOrder(['530.07 ㄱ433', '530.07 ㄱ433ㅅ', '530.07 ㄱ433ㅅ2', '530.07 ㄱ433ㅇ'])
    inOrder(['470 C187-9', '470 C187-10 -2016', '470 C187-12 -2022'])
    expect(key('469 H913-3김').author.edition).toBe(3)
    expect(key('430 C517c-2오 -1999').author).toMatchObject({ edition: 2, rest: 'ㅇ오' })
  })

  it('숫자 뒤가 자음이든 완성형이든 자모순이다', () => {
    inOrder(['813.5 김295ㄱ', '813.56 ㄱ939ㅋ', '813.6 ㄹ822새 v.1', '813.6 ㄹ822새 v.2', '813.6 ㄹ822새 v.10'])
    inOrder(['813.6 ㅂ211ㄷ', '813.6 ㅂ211ㄹ', '813.6 ㅂ22', '813.6 ㅂ22ㄱ', '813.6 ㅂ22가', '813.6 ㅂ22개', '813.6 ㅂ22ㄲ', '813.6 ㅂ22ㄴ', '813.6 ㅂ22a'])
    inOrder(['813.6 ㄹ822새', '813.6 ㄹ822새2', '813.6 ㄹ822새3'])
    inOrder(['401 ㄱ433ㄱㅇ -2003', '401 ㄱ433ㄱ이 -2004', '401 ㄱ433ㄱ이4 -2008', '401 ㄱ433ㄱ인 -2004', '401 ㄱ433ㄱㅊ v.12', '401 ㄱ433ㄱㅊ v.13'])
    inOrder(['533.6 ㅇ575ㅅ', '533.6 ㅇ575ㅅ3', '533.6 ㅇ575ㅅ개', '533.6 ㅇ575ㅅㅎ'])
    inOrder(['410.7 R813d7', '410.7 R813d7ㄱ', '410.7 R813d7공 -2012', '410.7 R813d7ㅅ -2017', '410.7 R813d7손']) // 번역자 자리도 같다
    // 영문 저자기호 바로 뒤는 번역자라 초판이 먼저다
    inOrder(['474 E78박', '474 E78-2박', '474 E78-3박', '474 E78a박'])
  })

  it('영문은 대소문자를 섞어 알파벳 순, 서명기호도 한글이 먼저다', () => {
    inOrder(['420.99 E35임', '420.99 E35B장', '420.99 E35C강 -1998', '420.99 E35j강', '420.99 E35m홍', '420.99 E35N현'])
    inOrder(['569.3 ㅇ452ㅈ', '569.3 ㅇ452Pa', '569.3 ㅇ452p'])
    inOrder(['413.7 ㅎ449ㄱ', '413.7 ㅎ449ㅌ', '413.7 ㅎ449p', '413.7 ㅎ449s', '413.7 ㅎ449sㄱ'])
    inOrder(['556.09 K71a', '556.09 k72v박 -2010', '556.09 K73a', '556.09 Z10a']) // 소문자로 적힌 저자기호
  })

  it('복본은 권차·부록까지 같은 책끼리만 비교한다', () => {
    const vc = (s: string) => s.split('|') as [string, string]
    const list = ['500 ㄱ1ㅅ -2002|', '500 ㄱ1ㅅ -2002|C2', '500 ㄱ1ㅅ -2002|V1', '500 ㄱ1ㅅ -2002|V1 . C2', '500 ㄱ1ㅅ -2002|V2 (2006) . C2', '500 ㄱ1ㅅ -2002|V10', '500 ㄱ1ㅅ -2002|V상', '500 ㄱ1ㅅ -2002|V상 . C3', '500 ㄱ1ㅅ -2002|V하']
    expect([...list].reverse().sort((a, b) => cmp(key(...vc(a)), key(...vc(b))))).toEqual(list)
    expect(cmp(key('740.76 ㅇ298ㄱ -2006', 'C4'), key('740.76 ㅇ298ㄱ -2006,부록'))).toBeLessThan(0)
    expect(cmp(key('612.2 ㅎ247ㅁ -2002A', 'C2'), key('612.2 ㅎ247ㅁ -2002B'))).toBeLessThan(0)
    expect(key('610.911 ㅎ247ㅎ v.4-5,7-11', 'V5 . C2')).toMatchObject({ volume: '5', copy: 2 })
    expect(key('531.07 ㅌ72서', 'Pt.2').extra).toBe(key('531.07 ㅌ72서', 'PT.2').extra)
  })

  it('띄어쓰기·점·쉼표가 어긋난 표기도 같은 책으로 읽는다', () => {
    const same = (a: SortKey, b: SortKey) => expect({ ...a, raw: '' }).toEqual({ ...b, raw: '' })
    same(key('513.398 ㄷ52 ㅂ -2010'), key('513.398 ㄷ52ㅂ -2010'))
    same(key('540,1 ㅅ178ㄱ -1974'), key('540.1 ㅅ178ㄱ -1974'))
    same(key('530.025. I61-7M -1998'), key('530.025 I61-7M -1998'))
    same(key('530.1 ㅇ946ㄱ 2001', 'C3'), key('530.1 ㅇ946ㄱ -2001', 'C3'))
    same(key('542.2 ㅅ616ㄱ -[2008]'), key('542.2 ㅅ616ㄱ -2008'))
    same(key('004.73 ㅇ832ㅊ -2023.'), key('004.73 ㅇ832ㅊ -2023'))
    expect(cmp(key('610.8 ㄱ271-도 v.1'), key('610.8 ㄱ271도 v.9'))).toBeLessThan(0)
  })

  it('연도 뒤에 붙은 글자를 떼어 읽는다', () => {
    expect(key('523.4 ㄴ77ㅍ -2002v.1')).toMatchObject({ year: 2002, volume: '1' })
    expect(sortCalls(['523.4 ㄴ77ㅍ -2002v.1', '523.4 ㄴ77ㅍ -1992'])).toEqual(['523.4 ㄴ77ㅍ -1992', '523.4 ㄴ77ㅍ -2002v.1'])
    expect(key('500 ㄱ1ㅅ -1992-2').year).toBe(1992)
    expect(key('500 ㄱ1ㅅ -2009a').year).toBe(2009)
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
    const moves = cellMoves(c1, j, books, cmp)
    expect(applyMoves(c1.barcodes, moves)).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(moves.find((m) => m.barcode === 'd')).toMatchObject({ steps: 2, dir: '뒤', after: 'c' })
  })

  it('작업지시서를 위에서부터 그대로 따라 하면 여러 칸에서 온 책도 순서대로 꽂힌다', () => {
    const many = Array.from({ length: 60 }, (_, i) => book(`n${i}`, `${100 + i} ㄱ1`))
    const map = new Map(many.map((b) => [b.barcode, b]))
    let s = 3
    const r = (m: number) => ((s = (s * 16807) % 2147483647), s % m)
    for (let round = 0; round < 200; round++) {
      const rows = Array.from({ length: 6 }, (_, c) => many.slice(c * 10, c * 10 + 10).map((b) => b.barcode))
      for (let k = 0; k < 12; k++) {
        const from = rows[r(6)]
        const [b] = from.splice(r(from.length || 1), 1)
        const to = rows[r(6)]
        if (b) to.splice(r(to.length + 1), 0, b)
      }
      const cells = rows.map((bs, i) => cell(String(i + 1), bs))
      const shelf = new Map(cells.map((c) => [c.id, [...c.barcodes]]))
      for (const [id, moves] of roomMoves(cells, judgeRoom(cells, map, cmp), map, cmp))
        for (const m of moves) {
          const src = shelf.get(id)!
          const at = src.indexOf(m.barcode)
          src.splice(at, 1)
          const dst = shelf.get(m.targetCellId ?? id)!
          const to = m.after ? dst.indexOf(m.after) + 1 : m.before && m.kind === 'otherCell' ? dst.indexOf(m.before) : 0
          if (m.after) expect(dst).toContain(m.after) // 안내하는 기준 책은 그때 그 칸에 있어야 한다
          if (m.steps !== undefined) expect(at + (m.dir === '뒤' ? m.steps : -m.steps)).toBe(to)
          dst.splice(to, 0, m.barcode)
        }
      expect([...shelf.values()].flat()).toEqual(many.map((b) => b.barcode))
    }
  })

  it('옮길 자리를 칸, 기준 책, 앞뒤 순서로 안내한다', () => {
    const shelves: Shelf[] = [{ id: 's', roomId: 'r', no: 1, rows: 6, cols: 6, faces: 2 }]
    const long = new Map([...books, ['z', { ...book('z', '100 ㄱ9'), title: '열두 글자가 넘어가는 아주 긴 제목' }]])
    const text = (m: Partial<Move>) => moveText({ barcode: 'a', kind: 'otherCell', targetCellId: 's:B:2:3', ...m }, long, shelves).split('\n')
    expect(text({ after: 'z' })).toEqual(['1번 서가 / 뒷면 / 3칸 / 2단', '열두 글자가 넘어가는… - 100 ㄱ9', '다음에 꽂아 주세요.'])
    expect(text({ before: 'z' }).at(-1)).toBe('앞에 꽂아 주세요.')
    expect(text({ kind: 'misordered', steps: 2, dir: '앞', after: 'z' })).toEqual(['2권 앞 / 열두 글자가 넘어가는… - 100 ㄱ9', '다음에 꽂아 주세요.'])
    expect(text({ kind: 'misordered', steps: 2, dir: '앞', before: 'z' })).toEqual(['2권 앞', '칸 맨 앞에 꽂아 주세요.']) // 같은 칸이면 뒤 책을 기준으로 삼지 않는다
  })

  it('제목에서 기호를 빼되 뜻이 달라지는 기호는 남긴다', () => {
    expect(['(쉽게 배우는) C++ : 기초, 응용', 'Web 3.0 - 시작!', "Men's *C#*", '「시」.', '???'].map(plainTitle)).toEqual(['쉽게 배우는 C++ 기초 응용', 'Web 3.0 시작', 'Men s C#', '시', '???'])
  })

  it('화면의 칸 목록: 같은 책 다음에 여러 권이 가면 뒤 책부터 안내한다', () => {
    const c1 = cell('1', ['c', 'd', 'e', 'f', 'g', 'h'])
    const c0 = cell('0', ['a', 'b'])
    const j = judgeRoom([c1, c0], books, cmp)
    const to = cellMoves(c0, j, books, cmp).reduce((list, m) => applyMove([m.barcode], m, list).to, c1.barcodes)
    expect(to).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'])
  })

  it('옮길 책은 어느 줄부터 완료해도 목록에서 빠진다', () => {
    const c2 = cell('2', ['g', 'h'])
    const orders = ['defab', 'debca', 'edcba', 'cfaebd'].map((s) => [...s])
    for (const order of orders)
      for (const pick of order) {
        const c1 = cell('1', order)
        const m = cellMoves(c1, judgeRoom([c1, c2], books, cmp), books, cmp).find((x) => x.barcode === pick)
        if (!m) continue
        const moved = cell('1', applyMove(order, m).from)
        expect(judgeRoom([moved, c2], books, cmp).verdicts.get(pick), `${order.join('')} ${pick}`).toEqual({ kind: 'ok' })
      }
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
    const db = buildLocationDb(data, books, '2026-12-21')
    expect(db.rooms[0].cells.map((c) => c.books)).toEqual([['a', 'b', 'c', 'e'], ['f', 'h']])
  })

  it('위치 DB: 사이에 스캔하지 않은 칸이 있으면 표시하고, 빈 칸으로 확인한 칸은 표시하지 않는다', () => {
    const shelf: Shelf = { id: 's', roomId: 'r', no: 1, rows: 1, cols: 3, faces: 1 }
    const gapOf = (cells: Cell[]) => buildLocationDb([{ room: { id: 'r', name: '1', type: 'domestic', createdAt: 0 }, shelves: [shelf], cells, adjustments: [] }], books, '2026-12-21').rooms[0].cells.map((c) => !!c.gap)
    const [c1, c3] = [cell('1', ['a', 'b']), cell('3', ['f'])]
    expect(gapOf([c1, c3])).toEqual([false, true])
    expect(gapOf([c1, { ...cell('2', []), status: 'empty' }, c3])).toEqual([false, false])
  })

  it('확인 안 됨: 크기 밖 칸에서 스캔한 책과 다른 자료실에서 스캔한 책은 세지 않는다', () => {
    const shelf: Shelf = { id: 's', roomId: 'r', no: 1, rows: 1, cols: 2, faces: 1 }
    const cells = [cell('1', ['a', 'd']), cell('2', ['e', 'h']), cell('9', ['b'])]
    const r = buildReport({ room: { id: 'r', name: '1', type: 'domestic', createdAt: 0 }, shelves: [shelf], cells, adjustments: [] }, books, DEFAULT_SETTINGS, ['c'])
    expect(r.missing.map((b) => b.barcode)).toEqual(['f', 'g'])
  })

  it('결과 엑셀: 목록 원본의 열을 등록번호로 찾아 붙이고, 목록에 없는 책은 아는 것만 채운다', () => {
    const shelf: Shelf = { id: 's', roomId: 'r', no: 1, rows: 1, cols: 1, faces: 1 }
    const list = new Map([book('EM001', '100 ㄱ1'), { ...book('NEW', '200 ㄴ1'), source: 'manual' as const }].map((b) => [b.barcode, b]))
    const r = buildReport({ room: { id: 'r', name: '1', type: 'domestic', createdAt: 0 }, shelves: [shelf], cells: [cell('1', ['EM001', 'NEW'])], adjustments: [] }, list, DEFAULT_SETTINGS)
    const source = [['자료 리스트'], ['No.', '등록번호', '저자명', 'ISBN', '청구기호', 'VOLCOPY', '대출횟수', '자료유형코드'], ['7', 'em001', '김 & <이>\x0b', '9788900000000', '100 ㄱ1', 'C2', '9', '0012']]
    const [head, listed, added] = readXlsx(reportXlsx(r, list, listRows([source])))
    const pick = (row: string[]) => ['No.', '등록번호', '저자명', '청구기호', 'VOLCOPY', '자료유형코드'].map((h) => row[head.indexOf(h)] ?? '')
    expect(pick(listed)).toEqual(['1', 'em001', '김 & <이>', '100 ㄱ1', 'C2', '0012'])
    expect(pick(added)).toEqual(['2', 'NEW', '', '200 ㄴ1', '', ''])
    expect(head).toEqual(['No.', '등록번호', '서명', '저자명', '출판사', '출판년', '별치기호', '청구기호', 'VOLCOPY', '소장위치', '소장위치명', '자료유형1', '복본수', '자료유형코드', '서지번호'])
  })

  it('목록에 없음: 누적으로 보면 추가한 책도 세고, 임시 번호 책은 세지 않는다', () => {
    const shelf: Shelf = { id: 's', roomId: 'r', no: 1, rows: 1, cols: 1, faces: 1 }
    const added = (b: string): [string, Book] => [b, { ...book(b, '100 ㄱ3'), source: 'manual' }]
    const list = new Map([...books, added('m'), added('TMP-0001')])
    const data = { room: { id: 'r', name: '1', type: 'domestic' as const, createdAt: 0 }, shelves: [shelf], cells: [cell('1', ['a', 'm', 'TMP-0001', 'x'])], adjustments: [] }
    const unknown = (cumulative: boolean) => buildReport(data, list, { ...DEFAULT_SETTINGS, cumulative }).unknown.map((u) => u.barcode)
    expect([unknown(true), unknown(false)]).toEqual([['m', 'x'], ['x']])
  })

  it('칸 색은 목록에 없음 > 다른 칸 > 순서 틀림 순으로 하나만 고른다', () => {
    const v = new Map([['o', { kind: 'otherCell', targetCellId: '1' }], ['m', { kind: 'misordered' }], ['u', { kind: 'unknown' }], ['ok', { kind: 'ok' }]] as const)
    const of = (...b: string[]) => cellProblem(cell('1', b), v)
    expect([of('ok', 'm', 'o', 'u'), of('m', 'o'), of('ok', 'm'), of('ok'), cellProblem(undefined, v)]).toEqual(['unknown', 'otherCell', 'misordered', null, null])
  })
})

describe('입력', () => {
  it('VOLCOPY가 없는 신착DB는 권차와 복본 열을 읽는다', () => {
    const head = ['등록번호', '청구기호', '권차', '복본', '서명']
    const none = { types: null, locations: null }
    const { books } = analyze([head, ['A', '539.9 ㄱ984ㄷ -2027', 'v.2', 'C3', 'x'], ['B', '540 ㄱ1', '', '', 'y']], 0, autoMap(head), none)
    expect(books.map((b) => b.callNumber)).toEqual(['539.9 ㄱ984ㄷ -2027 v.2 C3', '540 ㄱ1'])
    expect(books[0].key).toMatchObject({ volume: '2', copy: 3 })
    // 머리글만 보고 신착DB와 도서 목록을 구분한다
    expect([head, ['등록번호', '청구기호', '서명', 'VOLCOPY', '복본수'], ['등록번호', '청구기호', '서명']].map((h) => isArrivals(autoMap(h)))).toEqual([true, false, false])
    // 결과 엑셀에 옮길 때도 신착DB의 열 이름을 알아본다
    const row = listRows([[['등록번호', '권차', '복본', '저자', '자료실'], ['A', 'v.2', 'C3', '김', '과학(SA1)']]]).get('A')!
    expect([row[3], row[8], row[10]]).toEqual(['김', 'v.2 C3', '과학(SA1)'])
  })
  it('한글 상태로 깨진 바코드를 되돌린다', () => {
    expect(hangul2eng('ㅛ0060259')).toBe('Y0060259')
    expect(hangul2eng('뮤12')).toBe('AB12')
    expect([normalize(' ㅛ0060259 '), normalize(' y12 '), normalize('')]).toEqual(['Y0060259', 'Y12', ''])
  })
  it('CSV 따옴표와 줄바꿈', () => {
    expect(parseCsv('a,"b,c","d""e"\r\n1,2,3')).toEqual([['a', 'b,c', 'd"e'], ['1', '2', '3']])
    expect(parseCsv('1,24" 모니터,x\n2,"b",y')).toEqual([['1', '24" 모니터', 'x'], ['2', 'b', 'y']])
  })
  it('엑셀: 빈 문자열 항목이 있어도 밀리지 않고, 없는 행은 빈 행으로 채운다', () => {
    const f = {
      'xl/workbook.xml': '<sheets><sheet name="1" r:id="rId1"/></sheets>',
      'xl/_rels/workbook.xml.rels': '<Relationship Id="rId1" Target="worksheets/sheet1.xml"/>',
      'xl/sharedStrings.xml': '<sst><si><t>가</t></si><si/><si><t>나</t></si></sst>',
      'xl/worksheets/sheet1.xml': '<sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row><row r="2"/><row r="4"><c r="A4"><v>7</v></c></row><row r="1048576"/></sheetData>',
    }
    expect(readXlsx(zipSync(Object.fromEntries(Object.entries(f).map(([k, v]) => [k, strToU8(v)]))))).toEqual([['가', '', '나'], [], [], ['7']])
  })
})

describe('칸 순회', () => {
  const shelves: Shelf[] = [{ id: 's1', roomId: 'r', no: 1, rows: 2, cols: 2, faces: 2 }]
  it('위에서 아래로, 다음 줄 맨 위, 다음 면으로 가고 순서 번호도 그대로 이어진다', () => {
    const path: string[] = []
    for (let r: ReturnType<typeof nextCell> = { shelfId: 's1', face: 'A', row: 1, col: 1 }; r; r = nextCell(r, shelves)) {
      expect(makeSeq(shelves)(r)).toBe(path.length)
      path.push(`${r.face}${r.row}${r.col}`)
    }
    expect(path.join(' ')).toBe('A11 A21 A12 A22 B11 B21 B12 B22')
    // 칸 번호는 스캔 방향으로 이어지게 칸 → 단 순으로 적는다
    expect(describeCell({ shelfId: 's1', face: 'A', row: 2, col: 1 }, shelves)).toMatch(/앞면 1칸 2단$/)
  })
  it('쓸 수 없는 칸에 서 있으면 쓸 수 있는 칸으로 옮긴다', () => {
    const at = (row: number, col: number, face: 'A' | 'B' = 'A') => ({ shelfId: 's1', face, row, col })
    expect(usableCell(at(2, 2, 'B'), shelves)).toEqual(at(2, 2, 'B'))
    expect(usableCell(at(5, 1), shelves)).toEqual(at(1, 1)) // 줄인 서가 밖
  })
})

describe('반납 가이드', async () => {
  const { fullBarcode, indexRoom, locate } = await import('./guide/locate')
  const db = {
    app: 'shelf-arranger', kind: 'location-db', schemaVersion: 1, baseDate: '2026-12-21',
    rooms: [{ id: 'r', name: '제1자료실', type: 'domestic', shelves: [{ no: 1, rows: 5, cols: 5, faces: 2 }],
      cells: [{ shelf: 1, face: 'A', row: 1, col: 1, seq: 0, books: ['a', 'b'] }, { shelf: 1, face: 'A', row: 1, col: 2, seq: 1, books: ['d', 'e'] }] }],
    books: { a: ['100 ㄱ1', 'A'], b: ['100 ㄱ2', 'B'], c: ['100 ㄱ3', 'C'], d: ['100 ㄱ4', 'D'], e: ['100 ㄱ5', 'E'], x: ['900 ㄱ1', 'X'] },
  } as const
  const idx = indexRoom(db as never, 'r')!
  it('숫자만 입력하면 앞글자를 붙이고, 어느 책인지 모르면 그대로 둔다', () => {
    const books = Object.fromEntries(['Y1904523', 'Y0060259', 'E0000001', 'Y0000001', '1234567'].map((b) => [b, ['', '']])) as never
    expect(['1904523', '0060259', '0000001', '1234567', '9999999', 'Y1904523'].map((b) => fullBarcode(books, b))).toEqual(['Y1904523', 'Y0060259', '0000001', '1234567', '9999999', 'Y1904523'])
  })

  it('스캔된 책은 그 자리, 스캔되지 않은 책은 들어갈 자리, 범위 밖은 없음', () => {
    expect(locate(idx, 'a')).toMatchObject({ kind: 'found', right: 'b' })
    const c = locate(idx, 'c')
    expect(c).toMatchObject({ kind: 'insert', left: 'b', right: 'd', cell: { col: 1 }, alt: { col: 2 } })
    expect(locate(idx, 'x').kind).toBe('none')
    const cells = db.rooms[0].cells.map((x, i) => (i ? { ...x, seq: 4, gap: true } : x))
    expect(locate(indexRoom({ ...db, rooms: [{ ...db.rooms[0], cells }] } as never, 'r')!, 'c')).toMatchObject({ kind: 'insert', gap: true })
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

// 가상의 책. 시드가 같으면 늘 같은 책이 나온다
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
  it('가상 자료실에 책이 빠지거나 겹치지 않고, 칸을 위에서 아래로 돈다', () => {
    const { shelves, cells } = benchRoom(syntheticBooks(2000), cmp, { rows: 3, cols: 5 })
    const all = cells.flatMap((c) => c.barcodes)
    expect(all).toHaveLength(2000)
    expect(new Set(all).size).toBe(2000)
    expect(cells.slice(0, 4).map((c) => `${c.col}-${c.row}`)).toEqual(['1-1', '1-2', '1-3', '2-1'])
    expect(cells.map(makeSeq(shelves))).toEqual(cells.map((_, i) => i))
  })
})

it('스캔 현황은 상자에 다 들어가는 배치 중 블럭이 가장 큰 것을 고른다', () => {
  expect(fitFaces(530, 350, 2, 6, 6)).toEqual({ perLine: 2, size: 44 })
  for (const count of [1, 5, 16, 36, 78]) {
    const { perLine, size } = fitFaces(530, 350, count, 6, 6)
    expect(perLine * 6 * size).toBeLessThanOrEqual(530)
    expect(Math.ceil(count / perLine) * 6 * size).toBeLessThanOrEqual(350)
  }
  expect(fitFaces(530, 350, 900, 6, 6)).toEqual({ perLine: 14, size: 6 }) // 너무 많으면 더 줄이지 않고 스크롤한다
  expect(fitFaces(0, 0, 3, 6, 6)).toEqual({ perLine: 1, size: 6 }) // 상자 크기를 재기 전
})
