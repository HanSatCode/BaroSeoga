// 꽂을 자리 안내(core/judge/text)를 줄마다 꾸민다. color는 기준 책이 지금 칸에 있을 때 그 책의 책등 색
export function SpotLines({ text, color }: { text: string; color?: string }) {
  const lines = text.split('\n')
  if (lines.length < 2) return text
  const [, steps, beside] = /^(\d+권 [앞뒤]|이 칸) \/ (.*)/.exec(lines[0]) ?? [] // 같은 칸이면 기준 책까지 한 줄이다
  const near = beside ?? (lines.length > 2 ? lines[1] : '')
  const at = near.lastIndexOf(' - ')
  return (
    <span className="block break-keep">
      {!steps && <span className="block font-bold">{lines[0]}</span>}
      {near && (
        // 한 줄에 다 안 들어가면 책 이름만 줄인다. 청구기호는 서가에서 찾을 때 필요해 끝까지 보여 준다
        <span className="flex items-baseline whitespace-pre">
          {steps && <span className="shrink-0 font-bold">{steps} / </span>}
          <span className="min-w-0 flex items-baseline font-semibold text-ink" style={color ? { color: `oklch(from ${color} var(--name-l, 0.5) c h)` } : undefined}>
            <span className="min-w-0 truncate">{at < 0 ? near : near.slice(0, at)}</span>
            {at >= 0 && <span className="shrink-0 mono text-[0.86em]">{near.slice(at)}</span>}
          </span>
        </span>
      )}
      <span className="block font-normal text-ink-2">{lines.at(-1)}</span>
    </span>
  )
}
