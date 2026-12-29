import { cellId } from '../core/layout/traverse'
import type { useApp } from './store'

type State = ReturnType<typeof useApp.getState>

export interface Quest {
  title: string
  how: string
  codes?: string[] // 화면에 바코드로 띄울 등록번호. 스캐너로 스캔하거나 눌러서 스캔한다
  targets: string[] // 눌러야 할 곳. 화면에 있는 것 중 맨 앞의 것을 빛나게 한다
  done: (s: State) => boolean
}

const cellOf = (s: State, barcode: string) => [...s.cells.values()].find((c) => c.barcodes.includes(barcode))
export const placed = (s: State, barcode: string) => !!cellOf(s, barcode)

const TO_SCAN = '[data-quest=nav-scan]:not([aria-current])' // 다른 화면에 가 있으면 스캔 화면으로 부른다
const CODE = '[data-quest=code]' // 화면에 뜬 바코드

// 튜토리얼 퀘스트. 연습용 자료실(demo.ts)의 3번 서가 앞면까지 스캔한 상태에서 시작한다. 누른 버튼이 아니라 결과를 보고 완료로 친다
export const QUESTS: Quest[] = [
  {
    title: '스캔 화면 열기',
    how: '오른쪽 아래 "이어서 스캔하기"를 눌러 주세요.',
    targets: ['[data-quest=start]', TO_SCAN],
    done: (s) => s.page === 'scan',
  },
  {
    title: '다음 칸으로 넘어가기',
    how: '한 칸을 다 스캔했어요. 바코드 입력창이 빈 채로 Enter를 눌러 주세요.',
    targets: [TO_SCAN, 'input[aria-label="바코드 입력"]'],
    done: (s) => !!s.current && !s.cells.get(cellId(s.current))?.barcodes.length,
  },
  {
    title: '책 세 권 스캔하기',
    how: '칸의 왼쪽 책부터 차례로 스캔해요. 화면의 바코드를 스캐너로 스캔해 주세요. 스캐너가 없으면 바코드를 눌러도 돼요.',
    codes: ['D2701', 'D2702', 'D2703'],
    targets: [TO_SCAN, CODE],
    done: (s) => ['D2701', 'D2702', 'D2703'].every((b) => placed(s, b)),
  },
  {
    title: '길 잃은 책 돌려보내기',
    how: '다른 칸에 있어야 할 책이 섞여 있네요. 스캔한 다음 "옮길 책"에서 완료를 눌러 주세요.',
    codes: ['D0156'],
    targets: [TO_SCAN, CODE, '[data-quest=done]'],
    done: (s) => [...s.cells.values()].some((c) => c.fixed?.length),
  },
  {
    title: '잘못 이어 스캔한 책 옮기기',
    how: '다음 칸 책 두 권까지 스캔해 버렸다고 해 볼게요. 두 권을 스캔하고 책 그림에서 두 권을 눌러 고른 뒤 "다음 칸으로"를 눌러 주세요.',
    codes: ['D2704', 'D2705'],
    targets: [TO_SCAN, CODE, '[data-quest=send]', '[data-quest=spines]'],
    // 한 권씩 옮겨도 된다. 두 권이 앞서 스캔한 책과 다른 칸에 모이면 끝난다
    done: (s) => placed(s, 'D2704') && cellOf(s, 'D2704') === cellOf(s, 'D2705') && cellOf(s, 'D2704') !== cellOf(s, 'D2703'),
  },
  {
    title: '새 서가 추가하기',
    how: '서가를 끝까지 스캔하면 새 서가가 필요해요. 왼쪽 그림에서 마지막 칸 6-6을 누르고 "4번 서가 추가"를 눌러 주세요.',
    targets: [TO_SCAN, '[data-quest=add-shelf]', '[role=gridcell][aria-label^="6칸 6단"]'],
    done: (s) => s.shelves.length > 3,
  },
  {
    title: '결과 확인하기',
    how: '결과보기에서 "누적"을 눌러 주세요. 방금 돌려보낸 책까지 모두 나와요.',
    targets: ['[data-quest=cumulative]', '[data-quest=nav-results]'],
    done: (s) => s.page === 'results' && s.settings.cumulative,
  },
]

// 줄 9개(검은 줄부터 번갈아)의 굵기. n은 가는 줄, w는 굵은 줄
const CODE39: Record<string, string> = {
  '0': 'nnnwwnwnn', '1': 'wnnwnnnnw', '2': 'nnwwnnnnw', '3': 'wnwwnnnnn', '4': 'nnnwwnnnw', '5': 'wnnwwnnnn',
  '6': 'nnwwwnnnn', '7': 'nnnwnnwnw', '8': 'wnnwnnwnn', '9': 'nnwwnnwnn', D: 'nnnnwwnnw', '*': 'nwnnwnwnn',
}
// 등록번호를 Code 39 바코드로 바꾼다. shortcut: 연습용 번호에 쓰는 D와 숫자만 그린다. 다른 글자가 필요하면 표에 더한다
export function code39(text: string) {
  const bars: { x: number; w: number }[] = []
  let x = 10 // 양옆에 비워 두는 자리. 없으면 스캐너가 시작과 끝을 못 찾는다
  for (const c of `*${text}*`) {
    for (const [i, e] of [...CODE39[c]].entries()) {
      const w = e === 'w' ? 3 : 1
      if (i % 2 === 0) bars.push({ x, w })
      x += w
    }
    x += 1
  }
  return { bars, width: x + 9 }
}
