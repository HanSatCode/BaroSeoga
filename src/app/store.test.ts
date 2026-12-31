import 'fake-indexeddb/auto'
import { beforeEach, expect, it, vi } from 'vitest'

// 알림음과 화면 알림은 브라우저가 필요하다
vi.mock('../shared/feedback', () => ({ beep: () => {} }))
const toasts: string[] = []
vi.mock('../shared/ui', () => ({ toast: (m: string) => void toasts.push(m) }))

import { restore, snapshot } from '../db/backup'
import { db } from '../db/schema'
import * as app from './store'
import type { Book } from '../core/types'
import { buildReport } from '../core/export/report'
import { buildLocationDb } from '../core/export/locationDb'
import { indexRoom, locate, locateIn } from '../core/guide/locate'
import { cellMoves } from '../core/judge/cell'
import { compare } from '../core/callnumber/compare'
import { cellId, parseCellId } from '../core/layout/traverse'
import { parseCallNumber } from '../core/callnumber/parse'

const S = () => app.useApp.getState()
const book = (barcode: string, no: number): Book => ({ barcode, callNumber: `${no} ㄱ1`, title: barcode, key: parseCallNumber(`${no} ㄱ1`)!, source: 'list' })
const LIST = ['A', 'B', 'C', 'D'].map((b, i) => book(b, 100 + i))
const listed = () => [...S().books.keys()].sort().join('')

// 백업 폴더 흉내. 폴더 손잡이는 가짜 저장소에 넣을 수 없어 읽을 때 끼워 넣는다
function fakeFolder() {
  const files = new Map<string, string>()
  const dir = {
    permission: 'granted',
    queryPermission: async () => dir.permission,
    getFileHandle: async (n: string) => ({ createWritable: async () => ({ write: async (s: string) => void files.set(n, s), close: async () => {} }) }),
    removeEntry: async (n: string) => void files.delete(n),
    async *values() { for (const name of [...files.keys()]) yield { kind: 'file', name } },
  }
  const real = db.kv.get.bind(db.kv)
  vi.spyOn(db.kv, 'get').mockImplementation(((k: string) => (k === 'backupDir' ? Promise.resolve({ key: k, value: dir }) : real(k))) as never)
  return { files, dir }
}

beforeEach(async () => {
  vi.restoreAllMocks()
  toasts.length = 0
  await Promise.all(db.tables.map((t) => t.clear()))
  app.useApp.setState({ rooms: [], roomId: null, books: new Map(), shelves: [], cells: new Map(), current: null, dirty: false, returned: [], busy: null })
  await app.saveSettings({ defaultShelfSize: { rows: 2, cols: 2 } })
  await app.createRoom('1실')
  await app.importBooks(LIST)
  await app.startScan()
})

it('도서 목록은 모든 자료실이 같이 쓰고, 자료실을 지워도 남는다', async () => {
  const first = S().roomId!
  await app.scan('A')
  await app.createRoom('2실')
  expect(listed()).toBe('ABCD')
  await app.importBooks([...LIST, book('E', 104)])
  await app.deleteRoom(S().roomId!)
  expect(S().roomId).toBe(first)
  expect(listed()).toBe('ABCDE')
  expect(await db.books.count()).toBe(5)
  expect(S().judgement.verdicts.get('A')).toEqual({ kind: 'ok' })
  await app.importBooks([])
  expect(await db.books.count()).toBe(0)
})

it('신착 책은 자리가 있는 자료실에 들어가고, 꽂을 책은 자료실에 상관없이 한 번에 보낸다', async () => {
  const first = S().roomId!
  await app.importBooks([...LIST, book('X', 300), book('Y', 302)])
  for (const b of ['A', 'B', 'D']) await app.scan(b)
  await app.nextCellAction()
  await app.createRoom('2실')
  const second = S().roomId!
  await app.startScan()
  for (const b of ['X', 'Y']) await app.scan(b)
  await app.nextCellAction()
  await app.selectRoom(first)
  await app.importArrivals([book('N', 100.5), book('P', 301), book('Z', 900)])
  const shelved = async (room: string) => (await db.cells.where('roomId').equals(room).toArray()).map((c) => c.barcodes.join('')).join('')
  expect(await app.settleArrivals()).toEqual({ placed: 2, unknown: 1 })
  expect([await shelved(first), await shelved(second)]).toEqual(['ANBD', 'XPY'])
  const guide = async () => {
    const db = await app.locationDb(await app.settledBooks())
    const rooms = db.rooms.map((r) => indexRoom(db, r.id)!)
    return ['N', 'P', 'Z'].map((b) => locateIn(rooms, b)).map(({ loc, room }) => (loc.kind === 'none' ? 'none' : `${room.id === first ? '1실' : '2실'} ${loc.left}-${loc.right}`))
  }
  expect(await app.settledBooks()).toEqual(['N', 'P', 'Z'])
  expect(await guide()).toEqual(['1실 A-B', '2실 X-Y', 'none'])
  await app.undo()
  expect([await shelved(first), await shelved(second)]).toEqual(['ABD', 'XY'])
  expect(await guide()).toEqual(['1실 A-B', '2실 X-Y', 'none']) // 칸 기록만 되돌려도 꽂을 자리는 안내한다
  await app.selectRoom(second)
  expect(await app.settledBooks()).toEqual(['N', 'P', 'Z']) // 어느 자료실을 골라도 같다
})

it('예전에 자료실별로 둔 목록 파일은 켤 때 하나로 모으고, 서로 다르면 다시 적용하지 않는다', async () => {
  vi.stubGlobal('sessionStorage', { getItem: () => null, removeItem: () => {} })
  const file = (name: string) => ({ name, size: 1, lastModified: 1 }) as File // Node 22는 File을 복사하면 내용이 사라져 값만 흉내 낸다
  const names = async () => (await app.listFiles()).map((f) => f.name)
  await db.kv.bulkPut([{ key: 'listFile:r1', value: file('목록') }, { key: 'listFile:r2', value: file('목록') }, { key: 'arrivalFiles:r1', value: [file('신착')] }, { key: 'settled:r1', value: ['A', 'C'] }, { key: 'settled:r2', value: ['B', 'A'] }])
  await app.init()
  expect((await app.lastListFile())?.name).toBe('목록')
  expect(await names()).toEqual(['목록', '신착'])
  expect(await app.settledBooks()).toEqual(['A', 'B', 'C']) // 꽂을 신착 책도 모은다
  await db.kv.put({ key: 'settled:r1', value: ['D'] })
  await app.init() // 다시 켜도 그대로고, 나중에 옮긴 것은 더해진다
  expect(await names()).toEqual(['목록', '신착'])
  expect(await app.settledBooks()).toEqual(['A', 'B', 'C', 'D'])

  await db.kv.clear()
  await db.kv.bulkPut([{ key: 'listFile:r1', value: file('국내') }, { key: 'listFile:r2', value: file('외국') }])
  await app.init()
  expect(await app.lastListFile()).toBeUndefined()
  expect(await names()).toEqual(['국내', '외국'])
  expect((await db.kv.toArray()).filter((k) => k.key.includes(':'))).toEqual([])
  await app.rememberListFile(file('새 목록'))
  await app.importBooks(LIST)
  expect(await names()).toEqual(['새 목록'])
})

