import type { Book, Cell, Shelf } from '../types'
import { describeCell, parseCellId } from '../layout/traverse'
import type { Move } from './cell'

export const bookName = (books: Map<string, Book>, b?: string) => {
  const book = b ? books.get(b) : undefined
  return book ? `'${book.title || book.barcode}'(${book.callNumber})` : b ? `'${b}'` : ''
}

// 손에 든 책을 꽂을 자리. 스캔할 때 잘못 꽂혀 있던 책이면 move에 적힌 제자리를 알려 준다. shelved는 옆 책이 제자리에 꽂혀 있는지
export function spotText(barcode: string, cell: Cell, move: Move | undefined, shelved: (b: string) => boolean, books: Map<string, Book>, shelves: Shelf[]) {
  const at = cell.barcodes.indexOf(barcode)
  const { after, before, targetCellId = cell.id }: Partial<Move> = move ?? { after: cell.barcodes.slice(0, at).findLast(shelved), before: cell.barcodes.slice(at + 1).find(shelved) }
  if (!after && !before) return `${describeCell(parseCellId(targetCellId), shelves)}에 꽂아 주세요`
  return moveText({ barcode, kind: 'otherCell', targetCellId, after, before }, books, shelves)
}

// "2권 앞, '아몬드'(813.7 손64ㅇ) 다음에 꽂아 주세요" (FR-502)
export function moveText(m: Move, books: Map<string, Book>, shelves: Shelf[]): string {
  const ref = m.after ? `${bookName(books, m.after)} 다음에` : m.before ? `${bookName(books, m.before)} 앞에` : '칸 맨 앞에'
  if (m.kind === 'otherCell') {
    const where = m.targetCellId ? describeCell(parseCellId(m.targetCellId), shelves) : '다른 칸'
    return `${where}, ${ref} 꽂아 주세요`
  }
  const steps = m.steps ? `${m.steps}권 ${m.dir}, ` : ''
  return `${steps}${m.after ? ref : '칸 맨 앞에'} 꽂아 주세요`
}
