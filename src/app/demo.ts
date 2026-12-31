import { benchRoom } from '../core/bench'
import { compare } from '../core/callnumber/compare'
import { parseCallNumber } from '../core/callnumber/parse'
import type { Book } from '../core/types'
import { db, kvSet } from '../db/schema'
import { createRoom, importBooks, rememberListFile, RETURNED, selectRoom, useApp } from './store'

const SUBJECTS: [number, string[]][] = [
  [410, ['미분적분학', '선형대수학', '확률과 통계', '정수론 입문']],
  [420, ['일반물리학', '열역학', '양자역학의 이해', '광학 기초']],
  [430, ['일반화학', '유기화학', '분석화학 실험', '생활 속의 화학']],
  [470, ['생태학 입문', '세포생물학', '식물의 세계', '미생물학']],
  [520, ['토양과 비료', '조경학 개론', '산림 관리', '원예의 기초']],
  [540, ['건축 구조', '한국의 살림집', '도시와 정원', '건축 설비']],
  [560, ['전기 회로', '반도체 소자', '전력전자공학', '제어 이론']],
]
const JA = 'ㄱㄴㄷㄹㅁㅂㅅㅇㅈㅊ'

// 지어낸 책 3,000권. 등록번호는 꽂는 순서대로라 다음 책 번호를 짐작해 직접 칠 수 있다
export function demoBooks(): Book[] {
  const calls = Array.from({ length: 3000 }, (_, i) => {
    const [cls, titles] = SUBJECTS[i % SUBJECTS.length]
    const n = Math.floor(i / SUBJECTS.length) >> 1 // 두 권씩 같은 책
    const mark = n % 5 === 4 ? `${'ABKMS'[n % 25 / 5 | 0]}${100 + ((n * 37) % 800)}${n % 2 ? 'p' : 'P3'}김` : `${JA[n % 10]}${100 + ((n * 37) % 800)}${JA[(n * 3) % 10]}`
    const copy = Math.floor(i / SUBJECTS.length) % 2 ? ' C2' : ''
    const callNumber = `${cls + (n % 9)}.${1 + (n % 7)} ${mark}${n % 3 ? '' : ` -${1995 + (n % 28)}`}${n % 8 ? '' : ` V${1 + (n % 3)}`}${copy}`
    return { callNumber, title: titles[n % 4], key: parseCallNumber(callNumber)! }
  })
  return calls.sort((a, b) => compare(a.key, b.key)).map((b, i) => ({ ...b, barcode: `D${String(i + 1).padStart(4, '0')}`, source: 'list' }))
}

// 연습용 저장소가 비어 있으면 채운다. 자료실을 지우고 새로고침하면 처음 상태로 다시 채워진다. 채웠으면 true
export async function seedDemo() {
  if (useApp.getState().rooms.length) return false
  await createRoom('연습용 자료실')
  const roomId = useApp.getState().roomId!
  const books = demoBooks()
  const room = benchRoom(books, compare, { rows: 6, cols: 6 }, 15)
  // 3번 서가 뒷면은 비워 두어 이어서 스캔해 볼 수 있게 한다
  const cells = room.cells
    .filter((c) => !(c.shelfId === room.shelves[2].id && c.face === 'B'))
    .map((c, i, all) => ({ ...c, roomId, barcodes: [...c.barcodes], updatedAt: Date.now() - (all.length - i) * 60_000 }))
  for (const n of [10, 40, 90, 130]) cells[n].barcodes.splice(5, 1) // 확인 안 됨
  for (const [n, code] of [[20, 'X0001'], [75, 'X0002']] as const) cells[n].barcodes.push(code) // 목록에 없음
  cells[100].excludeSort = true
  await importBooks(books)
  await rememberListFile(new File([['등록번호,청구기호,서명', ...books.map((b) => `${b.barcode},${b.callNumber},${b.title}`)].join('\n')], '연습용 목록.csv', { type: 'text/csv' }))
  await db.shelves.bulkPut(room.shelves.map((s) => ({ ...s, roomId })))
  await db.cells.bulkPut(cells)
  await kvSet(RETURNED, [140, 3, 85, 30, 120, 55].map((n) => cells[n].barcodes[7])) // 반납 책 꽂기에서 스캔해 둔 책
  await selectRoom(roomId)
  return true
}
