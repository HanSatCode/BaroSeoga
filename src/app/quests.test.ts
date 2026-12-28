import 'fake-indexeddb/auto'
import { expect, it, vi } from 'vitest'

vi.mock('../shared/feedback', () => ({ beep: () => {} }))
vi.mock('../shared/ui', () => ({ toast: () => {} }))

import { makeSeq, cellId } from '../core/layout/traverse'
import { cellMoves } from '../core/judge/cell'
import { compare } from '../core/callnumber/compare'
import { seedDemo } from './demo'
import { BinaryBitmap, Code39Reader, HybridBinarizer, RGBLuminanceSource } from '@zxing/library'
import { QUESTS, code39, placed } from './quests'
import * as app from './store'

const S = app.useApp.getState
const here = () => S().cells.get(cellId(S().current!))!

it('화면에 띄운 바코드를 해독하면 원래 등록번호가 나온다', () => {
  for (const code of [...QUESTS.flatMap((q) => q.codes ?? []), 'D9876543210']) {
    const { bars, width } = code39(code)
    const [W, H] = [width * 2, 50]
    const row = new Uint8ClampedArray(W).fill(255)
    for (const b of bars) row.fill(0, b.x * 2, (b.x + b.w) * 2)
    const img = new Uint8ClampedArray(W * H)
    for (let y = 0; y < H; y++) img.set(row, y * W)
    expect(new Code39Reader().decode(new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(img, W, H)))).getText()).toBe(code)
  }
})

it('튜토리얼: 안내대로 하면 퀘스트가 차례로 깨지고, 하기 전에는 깨지지 않는다', async () => {
  await seedDemo()
  const scanAll = async (q: (typeof QUESTS)[number]) => {
    for (const b of q.codes!) {
      expect(placed(S(), b), b).toBe(false)
      await app.scan(b)
    }
  }
  const play = [
    async () => app.setPage('scan'),
    app.nextCellAction,
    () => scanAll(QUESTS[2]),
    async () => {
      await scanAll(QUESTS[3])
      const [m] = cellMoves(here(), S().judgement, S().books, compare)
      expect(m).toMatchObject({ barcode: 'D0156', kind: 'otherCell' })
      await app.completeMove(m)
    },
    async () => {
      await scanAll(QUESTS[4])
      const seq = makeSeq(S().shelves, S().settings)
      const next = { ...S().current!, row: 2 }
      expect(seq(next)! - seq(S().current!)!).toBe(1)
      await app.moveBooks(['D2705'], cellId(next)) // 한 권씩 옮겨도 막히지 않는다
      expect(QUESTS[4].done(S())).toBe(false)
      await app.moveBooks(['D2704'], cellId(next))
    },
    async () => {
      await app.gotoCell({ ...S().current!, row: 6, col: 6 })
      await app.nextCellAction()
    },
    async () => {
      app.setPage('results')
      await app.saveSettings({ cumulative: true })
    },
  ]
  expect(play).toHaveLength(QUESTS.length)
  for (const [i, q] of QUESTS.entries()) {
    expect(q.done(S()), `${q.title} 전`).toBe(false)
    await play[i]()
    expect(q.done(S()), `${q.title} 후`).toBe(true)
  }
})
