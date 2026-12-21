import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ConfirmDialog, Drawer, Icon, Segmented, Spinner, Switch, cx, nth, toast } from '../../shared/ui'
import { useApp, saveSettings, backupNow, newInspection, currentRoom } from '../store'
import { compare } from '../../core/callnumber/compare'
import { applyDark } from '../../shared/theme'
import { TONE } from '../pages/ScanPage'
import { beep, unlockAudio, type Tone } from '../../shared/feedback'
import { benchmark, syntheticBooks, type BenchStep } from '../../core/bench'
import { db } from '../../db/schema'
import { usePwa, APP_VERSION, BUILD_TIME } from '../../shared/pwa'
import { backupFolderName, canPickFolder, pickBackupFolder, restore } from '../../db/backup'
import { DEFAULT_SETTINGS, type Settings } from '../../core/types'
import { download, today } from '../../shared/download'

export function SettingsDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const s = useApp((x) => x.settings)
  const persisted = useApp((x) => x.persisted)
  const [folder, setFolder] = useState<string | null>(null)
  const importRef = useRef<HTMLInputElement>(null)
  const restoreRef = useRef<HTMLInputElement>(null)
  const room = useApp(currentRoom)
  const scanned = useApp((x) => [...x.cells.values()].reduce((n, c) => n + c.barcodes.length, 0))
  const [confirming, setConfirming] = useState(false) // 새 점검 확인 창. 실수로 지우지 않게 5초 꾹 눌러야 한다
  async function onRestore(file: File) {
    try {
      await restore(JSON.parse(await file.text()))
      toast('복원했어요. 다시 불러올게요', 'ok')
      setTimeout(() => location.reload(), 600)
    } catch (e) {
      toast(`복원하지 못했어요: ${e instanceof Error ? e.message : e}`, 'bad')
    }
  }
  // 화면 모드는 index.html 머리 스크립트가 열 때 읽는다(app-theme). 자동이면 저장하지 않는다
  const [theme, setTheme] = useState(() => (localStorage.getItem('app-theme') as 'light' | 'dark' | null) ?? 'auto')
  useEffect(() => {
    if (!open) return
    void backupFolderName().then(setFolder)
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const auto = s.autoBackup
  let i = 0

  return (
    <>
    <Drawer open={open} onClose={onClose} title="설정">
      <div className="flex flex-col gap-6">
        <Group icon="contrast" title="화면" i={i++}>
          <Row label="화면 모드">
            <Segmented
              value={theme}
              onChange={(t) => {
                setTheme(t)
                if (t === 'auto') localStorage.removeItem('app-theme')
                else localStorage.setItem('app-theme', t)
                const d = t === 'auto' ? matchMedia('(prefers-color-scheme: dark)').matches : t === 'dark'
                applyDark(d, d ? '#121419' : '#053584')
              }}
              options={[
                { value: 'auto', label: '자동' },
                { value: 'light', label: '라이트' },
                { value: 'dark', label: '다크' },
              ]}
            />
          </Row>
        </Group>
        <Group icon="barcode_scanner" title="스캔" i={i++}>
          <Row label="공간 부족 표시" sub="옮겨 올 책이 이 권수 이상이면 알려요.">
            <span className="flex items-center gap-1.5 text-sm text-ink-2">
              <input className="field bg-surface w-16 h-9 text-center mono" type="number" min={1} aria-label="공간 부족 표시 기준 권수" value={s.crowdedThreshold} onChange={(e) => saveSettings({ crowdedThreshold: Math.max(1, Number(e.target.value)) })} />권
            </span>
          </Row>
          <Row label="알림음 크기">
            <span className="flex items-center gap-2.5">
              <input type="range" min={0} max={1} step={0.05} aria-label="알림음 크기" value={s.volume} className="w-32 accent-primary" onChange={(e) => saveSettings({ volume: Number(e.target.value) })} />
              <span className="mono text-sm text-ink-2 w-10 text-right">{Math.round(s.volume * 100)}%</span>
            </span>
          </Row>
          <Row stack label="알림음 들어보기" sub="지금 크기로 들어 봐요.">
            <div className="grid grid-cols-3 gap-1.5">
              {SOUNDS.map(([tone, label]) => {
                const look = tone === 'shifted' ? { fg: 'text-primary', icon: 'notifications_active' } : TONE[tone]
                return (
                  <button
                    key={tone}
                    className="btn-ghost h-9 px-2 text-xs justify-start"
                    onClick={() => {
                      unlockAudio()
                      if (s.volume <= 0) toast('알림음 크기가 0이에요')
                      beep(tone, s.volume)
                    }}
                  >
                    <Icon name={look.icon} className={cx('!text-[16px]', look.fg)} />
                    {label}
                  </button>
                )
              })}
            </div>
          </Row>
        </Group>


        <Group icon="backup" title="백업" i={i++}>
          <Row label="자동 백업" sub={canPickFolder() ? undefined : '이 브라우저는 폴더 저장이 안 돼요. "지금 백업"은 파일로 받아요.'}>
            <Switch
              label="자동 백업"
              checked={auto.enabled}
              onChange={async (v) => {
                if (v && !folder) {
                  if (!canPickFolder()) return toast('Chrome·Edge에서 쓸 수 있어요', 'bad')
                  try {
                    setFolder(await pickBackupFolder())
                  } catch {
                    return
                  }
                }
                await saveSettings({ autoBackup: { ...auto, enabled: v } })
              }}
            />
          </Row>
          {auto.enabled && (
            <div className="animate-grow-in">
              <Row label="주기">
                <Segmented
                  value={String(auto.interval)}
                  onChange={(v) => saveSettings({ autoBackup: { ...auto, interval: v === 'cell' ? 'cell' : (Number(v) as 10 | 30 | 60) } })}
                  options={[
                    { value: 'cell', label: '칸마다' },
                    { value: '10', label: '10분' },
                    { value: '30', label: '30분' },
                    { value: '60', label: '1시간' },
                  ]}
                />
              </Row>
            </div>
          )}
          {canPickFolder() && (
            <Row label="백업 폴더" sub={folder ?? '아직 고르지 않았어요.'}>
              <button className="btn-ghost h-9 px-3 text-xs shrink-0" onClick={async () => setFolder(await pickBackupFolder().catch(() => folder))}>
                <Icon name="folder_open" className="!text-[16px]" /> {folder ? '바꾸기' : '고르기'}
              </button>
            </Row>
          )}
          <Row stack label="수동 백업">
            <div className="grid grid-cols-2 gap-2">
              <button className="btn-ghost h-9 text-xs" onClick={() => void backupNow()}>
                <Icon name="backup" className="!text-[16px]" /> 지금 백업
              </button>
              <button className="btn-ghost h-9 text-xs" onClick={() => restoreRef.current?.click()}>
                <Icon name="settings_backup_restore" className="!text-[16px]" /> 백업으로 복원
              </button>
            </div>
            <input ref={restoreRef} type="file" accept=".json" hidden onChange={(e) => (e.target.files?.[0] && void onRestore(e.target.files[0]), (e.target.value = ''))} />
          </Row>
          <p className="py-3 text-xs text-ink-2 flex items-start gap-1.5">
            <Icon name={persisted ? 'verified_user' : 'info'} className={persisted ? 'text-ok !text-[16px]' : 'text-mis !text-[16px]'} />
            {persisted ? '기록이 지워지지 않게 보호 중이에요.' : '브라우저가 기록을 지울 수 있어요. 자동 백업을 켜 두세요.'}
          </p>
        </Group>

        {room && (
          <Group icon="restart_alt" title="새 점검" i={i++}>
            <Row stack label="새 점검 시작" sub="스캔 기록을 백업한 뒤 비워요. 서가 구조와 설정은 남아요.">
              <button className="btn h-9 text-xs text-bad bg-bad-bg hover:bg-bad hover:text-white" onClick={() => setConfirming(true)}>
                <Icon name="restart_alt" className="!text-[16px]" /> 새 점검 시작
              </button>
            </Row>
          </Group>
        )}

        <Group icon="speed" title="성능 테스트" i={i++}>
          <Bench />
        </Group>

        <Group icon="system_update" title="앱 버전" i={i++}>
          <Version />
        </Group>

        <Group icon="settings_backup_restore" title="설정 파일" i={i++}>
          <Row stack label="다른 노트북으로 옮기기" sub="가져오면 같은 설정을 써요. 백업 폴더와 마지막 위치는 빠져요.">
            <div className="grid grid-cols-2 gap-2">
              <button className="btn-ghost h-9 text-xs" onClick={() => download(`baroseoga-settings-${today()}.json`, JSON.stringify({ app: 'shelf-arranger', kind: 'settings', settings: s }, null, 2))}>
                <Icon name="file_download" className="!text-[16px]" /> 내보내기
              </button>
              <button className="btn-ghost h-9 text-xs" onClick={() => importRef.current?.click()}>
                <Icon name="file_upload" className="!text-[16px]" /> 가져오기
              </button>
            </div>
            <input
              ref={importRef}
              type="file"
              accept=".json"
              hidden
              onChange={async (e) => {
                try {
                  const f = JSON.parse(await e.target.files![0].text())
                  if (f.kind !== 'settings') throw new Error('설정 파일이 아니에요')
                  const { autoBackup, ...rest } = f.settings as Settings
                  await saveSettings({ ...DEFAULT_SETTINGS, ...rest, autoBackup: { ...autoBackup, enabled: s.autoBackup.enabled } })
                  toast('설정을 가져왔어요', 'ok')
                } catch (err) {
                  toast(err instanceof Error ? err.message : String(err), 'bad')
                }
                e.target.value = ''
              }}
            />
          </Row>
        </Group>
      </div>
    </Drawer>
    {/* 새 점검 확인 창은 설정 창 위에 뜨도록 바깥에 둔다 */}
    {room && (
      <ConfirmDialog
        open={confirming}
        title="새 점검을 시작할까요?"
        message={`${room.name}의 스캔 기록 ${scanned.toLocaleString()}권과 경계 조정 기록을 백업한 뒤 비워요. 서가 구조와 설정은 남아요.`}
        action={{ label: '새 점검 시작', icon: 'restart_alt' }}
        onConfirm={() => newInspection()}
        onClose={() => setConfirming(false)}
      />
    )}
    </>
  )
}

function Group({ icon, title, children, i }: { icon: string; title: string; children: ReactNode; i: number }) {
  return (
    <section style={nth(i)} className="flex flex-col gap-2">
      <h3 className="flex items-center gap-2 text-sm font-bold">
        <span className="w-7 h-7 rounded-[9px] bg-soft text-primary grid place-items-center">
          <Icon name={icon} className="!text-[17px]" />
        </span>
        {title}
      </h3>
      <div className="tile px-4 flex flex-col divide-y divide-line-2/70">{children}</div>
    </section>
  )
}

/** 왼쪽에 이름·설명, 오른쪽에 조작. stack이면 조작을 아래로 내려 폭을 다 쓴다 */
function Row({ label, sub, children, stack }: { label: string; sub?: string; children: ReactNode; stack?: boolean }) {
  return (
    <div className={cx('py-3 flex gap-3', stack ? 'flex-col' : 'items-center justify-between')}>
      <span className="min-w-0">
        <span className="block text-sm font-semibold">{label}</span>
        {sub && <span className="block text-xs text-ink-2 mt-0.5 leading-5 break-keep">{sub}</span>}
      </span>
      {children}
    </div>
  )
}

const SOUNDS: [Tone, string][] = [
  ['ok', '정상'],
  ['misordered', '순서 틀림'],
  ['otherCell', '다른 칸'],
  ['unknown', '목록에 없음'],
  ['duplicate', '중복'],
  ['shifted', '판정 바뀜'],
]

const REF_BOOKS = 50_000
interface BenchRecord {
  at: number
  refMs: number // 기준 작업(가상 5만 권, 다 찬 자료실) 판정 한 번
  device: string
}
// 측정 기록은 새로고침하면 사라진다. 설정 창을 닫았다 열어도 남도록 화면 밖에 둔다
let sessionHistory: BenchRecord[] = []
void db.kv.delete('benchHistory') // 예전 버전이 저장해 둔 기록 정리
const fmt = (ms: number) => (ms < 10 ? ms.toFixed(1) : Math.round(ms).toLocaleString())
function deviceName() {
  const n = navigator as Navigator & { deviceMemory?: number; userAgentData?: { platform: string } }
  const os = n.userAgentData?.platform || navigator.platform
  return [os, `${navigator.hardwareConcurrency}코어`, n.deviceMemory && `${n.deviceMemory}GB`].filter(Boolean).join(' · ')
}

/**
 * 한 번 찍을 때 계산이 얼마나 걸리는지 잰다. 저장된 기록은 건드리지 않는다.
 * 지금 목록 결과와 함께, 목록과 상관없이 늘 같은 가상 5만 권으로 잰 기준 점수를 남겨 기기·버전끼리 비교한다.
 */
function Bench() {
  const books = useApp((x) => x.books)
  const settings = useApp((x) => x.settings)
  const [steps, setSteps] = useState<BenchStep[] | null>(null)
  const [ref, setRef] = useState<number | null>(null)
  const [history, setHistory] = useState(sessionHistory)
  const [running, setRunning] = useState(false)
  const list = [...books.values()]
  const useList = list.length >= 1000

  async function run() {
    setRunning(true)
    setSteps([])
    setRef(null)
    await new Promise((r) => setTimeout(r, 30)) // 스피너가 먼저 그려지게
    try {
      // 기준 작업을 먼저 잰다. 큰 목록을 먼저 돌리면 남은 메모리 정리에 끼여 기준 점수가 흔들린다
      let refMs = 0
      await benchmark(syntheticBooks(REF_BOOKS), compare, (st) => {
        refMs = st.ms // 마지막 단계 = 다 찬 자료실
        if (!useList) setSteps((p) => [...(p ?? []), st])
      })
      if (useList) await benchmark(list, compare, (st) => setSteps((p) => [...(p ?? []), st]))
      setRef(refMs)
      const next = [{ at: Date.now(), refMs, device: deviceName() }, ...history].slice(0, 6)
      setHistory((sessionHistory = next))
    } finally {
      setRunning(false)
    }
  }

  const full = !running && steps?.length === 4 ? steps[3] : null
  const prev = ref !== null ? history[1] : undefined
  const diff = prev && ref !== null ? Math.round(((prev.refMs - ref) / prev.refMs) * 100) : 0
  return (
    <>
      <Row stack label="스캔 계산 속도" sub={`${useList ? `지금 목록 ${list.length.toLocaleString()}권` : `목록이 적어서 가상의 책 ${REF_BOOKS.toLocaleString()}권`}으로 재요. 기록은 그대로예요.`}>
        <button className="btn-ghost h-9 text-xs" disabled={running} onClick={() => void run()}>
          {running ? <Spinner /> : <Icon name="play_arrow" className="!text-[16px]" />}
          {running ? '재는 중이에요' : steps ? '다시 재기' : '측정하기'}
        </button>
        {steps && steps.length > 0 && (
          <div className="flex flex-col gap-1 animate-grow-in">
            {steps.map((st) => (
              <div key={st.label} className="flex items-center justify-between text-xs animate-fade-in">
                <span className="text-ink-2">
                  {st.label} <span className="text-muted">· {st.books.toLocaleString()}권</span>
                </span>
                <span className="mono font-semibold">{fmt(st.ms)} ms</span>
              </div>
            ))}
          </div>
        )}
        {full && (
          <div className="flex flex-col gap-3 animate-fade-in">
            <Scale ms={full.ms} />
            <div className="grid grid-cols-3 gap-1.5">
              <Metric label="한 권 찍을 때" value={`${fmt(full.ms)} ms`} />
              <Metric label="초당 최대" value={`${Math.floor(1000 / Math.max(full.ms, 1)).toLocaleString()}권`} />
              <Metric label="1만 권당 계산" value={`${fmt((full.ms / full.books) * 10_000)} ms`} />
            </div>
            <p className="text-[11px] text-muted leading-4">저장 시간은 뺀 값이에요. 눈금은 Nielsen 기준이에요.</p>
          </div>
        )}
      </Row>
      {(ref !== null || history.length > 0) && (
        <Row stack label="기준 점수" sub={`늘 같은 가상 ${REF_BOOKS.toLocaleString()}권으로 재요. 낮을수록 빠르고, 20~30% 차이는 오차예요.`}>
          {ref !== null && (
            <div className="flex items-baseline gap-2 animate-fade-in">
              <span className="text-2xl font-bold mono">{fmt(ref)}</span>
              <span className="text-sm text-ink-2">ms</span>
              {prev && (
                <span className={cx('text-xs font-semibold ml-auto', Math.abs(diff) < 25 ? 'text-ink-2' : diff > 0 ? 'text-ok' : 'text-mis')}>
                  {Math.abs(diff) < 25 ? '지난번과 비슷해요' : `지난번보다 ${Math.abs(diff)}% ${diff > 0 ? '빨라요' : '느려요'}`}
                </span>
              )}
            </div>
          )}
          {history.length > 0 && (
            <div className="flex flex-col text-xs divide-y divide-line-2/70">
              {history.map((h, k) => (
                <div key={h.at} className={cx('flex items-center gap-2 py-1.5', k === 0 && ref !== null && 'font-semibold')}>
                  <span className="text-ink-2 w-24 shrink-0 mono">{new Date(h.at).toLocaleDateString('ko-KR', { month: '2-digit', day: '2-digit' })} {new Date(h.at).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false })}</span>
                  <span className="text-muted truncate flex-1">{h.device}</span>
                  <span className="mono">{fmt(h.refMs)} ms</span>
                </div>
              ))}
            </div>
          )}
        </Row>
      )}
    </>
  )
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-surface ring-1 ring-line-2/70 px-2.5 py-2">
      <div className="text-[11px] text-ink-2">{label}</div>
      <div className="text-sm font-bold mono">{value}</div>
    </div>
  )
}

