/** now를 then으로 되돌리려면 무엇을 다시 쓰고 지워야 하는지. 바뀌지 않은 항목은 같은 객체라 건너뛴다 */
export function diffById<T extends { id: string }>(now: Iterable<T>, then: Iterable<T>) {
  const a = new Map([...now].map((x) => [x.id, x]))
  const b = new Map([...then].map((x) => [x.id, x]))
  return { put: [...b.values()].filter((x) => a.get(x.id) !== x), del: [...a.keys()].filter((id) => !b.has(id)) }
}
