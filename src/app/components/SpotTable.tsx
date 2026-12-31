import { useState } from 'react'
import { useApp } from '../store'
import { ConfirmDialog, Icon, cx, toast } from '../../shared/ui'
import { SHOWN } from '../pages/ResultsPage'
import { SpotLines } from './SpotLines'

type Row = { barcode: string; spot?: string }

// 제목과 권수가 붙은 꽂을 책 목록(신착·반납). onFinish를 주면 일괄 완료 버튼이 뜬다
export function SpotPanel({ title, count, rows, spots, last, empty, note, onFinish }: { title: string; count: number; rows: Row[]; spots?: boolean; last?: string; empty: string; note?: string; onFinish?: () => Promise<unknown> }) {
  const [finishing, setFinishing] = useState({ open: false, count: 0 }) // 일괄 완료를 물어보는 창. 닫히는 동안 권수가 0으로 바뀌지 않게 따로 둔다
  return (
    <div className="rounded-2xl border border-line overflow-hidden flex flex-col lg:min-h-0">
      <div className="pl-5 pr-3 h-12 shrink-0 bg-tile flex items-center justify-between gap-3">
        <h3 className="text-base font-bold">
          {title} <span className="ml-1 font-normal text-ink-2"><b className="mono text-ink">{count.toLocaleString()}</b>권</span>
        </h3>
        {onFinish && count > 0 && (
          // 누를 때 스캔 입력 칸의 커서를 빼앗지 않는다
          <button className="btn-ghost h-8 px-3 text-sm hover:!bg-ok-bg hover:!text-ok" onMouseDown={(e) => e.preventDefault()} onClick={() => setFinishing({ open: true, count })} title="목록의 책을 모두 꽂았으면 눌러 주세요">
            <Icon name="check" className="!text-[18px]" /> 일괄 완료
          </button>
        )}
      </div>
      <div className="overflow-auto lg:flex-1 lg:min-h-0">
        {rows.length ? <SpotTable rows={rows.slice(0, SHOWN)} spots={spots} last={last} /> : <p className="px-5 py-10 text-center text-ink-2 break-keep">{empty}</p>}
        {rows.length > SHOWN && <p className="px-5 py-2.5 text-xs text-ink-2 bg-tile">{rows.length.toLocaleString()}권 중 {SHOWN}권만 보여요.</p>}
      </div>
      {note && rows.length > 0 && <p className="px-5 py-3 text-sm text-ink-2 border-t border-line break-keep">{note}</p>}
      {onFinish && (
        <ConfirmDialog
          open={finishing.open}
          title="책을 모두 꽂았나요?"
          message={`${title} ${finishing.count.toLocaleString()}권을 모두 꽂은 책으로 바꿔요. 이 목록과 휴대폰으로 내보내는 QR에서 빠지고, 도서 목록과 스캔 기록은 그대로예요. 바꾼 뒤에는 되돌릴 수 없어요.`}
          holdMs={1000}
          action={{ label: '완료', icon: 'check' }}
          onConfirm={async () => {
            await onFinish()
            toast(`${finishing.count.toLocaleString()}권을 꽂은 책으로 바꿨어요`, 'ok')
          }}
          onClose={() => setFinishing((f) => ({ ...f, open: false }))}
        />
      )}
    </div>
  )
}

// 꽂을 책 표. 넓은 화면에서 눈이 멀리 오가지 않게 책과 꽂을 자리를 두 줄씩 두 칸에 모은다. spots가 없으면 책만 보여 준다
function SpotTable({ rows, spots, last }: { rows: Row[]; spots?: boolean; last?: string }) {
  const books = useApp((s) => s.books)
  return (
    <table className="w-full table-fixed text-left break-keep">
      {spots && (
        <colgroup>
          <col />
          <col className="w-[52%]" />
        </colgroup>
      )}
      <thead className="sr-only">
        <tr>
          {(spots ? ['책', '꽂을 자리'] : ['책']).map((h) => (
            <th key={h}>{h}</th>
          ))}
        </tr>
      </thead>
      <tbody className="divide-y divide-line">
        {rows.map(({ barcode, spot }) => (
          <tr key={barcode} className={cx('animate-fade-in transition-colors duration-300', barcode === last && 'bg-soft')}>
            <td className="pl-5 pr-3 py-3.5">
              <span className="block text-base font-semibold leading-snug">{books.get(barcode)?.title}</span>
              <span className="block mt-0.5 mono text-sm text-ink-2">{books.get(barcode)?.callNumber}</span>
            </td>
            {spots && <td className="pr-5 py-3.5 text-sm leading-6 text-primary">{spot ? <SpotLines text={spot} wide /> : '직접 꽂아 주세요.'}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  )
}