/** 1 ms~3초 로그 눈금 위에 잰 값을 찍고, 알려진 기준선을 함께 그린다 */
function Scale({ ms }: { ms: number }) {
  const pos = (v: number) => `${Math.min(100, Math.max(0, (Math.log10(Math.max(v, 1)) / Math.log10(3000)) * 100))}%`
  const marks: [number, string][] = [
    [16, '한 프레임'],
    [100, '즉시 반응'],
    [1000, '흐름 유지'],
  ]
  const tone = ms < 100 ? 'bg-ok' : ms < 1000 ? 'bg-mis' : 'bg-bad'
  return (
    <div className="pt-5 pb-4">
      <div className="relative h-2 rounded-full bg-gradient-to-r from-ok/25 via-mis/25 to-bad/30">
        {marks.map(([v, l]) => (
          <div key={v} className="absolute top-0 h-2" style={{ left: pos(v) }}>
            <div className="absolute -top-1 h-4 w-px bg-ink-2/40" />
            <div className="absolute top-4 -translate-x-1/2 whitespace-nowrap text-[10px] text-muted">
              {l} {v >= 1000 ? `${v / 1000}초` : `${v} ms`}
            </div>
          </div>
        ))}
        <div className={cx('absolute top-1/2 -translate-x-1/2 -translate-y-1/2 h-4 w-4 rounded-full ring-2 ring-surface shadow transition-[left] duration-500', tone)} style={{ left: pos(ms) }} />
        <div className="absolute -top-5 -translate-x-1/2 text-[11px] font-bold mono whitespace-nowrap" style={{ left: pos(ms) }}>
          {fmt(ms)} ms
        </div>
      </div>
    </div>
  )
}

