/** 최장 비감소 부분수열의 인덱스(오름차순). 인내 정렬 O(n log n), 같은 값을 허용하려고 upper bound를 쓴다 (FR-503). */
export function lisIndices<T>(items: T[], cmp: (a: T, b: T) => number): number[] {
  const tails: number[] = []
  const prev = new Int32Array(items.length)
  for (let i = 0; i < items.length; i++) {
    let lo = 0
    let hi = tails.length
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
