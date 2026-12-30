import { useEffect, useMemo, useRef, useState } from 'react'
import { prepareZXingModule, writeBarcode, type WriteResult } from 'zxing-wasm/writer'
import wasmUrl from 'zxing-wasm/writer/zxing_writer.wasm?url'
import { locationDb } from '../store'
import { encoder } from '../../core/transfer/fountain'
import { pack } from '../../core/transfer/pack'
import { Modal, Segmented, Spinner, toast } from '../../shared/ui'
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

// 위치 DB를 QR 여러 장으로 나눠 빠르게 넘긴다. 휴대폰 가이드의 'QR로 받기'가 읽는다. todo를 주면 그 신착 책들의 자리만 보낸다
export function SendDialog({ open, todo, onClose }: { open: boolean; todo?: string[]; onClose: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [data, setData] = useState<Uint8Array | null>(null)
  const [size, setSize] = useState(todo ? '700' : '1100') // QR 한 장에 담는 바이트 수. 신착 책은 양이 적어 읽기 쉬운 성긴 QR로 보낸다
  const [fps, setFps] = useState('15')
  useWakeLock(open)

  useEffect(() => {
    if (!open) return
    let closed = false
    locationDb(todo)
      .then((db) => !closed && setData(pack(db)))
      .catch((e) => toast(`위치 DB를 만들지 못했어요: ${e instanceof Error ? e.message : e}`, 'bad'))
    return () => {
      closed = true
      setData(null)
    }
  }, [open, todo])

  // 한 장의 크기를 바꾸면 처음부터 다시 보내고 속도만 바꾸면 이어서 보낸다
  const next = useMemo(() => data && encoder(data, Number(size)), [data, size])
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
      if (ready && canvas.current && now - shown >= 1000 / Number(fps) - 5) {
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

  return (
    <Modal open={open} onClose={onClose} title={todo ? '신착 책 꽂을 자리 보내기' : 'QR로 휴대폰에 보내기'} icon="grid_view" wide>
      <p className="text-sm text-ink-2">휴대폰 가이드에서 ‘QR로 받기’를 누르고 이 QR을 스캔해 주세요. {todo ? `신착 책 ${todo.length.toLocaleString()}권이 담겨 있어요. 받은 뒤 휴대폰으로 책을 스캔하면 꽂을 자리를 알려 줘요. 아직 스캔하지 않은 구간의 책은 직접 꽂아 주세요.` : '다 받을 때까지 QR이 계속 바뀌어요.'}</p>
      <div className="my-3 grid place-items-center min-h-60">
        {data ? <canvas ref={canvas} className="[image-rendering:pixelated]" role="img" aria-label="위치 DB를 담은 QR" /> : <Spinner className="w-8 h-8 text-primary" />}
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
