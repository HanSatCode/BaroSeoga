import { useEffect, useMemo, useState } from 'react'
import { Icon, Modal, Segmented, cx, nth, CountUp } from '../../shared/ui'
import { FIELDS, analyze, autoMap, columnValues, findHeaderRow, isArrivals, type Field, type Mapping } from '../../core/input/importer'
import { readTable } from '../../core/input/readTable'
import type { Book } from '../../core/types'

// 큰 목록은 Web Worker에서 읽어 화면이 멈추지 않게 한다. 워커가 안 되면 여기서 읽는다.
export function readInWorker(file: File): Promise<string[][]> {
  return new Promise((resolve, reject) => {
    let w: Worker
    try {
      w = new Worker(new URL('../../core/input/table.worker.ts', import.meta.url), { type: 'module' })
    } catch {
      return file.arrayBuffer().then((b) => resolve(readTable(file.name, new Uint8Array(b))), reject)
    }
    w.onmessage = (e) => {
      w.terminate()
      e.data.error ? reject(new Error(e.data.error)) : resolve(e.data.rows)
    }
    w.onerror = (e) => {
      w.terminate()
      reject(new Error(e.message || '파일을 읽지 못했어요'))
    }
    w.postMessage(file)
  })
}

export interface Table {
  name: string
  arrivals?: boolean // 도서 목록이 아니라 신착DB
  rows: string[][]
}

// 머리글 행·열 맞춤·자료유형 거르기의 기본값. 창 없이 바로 불러올 때도 같은 값을 쓴다
export function importDefaults(rows: string[][]) {
  const headerRow = findHeaderRow(rows)
  const mapping = autoMap(rows[headerRow] ?? [])
  const typeVals = columnValues(rows, headerRow, mapping.type).map(([v]) => v)
  // 비도서 제외: 기본은 단행본(cm)만 (FR-111). cm이 없으면 전부.
  const types = mapping.type < 0 ? null : new Set(typeVals.includes('cm') ? ['cm'] : typeVals)
  const missing = (Object.keys(FIELDS) as Field[]).filter((f) => FIELDS[f].required && mapping[f] < 0)
  return { headerRow, mapping, types, missing, arrivals: isArrivals(mapping) }
}

