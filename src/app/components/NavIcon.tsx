import type { CSSProperties } from 'react'
import { Icon, cx } from '../../shared/ui'

const pct = (n: number) => `${(n / 24) * 100}%`
// box 안쪽만 도려낸 나머지
const around = (box: number[]) => {
  const [l, t, r, b] = box.map(pct)
  return `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${l} ${t}, ${r} ${t}, ${r} ${b}, ${l} ${b}, ${l} ${t})`
}

// 상단 메뉴 아이콘. 같은 아이콘을 두 겹으로 겹치고 box 안과 밖으로 나눠, 화면을 옮길 때 한쪽만 움직인다. box는 24칸 눈금의 왼쪽·위·오른쪽·아래
const PARTS: Record<string, { box: number[]; motion: string; outside?: boolean }> = {
  library_books: { box: [5, 0, 24, 19], motion: 'animate-nav-stack', outside: true }, // 앞 책 뒤에서 책 더미가 펼쳐진다
  list_alt: { box: [6, 6, 18, 18], motion: 'animate-nav-rows' }, // 목록이 한 줄씩 적힌다
  assignment_return: { box: [7, 7, 17, 17], motion: 'animate-nav-back' }, // 화살표가 안으로 돌아온다
}

// 신착 책 아이콘. 반납 아이콘과 같은 틀에 화살표 대신 더하기를 넣어 짝을 맞춘다. 크기는 글자 크기를 따른다
export function ArrivalIcon({ className, active }: { className?: string; active?: boolean }) {
  return (
    <span aria-hidden="true" className={cx('relative w-[1em] h-[1em] shrink-0', className)}>
      <span className="absolute inset-0" style={{ clipPath: around(PARTS.assignment_return.box) }}>
        <Icon name="assignment_return" className="!text-[1em] !block" />
      </span>
      <span className={cx('absolute inset-0 flex items-center justify-center', active && 'animate-nav-plus')}>
        <Icon name="add" className="!text-[0.62em] [-webkit-text-stroke:0.06em]" />
      </span>
    </span>
  )
}

export function NavIcon({ name, active }: { name: string; active: boolean }) {
  const part = PARTS[name]
  const wrap = 'relative hidden xl:inline-block w-[18px] h-[18px] shrink-0'
  if (name === 'arrival') return <ArrivalIcon active={active} className="hidden xl:inline-block text-[18px]" />
  // 바코드는 빨간 스캔 선이 위에서 아래로 훑고 지나간다
  if (!part)
    return (
      <span className={wrap}>
        <Icon name={name} className="!text-[18px] !block" />
        {active && <span aria-hidden="true" className="absolute -inset-x-0.5 top-0 h-[2px] rounded-full bg-bad animate-nav-laser" />}
      </span>
    )
  const [l, t] = part.box.map(pct)
  const inside: CSSProperties = { clipPath: `inset(${t} ${pct(24 - part.box[2])} ${pct(24 - part.box[3])} ${l})` }
  const outside: CSSProperties = { clipPath: around(part.box) }
  return (
    <span className={wrap}>
      <span className="absolute inset-0" style={part.outside ? inside : outside}>
        <Icon name={name} className="!text-[18px] !block" />
      </span>
      <span className={cx('absolute inset-0', active && part.motion)} style={part.outside ? outside : inside}>
        <Icon name={name} className="!text-[18px] !block" />
      </span>
    </span>
  )
}
