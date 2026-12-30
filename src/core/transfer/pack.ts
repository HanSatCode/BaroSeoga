import { gunzipSync, gzipSync, strFromU8, strToU8 } from 'fflate'
import { compare } from '../callnumber/compare'
import type { LocationDb } from '../export/locationDb'
import { keyOf } from '../guide/locate'

// QR로 보낼 때만 쓰는 작은 위치 DB. 청구기호 순으로 늘어놓고 앞 책과 달라진 것만 적는다. 휴대폰은 받자마자 원래 구조로 되돌린다
type Packed = Omit<LocationDb, 'rooms' | 'books'> & {
  rooms: (Omit<LocationDb['rooms'][number], 'cells'> & { cells: (Omit<LocationDb['rooms'][number]['cells'][number], 'books'> & { books: number[] })[] })[] // 책은 목록에서 몇 번째인지를 앞 책과의 차이로 적는다
  codes: (string | number)[] // 앞 바코드와 숫자 차이. 앞글자나 자릿수가 다르면 바코드 그대로
  calls: string[] // 앞 청구기호와 겹치는 글자 수(36진수 한 자리) + 나머지
  titles: (string | 0)[] // 앞 책과 같으면 0
  years: number[] // 비교할 출판년이 없으면 0
}

const TITLE = 15 // 서명은 옆 책을 알아볼 만큼만 담는다. 전체 크기의 절반이 서명이다
const split = (code: string) => /^(\D*)(\d{1,15})$/.exec(code) // 16자리부터는 숫자로 바꾸면 끝자리가 틀어진다

export function pack({ rooms, books, ...head }: LocationDb): Uint8Array {
  const list = Object.entries(books)
    .map(([code, book]) => ({ code, book, key: keyOf(book) }))
    .sort((a, b) => (a.key && b.key ? compare(a.key, b.key) : Number(!a.key) - Number(!b.key)))
  const at = new Map(list.map((b, i) => [b.code, i]))
  let last = 0
  const out: Packed = {
    ...head,
    rooms: rooms.map((r) => ({
      ...r,
      cells: r.cells.map((c) => ({
        ...c,
        books: c.books.map((code) => {
          const step = at.get(code)! - last
          last += step
          return step
        }),
      })),
    })),
    codes: [],
    calls: [],
    titles: [],
    years: [],
  }
  let code = ''
  let call = ''
  let title = ''
  for (const b of list) {
    const now = split(b.code)
    const before = split(code)
    out.codes.push(now && before && now[1] === before[1] && now[2].length === before[2].length ? Number(now[2]) - Number(before[2]) : b.code)
    code = b.code
    let same = 0
    while (same < 35 && same < call.length && call[same] === b.book[0][same]) same++
    call = b.book[0]
    out.calls.push(same.toString(36) + call.slice(same))
    const cut = b.book[1].length > TITLE ? b.book[1].slice(0, TITLE) + '…' : b.book[1]
    out.titles.push(cut === title ? 0 : cut)
    title = cut
    out.years.push(b.book[2] ?? 0)
  }
  return gzipSync(strToU8(JSON.stringify(out)), { level: 9 })
}

export function unpack(data: Uint8Array): LocationDb {
  const { rooms, codes, calls, titles, years, ...head } = JSON.parse(strFromU8(gunzipSync(data))) as Packed
  const books: LocationDb['books'] = {}
  const list: string[] = []
  let code = ''
  let call = ''
  let title = ''
  codes.forEach((c, i) => {
    const before = split(code)
    code = typeof c === 'number' && before ? before[1] + String(Number(before[2]) + c).padStart(before[2].length, '0') : String(c)
    call = call.slice(0, parseInt(calls[i][0], 36)) + calls[i].slice(1)
    title = titles[i] === 0 ? title : (titles[i] as string)
    list.push(code)
    books[code] = years[i] ? [call, title, years[i]] : [call, title]
  })
  let last = 0
  return { ...head, rooms: rooms.map((r) => ({ ...r, cells: r.cells.map((c) => ({ ...c, books: c.books.map((step) => list[(last += step)]) })) })), books }
}
