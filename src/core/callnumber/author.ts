import type { AuthorKey } from '../types'

const INITIALS = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'

/** 그냥 비교해도 한글 → 영문, 영문은 대소문자 섞어 알파벳 순(A a B b)이 되게 영문자를 한글 뒤 코드로 옮긴다 */
export const rank = (s: string) =>
  s.replace(/[A-Za-z]/g, (c) => String.fromCharCode(0xe000 + (c.toLowerCase().charCodeAt(0) - 97) * 2 + (c >= 'a' ? 1 : 0)))

/**
 * "ㅈ462ㅅ" → ㅈ·462·ㅅ, "S628p3박" → S·628·서명 p·3판·번역자 박. 판차나 번역자 앞에 붙임표가 있기도 하다("H913-3김", "C517c-2오").
 * 저자기호 첫 글자는 소문자로 적힌 것(k72v)도 대문자와 같다. 낱말("영남대")은 rest로만 비교한다.
 */
export function parseAuthor(token: string): AuthorKey {
  const m = token.match(/^([A-Za-z]+|[ㄱ-ㅎ가-힣])(\d+)-?(.*)$/)
  const tail = m ? m[3] : token
  const [, work, edition, rest] = tail.match(/^([ㄱ-ㅎA-Za-z]*)-?(\d*)(.*)$/)!
  const parts = { tail, work: rank(work), edition: Number(edition), rest: rank(rest) }
  if (!m) return { script: 0, head: '', digits: '', ...parts }
  return { script: /[A-Za-z]/.test(m[1]) ? 1 : 0, head: m[1].toUpperCase(), digits: m[2], ...parts }
}

/** 완성형 글자(김)는 첫 자음(ㄱ)으로 바꿔 자음 순서로 비교한다. */
export function headOrder(head: string): string {
  const c = head.charCodeAt(0)
  if (c >= 0xac00 && c <= 0xd7a3) return INITIALS[Math.floor((c - 0xac00) / 588)] + head
  return head
}
