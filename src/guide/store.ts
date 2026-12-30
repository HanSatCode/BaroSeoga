import Dexie, { type EntityTable } from 'dexie'
import { create } from 'zustand'
import type { LocationDb } from '../core/export/locationDb'
import { fullBarcode, indexRoom, locateIn, type DbRoom, type Located, type RoomIndex } from '../core/guide/locate'
import { normalize } from '../core/input/hangul2eng'

const gdb = new Dexie('baroseoga-guide') as Dexie & { kv: EntityTable<{ key: string; value: unknown }, 'key'> }
gdb.version(1).stores({ kv: 'key' })

export interface Item {
  loc: Located
  room: DbRoom
  done: boolean
}

interface State {
  ready: boolean
  onboarded: boolean
  db: LocationDb | null
  roomId: string | null
  index: RoomIndex[] // 자리를 찾을 자료실. 전체 위치 DB면 고른 자료실 하나, 신착 책이나 반납 책만 받았으면 받은 자료실 모두
  items: Item[]
  active: string | null // 자세히 보는 책
}

export const useGuide = create<State>(() => ({ ready: false, onboarded: !!localStorage.getItem('guide-onboarded'), db: null, roomId: null, index: [], items: [], active: null }))
const set = useGuide.setState
const get = useGuide.getState

// db: 전체 위치 DB, shelving: 신착 책이나 노트북에서 받은 반납 책의 자리만 담은 위치 DB. 따로 저장해서 그 책을 꽂는 동안에도 전체 위치 DB가 남는다 (FR-716, FR-717)
const savedDb = async (key: 'db' | 'shelving') => ((await gdb.kv.get(key))?.value as LocationDb | undefined) ?? null

export async function initGuide() {
  const db = (await savedDb('shelving')) ?? (await savedDb('db'))
  const roomId = localStorage.getItem('guide-room')
  set({ ready: true, db })
  if (db?.todo) openArrivals(db)
  else if (db && roomId) chooseRoom(roomId)
}

export function finishOnboarding() {
  localStorage.setItem('guide-onboarded', '1')
  set({ onboarded: true })
}

// 노트북에서 내보낸 위치 DB(.json)를 휴대폰에서 바로 불러온다 (FR-702)
export const loadDbFile = async (file: File) => loadDb(JSON.parse(await file.text()) as LocationDb)

export async function loadDb(db: LocationDb) {
  if (db.app !== 'shelf-arranger' || db.kind !== 'location-db') throw new Error('바로서가 위치 DB 파일이 아니에요')
  if (db.todo) {
    await gdb.kv.put({ key: 'shelving', value: db })
    localStorage.removeItem(TODO_ITEMS) // 목록은 비운 채로 시작한다. 스캔한 책만 담는다
  } else {
    await gdb.kv.put({ key: 'db', value: db })
    await gdb.kv.delete('shelving')
  }
  set({ db, roomId: null, index: [], items: [], active: null })
  if (db.todo) openArrivals(db)
  if (db.returned) set({ items: bySeq(db.todo!.map((b) => ({ ...locateIn(get().index, b), done: false }))) }) // 반납 책은 노트북에서 이미 스캔했다 (FR-717)
  else if (!db.todo && db.rooms.length === 1) chooseRoom(db.rooms[0].id)
}

// 신착 책은 자료실을 고르지 않는다. 스캔하면 어느 자료실에 꽂을 책인지까지 찾아 준다 (FR-716)
function openArrivals(db: LocationDb) {
  const index = db.rooms.map((r) => indexRoom(db, r.id)!)
  set({ index, ...restoreItems(index) })
}

export function chooseRoom(roomId: string | null) {
  const { db } = get()
  const index = db && roomId ? indexRoom(db, roomId) : null
  if (roomId && index) localStorage.setItem('guide-room', roomId)
  else localStorage.removeItem('guide-room')
  set({ roomId: index ? roomId : null, index: index ? [index] : [], ...(index ? restoreItems([index]) : { items: [], active: null }) })
}

