import { strFromU8, unzipSync } from 'fflate'

// exceljs로는 7만 행에 10초 넘게 걸려서, 읽기는 압축만 풀고 XML을 정규식으로 훑는다.
// shortcut: 첫 번째 시트만, 셀 값은 서식 없이 원래 값으로 읽는다. 날짜·수식 결과 서식이 필요해지면 그때 보강.

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const unescape = (s: string) =>
  s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e: string) =>
    e[0] === '#' ? String.fromCodePoint(parseInt(e.slice(e[1] === 'x' ? 2 : 1), e[1] === 'x' ? 16 : 10)) : (ENT[e] ?? m),
  )
const texts = (xml: string) => [...xml.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((m) => unescape(m[1])).join('')

function colIndex(ref: string): number {
  let n = 0
  for (const ch of ref) {
    const c = ch.charCodeAt(0)
    if (c < 65 || c > 90) break
    n = n * 26 + (c - 64)
  }
  return n - 1
}

export function readXlsx(data: Uint8Array): string[][] {
  const files = unzipSync(data, {
    filter: (f) => /^xl\/(sharedStrings\.xml|workbook\.xml|_rels\/workbook\.xml\.rels|worksheets\/[^/]+\.xml)$/.test(f.name),
  })
  const str = (name: string) => (files[name] ? strFromU8(files[name]) : '')

  // 첫 번째 시트 경로: workbook.xml의 첫 <sheet r:id> → rels의 Target
  const rid = str('xl/workbook.xml').match(/<sheet\b[^>]*\br:id="([^"]+)"/)?.[1]
  const rels = str('xl/_rels/workbook.xml.rels')
  const target = rid && rels.match(new RegExp(`<Relationship\\b[^>]*Id="${rid}"[^>]*Target="([^"]+)"`))?.[1]
  const sheetPath = target ? 'xl/' + target.replace(/^\/?xl\//, '') : Object.keys(files).find((f) => f.startsWith('xl/worksheets/'))
  if (!sheetPath || !files[sheetPath]) throw new Error('시트를 찾지 못했어요')

  const shared = [...str('xl/sharedStrings.xml').matchAll(/<si\s*\/>|<si>([\s\S]*?)<\/si>/g)].map((m) =>
    texts((m[1] ?? '').replace(/<rPh\b[\s\S]*?<\/rPh>/g, '')),
  )

  const rows: string[][] = []
  for (const rm of str(sheetPath).matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const row: string[] = []
    for (const cm of (rm[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1]
      const body = cm[2] ?? ''
      const ref = attrs.match(/\br="([A-Z]+)\d+"/)?.[1]
      const t = attrs.match(/\bt="(\w+)"/)?.[1]
      const v = body.match(/<v>([\s\S]*?)<\/v>/)?.[1]
      let val = ''
      if (t === 's') val = shared[Number(v)] ?? ''
      else if (t === 'inlineStr') val = texts(body)
      else if (v !== undefined) val = unescape(v)
      row[ref ? colIndex(ref) : row.length] = val
    }
    if (!row.length) continue
    // 빈 행은 파일에 없을 수 있다. 오류 안내의 행 번호가 엑셀과 맞도록 적힌 자리에 넣는다
    const no = Number(rm[1].match(/\br="(\d+)"/)?.[1] ?? rows.length + 1)
    rows[no - 1] = Array.from(row, (x) => x ?? '')
  }
  return Array.from(rows, (r) => r ?? [])
}

/** CSV: UTF-8로 먼저 읽고 깨지면 EUC-KR로 읽는다 (FR-101). */
export function decodeText(data: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data).replace(/^\uFEFF/, '')
  } catch {
    return new TextDecoder('euc-kr').decode(data)
  }
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let q = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (q) {
      if (ch === '"' && text[i + 1] === '"') (cell += '"'), i++
      else if (ch === '"') q = false
      else cell += ch
    } else if (ch === '"' && !cell.trim()) q = true // 칸 중간의 따옴표(24" 모니터)는 글자다
    else if (ch === ',') row.push(cell), (cell = '')
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else cell += ch
  }
  if (cell || row.length) rows.push([...row, cell])
  return rows
}

export function readTable(name: string, data: Uint8Array): string[][] {
  return /\.xlsx$/i.test(name) ? readXlsx(data) : parseCsv(decodeText(data))
}
