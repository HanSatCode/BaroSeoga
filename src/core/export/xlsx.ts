import { strToU8, zipSync } from 'fflate'
import type { Book, Shelf } from '../types'
import type { Report } from './report'
import { describeCell, parseCellId } from '../layout/traverse'
import { moveText } from '../judge/text'
import { autoMap, findHeaderRow } from '../input/importer'

const KIND: Record<string, string> = { misordered: '순서 틀림', otherCell: '다른 칸 책' }

type Cols = [string, number][] // 머리글, 너비

// 도서관 목록에서 그대로 옮겨 적는 열
const LIST_COLS: Cols = [
  ['No.', 8], ['등록번호', 14], ['서명', 40], ['저자명', 20], ['출판사', 16], ['출판년', 8], ['별치기호', 9], ['청구기호', 24], ['VOLCOPY', 10],
  ['소장위치', 9], ['소장위치명', 22], ['자료유형1', 13], ['복본수', 8], ['자료유형코드', 12], ['서지번호', 12],
]
const ALIAS: Record<string, string> = { 저자명: '저자', 소장위치명: '자료실' } // 신착DB에서는 이름이 다른 열
const NUMERIC = ['출판년', '복본수', '서지번호']

// 목록 원본에서 등록번호마다 LIST_COLS 순서로 값을 뽑는다. 원본에 없는 열은 빈칸이고 VOLCOPY가 없으면 권차와 복본을 합친다
export function listRows(tables: string[][][]): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (const rows of tables) {
    const at = findHeaderRow(rows)
    const header = (rows[at] ?? []).map((c) => c.trim())
    const m = autoMap(header)
    const cols = LIST_COLS.map(([name]) => (name === 'VOLCOPY' && m.volcopy < 0 ? [m.volume, m.copy] : [header.indexOf(header.includes(name) ? name : ALIAS[name])]))
    for (const r of m.barcode < 0 ? [] : rows.slice(at + 1)) {
      const barcode = (r[m.barcode] ?? '').trim().toUpperCase()
      if (barcode && !out.has(barcode)) out.set(barcode, cols.map((at) => at.map((i) => (r[i] ?? '').trim()).join(' ').trim()))
    }
  }
  return out
}

