import { useEffect, useRef, useState } from 'react'
import { useApp, scan } from '../store'
import { QUESTS, code39, placed, type Quest } from '../quests'
import { AutoHeight, Icon, cx, nth } from '../../shared/ui'
import { beep } from '../../shared/feedback'

const NONE: string[] = []

// 튜토리얼 안내 창. 본문이 줄어들지 않게 화면마다 비어 있는 구석에 띄운다
export function Quests() {
  const s = useApp()
  const [step, setStep] = useState(0)
  const [cleared, setCleared] = useState(false) // 완료 표시를 보여 주는 동안. 그사이 상태가 바뀌어도 완료를 물리지 않는다
  const q: Quest | undefined = QUESTS[step]
  const ok = !!q?.done(s)
  useEffect(() => {
    if (!ok || cleared) return
    setCleared(true)
    beep('soundOn', useApp.getState().settings.volume, 0.25) // 스캔 소리와 겹치지 않게
  }, [ok, cleared])
  useEffect(() => {
    if (!cleared) return
    const t = setTimeout(() => {
      setCleared(false)
      setStep((n) => n + 1)
    }, 1200)
    return () => clearTimeout(t)
  }, [cleared])
  const stars = step + (cleared ? 1 : 0)
  const next = q?.codes?.find((b) => !placed(s, b))

  return (
    <section aria-label="튜토리얼" className="no-print">
      <Marker targets={q && !cleared ? q.targets : NONE} />
      <div
        key={String(s.page === 'start')}
        className={cx('fixed z-35 w-[max(320px,calc(28vw-14px))] rounded-2xl bg-soft border border-primary/40 shadow-lg animate-fade-up', s.page === 'start' ? 'left-6 bottom-4' : s.page === 'scan' ? 'right-6 bottom-12' : 'right-6 bottom-4')}
      >
        <AutoHeight>
          <div className="p-4">
            <div className="flex items-center gap-2">
              <p className="text-xs font-bold text-primary">{q ? `튜토리얼 ${step + 1} / ${QUESTS.length}` : '튜토리얼 완료'}</p>
              <p key={String(!q)} aria-hidden="true" className="flex stagger">
                {QUESTS.map((x, i) => (
                  <span key={x.title} style={nth(i)} className="inline-flex">
                    <Icon key={String(i < stars)} name="star" fill={i < stars} className={cx('!text-[16px]', i < stars ? 'text-mis animate-pop-in' : 'text-muted')} />
                  </span>
                ))}
              </p>
              {q && (
                <a href={location.pathname} className="btn-text h-7 px-2 text-xs ml-auto">
                  나가기
                </a>
              )}
            </div>
            <div key={step} className={cx('animate-fade-up transition-opacity duration-200', cleared && 'opacity-0 delay-1000')}>
              <div role="status" className="mt-1.5">
                <p className="font-bold">
                  {q ? q.title : '이제 실제 책을 스캔할 준비가 됐어요'}
                  {cleared && (
                    <span className="ml-2 inline-flex items-center gap-1 align-bottom text-ok animate-pop-in">
                      <Icon name="check_circle" className="!text-[20px]" fill /> 완료
                    </span>
                  )}
                </p>
                <p className="text-sm text-ink-2 mt-0.5">{q ? q.how : '자료실을 만들고 도서 목록을 불러오면 바로 시작할 수 있어요.'}</p>
              </div>
              {q?.codes && (
                <div className="mt-3 flex flex-col items-center gap-2">
                  <span className="w-[262px] h-[52px] flex items-center justify-center">
                    {next ? (
                      <button key={next} data-quest="code" aria-label={`${next} 스캔하기`} disabled={s.page !== 'scan'} onClick={() => void scan(next)} className="rounded-xl bg-white overflow-hidden animate-fade-in disabled:opacity-40">
                        <Barcode text={next} />
                      </button>
                    ) : (
                      <Icon name="check_circle" className="!text-[32px] text-ok animate-pop-in" fill />
                    )}
                  </span>
                  <span className="text-xs text-ink-2">
                    <span className="mono font-bold text-ink">{next ?? '다 스캔했어요'}</span> · {q.codes.filter((b) => placed(s, b)).length} / {q.codes.length}권
                  </span>
                </div>
              )}
              {!q && (
                <div className="mt-3 flex justify-end gap-2">
                  <button className="btn-ghost h-9 px-3 text-xs" onClick={() => location.reload()}>
                    처음부터 다시
                  </button>
                  <a href={location.pathname} className="btn-primary h-9 px-3 text-xs">
                    실제 화면으로 가기
                  </a>
                </div>
              )}
            </div>
          </div>
        </AutoHeight>
      </div>
    </section>
  )
}

// 지금 눌러야 할 곳만 밝게 두고 나머지는 어둡게 덮는다. 어두운 막은 안내 창 아래, 테두리는 안내 창 위에 있어서 창 안의 바코드도 가리킬 수 있다. 화면이 바뀌거나 밀려도 따라가게 자리를 계속 다시 잰다
function Marker({ targets }: { targets: string[] }) {
  const shade = useRef<HTMLSpanElement>(null)
  const ring = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    let id = 0
    let last: Element | null | undefined = null // 처음에는 가리킬 곳이 없어도 한 번은 지나가야 앞 단계의 테두리가 지워진다
    const follow = () => {
      id = requestAnimationFrame(follow)
      if (!shade.current || !ring.current) return
      const boxes = [shade.current, ring.current]
      const el = document.querySelector('[role=dialog]') ? undefined : targets.map((x) => document.querySelector(x)).find((x) => x?.getClientRects().length)
      if (el) {
        const r = el.getBoundingClientRect()
        for (const box of boxes) Object.assign(box.style, { left: `${r.left - 6}px`, top: `${r.top - 6}px`, width: `${r.width + 12}px`, height: `${r.height + 12}px` })
      }
      if (el === last) return
      last = el
      for (const box of boxes) box.style.opacity = el ? '1' : '0'
      el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
      // 다른 곳을 가리킬 때 테두리는 날아가지 않고 그 자리에서 나타난다. 막까지 다시 나타나면 화면이 번쩍여서 그대로 둔다
      ring.current.getAnimations().forEach((x) => x.cancel())
      if (el) ring.current.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, easing: 'ease' })
    }
    follow()
    return () => cancelAnimationFrame(id)
  }, [targets])
  return (
    <>
      <span ref={shade} aria-hidden="true" style={{ opacity: 0 }} className="fixed z-30 rounded-2xl shadow-[0_0_0_200vmax_rgb(0_0_0/0.45)] pointer-events-none transition-opacity duration-200" />
      <span ref={ring} aria-hidden="true" style={{ opacity: 0 }} className="fixed z-40 pointer-events-none transition-opacity duration-200">
        <span className="absolute inset-0 rounded-2xl ring-8 ring-sky/50 animate-pulse" />
        <span className="block w-full h-full rounded-2xl border-4 border-sky" />
      </span>
    </>
  )
}

// 스캐너로 읽히는 진짜 바코드. 어두운 화면에서도 흰 바탕에 검은 줄로 그려야 읽힌다
function Barcode({ text }: { text: string }) {
  const { bars, width } = code39(text)
  return (
    <svg aria-hidden="true" width={width * 2} height={52} viewBox={`0 0 ${width} 26`} preserveAspectRatio="none" shapeRendering="crispEdges" className="block">
      {bars.map((b) => (
        <rect key={b.x} x={b.x} y={2} width={b.w} height={22} />
      ))}
    </svg>
  )
}
