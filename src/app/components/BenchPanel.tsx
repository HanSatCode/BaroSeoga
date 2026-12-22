import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { flushSync } from 'react-dom'
import { Icon, Spinner, cx } from '../../shared/ui'
import { beep } from '../../shared/feedback'
import { compare } from '../../core/callnumber/compare'
import { benchRoom } from '../../core/bench'
import { analyze } from '../../core/input/importer'
import { timeBookSave } from '../../db/schema'
import type { Cell } from '../../core/types'
import { benchScan, benchShow, enterBench, useApp } from '../store'
import { importDefaults, readInWorker } from './ImportDialog'

interface BenchRecord {
  at: number
  file: string
  books: number
  loadMs: number // 파일 읽기 + 책 정보 분석 + 저장
  scanMs: number // 목록을 다 꽂은 자료실에서 한 권 찍을 때
}
/** 측정 기록. 새로고침하면 사라진다 */
export const benchHistory: BenchRecord[] = []
export const fmtMs = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(1)}초` : `${ms < 10 ? ms.toFixed(1) : Math.round(ms)} ms`)

const STEPS = ['파일 읽기', '책 정보 분석', '저장', '스캔'] as const
const GOAL = 200 // 스캔 응답 목표 0.2초 (NFR-03)
const DURATION = 60_000 // 스캔은 이 시간 안팎에 끝나게 한 번에 꽂는 권수를 맞춘다. 목록이 작으면 한 권씩 찍고 더 일찍 끝난다
const PACE = 40 // 빨라도 한 번에 이만큼은 머문다(ms). 재는 시간에는 넣지 않는다
const WRONG_EVERY = 700 // 틀린 책은 이 간격(ms)으로 알린다
const POINTS = 60 // 그래프 점 수
type Look = 'line-2' | 'primary' | 'ok' | 'mis' | 'other' // 칸 색. index.css의 --color-* 이름
interface Point {
  books: number
  ms: number
}
interface View {
  step: number // 지금 도는 단계. STEPS.length면 끝
  times: number[]
  total: number // 목록의 책 수
  looks: Look[]
  points: Point[]
  error?: string
}
const START: View = { step: 0, times: [], total: 0, looks: [], points: [] }
const wait = (ms = 0) => new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r, ms)))

/**
 * 스캔 화면을 가상 자료실로 바꿔 도서 목록의 책을 실제로 찍어 보이고, 화면 아래에서 단계별 시간을 보여 준다.
 * 화면 상태와 임시 저장소만 써서 지금 목록과 스캔 기록은 건드리지 않는다. 닫으면 보던 화면으로 돌아간다.
 */
export function BenchPanel({ file, onClose }: { file: File; onClose: () => void }) {
  const [view, setView] = useState(START)
  const [round, setRound] = useState(0) // 다시 재기

  useEffect(() => enterBench(), [])
  useEffect(() => {
    const stop = new AbortController() // 취소하거나 닫으면 멈춘다
    run(file, stop.signal, (patch) => !stop.signal.aborted && setView((v) => ({ ...v, ...patch }))).catch(
      (e) => !stop.signal.aborted && setView((v) => ({ ...v, error: e instanceof Error ? e.message : String(e) })),
    )
    return () => stop.abort()
  }, [round, file])

  const { step, times, total, looks, points, error } = view
  const last = points.at(-1)
  const finished = step === STEPS.length
  return (
    // role=dialog: 스캔 화면의 단축키와 입력 칸 자동 초점이 이 창이 떠 있는 동안 멈춘다
    <section role="dialog" aria-label="성능 테스트" className="card mx-6 mb-3 p-3 flex flex-col gap-2 shrink-0 no-print animate-fade-up">
      <header className="flex items-center gap-2.5 min-w-0">
        <Icon name="speed" className="text-primary" />
        <h2 className="font-bold shrink-0">성능 테스트</h2>
        <p className={cx('text-sm truncate flex-1', error ? 'text-bad font-semibold' : 'text-ink-2')} role="status">
          {error
            ? `재지 못했어요: ${error}`
            : finished && last
              ? `목록 불러오기 ${fmtMs(times[0] + times[1] + times[2])} · 한 권 찍을 때 ${fmtMs(last.ms)} · 초당 최대 ${Math.floor(1000 / Math.max(last.ms, 1)).toLocaleString()}권`
              : ['목록을 읽고 있어요', '책 정보를 정리하고 있어요', '임시 저장소에 저장하고 있어요', `첫 칸부터 차례로 꽂고 있어요 · ${looks.filter((l) => l !== 'line-2').length.toLocaleString()} / ${looks.length.toLocaleString()}칸`][step]}
        </p>
        {finished || error ? (
          <>
            <button className="btn-ghost h-9 px-3.5 text-sm" onClick={() => setRound(round + 1)}>
              <Icon name="replay" className="!text-[18px]" /> 다시 재기
            </button>
            <button className="btn-primary h-9 px-4 text-sm" onClick={onClose}>
              닫기
            </button>
          </>
        ) : (
          <button className="btn-ghost h-9 px-4 text-sm" onClick={onClose}>
            취소
          </button>
        )}
      </header>
      <div className="grid gap-3 lg:grid-cols-[minmax(320px,28%)_minmax(0,1fr)_minmax(320px,28%)]">
        <ol className="grid grid-cols-2 gap-2">
          {STEPS.map((label, i) => {
            const running = i === step && !error
            const ms = i === 3 ? last?.ms : times[i]
            return (
              <li key={label} className={cx('rounded-xl px-3 py-1.5 border-2 flex flex-col justify-center transition-colors duration-300', running ? 'border-primary bg-soft' : 'border-transparent bg-tile')}>
                <span className={cx('flex items-center gap-1.5 text-xs font-semibold', running ? 'text-primary' : 'text-ink-2')}>
                  {running ? <Spinner className="!w-3.5 !h-3.5" /> : <Icon name={i < step ? 'check_circle' : 'radio_button_unchecked'} className={cx('!text-[16px]', i < step ? 'text-ok' : 'text-muted')} />}
                  {label}
                </span>
                <span className="mono text-base leading-5 font-bold">{ms !== undefined ? fmtMs(ms) : running ? <Elapsed /> : '–'}</span>
              </li>
            )
          })}
        </ol>
        <TimeChart points={points} total={total} />
        <figure className="tile p-2.5 flex flex-col gap-1.5 min-w-0">
          <CellMap looks={looks} />
          <figcaption className="flex items-center gap-x-2.5 text-[11px] text-ink-2 whitespace-nowrap overflow-hidden">
            {(step < 3 ? [['bg-primary', '저장한 책']] : [['bg-ok', '정상'], ['bg-mis', '순서 틀림'], ['bg-other', '다른 칸']]).map(([c, l]) => (
              <span key={l} className="inline-flex items-center gap-1">
                <span className={cx('w-2.5 h-2.5 rounded-sm', c)} />
                {l}
              </span>
            ))}
            {step >= 3 && <span className="text-muted truncate">틀린 책은 시험용이에요</span>}
          </figcaption>
        </figure>
      </div>
    </section>
  )
}

async function run(file: File, signal: AbortSignal, show: (v: Partial<View>) => void) {
  show({ ...START, error: undefined })
  const size = useApp.getState().settings.defaultShelfSize
  benchShow({ shelves: [{ id: 'bench0', roomId: 'bench', no: 1, ...size, faces: 2 }], cells: new Map(), current: { shelfId: 'bench0', face: 'A', row: 1, col: 1 }, result: null })
  const times: number[] = []
  const next = async (ms: number) => {
    signal.throwIfAborted()
    times.push(ms)
    show({ step: times.length, times: [...times] })
    await wait()
    signal.throwIfAborted()
  }

  let t = performance.now()
  const rows = await readInWorker(file)
  await next(performance.now() - t)

  t = performance.now()
  const d = importDefaults(rows)
  const { books } = analyze(rows, d.headerRow, d.mapping, { types: d.types, locations: null })
  const ms = performance.now() - t
  if (d.missing.length) throw new Error('등록번호·청구기호·서명 열을 찾지 못했어요')
  if (!books.length) throw new Error('목록에 책이 없어요')
  const room = benchRoom(books, compare, size)
  const all = room.cells
  show({ total: books.length, looks: all.map(() => 'line-2') })
  await next(ms)

  const saveMs = await timeBookSave(books, (n) => {
    signal.throwIfAborted() // 던지면 저장이 멈추고 임시 저장소도 지워진다
    show({ looks: all.map((_, i) => (i < (all.length * n) / books.length ? 'primary' : 'line-2')) })
  })
  show({ looks: all.map(() => 'line-2') })
  await next(saveMs)

  const byCode = new Map(books.map((b) => [b.barcode, b]))
  const lookOf = (c: Cell): Look => {
    const { verdicts } = useApp.getState().judgement
    const kinds = c.barcodes.map((b) => verdicts.get(b)?.kind)
    return kinds.includes('otherCell') ? 'other' : kinds.includes('misordered') ? 'mis' : 'ok'
  }
  // 첫 칸부터 마지막 칸까지 모든 책을 차례로 꽂는다. 스캔 한 번은 권수와 상관없이 자료실 전체를 다시 판정하므로,
  // 여러 권을 한 번에 꽂아도 걸리는 시간은 그만큼 찬 자료실에서 한 권 찍는 시간과 같다
  benchShow({ books: byCode, shelves: room.shelves, cells: new Map(), current: all[0] })
  const points: Point[] = []
  const order = new Map(all.map((c, i) => [c.id, i]))
  let looks: Look[] = all.map(() => 'line-2')
  let samples: number[] = []
  let placed = 0
  let at = 0 // 지금 칸
  let inCell = 0 // 지금 칸에 꽂은 권수
  let turn: 'otherCell' | 'misordered' = 'otherCell' // 다음에 알릴 틀린 책
  let wrongAt = -Infinity // 틀린 책을 마지막으로 알린 때
  let lap = PACE // 한 번 도는 데 걸리는 시간(그리는 시간 포함)
  const begin = performance.now()
  while (placed < books.length) {
    const lapStart = performance.now()
    const left = Math.max(DURATION - (lapStart - begin), lap * 20)
    const goal = Math.min(books.length, placed + Math.ceil(((books.length - placed) * lap) / left))
    const from = at
    const step = goal - placed
    const changed: Cell[] = []
    while (placed < goal) {
      if (inCell >= all[at].barcodes.length) {
        at++
        inCell = 0
        continue
      }
      const take = Math.min(goal - placed, all[at].barcodes.length - inCell)
      inCell += take
      placed += take
      changed.push({ ...all[at], status: placed < goal || placed === books.length ? 'done' : 'scanning', barcodes: all[at].barcodes.slice(0, inCell) })
    }
    // 여러 권을 한 번에 꽂으면 마지막 책은 거의 정상이라 틀린 책이 묻힌다. 몇 번에 한 번은 칸을 끝까지 채우고 그 칸의 틀린 책을 알린다.
    // 다른 칸과 순서 틀림을 번갈아 알리고, 그 칸에 없으면 다음 칸에서 다시 찾는다
    const showWrong = step > 1 && lapStart - wrongAt >= WRONG_EVERY
    if (showWrong) {
      placed += all[at].barcodes.length - inCell
      inCell = all[at].barcodes.length
      changed.push({ ...all[at], status: placed === books.length ? 'done' : 'scanning' })
    }
    if (at > from && step < 25) beep('next', useApp.getState().settings.volume) // 한 번에 여러 칸씩 꽂을 때는 계속 울려서 뺀다
    t = performance.now()
    flushSync(() => benchScan(changed, all[at].barcodes[inCell - 1], showWrong ? turn : null)) // 판정하고 화면까지 고치는 시간
    samples.push(performance.now() - t)
    const kind = useApp.getState().result?.kind
    if (kind === 'otherCell' || kind === 'misordered') {
      wrongAt = lapStart
      turn = kind === 'otherCell' ? 'misordered' : 'otherCell'
    }

    looks = looks.slice()
    for (const c of changed) looks[order.get(c.id)!] = lookOf(c)
    if (placed >= (books.length * (points.length + 1)) / POINTS) {
      // 가운데 값. 메모리 정리에 끼인 한두 번에 흔들리지 않게
      points.push({ books: placed, ms: samples.sort((a, b) => a - b)[samples.length >> 1] })
      samples = []
      looks = all.map((c, i) => (i <= at ? lookOf(c) : 'line-2')) // 뒤에 꽂은 책 때문에 앞 칸 판정이 바뀐 것도 반영
    }
    show({ points: [...points], looks })
    await wait(Math.max(0, PACE - (performance.now() - lapStart)))
    signal.throwIfAborted()
    lap = lap * 0.8 + (performance.now() - lapStart) * 0.2
  }
  const scanMs = points.at(-1)?.ms ?? 0
  await next(scanMs)
  benchHistory.unshift({ at: Date.now(), file: file.name, books: books.length, loadMs: times[0] + times[1] + times[2], scanMs })
  benchHistory.splice(6)
}

/** 지금 도는 단계의 지난 시간 */
function Elapsed() {
  const [start] = useState(() => performance.now())
  const [ms, setMs] = useState(0)
  useEffect(() => {
    const id = setInterval(() => setMs(performance.now() - start), 100)
    return () => clearInterval(id)
  }, [start])
  return <>{(ms / 1000).toFixed(1)}초</>
}

/** 자료실의 모든 칸. 수천 칸을 다시 그리므로 canvas를 쓴다 */
function CellMap({ looks }: { looks: Look[] }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => {
    const el = ref.current!
    const { clientWidth: w, clientHeight: h } = el
    const dpr = devicePixelRatio
    el.width = w * dpr
    el.height = h * dpr
    if (!looks.length) return
    const g = el.getContext('2d')!
    g.scale(dpr, dpr)
    let pitch = 24
    while (pitch > 2 && Math.floor(w / pitch) * Math.floor(h / pitch) < looks.length) pitch -= 0.25
    const cols = Math.floor(w / pitch)
    const gap = pitch > 10 ? 2 : 1
    const css = getComputedStyle(el)
    for (const look of new Set(looks)) {
      g.fillStyle = css.getPropertyValue(`--color-${look}`)
      looks.forEach((l, i) => l === look && g.fillRect((i % cols) * pitch, Math.floor(i / cols) * pitch, pitch - gap, pitch - gap))
    }
  }, [looks])
  const done = looks.filter((l) => l !== 'line-2').length
  return <canvas ref={ref} role="img" aria-label={`전체 ${looks.length.toLocaleString()}칸 중 ${done.toLocaleString()}칸 처리`} className="w-full h-[84px]" />
}

/** 책이 늘 때 한 권 찍는 시간이 어떻게 변하는지. 점선은 목표 */
function TimeChart({ points, total }: { points: Point[]; total: number }) {
  const [hover, setHover] = useState<number | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const [W, setW] = useState(480)
  useLayoutEffect(() => {
    const ro = new ResizeObserver(() => setW(box.current?.clientWidth || 480))
    ro.observe(box.current!)
    return () => ro.disconnect()
  }, [])
  const [H, L, B, T] = [92, 30, 14, 14]
  const top = Math.max(GOAL, ...points.map((p) => p.ms * 1.1))
  const x = (n: number) => L + (n / (total || 1)) * (W - L - 8)
  const y = (ms: number) => T + (1 - ms / top) * (H - T - B)
  const p = points[hover ?? points.length - 1] ?? points.at(-1)
  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const n = ((e.clientX - e.currentTarget.getBoundingClientRect().left - L) / (W - L - 8)) * total
    let best = 0
    points.forEach((q, i) => Math.abs(q.books - n) < Math.abs(points[best].books - n) && (best = i))
    setHover(points.length ? best : null)
  }
  return (
    <figure className="tile p-2.5 flex flex-col gap-1 min-w-0">
      <figcaption className="text-xs font-semibold text-ink-2 flex justify-between gap-2">
        한 권 찍을 때 걸리는 시간
        {p && (
          <span className="mono text-ink">
            {p.books.toLocaleString()}권 · {fmtMs(p.ms)}
          </span>
        )}
      </figcaption>
      <div ref={box}>
        <svg width={W} height={H} className="block" role="img" aria-label={p ? `책 ${p.books.toLocaleString()}권일 때 ${fmtMs(p.ms)}, 목표 0.2초` : '아직 재지 않았어요'} onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
          {[0, 100].map((v) => (
            <g key={v}>
              <line x1={L} x2={W - 8} y1={y(v)} y2={y(v)} className="stroke-line-2" />
              <text x={L - 6} y={y(v) + 3.5} textAnchor="end" className="fill-muted text-[10px]">
                {v}
              </text>
            </g>
          ))}
          <line x1={L} x2={W - 8} y1={y(GOAL)} y2={y(GOAL)} strokeWidth={1.5} strokeDasharray="6 4" className="stroke-ink-2" />
          <text x={W - 8} y={y(GOAL) - 4} textAnchor="end" className="fill-ink-2 text-[10px] font-semibold">
            목표 200 ms
          </text>
          <text x={L} y={H - 2} className="fill-muted text-[10px]">
            0권
          </text>
          <text x={W - 8} y={H - 2} textAnchor="end" className="fill-muted text-[10px]">
            {total > 0 && `${total.toLocaleString()}권`}
          </text>
          <polyline points={points.map((q) => `${x(q.books)},${y(q.ms)}`).join(' ')} fill="none" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" className="stroke-primary" />
          {p && hover !== null && <line x1={x(p.books)} x2={x(p.books)} y1={T} y2={H - B} className="stroke-muted" />}
          {p && <circle cx={x(p.books)} cy={y(p.ms)} r={4.5} strokeWidth={2} className="fill-primary stroke-tile" />}
        </svg>
      </div>
    </figure>
  )
}
