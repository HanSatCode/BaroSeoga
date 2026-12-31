import { create } from 'zustand'
import { db, kvGet, kvSet, LIST_FILE, MERGED_FILES, uid } from '../db/schema'
import { inspectionName, writeBackup } from '../db/backup'
import { DEFAULT_SETTINGS, type Adjustment, type Book, type Cell, type CellRef, type Face, type Room, type Settings, type Shelf } from '../core/types'
import { compare, fillPubYears } from '../core/callnumber/compare'
import { joinCallNumber, parseCallNumber } from '../core/callnumber/parse'
import { cellId, chainCells, describeCell, hasRecord, makeSeq, nextCell, parseCellId, planMove, usableCell, faceName, rowwiseCell } from '../core/layout/traverse'
import { addArrivals, dropArrivals, mergeArrivals, replaceList, type RoomData } from '../core/export/report'
import { buildLocationDb, shelvingDb, type LocationDb } from '../core/export/locationDb'
import { indexRoom, locateIn } from '../core/guide/locate'
import { placeArrivals } from '../core/judge/arrivals'
import { judgeRoom, type Judgement } from '../core/judge/neighbors'
import { diffById } from '../core/diff'
import { applyMove, cellMoves, type Move } from '../core/judge/cell'
import { bookName, moveText, placeName, spotLines } from '../core/judge/text'
import { hangul2eng, hasHangul, normalize } from '../core/input/hangul2eng'
import { download, today } from '../shared/download'
import { beep, type Sound, type Tone } from '../shared/feedback'
import { toast } from '../shared/ui'

export type Page = 'start' | 'scan' | 'results' | 'returns' | 'arrivals'
export type ResultKind = Exclude<Tone, 'shifted'> | 'free' | 'info' | 'error' // shifted는 소리만 있고 화면 판정은 없다

export interface ScanResult {
  id: number
  kind: ResultKind
  label: string // 정상, 순서 틀림 … (색만으로 구분하지 않도록 글자도 함께, 설계 7장)
  title: string
  code?: string
  message: string
  near?: string // 옮길 자리를 알려 줄 때 기준이 되는 책의 바코드
  at?: string // 중복 스캔: 이미 스캔된 칸 id. 그 칸으로 가는 버튼을 보여 준다
}

interface State {
  ready: boolean
  otherTab: boolean // 다른 탭에서 이미 열려 있어 기다리는 중
  page: Page
  settings: Settings
  rooms: Room[]
  roomId: string | null
  books: Map<string, Book>
  shelves: Shelf[]
  cells: Map<string, Cell>
  current: CellRef | null
  judgement: Judgement
  result: ScanResult | null
  pendingUnknown: string | null // 추가 창을 띄울 미등록 바코드
  focusBook: string | null // 결과 확인하기에서 누른 책. 스캔 화면을 열 때 책 배치에서 보여 준다
  returned: string[] // 반납 책 꽂기에서 스캔한 책. 비울 때까지 모인다
  busy: string | null // 목록 읽기·저장처럼 끊기면 안 되는 작업. 그동안 다른 조작을 막는다
  dirty: boolean // 마지막 백업 이후 바뀐 것이 있는지
  persisted: boolean | null
}

const EMPTY_J: Judgement = { verdicts: new Map(), ranges: new Map() }
let resultSeq = 0

export const useApp = create<State>(() => ({
  ready: false,
  otherTab: false,
  page: 'start',
  settings: DEFAULT_SETTINGS,
  rooms: [],
  roomId: null,
  books: new Map(),
  shelves: [],
  cells: new Map(),
  current: null,
  judgement: EMPTY_J,
  result: null,
  pendingUnknown: null,
  focusBook: null,
  returned: [],
  busy: null,
  dirty: false,
  persisted: null,
}))

const get = useApp.getState
const set = useApp.setState

// ───── 파생 값 ─────

function orderedCells(s: Pick<State, 'cells' | 'shelves'>) {
  const seq = makeSeq(s.shelves)
  return [...s.cells.values()]
    .map((c) => ({ ...c, seq: seq(c) }))
    .filter((c): c is Cell & { seq: number } => c.seq !== null)
    .sort((a, b) => a.seq - b.seq)
}

function rejudge() {
  const s = get()
  // 설정이나 서가 크기가 바뀌어 지금 칸이 없어졌을 수 있다
  set({ current: s.current && usableCell(s.current, s.shelves), judgement: judgeRoom(orderedCells(s), s.books, compare) })
}

const currentCell = (): Cell | undefined => {
  const { current, cells } = get()
  return current ? cells.get(cellId(current)) : undefined
}

function blankCell(ref: CellRef): Cell {
  return { ...ref, id: cellId(ref), roomId: get().roomId!, status: 'scanning', excludeSort: false, barcodes: [], updatedAt: Date.now() }
}

// 저장이 끝난 뒤에만 화면에 반영한다. 저장 안 된 결과를 보여주면 새로고침 뒤 기록이 사라져 혼란스럽다 (설계 8.1).
async function saveCells(...given: Cell[]) {
  // '빈 칸'으로 표시한 칸에 책을 옮기면 더는 빈 칸이 아니다
  const list = given.map((c): Cell => (c.status === 'empty' && c.barcodes.length ? { ...c, status: 'done' } : c))
  try {
    await db.cells.bulkPut(list)
  } catch (e) {
    showResult({ kind: 'error', label: '저장 실패', title: '브라우저 저장소에 쓰지 못했어요', message: '이 스캔은 반영되지 않았어요. 저장 공간을 확인하고 다시 스캔해 주세요.' })
    throw e
  }
  const cells = new Map(get().cells)
  for (const c of list) cells.set(c.id, c)
  set({ cells, dirty: true })
  rejudge()
}

function showResult(r: Omit<ScanResult, 'id'>, tone?: Sound) {
  set({ result: { ...r, id: ++resultSeq } })
  if (tone) beep(tone, get().settings.volume)
}

// ───── 되돌리기 ─────
interface Undo extends Pick<State, 'shelves' | 'cells' | 'current'> {
  label: string
  title?: string // 책을 다룬 동작이면 그 책
  addAdj?: Adjustment[] // 되돌릴 때 다시 넣을 경계 조정 기록
  delAdj?: string[] // 되돌릴 때 지울 경계 조정 기록
  away?: { put: Cell[]; del: string[] } // 되돌릴 때 다른 자료실에 다시 넣고 지울 칸
  unreturn?: string // 되돌릴 때 반납 목록에서 뺄 책. 예전 칸으로 돌아가면 틀린 자리를 안내하게 된다
}
// 새로고침하거나 자료실을 바꾸면 비운다. shortcut: 최근 50번까지만, 더 멀리 되돌려야 하면 늘린다
let undos: Undo[] = []

// 동작이 저장된 뒤에 부른다. before는 동작 전 상태(get()).
// 되돌리기는 서가·칸을 통째로 before로 맞추므로, 서가나 칸을 바꾸는 동작은 빠짐없이 남겨야 한다.
function remember(label: string, { shelves, cells, current }: State, more?: Partial<Undo>) {
  undos = [...undos, { label, shelves, cells, current, ...more }].slice(-50)
}

// Ctrl+Z: 스캔·칸 이동·책 옮기기·서가 삭제 등 마지막 동작을 하나씩 되돌린다
export async function undo() {
  const u = undos.at(-1)
  if (!u) return toast('되돌릴 동작이 없어요')
  const s = get()
  const cells = diffById(s.cells.values(), u.cells.values())
  const shelves = diffById(s.shelves, u.shelves)
  try {
    await db.transaction('rw', db.shelves, db.cells, db.adjustments, async () => {
      await db.shelves.bulkDelete(shelves.del)
      await db.shelves.bulkPut(shelves.put)
      await db.cells.bulkDelete([...cells.del, ...(u.away?.del ?? [])])
      await db.cells.bulkPut([...cells.put, ...(u.away?.put ?? [])])
      await db.adjustments.bulkDelete(u.delAdj ?? [])
      await db.adjustments.bulkPut(u.addAdj ?? [])
    })
  } catch {
    return toast('되돌리지 못했어요. 저장 공간을 확인해 주세요', 'bad')
  }
  undos = undos.slice(0, -1)
  if (u.unreturn) await saveReturned(s.returned.filter((b) => b !== u.unreturn))
  set({ shelves: u.shelves, cells: u.cells, current: u.current, dirty: true })
  rejudge()
  await savePosition()
  const { current } = get()
  const at = current ? describeCell(current, u.shelves) : ''
  showResult({ kind: 'info', label: `${u.label} 되돌리기`, title: u.title ?? at, message: u.title ? at : '' }, 'undo')
}

async function savePosition() {
  const { roomId, current } = get()
  if (roomId && current) await kvSet('lastPosition', { roomId, cellId: cellId(current) })
}

