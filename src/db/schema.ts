import Dexie, { type EntityTable } from 'dexie'
import type { Adjustment, Book, Cell, Inspection, Room, Shelf } from '../core/types'

export interface KV {
  key: string
  value: unknown
}

export const db = new Dexie('baroseoga') as Dexie & {
  rooms: EntityTable<Room, 'id'>
  books: EntityTable<Book, 'barcode'>
  shelves: EntityTable<Shelf, 'id'>
  cells: EntityTable<Cell, 'id'>
  adjustments: EntityTable<Adjustment, 'id'>
  inspections: EntityTable<Inspection, 'id'>
  kv: EntityTable<KV, 'key'>
}

db.version(1).stores({
  rooms: 'id',
  books: 'barcode, source',
  shelves: 'id, roomId',
  cells: 'id, roomId',
  adjustments: 'id, roomId, at',
  inspections: 'id, roomId',
  kv: 'key', // settings, lastPosition, backupDir, lastBackupAt
})

export const kvGet = async <T>(key: string): Promise<T | undefined> => (await db.kv.get(key))?.value as T | undefined
export const kvSet = (key: string, value: unknown) => db.kv.put({ key, value })

export const uid = () => crypto.randomUUID().slice(0, 8)
