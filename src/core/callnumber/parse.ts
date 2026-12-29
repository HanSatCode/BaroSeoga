import type { SortKey } from '../types'
import { parseAuthor } from './author'

const YEAR = /^-\[?(\d{4})\]?$/
// 공백으로 나눈다. 연도에 붙은 글자는 떼고("-2002v.1" → -2002, v.1), 괄호 설명 "V1 (2006)"과 홀로 있는 점·쉼표는 버린다
const split = (s: string) =>
  s.replace(/\s\([^)]*\)/g, '').replace(/(^|\s)(-\d{4})(?!\d),?(?=\S)/g, '$1$2 ').split(/\s+/).filter((t) => /[^.,]/.test(t))

// 청구기호 + VOLCOPY + 별치기호 → 정렬 키. 분류번호가 없으면 null (FR-104).
// 예: "516.3 L478w이 -2002", "619.08 ㅇ132 v.16" + "C2", "813.7-김84ㅈ"
// 셋을 이어 붙인 문자열 하나로 읽어도 같은 키가 나와야 한다(가이드와 저장된 책은 이어 붙인 값만 있다).
export function parseCallNumber(call: string, volcopy = '', prefix = ''): SortKey | null {
  const m = call.trim().match(/^(\D*?)\s*(\d+(?:[.,]\d+)?)(.*)$/) // "540,1"은 540.1의 오타
  if (!m) return null
  const raw = [prefix, call, volcopy].map((s) => s.trim()).filter(Boolean).join(' ')
  const tokens = split(m[3])

  let authorTok = ''
  if (tokens.length && !YEAR.test(tokens[0])) authorTok = tokens.shift()!.replace(/^-/, '')
  if (/^\D\d+$/.test(authorTok) && /^[ㄱ-ㅎ]/.test(tokens[0] ?? '')) authorTok += tokens.shift() // "ㄷ52 ㅂ" = "ㄷ52ㅂ"
  let year = 0
  const y = authorTok.match(/^(.+)-(\d{4})$/) // "ㅈ462ㅅ-1974"
  if (y) [authorTok, year] = [y[1], Number(y[2])]

  let volume = ''
  let copy = 0
  const extra: string[] = []
  for (const t of [...tokens, ...split(volcopy)]) {
    let v: RegExpMatchArray | null
    if (!year && (v = t.match(YEAR) ?? t.match(/^((?:19|20)\d\d)$/))) year = Number(v[1])
    else if ((v = t.match(/^-?v\.?(.*)$/i))) volume = v[1].toLowerCase() || volume // "v.4-5" + "V5"처럼 둘이면 뒤(VOLCOPY)가 그 책의 권차
    else if (!copy && (v = t.match(/^c[.-]?(\d+)$/i))) copy = Number(v[1])
    else extra.push(t.replace(/^[-.,/]+/, '').toLowerCase())
  }

  return {
    prefix: (prefix.trim() || m[1].trim()).toUpperCase(),
    classNo: Number(m[2].replace(',', '.')),
    author: parseAuthor(authorTok),
    year,
    pubYear: 0, // 청구기호에는 없다. fillPubYears가 채운다
    volume,
    extra: extra.join(' '),
    copy: copy || 1,
    raw,
  }
}

// 칸마다 따로 적은 값을 청구기호 한 줄로 만든다. parseCallNumber로 다시 읽으면 적은 값이 그대로 나와야 한다
export function composeCallNumber(p: Record<'prefix' | 'classNo' | 'author' | 'year' | 'volume' | 'copy', string>): string {
  const volume = p.volume.trim()
  return [
    p.prefix,
    p.classNo,
    p.author.trim() || '-', // 비우면 뒤에 오는 권차나 복본을 저자기호로 읽는다
    p.year && `-${p.year}`,
    /^(\d|[상중하]$)/.test(volume) ? `V${volume}` : volume, // '부록', 'Pt.2'는 권차가 아니라서 V를 붙이지 않는다
    p.copy && `C${p.copy}`,
  ].map((s) => s.trim()).filter(Boolean).join(' ')
}

export function joinCallNumber(call: string, volcopy = '', prefix = ''): string {
  return [prefix, call, volcopy].map((s) => s.trim()).filter(Boolean).join(' ')
}
