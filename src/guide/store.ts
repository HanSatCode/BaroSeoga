import Dexie, { type EntityTable } from 'dexie'
import { create } from 'zustand'
import type { LocationDb } from '../core/export/locationDb'
import { fullBarcode, indexRoom, locate, type Located, type RoomIndex } from '../core/guide/locate'
import { normalize } from '../core/input/hangul2eng'

const gdb = new Dexie('baroseoga-guide') as Dexie & { kv: EntityTable<{ key: string; value: unknown }, 'key'> }
gdb.version(1).stores({ kv: 'key' })

export interface Item {
  loc: Located
  done: boolean
}

interface State {
  ready: boolean
  onboarded: boolean
  db: LocationDb | null
  roomId: string | null
  index: RoomIndex | null
  items: Item[]
  active: string | null // 자세히 보는 책
}

export const useGuide = create<State>(() => ({ ready: false, onboarded: !!localStorage.getItem('guide-onboarded'), db: null, roomId: null, index: null, items: [], active: null }))
const set = useGuide.setState
const get = useGuide.getState

export async function initGuide() {
  const db = (await gdb.kv.get('db'))?.value as LocationDb | undefined
  const roomId = localStorage.getItem('guide-room')
  set({ ready: true, db: db ?? null })
  if (db && roomId) chooseRoom(roomId)
}

export function finishOnboarding() {
  localStorage.setItem('guide-onboarded', '1')
  set({ onboarded: true })
}

// 노트북에서 내보낸 위치 DB(.json)를 휴대폰에서 바로 불러온다 (FR-702)
export async function loadDbFile(file: File) {
  const db = JSON.parse(await file.text()) as LocationDb
  if (db.app !== 'shelf-arranger' || db.kind !== 'location-db') throw new Error('바로서가 위치 DB 파일이 아니에요')
  await gdb.kv.put({ key: 'db', value: db })
  set({ db, roomId: null, index: null, items: [], active: null })
  if (db.rooms.length === 1) chooseRoom(db.rooms[0].id)
}

export function chooseRoom(roomId: string | null) {
  const { db } = get()
  const index = db && roomId ? indexRoom(db, roomId) : null
  if (roomId && index) localStorage.setItem('guide-room', roomId)
  else localStorage.removeItem('guide-room')
  set({ roomId: index ? roomId : null, index, ...(index && roomId ? restoreItems(index, roomId) : { items: [], active: null }) })
}

// 스캔한 반납 목록은 자료실마다 저장해 새로고침해도 남는다. 모두 지우기(clearItems)로만 비운다.
// 칸 객체는 다시 찾아 써야 같은 칸 비교(===)가 맞으므로 바코드와 완료 여부만 저장한다
const itemsKey = (roomId: string) => `guide-items:${roomId}`
function restoreItems(index: RoomIndex, roomId: string): { items: Item[]; active: string | null } {
  try {
    const saved = JSON.parse(localStorage.getItem(itemsKey(roomId)) ?? 'null') as { items: { b: string; done: boolean }[]; active: string | null } | null
    if (!saved) return { items: [], active: null }
    const items = saved.items.map((x) => ({ loc: locate(index, x.b), done: x.done }))
    return { items, active: items.some((i) => i.loc.barcode === saved.active) ? saved.active : null }
  } catch {
    return { items: [], active: null }
  }
}
useGuide.subscribe((s, prev) => {
  if (!s.roomId || !s.index || (s.items === prev.items && s.active === prev.active)) return
  localStorage.setItem(itemsKey(s.roomId), JSON.stringify({ items: s.items.map((i) => ({ b: i.loc.barcode, done: i.done })), active: s.active }))
})

// 스캔하거나 직접 입력한 값을 목록에 있는 바코드로
export const barcodeOf = (raw: string) => fullBarcode(get().db?.books ?? {}, normalize(raw))

// 책 뒤의 ISBN(978·979로 시작하는 13자리). 도서관 바코드가 아니므로 담지 않는다
export const isIsbn = (barcode: string) => /^97[89]\d{10}$/.test(barcode) && !get().db?.books[barcode]

// 여러 권을 스캔하면 서가를 따라 한 방향으로 움직이도록 칸 순서대로 정렬한다 (FR-710)
export function addBook(raw: string): Item | null {
  const { index, items } = get()
  if (!index) return null
  const barcode = barcodeOf(raw)
  if (!barcode || isIsbn(barcode) || items.some((i) => i.loc.barcode === barcode)) return null
  const item: Item = { loc: locate(index, barcode), done: false }
  const seqOf = (i: Item) => (i.loc.kind === 'none' ? Infinity : i.loc.cell.seq * 10_000 + i.loc.rank)
  set({ items: [...items, item].sort((a, b) => seqOf(a) - seqOf(b)) })
  return item
}

export const openItem = (barcode: string | null) => set({ active: barcode })
export const markDone = (barcode: string) => set({ items: get().items.map((i) => (i.loc.barcode === barcode ? { ...i, done: true } : i)) })
export const removeItem = (barcode: string) => set({ items: get().items.filter((i) => i.loc.barcode !== barcode) })
export const clearItems = () => set({ items: [], active: null })
export const titleOf = (barcode?: string) => (barcode ? (get().db?.books[barcode]?.[1] ?? barcode) : '')
export const callOf = (barcode?: string) => (barcode ? (get().db?.books[barcode]?.[0] ?? '') : '')
