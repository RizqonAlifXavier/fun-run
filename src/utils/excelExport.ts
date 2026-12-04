import { ADULT_JERSEY_CHART, DEFAULT_PAYMENT_INFO, KIDS_JERSEY_CHART } from '@/data/defaultConfig'
import type { JerseySize, PricingTier, RaceCategory, RegistrationOrder } from '@/types/funrun'
import { formatDateTimeID } from '@/utils/pricing'

export interface ExcelCell {
  value: string | number
  type?: 'string' | 'number'
  style?: number
}

export interface ExcelSheetInput {
  name: string
  columns?: number[]
  freezeTopRow?: boolean
  autoFilterLastCol?: number
  rows: ExcelCell[][]
}

// Style indices matching xl/styles.xml below
export const EXCEL_STYLE = {
  DEFAULT: 0,
  HEADER: 1,
  SECTION_TITLE: 2,
  CURRENCY: 3,
  TOTAL_LABEL: 4,
  TOTAL_CURRENCY: 5,
  INTEGER: 6,
  STATUS_PAID: 7,
  STATUS_WAIT: 8,
  STATUS_BAD: 9,
} as const

const textEncoder = new TextEncoder()

// Standard IEEE 802.3 CRC-32 lookup table
const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[n] = c >>> 0
  }
  return table
})()

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i += 1) {
    c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

function writeU16(view: DataView, offset: number, val: number): void {
  view.setUint16(offset, val & 0xffff, true)
}

function writeU32(view: DataView, offset: number, val: number): void {
  view.setUint32(offset, val >>> 0, true)
}

/**
 * Packages named UTF-8 payloads into a valid uncompressed PKZIP (.xlsx OOXML) archive
 * with genuine CRC-32 checksums, readable natively in Microsoft Excel, LibreOffice, and Google Sheets.
 */
function buildZipArchive(files: Array<{ path: string; data: Uint8Array }>): Uint8Array {
  const localParts: Uint8Array[] = []
  const centralParts: Uint8Array[] = []
  let offset = 0

  const now = new Date()
  const dosTime =
    ((now.getHours() & 0x1f) << 11) | ((now.getMinutes() & 0x3f) << 5) | ((now.getSeconds() >> 1) & 0x1f)
  const dosDate =
    (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) |
    (((now.getMonth() + 1) & 0xf) << 5) |
    (now.getDate() & 0x1f)

  for (const file of files) {
    const nameBytes = textEncoder.encode(file.path)
    const size = file.data.length
    const crc = crc32(file.data)

    // Local file header (30 bytes + filename)
    const localHeader = new Uint8Array(30 + nameBytes.length)
    const lh = new DataView(localHeader.buffer)
    writeU32(lh, 0, 0x04034b50)
    writeU16(lh, 4, 20) // version needed
    writeU16(lh, 6, 0x0800) // UTF-8 filename flag
    writeU16(lh, 8, 0) // compression 0 = store
    writeU16(lh, 10, dosTime)
    writeU16(lh, 12, dosDate)
    writeU32(lh, 14, crc)
    writeU32(lh, 18, size)
    writeU32(lh, 22, size)
    writeU16(lh, 26, nameBytes.length)
    writeU16(lh, 28, 0)
    localHeader.set(nameBytes, 30)

    // Central directory header (46 bytes + filename)
    const centralHeader = new Uint8Array(46 + nameBytes.length)
    const ch = new DataView(centralHeader.buffer)
    writeU32(ch, 0, 0x02014b50)
    writeU16(ch, 4, 20)
    writeU16(ch, 6, 20)
    writeU16(ch, 8, 0x0800)
    writeU16(ch, 10, 0)
    writeU16(ch, 12, dosTime)
    writeU16(ch, 14, dosDate)
    writeU32(ch, 16, crc)
    writeU32(ch, 20, size)
    writeU32(ch, 24, size)
    writeU16(ch, 28, nameBytes.length)
    writeU16(ch, 30, 0)
    writeU16(ch, 32, 0)
    writeU16(ch, 34, 0)
    writeU16(ch, 36, 0)
    writeU32(ch, 38, 0)
    writeU32(ch, 42, offset)
    centralHeader.set(nameBytes, 46)

    localParts.push(localHeader, file.data)
    centralParts.push(centralHeader)
    offset += localHeader.length + size
  }

  let centralSize = 0
  for (const part of centralParts) centralSize += part.length

  const eocd = new Uint8Array(22)
  const ev = new DataView(eocd.buffer)
  writeU32(ev, 0, 0x06054b50)
  writeU16(ev, 4, 0)
  writeU16(ev, 6, 0)
  writeU16(ev, 8, files.length)
  writeU16(ev, 10, files.length)
  writeU32(ev, 12, centralSize)
  writeU32(ev, 16, offset)
  writeU16(ev, 20, 0)

  const totalSize = offset + centralSize + eocd.length
  const out = new Uint8Array(totalSize)
  let cursor = 0
  for (const part of localParts) {
    out.set(part, cursor)
    cursor += part.length
  }
  for (const part of centralParts) {
    out.set(part, cursor)
    cursor += part.length
  }
  out.set(eocd, cursor)
  return out
}

function escapeXml(val: string): string {
  return val
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

/** Guards spreadsheet cells against formula execution (`=`, `+`, `-`, `@`) while preserving readable values. */
function safeExcelText(val: unknown): string {
  const s = String(val ?? '')
  if (/^[=+\-@\t\r]/.test(s)) return `'${s}`
  return s
}

function colIndexToLetter(zeroBasedIndex: number): string {
  let n = zeroBasedIndex + 1
  let out = ''
  while (n > 0) {
    const rem = (n - 1) % 26
    out = String.fromCharCode(65 + rem) + out
    n = Math.floor((n - 1) / 26)
  }
  return out
}

function sanitizeSheetName(name: string, index: number): string {
  const cleaned = name.replace(/[\\/?*[\]:]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 31)
  return cleaned || `Sheet${index + 1}`
}

function computeColWidths(rows: ExcelCell[][]): number[] {
  let maxCols = 0
  for (const row of rows) {
    if (row.length > maxCols) maxCols = row.length
  }
  const widths = new Array<number>(maxCols).fill(12)
  for (const row of rows) {
    for (let c = 0; c < row.length; c += 1) {
      const cell = row[c]
      if (!cell) continue
      const len = String(cell.value ?? '').length
      const pad = cell.style === EXCEL_STYLE.HEADER ? 5 : 4
      const target = Math.min(48, Math.max(12, len + pad))
      if (target > widths[c]!) widths[c] = target
    }
  }
  return widths
}

function buildWorksheetXml(sheet: ExcelSheetInput): string {
  const widths = sheet.columns ?? computeColWidths(sheet.rows)
  const colsXml =
    widths.length > 0
      ? `<cols>${widths
          .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
          .join('')}</cols>`
      : ''

  const freezeXml =
    sheet.freezeTopRow !== false
      ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
      : '<sheetViews><sheetView workbookViewId="0"/></sheetViews>'

  const rowXmlParts: string[] = []
  for (let rIdx = 0; rIdx < sheet.rows.length; rIdx += 1) {
    const row = sheet.rows[rIdx]!
    const excelRow = rIdx + 1
    const cellXmlParts: string[] = []
    for (let cIdx = 0; cIdx < row.length; cIdx += 1) {
      const cell = row[cIdx]
      if (!cell) continue
      const ref = `${colIndexToLetter(cIdx)}${excelRow}`
      const styleAttr = cell.style ? ` s="${cell.style}"` : ''
      if (cell.type === 'number' && typeof cell.value === 'number' && Number.isFinite(cell.value)) {
        cellXmlParts.push(`<c r="${ref}"${styleAttr}><v>${cell.value}</v></c>`)
      } else {
        const text = escapeXml(safeExcelText(cell.value))
        cellXmlParts.push(
          `<c r="${ref}"${styleAttr} t="inlineStr"><is><t xml:space="preserve">${text}</t></is></c>`,
        )
      }
    }
    const htAttr = rIdx === 0 && sheet.freezeTopRow !== false ? ' ht="24" customHeight="1"' : ''
    rowXmlParts.push(`<row r="${excelRow}"${htAttr}>${cellXmlParts.join('')}</row>`)
  }

  const filterColCount =
    sheet.autoFilterLastCol ??
    (sheet.freezeTopRow !== false && sheet.rows[0]?.length ? sheet.rows[0].length : 0)
  const autoFilterXml =
    filterColCount > 0 && sheet.rows.length > 1
      ? `<autoFilter ref="A1:${colIndexToLetter(filterColCount - 1)}${sheet.rows.length}"/>`
      : ''

  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
    freezeXml,
    '<sheetFormatPr defaultRowHeight="20"/>',
    colsXml,
    `<sheetData>${rowXmlParts.join('')}</sheetData>`,
    autoFilterXml,
    '</worksheet>',
  ].join('')
}

function buildStylesXml(): string {
  // Styles match EXCEL_STYLE enum indices 0..9
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="2">
    <numFmt numFmtId="164" formatCode="&quot;Rp &quot;#,##0"/>
    <numFmt numFmtId="165" formatCode="#,##0"/>
  </numFmts>
  <fonts count="7">
    <font><sz val="10"/><color rgb="FF0F172A"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF04291D"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF14532D"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF92400E"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF991B1B"/><name val="Calibri"/></font>
  </fonts>
  <fills count="8">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF0D6E42"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF04291D"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFECFDF5"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFDCFCE7"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFEF3C7"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFEE2E2"/></patternFill></fill>
  </fills>
  <borders count="3">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFE2E8F0"/></left>
      <right style="thin"><color rgb="FFE2E8F0"/></right>
      <top style="thin"><color rgb="FFE2E8F0"/></top>
      <bottom style="thin"><color rgb="FFE2E8F0"/></bottom>
    </border>
    <border>
      <left style="thin"><color rgb="FF86EFAC"/></left>
      <right style="thin"><color rgb="FF86EFAC"/></right>
      <top style="medium"><color rgb="FF0D6E42"/></top>
      <bottom style="medium"><color rgb="FF0D6E42"/></bottom>
    </border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="10">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="2" fillId="3" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="1" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="3" fillId="4" borderId="2" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="164" fontId="3" fillId="4" borderId="2" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="165" fontId="0" fillId="0" borderId="1" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="4" fillId="5" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="5" fillId="6" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="6" fillId="7" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
  </cellXfs>
</styleSheet>`
}

export function buildWorkbookXlsx(sheets: ExcelSheetInput[]): Uint8Array {
  const safeSheets = sheets.map((s, idx) => ({
    ...s,
    name: sanitizeSheetName(s.name, idx),
  }))

  const contentTypeOverrides = safeSheets
    .map(
      (_, i) =>
        `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    )
    .join('')

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  ${contentTypeOverrides}
</Types>`

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`

  const workbookSheetsXml = safeSheets
    .map(
      (s, i) =>
        `<sheet name="${escapeXml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`,
    )
    .join('')

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>${workbookSheetsXml}</sheets>
</workbook>`

  const wbRels = [
    ...safeSheets.map(
      (_, i) =>
        `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
    ),
    `<Relationship Id="rId${safeSheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`,
  ].join('')

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${wbRels}</Relationships>`

  const files: Array<{ path: string; data: Uint8Array }> = [
    { path: '[Content_Types].xml', data: textEncoder.encode(contentTypesXml) },
    { path: '_rels/.rels', data: textEncoder.encode(rootRelsXml) },
    { path: 'xl/workbook.xml', data: textEncoder.encode(workbookXml) },
    { path: 'xl/_rels/workbook.xml.rels', data: textEncoder.encode(workbookRelsXml) },
    { path: 'xl/styles.xml', data: textEncoder.encode(buildStylesXml()) },
    ...safeSheets.map((s, i) => ({
      path: `xl/worksheets/sheet${i + 1}.xml`,
      data: textEncoder.encode(buildWorksheetXml(s)),
    })),
  ]

  return buildZipArchive(files)
}

function statusStyleFor(status: string): number {
  if (status === 'PAID') return EXCEL_STYLE.STATUS_PAID
  if (status === 'WAITING_VERIFICATION' || status === 'PENDING_PROOF') return EXCEL_STYLE.STATUS_WAIT
  return EXCEL_STYLE.STATUS_BAD
}

function paymentStatusLabel(status: string): string {
  switch (status) {
    case 'PAID':
      return 'LUNAS (PAID)'
    case 'WAITING_VERIFICATION':
      return 'MENUNGGU VERIFIKASI'
    case 'PENDING_PROOF':
      return 'HOLD 10 MENIT'
    case 'REJECTED':
      return 'DITOLAK'
    case 'CANCELLED':
      return 'DIBATALKAN'
    case 'EXPIRED':
      return 'KEDALUWARSA'
    default:
      return status
  }
}

export function buildPaymentsRecapSheet(orders: RegistrationOrder[]): ExcelSheetInput {
  const headers = [
    'No',
    'Kode Booking',
    'Order ID',
    'Waktu Pemesanan',
    'Nama Pemesan',
    'Email Pemesan',
    'No. WA Pemesan',
    'Rincian Tiket',
    'Jumlah Tiket',
    'Gelombang',
    'Kode Referal',
    'ID Unik Pembayaran',
    'Metode Pembayaran',
    'Nominal Mutasi QRIS / Tagihan (Rp)',
    'Nominal Terbayar Lunas (Rp)',
    'Status Pembayaran',
    'Status Bukti Bayar',
    'Nama Pengirim QRIS',
    'Catatan Pengirim',
    'Waktu Upload Bukti',
    'File Bukti (Database)',
    'Hash SHA-256 Bukti',
    'Waktu Verifikasi',
    'Alasan Penolakan',
  ]

  const rows: ExcelCell[][] = [headers.map((h) => ({ value: h, style: EXCEL_STYLE.HEADER }))]
  let totalTickets = 0
  let totalBilledActive = 0
  let totalPaidRevenue = 0

  const ordersByHash = new Map<string, string[]>()
  for (const o of orders) {
    const h = o.payment.proofHash
    if (!h) continue
    if (
      o.payment.status === 'WAITING_VERIFICATION' ||
      o.payment.status === 'PAID' ||
      o.payment.status === 'REJECTED'
    ) {
      const list = ordersByHash.get(h) ?? []
      list.push(o.bookingCode)
      ordersByHash.set(h, list)
    }
  }

  orders.forEach((ord, idx) => {
    const qty = ord.participants.length
    const isPaid = ord.payment.status === 'PAID'
    const paidVal = isPaid ? ord.totalAmount : 0
    const payUniqueId = ord.paymentUniqueId ?? ord.payment.paymentUniqueId ?? '-'
    if (ord.payment.status === 'PAID' || ord.payment.status === 'WAITING_VERIFICATION' || ord.payment.status === 'PENDING_PROOF') {
      totalBilledActive += ord.totalAmount
    }
    if (isPaid) totalPaidRevenue += ord.totalAmount
    totalTickets += qty

    const sameHashPeers = ord.payment.proofHash
      ? (ordersByHash.get(ord.payment.proofHash) ?? []).filter((code) => code !== ord.bookingCode)
      : []

    const proofStatus = ord.isGiveaway
      ? 'Klaim Referal Rp 0'
      : ord.payment.hasProofImage || ord.payment.proofUploadedAt
        ? sameHashPeers.length > 0
          ? `Sudah Unggah (1x) [Cek Mutasi: Hash Sama dg ${sameHashPeers.join(', ')}]`
          : 'Sudah Unggah (1x)'
        : 'Belum Unggah'

    rows.push([
      { value: idx + 1, type: 'number', style: EXCEL_STYLE.INTEGER },
      { value: ord.bookingCode },
      { value: ord.orderId },
      { value: formatDateTimeID(ord.createdAt) },
      { value: ord.buyer.fullName },
      { value: ord.buyer.email },
      { value: ord.buyer.phone },
      { value: ord.categoryName },
      { value: qty, type: 'number', style: EXCEL_STYLE.INTEGER },
      { value: ord.tierName },
      { value: ord.promoCode || '-' },
      { value: payUniqueId },
      { value: ord.isGiveaway ? `Kode Referal ${ord.promoCode || ''}` : `QRIS Statis ${DEFAULT_PAYMENT_INFO.qrisMerchantName || 'JTOWN'}` },
      { value: ord.totalAmount, type: 'number', style: EXCEL_STYLE.CURRENCY },
      { value: paidVal, type: 'number', style: EXCEL_STYLE.CURRENCY },
      { value: paymentStatusLabel(ord.payment.status), style: statusStyleFor(ord.payment.status) },
      { value: proofStatus },
      { value: ord.payment.proofSenderName || '-' },
      { value: ord.payment.proofNote || '-' },
      { value: ord.payment.proofUploadedAt ? formatDateTimeID(ord.payment.proofUploadedAt) : '-' },
      { value: ord.payment.proofStoragePath || (ord.payment.hasProofImage ? 'Tersimpan di Server' : '-') },
      { value: ord.payment.proofHash || '-' },
      { value: ord.payment.paidAt ? formatDateTimeID(ord.payment.paidAt) : '-' },
      { value: ord.payment.rejectionReason || '-' },
    ])
  })

  rows.push([
    { value: 'TOTAL', style: EXCEL_STYLE.TOTAL_LABEL },
    { value: `${orders.length} Pesanan`, style: EXCEL_STYLE.TOTAL_LABEL },
    { value: '', style: EXCEL_STYLE.TOTAL_LABEL },
    { value: '', style: EXCEL_STYLE.TOTAL_LABEL },
    { value: '', style: EXCEL_STYLE.TOTAL_LABEL },
    { value: '', style: EXCEL_STYLE.TOTAL_LABEL },
    { value: '', style: EXCEL_STYLE.TOTAL_LABEL },
    { value: 'Total Keseluruhan', style: EXCEL_STYLE.TOTAL_LABEL },
    { value: totalTickets, type: 'number', style: EXCEL_STYLE.TOTAL_LABEL },
    { value: '', style: EXCEL_STYLE.TOTAL_LABEL },
    { value: '', style: EXCEL_STYLE.TOTAL_LABEL },
    { value: '', style: EXCEL_STYLE.TOTAL_LABEL },
    { value: 'Tagihan Aktif / Lunas:', style: EXCEL_STYLE.TOTAL_LABEL },
    { value: totalBilledActive, type: 'number', style: EXCEL_STYLE.TOTAL_CURRENCY },
    { value: totalPaidRevenue, type: 'number', style: EXCEL_STYLE.TOTAL_CURRENCY },
    { value: '', style: EXCEL_STYLE.TOTAL_LABEL },
    { value: '', style: EXCEL_STYLE.TOTAL_LABEL },
    { value: '', style: EXCEL_STYLE.TOTAL_LABEL },
    { value: '', style: EXCEL_STYLE.TOTAL_LABEL },
    { value: '', style: EXCEL_STYLE.TOTAL_LABEL },
    { value: '', style: EXCEL_STYLE.TOTAL_LABEL },
    { value: '', style: EXCEL_STYLE.TOTAL_LABEL },
    { value: '', style: EXCEL_STYLE.TOTAL_LABEL },
    { value: '', style: EXCEL_STYLE.TOTAL_LABEL },
  ])

  return {
    name: 'Rekap Bukti & Nominal',
    freezeTopRow: true,
    rows,
  }
}

export function buildParticipantsBiodataSheet(orders: RegistrationOrder[]): ExcelSheetInput {
  const headers = [
    'No',
    'Kode Booking',
    'Order ID',
    'Status Pembayaran',
    'Status E-Ticket',
    'Nomor BIB',
    'Nomor E-Ticket',
    'Kategori Lomba',
    'Gelombang Tarif',
    'Harga Tiket (Rp)',
    'Nama Pemesan',
    'Email Pemesan',
    'No. WA Pemesan',
    'Nama Lengkap Peserta',
    'Nama di BIB',
    'Email Peserta',
    'No. HP Peserta',
    'Jenis Kelamin',
    'Tanggal Lahir',
    'Golongan Darah',
    'Ukuran Jersey',
    'Kontak Darurat / Wali',
    'No. HP Darurat',
    'Nama Pengirim QRIS',
    'Waktu Pemesanan',
  ]

  const rows: ExcelCell[][] = [headers.map((h) => ({ value: h, style: EXCEL_STYLE.HEADER }))]
  let seq = 0

  for (const ord of orders) {
    for (const p of ord.participants) {
      seq += 1
      const price = p.unitPrice ?? ord.unitPrice ?? 0
      rows.push([
        { value: seq, type: 'number', style: EXCEL_STYLE.INTEGER },
        { value: ord.bookingCode },
        { value: ord.orderId },
        { value: paymentStatusLabel(ord.payment.status), style: statusStyleFor(ord.payment.status) },
        {
          value:
            ord.eticket?.status === 'SENT'
              ? `TERKIRIM (${ord.eticket.recipientEmail})`
              : ord.payment.status === 'PAID'
                ? 'SIAP KIRIM / PDF'
                : 'MENUNGGU LUNAS',
        },
        { value: p.assignedBibNumber || 'BELUM TERBIT' },
        { value: p.ticketNumber || 'BELUM TERBIT' },
        { value: p.categoryName || ord.categoryName },
        { value: ord.tierName },
        { value: price, type: 'number', style: EXCEL_STYLE.CURRENCY },
        { value: ord.buyer.fullName },
        { value: ord.buyer.email },
        { value: ord.buyer.phone },
        { value: p.fullName },
        { value: p.bibName },
        { value: p.email || '-' },
        { value: p.phone || '-' },
        { value: p.gender },
        { value: p.birthDate },
        { value: p.bloodType },
        { value: p.jerseySize },
        { value: p.emergencyName },
        { value: p.emergencyPhone },
        { value: ord.payment.proofSenderName || '-' },
        { value: formatDateTimeID(ord.createdAt) },
      ])
    }
  }

  return {
    name: 'Biodata Peserta',
    freezeTopRow: true,
    rows,
  }
}

export function buildExecutiveSummarySheet(
  orders: RegistrationOrder[],
  categories: RaceCategory[],
  tiers: PricingTier[],
): ExcelSheetInput {
  const rows: ExcelCell[][] = [
    [
      { value: 'RINGKASAN KEUANGAN & DATA PENDAFTARAN JTOWN SUPERHERO RUN 2027', style: EXCEL_STYLE.SECTION_TITLE },
      { value: '', style: EXCEL_STYLE.SECTION_TITLE },
      { value: '', style: EXCEL_STYLE.SECTION_TITLE },
      { value: '', style: EXCEL_STYLE.SECTION_TITLE },
      { value: '', style: EXCEL_STYLE.SECTION_TITLE },
    ],
    [{ value: `Waktu Tarik Data: ${formatDateTimeID(new Date().toISOString())}` }],
    [],
    [
      { value: 'Status Pembayaran', style: EXCEL_STYLE.HEADER },
      { value: 'Jumlah Pesanan', style: EXCEL_STYLE.HEADER },
      { value: 'Jumlah Tiket', style: EXCEL_STYLE.HEADER },
      { value: 'Total Nominal (Rp)', style: EXCEL_STYLE.HEADER },
      { value: 'Keterangan', style: EXCEL_STYLE.HEADER },
    ],
  ]

  const statuses: Array<{ key: string; label: string; note: string }> = [
    { key: 'PAID', label: 'LUNAS (PAID)', note: 'Sudah diverifikasi panitia & terbit BIB/E-Ticket' },
    { key: 'WAITING_VERIFICATION', label: 'MENUNGGU VERIFIKASI', note: 'Bukti QRIS sudah diunggah, menunggu cek mutasi' },
    { key: 'PENDING_PROOF', label: 'HOLD 10 MENIT', note: 'Pembeli masih dalam batas 10 menit unggah bukti' },
    { key: 'REJECTED', label: 'DITOLAK', note: 'Bukti ditolak & slot dikembalikan ke kuota' },
    { key: 'EXPIRED', label: 'KEDALUWARSA', note: 'Timer 10 menit habis & slot terbuka kembali' },
    { key: 'CANCELLED', label: 'DIBATALKAN', note: 'Dibatalkan pembeli sebelum bayar' },
  ]

  for (const st of statuses) {
    const matched = orders.filter((o) => o.payment.status === st.key)
    const paxCount = matched.reduce((acc, o) => acc + o.participants.length, 0)
    const sumAmount = matched.reduce((acc, o) => acc + o.totalAmount, 0)
    rows.push([
      { value: st.label, style: statusStyleFor(st.key) },
      { value: matched.length, type: 'number', style: EXCEL_STYLE.INTEGER },
      { value: paxCount, type: 'number', style: EXCEL_STYLE.INTEGER },
      { value: sumAmount, type: 'number', style: EXCEL_STYLE.CURRENCY },
      { value: st.note },
    ])
  }

  rows.push([])
  rows.push([
    { value: 'Kategori Lomba', style: EXCEL_STYLE.HEADER },
    { value: 'Kuota Maks', style: EXCEL_STYLE.HEADER },
    { value: 'Tiket Lunas (PAID)', style: EXCEL_STYLE.HEADER },
    { value: 'Menunggu / Hold', style: EXCEL_STYLE.HEADER },
    { value: 'Pendapatan Lunas (Rp)', style: EXCEL_STYLE.HEADER },
  ])

  for (const cat of categories) {
    let paidQty = 0
    let heldQty = 0
    let revPaid = 0
    for (const o of orders) {
      for (const p of o.participants) {
        const cId = p.categoryId ?? o.categoryId
        if (cId !== cat.id) continue
        if (o.payment.status === 'PAID') {
          paidQty += 1
          revPaid += p.unitPrice ?? o.unitPrice ?? 0
        } else if (o.payment.status === 'WAITING_VERIFICATION' || o.payment.status === 'PENDING_PROOF') {
          heldQty += 1
        }
      }
    }
    rows.push([
      { value: cat.name },
      { value: cat.quota, type: 'number', style: EXCEL_STYLE.INTEGER },
      { value: paidQty, type: 'number', style: EXCEL_STYLE.INTEGER },
      { value: heldQty, type: 'number', style: EXCEL_STYLE.INTEGER },
      { value: revPaid, type: 'number', style: EXCEL_STYLE.CURRENCY },
    ])
  }

  rows.push([])
  rows.push([
    { value: 'Gelombang Tiket', style: EXCEL_STYLE.HEADER },
    { value: 'Kuota Gelombang (5K)', style: EXCEL_STYLE.HEADER },
    { value: 'Tiket Lunas', style: EXCEL_STYLE.HEADER },
    { value: 'Menunggu / Hold', style: EXCEL_STYLE.HEADER },
    { value: 'Pendapatan Lunas (Rp)', style: EXCEL_STYLE.HEADER },
  ])

  for (const t of tiers) {
    const matchedPaid = orders.filter((o) => o.tierId === t.id && o.payment.status === 'PAID')
    const matchedHeld = orders.filter(
      (o) =>
        o.tierId === t.id &&
        (o.payment.status === 'WAITING_VERIFICATION' || o.payment.status === 'PENDING_PROOF'),
    )
    const paidTickets = matchedPaid.reduce((acc, o) => acc + o.participants.length, 0)
    const heldTickets = matchedHeld.reduce((acc, o) => acc + o.participants.length, 0)
    const revPaid = matchedPaid.reduce((acc, o) => acc + o.totalAmount, 0)
    rows.push([
      { value: t.name },
      { value: t.waveQuota ?? 0, type: 'number', style: EXCEL_STYLE.INTEGER },
      { value: paidTickets, type: 'number', style: EXCEL_STYLE.INTEGER },
      { value: heldTickets, type: 'number', style: EXCEL_STYLE.INTEGER },
      { value: revPaid, type: 'number', style: EXCEL_STYLE.CURRENCY },
    ])
  }

  // Rekap ukuran jersey tiket lunas
  const jerseySizes: JerseySize[] = [
    ...ADULT_JERSEY_CHART.map((j) => j.size),
    ...KIDS_JERSEY_CHART.map((j) => j.size),
  ]
  rows.push([])
  rows.push([
    { value: 'Ukuran Jersey', style: EXCEL_STYLE.HEADER },
    { value: 'Tiket Lunas (Siap Cetak)', style: EXCEL_STYLE.HEADER },
    { value: 'Menunggu Verifikasi', style: EXCEL_STYLE.HEADER },
    { value: 'Total Estimasi', style: EXCEL_STYLE.HEADER },
    { value: 'Catatan Produksi', style: EXCEL_STYLE.HEADER },
  ])

  for (const sz of jerseySizes) {
    let paidSz = 0
    let waitSz = 0
    for (const o of orders) {
      for (const p of o.participants) {
        if (p.jerseySize !== sz) continue
        if (o.payment.status === 'PAID') paidSz += 1
        else if (o.payment.status === 'WAITING_VERIFICATION') waitSz += 1
      }
    }
    rows.push([
      { value: sz },
      { value: paidSz, type: 'number', style: EXCEL_STYLE.INTEGER },
      { value: waitSz, type: 'number', style: EXCEL_STYLE.INTEGER },
      { value: paidSz + waitSz, type: 'number', style: EXCEL_STYLE.INTEGER },
      { value: sz.startsWith('Kids') ? 'Jersey Anak' : 'Jersey Dewasa Dry-Fit' },
    ])
  }

  return {
    name: 'Ringkasan Keuangan',
    columns: [32, 22, 22, 24, 42],
    freezeTopRow: false,
    autoFilterLastCol: 0,
    rows,
  }
}

export function exportFullReportXlsx(
  orders: RegistrationOrder[],
  categories: RaceCategory[],
  tiers: PricingTier[],
): Uint8Array {
  return buildWorkbookXlsx([
    buildExecutiveSummarySheet(orders, categories, tiers),
    buildPaymentsRecapSheet(orders),
    buildParticipantsBiodataSheet(orders),
  ])
}

export function exportParticipantsBiodataXlsx(orders: RegistrationOrder[]): Uint8Array {
  return buildWorkbookXlsx([buildParticipantsBiodataSheet(orders)])
}

export function exportPaymentsRecapXlsx(orders: RegistrationOrder[]): Uint8Array {
  return buildWorkbookXlsx([buildPaymentsRecapSheet(orders)])
}