const NS = 'http://schemas.openxmlformats.org'
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }
// 엑셀은 제어 문자가 하나라도 있으면 파일이 깨졌다고 한다
const esc = (s: string) => s.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, '').replace(/[&<>"]/g, (c) => ESC[c])

// 시트들을 엑셀 파일로 만든다. exceljs로는 7만 행 × 23열에 20초·2.4GB가 들어 XML을 직접 쓴다.
// 글자 칸은 텍스트 서식이라 엑셀에서 고쳐도 앞자리 0이 사라지지 않는다.
// shortcut: 열은 26개(A~Z)까지. 더 늘리면 AA부터 이름을 만들어야 한다.
function writeXlsx(sheets: { name: string; cols: Cols; rows: (string | number)[][] }[]): Uint8Array<ArrayBuffer> {
  const cell = (v: string | number, c: number, r: number, style: number) => {
    const at = String.fromCharCode(65 + c) + r
    return v === '' ? '' : typeof v === 'number' ? `<c r="${at}"><v>${v}</v></c>` : `<c r="${at}" s="${v.includes('\n') ? 3 : style}" t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`
  }
  // 여러 줄인 칸이 있으면 그만큼 행을 높인다
  const tall = (vals: (string | number)[]) => {
    const lines = Math.max(...vals.map((v) => String(v).split('\n').length))
    return lines > 1 ? ` ht="${lines * 17}" customHeight="1"` : ''
  }
  const row = (vals: (string | number)[], r: number, style: number) => `<row r="${r}"${tall(vals)}>${vals.map((v, c) => cell(v, c, r, style)).join('')}</row>`
  const files: Record<string, string> = {
    '[Content_Types].xml': `<Types xmlns="${NS}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`,
    '_rels/.rels': `<Relationships xmlns="${NS}/package/2006/relationships"><Relationship Id="rId1" Type="${NS}/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `<workbook xmlns="${NS}/spreadsheetml/2006/main" xmlns:r="${NS}/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${NS}/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${NS}/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${NS}/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    // 서식 0: 기본, 1: 굵은 머리글, 2: 텍스트, 3: 줄을 바꾸는 텍스트
    'xl/styles.xml': `<styleSheet xmlns="${NS}/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="맑은 고딕"/></font><font><b/><sz val="11"/><name val="맑은 고딕"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="center"/></xf><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf></cellXfs></styleSheet>`,
  }
  sheets.forEach((s, i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] = `<worksheet xmlns="${NS}/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${s.cols.map(([, width], c) => `<col min="${c + 1}" max="${c + 1}" width="${width}" customWidth="1"/>`).join('')}</cols><sheetData>${row(s.cols.map(([name]) => name), 1, 1)}${s.rows.map((r, n) => row(r, n + 2, 2)).join('')}</sheetData></worksheet>`
  })
  return zipSync(Object.fromEntries(Object.entries(files).map(([name, xml]) => [name, strToU8(XML + xml)])))
}

// 결과 엑셀 (설계 5.3). listed는 listRows()로 뽑은 목록 원본의 값
export function reportXlsx(r: Report, books: Map<string, Book>, listed: Map<string, string[]>): Uint8Array<ArrayBuffer> {
  const shelves: Shelf[] = r.data.shelves
  const where = (id: string) => describeCell(parseCellId(id), shelves)
  const date = (t?: number) => (t ? new Date(t).toLocaleString('ko-KR') : '')

  const sheets: Parameters<typeof writeXlsx>[0] = []
  const sheet = (name: string, cols: Cols, rows: (string | number)[][]) => sheets.push({ name, cols, rows })
  // 목록 열의 값. No.는 원본 번호 대신 시트마다 1부터 매기고, 목록에 없는 책은 앱이 아는 것만 채운다
  const info = (barcode: string, at: number) => {
    const known: Record<string, string | undefined> = { 등록번호: barcode, 서명: books.get(barcode)?.title, 청구기호: books.get(barcode)?.callNumber }
    return LIST_COLS.map(([name], i) => {
      if (name === 'No.') return at + 1
      const v = listed.get(barcode)?.[i] || known[name] || ''
      return NUMERIC.includes(name) && /^[1-9]\d{0,14}$/.test(v) ? Number(v) : v
    })
  }

  sheet('칸별 결과', LIST_COLS, r.ordered.flatMap((c) => c.barcodes).map(info))
  sheet(
    '옮길 책',
    [['칸 위치', 26], ['순번', 6], ['구분', 12], ['안내', 40], ['상태', 8], ...LIST_COLS],
    r.ordered
      .flatMap((c) => {
        const left = r.moves.get(c.id) ?? []
        return [...left, ...(r.done.get(c.id) ?? [])].map((m, i) => ({ m, row: [where(c.id), i + 1, KIND[m.kind], moveText(m, books, shelves), i < left.length ? '남음' : '완료'] }))
      })
      .map(({ m, row }, at) => [...row, ...info(m.barcode, at)]),
  )
  sheet('확인 안 됨', LIST_COLS, r.missing.map((b, at) => info(b.barcode, at)))
  sheet('목록에 없음', [['바코드', 14], ['스캔한 칸', 26], ['상태', 8]], r.unknown.map((u) => [u.barcode, where(u.cell.id), books.has(u.barcode) ? '추가함' : '남음']))
  const placed = new Map(r.ordered.flatMap((c) => c.barcodes.map((b) => [b, c.id] as const)))
  sheet(
    '직접 추가',
    [['바코드', 14], ['청구기호', 28], ['서명', 40], ['추가한 시각', 22], ['칸 위치', 26]],
    [...books.values()].filter((b) => b.source === 'manual').map((b) => [b.barcode, b.callNumber, b.title, date(b.addedAt), placed.has(b.barcode) ? where(placed.get(b.barcode)!) : '']),
  )
  sheet(
    '경계 조정',
    [['시각', 22], ['보낸 칸', 26], ['받은 칸', 26], ['권수', 6], ['바코드', 50]],
    r.data.adjustments.sort((a, b) => a.at - b.at).map((a) => [date(a.at), where(a.fromCellId), where(a.toCellId), a.barcodes.length, a.barcodes.join(', ')]),
  )
  sheet(
    '통계',
    [['구분', 20], ['칸 수', 8], ['권수', 8], ['순서 틀림', 10], ['다른 칸', 10], ['오배가율(%)', 12]],
    [
      ...r.shelves.map((s) => [`${s.shelf.no}번 서가 (${s.shelf.rows}×${s.shelf.cols})`, s.cells, s.books, s.misordered, s.otherCell, +(s.rate * 100).toFixed(1)]),
      [`${r.data.room.name} 전체`, r.total.cells, r.total.books, r.total.misordered, r.total.otherCell, +(r.total.rate * 100).toFixed(1)],
    ],
  )
  return writeXlsx(sheets)
}
