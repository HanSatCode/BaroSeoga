import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ConfirmDialog, Drawer, Icon, Segmented, Spinner, Switch, cx, nth, toast } from '../../shared/ui'
import { useApp, saveSettings, backupNow, newInspection, currentRoom, lastListFile } from '../store'
import { applyDark } from '../../shared/theme'
import { TONE } from '../pages/ScanPage'
import { beep, unlockAudio, type Sound } from '../../shared/feedback'
import { benchHistory, fmtMs } from './BenchPanel'
import { db, TUTORIAL } from '../../db/schema'
import { usePwa, install, savedOffline, APP_VERSION, BUILD_TIME } from '../../shared/pwa'
import { backupFolderName, canPickFolder, pickBackupFolder, restore } from '../../db/backup'
import { DEFAULT_SETTINGS, type Settings } from '../../core/types'
import { download, today } from '../../shared/download'

export function SettingsDrawer({ open, onClose, onBench }: { open: boolean; onClose: () => void; onBench: (file: File) => void }) {
  const s = useApp((x) => x.settings)
  const persisted = useApp((x) => x.persisted)
  const [folder, setFolder] = useState<string | null>(null)
  const importRef = useRef<HTMLInputElement>(null)
  const restoreRef = useRef<HTMLInputElement>(null)
  const room = useApp(currentRoom)
  const scanned = useApp((x) => [...x.cells.values()].reduce((n, c) => n + c.barcodes.length, 0))
  const [confirming, setConfirming] = useState(false) // 새 점검 확인 창. 실수로 지우지 않게 3초 꾹 눌러야 한다
  const [restoring, setRestoring] = useState<File | null>(null) // 복원 확인 창에 올린 백업 파일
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
        {!TUTORIAL && (
          <Group icon="help" title="사용법" i={i++}>
            <Row label="튜토리얼" sub="연습용 책을 직접 스캔해 보며 사용법을 익혀요.">
              <a href="?tutorial" className="btn-ghost h-9 px-3 text-xs shrink-0">
                시작하기 <Icon name="arrow_forward" className="!text-[16px]" />
              </a>
            </Row>
          </Group>
        )}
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
          <Row label="알림음 크기">
            <span className="flex items-center gap-2.5">
              <input type="range" min={0} max={1} step={0.05} aria-label="알림음 크기" value={s.volume} className="w-32 accent-primary" onChange={(e) => saveSettings({ volume: Number(e.target.value) })} />
              <span className="mono text-sm text-ink-2 w-10 text-right">{Math.round(s.volume * 100)}%</span>
            </span>
          </Row>
          <Row stack label="알림음 들어보기" sub="지금 크기로 들어 봐요.">
            <div className="grid grid-cols-3 gap-1.5">
              {SOUNDS.map(([tone, label]) => {
                const look = tone in EXTRA_ICON ? { fg: 'text-primary', icon: EXTRA_ICON[tone as keyof typeof EXTRA_ICON] } : TONE[tone as keyof typeof TONE]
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
            <input ref={restoreRef} type="file" accept=".json" hidden onChange={(e) => (setRestoring(e.target.files?.[0] ?? null), (e.target.value = ''))} />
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
          <Bench onStart={onBench} />
        </Group>

        <Group icon="download" title="오프라인" i={i++}>
          <Offline />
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
    {
      // 확인 창은 설정 창 위에 뜨도록 바깥에 둔다
    }
    <ConfirmDialog
      open={!!restoring}
      title="백업으로 복원할까요?"
      message={`지금 있는 자료실, 도서 목록, 스캔 기록을 모두 지우고 '${restoring?.name ?? ''}' 파일의 내용으로 바꿔요. 되돌릴 수 없으니 필요하면 먼저 "지금 백업"을 눌러 주세요.`}
      action={{ label: '복원', icon: 'settings_backup_restore' }}
      onConfirm={() => onRestore(restoring!)}
      onClose={() => setRestoring(null)}
    />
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

// 왼쪽에 이름·설명, 오른쪽에 조작. stack이면 조작을 아래로 내려 폭을 다 쓴다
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

const EXTRA_ICON = { shifted: 'notifications_active', next: 'arrow_forward', undo: 'undo' } // 화면 판정이 없는 소리
const SOUNDS: [Exclude<Sound, 'soundOn'>, string][] = [
  ['ok', '정상'],
  ['misordered', '순서 틀림'],
  ['otherCell', '다른 칸'],
  ['unknown', '목록에 없음'],
  ['duplicate', '중복'],
  ['shifted', '판정 바뀜'],
  ['next', '다음 칸'],
  ['undo', '되돌리기'],
]

void db.kv.delete('benchHistory') // 예전 버전이 저장해 둔 기록 정리

// 도서 목록에 넣은 파일로 스캔 화면에서 성능 테스트를 돌린다
function Bench({ onStart }: { onStart: (file: File) => void }) {
  const [file, setFile] = useState<File>()
  useEffect(() => void lastListFile().then(setFile), [])
  return (
    <>
      <Row stack label="도서 목록 처리 속도" sub={file ? `도서 목록에 넣은 ${file.name} 파일을 불러와 스캔 화면에서 직접 스캔해 봐요. 지금 목록과 스캔 기록은 그대로예요.` : '자료실 준비하기 화면에서 도서 목록을 먼저 불러와 주세요. 그 파일로 재요.'}>
        <button className="btn-ghost h-9 text-xs" disabled={!file} onClick={() => file && onStart(file)}>
          <Icon name="play_arrow" className="!text-[16px]" />이 목록으로 재기
        </button>
      </Row>
      {benchHistory.length > 0 && (
        <Row stack label="측정 기록" sub="같은 파일로 다시 재면 비교할 수 있어요. 20~30% 차이는 오차예요.">
          <div className="flex flex-col text-xs divide-y divide-line-2/70">
            {benchHistory.map((h) => (
              <div key={h.at} className="flex items-center gap-2 py-1.5">
                <span className="text-ink-2 shrink-0 mono">{new Date(h.at).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false })}</span>
                <span className="text-muted truncate flex-1" title={h.file}>
                  {h.file} · {h.books.toLocaleString()}권
                </span>
                <span className="shrink-0">
                  불러오기 <b className="mono">{fmtMs(h.loadMs)}</b> · 스캔 <b className="mono">{fmtMs(h.scanMs)}</b>
                </span>
              </div>
            ))}
          </div>
        </Row>
      )}
    </>
  )
}

function ago(t: number) {
  const m = Math.round((Date.now() - t) / 60_000)
  if (m < 1) return '방금'
  if (m < 60) return `${m}분 전`
  if (m < 60 * 24) return `${Math.round(m / 60)}시간 전`
  return `${Math.round(m / 60 / 24)}일 전`
}

// 인터넷 없이 쓸 준비가 됐는지 보여 준다. 준비는 앱을 처음 열 때 저절로 되므로 켜고 끄는 스위치는 두지 않는다
function Offline() {
  const installEvent = usePwa((p) => p.installEvent)
  const [ready, setReady] = useState(false)
  useEffect(() => void savedOffline().then(setReady), [])
  return (
    <>
      <Row
        label="인터넷 없이 쓰기"
        sub={ready ? '인터넷이 끊겨도 그대로 열고 스캔할 수 있어요. 업데이트만 다시 연결된 뒤에 받아요.' : '인터넷에 연결한 채로 앱을 잠시 열어 두거나 다시 열면 저절로 준비돼요.'}
      >
        <span role="status" className={cx('shrink-0 inline-flex items-center gap-1 text-xs font-bold', ready ? 'text-ok' : 'text-ink-2')}>
          {ready && <Icon name="check_circle" className="!text-[16px]" />} {ready ? '준비됐어요' : '준비 전이에요'}
        </span>
      </Row>
      {installEvent && (
        <Row label="앱으로 설치하기" sub="바탕 화면에서 바로 열 수 있어요. 기록은 그대로 이어져요.">
          <button className="btn-ghost h-9 px-3 text-xs shrink-0" onClick={() => void install()}>
            <Icon name="download" className="!text-[16px]" /> 설치
          </button>
        </Row>
      )}
    </>
  )
}

// 지금 버전·마지막 확인 시각과 자동 업데이트 켜기. 오프라인이면 확인을 미루고 다시 연결될 때 저절로 확인한다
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
    else if (r === 'new') toast(autoUpdate ? '새 업데이트를 받는 중이에요. 잠시 손을 멈추면 자동으로 업데이트할게요' : '새 업데이트를 받는 중이에요', 'ok')
    else toast('확인하지 못했어요. 잠시 뒤 다시 해 주세요', 'bad')
  }

  return (
    <>
      <Row
        label={`버전 ${APP_VERSION}`}
        sub={[BUILD_TIME && `${new Date(BUILD_TIME).toLocaleDateString('ko-KR')} 빌드`, needRefresh ? '새 업데이트가 있어요' : lastCheck ? `마지막 확인 ${ago(lastCheck)}` : '아직 확인하지 않았어요'].filter(Boolean).join(' · ')}
      >
        <button className="btn-ghost h-9 px-3 text-xs shrink-0" disabled={checking} onClick={() => void checkNow()}>
          {checking ? <Spinner /> : <Icon name="refresh" className="!text-[16px]" />} 지금 확인
        </button>
      </Row>
      <Row label="자동 업데이트" sub="1분 동안 손대지 않으면 자동으로 업데이트해요. 스캔한 기록은 남아요.">
        <Switch label="자동 업데이트" checked={autoUpdate} onChange={(v) => saveSettings({ autoUpdate: v })} />
      </Row>
    </>
  )
}
