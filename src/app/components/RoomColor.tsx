import { useLayoutEffect } from 'react'
import { cx } from '../../shared/ui'

// 자료실 색깔. 고르면 앱 색 전체가 바뀐다(index.css의 body.themed). 색을 고른 적 없는 자료실은 첫 색, 곧 원래 앱 색이다.
export const ROOM_COLORS = [
  ['파랑', '#4f86ef'],
  ['보라', '#9a70f0'],
  ['분홍', '#e2609d'],
  ['빨강', '#e5534b'],
  ['주황', '#ea7f35'],
  ['노랑', '#d6a312'],
  ['초록', '#4aa84f'],
  ['청록', '#12a3a0'],
  ['하늘', '#1f9fd6'],
  ['회색', '#8b909d'],
] as const

export const roomColor = (r?: { color?: string }) => r?.color ?? ROOM_COLORS[0][1]

// 새 자료실은 아직 쓰지 않은 색을 먼저 권한다
export const freshColor = (rooms: { color?: string }[]) => (ROOM_COLORS.find(([, c]) => !rooms.some((r) => roomColor(r) === c)) ?? ROOM_COLORS[0])[1]

// 앱 색을 자료실 색으로 바꾼다. color가 없으면 원래 앱 색으로 둔다
export function useRoomTheme(color?: string) {
  useLayoutEffect(() => {
    const { classList, style } = document.body
    const on = !!color && color !== ROOM_COLORS[0][1]
    classList.toggle('themed', on)
    if (on) style.setProperty('--theme', color)
  }, [color])
}

export function ColorPicker({ value, onChange }: { value: string; onChange: (color: string) => void }) {
  return (
    <div role="group" aria-label="자료실 색깔" className="flex flex-wrap gap-y-1">
      {ROOM_COLORS.map(([label, c]) => (
        <button
          key={c}
          type="button"
          aria-label={label}
          aria-pressed={c === value}
          title={label}
          onMouseDown={(e) => e.preventDefault()} // 이름 칸에서 커서가 빠지지 않게 한다
          onClick={() => onChange(c)}
          className="group/dot w-7 h-8 rounded-full grid place-items-center"
        >
          <span
            className={cx('w-5 h-5 rounded-full transition-[scale,box-shadow] duration-200', c === value ? 'scale-110' : 'group-hover/dot:scale-110')}
            style={{ background: c, boxShadow: c === value ? `0 0 0 2px var(--color-surface), 0 0 0 4px ${c}` : undefined }}
          />
        </button>
      ))}
    </div>
  )
}
