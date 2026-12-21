import type { SortKey } from '../types'
import { parseAuthor } from './author'

const YEAR = /^-(\d{4})$/

/**
 * 청구기호 + VOLCOPY + 별치기호 → 정렬 키. 분류번호가 없으면 null (FR-104).
 * 예: "516.3 L478w이 -2002", "619.08 ㅇ132 v.16" + "C2", "813.7-김84ㅈ"
 */
export function parseCallNumber(call: string, volcopy = '', prefix = ''): SortKey | null {
  const m = call.trim().match(/^(\D*?)\s*(\d+(?:\.\d+)?)(.*)$/)
  if (!m) return null
  const raw = [prefix, call, volcopy].map((s) => s.trim()).filter(Boolean).join(' ')
  const tokens = m[3].trim().split(/\s+/).filter(Boolean)

  let authorTok = ''
  if (tokens.length && !YEAR.test(tokens[0])) authorTok = tokens.shift()!.replace(/^-/, '')
  let year = 0
  const y = authorTok.match(/^(.+)-(\d{4})$/) // "ㅈ462ㅅ-1974"
  if (y) [authorTok, year] = [y[1], Number(y[2])]

  let volume = ''
  let copy = 0
  const extra: string[] = []
  for (const t of [...tokens, ...volcopy.split(/\s+/)]) {
    if (!t || t === '.') continue
    let v: RegExpMatchArray | null
    if (!year && (v = t.match(YEAR))) year = Number(v[1])
    else if (!volume && (v = t.match(/^[Vv]\.?(.+)$/))) volume = v[1]
    else if (!copy && (v = t.match(/^[Cc][.-]?(\d+)$/))) copy = Number(v[1])
    else extra.push(t)
  }

  return {
    prefix: (prefix.trim() || m[1].trim()).toUpperCase(),
    classNo: Number(m[2]),
    author: parseAuthor(authorTok),
    year,
    volume,
    copy: copy || 1,
    extra: extra.join(' '),
    raw,
  }
}

export function joinCallNumber(call: string, volcopy = '', prefix = ''): string {
  return [prefix, call, volcopy].map((s) => s.trim()).filter(Boolean).join(' ')
}