// 읽은 표로 열을 맞추고 거를 것을 고른다. 읽기·저장은 부른 쪽이 하고 로딩도 거기서 보여 준다
export function ImportDialog({ open, table, onClose, onImport }: { open: boolean; table: Table | null; onClose: () => void; onImport: (books: Book[], arrivals: boolean) => void }) {
  const [arrivals, setArrivals] = useState(false)
  const [headerRow, setHeaderRow] = useState(0)
  const [mapping, setMapping] = useState<Mapping | null>(null)
  const [types, setTypes] = useState<Set<string> | null>(null)
  const [locations, setLocations] = useState<Set<string> | null>(null)
  const rows = table?.rows ?? null
  const fileName = table?.name ?? ''

  useEffect(() => {
    if (!table) return
    const d = importDefaults(table.rows)
    setArrivals(!!table.arrivals)
    setHeaderRow(d.headerRow)
    setMapping(d.mapping)
    setTypes(d.types)
    setLocations(null)
  }, [table])

  const result = useMemo(() => (rows && mapping ? analyze(rows, headerRow, mapping, { types, locations }) : null), [rows, headerRow, mapping, types, locations])
  const header = rows?.[headerRow] ?? []
  const missingRequired = mapping ? (Object.keys(FIELDS) as Field[]).filter((f) => FIELDS[f].required && mapping[f] < 0) : []

  const toggle = (set: Set<string> | null, all: string[], v: string) => {
    const next = new Set(set ?? all)
    next.has(v) ? next.delete(v) : next.add(v)
    return next
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={arrivals ? '신착DB 설정' : '도서 목록 설정'}
      icon="upload_file"
      wide
      footer={
        result && (
          <>
            <button className="btn-primary h-10 px-5 text-sm" disabled={missingRequired.length > 0 || !result.books.length} onClick={() => result && onImport(result.books, arrivals)}>
              {result.errors.length ? `오류 ${result.errors.length}행 빼고 ` : ''}
              {result.books.length.toLocaleString()}권으로 적용
            </button>
          </>
        )
      }
    >
      {rows && mapping && result && (
        <div className="flex flex-col gap-5 stagger">
          <p className="text-sm text-ink-2" style={nth(0)}>
            <b className="text-ink">{fileName}</b> · {header.length}개 열, {(rows.length - headerRow - 1).toLocaleString()}행 ({headerRow + 1}행이 머리글)
          </p>

          <section style={nth(0.5)} className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <Segmented value={arrivals ? 'new' : 'list'} onChange={(v) => setArrivals(v === 'new')} options={[{ value: 'list', label: '도서 목록' }, { value: 'new', label: '신착DB' }]} />
            <span className="text-xs text-ink-2">{arrivals ? '지금 목록은 그대로 두고 신착 책만 더해요.' : '지금 쓰는 도서 목록을 이 파일로 바꿔요.'}</span>
          </section>

          <section style={nth(1)}>
            <h3 className="label mb-2">열 맞추기</h3>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
              {(Object.keys(FIELDS) as Field[]).map((f) => (
                <label key={f} className="flex flex-col gap-1">
                  <span className={cx('text-xs font-semibold', FIELDS[f].required && mapping[f] < 0 ? 'text-bad' : 'text-ink-2')}>
                    {FIELDS[f].label}
                    {FIELDS[f].required && ' *'}
                  </span>
                  <select className="field !h-9" value={mapping[f]} onChange={(e) => setMapping({ ...mapping, [f]: Number(e.target.value) })}>
                    <option value={-1}>— 없음 —</option>
                    {header.map((h, i) => (
                      <option key={i} value={i}>
                        {h || `(${i + 1}열)`}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          </section>

          {result.typeCounts.length > 1 && (
            <ChipFilter
              style={1.5}
              title="자료유형 (비도서 제외)"
              counts={result.typeCounts}
              selected={types}
              onToggle={(v) => setTypes(toggle(types, result.typeCounts.map(([x]) => x), v))}
            />
          )}
          {result.locationCounts.length > 1 && (
            <ChipFilter
              style={2}
              title="소장위치 (고른 곳의 책만)"
              counts={result.locationCounts}
              selected={locations}
              onToggle={(v) => setLocations(toggle(locations, result.locationCounts.map(([x]) => x), v))}
            />
          )}

          <section className="grid grid-cols-3 gap-2.5" style={nth(3)}>
            <Stat label="적용할 책" value={result.books.length} tone="text-primary" />
            <Stat label="걸러진 행" value={result.filtered} tone="text-ink-2" />
            <Stat label="오류 행" value={result.errors.length} tone={result.errors.length ? 'text-bad' : 'text-ok'} />
          </section>

          {result.errors.length > 0 && (
            <section style={nth(4)}>
              <h3 className="label mb-2">데이터 오류 · 이 행들은 빼고 적용해요</h3>
              <div className="max-h-48 overflow-y-auto rounded-xl border border-line text-sm">
                <table className="w-full">
                  <tbody className="divide-y divide-line">
                    {result.errors.slice(0, 300).map((e, i) => (
                      <tr key={i}>
                        <td className="px-3 py-1.5 mono text-xs text-muted w-16">{e.row}행</td>
                        <td className="px-3 py-1.5 mono text-xs w-32">{e.barcode || '—'}</td>
                        <td className="px-3 py-1.5 text-bad">{e.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
          <p className="text-xs text-muted" style={nth(5)}>
            적용해도 스캔 기록과 직접 추가한 책은 그대로 남아요.
          </p>
        </div>
      )}
    </Modal>
  )
}

function Stat({ label, value, tone }: { label: string; value: number; tone: string }) {
  return (
    <div className="tile px-4 py-3">
      <div className="text-xs text-ink-2">{label}</div>
      <div className={cx('text-xl font-bold mono', tone)}>
        <CountUp value={value} />
      </div>
    </div>
  )
}

function ChipFilter(props: { title: string; counts: [string, number][]; selected: Set<string> | null; onToggle: (v: string) => void; style: number }) {
  return (
    <section style={nth(props.style)}>
      <h3 className="label mb-2">{props.title}</h3>
      <div className="flex flex-wrap gap-1.5">
        {props.counts.map(([v, n]) => {
          const on = !props.selected || props.selected.has(v)
          return (
            <button
              key={v}
              onClick={() => props.onToggle(v)}
              aria-pressed={on}
              className={cx(
                'btn h-8 px-3 text-xs border transition-all duration-200',
                on ? 'bg-primary text-white border-primary' : 'bg-surface text-ink-2 border-line-2 hover:border-primary/40',
              )}
            >
              {on && <Icon name="check" className="!text-[14px] animate-pop-in" />}
              {v || '(빈 값)'} <span className="mono opacity-70">{n.toLocaleString()}</span>
            </button>
          )
        })}
      </div>
    </section>
  )
}
