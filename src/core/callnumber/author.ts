import type { AuthorKey } from '../types'

const INITIALS = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'

/** "ㅈ462ㅅ" → {0,'ㅈ','462','ㅅ'}, "L478w이" → {1,'L','478','w이'}. 낱말("영남대")은 tail로만 비교한다. */
export function parseAuthor(token: string): AuthorKey {
  const m = token.match(/^([A-Za-z]+|[ㄱ-ㅎ가-힣])(\d+)(.*)$/)
  if (!m) return { script: 0, head: '', digits: '', tail: token }
  return { script: /[A-Za-z]/.test(m[1]) ? 1 : 0, head: m[1], digits: m[2], tail: m[3] }
}

/** 완성형 글자(김)는 첫 자음(ㄱ)으로 바꿔 자음 순서로 비교한다. */
export function headOrder(head: string): string {
  const c = head.charCodeAt(0)
  if (c >= 0xac00 && c <= 0xd7a3) return INITIALS[Math.floor((c - 0xac00) / 588)] + head
  return head
}