it('백업을 복원하면 이 기기에 남은 목록 파일은 찾아볼 때만 쓰고 다시 적용하지 않는다', async () => {
  await app.rememberListFile({ name: '이 기기 목록', size: 1, lastModified: 1 } as File)
  const data = await snapshot([book('Z', 900)])
  await restore(data)
  expect((await db.books.toArray()).map((b) => b.barcode)).toEqual(['Z'])
  expect(await app.lastListFile()).toBeUndefined()
  expect((await app.listFiles()).map((f) => f.name)).toEqual(['이 기기 목록'])
})

it('자료실을 합치면 고른 순서대로 서가 번호가 붙고 스캔한 기록이 따라온다', async () => {
  const { files } = fakeFolder()
  const first = S().roomId!
  await app.scan('D')
  await app.createRoom('2실')
  const second = S().roomId!
  await app.startScan()
  await app.addShelf()
  await app.scan('C')
  await app.createRoom('3실')
  const third = S().roomId!
  await app.startScan()
  await app.mergeRooms([second, first])

  expect(S().rooms.map((r) => r.id)).toEqual([second, third])
  expect(S().roomId).toBe(second)
  expect(S().shelves.map((s) => s.no)).toEqual([1, 2, 3])
  const no = new Map(S().shelves.map((s) => [s.id, s.no]))
  expect([...S().cells.values()].map((c) => [no.get(c.shelfId), c.roomId, c.barcodes.join('')]).sort()).toEqual([[2, second, 'C'], [3, second, 'D']])
  expect([...S().judgement.verdicts].sort()).toEqual([['C', { kind: 'ok' }], ['D', { kind: 'ok' }]])
  expect(listed()).toBe('ABCD')
  expect(await db.shelves.where('roomId').equals(third).count()).toBe(1) // 고르지 않은 자료실은 그대로다
  expect(JSON.parse([...files.values()][0]).rooms).toHaveLength(3) // 합치기 전 상태가 백업에 남는다
})

it('칸으로 이어 합치면 앞 자료실이 끝난 바로 다음 칸부터 채운다', async () => {
  fakeFolder()
  const first = S().roomId!
  await app.updateShelf({ ...S().shelves[0], faces: 1 }) // 네 칸짜리 서가
  const shelf = S().shelves[0].id
  await app.scan('A')
  await app.nextCellAction()
  await app.scan('B')
  await app.nextCellAction()
  await app.createRoom('2실')
  await app.startScan()
  const other = S().shelves[0].id
  await app.addShelf()
  await app.gotoCell({ shelfId: other, face: 'A', row: 2, col: 1 }) // 앞쪽에 스캔하지 않은 칸은 건너뛰고
  await app.scan('C')
  await app.gotoCell({ shelfId: other, face: 'A', row: 2, col: 2 }) // 중간에 비워 둔 칸은 그대로 둔다
  await app.scan('D')
  await app.mergeRooms([first, S().roomId!], true)

  expect(S().rooms.map((r) => r.id)).toEqual([first])
  expect(S().shelves.map((s) => [s.id, s.no, s.roomId])).toEqual([[shelf, 1, first], [other, 2, first]])
  expect(await db.shelves.count()).toBe(2) // 끝에 남은 빈 서가는 지운다
  expect((await db.cells.toArray()).map((c) => [c.id, c.roomId, c.barcodes.join('')]).sort((a, b) => (a[2] < b[2] ? -1 : 1))).toEqual([
    [`${shelf}:A:1:1`, first, 'A'],
    [`${shelf}:A:2:1`, first, 'B'],
    [`${shelf}:A:1:2`, first, 'C'],
    [`${other}:A:1:1`, first, 'D'],
  ])
  expect(S().current).toEqual({ shelfId: other, face: 'A', row: 1, col: 1 }) // 보던 칸도 따라간다
})

it('두 번 스캔된 책이 있거나 백업을 못 하면 합치지 않는다', async () => {
  const { dir } = fakeFolder()
  const first = S().roomId!
  await app.scan('A')
  await app.createRoom('2실')
  const second = S().roomId!
  await app.startScan()
  await app.scan('A')
  await app.mergeRooms([first, second])
  expect(toasts.at(-1)).toContain('두 번 스캔된 책이 1권')
  expect(await db.rooms.count()).toBe(2)

  await app.removeFromCell(0)
  dir.getFileHandle = async () => { throw new Error('디스크 가득 참') }
  await app.mergeRooms([first, second])
  expect(toasts.at(-1)).toContain('백업하지 못했어요')
  expect(await db.rooms.count()).toBe(2)
  expect(await db.shelves.where('roomId').equals(second).count()).toBe(1)
})

it('서가 크기가 바뀌어 지금 칸이 없어지면 쓸 수 있는 칸으로 옮긴다', async () => {
  const shelf = S().shelves[0]
  await app.gotoCell({ shelfId: shelf.id, face: 'B', row: 1, col: 2 })
  await app.updateShelf({ ...shelf, cols: 1 })
  expect(S().current).toMatchObject({ face: 'A', row: 1, col: 1 })
  await app.scan('A')
  expect(S().judgement.verdicts.get('A')).toEqual({ kind: 'ok' })
  await app.selectRoom(S().roomId!, `${shelf.id}:B:1:2`) // 새로고침해도 없는 칸으로 돌아가지 않는다
  expect(S().current).toMatchObject({ face: 'A', row: 1, col: 1 })
})

it('서가 번호는 겹칠 수 없고, 단면 서가 다음에는 단면 서가가 생긴다', async () => {
  const one = { ...S().shelves[0], rows: 1, cols: 1, faces: 1 as const }
  await app.updateShelf(one)
  await app.nextCellAction()
  expect(S().shelves.map((s) => [s.no, s.faces])).toEqual([[1, 1], [2, 1]])
  await expect(app.updateShelf({ ...S().shelves[1], no: 1 })).rejects.toThrow('이미 있어요')
  expect(S().shelves.map((s) => s.no)).toEqual([1, 2])
})

