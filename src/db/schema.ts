import Dexie, { type EntityTable } from 'dexie'
import type { Adjustment, Book, Cell, Inspection, Room, Shelf } from '../core/types'

export interface KV {
  key: string
  value: unknown
}

const params = new URLSearchParams(globalThis.location?.search)
// 주소에 ?tutorial을 붙이면 열리는 튜토리얼. 데모와도 저장소가 달라 열 때마다 비우고 처음부터 시작한다
export const TUTORIAL = params.has('tutorial')
// 주소에 ?demo를 붙이면 연습용. 저장소가 따로라 실제 기록을 읽지도 쓰지도 않는다
export const DEMO = TUTORIAL || params.has('demo')

export const db = new Dexie(TUTORIAL ? 'baroseoga-tutorial' : DEMO ? 'baroseoga-demo2' : 'baroseoga') as Dexie & {
  rooms: EntityTable<Room, 'id'>
  books: EntityTable<Book, 'barcode'>
  shelves: EntityTable<Shelf, 'id'>
  cells: EntityTable<Cell, 'id'>
  adjustments: EntityTable<Adjustment, 'id'>
  inspections: EntityTable<Inspection, 'id'>
  kv: EntityTable<KV, 'key'>
}

const BOOKS = 'barcode, source'
db.version(1).stores({
  rooms: 'id',
  books: BOOKS,
  shelves: 'id, roomId',
  cells: 'id, roomId',
  adjustments: 'id, roomId, at',
  inspections: 'id, roomId',
  kv: 'key', // settings, lastPosition, backupDir, lastBackupAt
})

export const kvGet = async <T>(key: string): Promise<T | undefined> => (await db.kv.get(key))?.value as T | undefined
export const kvSet = (key: string, value: unknown) => db.kv.put({ key, value })

// 도서 목록 파일을 넣어 두는 kv 키. MERGED_FILES는 결과 엑셀에서 찾아볼 때만 쓰고 다시 적용하지 않는다
export const LIST_FILE = 'listFile'
export const MERGED_FILES = 'mergedListFiles'

export const uid = () => crypto.randomUUID().slice(0, 8)

// 불러올 때처럼 책을 저장하고 다시 읽는 데 걸리는 시간(ms). 진짜 기록과 섞이지 않게 임시 DB에 쓰고 지운다
export async function timeBookSave(books: Book[], onProgress: (saved: number) => void) {
  const name = 'baroseoga-bench'
  await Dexie.delete(name) // 재다가 창을 닫아 남은 것
  const tmp = new Dexie(name)
  tmp.version(1).stores({ books: BOOKS })
  try {
    await tmp.open()
    const t = performance.now()
    // 진행을 보여 주려고 나눠 넣는다. 실제 불러오기처럼 트랜잭션은 하나다
    await tmp.transaction('rw', 'books', async () => {
      for (let i = 0; i < books.length; i += 1000) {
        await tmp.table('books').bulkPut(books.slice(i, i + 1000))
        onProgress(Math.min(i + 1000, books.length))
      }
    })
    await tmp.table('books').toArray()
    return performance.now() - t
  } finally {
    await tmp.delete()
  }
}
