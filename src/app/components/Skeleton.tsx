import { useState } from 'react'
import { cx } from '../../shared/ui'
import { Heading } from '../pages/StartPage'
import { RESUME_PAGE } from '../store'

// 내용이 들어올 자리. 빛이 한 방향으로 지나간다(index.css의 bone)
export const Bone = ({ className }: { className?: string }) => <span aria-hidden="true" className={cx('bone block rounded-lg', className)} />

// 첫 화면을 불러오는 동안 보이는 틀. 자료실 준비하기와 같은 자리에 같은 크기로 두어 다 불러왔을 때 화면이 밀리지 않게 한다
export function Skeleton() {
  // 업데이트한 뒤 보던 화면으로 돌아갈 때는 어느 화면에나 어울리는 틀을 쓴다
  const [start] = useState(() => (sessionStorage.getItem(RESUME_PAGE) ?? 'start') === 'start')
  return (
    <div role="status" aria-label="불러오는 중이에요" className="lg:h-full">
      {start ? (
        <div className="grid grid-cols-1 gap-4 lg:h-full lg:min-h-0 lg:grid-cols-[minmax(320px,28%)_minmax(0,1fr)]">
          <div className="card p-4 flex flex-col gap-3">
            <Heading icon="meeting_room" title="자료실" />
            <div className="tile !rounded-2xl p-[18px] flex items-center gap-3">
              <Bone className="w-6 h-6 !rounded-full" />
              <div className="flex-1 h-12 flex flex-col justify-center gap-2">
                <Bone className="w-2/5 h-5" />
                <Bone className="w-3/5 h-3" />
              </div>
            </div>
          </div>
          <div className="flex flex-col gap-4 lg:min-h-0">
            <div className="card p-4 flex flex-col gap-3 shrink-0">
              <Heading icon="library_books" title="도서 목록" />
              <div className="flex flex-wrap gap-2.5">
                {['basis-full sm:basis-0', 'sm:basis-0', 'sm:basis-0'].map((c, i) => (
                  <div key={i} className={cx('tile px-3.5 h-[66px] grow flex flex-col justify-center gap-2', c)}>
                    <Bone className="w-24 h-3" />
                    <Bone className="w-16 h-5" />
                  </div>
                ))}
              </div>
            </div>
            <div className="card p-4 flex flex-col gap-4 lg:flex-1 lg:min-h-0">
              <Heading icon="barcode_scanner" title="스캔 현황" />
              <div className="tile p-4 flex-1 min-h-60 lg:min-h-0 flex gap-5">
                <div className="flex-1 grid grid-cols-12 grid-rows-6 gap-1.5">
                  {Array.from({ length: 72 }, (_, i) => <Bone key={i} className="!rounded-md" />)}
                </div>
                <div className="hidden lg:flex w-52 self-start bg-surface rounded-xl p-3.5 flex-col gap-4">
                  {Array.from({ length: 4 }, (_, i) => <Bone key={i} className={cx('h-3', i % 2 ? 'w-full' : 'w-4/5')} />)}
                </div>
              </div>
              <div className="flex items-center justify-between border-t border-line pt-4">
                <div className="flex flex-col gap-2">
                  <Bone className="w-24 h-3" />
                  <Bone className="w-40 h-4" />
                </div>
                <Bone className="w-48 h-12 !rounded-xl" />
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="card p-4 flex flex-col gap-3 h-[60vh] lg:h-full">
          <Bone className="w-40 h-9 !rounded-xl" />
          <div className="tile !rounded-2xl flex-1 px-5 flex flex-col divide-y divide-line overflow-hidden">
            {Array.from({ length: 12 }, (_, i) => (
              <div key={i} className="shrink-0 h-[82px] flex flex-col justify-center gap-2.5">
                <Bone className={cx('h-4', i % 2 ? 'w-1/3' : 'w-1/4')} />
                <Bone className="w-1/6 h-3" />
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
