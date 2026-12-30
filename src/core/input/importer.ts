import type { Book } from '../types'
import { joinCallNumber, parseCallNumber } from '../callnumber/parse'

export const FIELDS = {
  barcode: { label: '바코드(등록번호)', names: ['등록번호', '바코드'], required: true },
  callNumber: { label: '청구기호', names: ['청구기호'], required: true },
  title: { label: '서명', names: ['서명', '도서명'], required: true },
  volcopy: { label: '권차·복본(VOLCOPY)', names: ['VOLCOPY'], required: false },
  volume: { label: '권차', names: ['권차'], required: false }, // 신착DB는 VOLCOPY 대신 권차와 복본이 따로 있다
  copy: { label: '복본', names: ['복본'], required: false },
  prefix: { label: '별치기호', names: ['별치기호'], required: false },
  pubYear: { label: '출판년', names: ['출판년'], required: false },
  type: { label: '자료유형코드', names: ['자료유형코드', '자료유형1'], required: false },
  location: { label: '소장위치', names: ['소장위치', '소장위치명'], required: false },
} as const

export type Field = keyof typeof FIELDS
export type Mapping = Record<Field, number> // 열 번호, 없으면 -1

// 도서관 목록은 1행이 제목인 경우가 있어 앞쪽 20행에서 머리글을 찾는다.
export function findHeaderRow(rows: string[][]): number {
  const i = rows.slice(0, 20).findIndex((r) => r.some((c) => c.trim() === '등록번호' || c.trim() === '청구기호'))
  return Math.max(0, i)
}

// 이름이 정확히 같은 열만 고른다. "청구기호(공백제외)"는 토큰을 나누기 어려워 쓰지 않는다 (설계 4.14).
export function autoMap(header: string[]): Mapping {
  const h = header.map((c) => c.trim())
  const m = {} as Mapping
  for (const f of Object.keys(FIELDS) as Field[]) {
    m[f] = -1
    for (const n of FIELDS[f].names) {
      const i = h.indexOf(n)
      if (i >= 0) {
        m[f] = i
        break
      }
    }
  }
  return m
}

// 신착DB는 VOLCOPY 대신 권차와 복본이 따로 있다. 이것으로 도서 목록과 구분한다 (FR-113)
export const isArrivals = (m: Mapping) => m.volcopy < 0 && (m.volume >= 0 || m.copy >= 0)

export interface RowError {
  row: number // 엑셀 행 번호(1부터)
  barcode: string
  reason: string
}

export interface Analysis {
  books: Book[]
  errors: RowError[]
  filtered: number // 자료유형·소장위치로 걸러진 행
  typeCounts: [string, number][]
  locationCounts: [string, number][]
}

const count = (vals: string[]) =>
  [...vals.reduce((m, v) => m.set(v, (m.get(v) ?? 0) + 1), new Map<string, number>())].sort((a, b) => b[1] - a[1])

export function columnValues(rows: string[][], headerRow: number, col: number): [string, number][] {
  if (col < 0) return []
  return count(rows.slice(headerRow + 1).filter((r) => r.some((c) => c.trim())).map((r) => (r[col] ?? '').trim()))
}

export function analyze(
  rows: string[][],
  headerRow: number,
  m: Mapping,
  filter: { types: Set<string> | null; locations: Set<string> | null },
): Analysis {
  const get = (r: string[], f: Field) => (m[f] >= 0 ? (r[m[f]] ?? '').trim() : '')
  const books: Book[] = []
  const errors: RowError[] = []
  const seen = new Map<string, number>()
  let filtered = 0
  const body = rows.slice(headerRow + 1)

  body.forEach((r, i) => {
    const rowNo = headerRow + i + 2
    if (r.every((c) => !c.trim())) return
    if (filter.types && !filter.types.has(get(r, 'type'))) return void filtered++
    if (filter.locations && !filter.locations.has(get(r, 'location'))) return void filtered++

    const barcode = get(r, 'barcode').toUpperCase() // 문자열 그대로 (FR-103)
    const call = get(r, 'callNumber')
    if (!barcode) return void errors.push({ row: rowNo, barcode, reason: '바코드 없음' })
    if (!call) return void errors.push({ row: rowNo, barcode, reason: '청구기호 없음' })
    const volcopy = get(r, 'volcopy') || `${get(r, 'volume')} ${get(r, 'copy')}`.trim()
    const key = parseCallNumber(call, volcopy, get(r, 'prefix'))
    if (!key) return void errors.push({ row: rowNo, barcode, reason: `분류번호가 없는 청구기호 "${call}"` })
    const dup = seen.get(barcode)
    if (dup) return void errors.push({ row: rowNo, barcode, reason: `바코드 중복 (${dup}행과 같음)` })
    seen.set(barcode, rowNo)
    const pubYear = Number(get(r, 'pubYear').match(/\d{4}/)?.[0]) // "c2005", "[1998]"처럼 적힌 것도 있다
    books.push({
      barcode,
      callNumber: joinCallNumber(call, volcopy, get(r, 'prefix')),
      title: get(r, 'title'),
      ...(pubYear && { pubYear }),
      key,
      source: 'list',
    })
  })

  return {
    books,
    errors,
    filtered,
    typeCounts: columnValues(rows, headerRow, m.type),
    locationCounts: columnValues(rows, headerRow, m.location),
  }
}
