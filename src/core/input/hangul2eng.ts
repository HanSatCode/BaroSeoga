// 두벌식 자판: 한/영 키가 한글 상태일 때 스캐너가 보낸 글자를 원래 키로 되돌린다 (FR-409).
const KEYS: Record<string, string> = {
  ㄱ: 'r', ㄲ: 'R', ㄴ: 's', ㄷ: 'e', ㄸ: 'E', ㄹ: 'f', ㅁ: 'a', ㅂ: 'q', ㅃ: 'Q', ㅅ: 't', ㅆ: 'T', ㅇ: 'd', ㅈ: 'w', ㅉ: 'W',
  ㅊ: 'c', ㅋ: 'z', ㅌ: 'x', ㅍ: 'v', ㅎ: 'g', ㅏ: 'k', ㅐ: 'o', ㅑ: 'i', ㅒ: 'O', ㅓ: 'j', ㅔ: 'p', ㅕ: 'u', ㅖ: 'P',
  ㅗ: 'h', ㅛ: 'y', ㅜ: 'n', ㅠ: 'b', ㅡ: 'm', ㅣ: 'l', ㅘ: 'hk', ㅙ: 'ho', ㅚ: 'hl', ㅝ: 'nj', ㅞ: 'np', ㅟ: 'nl', ㅢ: 'ml',
  ㄳ: 'rt', ㄵ: 'sw', ㄶ: 'sg', ㄺ: 'fr', ㄻ: 'fa', ㄼ: 'fq', ㄽ: 'ft', ㄾ: 'fx', ㄿ: 'fv', ㅀ: 'fg', ㅄ: 'qt',
}
const L = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'
const V = 'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ'
const T = ['', ...'ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ']

export const hasHangul = (s: string) => /[ㄱ-ㅣ가-힣]/.test(s)

/** "ㅛ0060259" → "Y0060259". 바코드는 대문자라 결과도 대문자로 맞춘다. */
export function hangul2eng(s: string): string {
  let out = ''
  for (const ch of s) {
    const c = ch.charCodeAt(0)
    if (c >= 0xac00 && c <= 0xd7a3) {
      const i = c - 0xac00
      out += KEYS[L[Math.floor(i / 588)]] + KEYS[V[Math.floor((i % 588) / 28)]] + (T[i % 28] ? KEYS[T[i % 28]] : '')
    } else out += KEYS[ch] ?? ch
  }
  return out.toUpperCase()
}

/** 찍거나 입력한 바코드를 저장하는 모양으로. 한글 상태로 찍혀도 영문으로 되돌린다 */
export const normalize = (raw: string) => (hasHangul(raw) ? hangul2eng(raw.trim()) : raw.trim().toUpperCase())