function ago(t: number) {
  const m = Math.round((Date.now() - t) / 60_000)
  if (m < 1) return '방금'
  if (m < 60) return `${m}분 전`
  if (m < 60 * 24) return `${Math.round(m / 60)}시간 전`
  return `${Math.round(m / 60 / 24)}일 전`
}

/** 지금 버전·마지막 확인 시각과 자동 업데이트 켜기. 오프라인이면 확인을 미루고 다시 연결될 때 저절로 확인한다 */
function Version() {
  const autoUpdate = useApp((x) => x.settings.autoUpdate)
  const { lastCheck, needRefresh, check } = usePwa()
  const [checking, setChecking] = useState(false)
  const [, tick] = useState(0)
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30_000) // "n분 전"을 새로 그린다
    return () => clearInterval(t)
  }, [])

  async function checkNow() {
    setChecking(true)
    const r = await check()
    setChecking(false)
    if (r === 'offline') toast('오프라인이에요. 인터넷에 연결되면 저절로 확인할게요')
    else if (r === 'latest') toast('최신 버전이에요', 'ok')
    else if (r === 'new') toast(autoUpdate ? '새 버전을 받는 중이에요. 잠시 손을 멈추면 바꿀게요' : '새 버전을 받는 중이에요', 'ok')
    else toast('확인하지 못했어요. 잠시 뒤 다시 해 주세요', 'bad')
  }

  return (
    <>
      <Row
        label={`버전 ${APP_VERSION}`}
        sub={[BUILD_TIME && `${new Date(BUILD_TIME).toLocaleDateString('ko-KR')} 빌드`, needRefresh ? '새 버전이 준비됐어요' : lastCheck ? `마지막 확인 ${ago(lastCheck)}` : '아직 확인하지 않았어요'].filter(Boolean).join(' · ')}
      >
        <button className="btn-ghost h-9 px-3 text-xs shrink-0" disabled={checking} onClick={() => void checkNow()}>
          {checking ? <Spinner /> : <Icon name="refresh" className="!text-[16px]" />} 지금 확인
        </button>
      </Row>
      <Row label="자동 업데이트" sub="1분 동안 손대지 않으면 알아서 바꿔요. 찍은 기록은 남아요.">
        <Switch label="자동 업데이트" checked={autoUpdate} onChange={(v) => saveSettings({ autoUpdate: v })} />
      </Row>
    </>
  )
}