// ───── 시작 ─────
export const RESUME_PAGE = 'resumePage'

const TAB_LOCK = `${db.name}-tab` // 저장소가 다르니 연습용과 실제는 같이 열 수 있다
// 탭마다 기록을 따로 들고 있어 둘을 같이 쓰면 서로 덮어쓴다. 먼저 연 탭이 닫힐 때까지 기다린다
export const onlyTab = () =>
  new Promise<void>((resolve) => {
    if (!navigator.locks) return resolve()
    const hold = () => {
      set({ otherTab: false })
      resolve()
      return new Promise<void>(() => {}) // 탭이 닫힐 때까지 놓지 않는다
    }
    void navigator.locks.request(TAB_LOCK, { ifAvailable: true }, (lock) => {
      if (lock) return hold()
      set({ otherTab: true })
      void navigator.locks.request(TAB_LOCK, hold)
    })
  })

export async function init() {
  await uniteRooms()
  const [settings, rooms, books, last, returned] = await Promise.all([
    kvGet<Settings>('settings'),
    db.rooms.toArray(),
    db.books.toArray(),
    kvGet<{ roomId: string; cellId: string }>('lastPosition'),
    kvGet<string[]>(RETURNED),
  ])
  set({
    settings: { ...DEFAULT_SETTINGS, ...settings },
    rooms: rooms.sort((a, b) => a.createdAt - b.createdAt),
    // 저장된 정렬 키는 예전 규칙으로 만든 것일 수 있어 청구기호에서 다시 읽는다. 백업 복원도 새로고침하며 여기를 지난다
    books: fillPubYears(new Map(books.map((b) => [b.barcode, { ...b, key: parseCallNumber(b.callNumber) ?? b.key }]))),
    returned: returned ?? [],
  })
  if (last && rooms.some((r) => r.id === last.roomId)) await selectRoom(last.roomId, last.cellId)
  else if (rooms[0]) await selectRoom(rooms[0].id)
  // 자동 업데이트로 새로 열렸으면 보던 화면으로 돌아간다
  const resume = sessionStorage.getItem(RESUME_PAGE) as Page | null
  sessionStorage.removeItem(RESUME_PAGE)
  const back = resume === 'results' || resume === 'returns' || resume === 'arrivals' || (resume === 'scan' && get().shelves.length > 0)
  set({ ready: true, ...(back && { page: resume }) }) // 자료실까지 고른 뒤에 화면을 연다. 먼저 열면 빈 화면이 잠깐 보인다
  // 저장 공간이 부족해도 지워지지 않게 (FR-803)
  const persisted = navigator.storage?.persist ? await navigator.storage.persist().catch(() => false) : false
  set({ persisted })
}

export const setPage = (page: Page) => set({ page, focusBook: null })

export async function saveSettings(patch: Partial<Settings>) {
  const settings = { ...get().settings, ...patch }
  await kvSet('settings', settings)
  set({ settings })
  rejudge()
}

// ───── 자료실 ─────
export async function createRoom(name: string, color?: string) {
  const room: Room = { id: uid(), name: name.trim(), type: 'domestic', createdAt: Date.now(), ...(color && { color }) } // type은 고르지 않는다. 예전 데이터·위치 DB 형식 때문에 값만 남긴다
  await db.rooms.add(room)
  await db.inspections.add({ id: uid(), roomId: room.id, startedAt: Date.now() })
  set({ rooms: [...get().rooms, room] })
  await selectRoom(room.id)
}

export async function selectRoom(roomId: string, lastCellId?: string) {
  const [shelves, cells] = await Promise.all([db.shelves.where('roomId').equals(roomId).toArray(), db.cells.where('roomId').equals(roomId).toArray()])
  shelves.sort((a, b) => a.no - b.no)
  // 마지막 위치가 없으면(복원 직후·다른 기기) 가장 최근에 스캔한 칸에서 이어간다
  const latest = cells.filter((c) => shelves.some((s) => s.id === c.shelfId)).reduce<Cell | undefined>((a, c) => (!a || c.updatedAt > a.updatedAt ? c : a), undefined)
  const current = lastCellId && shelves.some((s) => lastCellId.startsWith(s.id + ':')) ? parseCellId(lastCellId) : latest ? parseCellId(latest.id) : shelves[0] ? { shelfId: shelves[0].id, face: 'A' as const, row: 1, col: 1 } : null
  set({ roomId, shelves, cells: new Map(cells.map((c) => [c.id, c])), current, result: null })
  undos = []
  rejudge()
  await savePosition()
}

// 자료실 삭제: 그 자료실의 서가·칸·경계 조정·점검 기록을 지운다. 도서 목록은 모든 자료실이 같이 쓰므로 남긴다.
export async function editRoom(roomId: string, name: string, color: string) {
  const n = name.trim()
  if (!n) return
  await db.rooms.update(roomId, { name: n, color })
  set({ rooms: get().rooms.map((r) => (r.id === roomId ? { ...r, name: n, color } : r)) })
}

export async function deleteRoom(roomId: string) {
  await db.transaction('rw', [db.rooms, db.shelves, db.cells, db.adjustments, db.inspections], async () => {
    await db.rooms.delete(roomId)
    for (const t of [db.shelves, db.cells, db.adjustments, db.inspections] as const) await t.where('roomId').equals(roomId).delete()
  })
  const rooms = get().rooms.filter((r) => r.id !== roomId)
  set({ rooms })
  if (undos.some((u) => u.away)) undos = [] // 지운 자료실과 주고받은 칸은 되돌릴 수 없다
  if (get().roomId !== roomId) return
  if (rooms[0]) return selectRoom(rooms[0].id)
  set({ roomId: null, shelves: [], cells: new Map(), current: null, result: null })
  undos = []
  rejudge()
  await kvSet('lastPosition', null)
}

// 고른 자료실들을 첫 자료실 하나로 합친다. 서가를 고른 순서대로 잇고 1번부터 번호를 다시 붙인다. byCell이면 앞 자료실이 끝난 바로 다음 칸부터 잇는다. 되돌릴 수 없어 백업이 끝난 뒤에만 합친다.
export async function mergeRooms(ids: string[], byCell = false) {
  const [to, ...from] = ids
  if (!from.length) return
  const parts = await Promise.all(
    ids.map(async (id) => ({ shelves: (await db.shelves.where('roomId').equals(id).toArray()).sort((a, b) => a.no - b.no), cells: await db.cells.where('roomId').equals(id).toArray() })),
  )
  const merged = byCell
    ? chainCells(parts)
    : { shelves: parts.flatMap((p) => p.shelves).map((s, i) => ({ ...s, no: i + 1 })), cells: parts.flatMap((p) => p.cells), moveId: (id: string): string | undefined => id }
  // 한 자료실에서 책은 한 칸에만 있어야 한다. 어느 칸이 맞는지 앱은 알 수 없으니 합치지 않고 알린다
  const seen = new Set<string>()
  const twice = merged.cells.flatMap((c) => c.barcodes).filter((b) => seen.has(b) || !seen.add(b))
  if (twice.length) return toast(`두 번 스캔된 책이 ${twice.length}권 있어요 (${bookName(get().books, twice[0]) || twice[0]}). 한쪽 칸에서 뺀 뒤 합쳐 주세요`, 'bad')
  if (!(await backupNow(inspectionName()))) return
  const { rooms, current } = get()
  await db.transaction('rw', [db.rooms, db.shelves, db.cells, db.adjustments, db.inspections], async () => {
    for (const t of ['shelves', 'cells']) await db.table(t).where('roomId').anyOf(ids).delete()
    await db.shelves.bulkPut(merged.shelves.map((s) => ({ ...s, roomId: to })))
    await db.cells.bulkPut(merged.cells.map((c) => ({ ...c, roomId: to })))
    await db.adjustments.where('roomId').anyOf(ids).modify((a) => void Object.assign(a, { roomId: to, fromCellId: merged.moveId(a.fromCellId) ?? a.fromCellId, toCellId: merged.moveId(a.toCellId) ?? a.toCellId }))
    await db.inspections.where('roomId').anyOf(from).modify({ roomId: to })
    await db.rooms.bulkDelete(from)
  })
  // 판정이 끝난 뒤에 목록에서 뺀다. 같이 하면 화면이 멈춰 접히는 애니메이션이 보이지 않는다
  await selectRoom(to, current ? merged.moveId(cellId(current)) : undefined)
  set({ rooms: rooms.filter((r) => !from.includes(r.id)), dirty: true })
  toast(`자료실 ${ids.length}개를 합쳤어요`, 'ok')
}

