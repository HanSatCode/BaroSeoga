import type { Book, Shelf } from '../types'
import { describeCell, parseCellId } from '../layout/traverse'
import type { Move } from './cell'

export const bookName = (books: Map<string, Book>, b?: string) => {
  const book = b ? books.get(b) : undefined
  return book ? `'${book.title || book.barcode}'(${book.callNumber})` : b ? `'${b}'` : ''
}

/** "2권 앞, '아몬드'(813.7 손64ㅇ) 다음에 꽂아 주세요" (FR-502) */
export function moveText(m: Move, books: Map<string, Book>, shelves: Shelf[]): string {
  const ref = m.after ? `${bookName(books, m.after)} 다음에` : m.before ? `${bookName(books, m.before)} 앞에` : '칸 맨 앞에'
  if (m.kind === 'otherCell') {
    const where = m.targetCellId ? describeCell(parseCellId(m.targetCellId), shelves) : '다른 칸'
    return `${where}으로 · ${ref} 꽂아 주세요`
  }
  const steps = m.steps ? `${m.steps}권 ${m.dir}, ` : ''
  return `${steps}${m.after ? ref : '칸 맨 앞에'} 꽂아 주세요`
}
