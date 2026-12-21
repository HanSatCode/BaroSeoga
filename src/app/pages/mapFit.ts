// 자료실 지도(RoomMap)의 서가 배치. 상자 크기에 맞춰 서가를 몇 줄로 놓을지 정한다.
// 아래 수치는 RoomMap 마크업의 간격·글자 높이(px)와 맞춰 둔 값이다
const GAP_X = 12 // gap-3
const GAP_Y = 12 // gap-3
const FACE_GAP = 8 // 앞·뒷면 사이 gap-2
const FACE_PAD = 12 // p-1.5 양쪽
const CELL_GAP = 2
const SHELF_HEAD = 16 + 6 // 'n번 서가' 글자 + gap-1.5
const FACE_HEAD = 10 + 4 // '앞면' 글자 + gap-1
export const MAX_CELL = 44 // 서가가 적어도 칸이 이보다 커지지 않게
const MIN_CELL = 10 // 이보다 작아질 만큼 많으면 스크롤한다
const MAX_PER_LINE = 4 // 한 줄에 서가는 4개까지. 넘치면 스크롤한다

/** 서가 한 개 폭이 trackW일 때 칸 한 개 폭 */
export const cellWidth = (trackW: number, cols: number) => ((trackW - FACE_GAP) / 2 - FACE_PAD - CELL_GAP * (cols - 1)) / cols

/** 칸 폭이 cell일 때 서가 한 개 폭 */
export const trackWidth = (cell: number, cols: number) => 2 * (cell * cols + CELL_GAP * (cols - 1) + FACE_PAD) + FACE_GAP

/**
 * 서가 count개를 w×h 상자에 다 보이게 놓을 때 한 줄에 몇 개 놓을지.
 * 칸이 가장 커지는(= 줄 수가 가장 적은) 배치를 고르고, 어떻게 해도 안 들어가면 칸이 너무 작아지지 않는 선에서 많이 놓고 스크롤한다
 */
export function fitColumns(w: number, h: number, count: number, rows: number, cols: number): number {
  if (count <= 1 || w <= 0 || h <= 0) return 1
  let fallback = 1
  for (let n = 1; n <= Math.min(count, MAX_PER_LINE); n++) {
    const cell = cellWidth((w - GAP_X * (n - 1)) / n, cols)
    if (cell < MIN_CELL) break
    fallback = n
    const shelfH = SHELF_HEAD + FACE_PAD + FACE_HEAD + rows * Math.min(cell, MAX_CELL) + CELL_GAP * (rows - 1) // 칸은 정사각형이라 높이 = 폭
    const lines = Math.ceil(count / n)
    if (lines * shelfH + GAP_Y * (lines - 1) <= h) return n
  }
  return fallback
}