it('한 줄을 다 스캔하고 오른쪽 줄 맨 위로 가도 제자리 책을 다른 칸으로 보지 않는다', async () => {
  const shelf = S().shelves[0]
  // 책도 스캔 순서처럼 위에서 아래로 꽂혀 있다. 가로로 판정하면 2칸 1단의 C가 1칸 2단보다 앞이라 '다른 칸'이 된다
  for (const b of ['A', 'B', 'C', 'D']) {
    await app.scan(b)
    await app.nextCellAction()
  }
  expect([...S().cells.keys()]).toEqual(['1:1', '2:1', '1:2', '2:2'].map((x) => `${shelf.id}:A:${x}`))
  expect(S().current).toMatchObject({ face: 'B', row: 1, col: 1 })
  expect([...S().judgement.verdicts.values()].map((v) => v.kind)).toEqual(['ok', 'ok', 'ok', 'ok'])
})

it('옮긴 책은 현재 결과에서 빠지고 누적 결과에 남는다. 되돌리면 한 번만 센다', async () => {
  for (const b of ['A', 'C', 'D', 'B']) await app.scan(b)
  const wrong = (cumulative: boolean) => {
    const s = S()
    return buildReport({ room: s.rooms[0], shelves: s.shelves, cells: [...s.cells.values()], adjustments: [] }, s.books, { ...s.settings, cumulative }).total.misordered
  }
  const cell = () => [...S().cells.values()][0]
  expect([wrong(false), wrong(true)]).toEqual([1, 1])
  await app.completeMove(cellMoves(cell(), S().judgement, S().books, compare)[0])
  expect([cell().barcodes.join(''), wrong(false), wrong(true)]).toEqual(['ABCD', 0, 1])
  await app.undo()
  expect([wrong(false), wrong(true)]).toEqual([1, 1])
  await app.moveBook('B', cell().id) // 끌어서 옮겨도 똑같이 남는다
  expect([wrong(false), wrong(true)]).toEqual([0, 1])
  await app.moveBook('B', cell().id, 0) // 다시 틀린 자리에 꽂은 책은 두 번 세지 않는다
  expect([wrong(false), wrong(true)]).toEqual([1, 1])
})

it('일괄 완료는 다른 칸 책까지 모두 옮기고, 한 번에 되돌린다', async () => {
  await app.importBooks([...LIST, ...['E', 'F', 'G'].map((b, i) => book(b, 104 + i))])
  for (const b of ['C', 'F', 'B', 'A', 'G']) await app.scan(b) // F와 G는 다음 칸 책
  const here = cellId(S().current!)
  await app.nextCellAction()
  for (const b of ['D', 'E']) await app.scan(b)
  const there = cellId(S().current!)
  const books = () => [here, there].map((id) => S().cells.get(id)!.barcodes.join(''))
  const before = books()
  const n = cellMoves(S().cells.get(here)!, S().judgement, S().books, compare).length
  expect(n).toBeGreaterThan(1)
  await app.completeAllMoves(here) // 다른 칸을 보고 있어도 누른 칸을 고친다
  expect(books().join('')).toBe('ABCDEFG')
  expect([...S().judgement.verdicts.values()].every((v) => v.kind === 'ok')).toBe(true)
  expect(S().cells.get(here)!.fixed).toHaveLength(n)
  await app.undo()
  expect(books()).toEqual(before)
})

it('이어 스캔한 책 여러 권을 스캔한 순서 그대로 다음 칸 맨 앞에 옮기고 한 번에 되돌린다', async () => {
  for (const b of ['A', 'B', 'D']) await app.scan(b)
  await app.nextCellAction()
  const [here, there] = [[...S().cells.keys()][0], cellId(S().current!)]
  await app.scan('C')
  await app.gotoCell(parseCellId(here))
  const books = () => [here, there].map((id) => S().cells.get(id)!.barcodes.join(''))
  await app.moveBooks(['D', 'B'], there)
  expect(books()).toEqual(['A', 'BDC'])
  expect(S().cells.get(here)!.fixed).toBeUndefined() // 잘못 스캔한 기록을 고친 것이라 오류로 남기지 않는다
  await app.undo()
  expect(books()).toEqual(['ABD', 'C'])
  await app.gotoCell(parseCellId(there))
  await app.moveBooks(['C'], here) // 앞 칸으로 보내면 맨 뒤에 붙는다
  expect(books()).toEqual(['ABDC', ''])
})

it('가로로 스캔한 면을 바로잡으면 스캔한 순서대로 가로로 놓이고, 한 번에 되돌아온다', async () => {
  const shelf = { ...S().shelves[0], cols: 3 }
  await app.updateShelf(shelf)
  const at = (row: number, col: number, face: 'A' | 'B' = 'A') => cellId({ shelfId: shelf.id, face, row, col })
  // 세로로 넘어가는 앱에서 네 칸을 이어 스캔한다. 셋째 칸의 D는 경계 조정으로 넷째 칸에 보낸다
  for (const b of ['A', 'B']) {
    await app.scan(b)
    await app.nextCellAction()
  }
  await app.scan('C')
  await app.scan('D')
  await app.adjustBoundary(1, true)
  const saved = async () => Object.fromEntries((await db.cells.toArray()).filter((c) => c.barcodes.length).map((c) => [c.id, c.barcodes.join('')]))
  const old = await saved()
  expect(old).toEqual({ [at(1, 1)]: 'A', [at(2, 1)]: 'B', [at(1, 2)]: 'C', [at(2, 2)]: 'D' })

  await app.fixRowScan(shelf.id, 'A')
  expect(await saved()).toEqual({ [at(1, 1)]: 'A', [at(1, 2)]: 'B', [at(1, 3)]: 'C', [at(2, 1)]: 'D' })
  expect([...S().cells.values()].every((c) => c.id === cellId(c))).toBe(true)
  expect(cellId(S().current!)).toBe(at(1, 3))
  expect(await db.adjustments.toArray()).toMatchObject([{ fromCellId: at(1, 3), toCellId: at(2, 1) }])

  await app.undo()
  expect(await saved()).toEqual(old)
  expect(await db.adjustments.toArray()).toMatchObject([{ fromCellId: at(1, 2), toCellId: at(2, 2) }])

  await app.fixRowScan(shelf.id, 'B') // 스캔하지 않은 면은 그대로다
  expect(await saved()).toEqual(old)
})