// 직접 추가한 책 삭제. 칸 기록은 남으므로 그 바코드는 "목록에 없음"으로 바뀐다.
export async function deleteManualBook(barcode: string) {
  await db.books.delete(barcode)
  const books = new Map(get().books)
  books.delete(barcode)
  set({ books, dirty: true })
  rejudge()
}

export const currentRoom = (s: State) => s.rooms.find((r) => r.id === s.roomId)

// ───── 도서 목록 ─────
// 목록을 바꿔도 칸 기록은 그대로 둔다(FR-106). 직접 추가한 책은 남기고, 새 목록에 같은 바코드가 있으면 새 목록을 쓴다(FR-110).
// 도서 목록은 하나뿐이고 모든 자료실이 같이 쓴다(FR-114).
const ARRIVAL_FILES = 'arrivalFiles'
const SETTLED = 'settled'
const SHELVED = 'shelved' // SETTLED 가운데 이미 꽂은 책
export const RETURNED = 'returned' // 반납 책 꽂기에서 스캔한 책

// 같은 파일은 하나만 남긴다
const onlyOnce = (files: File[]) => [...new Map(files.map((f) => [`${f.name}:${f.size}:${f.lastModified}`, f])).values()]

// 목록 원본과 신착DB 파일. 결과 엑셀에 저자명 같은 열을 채울 때 읽는다
export async function listFiles(): Promise<File[]> {
  const last = await kvGet<File>(LIST_FILE)
  const [merged, arrivals] = await Promise.all([MERGED_FILES, ARRIVAL_FILES].map((key) => kvGet<File[]>(key)))
  return onlyOnce([...(last ? [last] : []), ...(merged ?? []), ...(arrivals ?? [])])
}

// 예전에는 도서 목록이 자료실마다 따로라 파일도 자료실별로 두었다. 켤 때 하나로 모은다.
// 목록 파일이 여럿이면 하나만 다시 적용할 때 나머지 책이 빠지므로, 결과 엑셀에서 찾아볼 수만 있게 따로 둔다
async function uniteRooms() {
  const settled = await db.kv.where('key').startsWith(`${SETTLED}:`).toArray() // 꽂을 신착 책도 자료실별로 두었다
  if (settled.length)
    await db.transaction('rw', db.kv, async () => {
      await kvSet(SETTLED, [...new Set([...((await kvGet<string[]>(SETTLED)) ?? []), ...settled.flatMap((x) => x.value as string[])])])
      await db.kv.bulkDelete(settled.map((x) => x.key))
    })
  const old = await db.kv.where('key').startsWithAnyOf([LIST_FILE, MERGED_FILES, ARRIVAL_FILES].map((k) => `${k}:`)).toArray()
  if (!old.length) return
  const [lists, merged, arrivals] = [LIST_FILE, MERGED_FILES, ARRIVAL_FILES].map((k) => onlyOnce(old.filter((x) => x.key.startsWith(`${k}:`)).flatMap((x) => x.value as File | File[])))
  await db.transaction('rw', db.kv, async () => {
    if (lists.length === 1 && !merged.length) await kvSet(LIST_FILE, lists[0])
    else await kvSet(MERGED_FILES, onlyOnce([...lists, ...merged]))
    await kvSet(ARRIVAL_FILES, arrivals)
    await db.kv.bulkDelete(old.map((x) => x.key))
  })
}

// 마지막으로 적용한 목록 원본 파일. 새로고침 뒤에도 열 맞추기·거르기를 다시 할 수 있게 둔다
export const lastListFile = () => kvGet<File>(LIST_FILE)

// 적용하는 목록 원본을 남긴다
export const rememberListFile = (file: File) => kvSet(LIST_FILE, file)

// 신착DB는 여러 번 더하므로 파일을 모두 남긴다. 도서 목록에 반영한 뒤에도 결과 엑셀을 만들 때 이 파일에서 찾는다
// 전에 더한 적이 있는 파일이면 true를 돌려준다
export async function rememberArrivalsFile(file: File) {
  const old = (await kvGet<File[]>(ARRIVAL_FILES)) ?? []
  const files = onlyOnce([...old, file])
  await kvSet(ARRIVAL_FILES, files)
  return files.length === old.length
}

// 지금 책과 달라진 것만 저장소에 쓴다. 트랜잭션 안에서 부른다
async function saveBooks(next: Map<string, Book>) {
  const now = get().books
  await db.books.bulkDelete([...now.keys()].filter((k) => !next.has(k)))
  await db.books.bulkPut([...next.values()].filter((b) => now.get(b.barcode) !== b))
}

// 모든 자료실에서 스캔한 바코드
const scannedBarcodes = async () => new Set((await db.cells.toArray()).flatMap((c) => c.barcodes))

// 빈 목록이면(목록 지우기) 남긴 원본도 지운다
export async function importBooks(list: Book[]) {
  const books = fillPubYears(replaceList(get().books, list, await scannedBarcodes()))
  await db.transaction('rw', db.books, () => saveBooks(books))
  await db.kv.bulkDelete([MERGED_FILES, ...(list.length ? [] : [LIST_FILE])])
  set({ books, dirty: true })
  rejudge()
}

// 신착DB를 지금 목록에 더한다. 새로 신착 책이 된 권수를 돌려준다. again: 전에 더한 파일이다 (FR-113)
export async function importArrivals(list: Book[], again = false): Promise<number> {
  const { books: before } = get()
  const scanned = await scannedBarcodes()
  const books = fillPubYears(addArrivals(before, list, scanned))
  await db.transaction('rw', db.books, () => saveBooks(books))
  // 예전에는 반영할 때마다 꽂을 책 기록을 덮어써서 앞서 넣은 책이 빠졌다. 그렇게 사라진 기록은 칸에 이미 들어간 책으로 되살린다. 빈 기록([])은 사용자가 비운 것이라 그대로 둔다
  const saved = again ? await kvGet<string[]>(SETTLED) : []
  if (saved?.length !== 0 && !saved?.some((b) => scanned.has(b))) await kvSet(SETTLED, [...(saved ?? []), ...list.map((b) => b.barcode).filter((b) => scanned.has(b))])
  set({ books, dirty: true })
  rejudge()
  const count = (m: Map<string, Book>) => [...m.values()].filter((b) => b.source === 'new').length
  return count(books) - count(before)
}

// 스캔한 칸의 제자리에 책을 넣으면 바뀌는 칸을 구한다. 지금 자료실에서 자리를 못 찾은 책은 다른 자료실에서도 찾는다. rest는 끝내 자리를 못 찾은 책
// wrong: 잘못된 자리에서 스캔됐던 책 한 권의 자리를 다시 찾을 때, 그 책을 뺀 예전 칸. 자리를 찾으면 이 칸도 함께 바뀐다
async function findPlaces(before: State, waiting: Book[], wrong?: Cell) {
  let rest = waiting
  // 자리를 찾은 책을 칸에 넣고 rest에서 뺀다. 바뀐 칸을 돌려준다
  const place = (room: Pick<State, 'cells' | 'shelves'>, judgement?: Judgement) => {
    const now = wrong && room.cells.has(wrong.id) ? new Map(room.cells).set(wrong.id, wrong) : room.cells
    const ordered = orderedCells({ shelves: room.shelves, cells: now })
    const cells = [...placeArrivals(ordered, judgement ?? judgeRoom(ordered, before.books, compare), before.books, rest, compare)].map(([id, barcodes]): Cell => ({ ...now.get(id)!, barcodes, updatedAt: Date.now() }))
    const put = new Set(cells.flatMap((c) => c.barcodes))
    rest = rest.filter((b) => !put.has(b.barcode))
    return cells
  }
  const moved = place(before, before.judgement)
  const others = (await loadRooms()).filter((d) => d.room.id !== before.roomId)
  const away = others.flatMap((d) => place({ shelves: d.shelves, cells: new Map(d.cells.map((c) => [c.id, c])) }))
  const to = wrong && [...moved, ...away][0]
  if (to && to.id !== wrong.id) {
    // 누적 결과에는 실제로 꽂은 자리를 남긴다. 다른 자료실로 갔으면 칸은 비워 둔다
    const { barcode } = waiting[0]
    const move: Move = { barcode, kind: 'otherCell', after: to.barcodes[to.barcodes.indexOf(barcode) - 1], targetCellId: to.roomId === wrong.roomId ? to.id : undefined }
    ;(wrong.roomId === before.roomId ? moved : away).push({ ...wrong, fixed: wrong.fixed!.map((m) => (m.barcode === barcode ? move : m)) })
  }
  const ids = new Set(away.map((c) => c.id))
  const undoAway: Partial<Undo> = away.length ? { away: { put: others.flatMap((d) => d.cells.filter((c) => ids.has(c.id))), del: [] } } : {}
  return { moved, away, undoAway, rest }
}

