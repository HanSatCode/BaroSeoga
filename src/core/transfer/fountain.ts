// 큰 파일을 QR 여러 장으로 보내는 파운틴 코드(LT). 조각을 여러 개 겹쳐(XOR) 한 장에 담으므로 몇 장을 놓쳐도 다른 장으로 채운다.
// 되돌아오는 길이 없어 휴대폰이 무엇을 놓쳤는지 노트북은 알 수 없다. 그래서 순서대로 돌리지 않고 이렇게 보낸다.

// 한 장: 표시 1 + 검사값 4 + 묶음 번호 4 + 전체 길이 4 + 겹친 수 2 + 씨앗 4 + 내용
const MARK = 0xb5
export const HEAD = 19

// 잘못 읽은 장이 하나라도 섞이면 겹쳐 둔 다른 조각까지 깨진다. 장마다 검사값(CRC-32)을 넣어 틀린 장은 버린다
function crc32(bytes: Uint8Array): number {
  let c = -1
  for (const b of bytes) {
    c ^= b
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0)
  }
  return ~c >>> 0
}

// 씨앗이 같으면 노트북과 휴대폰에서 같은 수가 나온다. 정수 계산만 써서 브라우저마다 달라지지 않는다
function random(seed: number) {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return (t ^ (t >>> 14)) >>> 0
  }
}

// 겹칠 조각 번호. 겹친 수와 씨앗만 있으면 받는 쪽도 똑같이 뽑는다
function pick(seed: number, degree: number, count: number): Set<number> {
  const next = random(seed)
  const out = new Set<number>()
  while (out.size < degree) out.add(next() % count)
  return out
}

function xor(into: Uint8Array, from: Uint8Array) {
  for (let i = 0; i < into.length; i++) into[i] ^= from[i]
}

// 몇 개를 겹칠지 정하는 분포(robust soliton)의 누적값. 앞에서부터 더해 1에서 끝난다
function degrees(count: number): number[] {
  const r = 0.05 * Math.log(count / 0.05) * Math.sqrt(count)
  const spike = Math.min(count, Math.max(1, Math.round(count / r)))
  const p = Array.from({ length: count }, (_, i) => {
    const d = i + 1
    const extra = d < spike ? r / (d * count) : d === spike ? (r * Math.max(0, Math.log(r / 0.05))) / count : 0
    return (d === 1 ? 1 / count : 1 / (d * (d - 1))) + extra
  })
  const sum = p.reduce((a, b) => a + b, 0)
  let acc = 0
  return p.map((x) => (acc += x / sum))
}

// 부를 때마다 새 QR 한 장에 담을 내용을 준다. 끝이 없어 받는 쪽이 다 받을 때까지 계속 부른다
export function encoder(data: Uint8Array, size: number): () => Uint8Array<ArrayBuffer> {
  const count = Math.ceil(data.length / size)
  const cdf = degrees(count)
  const session = crypto.getRandomValues(new Uint32Array(1))[0]
  let seed = 0
  return () => {
    seed++
    const u = random(~seed)() / 2 ** 32
    const degree = Math.max(1, cdf.findIndex((c) => u < c) + 1)
    const frame = new Uint8Array(HEAD + size)
    const head = new DataView(frame.buffer)
    head.setUint8(0, MARK)
    head.setUint32(5, session)
    head.setUint32(9, data.length)
    head.setUint16(13, degree)
    head.setUint32(15, seed)
    const body = frame.subarray(HEAD)
    for (const i of pick(seed, degree, count)) {
      const part = data.subarray(i * size, (i + 1) * size) // 마지막 조각은 짧다. 모자란 뒤쪽은 0으로 친다
      for (let k = 0; k < part.length; k++) body[k] ^= part[k]
    }
    head.setUint32(1, crc32(frame.subarray(5)))
    return frame
  }
}

export interface Progress {
  frames: number // 겹치지 않게 받은 장수
  need: number // 적어도 받아야 하는 장수
  bytes: number // 전체 길이
  data?: Uint8Array<ArrayBuffer> // 다 받으면 채운다
}

// 읽은 QR 내용을 넣으면 지금까지 받은 만큼을 돌려준다. 우리 QR이 아니거나 잘못 읽었으면 null
export function decoder(): (frame: Uint8Array) => Progress | null {
  let session = -1
  let size = 0
  let bytes = 0
  let count = 0
  let left = 0
  let seen = new Set<number>()
  let done: (Uint8Array | undefined)[] = []
  let waiting = new Map<number, { parts: Set<number>; body: Uint8Array }[]>() // 조각 번호 → 그 조각이 풀리기를 기다리는 장

  const put = (first: { parts: Set<number>; body: Uint8Array }) => {
    const queue = [first]
    for (let f = queue.pop(); f; f = queue.pop()) {
      if (f.parts.size !== 1) continue
      const [i] = f.parts
      if (done[i]) continue
      f.parts.clear() // 이 장도 waiting에 들어 있다. 비워 두지 않으면 아래에서 자기 자신과 겹쳐 0이 된다
      done[i] = f.body
      left--
      for (const w of waiting.get(i) ?? []) {
        if (!w.parts.delete(i)) continue
        xor(w.body, f.body)
        if (w.parts.size === 1) queue.push(w)
      }
      waiting.delete(i)
    }
  }

  return (frame) => {
    if (frame.length <= HEAD || frame[0] !== MARK) return null
    const head = new DataView(frame.buffer, frame.byteOffset, frame.byteLength)
    if (head.getUint32(1) !== crc32(frame.subarray(5))) return null
    const seed = head.getUint32(15)
    // 노트북이 보내기를 새로 시작했으면 처음부터 다시 받는다
    if (head.getUint32(5) !== session || frame.length - HEAD !== size) {
      session = head.getUint32(5)
      size = frame.length - HEAD
      bytes = head.getUint32(9)
      left = count = Math.ceil(bytes / size)
      seen = new Set()
      done = new Array(count)
      waiting = new Map()
    }
    const degree = head.getUint16(13)
    if (left && !seen.has(seed) && degree && degree <= count) {
      seen.add(seed)
      const body = frame.slice(HEAD)
      const parts = pick(seed, degree, count)
      for (const i of [...parts]) {
        const known = done[i]
        if (!known) continue
        xor(body, known)
        parts.delete(i)
      }
      const f = { parts, body }
      if (parts.size > 1) for (const i of parts) waiting.set(i, [...(waiting.get(i) ?? []), f])
      else put(f)
    }
    if (left) return { frames: seen.size, need: count, bytes }
    const data = new Uint8Array(count * size)
    done.forEach((b, i) => data.set(b!, i * size))
    return { frames: seen.size, need: count, bytes, data: data.slice(0, bytes) }
  }
}
