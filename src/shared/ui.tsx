import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { create } from 'zustand'

// 안의 내용이 커지거나 줄면 박스 높이가 부드럽게 따라간다. CSS만으로는 내용 변화에 따른 높이 변화를 애니메이션할 수 없어서 높이를 재서 넣는다.
export function AutoHeight({ children, pad }: { children: ReactNode; pad?: boolean }) {
  const inner = useRef<HTMLDivElement>(null)
  const [h, setH] = useState<number>()
  useLayoutEffect(() => {
    const el = inner.current!
    const ro = new ResizeObserver(() => setH(el.offsetHeight))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return (
    // pad: 그림자·들뜸 효과가 잘리지 않게 안쪽 여백을 두고 바깥 여백으로 되돌린다
    <div className={cx('overflow-hidden transition-[height] duration-300 ease-[var(--ease-out)]', pad && '-m-2')} style={{ height: h }}>
      <div ref={inner} className={cx(pad && 'p-2')}>{children}</div>
    </div>
  )
}

// 차례로 나타나는 목록의 순번 (.stagger 안에서)
export const nth = (i: number) => ({ '--i': i }) as CSSProperties

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')

export function Icon({ name, className, fill }: { name: string; className?: string; fill?: boolean }) {
  return (
    <span aria-hidden="true" className={cx('material-symbols-outlined shrink-0', className)} style={fill ? { fontVariationSettings: "'FILL' 1" } : undefined}>
      {name}
    </span>
  )
}

// 닫힐 때도 애니메이션이 끝날 때까지 남겨 둔다.
export function usePresence(show: boolean, ms = 180) {
  const [mounted, setMounted] = useState(show)
  useEffect(() => {
    if (show) return setMounted(true)
    const t = setTimeout(() => setMounted(false), ms)
    return () => clearTimeout(t)
  }, [show, ms])
  return { mounted: mounted || show, leaving: mounted && !show }
}

// 꾹 눌러야 실행되는 버튼. 되돌릴 수 없는 삭제를 실수로 누르지 않게. 누르는 동안 연한 빨강 위로 진한 빨강이 차오르고, 찬 부분의 글씨는 흰색이 된다.
export function HoldButton({ onHold, ms = HOLD_MS, className, children, label }: { onHold: () => unknown; ms?: number; className?: string; children: ReactNode; label: string }) {
  const [held, setHeld] = useState(false)
  const timer = useRef<number>(undefined)
  useEffect(() => () => clearTimeout(timer.current), []) // 누르던 중 Esc로 창이 닫히면 버튼이 사라져 손을 떼도 stop이 안 불린다
  const start = () => {
    if (held) return // 실행이 끝나기 전에 다시 눌러 두 번 돌지 않게
    setHeld(true)
    timer.current = window.setTimeout(async () => {
      timer.current = undefined
      try {
        await onHold() // 끝까지 찬 채로 두었다가 지운 뒤에 비운다
      } finally {
        setHeld(false)
      }
    }, ms)
  }
  const stop = () => {
    if (timer.current === undefined) return
    clearTimeout(timer.current)
    timer.current = undefined
    setHeld(false)
    toast('끝까지 꾹 눌러 주세요')
  }
  return (
    <button
      type="button"
      className={cx('relative overflow-hidden select-none bg-bad-bg text-bad ring-1 ring-inset ring-bad/30 hover:ring-bad/60', className)}
      onPointerDown={(e) => e.button === 0 && start()}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && !e.repeat && (e.preventDefault(), start())}
      onKeyUp={(e) => (e.key === 'Enter' || e.key === ' ') && stop()}
      onContextMenu={(e) => e.preventDefault()}
      aria-label={`${label} (꾹 누르기)`}
      title={`꾹 눌러서 ${label}`}
    >
      <span className="relative inline-flex items-center justify-center gap-1">{children}</span>
      {
        // 같은 글씨를 흰색으로 한 겹 더 두고, 차오른 만큼만 보이게 잘라 경계에서 글씨 색이 바뀐다
      }
      <span
        aria-hidden
        className="absolute inset-0 bg-bad text-white flex items-center justify-center pointer-events-none"
        style={{ clipPath: `inset(0 ${held ? 0 : 100}% 0 0)`, transition: held ? `clip-path ${ms}ms linear` : 'clip-path 250ms var(--ease-out)' }}
      >
        <span className="inline-flex items-center justify-center gap-1">{children}</span>
      </span>
    </button>
  )
}

// 삭제 경고 창. 내용을 읽고 "삭제"를 꾹 눌러야 지워진다.
// 꾹 눌러야 실행되는 확인 창. action은 버튼 글자·아이콘(기본: 삭제)
// 꾹 눌러 지우는 버튼은 모두 3초
export const HOLD_MS = 3000

export function ConfirmDialog(p: { open: boolean; title: string; message: ReactNode; onConfirm: () => unknown; onClose: () => void; holdMs?: number; action?: { label: string; icon: string } }) {
  const action = p.action ?? { label: '삭제', icon: 'delete' }
  const [busy, setBusy] = useState(false)
  return (
    <Modal
      open={p.open}
      onClose={() => busy || p.onClose()} // 실행하는 동안 창이 닫히면 끝난 줄 안다
      busy={busy}
      title={p.title}
      icon="warning"
      footer={
        <>
          <button className="btn-text h-10 px-4 text-sm" disabled={busy} onClick={p.onClose}>
            그만두기
          </button>
          <HoldButton
            className="btn h-10 px-5 text-sm"
            label={action.label}
            ms={p.holdMs}
            onHold={async () => {
              setBusy(true)
              await new Promise((r) => setTimeout(r, 50)) // 책이 많으면 화면이 잠깐 멈춘다. 그 전에 기다려 달라는 표시부터 그린다
              try {
                await p.onConfirm()
                p.onClose()
              } catch (e) {
                toast(`끝내지 못했어요: ${e instanceof Error ? e.message : e}`, 'bad')
              } finally {
                setBusy(false)
              }
            }}
          >
            {busy ? (
              <>
                <Spinner className="!w-4 !h-4 mr-1" /> 잠시만 기다려 주세요
              </>
            ) : (
              <>
                <Icon name={action.icon} className="!text-[16px]" /> {(p.holdMs ?? HOLD_MS) / 1000}초 동안 눌러서 {action.label}
              </>
            )}
          </HoldButton>
        </>
      }
    >
      <p inert={busy} className="text-sm text-ink-2 leading-6">{p.message}</p>
    </Modal>
  )
}

export function Modal(props: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; wide?: boolean; footer?: ReactNode; icon?: string; busy?: boolean }) {
  const { mounted, leaving } = usePresence(props.open)
  const { onClose } = props
  useEffect(() => {
    if (!props.open) return
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [props.open, onClose])
  if (!mounted) return null
  return (
    <div className="fixed inset-0 z-50 grid place-items-center p-4">
      <div className={cx('absolute inset-0 bg-black/30', leaving ? 'animate-scrim-out' : 'animate-scrim-in')} onClick={onClose} />
      <section
        role="dialog"
        aria-modal="true"
        aria-label={typeof props.title === 'string' ? props.title : undefined}
        className={cx('relative card w-full max-h-[90vh] flex flex-col', props.wide ? 'max-w-3xl' : 'max-w-md', leaving ? 'animate-modal-out' : 'animate-modal-in')}
      >
        <header className="flex items-center gap-2.5 px-5 pt-5 pb-3">
          {props.icon && (
            <span className="w-8 h-8 rounded-[10px] bg-soft text-primary inline-flex items-center justify-center shrink-0">
              <Icon name={props.icon} />
            </span>
          )}
          <h2 className="text-lg font-bold flex-1">{props.title}</h2>
          <button className="btn-text w-8 h-8 !rounded-full" disabled={props.busy} onClick={onClose} aria-label="닫기">
            <Icon name="close" />
          </button>
        </header>
        <div className="px-5 pb-5 overflow-y-auto flex-1">{props.children}</div>
        {props.footer && <footer className="px-5 py-4 border-t border-line flex justify-end gap-2">{props.footer}</footer>}
      </section>
    </div>
  )
}

export function Drawer(props: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const { mounted, leaving } = usePresence(props.open, 200)
  if (!mounted) return null
  return (
    <div className="fixed inset-0 z-50">
      <div className={cx('absolute inset-0 bg-black/25', leaving ? 'animate-scrim-out' : 'animate-scrim-in')} onClick={props.onClose} />
      <aside role="dialog" aria-modal="true" aria-label={props.title} className={cx('absolute right-0 top-0 h-full w-full max-w-md bg-surface shadow-2xl flex flex-col', leaving ? 'animate-drawer-out' : 'animate-drawer-in')}>
        <header className="flex items-center gap-2 px-5 h-16 border-b border-line">
          <h2 className="text-lg font-bold flex-1">{props.title}</h2>
          <button className="btn-text w-9 h-9 !rounded-full" onClick={props.onClose} aria-label="닫기">
            <Icon name="close" />
          </button>
        </header>
        <div className="flex-1 overflow-y-auto p-5 stagger">{props.children}</div>
      </aside>
    </div>
  )
}

// 선택된 칸 아래로 흰 알약이 미끄러져 가는 탭/세그먼트
export function Segmented<T extends string>(props: { value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void; className?: string; size?: 'sm' | 'md' }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pill, setPill] = useState<{ x: number; w: number } | null>(null)
  useLayoutEffect(() => {
    const el = ref.current?.querySelector<HTMLElement>('[aria-pressed="true"]')
    if (el) setPill({ x: el.offsetLeft, w: el.offsetWidth })
  }, [props.value, props.options.length])
  return (
    <div ref={ref} className={cx('relative inline-flex p-1 rounded-xl bg-line', props.className)}>
      {pill && (
        <span
          className="absolute top-1 bottom-1 rounded-[9px] bg-surface shadow-sm transition-[transform,translate,scale,width] duration-300 ease-[var(--ease-out)]"
          style={{ transform: `translateX(${pill.x - 4}px)`, width: pill.w, left: 4 }}
        />
      )}
      {props.options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === props.value}
          onClick={() => props.onChange(o.value)}
          className={cx(
            'relative z-10 rounded-[9px] font-semibold transition-colors duration-200',
            props.size === 'md' ? 'px-4 py-2 text-sm' : 'px-3 py-1 text-xs',
            o.value === props.value ? 'text-primary' : 'text-ink-2 hover:text-ink',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Spinner({ className }: { className?: string }) {
  return <span className={cx('inline-block w-5 h-5 rounded-full border-2 border-current border-r-transparent animate-spin', className)} />
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)} className={cx('relative w-11 h-6 rounded-full transition-colors duration-300 shrink-0', checked ? 'bg-primary' : 'bg-line-2')}>
      <span className={cx('absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-surface shadow transition-transform duration-300 ease-[var(--ease-spring)]', checked && 'translate-x-5')} />
    </button>
  )
}

// 0에서 목표값까지 부드럽게 세어 올라가는 숫자
export function useCountUp(target: number, ms = 700) {
  const [v, setV] = useState(0)
  const from = useRef(0)
  useEffect(() => {
    const start = performance.now()
    const a = from.current
    let raf = 0
    const tick = (t: number) => {
      const k = Math.min(1, Math.max(0, t - start) / ms) // 프레임 시각 t가 start보다 이를 수 있다. 음수가 되면 숫자가 거꾸로 튄다
      const cur = a + (target - a) * (1 - Math.pow(1 - k, 3))
      from.current = cur
      setV(cur)
      if (k < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [target, ms])
  return v
}

// 값이 바뀌면 이전 값에서 새 값까지 숫자가 세어 올라간다(내려간다)
export function CountUp({ value, ms = 500 }: { value: number; ms?: number }) {
  return <>{Math.round(useCountUp(value, ms)).toLocaleString()}</>
}

// ───── 토스트 ─────
interface Toast {
  id: number
  text: string
  tone: 'info' | 'ok' | 'bad'
  leaving?: boolean
}
const useToasts = create<{ list: Toast[] }>(() => ({ list: [] }))
let seq = 0
export function toast(text: string, tone: Toast['tone'] = 'info') {
  const id = ++seq
  useToasts.setState((s) => ({ list: [...s.list.slice(-2), { id, text, tone }] }))
  setTimeout(() => useToasts.setState((s) => ({ list: s.list.map((t) => (t.id === id ? { ...t, leaving: true } : t)) })), 3200)
  setTimeout(() => useToasts.setState((s) => ({ list: s.list.filter((t) => t.id !== id) })), 3450)
}

// bottom: 아래에 큰 단추가 있는 화면(모바일 가이드)은 그 위로 띄운다
export function Toasts({ bottom = 'bottom-5' }: { bottom?: string }) {
  const list = useToasts((s) => s.list)
  return (
    <div className={cx('fixed left-1/2 -translate-x-1/2 z-[60] w-max max-w-[calc(100vw-2rem)] flex flex-col items-center gap-2 pointer-events-none', bottom)} role="status" aria-live="polite">
      {list.map((t) => (
        <div
          key={t.id}
          className={cx(
            'flex items-center gap-2.5 rounded-2xl px-6 py-4 text-[17px] leading-6 font-semibold shadow-lg',
            t.tone === 'bad' ? 'bg-bad text-white' : 'bg-ink text-page',
            t.leaving ? 'animate-toast-out' : 'animate-toast-in',
          )}
        >
          <Icon name={t.tone === 'bad' ? 'error' : t.tone === 'ok' ? 'check_circle' : 'info'} className="!text-[24px] shrink-0" />
          {t.text}
        </div>
      ))}
    </div>
  )
}

// 진행 막대: 너비가 부드럽게 늘어난다
export function Progress({ value, label, className }: { value: number; label: string; className?: string }) {
  const pct = Math.round(Math.max(0, Math.min(1, value)) * 100)
  return (
    <div className={cx('w-full h-1.5 rounded-full bg-line-2 overflow-hidden', className)} role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      <div className="h-full rounded-full bg-primary transition-[width] duration-700 ease-[var(--ease-out)]" style={{ width: `${pct}%` }} />
    </div>
  )
}