it('다른 면에 스캔한 칸들을 옮기고, 받는 칸의 기록은 바꾸거나 덮어쓴다', async () => {
  const shelfId = S().shelves[0].id
  const at = (face: 'A' | 'B', n: number) => ({ shelfId, face, row: ((n - 1) % 2) + 1, col: Math.ceil(n / 2) }) // 2단 서가의 스캔 순서 n번째 칸
  const run = (face: 'A' | 'B', a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => at(face, a + i))
  const books = async () => {
    const saved = await db.cells.toArray()
    expect(saved.map((c) => [c.id, c.barcodes]).sort()).toEqual([...S().cells.values()].map((c) => [c.id, c.barcodes]).sort())
    return (['A', 'B'] as const).map((f) => run(f, 1, 4).map((r) => S().cells.get(cellId(r))?.barcodes.join('') || '-').join(' ')).join(' / ')
  }
  await app.updateShelf({ ...S().shelves[0], rows: 2, cols: 2 })
  await app.gotoCell(at('B', 1))
  for (const b of ['A', 'B']) await app.scan(b).then(app.nextCellAction)
  expect(await books()).toBe('- - - - / A B - -')

  await app.moveCells(run('B', 1, 2), run('A', 1, 2), true)
  expect(await books()).toBe('A B - - / - - - -')
  expect(S().current).toEqual(at('A', 3)) // 뒷면 셋째 칸에서 스캔을 기다렸으니 앞면 셋째 칸에서 이어 간다
  await app.undo()
  expect(await books()).toBe('- - - - / A B - -')
  expect(S().current).toEqual(at('B', 3))

  // 앞면 첫 칸에서 C를 스캔하다가 뒷면 기록을 가져온다
  await app.gotoCell(at('A', 1))
  await app.scan('C')
  await app.moveCells(run('B', 1, 2), run('A', 1, 2), true)
  expect(await books()).toBe('A B - - / C - - -')
  expect(S().cells.get(cellId(at('B', 1)))!.status).toBe('done')
  await app.undo()
  await app.moveCells(run('B', 1, 3), run('A', 1, 3), false)
  expect(await books()).toBe('A B - - / - - - -')
  await app.undo()

  // 옮길 칸과 받는 칸이 겹쳐도 한 칸씩 밀리고, 밀려난 기록은 비는 칸으로 간다
  await app.moveCells([...run('A', 4, 4), ...run('B', 1, 2)], [...run('A', 3, 4), ...run('B', 1, 1)], true)
  expect(await books()).toBe('C - - A / B - - -')
  await app.moveCells(run('B', 1, 1), run('B', 2, 2), false)
  await app.moveCells(run('B', 1, 2), [...run('A', 4, 4), ...run('B', 1, 1)], false) // 기록이 없는 칸은 받는 칸을 지우지 않는다
  expect(await books()).toBe('C - - A / B - - -')
})

it('다른 자료실로 칸을 옮기면 경계 조정 기록도 따라가고, 되돌리면 두 자료실이 모두 돌아온다', async () => {
  const one = S().roomId!
  const at = (shelfId: string, row: number) => ({ shelfId, face: 'A' as const, row, col: 1 })
  const [s1] = S().shelves
  await app.createRoom('2실')
  const two = S().roomId!
  expect(S().shelves).toEqual([])
  const s2 = await app.addShelfTo(two) // 서가가 없던 자료실
  expect(s2).toMatchObject({ no: 1, rows: 2, cols: 2, faces: 2 })
  expect((await app.addShelfTo(two)).no).toBe(2)

  await app.selectRoom(one)
  const own = await app.addManualBook({ barcode: 'M1', callNumber: '100 ㄱ1', title: '직접 추가한 책' })
  await app.gotoCell(at(s1.id, 1))
  for (const b of ['A', own.barcode]) await app.scan(b)
  await app.nextCellAction()
  await app.scan('B')
  await app.adjustBoundary(1, true) // 둘째 칸의 책을 셋째 칸(다음 줄)으로 넘긴 기록
  await app.scan('C')
  const saved = async () => {
    const [cells, adjustments, books] = await Promise.all([db.cells.toArray(), db.adjustments.toArray(), db.books.toArray()])
    return { cells: cells.sort((a, b) => a.id.localeCompare(b.id)), adjustments, books }
  }
  const where = async (room: string) => (await db.cells.where('roomId').equals(room).toArray()).filter((c) => c.barcodes.length).map((c) => `${c.shelfId === s1.id ? 1 : 2}실 ${c.row}단 ${c.col}칸 ${c.barcodes.join('')} ${c.status}`).sort()
  const start = S().current
  const old = await saved()

  // 첫 칸만 옮긴다. 보던 칸은 그대로 있다
  expect(await app.moveCells([at(s1.id, 1)], [at(s2.id, 2)], true)).toBe(true)
  expect(await where(two)).toEqual(['2실 2단 1칸 AM1 done'])
  expect([...S().cells.values()].every((c) => c.roomId === one)).toBe(true)
  expect(S().current).toEqual(start)
  await app.undo()
  expect(await saved()).toEqual(old)

  // 스캔하던 칸을 옮기면 완료로 남기고, 경계 조정한 두 칸이 갈라지면 그 기록은 지운다
  const twoCells = [at(s1.id, 1), at(s1.id, 2)]
  await app.moveCells(twoCells, [at(s2.id, 1), at(s2.id, 2)], true)
  expect((await where(two)).every((c) => c.endsWith('done'))).toBe(true)
  expect(await db.adjustments.count()).toBe(0)
  await app.undo()
  expect(await db.adjustments.count()).toBe(1)

  // 받을 자료실에 이미 스캔한 책이면 옮기지 않는다
  await app.selectRoom(two)
  await app.gotoCell(at(s2.id, 1))
  await app.scan('A')
  const before = await saved()
  expect(await app.moveCells([at(s1.id, 1)], [at(s2.id, 2)], true)).toBe(false)
  expect((await saved()).cells.map((c) => c.barcodes)).toEqual(before.cells.map((c) => c.barcodes))
  // 그 칸을 덮어쓰거나 서로 바꾸면 겹치지 않는다. 다른 자료실에서 가져올 수도 있다
  await app.moveCells([at(s1.id, 1)], [at(s2.id, 1)], true)
  expect(S().cells.get(cellId(at(s2.id, 1)))!.barcodes).toEqual(['A', 'M1'])
  expect((await db.cells.get(cellId(at(s1.id, 1))))).toMatchObject({ roomId: one, barcodes: ['A'], status: 'done' })

  // 주고받은 자료실을 지우면 되돌리지 않는다
  await app.deleteRoom(one)
  await app.undo()
  expect(S().cells.get(cellId(at(s2.id, 1)))!.barcodes).toEqual(['A', 'M1'])
  expect(await db.cells.where('roomId').equals(one).count()).toBe(0)
})

