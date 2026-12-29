import 'fake-indexeddb/auto'
import { expect, it, vi } from 'vitest'

vi.mock('../shared/feedback', () => ({ beep: () => {} }))
vi.mock('../shared/ui', () => ({ toast: () => {} }))

import { buildReport } from '../core/export/report'
import { seedDemo } from './demo'
import { useApp } from './store'

it('연습용 자료실에는 틀린 책, 확인 안 됨, 목록에 없음이 모두 있고 이어서 스캔할 칸이 남는다', async () => {
  await seedDemo()
  const s = useApp.getState()
  expect(s.books.size).toBe(3000)
  const r = buildReport({ room: s.rooms[0], shelves: s.shelves, cells: [...s.cells.values()], adjustments: [] }, s.books, s.settings)
  expect(r.total.misordered).toBeGreaterThan(0)
  expect(r.total.otherCell).toBeGreaterThan(0)
  expect(r.missing.length).toBeGreaterThan(0)
  expect(r.unknown).toHaveLength(2)
  expect(r.ordered.some((c) => c.shelfId === s.shelves[2].id && c.face === 'B')).toBe(false)
  await seedDemo() // 이미 있으면 건드리지 않는다
  expect(useApp.getState().rooms).toHaveLength(1)
})
