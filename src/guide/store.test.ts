import 'fake-indexeddb/auto'
import { expect, it, vi } from 'vitest'

const saved = new Map<string, string>()
vi.stubGlobal('localStorage', { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v), removeItem: (k: string) => void saved.delete(k) })
const { useGuide, chooseRoom, addBook, markDone, clearItems } = await import('./store')

const cell = (col: number, books: string[]) => ({ shelf: 1, face: 'A', row: 1, col, seq: col, books })
const room = (id: string, cells: object[]) => ({ id, name: id, type: 'domestic', shelves: [{ no: 1, rows: 1, cols: 3, faces: 1 }], cells })
const DB = {
  app: 'shelf-arranger', kind: 'location-db', schemaVersion: 1, baseDate: '2026-12-29',
  rooms: [room('r1', [cell(1, ['A', 'B']), cell(2, ['D'])]), room('r2', [cell(1, ['C']), cell(2, ['D', 'E'])])],
  books: Object.fromEntries(['A', 'B', 'C', 'D', 'E'].map((b, i) => [b, [`10${i} ㄱ1`, b]])),
}
const list = () => useGuide.getState().items.map((i) => `${i.loc.barcode}:${i.loc.kind}${i.done ? ':완료' : ''}`)

it('자료실을 바꿔도 스캔한 책은 남고 자리만 새 자료실에서 다시 찾는다', () => {
  saved.set('guide-items:r1', JSON.stringify({ items: [{ b: 'B', done: false }], active: null })) // 자료실마다 따로 저장하던 때의 목록
  useGuide.setState({ db: DB as never })
  chooseRoom('r1')
  addBook('D')
  addBook('A')
  markDone('D')
  expect(list()).toEqual(['A:found', 'B:found', 'D:found:완료'])

  chooseRoom(null) // 자료실 고르는 화면
  chooseRoom('r2')
  expect(list()).toEqual(['D:found:완료', 'A:none', 'B:none']) // 이 자료실에 없는 책은 뒤로
  addBook('E')
  chooseRoom(null)
  chooseRoom('r1')
  expect(list()).toEqual(['A:found', 'B:found', 'D:found:완료', 'E:none'])

  clearItems()
  chooseRoom('r2')
  expect(list()).toEqual([])
})