it("'다음 칸'을 누르지 않고 다른 칸이나 새 서가로 넘어가도 스캔한 칸은 완료가 된다", async () => {
  const start = S().current!
  const status = (c = start) => S().cells.get(cellId(c))?.status
  const other = { ...start, col: 2 }
  await app.scan('A')
  await app.gotoCell(start) // 같은 칸을 다시 고르면 아직 스캔 중이다
  expect(status()).toBe('scanning')
  await app.gotoCell(other)
  expect(status()).toBe('done')
  expect((await db.cells.get(cellId(start)))!.status).toBe('done')
  await app.undo()
  expect([status(), S().current]).toEqual(['scanning', start])

  await app.gotoCell(other)
  await app.gotoCell(start) // 스캔하지 않고 지나간 칸은 그대로 둔다
  expect(status(other)).toBeUndefined()
  await app.gotoCell(other)
  await app.scan('B')
  await app.addShelf()
  expect(status(other)).toBe('done')
})

it("'빈 칸'에 책을 옮기면 빈 칸 표시가 풀린다", async () => {
  await app.scan('A')
  await app.nextCellAction()
  const empty = S().current!
  await app.markEmpty()
  const id = `${empty.shelfId}:${empty.face}:${empty.row}:${empty.col}`
  expect(S().cells.get(id)!.status).toBe('empty')
  await app.moveBook('A', id)
  expect(S().cells.get(id)).toMatchObject({ status: 'done', barcodes: ['A'] })
})

it('직접 추가: 한글 상태로 스캔한 바코드를 되돌리고, 지운 임시 번호를 다시 쓰지 않는다', async () => {
  expect((await app.addManualBook({ barcode: 'ㅛ0060259', callNumber: '100 ㄱ1', title: 'x' })).barcode).toBe('Y0060259')
  const t = await app.addManualBook({ callNumber: '100 ㄱ1', title: '첫 책' })
  await app.scan(t.barcode)
  await app.deleteManualBook(t.barcode)
  expect((await app.addManualBook({ callNumber: '100 ㄱ1', title: '새 책' })).barcode).toBe('TMP-0002')
})

it('신착DB: 목록은 그대로 두고 더하며, 위치 DB로 내보내면 휴대폰이 꽂을 자리를 찾는다', async () => {
  for (const b of ['A', 'B', 'N']) await app.scan(b) // N은 먼저 꽂혀 있던 신착 책
  await app.importBooks([book('A', 100), book('B', 101), book('C', 104)])
  await app.scan('C')
  expect(await app.importArrivals([book('A', 999), book('M', 103), book('N', 102)])).toBe(2)
  expect(S().books.get('A')!.callNumber).toBe('100 ㄱ1') // 이미 목록에 있는 책은 바꾸지 않는다
  expect(S().judgement.verdicts.get('N')).toEqual({ kind: 'ok' })

  const data = await app.loadRooms()
  const guide = indexRoom(buildLocationDb(data, S().books, ''), S().roomId!)!
  expect(locate(guide, 'M')).toMatchObject({ kind: 'insert', left: 'N', right: 'C' })
  await app.nextCellAction()
  expect(buildReport((await app.loadRooms())[0], S().books, S().settings).missing).toEqual([]) // 아직 안 꽂은 M을 분실로 보이게 하지 않는다

  // 새 목록에 들어 있어도 스캔하기 전이면 반영을 기다리는 신착 책이고, 이미 스캔했으면 목록 책이 된다
  await app.importBooks([...LIST, book('M', 103), book('N', 102)])
  expect([S().books.get('M')!.source, S().books.get('N')!.source]).toEqual(['new', 'list'])
  await app.importBooks([]) // 목록을 지워도 신착 책은 남는다
  expect([...S().books.keys()]).toEqual(['M'])
})

const missing = async () => buildReport((await app.loadRooms())[0], S().books, S().settings).missing.map((b) => b.barcode)

it('신착 책을 반영하면 목록 책이 되고 스캔한 칸의 제자리에 들어간다', async () => {
  for (const b of ['A', 'B', 'C', 'D']) await app.scan(b)
  await app.nextCellAction()
  await app.importArrivals([book('N', 101), book('M', 99), book('Z', 900)])
  expect(await missing()).toEqual([])
  expect(await app.settleArrivals()).toEqual({ placed: 1, unknown: 2 }) // M과 Z는 스캔한 책의 범위 밖이라 목록에만 반영한다
  expect((await db.books.toArray()).filter((b) => b.source === 'new')).toEqual([])
  expect(await missing()).toEqual([]) // 스캔하지 않은 구간의 책을 분실로 보이게 하지 않는다
  expect((await db.cells.toArray()).map((c) => c.barcodes.join('')).join()).toBe('ABNCD')
  expect(['N', 'C'].map((b) => S().judgement.verdicts.get(b)!.kind)).toEqual(['ok', 'ok'])
  await app.undo() // 잘못 눌렀으면 칸 기록을 되돌리고 신착DB를 다시 더할 수 있다
  expect([...S().cells.values()].map((c) => c.barcodes.join('')).join('')).toBe('ABCD')
  expect(await app.importArrivals([book('N', 101)])).toBe(1)
  await app.settleArrivals()

  await app.importBooks(LIST) // 목록 설정을 다시 해도 원본 파일에는 N이 없다
  expect(S().books.has('N')).toBe(true)
  await app.importBooks([])
  expect(await db.books.count()).toBe(0)
})

it('반납 책을 스캔하면 스캔한 칸의 제자리에 들어가고, 그 책들의 자리만 휴대폰에 보낸다', async () => {
  await app.importBooks([...LIST, book('X', 300), book('Y', 301), book('Z', 302), book('Q', 900)])
  for (const b of ['A', 'C', 'D']) await app.scan(b)
  await app.nextCellAction()
  const first = S().roomId!
  await app.createRoom('2실')
  await app.startScan()
  for (const b of ['X', 'Z']) await app.scan(b)
  await app.nextCellAction()
  await app.selectRoom(first)
  expect(await missing()).toEqual(['B'])

  expect(await app.scanReturned('B')).toEqual({ barcode: 'B', fail: undefined })
  expect(await missing()).toEqual([])
  await app.scanReturned('Y') // 다른 자료실에 꽂을 책
  await app.scanReturned('C') // 스캔한 뒤에 대출됐던 책은 기록을 그대로 두고 자리만 알려 준다
  await app.scanReturned('B')
  expect((await app.scanReturned('Q')).fail).toContain('들어갈 자리가 없어요') // 스캔한 구간 밖
  expect((await app.scanReturned('없음')).fail).toContain('도서 목록에 없는')
  const cells = async () => (await app.loadRooms()).map((r) => r.cells.map((c) => c.barcodes.join('')).join(''))
  expect(await cells()).toEqual(['ABCD', 'XYZ'])
  expect(S().returned).toEqual(['B', 'Y', 'C'])

  const sent = await app.locationDb(S().returned, true)
  expect(sent.returned).toBe(true)
  const at = (b: string) => { const { loc, room } = locateIn(sent.rooms.map((r) => indexRoom(sent, r.id)!), b); return loc.kind === 'none' ? '없음' : `${room.name} ${loc.left}-${loc.right}` }
  expect(['B', 'C', 'Y'].map(at)).toEqual(['1실 A-D', '1실 A-D', '2실 X-Z']) // 같이 반납된 책은 기준으로 삼지 않는다

  await app.undo() // 다른 자료실에 넣은 책부터 하나씩 되돌린다
  await app.undo()
  expect(await cells()).toEqual(['ACD', 'XZ'])
  await app.init() // 새로고침해도 목록이 남는다
  expect(S().returned).toEqual(['B', 'Y', 'C'])
  await app.clearReturned()
  expect((await db.kv.get('returned'))!.value).toEqual([])
})

