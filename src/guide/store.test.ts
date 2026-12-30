import 'fake-indexeddb/auto'
import { expect, it, vi } from 'vitest'

const saved = new Map<string, string>()
vi.stubGlobal('localStorage', { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v), removeItem: (k: string) => void saved.delete(k) })
const { useGuide, initGuide, loadDb, chooseRoom, addBook, markDone, removeItem, clearItems, leaveArrivals } = await import('./store')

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

it('신착 책 자리를 받으면 빈 목록에서 시작해 스캔한 책만 담고, 끝내면 전체 위치 DB와 반납 목록으로 돌아간다', async () => {
  await loadDb(DB as never)
  chooseRoom('r1')
  addBook('D')
  const small = { ...DB, todo: ['N', 'M', 'E'], rooms: [room('r1', [cell(1, ['A', 'N', 'B']), cell(2, ['D', 'M'])])], books: { ...DB.books, N: ['100.5 ㄱ1', 'N'], M: ['104 ㄱ1', 'M'] } }
  await loadDb(small as never)
  expect(list()).toEqual([])
  for (const b of ['E', 'M', 'N']) addBook(b)
  expect(list()).toEqual(['N:found', 'M:found', 'E:none']) // 자리를 모르는 책은 맨 뒤에 온다
  markDone('N')

  await initGuide() // 꽂다가 새로고침해도 이어진다
  expect(list()).toEqual(['N:found:완료', 'M:found', 'E:none'])
  for (const b of ['N', 'M', 'E']) removeItem(b)
  expect(list()).toEqual([])
  addBook('M') // 목록을 비워도 받은 신착 책은 남아 있어 이어서 스캔한다
  expect(list()).toEqual(['M:found'])

  await loadDb(small as never) // QR을 다시 받으면 새로 시작한다
  expect(list()).toEqual([])
  await leaveArrivals()
  expect(useGuide.getState().db).toEqual(DB)
  await initGuide()
  expect(list()).toEqual(['D:found'])
})

it('신착 책은 자료실을 고르지 않아도 꽂을 자료실을 찾아 자료실별로 모으고, 끝내면 보던 자료실로 돌아간다', async () => {
  await loadDb(DB as never)
  chooseRoom('r2')
  clearItems()
  const small = { ...DB, todo: ['N', 'P', 'Z'], rooms: [room('r1', [cell(1, ['A', 'N', 'B'])]), room('r2', [cell(1, ['C', 'P', 'D'])])], books: { ...DB.books, N: ['100.5 ㄱ1', 'N'], P: ['102.5 ㄱ1', 'P'], Z: ['900 ㄱ1', 'Z'] } }
  await loadDb(small as never)
  for (const b of ['Z', 'P', 'N']) addBook(b)
  const rooms = () => useGuide.getState().items.map((i) => `${i.loc.barcode}:${i.loc.kind === 'none' ? '모름' : i.room.id}`)
  expect(rooms()).toEqual(['N:r1', 'P:r2', 'Z:모름'])
  await initGuide()
  expect(rooms()).toEqual(['N:r1', 'P:r2', 'Z:모름'])
  await leaveArrivals()
  expect(useGuide.getState().roomId).toBe('r2')
})

it('노트북에서 받은 반납 책은 다시 스캔하지 않아도 목록에 담기고, 비우면 전체 위치 DB로 돌아간다', async () => {
  await loadDb(DB as never)
  chooseRoom('r1')
  addBook('D')
  const small = { ...DB, returned: true, todo: ['P', 'N'], rooms: [room('r1', [cell(1, ['A', 'N', 'B'])]), room('r2', [cell(1, ['C', 'P', 'D'])])], books: { ...DB.books, N: ['100.5 ㄱ1', 'N'], P: ['102.5 ㄱ1', 'P'] } }
  await loadDb(small as never)
  expect(list()).toEqual(['N:found', 'P:found'])
  markDone('N')
  await initGuide()
  expect(list()).toEqual(['N:found:완료', 'P:found'])
  clearItems()
  await vi.waitFor(() => expect(list()).toEqual(['D:found']))
  expect(useGuide.getState().db).toEqual(DB)
})
