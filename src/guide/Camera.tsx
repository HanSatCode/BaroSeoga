import { useEffect, useRef, useState } from 'react'
import { BrowserMultiFormatReader, type IScannerControls } from '@zxing/browser'
import { Icon, cx } from '../shared/ui'

/**
 * 카메라 바코드 인식 (FR-705). iPhone Safari에도 내장 BarcodeDetector가 없어서 ZXing 하나로 통일한다.
 * continuous면 닫을 때까지 계속 찍는다(여러 권 찍기). 같은 바코드는 1.5초 안에 다시 받지 않는다.
 */
export function Camera(props: { title: string; hint: string; continuous?: boolean; count?: number; onResult: (text: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const cb = useRef(props.onResult)
  cb.current = props.onResult
  const [error, setError] = useState<string | null>(null)
  const [typed, setTyped] = useState('')
  const [hit, setHit] = useState(0)

  useEffect(() => {
    let controls: IScannerControls | undefined
    let done = false
    let last = { text: '', at: 0 }
    new BrowserMultiFormatReader()
      .decodeFromConstraints({ video: { facingMode: 'environment' } }, video.current!, (res) => {
        if (!res || done) return
        const text = res.getText()
        if (text === last.text && Date.now() - last.at < 1500) return
        last = { text, at: Date.now() }
        setHit((h) => h + 1)
        if (!props.continuous) {
          done = true
          controls?.stop()
        }
        cb.current(text)
      })
      .then((c) => {
        controls = c
        if (done) c.stop()
      })
      .catch((e: Error) => setError(e.name === 'NotAllowedError' ? '카메라 권한을 허용해 주세요' : '카메라를 열 수 없어요. 아래에 바코드를 직접 입력해도 돼요'))
    return () => {
      done = true
      controls?.stop()
    }
  }, [props.continuous])

  return (
    <div className="fixed inset-0 z-40 bg-black flex flex-col animate-sheet-in" role="dialog" aria-modal="true" aria-label={props.title}>
      <video ref={video} className="absolute inset-0 w-full h-full object-cover" muted playsInline />
      <div className="relative flex items-center gap-3 p-4 pt-[max(16px,env(safe-area-inset-top))] text-white bg-gradient-to-b from-black/60 to-transparent">
        <button className="w-10 h-10 rounded-full bg-white/15 grid place-items-center backdrop-blur" onClick={props.onClose} aria-label="닫기">
          <Icon name="close" />
        </button>
        <div className="flex-1">
          <div className="font-bold">{props.title}</div>
          <div className="text-xs opacity-80">{props.hint}</div>
        </div>
        {props.continuous && (
          <span className="min-w-10 h-10 px-3 rounded-full bg-sky text-white font-bold grid place-items-center">
            {props.count ?? 0}권
          </span>
        )}
      </div>

      {/* 조준 틀 */}
      <div className="relative flex-1 grid place-items-center pointer-events-none">
        <div key={hit} className={cx('relative w-[78%] max-w-sm h-40 rounded-3xl border-[3px] overflow-hidden transition-colors duration-300', hit ? 'border-sky animate-pop-in' : 'border-white/80')}>
          <span className="absolute left-4 right-4 top-1/2 h-0.5 bg-sky shadow-[0_0_12px_2px_rgb(0_170_202/0.8)] animate-scanline" />
        </div>
        {error && <p className="absolute bottom-6 mx-6 text-center text-white bg-black/60 rounded-2xl px-4 py-3 text-sm animate-fade-up">{error}</p>}
      </div>

      <form
        className="relative p-4 pb-[max(16px,env(safe-area-inset-bottom))] bg-gradient-to-t from-black/70 to-transparent flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (!typed.trim()) return props.continuous ? props.onClose() : undefined
          cb.current(typed)
          setTyped('')
        }}
      >
        <input className="flex-1 min-w-0 h-12 rounded-2xl bg-white/95 px-4 font-mono text-base" placeholder="바코드 직접 입력" value={typed} onChange={(e) => setTyped(e.target.value)} />
        <button className="h-12 px-5 rounded-2xl bg-primary text-white font-bold whitespace-nowrap shrink-0">{props.continuous && !typed.trim() ? '다 찍었어요' : '확인'}</button>
      </form>
    </div>
  )
}