it('잘못된 자리에서 스캔된 책이 반납되면 예전 기록에서 빼고 모든 자료실에서 찾은 제자리에 넣는다', async () => {
  await app.importBooks([...LIST, book('E', 104), book('F', 105), book('X', 300), book('Y', 301), book('Z', 302), book('Q', 900)])
  for (const b of ['A', 'C', 'D', 'B']) await app.scan(b) // B는 같은 칸에서 순서만 틀렸다
  await app.nextCellAction()
  await app.scan('F')
  await app.nextCellAction()
  const first = S().roomId!
  await app.createRoom('2실')
  await app.startScan()
  for (const b of ['X', 'Y', 'E', 'Q', 'Z']) await app.scan(b) // E는 1실 책이고, Q는 들어갈 자리를 모른다
  await app.nextCellAction()
  const second = S().roomId!
  const cells = async () => (await app.loadRooms()).map((r) => r.cells.map((c) => c.barcodes.join('')).join('|'))
  const moves = async () => (await app.loadRooms()).flatMap((d) => [...buildReport(d, S().books, S().settings).moves.values()].flat().map((m) => m.barcode)).join('')
  const at = async (b: string) => { const sent = await app.locationDb(S().returned, true); const { loc, room } = locateIn(sent.rooms.map((r) => indexRoom(sent, r.id)!), b); return loc.kind === 'none' ? '없음' : `${room.name} ${loc.left}` }
  const start = await cells()
  expect(start).toEqual(['ACDB|F', 'XYEQZ'])

  for (const room of [second, first]) { // 어느 자료실을 보고 있어도 결과가 같다
    await app.selectRoom(room)
    expect((await app.scanReturned('E')).fail).toBeUndefined()
    expect(await cells()).toEqual(['ACDEB|F', 'XYQZ'])
    expect(await at('E')).toBe('1실 D') // 휴대폰에도 맞는 자료실을 보낸다
    expect((await db.cells.toArray()).find((c) => c.roomId === second)!.fixed).toEqual([{ barcode: 'E', kind: 'otherCell', after: 'D', targetCellId: undefined }])
    await app.undo()
    expect(await cells()).toEqual(start)
    expect(S().returned).toEqual([]) // 되돌리면 목록에서도 빠져 틀린 자리를 안내하지 않는다
  }

  await app.scanReturned('E')
  await app.scanReturned('B')
  expect(await cells()).toEqual(['ABCDE|F', 'XYQZ'])
  expect((await app.scanReturned('Q')).fail).toContain('들어갈 자리가 없어요')
  expect(await cells()).toEqual(['ABCDE|F', 'XYQZ']) // 자리를 못 찾으면 예전 기록을 그대로 둔다
  expect(S().returned).toEqual(['E', 'B'])
  await app.scanReturned('B') // 다시 스캔해도 두 번 들어가지 않는다
  await app.clearReturned()
  expect(await cells()).toEqual(['ABCDE|F', 'XYQZ'])
  expect(await moves()).toBe('Q') // 제자리에 꽂은 책은 옮길 책에 남지 않는다
})

it('반영한 신착 책은 그 책과 옆 책만 담아 휴대폰에 보낸다', async () => {
  for (const b of ['A', 'B', 'C', 'D']) await app.scan(b)
  await app.nextCellAction()
  expect(await app.settledBooks()).toEqual([])
  await app.importArrivals([book('N', 101.2), book('M', 101.1), book('Z', 900)])
  await app.settleArrivals()
  const todo = await app.settledBooks()
  expect(todo).toEqual(['M', 'N', 'Z'])

  const small = await app.locationDb(todo)
  expect(small.todo).toEqual(['M', 'N', 'Z'])
  expect(Object.keys(small.books).sort()).toEqual(['B', 'C', 'M', 'N', 'Z'])
  const guide = indexRoom(small, S().roomId!)!
  expect(locate(guide, 'M')).toMatchObject({ kind: 'found', left: 'B', right: 'C' }) // 아직 안 꽂은 N 옆이라고 하지 않는다
  expect(locate(guide, 'N')).toMatchObject({ kind: 'found', left: 'B', right: 'C' }) // M을 먼저 꽂았는지 알 수 없다
  expect(locate(guide, 'Z')).toEqual({ kind: 'none', barcode: 'Z' }) // 스캔한 범위 밖이라 안내하지 않지만 휴대폰에서 스캔은 된다
  expect((await app.locationDb()).todo).toBeUndefined()
  // 신착 책 꽂기 화면도 휴대폰과 같은 자리를 알려 준다
  const spot = '1번 서가 / 앞면 / 1칸 / 1단\nB - 101 ㄱ1\n다음에 꽂아 주세요.'
  expect(await app.settledSpots()).toEqual([{ barcode: 'M', waiting: false, spot }, { barcode: 'N', waiting: false, spot }, { barcode: 'Z', waiting: true }])

  await app.undo() // 칸 기록만 되돌려도 꽂을 자리는 안내한다
  expect(locate(indexRoom(await app.locationDb(await app.settledBooks()), S().roomId!)!, 'M')).toMatchObject({ kind: 'insert', left: 'B', right: 'C' })
  await app.importArrivals([book('N', 101.2)]) // 신착DB로 다시 더하면 반영하기 전으로 돌아간다
  expect(await app.settledBooks()).toEqual(['M', 'Z'])
})

