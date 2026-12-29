import type { AuthorKey, Book, SortKey } from '../types'
import { headOrder } from './author'

export type Compare = (a: SortKey, b: SortKey) => number

// 숫자 덩어리는 숫자로, 나머지는 글자 코드 순으로. 짧은 쪽이 앞. (c2 < c12, ㅅ < ㄴㅅ)
export function natural(a: string, b: string): number {
  if (a === b) return 0
  const ra = a.match(/\d+|\D+/g) ?? []
  const rb = b.match(/\d+|\D+/g) ?? []
  for (let i = 0; i < Math.min(ra.length, rb.length); i++) {
    const x = ra[i]
    const y = rb[i]
    if (x === y) continue
    const nx = /^\d/.test(x)
    const ny = /^\d/.test(y)
    if (nx && ny) return Number(x) - Number(y) || x.length - y.length
    return x < y ? -1 : 1
  }
  return ra.length - rb.length
}

// 저자기호 숫자는 한글·영문 모두 소수로 본다. 리재철 표는 ㄱ=1, ㄴ=19, ㄷ=2처럼 자릿수가 달라 소수로 읽어야 가나다 순이 된다(FR-302)
const decimal = (d: string) => (d ? Number('0.' + d) : -1)

function compareAuthor(a: AuthorKey, b: AuthorKey): number {
  if (a.script !== b.script) return a.script - b.script
  const ha = headOrder(a.head)
  const hb = headOrder(b.head)
  if (ha !== hb) return ha < hb ? -1 : 1
  const d = decimal(a.digits) - decimal(b.digits)
  if (d) return d
  if (a.work !== b.work) return a.work < b.work ? -1 : 1
  return a.edition - b.edition || natural(a.rest, b.rest)
}

// 별치기호 → 분류번호 → 저자기호(서명·판차·번역자) → 연도(없으면 출판년) → 권차 → 부록 등 → 복본. 별치기호 없는 책이 먼저, 별치기호끼리는 알파벳 순(FR-305)
export const compare: Compare = (a, b) =>
    Number(!!a.prefix) - Number(!!b.prefix) ||
    natural(a.prefix, b.prefix) ||
    a.classNo - b.classNo ||
    compareAuthor(a.author, b.author) ||
    (a.year || a.pubYear) - (b.year || b.pubYear) ||
    natural(a.volume, b.volume) ||
    natural(a.extra, b.extra) ||
    a.copy - b.copy ||
    natural(a.raw, b.raw)

// 연도 기호가 없는 책에 출판년을 채운다(FR-307). 저자기호까지 같은 책끼리는 가장 이른 출판년을 함께 써서, 권마다 출판년이 달라도 권차 순서가 흐트러지지 않는다.
// 출판년을 모르면 0이라 맨 앞에 온다. 바뀌지 않은 책은 같은 객체다
export function fillPubYears(books: Map<string, Book>): Map<string, Book> {
  const group = ({ key: { prefix, classNo, author: a } }: Book) => [prefix, classNo, a.head, a.digits, a.work, a.edition, a.rest].join('|')
  const first = new Map<string, number>()
  for (const b of books.values()) if (!b.key.year && b.pubYear) first.set(group(b), Math.min(first.get(group(b)) ?? Infinity, b.pubYear))
  return new Map([...books].map(([k, b]) => {
    const pubYear = b.key.year ? 0 : (first.get(group(b)) ?? 0)
    return [k, b.key.pubYear === pubYear ? b : { ...b, key: { ...b.key, pubYear } }]
  }))
}