// 신착 책을 모두 도서 목록에 반영하고 스캔한 칸의 제자리에 넣는다. 지금 자료실에서 자리를 못 찾은 책은 다른 자료실에서도 찾는다. 아직 스캔하지 않은 구간의 책은 목록에만 반영한다.
// 그 구간을 스캔한 뒤 다시 부르면 전에 자리를 몰랐던 책도 넣는다. 칸에 넣은 권수와 칸을 모르는 권수를 돌려준다 (FR-113)
export async function settleArrivals() {
  const [scanned, unsent, shelved] = await Promise.all([scannedBarcodes(), settledBooks(), kvGet<string[]>(SHELVED)]) // unsent: 앞서 반영했지만 아직 다 꽂았다고 하지 않은 책
  const before = get()
  const added = [...before.books.values()].filter((b) => b.source === 'new')
  const fresh = added.filter((b) => !scanned.has(b.barcode))
  const waiting = [...unsent.filter((b) => !scanned.has(b)).map((b) => before.books.get(b)!), ...fresh]
  const { moved, away, undoAway, rest } = await findPlaces(before, waiting)
  const found = moved.length + away.length > 0
  if (added.length || found) {
    const books = added.length ? mergeArrivals(before.books) : before.books
    await db.transaction('rw', db.books, db.cells, db.kv, async () => {
      await saveBooks(books)
      await db.cells.bulkPut([...moved, ...away])
      await kvSet(SETTLED, [...unsent, ...fresh.map((b) => b.barcode)])
      await kvSet(SHELVED, (shelved ?? []).filter((b) => scanned.has(b))) // 칸 기록에서 빠졌던 책은 다시 꽂아야 한다
    })
    set({ books, cells: new Map([...before.cells, ...moved.map((c) => [c.id, c] as const)]), dirty: true })
    if (found) remember('신착 책 넣기', before, undoAway)
    rejudge()
  }
  return { placed: waiting.length - rest.length, unknown: rest.length }
}

// 점검할 때 잘못된 자리에서 스캔된 책이면 그 책을 뺀 칸을 돌려준다. 찾은 오류는 칸에 남긴다. 두 자료실에서 스캔된 책은 어느 쪽이 맞는지 몰라 건드리지 않는다
async function liftWrong(barcode: string): Promise<Cell | undefined> {
  const { books } = get()
  const held = (await loadRooms()).flatMap((d) => d.cells.filter((c) => c.barcodes.includes(barcode)).map((cell) => ({ d, cell })))
  if (held.length !== 1) return
  const [{ d, cell }] = held
  const j = judgeRoom(orderedCells({ shelves: d.shelves, cells: new Map(d.cells.map((c) => [c.id, c])) }), books, compare)
  const move = cellMoves(cell, j, books, compare).find((m) => m.barcode === barcode)
  if (!move) return
  return { ...cell, barcodes: cell.barcodes.filter((b) => b !== barcode), fixed: [...(cell.fixed ?? []).filter((m) => m.barcode !== barcode), move], updatedAt: Date.now() }
}

// 반납된 책을 스캔하면 꽂을 책 목록에 담는다. 점검할 때 스캔하지 못한 책이면 스캔한 칸의 제자리에도 넣고, 잘못된 자리에서 스캔된 책이면 제자리로 옮겨 적는다. 담지 못하면 까닭을 돌려준다 (FR-510)
export async function scanReturned(raw: string): Promise<{ barcode: string; fail?: string }> {
  const before = get()
  const barcode = readBarcode(raw, before.books)
  const say = (tone: Tone, fail?: string) => {
    beep(tone, before.settings.volume)
    return { barcode, fail }
  }
  const book = before.books.get(barcode)
  if (!book) return say('unknown', `도서 목록에 없는 책이에요: ${barcode}`)
  const wrong = await liftWrong(barcode)
  const kept = !wrong && (await scannedBarcodes()).has(barcode) // 제자리에서 스캔한 뒤에 대출된 책은 칸 기록에 그대로 남아 있다
  if (kept && before.returned.includes(barcode)) return say('duplicate')
  const { moved, away, undoAway } = kept ? { moved: [], away: [], undoAway: {} } : await findPlaces(before, [book], wrong)
  if (!kept && !moved.length && !away.length) return say('misordered', `스캔한 구간에 들어갈 자리가 없어요: ${bookName(before.books, barcode)}`)
  const returned = [...before.returned.filter((b) => b !== barcode), barcode]
  await db.transaction('rw', db.cells, db.kv, async () => {
    await db.cells.bulkPut([...moved, ...away])
    await kvSet(RETURNED, returned)
  })
  set({ returned, cells: new Map([...before.cells, ...moved.map((c) => [c.id, c] as const)]), dirty: true })
  if (!kept) remember('반납 책 넣기', before, { title: bookName(before.books, barcode), ...undoAway, ...(wrong && { unreturn: barcode }) })
  rejudge()
  return say('ok')
}

async function saveReturned(returned: string[]) {
  await kvSet(RETURNED, returned)
  set({ returned })
}
export const clearReturned = () => saveReturned([])

// 반영한 신착 책을 청구기호 순으로 돌려준다. 자리를 모르는 책도 담아 비울 때까지 모아 둔다. 목록에서 지웠거나 신착DB로 다시 더한 책은 뺀다
export async function settledBooks(): Promise<string[]> {
  const saved = await kvGet<string[]>(SETTLED)
  const { books } = get()
  return (saved ?? []).filter((b) => books.get(b)?.source === 'list').sort((a, b) => compare(books.get(a)!.key, books.get(b)!.key))
}

// 꽂은 신착 책을 적는다. 그 칸에서 스캔하거나 일괄 완료를 누를 때 부른다. 이번에 처음 적은 책이 있으면 true (FR-716)
export async function shelve(...barcodes: string[]) {
  const [settled = [], shelved = []] = await Promise.all([kvGet<string[]>(SETTLED), kvGet<string[]>(SHELVED)])
  const [arrived, before] = [new Set(settled), new Set(shelved)]
  const fresh = barcodes.filter((b) => arrived.has(b) && !before.has(b))
  if (fresh.length) await kvSet(SHELVED, [...shelved, ...fresh])
  return fresh.length > 0
}

// 꽂을 신착 책과 그 자리. 휴대폰에 보내는 위치 DB에서 찾아 두 화면의 안내가 같다. spot이 없으면 직접 꽂아야 하는 책이고, waiting이면 아직 스캔 기록에 넣지 못한 책, shelved면 이미 꽂은 책이다 (FR-716)
export async function settledSpots(): Promise<{ barcode: string; spot?: string; waiting?: boolean; shelved?: boolean }[]> {
  const [scanned, todo, saved] = await Promise.all([scannedBarcodes(), settledBooks(), kvGet<string[]>(SHELVED)])
  if (!todo.length) return []
  const done = new Set(saved?.filter((b) => scanned.has(b)))
  const at = await locationDb(todo.filter((b) => !done.has(b)))
  const index = at.rooms.map((r) => indexRoom(at, r.id)!)
  const { books, rooms } = get()
  return todo.map((barcode) => {
    if (done.has(barcode)) return { barcode, shelved: true }
    const waiting = !scanned.has(barcode)
    if (!index.length) return { barcode, waiting }
    const { loc, room } = locateIn(index, barcode)
    if (loc.kind === 'none') return { barcode, waiting }
    const { cell, left, right } = loc
    const where = `${rooms.length > 1 ? `${room.name} / ` : ''}${placeName(cell)}`
    return { barcode, waiting, spot: spotLines(where, left ? '다음에' : right ? '앞에' : '', books, left ?? right) }
  })
}

// 신착DB로 더한 책을 도서 목록과 모든 자료실의 칸 기록에서 뺀다. 도서 목록 파일에도 있는 책은 목록에 남긴다. 되돌리기로 칸에 다시 들어오지 않게 되돌리기 기록도 비운다 (FR-113)
export async function clearArrivals() {
  const gone = new Set([...(await settledBooks()), ...[...get().books.values()].filter((b) => b.source === 'new').map((b) => b.barcode)])
  const books = dropArrivals(get().books, gone)
  const keep = (x: { barcode: string }) => !gone.has(x.barcode)
  const changed = (await db.cells.toArray())
    .filter((c) => c.barcodes.some((b) => gone.has(b)) || c.fixed?.some((m) => !keep(m)))
    .map((c): Cell => ({ ...c, barcodes: c.barcodes.filter((b) => !gone.has(b)), ...(c.fixed && { fixed: c.fixed.filter(keep) }), updatedAt: Date.now() }))
  await db.transaction('rw', db.books, db.cells, db.kv, async () => {
    await saveBooks(books)
    await db.cells.bulkPut(changed)
    await kvSet(SETTLED, [])
    await db.kv.delete(SHELVED)
    if (![...books.values()].some((b) => b.arrived)) await db.kv.delete(ARRIVAL_FILES)
  })
  const cells = new Map(get().cells)
  for (const c of changed) if (cells.has(c.id)) cells.set(c.id, c)
  undos = []
  set({ books, cells, result: null, dirty: true })
  rejudge()
}

