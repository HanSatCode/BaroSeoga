// 시작 화면 스캔 현황(RoomMap)의 크기를 정한다. 단위는 px이고 블럭 한 변에는 블럭 사이 간격 1px이 들어 있다
const MAX = 44 // 서가가 적을 때도 블럭이 이보다 커지지 않게
const MIN = 6 // 이보다 작아질 만큼 많으면 스크롤한다

// rows×cols 덩어리 count개를 w×h 상자에 이어 붙일 때 한 줄에 놓을 덩어리 수와 블럭 한 변. 다 들어가는 배치 중 블럭이 가장 큰 것을 고른다
export function fitFaces(w: number, h: number, count: number, rows: number, cols: number) {
  let best = { perLine: Math.max(1, Math.min(count, Math.floor(w / (cols * MIN)))), size: MIN }
  for (let n = 1; n <= count; n++) {
    const size = Math.floor(Math.min(MAX, w / (n * cols), h / (Math.ceil(count / n) * rows)))
    if (size > best.size) best = { perLine: n, size }
  }
  return best
}
