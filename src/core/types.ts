import type { Move } from './judge/cell'

export type RoomType = 'domestic' | 'foreign' // 표시용. 기능과 정렬 규칙은 같다

export interface Room {
  id: string
  name: string
  type: RoomType
  createdAt: number
}

export interface AuthorKey {
  script: 0 | 1 // 한글 0, 영문 1 → 한글이 먼저 (FR-303)
  head: string // ㅈ / L
  digits: string // 462 / 478 — 소수로 비교한다
  tail: string // ㅅ / w이 — 화면용. 비교는 아래 셋으로 나눠 한다
  work: string // 서명기호 ㅅ / w (rank()로 바꾼 비교용 글자)
  edition: number // 판차. p3윤 → 3, 없으면 0
  rest: string // 번역자 등 나머지. 이 (rank()로 바꾼 비교용 글자)
}

// 설정에 따라 달라지는 값(별치기호 순위, 저자기호 숫자 방식)은 넣지 않는다. 설정을 바꿔도 다시 계산할 필요가 없다.
export interface SortKey {
  prefix: string // 별치기호
  classNo: number
  author: AuthorKey
  year: number // 없으면 0
  pubYear: number // 연도 기호가 없을 때 대신 비교할 출판년. 모르면 0
  volume: string // V36, V상 → '36', '상'
  extra: string // 부록, Pt.1, 연도 뒤 글자(-2002A) 등 권차처럼 책을 가르는 나머지
  copy: number // 없으면 1
  raw: string
}

export interface Book {
  barcode: string
  callNumber: string // 별치기호 + 청구기호 + VOLCOPY
  title: string
  pubYear?: number // 목록의 출판년
  key: SortKey
  source: 'list' | 'manual' | 'new' // new: 신착DB에 있고 아직 반영하지 않은 책. 도서 목록에 반영하면 list로 바뀐다
  listed?: true // 도서 목록에도 있는 신착 책
  arrived?: true // 도서 목록에 반영한 신착 책. 목록 파일에는 없을 수 있어 목록을 다시 불러와도 남긴다
  addedAt?: number
  roomIds?: string[] // 어느 자료실 목록으로 불러왔는지(같은 목록을 여러 자료실이 쓸 수 있다). 직접 추가한 책은 추가한 자료실
  roomId?: string // 예전 버전이 저장한 값. roomsOf()로 읽는다
}

export interface Shelf {
  id: string
  roomId: string
  no: number
  rows: number
  cols: number
  faces: 1 | 2
}

export type Face = 'A' | 'B'

export interface CellRef {
  shelfId: string
  face: Face
  row: number
  col: number
}

export interface Cell extends CellRef {
  id: string
  roomId: string
  status: 'scanning' | 'done' | 'empty'
  excludeSort: boolean
  barcodes: string[]
  fixed?: Move[] // 이 칸에서 찾아 옮긴 책. 누적 결과에서 센다
  updatedAt: number
}

export interface Adjustment {
  id: string
  roomId: string
  fromCellId: string
  toCellId: string
  barcodes: string[]
  toFront: boolean // 받는 칸 앞에 붙였는지(이 칸 → 다음 칸) 뒤에 붙였는지(다음 칸 → 이 칸)
  at: number
}

export interface Inspection {
  id: string
  roomId: string
  startedAt: number
  archivedAt?: number
}

export interface Settings {
  defaultShelfSize: { rows: number; cols: number }
  cumulative: boolean // 결과보기에서 이미 옮기거나 추가한 책까지 센다
  volume: number // 0~1
  autoBackup: { enabled: boolean; interval: 'cell' | 10 | 30 | 60 }
  autoUpdate: boolean // 새 버전을 조용한 순간에 저절로 적용
}

export const DEFAULT_SETTINGS: Settings = {
  defaultShelfSize: { rows: 6, cols: 6 },
  cumulative: false,
  volume: 0.7,
  autoBackup: { enabled: false, interval: 'cell' },
  autoUpdate: true,
}