export async function addManualBook(input: { barcode?: string; callNumber: string; title: string }) {
  const { books } = get()
  let barcode = normalize(input.barcode ?? '')
  if (!barcode) {
    // 바코드 없는 책은 실제 바코드와 겹치지 않게 TMP- 접두어 (FR-109). 지운 책의 번호가 칸 기록에 남아 있으면 그 번호도 피한다
    const scanned = await scannedBarcodes()
    const max = Math.max(0, ...[...books.keys(), ...scanned].filter((b) => b.startsWith('TMP-')).map((b) => Number(b.slice(4)) || 0))
    barcode = `TMP-${String(max + 1).padStart(4, '0')}`
  }
  const key = parseCallNumber(input.callNumber)
  if (!key) throw new Error('분류번호가 없는 청구기호예요')
  const book: Book = { barcode, callNumber: joinCallNumber(input.callNumber), title: input.title.trim(), key, source: 'manual', addedAt: Date.now() }
  await db.books.put(book)
  set({ books: fillPubYears(new Map(books).set(barcode, book)), dirty: true })
  rejudge()
  return book
}

// ───── 스캔 ─────
export async function startScan() {
  if (!get().roomId) return
  if (!get().shelves.length) await createShelf()
  set({ page: 'scan' })
}

async function createShelf(size: Pick<Shelf, 'rows' | 'cols'> & Partial<Shelf> = get().settings.defaultShelfSize) {
  const { shelves, roomId } = get()
  const shelf: Shelf = { id: uid(), roomId: roomId!, no: Math.max(0, ...shelves.map((s) => s.no)) + 1, rows: size.rows, cols: size.cols, faces: size.faces ?? 2 }
  await db.shelves.add(shelf)
  set({ shelves: [...shelves, shelf], current: { shelfId: shelf.id, face: 'A', row: 1, col: 1 } })
  rejudge()
  await savePosition()
  return shelf
}

export async function addShelf() {
  const before = get()
  await finishCell()
  const shelf = await createShelf()
  remember(`${shelf.no}번 서가 추가`, before)
}

// 서가 크기를 고쳐도 스캔한 칸은 지우지 않는다. 새 크기 밖 칸은 "위치 확인 필요"로 남는다 (FR-413).
export async function updateShelf(shelf: Shelf) {
  const before = get()
  if (before.shelves.some((s) => s.id !== shelf.id && s.no === shelf.no)) throw new Error(`${shelf.no}번 서가가 이미 있어요`)
  await db.shelves.put(shelf)
  remember(`${shelf.no}번 서가 고치기`, before)
  set({ shelves: get().shelves.map((s) => (s.id === shelf.id ? shelf : s)).sort((a, b) => a.no - b.no) })
  rejudge()
}

// 칸 기록을 통째로 다른 칸으로 옮긴다. moveId는 칸 id를 받아 그 기록이 갈 칸 id를 돌려주고, null이면 기록을 지운다. 바뀔 칸이 없으면 false를 돌려준다
// 다른 자료실과 주고받을 때는 그 자료실의 칸(away)과 각 서가가 속한 자료실(rooms)도 넘긴다
async function relocate(label: string, moveId: (id: string) => string | null, current: CellRef | null, away: Cell[] = [], rooms = new Map<string, string>()) {
  const before = get()
  const all = [...before.cells.values(), ...away]
  const target = (id: string) => moveId(id) ?? id
  const roomOf = (id: string) => rooms.get(parseCellId(id).shelfId)
  const apart = (a: string, b: string) => !!roomOf(a) && !!roomOf(b) && roomOf(a) !== roomOf(b)
  // 옮긴 책 기록과 경계 조정 기록에도 칸 id가 들어 있어 함께 바꾼다. 바뀌지 않은 칸은 같은 객체로 두어 다시 저장하지 않는다
  const cells = all.flatMap((c): Cell | [] => {
    const id = moveId(c.id)
    if (id === null) return []
    const goal = (to?: string) => (to && !apart(target(to), id) ? target(to) : undefined) // 두 칸이 다른 자료실로 갈라지면 책이 간 칸은 비워 둔다
    if (id === c.id && !c.fixed?.some((m) => goal(m.targetCellId) !== m.targetCellId)) return c
    return { ...c, ...parseCellId(id), id, roomId: roomOf(id) ?? c.roomId, ...(c.fixed && { fixed: c.fixed.map((m) => ({ ...m, targetCellId: goal(m.targetCellId) })) }) }
  })
  const { put, del } = diffById(all, cells)
  if (!put.length && !del.length) return false
  let adjusted: Adjustment[] = []
  await db.transaction('rw', db.cells, db.adjustments, async () => {
    adjusted = await db.adjustments.filter((a) => moveId(a.fromCellId) !== a.fromCellId || moveId(a.toCellId) !== a.toCellId).toArray()
    const lost = (a: Adjustment) => moveId(a.fromCellId) === null || moveId(a.toCellId) === null || apart(target(a.fromCellId), target(a.toCellId))
    await db.cells.bulkDelete(del)
    await db.cells.bulkPut(put)
    await db.adjustments.bulkDelete(adjusted.filter(lost).map((a) => a.id))
    await db.adjustments.bulkPut(adjusted.filter((a) => !lost(a)).map((a) => ({ ...a, roomId: roomOf(target(a.fromCellId)) ?? a.roomId, fromCellId: target(a.fromCellId), toCellId: target(a.toCellId) })))
  })
  const here = (c: Cell) => c.roomId === before.roomId
  remember(label, before, {
    addAdj: adjusted,
    ...(rooms.size > 0 && { away: diffById(cells.filter((c) => !here(c)), away) }),
  })
  set({ cells: new Map(cells.filter(here).map((c) => [c.id, c])), current, dirty: true })
  rejudge()
  await savePosition()
  return true
}

// 가로로 스캔한 면을 바로잡는다. 스캔한 순서는 그대로 두고 칸만 실제 자리로 옮긴다 (FR-415)
export async function fixRowScan(shelfId: string, face: Face) {
  const { shelves, current } = get()
  const shelf = shelves.find((s) => s.id === shelfId)
  if (!shelf) return
  const seq = makeSeq(shelves)
  const move = (r: CellRef): CellRef => (r.shelfId === shelfId && r.face === face && seq(r) !== null ? rowwiseCell(r, shelf) : r)
  if (!(await relocate('가로 스캔 바로잡기', (id) => cellId(move(parseCellId(id))), current && move(current)))) return toast('자리가 바뀔 칸이 없어요')
  showResult({ kind: 'info', label: '가로 스캔 바로잡기', title: `${shelf.no}번 서가 ${faceName(face)}`, message: '스캔한 순서대로 칸을 가로로 다시 놓았어요. Ctrl+Z로 되돌릴 수 있어요' })
}

