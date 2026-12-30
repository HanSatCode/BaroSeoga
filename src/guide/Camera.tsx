import { useEffect, useRef, useState } from 'react'
import { prepareZXingModule, readBarcodes, type ReaderOptions } from 'zxing-wasm/reader'
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url'
import { Icon, Spinner, cx } from '../shared/ui'

// 그냥 두면 wasm을 인터넷(CDN)에서 받아 온다. 오프라인에서도 되게 앱에 담은 파일을 쓴다. QR로 받기(Receive.tsx)도 이 설정을 같이 쓴다
prepareZXingModule({ overrides: { locateFile: () => wasmUrl } })

// 도서관 라벨에 쓰는 종류만 찾는다. EAN-13은 책 뒤의 ISBN을 스캔했을 때 알려 주려고 넣는다
const LABELS: ReaderOptions = { formats: ['Code39', 'Code128', 'EAN13'], maxNumberOfSymbols: 1, tryRotate: false, tryInvert: false, tryDownscale: false }
// 인식기는 가로에서 10도쯤 기운 것까지만 읽어서 화면을 15도씩 돌려 가며 본다. 세로 라벨이 많아 90도를 앞에 둔다
const ANGLES = [90, 15, -15, 75, 105, 30, -30, 60, 120, 45, -45, 0]
// 화질을 말하지 않으면 640×480으로 열리는 폰이 있어 작은 바코드를 못 읽는다. focusMode는 표준 타입에 아직 없다
export const videoWith = (focusMode: string) => ({ facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 }, advanced: [{ focusMode } as MediaTrackConstraintSet] })

const canvas = document.createElement('canvas')
// 화면 가운데를 angle만큼 돌린 띠로 잘라 읽는다. 멀리서 비춰 작게 잡힌 바코드는 1.5배로 키워야 읽힌다. 못 읽으면 null
async function read(video: HTMLVideoElement, angle: number): Promise<string | null> {
  const side = Math.min(video.videoWidth, video.videoHeight)
  if (!side) return null
  const w = (canvas.width = Math.min(side, 1080))
  const h = (canvas.height = w >> 1)
  const g = canvas.getContext('2d', { willReadFrequently: true })!
  for (const zoom of [1, 1.5]) {
    const scale = (zoom * w) / side
    g.setTransform(scale, 0, 0, scale, w / 2, h / 2)
    g.rotate((angle * Math.PI) / 180)
    g.drawImage(video, -video.videoWidth / 2, -video.videoHeight / 2)
    const [label] = await readBarcodes(g.getImageData(0, 0, w, h), LABELS)
    if (label) return label.text
  }
  return null
}

