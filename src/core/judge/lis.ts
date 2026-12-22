/** 최장 비감소 부분수열의 인덱스(오름차순). 인내 정렬 O(n log n), 같은 값을 허용하려고 upper bound를 쓴다 (FR-503). */
export function lisIndices<T>(items: T[], cmp: (a: T, b: T) => number): number[] {
  const tails: number[] = []
  const prev = new Int32Array(items.length)
  for (let i = 0; i < items.length; i++) {
    let lo = 0
    let hi = tails.length
    // 서가는 거의 순서대로라 대부분 맨 뒤에 붙는다. 먼저 확인하면 비교 횟수가 십수 번에서 한 번으로 준다
    if (hi && cmp(items[tails[hi - 1]], items[i]) <= 0) lo = hi
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (cmp(items[tails[mid]], items[i]) <= 0) lo = mid + 1
      else hi = mid
    }
    prev[i] = lo > 0 ? tails[lo - 1] : -1
    tails[lo] = i
  }
  const out: number[] = []
  for (let k = tails.length ? tails[tails.length - 1] : -1; k >= 0; k = prev[k]) out.push(k)
  return out.reverse()
}