// 다른 면·서가·자료실에 잘못 스캔한 칸들의 기록을 from[i] → to[i]로 옮긴다. from과 to는 저마다 한 자료실의 칸이어야 한다.
// 받는 칸에 있던 기록은 swap이면 내용을 옮겨 비게 된 칸으로 보내고, 아니면 지운다 (FR-416). 옮길 수 없으면 알리고 false를 돌려준다
export async function moveCells(from: CellRef[], to: CellRef[], swap: boolean) {
  const { shelves, current, roomId, rooms } = get()
  const at = (list: CellRef[]) => list.findIndex((r) => current && cellId(r) === cellId(current))
  const all = await db.shelves.toArray()
  const owner = new Map(all.map((s) => [s.id, s.roomId]))
  const [src, dst] = [from, to].map((list) => owner.get(list[0].shelfId)!)
  const others = [...new Set([src, dst])].filter((id) => id !== roomId)
  // 스캔하던 칸의 기록이 다른 칸으로 밀려나거나 다른 자료실로 가면 완료로 남긴다
  if (src !== dst ? at([...from, ...to]) >= 0 : at(from) < 0 && at(to) >= 0) await finishCell()
  const away = others.length ? await db.cells.where('roomId').anyOf(others).toArray() : []
  const cells = new Map([...get().cells, ...away.map((c) => [c.id, c] as const)])
  const plan = planMove(cells, from, to, swap)
  const moveId = (id: string) => (plan.has(id) ? plan.get(id)! : id)
  // 한 자료실에서 책은 한 칸에만 있어야 한다. 어느 칸이 맞는지 앱은 알 수 없으니 옮기지 않고 알린다
  if (src !== dst) {
    const seen = new Set<string>()
    const twice = [...cells.values()].flatMap((c) => {
      const id = moveId(c.id)
      const room = id && (owner.get(parseCellId(id).shelfId) ?? c.roomId)
      return room ? c.barcodes.filter((b) => seen.has(room + b) || !seen.add(room + b)) : []
    })
    if (twice.length) {
      toast(`옮기면 책 ${twice.length}권이 한 자료실에 두 번 들어가요 (${bookName(get().books, twice[0]) || twice[0]}). 한쪽 칸에서 뺀 뒤 옮겨 주세요`, 'bad')
      return false
    }
  }
  // 스캔하던 칸을 옮겼으면 따라가고, 옮길 칸들 바로 다음의 빈 칸에 있었으면 옮긴 칸들 바로 다음 칸에서 이어 스캔한다. 다른 자료실로 옮기면 보던 칸에 그대로 있는다
  const after = nextCell(from.at(-1)!, shelves)
  const follow = others.length ? null : (to[at(from)] ?? (after && at([after]) === 0 && !hasRecord(cells.get(cellId(after))) ? nextCell(to.at(-1)!, shelves) : null))
  if (!(await relocate('칸 옮기기', moveId, follow ?? current, away, others.length ? owner : undefined))) return true
  const name = others.length ? `${rooms.find((r) => r.id === dst)?.name} ` : ''
  showResult({ kind: 'info', label: '칸 옮기기', title: `${from.length}칸`, message: `${name}${describeCell(to[0], all)}${from.length > 1 ? '부터' : '으로'} 옮겼어요. Ctrl+Z로 되돌릴 수 있어요` })
  return true
}

// 열어 두지 않은 자료실 끝에 서가를 하나 더한다. 칸을 옮겨 받을 자리가 모자랄 때 쓴다. 크기는 그 자료실의 마지막 서가를 따른다
export async function addShelfTo(roomId: string) {
  const last = (await db.shelves.where('roomId').equals(roomId).sortBy('no')).at(-1)
  const { rows, cols } = last ?? get().settings.defaultShelfSize
  const shelf: Shelf = { id: uid(), roomId, no: (last?.no ?? 0) + 1, rows, cols, faces: last?.faces ?? 2 }
  await db.shelves.add(shelf)
  set({ dirty: true })
  return shelf
}

// 서가 삭제: 그 서가의 칸 기록과 경계 조정 기록도 함께 지운다. 다른 서가 번호는 실제 표지와 맞아야 하므로 그대로 둔다.
export async function deleteShelf(shelfId: string) {
  const prefix = shelfId + ':'
  const touches = (a: Adjustment) => a.fromCellId.startsWith(prefix) || a.toCellId.startsWith(prefix)
  const before = get()
  const { shelves, cells, current, roomId } = before
  const shelf = shelves.find((s) => s.id === shelfId)
  if (!shelf || !roomId) return
  let removed: Adjustment[] = []
  // 뒤 서가 번호를 하나씩 당긴다. 칸 기록은 서가 id로 묶여 있어 번호만 바뀐다
  const rest = shelves.filter((s) => s.id !== shelfId).map((s) => (s.no > shelf.no ? { ...s, no: s.no - 1 } : s))
  await db.transaction('rw', db.shelves, db.cells, db.adjustments, async () => {
    removed = await db.adjustments.filter(touches).toArray()
    await db.shelves.delete(shelfId)
    await db.shelves.bulkPut(rest.filter((s) => s.no >= shelf.no))
    await db.cells.where('id').startsWith(prefix).delete()
    await db.adjustments.filter(touches).delete()
  })
  set({
    shelves: rest,
    cells: new Map([...cells].filter(([id]) => !id.startsWith(prefix))),
    current: current?.shelfId === shelfId ? (rest[0] ? { shelfId: rest[0].id, face: 'A', row: 1, col: 1 } : null) : current,
    dirty: true,
  })
  remember(`${shelf.no}번 서가 삭제`, before, { addAdj: removed })
  rejudge()
  await savePosition()
}

// 한/영 상태로 깨진 값은 되돌린 값이 목록에 있으면 그걸 쓴다 (FR-409, 설계 4.11)
function readBarcode(raw: string, books: Map<string, Book>) {
  const typed = raw.trim()
  const upper = typed.toUpperCase()
  if (!hasHangul(typed)) return upper
  const fixed = hangul2eng(typed)
  return books.has(fixed) || !books.has(upper) ? fixed : upper
}

export async function scan(raw: string) {
  const s = get()
  if (!s.current) return
  if (!raw.trim()) return
  const barcode = readBarcode(raw, s.books)

  const book = s.books.get(barcode)
  for (const c of s.cells.values()) {
    if (!c.barcodes.includes(barcode)) continue
    if (c.id === cellId(s.current) && (await shelve(barcode))) return announce(barcode) // 자리를 찾을 때 칸 기록에 미리 넣어 둔 신착 책이라 중복이 아니다
    return showResult(
      { kind: 'duplicate', label: '중복 스캔', title: book ? `'${book.title}'` : barcode, code: book?.callNumber ?? barcode, message: s.current && c.id === cellId(s.current) ? '이 칸에서 이미 스캔한 책이에요' : `이미 ${describeCell(c, s.shelves)}에서 스캔한 책이에요`, at: c.id },
      'duplicate',
    )
  }

  const cell = currentCell() ?? blankCell(s.current)
  const before = s.judgement.verdicts
  const next: Cell = { ...cell, barcodes: [...cell.barcodes, barcode], status: cell.status === 'empty' ? 'scanning' : cell.status, updatedAt: Date.now() }
  await saveCells(next)
  await shelve(barcode)
  remember('스캔', s, { title: bookName(s.books, barcode) })
  await savePosition()
  // 목록에 없어도 추가 창을 저절로 열지 않는다. 열면 입력 칸을 빼앗겨 바로 다음 스캔이 청구기호 칸에 들어간다
  announce(barcode)
  // 이 책 때문에 앞서 '정상'이던 책이 틀린 것으로 바뀌면 방금 스캔한 책 소리가 끝난 뒤 따로 알린다
  const after = get().judgement.verdicts
  const shifted = [...before].some(([b, v]) => b !== barcode && (v.kind === 'ok' || v.kind === 'free') && ['misordered', 'otherCell'].includes(after.get(b)?.kind ?? ''))
  if (shifted) beep('shifted', get().settings.volume, 0.55)
}

// 방금 스캔한 책의 판정을 큰 글씨·색·소리로 알린다 (FR-601, FR-602).
export function announce(barcode: string, quietOk = false) {
  const s = get()
  const book = s.books.get(barcode)
  const v = s.judgement.verdicts.get(barcode)
  if (!book || !v || v.kind === 'unknown')
    return showResult({ kind: 'unknown', label: '목록에 없음', title: barcode, code: barcode, message: '칸을 다 스캔한 뒤 F7을 눌러 등록해 주세요' }, 'unknown')
  const base = { title: `'${book.title || book.barcode}'`, code: book.callNumber }
  if (v.kind === 'ok') return showResult({ ...base, kind: 'ok', label: '정상', message: '제자리에 있어요' }, quietOk ? undefined : 'ok')
  if (v.kind === 'free') return showResult({ ...base, kind: 'free', label: '정렬 제외 칸', message: '이 칸은 순서를 보지 않고 기록만 해요' }, 'ok')
  const cell = currentCell()!
  const move = cellMoves(cell, s.judgement, s.books, compare).find((m) => m.barcode === barcode)
  const message = move ? moveText(move, s.books, s.shelves) : ''
  if (v.kind === 'misordered') return showResult({ ...base, kind: 'misordered', label: '순서 틀림', message, near: move?.after ?? move?.before }, 'misordered')
  showResult({ ...base, kind: 'otherCell', label: '다른 칸 책', message }, 'otherCell')
}

export async function nextCellAction() {
  const s = get()
  if (!s.current) return
  const cell = currentCell() ?? blankCell(s.current)
  await saveCells({ ...cell, status: cell.barcodes.length ? 'done' : 'empty', updatedAt: Date.now() })
  const n = nextCell(s.current, s.shelves)
  // 마지막 서가의 마지막 칸이면 지금 서가와 같은 크기로 새 서가를 만든다
  const made = n ? null : await createShelf(s.shelves.find((x) => x.id === s.current!.shelfId) ?? undefined)
  if (n) set({ current: n })
  remember('다음 칸', s)
  await savePosition()
  const cur = get().current!
  showResult({ kind: 'info', label: made ? '새 서가' : '다음 칸', title: describeCell(cur, get().shelves), message: made ? `${made.no}번 서가를 새로 만들었어요` : '' }, 'next')
  if (s.settings.autoBackup.enabled && s.settings.autoBackup.interval === 'cell') void autoBackup()
}