// 여러 권을 스캔하면 서가를 따라 한 방향으로 움직이도록 자료실별로 모아 칸 순서대로 정렬한다 (FR-710)
const seqOf = (i: Item) => (i.loc.kind === 'none' ? Infinity : get().db!.rooms.indexOf(i.room) * 1e12 + i.loc.cell.seq * 10_000 + i.loc.rank)
const bySeq = (items: Item[]) => items.sort((a, b) => seqOf(a) - seqOf(b))

// 스캔한 반납 목록은 새로고침하거나 자료실을 바꿔도 남고, 자리만 고른 자료실에서 다시 찾는다. 모두 지우기(clearItems)로만 비운다.
// 칸 객체는 다시 찾아 써야 같은 칸 비교(===)가 맞으므로 바코드와 완료 여부만 저장한다
const ITEMS = 'guide-items'
const TODO_ITEMS = 'guide-todo' // 스캔한 신착 책. 스캔해 둔 반납 목록과 섞이지 않게 따로 저장한다
function restoreItems(index: RoomIndex[]): { items: Item[]; active: string | null } {
  try {
    // 자료실마다 따로 저장하던 때의 목록이 있으면 이어서 쓴다
    const saved = JSON.parse((get().db?.todo ? localStorage.getItem(TODO_ITEMS) : (localStorage.getItem(ITEMS) ?? localStorage.getItem(`${ITEMS}:${index[0].room.id}`))) ?? 'null') as { items: { b: string; done: boolean }[]; active: string | null } | null
    if (!saved) return { items: [], active: null }
    const items = bySeq(saved.items.map((x) => ({ ...locateIn(index, x.b), done: x.done })))
    return { items, active: items.some((i) => i.loc.barcode === saved.active) ? saved.active : null }
  } catch {
    return { items: [], active: null }
  }
}
useGuide.subscribe((s, prev) => {
  if (!s.index.length || (s.items === prev.items && s.active === prev.active)) return
  localStorage.setItem(s.db?.todo ? TODO_ITEMS : ITEMS, JSON.stringify({ items: s.items.map((i) => ({ b: i.loc.barcode, done: i.done })), active: s.active }))
})

// 스캔하거나 직접 입력한 값을 목록에 있는 바코드로
export const barcodeOf = (raw: string) => fullBarcode(get().db?.books ?? {}, normalize(raw))

// 책 뒤의 ISBN(978·979로 시작하는 13자리). 도서관 바코드가 아니므로 담지 않는다
export const isIsbn = (barcode: string) => /^97[89]\d{10}$/.test(barcode) && !get().db?.books[barcode]

export function addBook(raw: string): Item | null {
  const { index, items } = get()
  if (!index.length) return null
  const barcode = barcodeOf(raw)
  if (!barcode || isIsbn(barcode) || items.some((i) => i.loc.barcode === barcode)) return null
  const item: Item = { ...locateIn(index, barcode), done: false }
  set({ items: bySeq([...items, item]) })
  return item
}

export const openItem = (barcode: string | null) => set({ active: barcode })
export const markDone = (barcode: string) => set({ items: get().items.map((i) => (i.loc.barcode === barcode ? { ...i, done: true } : i)) })
export const removeItem = (barcode: string) => (get().items.length > 1 ? set({ items: get().items.filter((i) => i.loc.barcode !== barcode) }) : clearItems())

// 노트북에서 받은 반납 책은 다시 스캔할 것이 없으므로, 비우면 받기 전으로 돌아간다
export const clearItems = () => (get().db?.returned ? void leaveArrivals() : set({ items: [], active: null }))

// 신착 책 정리를 끝내면 받아 둔 전체 위치 DB와 반납 목록으로 돌아간다 (FR-716)
export async function leaveArrivals() {
  await gdb.kv.delete('shelving')
  localStorage.removeItem(TODO_ITEMS)
  set({ db: await savedDb('db'), roomId: null, index: [], items: [], active: null })
  chooseRoom(localStorage.getItem('guide-room'))
}
export const titleOf = (barcode?: string) => (barcode ? (get().db?.books[barcode]?.[1] ?? barcode) : '')
export const callOf = (barcode?: string) => (barcode ? (get().db?.books[barcode]?.[0] ?? '') : '')
