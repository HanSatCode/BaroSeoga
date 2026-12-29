import 'fake-indexeddb/auto'
import { beforeEach, expect, it, vi } from 'vitest'

// 알림음과 화면 알림은 브라우저가 필요하다
vi.mock('../shared/feedback', () => ({ beep: () => {} }))
const toasts: string[] = []
vi.mock('../shared/ui', () => ({ toast: (m: string) => void toasts.push(m) }))

import { db } from '../db/schema'
import * as app from './store'
import type { Book } from '../core/types'
import { buildReport } from '../core/export/report'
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
  app.useApp.setState({ rooms: [], roomId: null, books: new Map(), shelves: [], cells: new Map(), current: null, dirty: false, busy: null })
  await app.saveSettings({ defaultShelfSize: { rows: 2, cols: 2 }, skipBottomRow: false })
  await app.createRoom('1실')
  await app.importBooks(LIST)
  await app.startScan()
})

it('두 자료실에 같은 목록을 넣고 하나를 지워도 다른 자료실 책은 그대로다', async () => {
  const first = S().roomId!
  await app.scan('A')
  await app.createRoom('2실')
  await app.importBooks(LIST)
  await app.deleteRoom(S().roomId!)
  expect(S().roomId).toBe(first)
  expect(listed()).toBe('ABCD')
  expect((await db.books.toArray()).map((b) => b.barcode).sort().join('')).toBe('ABCD')
  expect(S().judgement.verdicts.get('A')).toEqual({ kind: 'ok' })
  await app.importBooks([])
  expect(await db.books.count()).toBe(0)
})

it('자료실을 합치면 고른 순서대로 서가 번호가 붙고 스캔한 기록과 목록이 따라온다', async () => {
  const { files } = fakeFolder()
  const first = S().roomId!
  await app.scan('D')
  await app.createRoom('2실')
  const second = S().roomId!
  await app.importBooks([book('C', 102), book('E', 104)]) // C는 두 자료실 목록에 다 있다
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
  expect((await db.books.toArray()).map((b) => [b.barcode, b.roomIds])).toEqual(['A', 'B', 'C', 'D', 'E'].map((b) => [b, [second]]))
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

it('자료실을 합쳐도 결과 엑셀에 쓸 목록 원본은 남고, 새 목록을 불러오면 지운다', async () => {
  fakeFolder()
  const first = S().roomId!
  const file = (name: string) => ({ name, size: 1, lastModified: 1 }) as File // Node 22는 File을 복사하면 내용이 사라져 값만 흉내 낸다
  await app.rememberListFile(file('같은 목록.csv'))
  await app.createRoom('2실')
  await app.rememberListFile(file('같은 목록.csv'))
  await app.createRoom('3실')
  await app.rememberListFile(file('다른 목록.csv'))
  await app.mergeRooms(S().rooms.map((r) => r.id))
  const names = async () => (await app.listFiles(first)).map((f) => f.name)
  expect(await names()).toEqual(['같은 목록.csv', '다른 목록.csv'])
  expect(await app.lastListFile()).toBeUndefined() // 다시 적용할 목록으로는 쓰지 않는다
  await app.rememberListFile(file('새 목록.csv'))
  await app.importBooks([book('A', 100)])
  expect(await names()).toEqual(['새 목록.csv'])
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

it('설정이나 서가 크기가 바뀌어 지금 칸이 없어지면 쓸 수 있는 칸으로 옮긴다', async () => {
  const shelf = S().shelves[0]
  await app.gotoCell({ shelfId: shelf.id, face: 'A', row: 2, col: 1 })
  await app.saveSettings({ skipBottomRow: true })
  expect(S().current).toMatchObject({ face: 'A', row: 1, col: 2 })
  await app.scan('A')
  expect(S().judgement.verdicts.get('A')).toEqual({ kind: 'ok' })
  await app.gotoCell({ shelfId: shelf.id, face: 'B', row: 1, col: 2 })
  await app.updateShelf({ ...shelf, cols: 1 })
  expect(S().current).toMatchObject({ face: 'A', row: 1, col: 1 })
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