// 카메라 바코드 인식 (FR-705). iPhone Safari에도 내장 BarcodeDetector가 없어서 zxing-wasm 하나로 통일한다.
// continuous면 닫을 때까지 계속 스캔한다(여러 권 스캔하기). 같은 바코드는 1.5초 안에 다시 받지 않는다.
export function Camera(props: { title: string; hint: string; continuous?: boolean; count?: number; onResult: (text: string) => void; onClose: () => void; leaving?: boolean }) {
  const video = useRef<HTMLVideoElement>(null)
  const cb = useRef(props.onResult)
  cb.current = props.leaving ? () => {} : props.onResult // 닫히며 내려가는 동안 스캔된 건 받지 않는다
  const [error, setError] = useState<string | null>(null)
  const [typed, setTyped] = useState('')
  const [hit, setHit] = useState(0)
  const [last, setLast] = useState<string | null>(null) // 방금 읽은 바코드
  const [fresh, setFresh] = useState(false) // 방금 읽어 모서리가 파란 동안
  const track = useRef<MediaStreamTrack>(undefined)
  const [focusing, setFocusing] = useState(false)
  const [opened, setOpened] = useState(0) // 바뀌면 카메라를 다시 연다
  useEffect(() => {
    if (!hit) return
    setFresh(true)
    const t = setTimeout(() => setFresh(false), 700)
    return () => clearTimeout(t)
  }, [hit])

  // 카메라가 떠 있는 동안 뒤 배경 움직임을 멈춘다 (index.css의 bg-paused)
  useEffect(() => {
    document.body.classList.add('bg-paused')
    return () => document.body.classList.remove('bg-paused')
  }, [])

  useEffect(() => {
    let stream: MediaStream | undefined
    let timer = 0
    let done = false
    let last = { text: '', at: 0 }
    let best: number | null = null // 마지막으로 읽힌 각도. 여러 권을 이어 스캔하면 비슷하게 들고 있으므로 다른 각도와 번갈아 본다
    let useBest = false
    let turn = 0
    const stop = () => {
      done = true
      clearTimeout(timer)
      stream?.getTracks().forEach((t) => t.stop())
    }
    const look = async () => {
      useBest = best !== null && !useBest
      const angle = useBest ? best! : ANGLES[turn++ % ANGLES.length]
      const text = await read(video.current!, angle)
      if (done) return // 읽는 사이에 창을 닫았다
      if (text) {
        best = angle
        if (text !== last.text || Date.now() - last.at >= 1500) {
          last = { text, at: Date.now() }
          setHit((h) => h + 1)
          setLast(text)
          if (!props.continuous) stop()
          cb.current(text)
        }
      }
      if (!done) timer = window.setTimeout(() => void look(), 60)
    }
    const open = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: videoWith('continuous') })
        if (done) return stop() // 카메라가 열리기 전에 창을 닫았다
        track.current = stream.getVideoTracks()[0]
        video.current!.srcObject = stream
        await video.current!.play()
        setError(null)
        await look() // 인식기를 불러오지 못하면 여기서 걸린다
      } catch (e) {
        if (!done) setError((e as Error).name === 'NotAllowedError' ? '카메라 권한을 허용해 주세요' : '카메라로 스캔할 수 없어요. 아래에 바코드를 직접 입력해도 돼요')
      } finally {
        setFocusing(false)
      }
    }
    void open()
    return stop
  }, [props.continuous, opened])

  const focus = async () => {
    setFocusing(true)
    const t = track.current
    const modes = (t?.getCapabilities?.() as { focusMode?: string[] } | undefined)?.focusMode
    if (!t || !modes?.includes('single-shot')) return setOpened((n) => n + 1) // iPhone처럼 초점을 직접 시킬 수 없으면 카메라를 다시 열어 새로 맞추게 한다
    await t.applyConstraints(videoWith('single-shot')).catch(() => {})
    await new Promise((r) => setTimeout(r, 1200))
    await t.applyConstraints(videoWith('continuous')).catch(() => {}) // 다음 책은 거리가 다르므로 자동 초점으로 되돌린다
    setFocusing(false)
  }

  const corners = ['top-0 left-0 border-r-0 border-b-0 rounded-tl-[26px]', 'top-0 right-0 border-l-0 border-b-0 rounded-tr-[26px]', 'bottom-0 left-0 border-r-0 border-t-0 rounded-bl-[26px]', 'bottom-0 right-0 border-l-0 border-t-0 rounded-br-[26px]']
  return (
    <div className={cx('fixed inset-0 z-40 bg-black flex flex-col', props.leaving ? 'animate-sheet-out pointer-events-none' : 'animate-sheet-in')} role="dialog" aria-modal="true" aria-label={props.title}>
      <video ref={video} className="absolute inset-0 w-full h-full object-cover" muted playsInline />

      <div className="relative z-10 flex items-center gap-3 pl-[max(16px,env(safe-area-inset-left))] pr-[max(16px,env(safe-area-inset-right))] pt-[max(14px,calc(env(safe-area-inset-top)+8px))] pb-3 text-white">
        <button className="w-12 h-12 rounded-full bg-black/35 ring-1 ring-white/20 grid place-items-center active:scale-95 transition-transform" onClick={props.onClose} aria-label="닫기">
          <Icon name="close" />
        </button>
        <div className="flex-1 min-w-0 text-center">
          <div className="font-bold text-[17px]">{props.title}</div>
          <div className="text-xs text-white/75 mt-0.5 truncate">{props.hint}</div>
        </div>
        {props.continuous ? (
          <span key={props.count} className="min-w-12 h-12 px-3.5 text-lg rounded-full bg-primary text-white font-bold grid place-items-center shadow-lg shadow-primary/40 animate-pop-in">
            {props.count ?? 0}권
          </span>
        ) : (
          <span className="w-12" />
        )}
      </div>

      {
        // 조준 틀: 바깥은 어둡게 눌러 틀에 눈이 가게 하고, 인식하면 모서리가 파랗게 번쩍인다
      }
      <div className="relative flex-1 min-h-0 flex flex-col items-center justify-center gap-5 [@media(max-height:480px)]:gap-2 pointer-events-none">
        <div className="relative w-[80%] max-w-sm h-40 [@media(max-height:480px)]:h-24 rounded-[26px] shadow-[0_0_0_100vmax_rgb(0_0_0/0.55)]">
          {corners.map((c) => (
            <span key={c} className={cx('absolute w-11 h-11 border-[5px] transition-colors duration-300', c, fresh ? 'border-primary' : 'border-white')} />
          ))}
          <span className="absolute inset-x-6 top-1/2 h-0.5 rounded-full bg-white/90 animate-scanline" />
          {hit > 0 && <span key={hit} className="absolute inset-0 rounded-[26px] bg-primary/30 animate-flash" />}
        </div>
        {last ? (
          <span
            key={hit}
            // 카메라 화면은 늘 어두워 칩은 다크 모드에서도 흰 바탕·검은 글자
            className="relative inline-flex items-center gap-1.5 h-10 px-4 rounded-full bg-white text-[#1a1b20] font-semibold shadow-lg animate-pop-in"
          >
            <Icon name="check_circle" fill className="text-ok !text-[20px]" />
            <span className="mono">{last}</span>
          </span>
        ) : (
          <p className="relative h-10 grid place-items-center text-sm font-medium text-white/90">바코드를 틀 안에 맞춰 주세요</p>
        )}
        <button className="pointer-events-auto relative h-12 px-5 rounded-full bg-black/35 ring-1 ring-white/20 text-white text-sm font-semibold inline-flex items-center gap-2 active:scale-95 transition-transform disabled:opacity-60" disabled={focusing} onClick={() => void focus()}>
          {focusing ? <Spinner className="!w-4 !h-4" /> : <Icon name="radio_button_checked" className="!text-[20px]" />}
          초점 맞추기
        </button>
        {error && <p className="absolute bottom-6 mx-6 text-center text-white bg-black/70 rounded-2xl px-4 py-3 text-sm animate-fade-up">{error}</p>}
      </div>

      <form
        className="relative z-10 ml-[max(16px,env(safe-area-inset-left))] mr-[max(16px,env(safe-area-inset-right))] mt-2 mb-[max(16px,env(safe-area-inset-bottom))] p-2 rounded-[22px] bg-black/45 ring-1 ring-white/15 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (!typed.trim()) return props.continuous ? props.onClose() : undefined
          cb.current(typed)
          setHit((h) => h + 1)
          setLast(typed.trim())
          setTyped('')
        }}
      >
        <label className="flex-1 min-w-0 relative">
          <Icon name="keyboard" className="absolute left-3.5 top-1/2 -translate-y-1/2 text-white/60 !text-[20px]" />
          <input className="w-full h-14 rounded-2xl bg-white/10 text-white placeholder:text-white/50 pl-11 pr-3 font-mono text-lg outline-none focus:bg-white/20 transition-colors" inputMode="numeric" aria-label="바코드 숫자 입력" placeholder="바코드 숫자 입력" value={typed} onChange={(e) => setTyped(e.target.value.replace(/\D/g, ''))} />
        </label>
        <button className="h-14 px-5 text-lg rounded-2xl bg-primary text-white font-bold whitespace-nowrap shrink-0 active:scale-95 transition-transform">{props.continuous && !typed.trim() ? '다 스캔했어요' : '확인'}</button>
      </form>
    </div>
  )
}
