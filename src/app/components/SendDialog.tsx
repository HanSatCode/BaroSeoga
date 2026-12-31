import { useEffect, useMemo, useRef, useState } from 'react'
import { prepareZXingModule, writeBarcode, type WriteResult } from 'zxing-wasm/writer'
import wasmUrl from 'zxing-wasm/writer/zxing_writer.wasm?url'
import { locationDb } from '../store'
import { encoder } from '../../core/transfer/fountain'
import { pack } from '../../core/transfer/pack'
import { cx, Modal, Segmented, Spinner, toast, usePresence } from '../../shared/ui'
import { useWakeLock } from '../../shared/wakeLock'

// 그냥 두면 wasm을 인터넷(CDN)에서 받아 온다. 오프라인에서도 되게 앱에 담은 파일을 쓴다
prepareZXingModule({ overrides: { locateFile: () => wasmUrl } })

const QUIET = 4 // QR 둘레에 꼭 있어야 하는 흰 여백(칸 수)

// 한 칸을 화면 픽셀의 정수배로 키운다. 딱 떨어지지 않으면 칸 굵기가 들쭉날쭉해 잘 안 읽힌다
function draw(canvas: HTMLCanvasElement, { data, width }: WriteResult['symbol']) {
  const n = width + QUIET * 2
  const image = new ImageData(n, n)
  const px = new Uint32Array(image.data.buffer).fill(0xffffffff)
  for (let y = 0; y < width; y++) for (let x = 0; x < width; x++) if (!data[y * width + x]) px[(y + QUIET) * n + x + QUIET] = 0xff000000
  if (canvas.width !== n) canvas.width = canvas.height = n
  const room = Math.min(canvas.parentElement!.clientWidth, innerHeight * 0.9 - 210) * devicePixelRatio
  canvas.style.width = `${(Math.max(1, Math.floor(room / n)) * n) / devicePixelRatio}px`
  canvas.getContext('2d')!.putImageData(image, 0, 0)
}

// 보낼 위치 DB. 열 때마다 새로 만든다. todo를 주면 그 책들의 자리만 담는다
function usePacked(open: boolean, todo?: string[], returned?: boolean) {
  const [data, setData] = useState<Uint8Array | null>(null)
  useWakeLock(open)
  useEffect(() => {
    if (!open) return
    let closed = false
    setData(null)
    locationDb(todo, returned)
      .then((db) => !closed && setData(pack(db)))
      .catch((e) => toast(`위치 DB를 만들지 못했어요: ${e instanceof Error ? e.message : e}`, 'bad'))
    return () => void (closed = true)
  }, [open, todo, returned])
  return data
}