it('반영할 때 자리를 모르던 신착 책은 그 구간을 스캔한 뒤 다시 찾아 넣는다', async () => {
  await app.importBooks([...LIST, book('E', 200), book('F', 202)])
  for (const b of ['A', 'B', 'C', 'D']) await app.scan(b)
  await app.nextCellAction()
  await app.importArrivals([book('N', 201), book('P', 203), book('Z', 900)])
  expect(await app.settleArrivals()).toEqual({ placed: 0, unknown: 3 })
  expect(await app.settleArrivals()).toEqual({ placed: 0, unknown: 3 }) // 더 스캔한 곳이 없으면 그대로다
  for (const b of ['E', 'F', 'P']) await app.scan(b) // P는 먼저 꽂고 스캔했다
  expect(await app.settleArrivals()).toEqual({ placed: 1, unknown: 1 })
  const cells = async () => (await db.cells.toArray()).map((c) => c.barcodes.join('')).join()
  expect(await cells()).toBe('ABCD,ENFP')
  expect(S().judgement.verdicts.get('N')).toEqual({ kind: 'ok' })
  expect(await app.settleArrivals()).toEqual({ placed: 0, unknown: 1 }) // 다시 눌러도 두 번 들어가지 않는다
  await app.undo()
  expect(await cells()).toBe('ABCD,EFP')
})

it('신착 책을 전체 삭제하면 도서 목록과 모든 자료실의 칸 기록에서 빠지고 불러오기 전으로 돌아간다', async () => {
  const cells = async () => (await db.cells.toArray()).map((c) => c.barcodes.join('')).sort().join()
  await app.importBooks([...LIST, book('X', 300), book('Y', 302)])
  for (const b of ['A', 'B', 'D']) await app.scan(b) // C는 목록에 있지만 아직 스캔하지 않았다
  await app.nextCellAction()
  await app.createRoom('2실')
  await app.startScan()
  for (const b of ['X', 'Y']) await app.scan(b)
  await app.nextCellAction()
  const arrivals = [book('C', 102), book('N', 101.5), book('P', 301), book('Z', 900)]
  await app.importArrivals(arrivals)
  expect(await app.settleArrivals()).toEqual({ placed: 3, unknown: 1 })
  expect(await cells()).toBe('ABNCD,XPY')
  // 지금 고른 자료실의 책에도 자료실 이름을 붙인다
  expect((await app.settledSpots()).map((x) => x.spot?.split(' / ')[0])).toEqual(['1실', '1실', '2실', undefined])

  await app.clearArrivals()
  expect(listed()).toBe('ABCDXY') // 목록 파일에 있던 C는 남는다
  expect(await cells()).toBe('ABD,XY')
  expect([...S().cells.values()].map((c) => c.barcodes.join('')).join('')).toBe('XY')
  expect(await app.settledBooks()).toEqual([])
  await app.undo() // 지운 책이 되돌리기로 칸에 다시 들어오지 않는다
  expect(await cells()).toBe('ABD,XY')
  expect(await app.importArrivals(arrivals)).toBe(4) // 다시 불러올 수 있다
})

it('신착 책을 꽂고 그 칸에서 스캔하면 꽂은 책이 되고, 칸 기록에서 빠지면 다시 꽂을 책이 된다', async () => {
  const state = async () => (await app.settledSpots()).map((x) => x.barcode + (x.shelved ? '꽂음' : x.waiting ? '모름' : '')).join()
  for (const b of ['A', 'B', 'C']) await app.scan(b)
  await app.importArrivals([book('N', 101.5), book('P', 102.5), book('Z', 900)])
  await app.settleArrivals()
  expect(await state()).toBe('N,P모름,Z모름')

  await app.scan('N') // 자리를 찾을 때 칸 기록에 이미 들어갔지만 중복으로 보지 않는다
  expect(S().result?.kind).toBe('ok')
  expect([...S().cells.values()][0].barcodes.join('')).toBe('ABNC')
  await app.scan('P') // 자리를 모르던 책을 새로고침 전에 꽂고 스캔해도 빠진다
  expect(await state()).toBe('N꽂음,P꽂음,Z모름')
  await app.scan('N')
  expect(S().result?.kind).toBe('duplicate') // 두 번째부터는 중복이다

  await app.removeFromCell(2)
  expect(await state()).toBe('N모름,P꽂음,Z모름')
  await app.settleArrivals()
  expect(await state()).toBe('N,P꽂음,Z모름')
  expect(await app.shelve('N', 'P', 'A')).toBe(true) // 일괄 완료. 신착 책이 아닌 A는 적지 않는다
  expect(await state()).toBe('N꽂음,P꽂음,Z모름')
  expect(await app.shelve('N', 'P', 'A')).toBe(false)
  await app.clearArrivals()
  expect(await state()).toBe('')
})

it('자료실 색깔은 만들 때와 수정할 때 저장되고, 이름을 비우면 바꾸지 않는다', async () => {
  await app.createRoom('2실', '#12a3a0')
  const saved = async () => (await db.rooms.get(S().roomId!))!
  expect((await saved()).color).toBe('#12a3a0')
  await app.editRoom(S().roomId!, ' 3실 ', '#ea7f35')
  expect(await saved()).toMatchObject({ name: '3실', color: '#ea7f35' })
  expect(app.currentRoom(S())).toEqual(await saved())
  await app.editRoom(S().roomId!, ' ', '#4aa84f')
  expect((await saved()).color).toBe('#ea7f35')
})

it('꽂을 책은 전체 삭제할 때까지 모이고, 예전에 덮어써 사라진 기록은 같은 신착DB를 다시 더하면 되살아난다', async () => {
  fakeFolder()
  const [n, m, z] = [book('N', 101.2), book('M', 101.1), book('Z', 900)]
  const file = { name: '신착.xlsx', size: 1, lastModified: 1 } as File
  const add = async (...list: Book[]) => app.importArrivals(list, await app.rememberArrivalsFile(file))
  const sent = async () => (await app.settledBooks()).join('')
  for (const b of ['A', 'B', 'C', 'D']) await app.scan(b)
  await app.nextCellAction()
  await add(n)
  await app.settleArrivals()
  await add(m, z)
  await app.settleArrivals()
  expect(await sent()).toBe('MNZ') // 두 번째 반영이 N을 밀어내지 않는다
  await add(z)
  await app.settleArrivals()
  expect(await sent()).toBe('MNZ') // 자리를 아는 책이 없는 묶음을 반영해도 그대로다

  await add(book('K', 102.5))
  await app.settleArrivals()
  expect(await sent()).toBe('MNKZ')

  await db.kv.put({ key: 'settled', value: ['Z'] }) // 예전 버전이 덮어쓴 기록
  expect(await sent()).toBe('Z')
  await app.importArrivals([n, m, z]) // 처음 더하는 파일이면 칸에 있는 책은 스캔한 책이라 담지 않는다
  await app.settleArrivals()
  expect(await sent()).toBe('Z')
  await add(n, m, z)
  await app.settleArrivals()
  expect(await sent()).toBe('MNZ')

  const first = S().roomId!
  await app.createRoom('2실')
  await app.mergeRooms([S().roomId!, first])
  expect(await sent()).toBe('MNZ') // 자료실을 합쳐도 따라온다
  await db.kv.put({ key: 'settled', value: [] }) // 예전 버전에서 비운 기록
  await add(n, m, z)
  await add(n, m, z)
  expect(await sent()).toBe('') // 칸에 넣은 책은 비운 뒤에 신착DB를 다시 더해도 돌아오지 않는다
})

