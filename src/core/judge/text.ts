import type { Book, Cell, Face, Shelf } from '../types'
import { faceName, parseCellId } from '../layout/traverse'
import type { Move } from './cell'

export const bookName = (books: Map<string, Book>, b?: string) => {
  const book = b ? books.get(b) : undefined
  return book ? `'${book.title || book.barcode}'(${book.callNumber})` : b ? `'${b}'` : ''
}

// 쉼표·괄호 같은 기호를 뺀 제목. 책등과 옮길 책 목록에서 짧고 깔끔하게 보이게 한다. 뜻이 달라지는 C++, C#, 3.0의 기호는 남긴다
export const plainTitle = (title: string) => title.replace(/(?<!\d)\.|\.(?!\d)|[^\p{L}\p{M}\p{N}\s.+#%&]/gu, ' ').replace(/\s+/g, ' ').trim() || title

// 꽂을 자리 안내는 어디서나 같은 모양이다: 칸 / 기준이 되는 책의 제목 일부와 청구기호 / 그 책의 앞인지 뒤인지. 화면에서는 SpotLines가 줄마다 꾸민다
export const placeName = (c: { shelf: number | string; face: Face; row: number; col: number }) => `${c.shelf}번 서가 / ${faceName(c.face)} / ${c.col}칸 / ${c.row}단`
export function spotLines(where: string, how: string, books: Map<string, Book>, near?: string) {
  const book = near ? books.get(near) : undefined
  const title = book?.title ? plainTitle(book.title) : near || ''
  const name = title.length > 12 ? `${title.slice(0, 12).trimEnd()}…` : title
  return [where, ...(near ? [book ? `${name} - ${book.callNumber}` : name] : []), `${how} 꽂아 주세요.`.trimStart()].join('\n')
}
const cellName = (id: string, shelves: Shelf[]) => {
  const r = parseCellId(id)
  return placeName({ ...r, shelf: shelves.find((s) => s.id === r.shelfId)?.no ?? '?' })
}

// 손에 든 책을 꽂을 자리. 스캔할 때 잘못 꽂혀 있던 책이면 move에 적힌 제자리를 알려 준다. shelved는 옆 책이 제자리에 꽂혀 있는지
export function spotText(barcode: string, cell: Cell, move: Move | undefined, shelved: (b: string) => boolean, books: Map<string, Book>, shelves: Shelf[]) {
  const at = cell.barcodes.indexOf(barcode)
  const { after, before, targetCellId = cell.id }: Partial<Move> = move ?? { after: cell.barcodes.slice(0, at).findLast(shelved), before: cell.barcodes.slice(at + 1).find(shelved) }
  if (!after && !before) return spotLines(cellName(targetCellId, shelves), '', books)
  return moveText({ barcode, kind: 'otherCell', targetCellId, after, before }, books, shelves)
}

// 옮길 책의 자리 (FR-502). 같은 칸 안에서 옮길 때는 몇 권 건너가는지와 기준 책을 한 줄에 적는다
export function moveText(m: Move, books: Map<string, Book>, shelves: Shelf[]): string {
  const other = m.kind === 'otherCell'
  const near = m.after ?? (other ? m.before : undefined) // 같은 칸이면 앞 책이 없을 때 맨 앞에 꽂는다
  const where = other ? (m.targetCellId ? cellName(m.targetCellId, shelves) : '다른 칸') : m.steps ? `${m.steps}권 ${m.dir}` : '이 칸'
  const text = spotLines(where, near ? (m.after ? '다음에' : '앞에') : '칸 맨 앞에', books, near)
  return near && !other ? text.replace('\n', ' / ') : text
}