// 위치 DB를 QR 여러 장으로 나눠 빠르게 넘긴다. 휴대폰 가이드의 'QR로 받기'가 읽는다. size는 한 장에 담는 바이트 수, fps는 1초에 넘기는 장수
function Frames({ data, size, fps }: { data: Uint8Array | null; size: number; fps: number }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  // 한 장의 크기를 바꾸면 처음부터 다시 보내고 속도만 바꾸면 이어서 보낸다
  const next = useMemo(() => data && encoder(data, size), [data, size])
  useEffect(() => {
    if (!next) return
    let ready: WriteResult['symbol'] | null = null
    let shown = 0
    let raf = 0
    const prepare = () =>
      writeBarcode(next(), { format: 'QRCode', scale: 1, options: 'ecLevel=L' }).then(
        (r) => (ready = r.symbol),
        (e) => toast(`QR을 만들지 못했어요: ${e instanceof Error ? e.message : e}`, 'bad'),
      )
    const tick = (now: number) => {
      // 화면은 약 16ms마다 바뀐다. 조금 일찍 와도 넘겨야 한 박자씩 늦지 않는다
      if (ready && canvas.current && now - shown >= 1000 / fps - 5) {
        draw(canvas.current, ready)
        ready = null
        shown = now
        void prepare()
      }
      raf = requestAnimationFrame(tick)
    }
    void prepare()
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [next, fps])
  return data ? <canvas ref={canvas} className="[image-rendering:pixelated]" role="img" aria-label="위치 DB를 담은 QR" /> : <Spinner className="w-8 h-8 text-primary" />
}

// 전체 위치 DB를 보내는 창. 1분 넘게 걸릴 수 있어 크기와 속도를 고를 수 있게 한다
export function SendDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const data = usePacked(open)
  const [size, setSize] = useState('1100')
  const [fps, setFps] = useState('15')
  return (
    <Modal open={open} onClose={onClose} title="QR로 휴대폰으로 내보내기" icon="qr_code_2" wide>
      <p className="text-sm text-ink-2">휴대폰 가이드에서 ‘QR로 받기’를 누르고 이 QR을 스캔해 주세요. 다 받을 때까지 QR이 계속 바뀌어요.</p>
      <div className="my-3 grid place-items-center min-h-60">
        <Frames data={data} size={Number(size)} fps={Number(fps)} />
      </div>
      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-xs text-ink-2">
        <Segmented value={size} onChange={setSize} options={[{ value: '700', label: '0.7KB' }, { value: '1100', label: '1.1KB' }, { value: '1700', label: '1.7KB' }]} />
        <Segmented value={fps} onChange={setFps} options={['10', '15', '20', '30'].map((v) => ({ value: v, label: `초당 ${v}장` }))} />
        {data && (
          <span>
            전체 <b className="mono text-ink">{Math.ceil(data.length / 1000).toLocaleString()}</b>KB · 놓치는 장이 없으면 약 <b className="mono text-ink">{Math.ceil((data.length * 1.15) / Number(size) / Number(fps))}</b>초
          </span>
        )}
      </div>
    </Modal>
  )
}

// 신착 책이나 반납 책(returned)을 보내는 말풍선. 누른 버튼 아래에 붙으므로 버튼과 함께 relative 상자에 넣는다. 양이 적어 작고 성긴 QR로도 몇 초면 받는다 (FR-716, FR-717)
export function SendBubble({ open, todo, returned, onClose }: { open: boolean; todo: string[]; returned?: boolean; onClose: () => void }) {
  const data = usePacked(open, todo, returned)
  const { mounted, leaving } = usePresence(open, 200)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    const press = (e: PointerEvent) => !box.current?.parentElement?.contains(e.target as Node) && onClose() // 버튼은 스스로 여닫는다
    window.addEventListener('keydown', key)
    window.addEventListener('pointerdown', press)
    return () => {
      window.removeEventListener('keydown', key)
      window.removeEventListener('pointerdown', press)
    }
  }, [open, onClose])
  if (!mounted) return null
  // 430바이트를 담은 QR은 여백까지 81칸이다. 한 칸이 화면 픽셀의 정수배가 되는 크기 중 244px을 넘지 않는 가장 큰 것에 상자를 맞춘다
  const side = Math.ceil((Math.floor((244 * devicePixelRatio) / 81) * 81) / devicePixelRatio)
  return (
    <div
      ref={box}
      role="dialog"
      aria-label={`${returned ? '반납' : '신착'} 책 휴대폰으로 내보내기`}
      className={cx('absolute right-0 top-full mt-3 z-20 p-3 rounded-2xl bg-surface shadow-xl ring-1 ring-line-2 origin-[calc(100%-70px)_-6px] transition-[scale,opacity] duration-200', leaving ? 'scale-75 opacity-0' : 'animate-bubble-in')}
    >
      <span aria-hidden="true" className="absolute -top-[7px] right-16 w-3 h-3 rotate-45 rounded-tl-[3px] bg-surface border-l border-t border-line-2" />
      <div className="mx-auto grid place-items-center" style={{ width: side, height: side }}>
        <Frames data={data} size={430} fps={15} />
      </div>
      <p className="mt-1.5 text-xs leading-5 text-center text-ink-2 whitespace-nowrap">
        휴대폰 가이드의 <b className="text-ink">QR로 받기</b>로 스캔해 주세요
      </p>
    </div>
  )
}
