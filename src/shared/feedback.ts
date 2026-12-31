// 소리는 Web Audio로 합성한다. 파일이 없어 오프라인 용량이 준다 (설계 7장).
export type Tone = 'ok' | 'misordered' | 'otherCell' | 'unknown' | 'duplicate' | 'shifted'
// 판정 결과가 아닌 소리. Tone은 판정 종류로도 쓰여서 따로 둔다
export type Sound = Tone | 'soundOn' | 'next' | 'undo' | 'fixed'

const PATTERNS: Record<Sound, { f: number | number[]; d: number; gap: number; n: number; wave: OscillatorType }> = {
  ok: { f: 1320, d: 0.09, gap: 0, n: 1, wave: 'sine' }, // 높은음 짧게 1번
  misordered: { f: [988, 622], d: 0.16, gap: 0.02, n: 2, wave: 'triangle' }, // 높은음→낮은음 "띠-로" (중복음과 헷갈리지 않게)
  otherCell: { f: 330, d: 0.45, gap: 0, n: 1, wave: 'triangle' }, // 낮은음 길게 1번
  unknown: { f: 250, d: 0.12, gap: 0.07, n: 3, wave: 'square' }, // 낮은음 3번
  duplicate: { f: 700, d: 0.06, gap: 0.04, n: 2, wave: 'sine' }, // 중간음 2번 빠르게
  shifted: { f: [523, 784, 1047], d: 0.1, gap: 0.03, n: 3, wave: 'sine' }, // 올라가는 3음 "띠리링": 앞서 스캔한 책 판정이 바뀜
  next: { f: [440, 587], d: 0.05, gap: 0.01, n: 2, wave: 'sine' }, // 살짝 올라가는 낮은 "토독": 다음 칸. 판정음보다 짧고 낮게
  undo: { f: [587, 440], d: 0.05, gap: 0.01, n: 2, wave: 'sine' }, // 다음 칸과 반대로 내려가는 소리: 되돌리기
  fixed: { f: [622, 988], d: 0.11, gap: 0.02, n: 2, wave: 'triangle' }, // 순서 틀림을 뒤집은 낮은음→높은음 "로-띠": 틀린 책을 바로잡음
  soundOn: { f: [880, 1760], d: 0.07, gap: 0.01, n: 2, wave: 'sine' }, // 한 옥타브 뛰는 짧은 "뾰롱": 알림음을 켰을 때만
}

let ctx: AudioContext | null = null

// 브라우저는 사용자 동작 전에는 소리를 막으므로 첫 클릭·키 입력에서 깨운다.
export function unlockAudio() {
  ctx ??= new AudioContext()
  if (ctx.state === 'suspended') void ctx.resume()
}

// delay(초)만큼 뒤에 낸다. 두 소리를 이어서 낼 때 겹치지 않게
export function beep(tone: Sound, volume: number, delay = 0) {
  if (!ctx || volume <= 0) return
  const p = PATTERNS[tone]
  let t = ctx.currentTime + 0.01 + delay
  for (let i = 0; i < p.n; i++) {
    const osc = ctx.createOscillator()
    const g = ctx.createGain()
    osc.type = p.wave
    osc.frequency.value = Array.isArray(p.f) ? p.f[i] : p.f
    g.gain.setValueAtTime(0, t)
    g.gain.linearRampToValueAtTime(0.35 * volume, t + 0.01)
    g.gain.exponentialRampToValueAtTime(0.0001, t + p.d)
    osc.connect(g).connect(ctx.destination)
    osc.start(t)
    osc.stop(t + p.d + 0.02)
    t += p.d + p.gap
  }
}

// 진동이 없는 iPhone은 false를 돌려준다 → 화면 번쩍임으로 대신한다 (FR-709).
export const vibrate = (pattern: number | number[]) => ('vibrate' in navigator ? navigator.vibrate(pattern) : false)