export async function markEmpty() {
  if (currentCell()?.barcodes.length) return toast('책이 스캔된 칸이에요. 비우려면 "이 칸 다시 스캔"를 눌러 주세요', 'bad')
  await nextCellAction()
}

// 지금 칸에서 책 한 권을 뺀다. 잘못 스캔한 책을 마지막 것이 아니어도 지울 수 있게.
export async function removeFromCell(index: number) {
  const before = get()
  const cell = currentCell()
  const barcode = cell?.barcodes[index]
  if (!cell || !barcode) return
  await saveCells({ ...cell, barcodes: cell.barcodes.filter((_, k) => k !== index), updatedAt: Date.now() })
  remember('책 빼기', before, { title: bookName(before.books, barcode) })
  showResult({ kind: 'info', label: '책 빼기', title: bookName(get().books, barcode) || barcode, message: '이 칸 기록에서 뺐어요' })
}

// 틀린 책을 옮기기 전에 그 오류를 칸에 남긴다. 옮기면 판정에서 사라져 누적 결과에서 셀 수 없다
function keepError(cell: Cell, barcode: string): Cell {
  const m = cellMoves(cell, get().judgement, get().books, compare).find((x) => x.barcode === barcode)
  return m ? { ...cell, fixed: [...(cell.fixed ?? []).filter((x) => x.barcode !== barcode), m] } : cell
}

// 옮길 책 "완료": 사서가 실제로 옮긴 대로 칸 기록을 고친다. 판정을 다시 하면 목록에서 빠진다.
// 연달아 누르면 앞 책을 옮기면서 자리가 바뀌므로 지금 기록으로 다시 계산한다. 그사이 다른 칸으로 넘어갔어도 책이 있는 칸을 고친다.
export async function completeMove({ barcode }: Pick<Move, 'barcode'>) {
  const found = [...get().cells.values()].find((c) => c.barcodes.includes(barcode))
  if (found) await complete(found, (m) => m.barcode === barcode)
}

// 일괄 완료: 칸의 옮길 책을 목록 순서대로 모두 옮긴 것으로 기록한다. 되돌릴 때도 한 번에 돌아간다
export async function completeAllMoves(id: string) {
  const found = get().cells.get(id)
  const n = found ? await complete(found) : 0
  if (n) showResult({ kind: 'info', label: '일괄 완료', title: `${n}권`, message: '모두 옮긴 것으로 기록했어요. Ctrl+Z로 되돌릴 수 있어요' })
}

async function complete(found: Cell, pick: (m: Move) => boolean = () => true) {
  const before = get()
  const moves = cellMoves(found, before.judgement, before.books, compare).filter(pick)
  if (!moves.length) return 0
  const updatedAt = Date.now()
  const fixed = [...(found.fixed ?? []).filter((x) => !moves.some((m) => m.barcode === x.barcode)), ...moves]
  const changed = new Map<string, Cell>([[found.id, { ...found, fixed, updatedAt }]])
  for (const m of moves) {
    const cell = changed.get(found.id)!
    const to = m.targetCellId
    const target = to ? (changed.get(to) ?? before.cells.get(to) ?? blankCell(parseCellId(to))) : undefined
    const r = applyMove(cell.barcodes, m, target?.barcodes)
    changed.set(cell.id, { ...cell, barcodes: r.from })
    if (target) changed.set(target.id, { ...target, barcodes: r.to, updatedAt })
  }
  await saveCells(...changed.values())
  remember('책 옮기기', before, { title: moves.length > 1 ? `${moves.length}권` : bookName(before.books, moves[0].barcode) })
  beep('fixed', get().settings.volume)
  return moves.length
}

// 책 직접 옮기기(끌어 놓기). index가 있으면 그 자리 앞에, 없으면 받는 칸에서 청구기호 순서에 맞는 자리에 넣는다.
export async function moveBook(barcode: string, toCellId: string, index?: number) {
  const s = get()
  const found = [...s.cells.values()].find((c) => c.barcodes.includes(barcode))
  if (!found) return
  const from = keepError(found, barcode)
  const same = from.id === toCellId
  const target = same ? from : (s.cells.get(toCellId) ?? blankCell(parseCellId(toCellId)))
  const list = target.barcodes.filter((b) => b !== barcode)
  let at = index ?? list.length
  if (index === undefined) {
    const book = s.books.get(barcode)
    const cmp = compare
    const k = book && list.findIndex((b) => { const o = s.books.get(b); return !!o && cmp(o.key, book.key) > 0 })
    if (k !== undefined && k >= 0) at = k
  }
  if (same && index !== undefined && from.barcodes.indexOf(barcode) < index) at = index - 1 // 앞에서 빠진 만큼 당겨진다
  list.splice(Math.min(at, list.length), 0, barcode)
  const now = Date.now()
  if (same) await saveCells({ ...from, barcodes: list, updatedAt: now })
  else await saveCells({ ...from, barcodes: from.barcodes.filter((b) => b !== barcode), updatedAt: now }, { ...target, barcodes: list, updatedAt: now })
  remember('책 옮기기', s, { title: bookName(s.books, barcode) })
  if (!same) showResult({ kind: 'info', label: '책 옮김', title: bookName(s.books, barcode) || barcode, message: `${describeCell(parseCellId(toCellId), s.shelves)}으로 옮겼어요` })
}

// 지금 칸에서 고른 책들을 스캔한 순서 그대로 다른 칸으로 옮긴다. 뒤 칸으로 보내면 그 칸 맨 앞에, 앞 칸으로 보내면 맨 뒤에 붙인다.
// 다음 칸을 누르지 않고 이어 스캔한 기록을 바로잡는 일이라 누적 결과에 오류로 남기지 않는다.
export async function moveBooks(barcodes: string[], toCellId: string) {
  const s = get()
  const from = currentCell()
  const moved = from?.barcodes.filter((b) => barcodes.includes(b)) ?? []
  if (!from || !moved.length || from.id === toCellId) return
  const target = s.cells.get(toCellId) ?? blankCell(parseCellId(toCellId))
  const seq = makeSeq(s.shelves)
  const now = Date.now()
  await saveCells(
    { ...from, barcodes: from.barcodes.filter((b) => !moved.includes(b)), updatedAt: now },
    { ...target, barcodes: seq(target)! > seq(from)! ? [...moved, ...target.barcodes] : [...target.barcodes, ...moved], updatedAt: now },
  )
  remember('책 옮기기', s, { title: `${moved.length}권` })
  showResult({ kind: 'info', label: '책 옮김', title: `${moved.length}권`, message: `${describeCell(target, s.shelves)}으로 옮겼어요. Ctrl+Z로 되돌릴 수 있어요` })
}

// 책을 스캔한 칸을 떠나면 '다음 칸'을 누르지 않았어도 완료로 남긴다 (FR-403)
async function finishCell() {
  const cell = currentCell()
  if (!cell?.barcodes.length || cell.status === 'done') return
  await saveCells({ ...cell, status: 'done', updatedAt: Date.now() })
  const { enabled, interval } = get().settings.autoBackup
  if (enabled && interval === 'cell') void autoBackup()
}

export async function gotoCell(ref: CellRef) {
  const before = get()
  ref = usableCell(ref, before.shelves) // 중복 스캔 안내는 크기 밖 칸을 가리킬 수 있다
  const moved = !before.current || cellId(before.current) !== cellId(ref)
  if (moved) await finishCell()
  set({ current: ref })
  if (moved) remember('칸 이동', before)
  await savePosition()
  showResult({ kind: 'info', label: '칸 이동', title: describeCell(ref, get().shelves), message: '' })
}

// 결과 확인하기에서 누른 책을 스캔 화면의 그 칸에서 보여 준다
export async function showInCell(ref: CellRef, barcode: string) {
  await gotoCell(ref)
  set({ page: 'scan', focusBook: barcode })
}

export async function rescanCell() {
  const before = get()
  const cell = currentCell()
  if (!cell) return
  await saveCells({ ...cell, barcodes: [], status: 'scanning', updatedAt: Date.now() })
  remember('칸 다시 스캔', before)
  showResult({ kind: 'info', label: '다시 스캔', title: describeCell(cell, get().shelves), message: '이 칸 기록을 비웠어요' })
}

export async function toggleExclude() {
  const s = get()
  if (!s.current) return
  const cell = currentCell() ?? blankCell(s.current)
  await saveCells({ ...cell, excludeSort: !cell.excludeSort, updatedAt: Date.now() })
  remember(cell.excludeSort ? '정렬 제외 풀기' : '정렬 제외', s)
  toast(cell.excludeSort ? '정렬 판정을 다시 켰어요' : '정렬 제외 칸으로 표시했어요 (신착·전시)')
}

