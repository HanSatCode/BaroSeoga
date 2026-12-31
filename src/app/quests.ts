import { cellId } from '../core/layout/traverse'
import type { useApp } from './store'

type State = ReturnType<typeof useApp.getState>

export interface Quest {
  title: string
  how: string
  codes?: string[] // 화면에 바코드로 띄울 등록번호. 스캐너로 읽거나 화면을 눌러 입력한다
  targets: string[] // 눌러야 할 곳. 화면에 있는 것 중 맨 앞의 것을 강조한다
  done: (s: State) => boolean
}

const cellOf = (s: State, barcode: string) => [...s.cells.values()].find((c) => c.barcodes.includes(barcode))
export const placed = (s: State, barcode: string) => !!cellOf(s, barcode)

const TO_SCAN = '[data-quest=nav-scan]:not([aria-current])' // 다른 화면에 가 있으면 스캔 화면으로 부른다
const CODE = '[data-quest=code]' // 화면에 뜬 바코드
const unpicked = (b: string) => `[data-quest=spine-${b}]:has([aria-pressed=false])` // 아직 안 고른 책

// 튜토리얼 단계. 연습용 자료실(demo.ts)의 3번 서가 앞면까지 스캔한 상태에서 시작한다. 누른 버튼이 아니라 결과를 보고 완료로 친다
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
    how: '칸의 왼쪽 책부터 차례로 스캔해요. 화면에 뜬 바코드를 스캐너로 스캔하거나, 스캐너가 없으면 눌러 주세요.',
    codes: ['D2701', 'D2702', 'D2703'],
    targets: [TO_SCAN, CODE],
    done: (s) => ['D2701', 'D2702', 'D2703'].every((b) => placed(s, b)),
  },
  {
    title: '다른 칸 책 옮기기',
    how: '이 칸에 다른 칸 책이 한 권 섞여 있어요. 바코드를 스캔하고 "옮길 책" 목록에서 "완료"를 눌러 주세요.',
    codes: ['D0156'],
    targets: [TO_SCAN, CODE, '[data-quest=done]'],
    done: (s) => [...s.cells.values()].some((c) => c.fixed?.length),
  },
  {
    title: '다음 칸으로 책 보내기',
    how: '다음 칸 책까지 이어서 스캔했을 때 쓰는 방법이에요. 두 권을 스캔하고, 책 그림에서 그 두 권을 고른 뒤 "다음 칸으로"를 눌러 주세요.',
    codes: ['D2704', 'D2705'],
    // 두 권을 다 고르고, 잘못 고른 책은 다시 눌러 빼야 버튼으로 넘어간다
    targets: [TO_SCAN, CODE, unpicked('D2704'), unpicked('D2705'), '[data-quest^=spine-]:not([data-quest=spine-D2704], [data-quest=spine-D2705]):has([aria-pressed=true])', '[data-quest=send]'],
    // 한 권씩 옮겨도 된다. 두 권이 앞서 스캔한 책과 다른 칸에 모이면 끝난다
    done: (s) => placed(s, 'D2704') && cellOf(s, 'D2704') === cellOf(s, 'D2705') && cellOf(s, 'D2704') !== cellOf(s, 'D2703'),
  },
  {
    title: '새 서가 추가하기',
    how: '서가를 끝까지 스캔하면 새 서가가 필요해요. 왼쪽 그림에서 마지막 칸 6-6을 누른 다음, 그림 위의 + 버튼을 눌러 주세요.',
    targets: [TO_SCAN, '[data-quest=add-shelf]', '[role=grid][aria-label*="뒷면"] [aria-label^="6칸 6단"]'],
    done: (s) => s.shelves.length > 3,
  },
  {
    title: '결과 확인하기',
    how: '결과 확인하기에서 "누적"을 눌러 주세요. 방금 옮긴 책까지 모두 나와요.',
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
