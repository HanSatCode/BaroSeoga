import { useMemo } from 'react'
import { useApp } from '../store'

// 스캔한 첫 책과 끝 책의 청구기호. 한 줄에 들어가게 '813.7 손64'처럼 저자기호 숫자까지만 적는다. 칸은 서가 순서로 들어 있고, 잘못 꽂힌 책은 빠져 있다
export function useSpan() {
  const books = useApp((s) => s.books)
  const ranges = useApp((s) => s.judgement.ranges)
  return useMemo(() => {
    const all = [...ranges.values()]
    return all.length ? [all[0][0], all.at(-1)![1]].map((b) => books.get(b)?.callNumber.match(/\d[\d.]*(\s+[^\d\s-]+\d+)?/)?.[0]).join(' ~ ') : ''
  }, [ranges, books])
}
