import { DEMO, db, kvGet, kvSet, LIST_FILE, MERGED_FILES, uid } from './schema'
import { DEFAULT_SETTINGS, type Book, type Settings } from '../core/types'
import { download, stamp } from '../shared/download'

const PREFIX = DEMO ? 'demo-backup-' : 'shelf-backup-' // 같은 폴더를 골라도 실제 백업을 정리하지 않게
const KEEP = 10

// File System Access API의 권한 메서드는 lib.dom에 아직 없다
type Dir = FileSystemDirectoryHandle & {
  queryPermission(o: { mode: 'readwrite' }): Promise<PermissionState>
  requestPermission(o: { mode: 'readwrite' }): Promise<PermissionState>
  values(): AsyncIterable<FileSystemHandle>
}

export const canPickFolder = () => 'showDirectoryPicker' in window

// books: 수만 권을 저장소에서 다시 읽으면 그동안 스캔 저장이 밀려 몇 초씩 멈춘다. 화면이 들고 있는 목록을 받는다
export async function snapshot(books: Book[]) {
  return {
    app: 'shelf-arranger',
    kind: 'backup',
    schemaVersion: 1,
    createdAt: new Date().toISOString(),
    rooms: await db.rooms.toArray(),
    books,
    shelves: await db.shelves.toArray(),
    cells: await db.cells.toArray(),
    adjustments: await db.adjustments.toArray(),
    inspections: await db.inspections.toArray(),
    settings: (await kvGet<Settings>('settings')) ?? DEFAULT_SETTINGS,
  }
}

export type Backup = Awaited<ReturnType<typeof snapshot>>

// 백업 파일로 전부 되돌린다. 기기마다 다른 값(백업 폴더, 마지막 위치)은 남긴다.
export async function restore(data: Backup) {
  if (data?.app !== 'shelf-arranger' || data.kind !== 'backup') throw new Error('바로서가 백업 파일이 아니에요')
  if (data.schemaVersion !== 1) throw new Error(`지원하지 않는 백업 버전이에요 (${data.schemaVersion})`)
  await db.transaction('rw', [db.rooms, db.books, db.shelves, db.cells, db.adjustments, db.inspections, db.kv], async () => {
    for (const t of [db.rooms, db.books, db.shelves, db.cells, db.adjustments, db.inspections]) await t.clear()
    await db.rooms.bulkPut(data.rooms)
    await db.books.bulkPut(data.books)
    await db.shelves.bulkPut(data.shelves)
    await db.cells.bulkPut(data.cells)
    await db.adjustments.bulkPut(data.adjustments)
    await db.inspections.bulkPut(data.inspections)
    await kvSet('settings', { ...DEFAULT_SETTINGS, ...data.settings })
    await kvSet('lastPosition', undefined)
    // 이 기기에 남은 목록 파일은 복원한 목록의 것이 아닐 수 있다. 다시 적용하지 않고 찾아볼 때만 쓴다
    const file = await kvGet<File>(LIST_FILE)
    if (file) await kvSet(MERGED_FILES, [file, ...((await kvGet<File[]>(MERGED_FILES)) ?? [])])
    await db.kv.delete(LIST_FILE)
  })
}

export async function pickBackupFolder() {
  const dir = await (window as unknown as { showDirectoryPicker(o: object): Promise<Dir> }).showDirectoryPicker({ mode: 'readwrite' })
  await kvSet('backupDir', dir)
  return dir.name
}

// interactive=false(자동 백업)면 권한을 묻지 않는다. 브라우저는 사용자 동작 없이 권한 창을 띄우지 못한다.
async function folder(interactive: boolean): Promise<Dir | null> {
  const dir = await kvGet<Dir>('backupDir')
  if (!dir) return null
  if ((await dir.queryPermission({ mode: 'readwrite' })) === 'granted') return dir
  if (interactive && (await dir.requestPermission({ mode: 'readwrite' })) === 'granted') return dir
  return null
}

export async function backupFolderName() {
  return (await kvGet<Dir>('backupDir'))?.name ?? null
}

// 자동 백업 폴더 권한이 풀렸으면(브라우저를 다시 열면 풀린다) 다시 묻는다. 클릭 안에서 불러야 한다
export const askFolder = () => folder(true)

// 새 점검 전 백업 이름. 최근 10개만 남기는 정리에 걸리지 않게 앞 글자가 다르다
export const inspectionName = () => `${DEMO ? 'demo' : 'shelf'}-inspection-${stamp()}-${uid()}.json`

// 백업 폴더가 있으면 거기에 쓰고 최근 10개만 남긴다(FR-807). 없으면 내려받는다.
export async function writeBackup(books: Book[], interactive: boolean, name = `${PREFIX}${stamp()}.json`): Promise<'folder' | 'download' | 'skipped'> {
  const dir = await folder(interactive)
  if (!dir && !interactive) return 'skipped'
  const json = JSON.stringify(await snapshot(books))
  if (!dir) {
    download(name, json)
    return 'download'
  }
  const fh = await dir.getFileHandle(name, { create: true })
  const w = await fh.createWritable()
  await w.write(json)
  await w.close()
  const names: string[] = []
  for await (const h of dir.values()) if (h.kind === 'file' && h.name.startsWith(PREFIX)) names.push(h.name)
  names.sort().reverse()
  for (const old of names.slice(KEEP)) await dir.removeEntry(old)
  await kvSet('lastBackupAt', Date.now())
  return 'folder'
}
