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
  digits: string // 462 / 478 — 정수·소수 비교는 규칙에 따라 비교할 때 정한다
  tail: string // ㅅ / w이
}

// 설정에 따라 달라지는 값(별치기호 순위, 저자기호 숫자 방식)은 넣지 않는다. 설정을 바꿔도 다시 계산할 필요가 없다.
export interface SortKey {
  prefix: string // 별치기호
  classNo: number
  author: AuthorKey
  year: number // 없으면 0
  volume: string // V36, V상 → '36', '상'
  copy: number // 없으면 1
  extra: string
  raw: string
}

export interface Book {
  barcode: string
  callNumber: string // 별치기호 + 청구기호 + VOLCOPY
  title: string
  key: SortKey
  source: 'list' | 'manual'
  addedAt?: number
  roomId?: string // 도서 목록 책: 어느 자료실 목록으로 불러왔는지. 다시 불러올 때 그 자료실 목록만 바꾼다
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

export interface SortRules {
  authorNumber: 'integer' | 'decimal' // FR-302
  prefixes: string[] // 별치기호 순서, FR-305
}

export interface Settings extends SortRules {
  defaultShelfSize: { rows: number; cols: number }
  skipBottomRow: boolean
  faceOrder: 'AB-next' | 'A-all-then-B'
  crowdedThreshold: number
  volume: number // 0~1
  autoBackup: { enabled: boolean; interval: 'cell' | 10 | 30 | 60 }
  autoUpdate: boolean // 새 버전을 조용한 순간에 저절로 적용
}

export const DEFAULT_SETTINGS: Settings = {
  defaultShelfSize: { rows: 6, cols: 6 },
  skipBottomRow: false,
  faceOrder: 'AB-next',
  authorNumber: 'integer',
  prefixes: [],
  crowdedThreshold: 5,
  volume: 0.7,
  autoBackup: { enabled: false, interval: 'cell' },
  autoUpdate: true,
}