it('스캔하지 않은 구간의 신착 책도 반영해 휴대폰에 보내고, 그 구간을 스캔하면 자리를 안내한다', async () => {
  const at = (row: number, col: number) => app.gotoCell({ ...S().current!, row, col })
  const waiting = () => [...S().books.values()].flatMap((b) => (b.source === 'new' ? b.barcode : []))
  const arrivals = [book('N', 101.5), book('M', 99), book('Z', 900)]
  await app.scan('B')
  await at(1, 2)
  await app.scan('C')
  await at(2, 1)
  await app.importArrivals(arrivals)
  // N은 앞뒤 책 사이에 스캔하지 않은 칸이 있고, M과 Z는 스캔한 책의 범위 밖이다
  expect(await app.settleArrivals()).toEqual({ placed: 0, unknown: 3 })
  expect(waiting()).toEqual([])
  const kinds = async () => {
    const guide = indexRoom(await app.locationDb(await app.settledBooks()), S().roomId!)!
    return ['M', 'N', 'Z'].map((b) => locate(guide, b).kind)
  }
  expect(await app.settledBooks()).toEqual(['M', 'N', 'Z'])
  expect(await kinds()).toEqual(['none', 'none', 'none']) // 자리를 어림하지 않고 직접 꽂게 한다

  await app.markEmpty()
  expect(await kinds()).toEqual(['none', 'insert', 'none']) // 다시 반영하지 않아도 안내한다
  expect(await app.importArrivals(arrivals)).toBe(3)
  expect(await app.settleArrivals()).toEqual({ placed: 1, unknown: 2 })
  expect([...S().cells.values()].map((c) => c.barcodes.join('')).join('')).toBe('BNC')
  expect(waiting()).toEqual([])
  expect(await app.settledBooks()).toEqual(['M', 'N', 'Z'])
})

it('스캔하지 않은 구간의 신착 책은 옆 구간에 꽂을 책이 있어도 휴대폰에서 자리를 어림하지 않는다', async () => {
  await app.importBooks([...LIST, book('E', 104)])
  const at = (row: number, col: number) => app.gotoCell({ ...S().current!, row, col })
  for (const b of ['A', 'B']) await app.scan(b)
  await at(1, 2) // 2단은 건너뛴다
  await app.scan('C')
  await at(2, 2)
  for (const b of ['D', 'E']) await app.scan(b)
  await app.importArrivals([book('M', 100.5), book('N', 101.5), book('K', 103.5)])
  expect(await app.settleArrivals()).toEqual({ placed: 2, unknown: 1 })
  const guide = indexRoom(await app.locationDb(await app.settledBooks()), S().roomId!)!
  expect(['M', 'N', 'K'].map((b) => locate(guide, b).kind)).toEqual(['found', 'none', 'found'])
})

it('도서 목록에 이미 있는 책도 스캔되지 않았으면 신착 책으로 받아 반영한다', async () => {
  for (const b of ['A', 'B', 'D']) await app.scan(b)
  await app.nextCellAction()
  expect(await missing()).toEqual(['C'])
  expect(await app.importArrivals([book('A', 100), book('C', 999)])).toBe(1) // A는 이미 스캔했다
  expect(S().books.get('C')).toMatchObject({ source: 'new', callNumber: LIST[2].callNumber })
  expect(await missing()).toEqual([])
  await app.importBooks(LIST) // 새 목록에 들어 있어도 반영할 때까지 기다린다
  expect(await app.settleArrivals()).toEqual({ placed: 1, unknown: 0 })
  expect([...S().cells.values()].map((c) => c.barcodes.join('')).join('')).toBe('ABCD')
})

it('신착DB 파일은 더할 때마다 남아 결과 엑셀에서 찾아볼 수 있다', async () => {
  // Node 22는 File을 복제하면 이름을 잃어 배포 서버에서만 실패한다. 그래서 파일을 구분할 때 보는 값만 담는다
  const [list, one, two] = ['목록', '신착1', '신착2'].map((name) => ({ name, size: 1, lastModified: 1 }) as File)
  await app.rememberListFile(list)
  for (const f of [one, two, one]) await app.rememberArrivalsFile(f)
  await app.importBooks(LIST)
  expect((await app.listFiles()).map((f) => f.name)).toEqual(['목록', '신착1', '신착2'])
})

it('저장된 정렬 키가 예전 규칙이어도 켤 때 청구기호에서 다시 읽는다', async () => {
  vi.stubGlobal('sessionStorage', { getItem: () => null, removeItem: () => {} })
  await db.books.put({ ...book('A', 100), callNumber: '433 S628p3박 C2', key: { ...LIST[0].key, classNo: 1 } })
  await app.init()
  vi.unstubAllGlobals()
  expect(S().books.get('A')!.key).toMatchObject({ classNo: 433, author: { edition: 3 }, copy: 2 })
})

it('새 점검 전 백업은 뒤이은 자동 백업에 밀려 지워지지 않는다', async () => {
  const { files } = fakeFolder()
  await app.scan('A')
  await app.newInspection()
  vi.useFakeTimers({ toFake: ['Date'] })
  for (let i = 1; i <= 12; i++) {
    vi.setSystemTime(new Date(2030, 0, 1, 9, i))
    app.useApp.setState({ dirty: true })
    await app.autoBackup()
  }
  vi.useRealTimers()
  const names = [...files.keys()]
  expect(names.filter((n) => n.startsWith('shelf-backup-'))).toHaveLength(10)
  const kept = JSON.parse(files.get(names.find((n) => n.startsWith('shelf-inspection-'))!)!)
  expect(kept.cells[0].barcodes).toEqual(['A'])
  expect(kept.books).toHaveLength(4)
})

it('폴더 권한이 풀려 자동 백업을 못 하면 알리고, 다음에 다시 시도한다', async () => {
  const { files, dir } = fakeFolder()
  dir.permission = 'prompt'
  await app.scan('A')
  await app.autoBackup()
  expect(files.size).toBe(0)
  expect(toasts.at(-1)).toContain('자동 백업을 못 했어요')
  expect(S().dirty).toBe(true)
  dir.permission = 'granted'
  await app.autoBackup()
  expect(files.size).toBe(1)
  expect(S().dirty).toBe(false)
})
