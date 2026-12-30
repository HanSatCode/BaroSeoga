import { useEffect, useRef, useState } from 'react'
import { readBarcodes } from 'zxing-wasm/reader'
import type { LocationDb } from '../core/export/locationDb'
import { decoder, type Progress } from '../core/transfer/fountain'
import { unpack } from '../core/transfer/pack'
import { videoWith } from './Camera'
import { Icon } from '../shared/ui'
import { vibrate } from '../shared/feedback'

interface Status extends Progress {
  seconds: number // 첫 장을 읽은 뒤 흐른 시간
}
const speed = (s: Status) => (s.seconds > 1 ? Math.round((s.frames * s.bytes) / s.need / 1000 / s.seconds) : 0)

// 노트북에서 빠르게 바뀌는 QR을 이어 읽어 위치 DB를 받는다
export function Receive(props: { onDone: (db: LocationDb, summary: string) => void; onPickFile: () => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const cb = useRef(props.onDone)
  cb.current = props.onDone
  const [status, setStatus] = useState<Status | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    document.body.classList.add('bg-paused')
    let stream: MediaStream | undefined
    let done = false
    const stop = () => {
      done = true
      stream?.getTracks().forEach((t) => t.stop())
    }
    const run = async () => {
      stream = await navigator.mediaDevices.getUserMedia({ video: { ...videoWith('continuous'), frameRate: { ideal: 60 } } })
      if (done) return stop() // 카메라가 열리기 전에 창을 닫았다
      const v = video.current!
      v.srcObject = stream
      await v.play()
      const canvas = document.createElement('canvas')
      const g = canvas.getContext('2d', { willReadFrequently: true })!
      const add = decoder()
      let first = 0
      let painted = 0
      // shortcut: 화면과 같은 스레드에서 읽는다, 휴대폰이 노트북 속도를 못 따라가면 워커로 옮긴다
      while (!done) {
        await new Promise((r) => requestAnimationFrame(r))
        const side = Math.min(v.videoWidth, v.videoHeight)
        if (!side) continue
        const w = Math.min(side, 1080)
        if (canvas.width !== w) canvas.width = canvas.height = w
        g.drawImage(v, (v.videoWidth - side) / 2, (v.videoHeight - side) / 2, side, side, 0, 0, w, w)
        const [qr] = await readBarcodes(g.getImageData(0, 0, w, w), { formats: ['QRCode'], maxNumberOfSymbols: 1, tryRotate: false, tryInvert: false, tryDownscale: false })
        const p = qr && !done ? add(qr.bytes) : null
        if (!p) continue
        const now = performance.now()
        first ||= now
        const s = { ...p, seconds: (now - first) / 1000 }
        if (p.data || now - painted > 200) {
          painted = now
          setStatus(s)
        }
        if (p.data) {
          stop()
          vibrate(30)
          cb.current(unpack(p.data), `${Math.ceil(p.bytes / 1000).toLocaleString()}KB를 ${Math.ceil(s.seconds)}초 만에 받았어요 (초당 ${speed(s)}KB)`)
        }
      }
    }
    run().catch((e) => {
      if (done && !stream) return
      stop()
      setError((e as Error).name === 'NotAllowedError' ? '카메라 권한을 허용해 주세요' : `QR을 읽을 수 없어요. 파일로 불러와 주세요 (${e instanceof Error ? e.message : e})`)
    })
    return () => {
      stop()
      document.body.classList.remove('bg-paused')
    }
  }, [])

  // 조각을 겹쳐 보내므로 필요한 장수보다 15%쯤 더 읽어야 끝난다
  const percent = status ? (status.data ? 100 : Math.min(99, Math.floor((status.frames / status.need / 1.15) * 100))) : 0
  return (
    <div className="fixed inset-0 z-40 bg-black flex flex-col animate-sheet-in" role="dialog" aria-modal="true" aria-label="QR로 받기">
      <video ref={video} className="absolute inset-0 w-full h-full object-cover" muted playsInline />
      <div className="relative z-10 flex items-center gap-3 px-4 pt-[max(14px,calc(env(safe-area-inset-top)+8px))] pb-3 text-white">
        <button className="w-12 h-12 rounded-full bg-black/35 ring-1 ring-white/20 grid place-items-center active:scale-95 transition-transform" onClick={props.onClose} aria-label="닫기">
          <Icon name="close" />
        </button>
        <div className="flex-1 text-center font-bold text-[17px]">QR로 받기</div>
        <span className="w-12" />
      </div>
      <div className="relative flex-1 min-h-0 grid place-items-center pointer-events-none">
        <div className="w-[88%] max-w-md aspect-square rounded-[26px] border-[5px] border-white shadow-[0_0_0_100vmax_rgb(0_0_0/0.45)]" />
      </div>
      <div className="relative z-10 mx-4 mt-2 mb-[max(16px,env(safe-area-inset-bottom))] p-4 rounded-[22px] bg-black/60 ring-1 ring-white/15 text-white flex flex-col gap-3">
        {error ? (
          <p className="text-sm text-center" role="alert">{error}</p>
        ) : status ? (
          <>
            <div className="flex items-baseline justify-between">
              <b className="mono text-2xl">{percent}%</b>
              <span className="mono text-sm text-white/80">
                초당 {speed(status)}KB · {status.frames.toLocaleString()}장
              </span>
            </div>
            <div className="h-2 rounded-full bg-white/20 overflow-hidden" role="progressbar" aria-label="받은 양" aria-valuenow={percent}>
              <div className="h-full bg-primary transition-[width] duration-200" style={{ width: `${percent}%` }} />
            </div>
          </>
        ) : (
          <p className="text-sm text-center">노트북의 QR을 네모 안에 꽉 차게 비춰 주세요</p>
        )}
        <button className="h-12 rounded-2xl bg-white/10 font-semibold inline-flex items-center justify-center gap-2 active:scale-95 transition-transform" onClick={props.onPickFile}>
          <Icon name="folder_open" /> 파일로 불러오기
        </button>
      </div>
    </div>
  )
}
