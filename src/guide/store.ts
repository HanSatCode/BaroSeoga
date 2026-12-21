import Dexie, { type EntityTable } from 'dexie'
import { create } from 'zustand'
import type { LocationDb } from '../core/export/locationDb'
import { indexRoom, locate, type Located, type RoomIndex } from '../core/guide/locate'
import { hangul2eng, hasHangul } from '../core/input/hangul2eng'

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

/** 노트북에서 내보낸 위치 DB(.json)를 휴대폰에서 바로 불러온다 (FR-702) */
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
  set({ roomId: index ? roomId : null, index, items: [], active: null })
}

export function normalize(raw: string) {
  const t = raw.trim()
  return hasHangul(t) ? hangul2eng(t) : t.toUpperCase()
}

/** 여러 권을 찍으면 서가를 따라 한 방향으로 움직이도록 칸 순서대로 정렬한다 (FR-710) */
export function addBook(raw: string): Item | null {
  const { index, items } = get()
  if (!index) return null
  const barcode = normalize(raw)
  if (!barcode || items.some((i) => i.loc.barcode === barcode)) return null
  const item: Item = { loc: locate(index, barcode), done: false }
  const seqOf = (i: Item) => (i.loc.kind === 'none' ? Infinity : i.loc.cell.seq * 10_000 + i.loc.rank)
  set({ items: [...items, item].sort((a, b) => seqOf(a) - seqOf(b)) })
  return item
}

export const openItem = (barcode: string | null) => set({ active: barcode })
export const markDone = (barcode: string) => set({ items: get().items.map((i) => (i.loc.barcode === barcode ? { ...i, done: true } : i)) })
export const clearItems = () => set({ items: [], active: null })
export const titleOf = (barcode?: string) => (barcode ? (get().db?.books[barcode]?.[1] ?? barcode) : '')
export const callOf = (barcode?: string) => (barcode ? (get().db?.books[barcode]?.[0] ?? '') : '')