// 칸 경계 조정 (FR-507): toNext=이 칸 마지막 n권을 다음 칸 앞으로, 아니면 다음 칸 첫 n권을 이 칸 뒤로
export async function adjustBoundary(n: number, toNext: boolean) {
  const s = get()
  if (!s.current) return
  const nextRef = nextCell(s.current, s.shelves)
  if (!nextRef) return toast('다음 칸이 없어요', 'bad')
  const here = currentCell() ?? blankCell(s.current)
  const there = s.cells.get(cellId(nextRef)) ?? blankCell(nextRef)
  const [from, to] = toNext ? [here, there] : [there, here]
  const moved = toNext ? from.barcodes.slice(-n) : from.barcodes.slice(0, n)
  if (!moved.length || moved.length < n) return toast(`옮길 책이 ${n}권이 안 돼요`, 'bad')
  const now = Date.now()
  const rest = toNext ? from.barcodes.slice(0, -n) : from.barcodes.slice(n)
  const recv = toNext ? [...moved, ...to.barcodes] : [...to.barcodes, ...moved]
  const adj: Adjustment = { id: uid(), roomId: s.roomId!, fromCellId: from.id, toCellId: to.id, barcodes: moved, toFront: toNext, at: now }
  await db.transaction('rw', db.cells, db.adjustments, async () => {
    await db.adjustments.add(adj)
    await saveCells({ ...from, barcodes: rest, updatedAt: now }, { ...to, barcodes: recv, updatedAt: now })
  })
  remember('칸 경계 조정', s, { delAdj: [adj.id] })
  toast(`${moved.length}권을 ${toNext ? '다음 칸으로' : '이 칸으로'} 옮겼어요`, 'ok')
}

export async function undoAdjustment(adj: Adjustment) {
  const before = get()
  const { cells } = before
  const from = cells.get(adj.fromCellId)
  const to = cells.get(adj.toCellId)
  if (!from || !to || !adj.barcodes.every((b) => to.barcodes.includes(b))) return toast('그 사이 칸이 바뀌어 되돌릴 수 없어요', 'bad')
  const now = Date.now()
  const back = to.barcodes.filter((b) => !adj.barcodes.includes(b))
  const restored = adj.toFront ? [...from.barcodes, ...adj.barcodes] : [...adj.barcodes, ...from.barcodes]
  await db.transaction('rw', db.cells, db.adjustments, async () => {
    await db.adjustments.delete(adj.id)
    await saveCells({ ...to, barcodes: back, updatedAt: now }, { ...from, barcodes: restored, updatedAt: now })
  })
  remember('경계 조정 취소', before, { addAdj: [adj] })
  toast('경계 조정을 되돌렸어요', 'ok')
}

// 새 크기 밖으로 벗어난 칸의 책을 지금 칸 뒤에 붙인다 (FR-413)
export async function moveOrphanHere(orphan: Cell) {
  const s = get()
  if (!s.current) return
  const here = currentCell() ?? blankCell(s.current)
  await saveCells({ ...here, barcodes: [...here.barcodes, ...orphan.barcodes], fixed: [...(here.fixed ?? []), ...(orphan.fixed ?? [])], updatedAt: Date.now() })
  await db.cells.delete(orphan.id)
  const cells = new Map(get().cells)
  cells.delete(orphan.id)
  set({ cells })
  remember('크기 밖 책 옮기기', s)
  rejudge()
}

// ───── 성능 테스트 ─────
// 화면 상태만 빈 가상 자료실로 바꾼다. DB에는 쓰지 않는다. 돌려준 함수를 부르면 보던 화면으로 돌아간다
export function enterBench() {
  const { page, rooms, roomId, books, shelves, cells, current, judgement } = get()
  const room: Room = { id: 'bench', name: '성능 테스트', type: 'domestic', createdAt: 0 }
  // busy: 머리글 조작과 자동 업데이트를 막는다
  set({ page: 'scan', rooms: [...rooms, room], roomId: room.id, result: null, busy: '성능 테스트 중이에요' })
  return () => set({ page, rooms, roomId, books, shelves, cells, current, judgement, result: null, busy: null })
}

export function benchShow(s: Pick<State, 'shelves' | 'cells' | 'current'> & Partial<Pick<State, 'books' | 'result'>>) {
  set(s)
  rejudge()
}

// scan()에서 저장만 뺀 것. 여러 칸을 한 번에 채울 수 있고, 마지막 칸의 barcode를 방금 스캔한 책으로 알린다. prefer가 있으면 그 칸에서 그렇게 판정된 책을 대신 알린다
export function benchScan(filled: Cell[], barcode: string, prefer: 'misordered' | 'otherCell' | null) {
  const cells = new Map(get().cells)
  for (const c of filled) cells.set(c.id, c)
  const last = filled[filled.length - 1]
  set({ cells, current: last })
  rejudge()
  const { verdicts } = get().judgement
  const wrong = prefer && last.barcodes.find((b) => verdicts.get(b)?.kind === prefer)
  announce(wrong || barcode, true) // 정상 소리는 1초에 수십 번 울려 틀린 소리를 덮으므로 끈다
}

// ───── 내보내기 ─────
export async function loadRooms(): Promise<RoomData[]> {
  const rooms = await db.rooms.toArray()
  return Promise.all(
    rooms
      .sort((a, b) => a.createdAt - b.createdAt)
      .map(async (room) => ({
        room,
        shelves: await db.shelves.where('roomId').equals(room.id).toArray(),
        cells: await db.cells.where('roomId').equals(room.id).toArray(),
        adjustments: await db.adjustments.where('roomId').equals(room.id).toArray(),
      })),
  )
}

// todo를 주면 그 책들을 꽂는 데 필요한 만큼만 담는다. returned: 신착 책이 아니라 반납 책이다
export async function locationDb(todo?: string[], returned = false): Promise<LocationDb> {
  const data = await loadRooms()
  const { books } = get()
  // 기준 날짜는 내보낸 날이 아니라 마지막으로 스캔한 날
  const last = data.flatMap((d) => d.cells).reduce((t, c) => Math.max(t, c.updatedAt), 0)
  const all = buildLocationDb(data, books, today(last ? new Date(last) : undefined))
  return todo ? { ...shelvingDb(all, todo), ...(returned && { returned }) } : all
}

export async function exportLocation() {
  download(`location-db-${today()}.json`, JSON.stringify(await locationDb()))
  toast('위치 DB를 내보냈어요. 휴대폰 가이드에서 불러와 주세요', 'ok')
}

// ───── 백업 ─────
export async function backupNow(name?: string) {
  try {
    set({ dirty: false }) // 백업하는 동안 스캔한 책은 다음 백업에 담기게 먼저 내린다
    const r = await writeBackup([...get().books.values()], true, name)
    toast(r === 'folder' ? '백업 폴더에 저장했어요' : '백업 파일을 내려받았어요', 'ok')
    return true
  } catch (e) {
    set({ dirty: true })
    toast(`백업하지 못했어요: ${e instanceof Error ? e.message : e}`, 'bad')
    return false
  }
}

export async function autoBackup() {
  const { dirty, busy, books } = get()
  if (!dirty || busy) return // 성능 테스트 중에는 화면의 책이 가짜다
  set({ dirty: false })
  const r = await writeBackup([...books.values()], false).catch(() => 'skipped' as const)
  if (r === 'folder') return
  set({ dirty: true })
  toast('자동 백업을 못 했어요. "지금 백업"을 누르거나 설정에서 백업 폴더를 다시 골라 주세요', 'bad')
}

// 새 점검 시작 (FR-808): 백업이 끝난 뒤에만 비운다. 서가 구조와 설정은 남긴다.
export async function newInspection() {
  const { roomId, shelves } = get()
  if (!roomId || !(await backupNow(inspectionName()))) return
  await db.transaction('rw', db.cells, db.adjustments, db.inspections, async () => {
    await db.cells.where('roomId').equals(roomId).delete()
    await db.adjustments.where('roomId').equals(roomId).delete()
    await db.inspections.where('roomId').equals(roomId).filter((i) => !i.archivedAt).modify({ archivedAt: Date.now() })
    await db.inspections.add({ id: uid(), roomId, startedAt: Date.now() })
  })
  set({ cells: new Map(), current: shelves[0] ? { shelfId: shelves[0].id, face: 'A', row: 1, col: 1 } : null, result: null })
  undos = []
  rejudge()
  const scanned = await scannedBarcodes()
  await saveReturned(get().returned.filter((b) => scanned.has(b))) // 지운 기록의 반납 책이 새 점검에서 스캔될 때 목록에 되살아나지 않게
  await savePosition()
  toast('새 점검을 시작했어요', 'ok')
}
