import type { AuthorKey, SortKey, SortRules } from '../types'
import { headOrder } from './author'

export type Compare = (a: SortKey, b: SortKey) => number

/** 숫자 덩어리는 숫자로, 나머지는 글자 코드 순으로. 짧은 쪽이 앞. (c2 < c12, ㅅ < ㄴㅅ) */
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

const decimal = (d: string) => (d ? Number('0.' + d) : -1)
const integer = (d: string) => (d ? Number(d) : -1)

function compareAuthor(a: AuthorKey, b: AuthorKey, rules: SortRules): number {
  if (a.script !== b.script) return a.script - b.script
  const ha = headOrder(a.head)
  const hb = headOrder(b.head)
  if (ha !== hb) return ha < hb ? -1 : 1
  // 영문 기호는 언제나 소수(R743 < R75), 한글 기호는 설정에 따른다
  const num = a.script === 1 || rules.authorNumber === 'decimal' ? decimal : integer
  return num(a.digits) - num(b.digits) || natural(a.tail, b.tail)
}

export function makeCompare(rules: SortRules): Compare {
  const rank = (p: string) => {
    if (!p) return 0
    const i = rules.prefixes.indexOf(p)
    return i < 0 ? 10_000 : i + 1
  }
  return (a, b) =>
    rank(a.prefix) - rank(b.prefix) ||
    natural(a.prefix, b.prefix) ||
    a.classNo - b.classNo ||
    compareAuthor(a.author, b.author, rules) ||
    a.year - b.year ||
    natural(a.volume, b.volume) ||
    a.copy - b.copy ||
    natural(a.extra, b.extra) ||
    natural(a.raw, b.raw)
}
