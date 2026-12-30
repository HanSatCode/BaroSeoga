import { expect, it } from 'vitest'
import { decoder, encoder, HEAD } from './fountain'

const bytes = (n: number) => new Uint8Array(n).map((_, i) => (i * 7919 + (i >> 5) * 31) & 255)
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]) // toEqual은 큰 배열에서 아주 느리다

it('열 장 중 네 장을 놓치고 같은 장을 두 번 읽어도 그대로 받는다', () => {
  for (const n of [1, 999, 1000, 300_123]) {
    const data = bytes(n)
    const next = encoder(data, 1000)
    const read = decoder()
    let got
    for (let i = 0; !got?.data; i++) {
      const frame = next()
      if (i % 10 < 4) continue
      read(frame)
      got = read(frame)
      expect(i).toBeLessThan(3000)
    }
    expect(same(got.data, data)).toBe(true)
    expect(got.frames).toBeLessThan(got.need * 1.35 + 20)
  }
})

it('잘못 읽은 장은 버리고 다른 장으로 채운다', () => {
  const data = bytes(50_000)
  const next = encoder(data, 1000)
  const read = decoder()
  let got
  for (let i = 0; !got?.data; i++) {
    const frame = next()
    const broken = frame.slice()
    broken[1 + ((i * 37) % (frame.length - 1))] ^= 1 << i % 8
    expect(read(broken)).toBeNull()
    got = read(frame)
  }
  expect(same(got.data, data)).toBe(true)
})

it('다른 QR은 무시하고, 새로 보내기 시작하면 처음부터 다시 받는다', () => {
  const read = decoder()
  expect(read(new TextEncoder().encode('https://example.com/some/long/address'))).toBeNull()
  read(encoder(bytes(50_000), 500)())
  const data = bytes(3000)
  const next = encoder(data, 1000)
  let got = read(next())!
  expect(got.need).toBe(3)
  while (!got.data) got = read(next())!
  expect(same(got.data, data)).toBe(true)
  expect(next().length).toBe(HEAD + 1000)
})
